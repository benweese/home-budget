import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, test } from "vitest";
import { z } from "zod";
import { parseIsoDate, partnerCheck } from "@home-budget/core";
import { partnerSnapshotSchema } from "@home-budget/core/wire";
import { persistNote } from "../../src/api/writes.ts";
import { createDb } from "../../src/db/index.ts";
import { call, NOW, refused, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

const Answer = z.looseObject({
	kind: z.string(),
	message: z.string().optional(),
	note: z.string().optional(),
	entryId: z.string().optional(),
	problems: z.array(z.string()).optional(),
});
const answerOf = async (res: Response) => Answer.parse(await res.json());

const post = (path: string, as: Who, body: unknown, method = "POST") => call(path, { as, method, body });
const all = async (query: string): Promise<Record<string, unknown>[]> => {
	const { results } = await env.DB.prepare(query).all();
	return results;
};
const count = async (table: string, where = "1 = 1"): Promise<number> =>
	Number((await all(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)).at(0)?.n);

let counter = 0;
const requestId = (): string => `request-${String((counter += 1)).padStart(4, "0")}`;
const shoes = { amountCents: 4_000, note: "shoes", date: "2026-12-03" };

describe("POST /api/entries: Add it", () => {
	test("writes the entry, its envelope part and an audit line, owned by the session person", async () => {
		const id = requestId();
		const res = await post("/api/entries", "morticia", {
			kind: "add",
			...shoes,
			envelopeId: "shopping",
			requestId: id,
		});
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body).toMatchObject({
			kind: "write",
			message: 'Added $40.00 for "shoes" on Thu, Dec 3 to Shopping.',
		});
		const [row] = await all(`SELECT * FROM entries WHERE id = 'entry-${id}'`);
		expect(row).toMatchObject({
			date: "2026-12-03",
			amount_cents: -4_000,
			status: "charged",
			source: "typed",
			confirmed: 0,
			note: "shoes",
			owner: "morticia",
			created_by: "morticia",
			created_at: "2026-12-03T15:00:00.000Z",
		});
		expect(
			await all(`SELECT envelope_id, cents, position FROM entry_parts WHERE entry_id = 'entry-${id}'`),
		).toEqual([{ envelope_id: "shopping", cents: 4_000, position: 0 }]);
		const [audit] = await all(`SELECT * FROM audit_log WHERE record_id = 'entry-${id}'`);
		expect(audit).toMatchObject({
			actor_kind: "person",
			actor_id: "morticia",
			action: "create",
			table_name: "entries",
		});
	});

	test("the Admin may add too; the owner is still the person at the keyboard", async () => {
		const id = requestId();
		const res = await post("/api/entries", "gomez", { kind: "add", ...shoes, requestId: id });
		expect(await res.json()).toMatchObject({ kind: "write" });
		expect(await all(`SELECT owner, created_by FROM entries WHERE id = 'entry-${id}'`)).toEqual([
			{ owner: "gomez", created_by: "gomez" },
		]);
	});

	test("a repeat of the same request id gets the first answer and writes nothing more", async () => {
		const id = requestId();
		const first = await (
			await post("/api/entries", "morticia", { kind: "add", ...shoes, requestId: id })
		).json();
		const entries = await count("entries");
		const audits = await count("audit_log");
		const again = await post("/api/entries", "morticia", { kind: "add", ...shoes, requestId: id });
		expect(again.status).toBe(200);
		expect(await again.json()).toEqual(first);
		// Even with the form edited (the page makes a new id for that), the old id answers as before.
		const edited = await post("/api/entries", "morticia", {
			kind: "add",
			...shoes,
			amountCents: 9_900,
			requestId: id,
		});
		expect(await edited.json()).toEqual(first);
		// Even a form core would now refuse gets the stored answer: the id is answered before anything is checked.
		const refusedNow = await post("/api/entries", "morticia", {
			kind: "add",
			...shoes,
			amountCents: 0,
			requestId: id,
		});
		expect(await refusedNow.json()).toEqual(first);
		expect(await count("entries")).toBe(entries);
		expect(await count("audit_log")).toBe(audits);
	});

	test("two presses at once write once", async () => {
		const id = requestId();
		const [a, b] = await Promise.all([
			post("/api/entries", "morticia", { kind: "add", ...shoes, requestId: id }),
			post("/api/entries", "morticia", { kind: "add", ...shoes, requestId: id }),
		]);
		expect(a.status).toBe(200);
		expect(b.status).toBe(200);
		expect(await a.json()).toEqual(await b.json());
		expect(await count("entries", `id = 'entry-${id}'`)).toBe(1);
		expect(await count("audit_log", `record_id = 'entry-${id}'`)).toBe(1);
	});

	test("someone else's request id is a 409, never their answer", async () => {
		const id = requestId();
		await post("/api/entries", "morticia", { kind: "add", ...shoes, requestId: id });
		const res = await post("/api/entries", "gomez", { kind: "add", ...shoes, requestId: id });
		expect(await refused(res)).toMatchObject({ status: 409, code: "conflict" });
	});

	test("an owner or creator in the body is refused (400), and nothing is written", async () => {
		const before = await count("entries");
		for (const extra of [{ ownerId: "gomez" }, { createdBy: "gomez" }, { owner: "gomez" }]) {
			const res = await post("/api/entries", "morticia", {
				kind: "add",
				...shoes,
				requestId: requestId(),
				...extra,
			});
			expect(await refused(res)).toMatchObject({ status: 400, code: "invalid_request" });
		}
		expect(await count("entries")).toBe(before);
	});

	test("an owner tag in the note sets the owner (core's rule); created_by stays the session person", async () => {
		const id = requestId();
		await post("/api/entries", "morticia", { kind: "add", ...shoes, note: "skates #gomez", requestId: id });
		expect(await all(`SELECT owner, created_by FROM entries WHERE id = 'entry-${id}'`)).toEqual([
			{ owner: "gomez", created_by: "morticia" },
		]);
	});

	test("bad bodies are 400: a missing id, fractional cents, a long note, a bad kind, no body", async () => {
		const bad = [
			{ kind: "add", ...shoes },
			{ kind: "add", ...shoes, amountCents: 12.5, requestId: requestId() },
			{ kind: "add", ...shoes, note: "x".repeat(501), requestId: requestId() },
			{ kind: "spend", ...shoes, requestId: requestId() },
			{ kind: "charge", ...shoes, pull: { fromEnvelopeId: "shopping", cents: 100 }, requestId: requestId() },
			{ kind: "add", ...shoes, requestId: "short" },
		];
		for (const body of bad) {
			expect((await refused(await post("/api/entries", "morticia", body))).status, JSON.stringify(body)).toBe(
				400,
			);
		}
		const none = await call("/api/entries", { as: "morticia", method: "POST" });
		expect((await refused(none)).status).toBe(400);
	});

	test("core's problems come back as words and write nothing (amount zero, a day out of range, an unknown envelope)", async () => {
		const before = await count("entries");
		for (const change of [{ amountCents: 0 }, { date: "2030-01-01" }, { envelopeId: "nope" }, { note: "" }]) {
			const res = await post("/api/entries", "morticia", {
				kind: "add",
				...shoes,
				...change,
				requestId: requestId(),
			});
			const body = await answerOf(res);
			expect(res.status).toBe(200);
			expect(body.kind).toBe("problem");
			expect(body.problems?.length ?? 0).toBeGreaterThan(0);
		}
		expect(await count("entries")).toBe(before);
	});

	test("nobody signed in: 401 before anything is read", async () => {
		const res = await post("/api/entries", "nobody", { kind: "add", ...shoes, requestId: requestId() });
		expect((await refused(res)).status).toBe(401);
	});

	test("another person's private envelope can't be picked, by its real id or its opaque one", async () => {
		const before = await count("entries");
		for (const envelopeId of ["trains", "private-1"]) {
			const res = await post("/api/entries", "morticia", {
				kind: "add",
				...shoes,
				envelopeId,
				requestId: requestId(),
			});
			const body = await answerOf(res);
			expect(body.kind, envelopeId).toBe("problem");
		}
		expect(await count("entries")).toBe(before);
	});
});

describe("POST /api/entries: Add it with a pull", () => {
	beforeAll(async () => {
		// Groceries are $20 over for the week (the mock household's "over" state, as rows).
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('entry-900', '2026-12-02', -11000, 'posted', 'bank', 0, 'Graveside Grocer', 'household', 'gomez', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		);
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('entry-900', 0, 'groceries', 11000)`,
		);
	});

	const overRequest = { amountCents: 3_000, note: "snacks", date: "2026-12-03", envelopeId: "groceries" };

	test("an accepted pull writes the entry and the move together, and the audit line", async () => {
		const snapshot = partnerSnapshotSchema.parse(
			await (await call("/api/snapshot/partner", { as: "morticia" })).json(),
		);
		const check = partnerCheck(snapshot, overRequest, new Date(NOW));
		const offer = check.ok ? check.pulls.at(0) : undefined;
		expect(offer).toBeDefined();
		if (offer === undefined) return;
		const id = requestId();
		const res = await post("/api/entries", "morticia", {
			kind: "add",
			...overRequest,
			pull: { fromEnvelopeId: offer.fromEnvelopeId, cents: offer.cents },
			requestId: id,
		});
		const body = await answerOf(res);
		expect(body.kind).toBe("write");
		expect(body.message).toContain("moved");
		expect(
			await all(
				`SELECT from_envelope_id, to_envelope_id, cents, by_person_id, made_on FROM envelope_moves WHERE id = 'move-${id}'`,
			),
		).toEqual([
			{
				from_envelope_id: offer.fromEnvelopeId,
				to_envelope_id: "groceries",
				cents: offer.cents,
				by_person_id: "morticia",
				made_on: "2026-12-03",
			},
		]);
		expect(await count("entries", `id = 'entry-${id}'`)).toBe(1);
		// A repeat moves nothing more.
		await post("/api/entries", "morticia", {
			kind: "add",
			...overRequest,
			pull: { fromEnvelopeId: offer.fromEnvelopeId, cents: offer.cents },
			requestId: id,
		});
		expect(await count("envelope_moves", `id = 'move-${id}'`)).toBe(1);
	});

	test("a pull smaller than the shortfall is 'changed': nothing is written", async () => {
		const entries = await count("entries");
		const moves = await count("envelope_moves");
		const res = await post("/api/entries", "morticia", {
			kind: "add",
			...overRequest,
			amountCents: 9_000,
			pull: { fromEnvelopeId: "shopping", cents: 100 },
			requestId: requestId(),
		});
		const body = await answerOf(res);
		expect(body.kind).toBe("changed");
		expect(await count("entries")).toBe(entries);
		expect(await count("envelope_moves")).toBe(moves);
	});
});

describe("POST /api/entries: Add a charge", () => {
	test("Admin and Member may add a charge; no pull is allowed", async () => {
		for (const as of ["gomez", "morticia"] as const) {
			const id = requestId();
			const res = await post("/api/entries", as, { kind: "charge", ...shoes, requestId: id });
			expect((await answerOf(res)).kind).toBe("write");
			expect(await all(`SELECT owner, created_by FROM entries WHERE id = 'entry-${id}'`)).toEqual([
				{ owner: as, created_by: as },
			]);
		}
	});

	test("a charge's repeat answers the same way", async () => {
		const id = requestId();
		const first = await (
			await post("/api/entries", "gomez", { kind: "charge", ...shoes, requestId: id })
		).json();
		const again = await (
			await post("/api/entries", "gomez", { kind: "charge", ...shoes, requestId: id })
		).json();
		expect(again).toEqual(first);
		expect(await count("entries", `id = 'entry-${id}'`)).toBe(1);
	});
});

describe("PATCH /api/entries/:id/note", () => {
	beforeAll(async () => {
		// A locked entry (Posted and confirmed by reconcile) with nothing to say what it was for, and one with a private tag.
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
			 VALUES ('entry-910', '2026-11-28', -2000, 'posted', 'bank', 1, 'Venmo', 'morticia', '2026-11-28T12:00:00Z', '2026-11-28T12:00:00Z')`,
		);
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
			 VALUES ('entry-911', '2026-11-29', -1500, 'posted', 'bank', 1, 'Zelle #trains', 'gomez', '2026-11-29T12:00:00Z', '2026-11-29T12:00:00Z')`,
		);
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('entry-911', 0, 'trains', 1500)`,
		);
	});

	test("a locked entry's note can be saved, and nothing else about it changes", async () => {
		const [before] = await all(`SELECT * FROM entries WHERE id = 'entry-910'`);
		const res = await post(
			"/api/entries/entry-910/note",
			"morticia",
			{ amountCents: -2_000, text: "swim lessons" },
			"PATCH",
		);
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({
			kind: "saved",
			entryId: "entry-910",
			note: "Venmo - swim lessons",
		});
		const [after] = await all(`SELECT * FROM entries WHERE id = 'entry-910'`);
		expect(after).toEqual({
			...before,
			note: "Venmo - swim lessons",
			updated_at: "2026-12-03T15:00:00.000Z",
		});
		const lines = await all(
			`SELECT actor_id, action, before, after FROM audit_log WHERE record_id = 'entry-910'`,
		);
		expect(lines).toEqual([
			{
				actor_id: "morticia",
				action: "update",
				before: '{"note":"Venmo"}',
				after: '{"note":"Venmo - swim lessons"}',
			},
		]);
	});

	test("saving again is a problem: it has a note now", async () => {
		const res = await post(
			"/api/entries/entry-910/note",
			"morticia",
			{ amountCents: -2_000, text: "again" },
			"PATCH",
		);
		expect(await res.json()).toMatchObject({ kind: "problem" });
		expect((await all(`SELECT note FROM entries WHERE id = 'entry-910'`)).at(0)?.note).toBe(
			"Venmo - swim lessons",
		);
	});

	test("an entry that doesn't need a note, a wrong amount or no such entry change nothing", async () => {
		const before = await all(`SELECT id, note, updated_at FROM entries ORDER BY id`);
		for (const [id, amountCents] of [
			["entry-001", -8_740],
			["entry-911", -9],
			["entry-nope", -1],
		] as const) {
			const res = await post(`/api/entries/${id}/note`, "morticia", { amountCents, text: "x ok" }, "PATCH");
			expect((await answerOf(res)).kind, id).toBe("problem");
		}
		expect(await all(`SELECT id, note, updated_at FROM entries ORDER BY id`)).toEqual(before);
	});

	test("another person's private tag stays in the stored note, and the answer masks it", async () => {
		const res = await post(
			"/api/entries/entry-911/note",
			"morticia",
			{ amountCents: -1_500, text: "track" },
			"PATCH",
		);
		const body = await answerOf(res);
		expect(body.kind).toBe("saved");
		expect(body.note).toBe("Zelle - track #private");
		expect((await all(`SELECT note FROM entries WHERE id = 'entry-911'`)).at(0)?.note).toBe(
			"Zelle - track #trains",
		);
	});

	test("an entry that changed since it was read is refused and leaves no audit line", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
			 VALUES ('entry-912', '2026-11-30', -700, 'posted', 'bank', 1, 'Zelle', 'morticia', '2026-11-30T12:00:00Z', '2026-11-30T12:00:00Z')`,
		);
		const viewer = { id: "morticia", name: "Morticia", role: "member" as const };
		const clock = {
			now: new Date(NOW),
			today: parseIsoDate("2026-12-03"),
			timeZone: "America/New_York",
			overridden: true,
		};
		const stale = await persistNote(createDb(env.DB), {
			entryId: "entry-912",
			viewer,
			clock,
			oldNote: "Zelle ",
			newNote: "Zelle - x",
		});
		expect(stale).toBe(false);
		expect(await count("audit_log", `record_id = 'entry-912'`)).toBe(0);
		expect((await all(`SELECT note FROM entries WHERE id = 'entry-912'`)).at(0)?.note).toBe("Zelle");
		const fresh = await persistNote(createDb(env.DB), {
			entryId: "entry-912",
			viewer,
			clock,
			oldNote: "Zelle",
			newNote: "Zelle - x",
		});
		expect(fresh).toBe(true);
		expect(await count("audit_log", `record_id = 'entry-912'`)).toBe(1);
	});

	test("a body with anything but the amount and text is a 400", async () => {
		const res = await post(
			"/api/entries/entry-912/note",
			"morticia",
			{ amountCents: -700, text: "x", note: "Zelle - hacked" },
			"PATCH",
		);
		expect((await refused(res)).status).toBe(400);
	});
});

describe("POST /api/envelope-moves", () => {
	const move = { fromEnvelopeId: "shopping", toEnvelopeId: "eatingout", cents: 500 };

	test("writes the move for the session person, today, and an audit line; a repeat writes nothing more", async () => {
		const id = requestId();
		const res = await post("/api/envelope-moves", "morticia", { ...move, requestId: id });
		expect(await res.json()).toMatchObject({
			kind: "write",
			message: "Moved $5.00 from Shopping to Eating out.",
		});
		expect(await all(`SELECT * FROM envelope_moves WHERE id = 'move-${id}'`)).toMatchObject([
			{
				from_envelope_id: "shopping",
				to_envelope_id: "eatingout",
				cents: 500,
				by_person_id: "morticia",
				made_on: "2026-12-03",
				period_start: "2026-12-01",
			},
		]);
		const first = await (await post("/api/envelope-moves", "morticia", { ...move, requestId: id })).json();
		expect(first).toMatchObject({ kind: "write" });
		expect(await count("envelope_moves", `id = 'move-${id}'`)).toBe(1);
		expect(await count("audit_log", `record_id = 'move-${id}'`)).toBe(1);
		const other = await post("/api/envelope-moves", "gomez", { ...move, requestId: id });
		expect((await refused(other)).status).toBe(409);
	});

	test("more than is left, the same envelope twice, or someone's private envelope: a problem, nothing written", async () => {
		const before = await count("envelope_moves");
		for (const change of [
			{ cents: 9_999_00 },
			{ toEnvelopeId: "shopping" },
			{ toEnvelopeId: "trains" },
			{ toEnvelopeId: "private-1" },
			{ cents: 0 },
		]) {
			const res = await post("/api/envelope-moves", "morticia", {
				...move,
				...change,
				requestId: requestId(),
			});
			expect((await answerOf(res)).kind, JSON.stringify(change)).toBe("problem");
		}
		expect(await count("envelope_moves")).toBe(before);
	});

	test("the Admin may move too; a body with a person in it is refused", async () => {
		const res = await post("/api/envelope-moves", "gomez", { ...move, requestId: requestId() });
		expect((await answerOf(res)).kind).toBe("write");
		const sneaky = await post("/api/envelope-moves", "gomez", {
			...move,
			by: "morticia",
			requestId: requestId(),
		});
		expect((await refused(sneaky)).status).toBe(400);
	});
});

describe("nothing else is writable from these pages", () => {
	test("entries can't be replaced, deleted or changed through any route; the Admin stubs still refuse", async () => {
		for (const [method, path] of [
			["PUT", "/api/entries/entry-001"],
			["DELETE", "/api/entries/entry-001"],
			["PATCH", "/api/entries/entry-001"],
			["POST", "/api/entries/entry-001/note"],
			["PUT", "/api/envelope-moves"],
		] as const) {
			const res = await call(path, { as: "gomez", method, body: {} });
			expect([404, 405], `${method} ${path}`).toContain(res.status);
		}
		const stub = await call("/api/settings/cushion", { as: "morticia", method: "PUT", body: {} });
		expect(stub.status).toBe(403);
		const admin = await call("/api/entries/entry-001/unlock", { as: "gomez", method: "POST" });
		expect(admin.status).toBe(501);
	});
});
