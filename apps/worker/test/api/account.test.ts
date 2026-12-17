import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { z } from "zod";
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
import { persistNewCard } from "../../src/api/account-writes.ts";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { PICTURE_JPEG, PICTURE_PNG, PICTURE_WEBP } from "@home-budget/mocks";
import { NOW, call, refused, seedApi, type Who } from "./helpers.ts";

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
	await env.DB.prepare(
		"SELECT name, tag, avatar, avatar_colour, avatar_picture, phone FROM people WHERE id = ?",
	)
		.bind(id)
		.first();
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
			colour: null,
			picture: null,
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

	test("refuses invisible characters, separators and look-alike copies of another name, and tidies inner spaces", async () => {
		const cases: [string, string][] = [
			["\u200b", NAME_WORDS.control],
			["Mor\u2028ticia", NAME_WORDS.control],
			["Mor\u202eticia", NAME_WORDS.control],
			["Mor\u0085ticia", NAME_WORDS.control],
			["\uff27\uff4f\uff4d\uff45\uff5a", NAME_WORDS.taken],
			["Gomez\u00a0", NAME_WORDS.taken],
		];
		for (const [name, error] of cases) {
			expect(await result(await put("morticia", { field: "name", name }))).toEqual({
				kind: "refused",
				field: "name",
				error,
			});
		}
		expect((await row("morticia"))?.["name"]).toBe("Morticia Addams");
		expect(
			await result(await put("morticia", { field: "name", name: "Morticia \u00a0   Addams" })),
		).toMatchObject({
			kind: "saved",
			profile: { name: "Morticia Addams" },
		});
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
	test("picks a built-in icon, then Initials (stored as none)", async () => {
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
				error: "Pick one of the icons, or Initials.",
			});
		}
		expect((await row("morticia"))?.["avatar"]).toBe("badge-2");
	});
});

describe("PUT /api/account: colour and picture", () => {
	const mine = (as: Who) => get(as);
	const peopleList = async (as: Who) => {
		const body: unknown = await (await call("/api/people", { as })).json();
		return z
			.object({ people: z.array(z.object({ id: z.string(), colour: z.unknown(), picture: z.unknown() })) })
			.parse(body).people;
	};
	const reset = async () => {
		await env.DB.prepare(
			"UPDATE people SET avatar_colour = NULL, avatar_picture = NULL, avatar = 'badge-2' WHERE id = 'morticia'",
		).run();
	};

	test("saves the colour with the icon, answers with both, and the next read agrees", async () => {
		const res = await put("morticia", { field: "avatar", avatar: "bobcat", colour: "green" });
		expect(await result(res)).toMatchObject({
			kind: "saved",
			profile: { avatar: "bobcat", colour: "green", picture: null },
		});
		expect(await row("morticia")).toMatchObject({
			avatar: "bobcat",
			avatar_colour: "green",
			avatar_picture: null,
		});
		expect(await mine("morticia")).toMatchObject({ avatar: "bobcat", colour: "green" });
		await reset();
	});

	test("an icon sent alone leaves the colour and the picture as they are", async () => {
		await put("morticia", { field: "avatar", avatar: "owl", colour: "pink", picture: PICTURE_PNG });
		await put("morticia", { field: "avatar", avatar: "fish" });
		expect(await mine("morticia")).toMatchObject({ avatar: "fish", colour: "pink", picture: PICTURE_PNG });
		await reset();
	});

	test("stores a good picture as sent, hands it back, and Remove clears only the picture", async () => {
		for (const picture of [PICTURE_PNG, PICTURE_JPEG, PICTURE_WEBP]) {
			const answer = await result(
				await put("morticia", { field: "avatar", avatar: "bobcat", colour: "teal", picture }),
			);
			expect(answer).toMatchObject({ kind: "saved", profile: { picture } });
			expect((await row("morticia"))?.["avatar_picture"]).toBe(picture);
		}
		const removed = await result(
			await put("morticia", { field: "avatar", avatar: "bobcat", colour: "teal", picture: null }),
		);
		expect(removed).toMatchObject({
			kind: "saved",
			profile: { avatar: "bobcat", colour: "teal", picture: null },
		});
		expect(await row("morticia")).toMatchObject({
			avatar: "bobcat",
			avatar_colour: "teal",
			avatar_picture: null,
		});
		await reset();
	});

	test("refuses a colour that isn't in the palette, and writes nothing", async () => {
		for (const colour of ["red", "#5cc4c4", "Teal", ""]) {
			expect(await result(await put("morticia", { field: "avatar", avatar: "owl", colour }))).toEqual({
				kind: "refused",
				field: "avatar",
				error: "Pick one of the colours.",
			});
		}
		expect((await row("morticia"))?.["avatar"]).toBe("badge-2");
	});

	test("refuses anything that isn't a plain JPEG, PNG or WebP of the right size, and never repeats it", async () => {
		const png = PICTURE_PNG.slice("data:image/png;base64,".length);
		const bad = [
			`data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString("base64")}`,
			`data:image/gif;base64,${png}`,
			"https://example.com/me.png",
			"/api/people/gomez/avatar",
			`data:image/jpeg;base64,${png}`,
			`data:image/png;base64,${png}!`,
			`data:image/png;base64,${"A".repeat(14_500)}`,
			"data:text/html;base64,PHNjcmlwdD4=",
			"",
		];
		for (const picture of bad) {
			const res = await put("morticia", { field: "avatar", avatar: "owl", picture });
			// Too long for the schema is a 400; the rest are a 200 refusal with the picture's own words.
			if (res.status === 400) continue;
			const text = await res.text();
			expect(JSON.parse(text)).toMatchObject({ kind: "refused", field: "avatar" });
			expect(text).not.toContain(picture === "" ? "\u0000" : picture);
		}
		expect((await row("morticia"))?.["avatar_picture"]).toBeNull();
		expect((await row("morticia"))?.["avatar"]).toBe("badge-2");
	});

	test("a picture past the schema's size is a 400, one past the body limit a 413, and unknown keys are a 400", async () => {
		const big = `data:image/png;base64,${"A".repeat(14_500)}`;
		const huge = `data:image/png;base64,${"A".repeat(20_000)}`;
		expect(
			(
				await call("/api/account", {
					as: "morticia",
					method: "PUT",
					body: { field: "avatar", avatar: "owl", picture: huge },
				})
			).status,
		).toBe(413);
		expect(
			(await refused(await put("morticia", { field: "avatar", avatar: "owl", picture: big }))).status,
		).toBe(400);
		expect(
			(await refused(await put("morticia", { field: "avatar", avatar: "owl", person: "gomez" }))).status,
		).toBe(400);
		expect(
			(await refused(await put("morticia", { field: "avatar", avatar: "owl", picture: 5 }))).status,
		).toBe(400);
	});

	test("only your own: the admin saving changes the admin's row, a member's changes the member's, and nobody else's", async () => {
		await put("gomez", { field: "avatar", avatar: "star", colour: "blue", picture: PICTURE_JPEG });
		expect(await row("gomez")).toMatchObject({
			avatar: "star",
			avatar_colour: "blue",
			avatar_picture: PICTURE_JPEG,
		});
		expect(await row("morticia")).toMatchObject({
			avatar: "badge-2",
			avatar_colour: null,
			avatar_picture: null,
		});
		await put("morticia", { field: "avatar", avatar: "heart", colour: "sand" });
		expect(await row("gomez")).toMatchObject({ avatar: "star", avatar_colour: "blue" });
		expect(await row("wednesday")).toMatchObject({ avatar: null, avatar_colour: null, avatar_picture: null });
		await env.DB.prepare(
			"UPDATE people SET avatar = 'badge-1', avatar_colour = NULL, avatar_picture = NULL WHERE id = 'gomez'",
		).run();
		await reset();
	});

	test("the avatar is not private: everyone sees everyone's colour and picture in the people list, and in no snapshot", async () => {
		await put("morticia", { field: "avatar", avatar: "owl", colour: "orange", picture: PICTURE_PNG });
		for (const as of ["gomez", "morticia"] as const) {
			const list = { people: await peopleList(as) };
			expect(list.people.find((p) => p.id === "morticia")).toMatchObject({
				colour: "orange",
				picture: PICTURE_PNG,
			});
			for (const path of ["/api/snapshot/partner", "/api/snapshot/ledger", "/api/snapshot/dashboard"]) {
				expect(await (await call(path, { as })).text()).not.toContain("data:image");
			}
		}
		await reset();
	});

	test("a stored value that is no longer a good picture, or colour, reads as none", async () => {
		await env.DB.prepare(
			"UPDATE people SET avatar_colour = 'red', avatar_picture = 'data:image/svg+xml;base64,AAAA' WHERE id = 'morticia'",
		).run();
		expect(await mine("morticia")).toMatchObject({ colour: null, picture: null });
		const list = { people: await peopleList("gomez") };
		expect(list.people.find((p) => p.id === "morticia")).toMatchObject({ colour: null, picture: null });
		await reset();
	});

	test("setting what is already saved writes nothing: no audit line", async () => {
		await put("morticia", { field: "avatar", avatar: "owl", colour: "pink", picture: PICTURE_PNG });
		const before = (await auditLines("people", "morticia")).length;
		await put("morticia", { field: "avatar", avatar: "owl", colour: "pink", picture: PICTURE_PNG });
		await put("morticia", { field: "avatar", avatar: "owl" });
		expect((await auditLines("people", "morticia")).length).toBe(before);
		await reset();
	});

	test("one audit line, fixed words, with no picture, colour or icon in it", async () => {
		const before = (await auditLines("people", "morticia")).length;
		await put("morticia", { field: "avatar", avatar: "bird", colour: "violet", picture: PICTURE_WEBP });
		const lines = (await auditLines("people", "morticia")).slice(before);
		expect(lines).toHaveLength(1);
		expect(afterOf(lines[0] ?? {})).toEqual({ what: "changed avatar" });
		expect(JSON.stringify(lines)).not.toMatch(/bird|violet|data:image|UklGR/);
		await reset();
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

	test("/api/me, /api/people and every snapshot answer, and none carries any part of the number but its last four", async () => {
		await put("gomez", { field: "phone", phone: OTHER_PHONE });
		await put("morticia", { field: "phone", phone: PHONE });
		const paths = [
			"/api/me",
			"/api/people",
			"/api/snapshot/partner",
			"/api/snapshot/dashboard",
			"/api/snapshot/ledger",
			"/api/settings/snapshot",
			"/api/aliases/snapshot",
		];
		// The whole number, its last seven digits and the typed forms. (The household's own admin text link is a separate setting.)
		const pieces = [
			PHONE,
			OTHER_PHONE,
			PHONE.slice(3),
			OTHER_PHONE.slice(3),
			"555-010",
			"(555)",
			`+1${PHONE}`,
		];
		for (const who of ["gomez", "morticia"] as const) {
			for (const path of paths) {
				const res = await call(path, { as: who });
				// The admin's settings and aliases are the admin's only; every other answer is for both.
				if (res.status === 403) {
					expect(who, path).toBe("morticia");
					continue;
				}
				expect(res.status, `${path} as ${who}`).toBe(200);
				const body = await res.text();
				for (const piece of pieces) expect(body, `${path} as ${who}`).not.toContain(piece);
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
		// A second removal changes nothing, writes no line, and is just "gone".
		expect(await result(await removeCard("morticia", id))).toMatchObject({ kind: "gone" });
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

describe("cards: the checks and the insert are one step", () => {
	const RACE_CARD = ["64", "20"].join("");
	const clock = { now: new Date(NOW), today: parseIsoDate("2026-12-03"), timeZone: "UTC", overridden: true };
	const viewer = (id: string, name: string) => ({ id, name, role: "member" as const });
	const rowsFor = async (last4: string) =>
		(
			await env.DB.prepare("SELECT id, owner FROM cards WHERE last4 = ? AND archived_at IS NULL")
				.bind(last4)
				.all()
		).results;

	test("two different presses for one last four insert once, even when nothing was checked first", async () => {
		const db = createDb(env.DB);
		const first = await persistNewCard(db, viewer("morticia", "Morticia"), clock, "req-race-a", RACE_CARD);
		const second = await persistNewCard(db, viewer("gomez", "Gomez"), clock, "req-race-b", RACE_CARD);
		expect([first, second]).toEqual([true, false]);
		expect(await rowsFor(RACE_CARD)).toHaveLength(1);
		// The refused one left no audit line either.
		expect(await auditLines("cards", "card-req-req-race-b")).toHaveLength(0);
		expect(await auditLines("cards", "card-req-req-race-a")).toHaveLength(1);
		await removeCard("morticia", "card-req-req-race-a");
	});

	test("two requests sent at once with different request ids: one saved, one refused, one row", async () => {
		const [a, b] = await Promise.all([
			addCard("morticia", { last4: RACE_CARD, requestId: "req-race-c" }),
			addCard("morticia", { last4: RACE_CARD, requestId: "req-race-d" }),
		]);
		const kinds = [(await result(a)).kind, (await result(b)).kind].sort();
		expect(kinds).toEqual(["refused", "saved"]);
		expect(await rowsFor(RACE_CARD)).toHaveLength(1);
		const lines = [
			...(await auditLines("cards", "card-req-req-race-c")),
			...(await auditLines("cards", "card-req-req-race-d")),
		];
		expect(lines).toHaveLength(1);
	});

	test("the eighth card is the last one, whatever else is in flight", async () => {
		const db = createDb(env.DB);
		const me = viewer("wednesday", "Wednesday");
		const activeCards = async () =>
			(
				await env.DB.prepare(
					"SELECT COUNT(*) AS n FROM cards WHERE owner = 'wednesday' AND archived_at IS NULL",
				).first()
			)?.["n"];
		const have = Number(await activeCards());
		const inserted: boolean[] = [];
		for (let i = 0; i < ACCOUNT_CARDS_MAX - have + 2; i += 1) {
			inserted.push(await persistNewCard(db, me, clock, `req-cap-${String(i)}`, String(5100 + i)));
		}
		expect(inserted.filter(Boolean)).toHaveLength(ACCOUNT_CARDS_MAX - have);
		expect(await activeCards()).toBe(ACCOUNT_CARDS_MAX);
	});

	test("the same press sent twice at once saves, never 'already on an account'", async () => {
		const last4 = ["31", "47"].join("");
		const [a, b] = await Promise.all([
			addCard("morticia", { last4, requestId: "req-twice" }),
			addCard("morticia", { last4, requestId: "req-twice" }),
		]);
		expect([(await result(a)).kind, (await result(b)).kind]).toEqual(["saved", "saved"]);
		expect(await rowsFor(last4)).toHaveLength(1);
		expect(await auditLines("cards", "card-req-req-twice")).toHaveLength(1);
	});

	test("a request id used again with other digits is a 409, and writes nothing", async () => {
		const other = ["31", "48"].join("");
		const res = await addCard("morticia", { last4: other, requestId: "req-twice" });
		expect((await refused(res)).status).toBe(409);
		expect(await rowsFor(other)).toHaveLength(0);
		// The same digits, spaces and all, are still the same press.
		const same = await addCard("morticia", { last4: ` ${["31", "47"].join("")} `, requestId: "req-twice" });
		expect((await result(same)).kind).toBe("saved");
	});

	test("an ended card is not counted against the eight, as the page doesn't show it", async () => {
		const db = createDb(env.DB);
		const me = viewer("morticia", "Morticia");
		// Morticia has an ended card (September); with the active ones she may still reach eight.
		const have = (await get("morticia")).cards.length;
		const added: boolean[] = [];
		for (let i = 0; i < ACCOUNT_CARDS_MAX - have; i += 1) {
			added.push(await persistNewCard(db, me, clock, `req-mort-${String(i)}`, String(4200 + i)));
		}
		expect(added.every(Boolean)).toBe(true);
		expect((await get("morticia")).cards).toHaveLength(ACCOUNT_CARDS_MAX);
	});

	test("removing a card that has ended, or one already archived, is just gone", async () => {
		const ended = await env.DB.prepare(
			"SELECT id FROM cards WHERE owner = 'morticia' AND to_date < '2026-12-03' AND archived_at IS NULL",
		).first();
		expect(ended).not.toBeNull();
		const answer = await result(await removeCard("morticia", String(ended?.["id"])));
		expect(answer.kind).toBe("gone");
		const stored = await env.DB.prepare("SELECT archived_at FROM cards WHERE id = ?")
			.bind(String(ended?.["id"]))
			.first();
		expect(stored?.["archived_at"]).toBeNull();
		await removeCard("morticia", "card-req-req-twice");
		const again = await result(await removeCard("morticia", "card-req-req-twice"));
		expect(again.kind).toBe("gone");
		expect(await auditLines("cards", "card-req-req-twice")).toHaveLength(2);
	});
});

describe("a body over 16 KB is a 413 on every account write", () => {
	test("name, add a card and remove a card, before anything is read", async () => {
		const big = "x".repeat(20_000);
		const before = (await row("morticia"))?.["name"];
		const cases: [string, string, unknown][] = [
			["/api/account", "PUT", { field: "name", name: big }],
			["/api/account/cards", "POST", { last4: big, requestId: "req-big" }],
			["/api/account/cards/remove", "POST", { id: big }],
		];
		for (const [path, method, body] of cases) {
			const res = await call(path, { as: "morticia", method, body });
			expect(await refused(res), path).toMatchObject({ status: 413, code: "payload_too_large" });
		}
		expect((await row("morticia"))?.["name"]).toBe(before);
	});
});
