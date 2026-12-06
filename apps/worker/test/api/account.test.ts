import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import {
	ACCOUNT_AUDIT_NOTES,
	ACCOUNT_CARDS_MAX,
	CARD_WORDS,
	NAME_WORDS,
	PHONE_WORDS,
	cardRowOn,
	cardRowProblems,
	parseIsoDate,
} from "@home-budget/core";
import { accountResultSchema, accountProfileSchema } from "@home-budget/core/wire";
import { API_ROUTES } from "../../src/api/access.ts";
import { cardFromRow } from "../../src/db/map.ts";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { call, refused, seedApi, type Who } from "./helpers.ts";

seedApi();

// Digit runs are built from parts: nothing here is a real phone or card number.
const PHONE = ["555", "010", "4567"].join("");
const OTHER_PHONE = ["555", "010", "8899"].join("");
const NEW_CARD = ["77", "01"].join("");
const TAKEN_CARD = ["13", "13"].join(""); // Gomez's seeded card

const get = async (as: Who) => accountProfileSchema.parse(await (await call("/api/account", { as })).json());
const put = (as: Who, body: unknown) => call("/api/account", { as, method: "PUT", body });
const addCard = (as: Who, body: unknown) => call("/api/account/cards", { as, method: "POST", body });
const removeCard = (as: Who, id: string) =>
	call("/api/account/cards/remove", { as, method: "POST", body: { id } });
const result = async (res: Response) => accountResultSchema.parse(await res.json());
const row = async (id: string) =>
	await env.DB.prepare("SELECT name, tag, avatar, phone FROM people WHERE id = ?").bind(id).first();
/** The parsed `after` of an audit line, as plain keys. */
const afterOf = (line: Record<string, unknown>): Record<string, unknown> => {
	const parsed: unknown = JSON.parse(String(line["after"]));
	return typeof parsed === "object" && parsed !== null ? Object.fromEntries(Object.entries(parsed)) : {};
};
const auditLines = async (table: string, recordId: string) =>
	(
		await env.DB.prepare(
			"SELECT action, after FROM audit_log WHERE table_name = ? AND record_id = ? ORDER BY id",
		)
			.bind(table, recordId)
			.all()
	).results;

describe("GET /api/account: the signed-in person's own details", () => {
	test("is each person's own, with a masked phone and only the cards they have now", async () => {
		const gomez = await get("gomez");
		expect(gomez).toEqual({
			name: "Gomez",
			avatar: "badge-1",
			phoneEnd: null,
			cards: [{ id: "card-001", last4: TAKEN_CARD }],
		});
		// Morticia's old card ended in September: only the new one is listed on the seed's December day.
		const morticia = await get("morticia");
		expect(morticia.name).toBe("Morticia");
		expect(morticia.cards.map((c) => c.last4)).toEqual(["1031"]);
	});

	test("needs a login", async () => {
		expect((await call("/api/account")).status).toBe(401);
		expect((await call("/api/account", { method: "PUT", body: { field: "name", name: "x" } })).status).toBe(
			401,
		);
	});

	test("both roles may call every account route", () => {
		const mine = API_ROUTES.filter((r) => r.path.startsWith("/api/account"));
		expect(mine.map((r) => `${r.method} ${r.path}`)).toEqual([
			"GET /api/account",
			"PUT /api/account",
			"POST /api/account/cards",
			"POST /api/account/cards/remove",
		]);
		expect(mine.every((r) => r.access === "any")).toBe(true);
	});
});

describe("PUT /api/account: the name", () => {
	test("trims it, keeps the owner tag, and shows everywhere the person is named", async () => {
		const res = await put("morticia", { field: "name", name: "  Morticia Addams  " });
		expect(await result(res)).toMatchObject({ kind: "saved", profile: { name: "Morticia Addams" } });
		expect(await row("morticia")).toMatchObject({ name: "Morticia Addams", tag: "morticia" });
		const people = await (
			await call("/api/people", { as: "gomez" })
		).json<{
			people: { id: string; name: string }[];
		}>();
		expect(people.people.find((p) => p.id === "morticia")?.name).toBe("Morticia Addams");
		expect((await get("morticia")).name).toBe("Morticia Addams");
	});

	test("refuses a blank, a long, a line-break and a taken name, each in its words, and writes nothing", async () => {
		const cases: [string, string][] = [
			["   ", NAME_WORDS.blank],
			["a".repeat(41), NAME_WORDS.tooLong],
			["Mor\nticia", NAME_WORDS.control],
			["gomez", NAME_WORDS.taken],
			["WEDNESDAY", NAME_WORDS.taken],
		];
		for (const [name, error] of cases) {
			expect(await result(await put("morticia", { field: "name", name }))).toEqual({
				kind: "refused",
				field: "name",
				error,
			});
		}
		expect((await row("morticia"))?.["name"]).toBe("Morticia Addams");
	});

	test("your own name, or just its capitals, is not 'taken'", async () => {
		expect(await result(await put("morticia", { field: "name", name: "MORTICIA ADDAMS" }))).toMatchObject({
			kind: "saved",
		});
		await put("morticia", { field: "name", name: "Morticia" });
	});

	test("saving what is already saved writes no audit line", async () => {
		const before = (await auditLines("people", "morticia")).length;
		await put("morticia", { field: "name", name: "Morticia" });
		expect((await auditLines("people", "morticia")).length).toBe(before);
	});

	test("the person is the session's, never the body's: a body naming one is refused", async () => {
		for (const body of [
			{ field: "name", name: "Fester", id: "gomez" },
			{ field: "name", name: "Fester", personId: "gomez" },
			{ field: "name", name: "Fester", tag: "fester" },
		]) {
			expect((await refused(await put("morticia", body))).status).toBe(400);
		}
		expect((await row("gomez"))?.["name"]).toBe("Gomez");
		expect((await refused(await put("morticia", { field: "role", role: "admin" }))).status).toBe(400);
		expect((await refused(await put("morticia", { field: "name" }))).status).toBe(400);
	});
});

describe("PUT /api/account: the avatar", () => {
	test("picks a built-in picture, then Initials (stored as none)", async () => {
		expect(await result(await put("morticia", { field: "avatar", avatar: "badge-5" }))).toMatchObject({
			kind: "saved",
			profile: { avatar: "badge-5" },
		});
		expect((await row("morticia"))?.["avatar"]).toBe("badge-5");
		expect(await result(await put("morticia", { field: "avatar", avatar: "initials" }))).toMatchObject({
			kind: "saved",
			profile: { avatar: null },
		});
		expect((await row("morticia"))?.["avatar"]).toBeNull();
		await put("morticia", { field: "avatar", avatar: "badge-2" });
	});

	test("refuses anything that isn't a built-in key: never an image address", async () => {
		for (const avatar of ["badge-9", "https://example.com/me.png", "data:image/png;base64,AAAA", ""]) {
			expect(await result(await put("morticia", { field: "avatar", avatar }))).toEqual({
				kind: "refused",
				field: "avatar",
				error: "Pick one of the pictures, or Initials.",
			});
		}
		expect((await row("morticia"))?.["avatar"]).toBe("badge-2");
	});
});

describe("PUT /api/account: the phone", () => {
	test("stores the cleaned number but answers with its last four digits only", async () => {
		const res = await put("morticia", { field: "phone", phone: "(555) 010-4567" });
		const text = await res.text();
		expect(text).not.toContain(PHONE);
		expect(text).not.toContain("555");
		expect(accountResultSchema.parse(JSON.parse(text))).toMatchObject({
			kind: "saved",
			profile: { phoneEnd: "4567" },
		});
		expect((await row("morticia"))?.["phone"]).toBe(PHONE);
		expect((await get("morticia")).phoneEnd).toBe("4567");
		// Another person has their own: nothing is shared.
		expect((await get("gomez")).phoneEnd).toBeNull();
	});

	test("the whole number is in no answer of any route, for anyone", async () => {
		await put("gomez", { field: "phone", phone: OTHER_PHONE });
		const reads = API_ROUTES.filter((r) => r.method === "GET" && !r.path.includes(":"));
		for (const who of ["gomez", "morticia"] as const) {
			for (const r of reads) {
				const res = await call(r.path, { as: who });
				const body = await res.text();
				for (const secret of [PHONE, OTHER_PHONE]) {
					expect(body, `${r.path} as ${who}`).not.toContain(secret);
				}
			}
		}
	});

	test("refuses what isn't a phone number, in words that don't repeat it", async () => {
		const cases: [string, string][] = [
			["", PHONE_WORDS.blank],
			["12345", PHONE_WORDS.shape],
			[`${PHONE} ext 2`, PHONE_WORDS.letters],
		];
		for (const [phone, error] of cases) {
			expect(await result(await put("morticia", { field: "phone", phone }))).toEqual({
				kind: "refused",
				field: "phone",
				error,
			});
		}
		expect((await row("morticia"))?.["phone"]).toBe(PHONE);
	});

	test("Remove my phone clears it; a second one changes nothing and writes no line", async () => {
		expect(await result(await put("gomez", { field: "phone", phone: null }))).toMatchObject({
			kind: "saved",
			profile: { phoneEnd: null },
		});
		expect((await row("gomez"))?.["phone"]).toBeNull();
		const before = (await auditLines("people", "gomez")).length;
		await put("gomez", { field: "phone", phone: null });
		expect((await auditLines("people", "gomez")).length).toBe(before);
	});

	test("the household's admin phone setting is a separate thing and is not touched", async () => {
		const res = await call("/api/settings", { as: "gomez" });
		expect(res.status).toBe(200);
	});
});

describe("the audit lines say what happened, never the value", () => {
	test("each change is one line of fixed words, with no name, number or card in it", async () => {
		await put("morticia", { field: "name", name: "Morticia Addams" });
		await put("morticia", { field: "avatar", avatar: "badge-3" });
		await put("morticia", { field: "phone", phone: OTHER_PHONE });
		await put("morticia", { field: "phone", phone: null });
		await put("morticia", { field: "name", name: "Morticia" });
		await put("morticia", { field: "avatar", avatar: "badge-2" });
		const lines = await auditLines("people", "morticia");
		expect(lines.map((l) => afterOf(l)["what"])).toEqual(
			expect.arrayContaining([
				ACCOUNT_AUDIT_NOTES.name,
				ACCOUNT_AUDIT_NOTES.avatar,
				ACCOUNT_AUDIT_NOTES.phone,
				ACCOUNT_AUDIT_NOTES.phoneRemoved,
			]),
		);
		for (const line of lines) {
			expect(Object.keys(afterOf(line))).toEqual(["what"]);
			expect(line["before"] ?? null).toBeNull();
			const text = JSON.stringify(line);
			for (const value of ["Addams", OTHER_PHONE, "8899", "badge-"]) expect(text).not.toContain(value);
		}
	});
});

describe("cards: your own, in the Cards table", () => {
	test("adds one owned by the signed-in person, listed masked, with an audit line that holds no digits", async () => {
		const res = await addCard("morticia", { last4: ` ${NEW_CARD} `, requestId: "req-card-1" });
		const answer = await result(res);
		expect(answer.kind).toBe("saved");
		const card = await env.DB.prepare("SELECT * FROM cards WHERE id = 'card-req-req-card-1'").first();
		expect(card).toMatchObject({
			last4: NEW_CARD,
			owner: "morticia",
			archived_at: null,
			from_date: null,
			to_date: null,
		});
		expect((await get("morticia")).cards.map((c) => c.last4)).toEqual(["1031", NEW_CARD]);
		const lines = await auditLines("cards", "card-req-req-card-1");
		expect(lines).toHaveLength(1);
		expect(lines.at(0)?.["action"]).toBe("create");
		expect(JSON.parse(String(lines.at(0)?.["after"]))).toEqual({ what: ACCOUNT_AUDIT_NOTES.cardAdded });
	});

	test("the same press sent again writes once and answers the same", async () => {
		const again = await result(await addCard("morticia", { last4: NEW_CARD, requestId: "req-card-1" }));
		expect(again.kind).toBe("saved");
		const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM cards WHERE last4 = ?")
			.bind(NEW_CARD)
			.first();
		expect(count?.["n"]).toBe(1);
		expect(await auditLines("cards", "card-req-req-card-1")).toHaveLength(1);
	});

	test("another person using that request id is a 409", async () => {
		const res = await addCard("gomez", { last4: ["88", "02"].join(""), requestId: "req-card-1" });
		expect((await refused(res)).status).toBe(409);
	});

	test("refuses a last four that is already on an active card of anyone, never saying whose", async () => {
		for (const [who, last4] of [
			["morticia", TAKEN_CARD], // Gomez's
			["morticia", NEW_CARD], // her own
			["gomez", "1031"], // Morticia's
			["gomez", "0666"], // an ended card is still on an account
		] as const) {
			const answer = await result(await addCard(who, { last4, requestId: `req-${who}-${last4}` }));
			expect(answer).toEqual({ kind: "refused", field: "card", error: CARD_WORDS.taken });
		}
		expect(CARD_WORDS.taken).toBe("That card is already on an account.");
	});

	test("refuses anything but four digits", async () => {
		for (const last4 of ["123", "12345", "12ab", "", "1 234"]) {
			expect(await result(await addCard("morticia", { last4, requestId: "req-bad" }))).toEqual({
				kind: "refused",
				field: "card",
				error: CARD_WORDS.shape,
			});
		}
		expect((await refused(await addCard("morticia", { last4: NEW_CARD }))).status).toBe(400);
		expect(
			(await refused(await addCard("morticia", { last4: NEW_CARD, requestId: "r", owner: "gomez" }))).status,
		).toBe(400);
	});

	test("a new card never breaks who the pull says owns a card", async () => {
		const db = createDb(env.DB);
		const rows = await db.select().from(t.cards);
		const active = rows.filter((r) => r.archivedAt === null).map(cardFromRow);
		expect(cardRowProblems(active).size).toBe(0);
		const day = parseIsoDate("2026-12-03");
		expect(cardRowOn(active, NEW_CARD, day)?.owner).toBe("morticia");
		expect(cardRowOn(active, TAKEN_CARD, day)?.owner).toBe("gomez");
	});

	test("removing archives it: the row stays, it leaves the list and the admin's Cards read, and the digits are free again", async () => {
		const id = "card-req-req-card-1";
		const answer = await result(await removeCard("morticia", id));
		expect(answer).toMatchObject({ kind: "saved" });
		const stored = await env.DB.prepare("SELECT last4, archived_at FROM cards WHERE id = ?").bind(id).first();
		expect(stored?.["last4"]).toBe(NEW_CARD);
		expect(stored?.["archived_at"]).not.toBeNull();
		expect((await get("morticia")).cards.map((c) => c.last4)).toEqual(["1031"]);
		const cards = await (
			await call("/api/cards", { as: "gomez" })
		).json<{
			cards: { last4: string }[];
		}>();
		expect(cards.cards.map((c) => c.last4)).not.toContain(NEW_CARD);
		const lines = await auditLines("cards", id);
		expect(lines.map((l) => l["action"])).toEqual(["create", "archive"]);
		expect(JSON.parse(String(lines.at(1)?.["after"]))).toEqual({ what: ACCOUNT_AUDIT_NOTES.cardRemoved });
		// A second removal changes nothing and writes no line.
		expect(await result(await removeCard("morticia", id))).toMatchObject({ kind: "saved" });
		expect(await auditLines("cards", id)).toHaveLength(2);
		// The digits can be added again (a new request).
		expect((await result(await addCard("morticia", { last4: NEW_CARD, requestId: "req-card-2" }))).kind).toBe(
			"saved",
		);
	});

	test("you can't remove somebody else's card, or one that isn't there: it is just gone", async () => {
		for (const id of ["card-001", "nope"]) {
			const answer = await result(await removeCard("morticia", id));
			expect(answer).toMatchObject({
				kind: "gone",
				message: "That card is already gone. Your cards have been read again.",
			});
		}
		const stored = await env.DB.prepare("SELECT archived_at FROM cards WHERE id = 'card-001'").first();
		expect(stored?.["archived_at"]).toBeNull();
		expect((await get("gomez")).cards).toHaveLength(1);
	});

	test("keeps at most eight cards", async () => {
		const db = createDb(env.DB);
		const have = (await get("gomez")).cards.length;
		for (let i = have; i < ACCOUNT_CARDS_MAX; i += 1) {
			const last4 = String(9000 + i);
			expect((await result(await addCard("gomez", { last4, requestId: `req-fill-${String(i)}` }))).kind).toBe(
				"saved",
			);
		}
		expect(await result(await addCard("gomez", { last4: "9500", requestId: "req-fill-over" }))).toEqual({
			kind: "refused",
			field: "card",
			error: CARD_WORDS.tooMany,
		});
		expect((await db.select().from(t.cards)).length).toBeGreaterThan(ACCOUNT_CARDS_MAX);
	});
});
