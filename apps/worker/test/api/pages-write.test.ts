import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, test } from "vitest";
import { z } from "zod";
import { parseIsoDate, partnerAdd, partnerCheck } from "@home-budget/core";
import { partnerSnapshotSchema } from "@home-budget/core/wire";
import { safely } from "../../src/api/routes/pages.ts";
import { persistAdd, persistNote } from "../../src/api/writes.ts";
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
// $30.00: with the default sales tax each Add it takes $32.18 (MR-182), and the Shopping envelope has to last the whole file.
const shoes = { amountCents: 3_000, note: "shoes", date: "2026-12-03" };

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
			message: 'Added $32.18 ($30.00 plus $2.18 sales tax) for "shoes" on Thu, Dec 3 to Shopping.',
		});
		const [row] = await all(`SELECT * FROM entries WHERE id = 'entry-${id}'`);
		expect(row).toMatchObject({
			date: "2026-12-03",
			amount_cents: -3_218,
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
		).toEqual([{ envelope_id: "shopping", cents: 3_218, position: 0 }]);
		const [audit] = await all(`SELECT * FROM audit_log WHERE record_id = 'entry-${id}'`);
		expect(audit).toMatchObject({
			actor_kind: "person",
			actor_id: "morticia",
			action: "create",
			table_name: "entries",
		});
	});

	test("noTax writes the price as typed, and says so (MR-182)", async () => {
		const id = requestId();
		const res = await post("/api/entries", "morticia", {
			kind: "add",
			...shoes,
			noTax: true,
			requestId: id,
		});
		expect(await res.json()).toMatchObject({
			kind: "write",
			message: 'Added $30.00 (no sales tax) for "shoes" on Thu, Dec 3.',
		});
		expect(await all(`SELECT amount_cents FROM entries WHERE id = 'entry-${id}'`)).toEqual([
			{ amount_cents: -3_000 },
		]);
	});

	test("placeId writes the total at that place's rate, and an unknown place writes nothing (MR-182)", async () => {
		const id = requestId();
		const res = await post("/api/entries", "morticia", {
			kind: "add",
			...shoes,
			placeId: "omaha-ne",
			requestId: id,
		});
		// $30.00 at Omaha's 7% is $2.10.
		expect(await res.json()).toMatchObject({
			kind: "write",
			message: 'Added $32.10 ($30.00 plus $2.10 sales tax) for "shoes" on Thu, Dec 3.',
		});
		expect(await all(`SELECT amount_cents FROM entries WHERE id = 'entry-${id}'`)).toEqual([
			{ amount_cents: -3_210 },
		]);
		const before = await count("entries");
		const bad = await post("/api/entries", "morticia", {
			kind: "add",
			...shoes,
			placeId: "atlantis",
			requestId: requestId(),
		});
		expect(await bad.json()).toMatchObject({ kind: "problem" });
		expect(await count("entries")).toBe(before);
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
		for (const kind of ["add", "charge"] as const) {
			for (const envelopeId of ["trains", "private-1"]) {
				const res = await post("/api/entries", "morticia", {
					kind,
					...shoes,
					envelopeId,
					requestId: requestId(),
				});
				const body = await answerOf(res);
				expect(body, `${kind} ${envelopeId}`).toMatchObject({
					kind: "problem",
					problems: ["Pick one of the envelopes, or No envelope."],
				});
			}
		}
		expect(await count("entries")).toBe(before);
		// An envelope that doesn't exist is answered the same way: she can't tell them apart.
		const nope = await answerOf(
			await post("/api/entries", "morticia", {
				kind: "add",
				...shoes,
				envelopeId: "nope",
				requestId: requestId(),
			}),
		);
		expect(nope.problems).toEqual(["Pick one of the envelopes, or No envelope."]);
	});

	test("its creator can still pick it", async () => {
		const res = await post("/api/entries", "gomez", {
			kind: "add",
			...shoes,
			envelopeId: "trains",
			requestId: requestId(),
		});
		expect((await answerOf(res)).kind).toBe("write");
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
				`SELECT from_envelope_id, to_envelope_id, cents, by_person_id, made_on FROM envelope_moves WHERE id = 'pullmove-${id}'`,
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
		expect(await count("envelope_moves", `id = 'pullmove-${id}'`)).toBe(1);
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
			 VALUES ('entry-911', '2026-11-29', -1500, 'posted', 'bank', 1, 'Venmo #trains', 'gomez', '2026-11-29T12:00:00Z', '2026-11-29T12:00:00Z')`,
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

	test("only the member adds a Venmo note: the admin is told who does, and nothing is written", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
			 VALUES ('entry-960', '2026-11-30', -700, 'posted', 'bank', 1, 'Venmo', 'morticia', '2026-11-30T12:00:00Z', '2026-11-30T12:00:00Z')`,
		);
		const before = await all(`SELECT * FROM entries WHERE id = 'entry-960'`);
		const res = await post(
			"/api/entries/entry-960/note",
			"gomez",
			{ amountCents: -700, text: "tutor" },
			"PATCH",
		);
		expect(await res.json()).toEqual({ kind: "problem", problems: ["Venmo notes are added by Morticia."] });
		expect(await all(`SELECT * FROM entries WHERE id = 'entry-960'`)).toEqual(before);
		expect(await all(`SELECT 1 FROM audit_log WHERE record_id = 'entry-960'`)).toEqual([]);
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
		expect(body.note).toBe("Venmo - track #private");
		expect((await all(`SELECT note FROM entries WHERE id = 'entry-911'`)).at(0)?.note).toBe(
			"Venmo - track #trains",
		);
	});

	test("an entry that changed since it was read is refused and leaves no audit line", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
			 VALUES ('entry-912', '2026-11-30', -700, 'posted', 'bank', 1, 'Venmo', 'morticia', '2026-11-30T12:00:00Z', '2026-11-30T12:00:00Z')`,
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
			oldNote: "Venmo ",
			amountCents: -700,
			newNote: "Venmo - x",
		});
		expect(stale).toBe(false);
		expect(await count("audit_log", `record_id = 'entry-912'`)).toBe(0);
		// An amount that changed since it was read refuses the write too, in the audit line and in the UPDATE.
		const moved = await persistNote(createDb(env.DB), {
			entryId: "entry-912",
			viewer,
			clock,
			oldNote: "Venmo",
			amountCents: -701,
			newNote: "Venmo - x",
		});
		expect(moved).toBe(false);
		expect(await count("audit_log", `record_id = 'entry-912'`)).toBe(0);
		expect((await all(`SELECT note FROM entries WHERE id = 'entry-912'`)).at(0)?.note).toBe("Venmo");
		const fresh = await persistNote(createDb(env.DB), {
			entryId: "entry-912",
			viewer,
			clock,
			oldNote: "Venmo",
			amountCents: -700,
			newNote: "Venmo - x",
		});
		expect(fresh).toBe(true);
		expect(await count("audit_log", `record_id = 'entry-912'`)).toBe(1);
	});

	test("a body with anything but the amount and text is a 400", async () => {
		const res = await post(
			"/api/entries/entry-912/note",
			"morticia",
			{ amountCents: -700, text: "x", note: "Venmo - hacked" },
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
			{ fromEnvelopeId: "trains" },
			{ fromEnvelopeId: "private-1" },
			{ cents: 0 },
		]) {
			const res = await post("/api/envelope-moves", "morticia", {
				...move,
				...change,
				requestId: requestId(),
			});
			expect((await answerOf(res)).kind, JSON.stringify(change)).toBe("problem");
		}
		for (const change of [
			{ toEnvelopeId: "trains" },
			{ toEnvelopeId: "private-1" },
			{ fromEnvelopeId: "trains" },
			{ fromEnvelopeId: "private-1" },
		]) {
			const res = await post("/api/envelope-moves", "morticia", {
				...move,
				...change,
				requestId: requestId(),
			});
			expect(await answerOf(res), JSON.stringify(change)).toMatchObject({
				problems: ["Pick two of the envelopes."],
			});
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
		// The day's unlock isn't built: still an Admin-only 501.
		const admin = await call("/api/days/2026-12-01/unlock", { as: "gomez", method: "POST" });
		expect(admin.status).toBe(501);
	});
});

describe("numbers a request chooses", () => {
	const HUGE = 9_007_199_254_740_991;

	test("an amount near the safe-integer limit is refused (400), so it can never poison a later total", async () => {
		const entries = await count("entries");
		for (const kind of ["add", "charge"] as const) {
			for (const who of ["morticia", "gomez"] as const) {
				const res = await post("/api/entries", who, {
					kind,
					...shoes,
					amountCents: HUGE,
					requestId: requestId(),
				});
				expect((await refused(res)).code, `${kind} ${who}`).toBe("invalid_request");
			}
		}
		expect(await count("entries")).toBe(entries);
		// Everyone can still add and read afterwards (this used to be a 500 for both people).
		for (const who of ["morticia", "gomez"] as const) {
			const res = await post("/api/entries", who, { kind: "add", ...shoes, requestId: requestId() });
			expect(res.status, who).toBe(200);
			expect((await call("/api/snapshot/partner", { as: who })).status).toBe(200);
			expect((await call("/api/snapshot/dashboard", { as: who })).status).toBe(200);
		}
	});

	test("the bound is on every number a write carries: amount, pull, note amount and move", async () => {
		const over = 1_000_000_001;
		const bad = [
			post("/api/entries", "morticia", { kind: "add", ...shoes, amountCents: over, requestId: requestId() }),
			post("/api/entries", "morticia", {
				kind: "add",
				...shoes,
				pull: { fromEnvelopeId: "shopping", cents: over },
				requestId: requestId(),
			}),
			post("/api/entries/entry-910/note", "morticia", { amountCents: -over, text: "x" }, "PATCH"),
			post("/api/envelope-moves", "morticia", {
				fromEnvelopeId: "shopping",
				toEnvelopeId: "eatingout",
				cents: over,
				requestId: requestId(),
			}),
		];
		for (const res of await Promise.all(bad)) expect((await refused(res)).status).toBe(400);
		// Exactly at the bound is a number (the household's own cap, below, is what stops a real purchase).
		const at = await post("/api/envelope-moves", "morticia", {
			fromEnvelopeId: "shopping",
			toEnvelopeId: "eatingout",
			cents: 1_000_000_000,
			requestId: requestId(),
		});
		expect(at.status).toBe(200);
		expect((await answerOf(at)).kind).toBe("problem");
	});

	test("the household's cap (Settings) refuses a purchase at or above it, in words, and writes nothing", async () => {
		const entries = await count("entries");
		for (const kind of ["add", "charge"] as const) {
			const res = await post("/api/entries", "morticia", {
				kind,
				...shoes,
				amountCents: 10_000_000,
				requestId: requestId(),
			});
			const body = await answerOf(res);
			expect(body.kind).toBe("problem");
			expect(body.problems?.join(" ")).toContain("limit");
		}
		expect(await count("entries")).toBe(entries);
	});

	test("a number too big to add exactly comes back as words, never a 500", () => {
		const answer = safely(() => {
			throw new RangeError("not exact");
		});
		expect(answer.kind).toBe("problem");
		expect(safely(() => ({ kind: "saved" as const })).kind).toBe("saved");
		expect(() =>
			safely(() => {
				throw new TypeError("a real bug");
			}),
		).toThrow(TypeError);
	});
});

describe("request ids and the two write routes", () => {
	const move = { fromEnvelopeId: "shopping", toEnvelopeId: "eatingout", cents: 100 };

	test("an id used for an entry can't be used for a move, nor the other way round (409, never a 500)", async () => {
		const a = requestId();
		expect((await post("/api/entries", "morticia", { kind: "add", ...shoes, requestId: a })).status).toBe(
			200,
		);
		expect(
			(await refused(await post("/api/envelope-moves", "morticia", { ...move, requestId: a }))).code,
		).toBe("conflict");
		const b = requestId();
		expect((await post("/api/envelope-moves", "morticia", { ...move, requestId: b })).status).toBe(200);
		expect(
			(await refused(await post("/api/entries", "morticia", { kind: "add", ...shoes, requestId: b }))).code,
		).toBe("conflict");
		expect(await count("entries", `id = 'entry-${b}'`)).toBe(0);
		expect(await count("envelope_moves", `id = 'move-${a}'`)).toBe(0);
	});
});

describe("a write is all or nothing", () => {
	test("a failing second insert leaves no entry, no part and no audit line behind", async () => {
		const snapshot = partnerSnapshotSchema.parse(
			await (await call("/api/snapshot/partner", { as: "morticia" })).json(),
		);
		const result = partnerAdd(snapshot, { ...shoes, envelopeId: "shopping" }, new Date(NOW));
		expect(result.kind).toBe("write");
		if (result.kind !== "write") return;
		const plan = {
			...result.plan,
			entry: { ...result.plan.entry, parts: [{ envelopeId: "no-such-envelope", cents: 3_218 }] },
		};
		const before = [await count("entries"), await count("entry_parts"), await count("audit_log")];
		await expect(
			persistAdd(createDb(env.DB), {
				requestId: "atomic-0001",
				viewer: { id: "morticia", name: "Morticia", role: "member" },
				clock: {
					now: new Date(NOW),
					today: parseIsoDate("2026-12-03"),
					timeZone: "America/New_York",
					overridden: true,
				},
				plan,
				answer: result,
			}),
		).rejects.toThrow();
		expect([await count("entries"), await count("entry_parts"), await count("audit_log")]).toEqual(before);
		expect(await count("entries", `id = 'entry-atomic-0001'`)).toBe(0);
	});
});

describe("what a note save answers", () => {
	beforeAll(async () => {
		for (const n of [913, 914]) {
			await sql(
				`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
				 VALUES ('entry-${String(n)}', '2026-11-28', -1000, 'posted', 'bank', 1, 'Venmo', 'morticia', '2026-11-28T12:00:00Z', '2026-11-28T12:00:00Z')`,
			);
		}
	});

	test("a tag the Member types is answered the same whether or not it is another person's private tag", async () => {
		// "trains" is Gomez's private envelope; "nosuchtag" is nothing. The Member can't tell them apart by what comes back.
		const real = await answerOf(
			await post(
				"/api/entries/entry-913/note",
				"morticia",
				{ amountCents: -1_000, text: "ok #trains" },
				"PATCH",
			),
		);
		const none = await answerOf(
			await post(
				"/api/entries/entry-914/note",
				"morticia",
				{ amountCents: -1_000, text: "ok #nosuchtag" },
				"PATCH",
			),
		);
		expect(real.kind).toBe("saved");
		expect(none.kind).toBe(real.kind);
		expect(real.message?.replace("#trains", "#tag")).toBe(none.message?.replace("#nosuchtag", "#tag"));
		// Her own words come back as she typed them (nothing she typed is masked or checked against rows she can't see).
		expect(real.note).toBe("Venmo - ok #trains");
		expect(none.note).toBe("Venmo - ok #nosuchtag");
	});

	test("Add it answers a typed private tag the same way: from the Member's own view", async () => {
		const withReal = await answerOf(
			await post("/api/entries", "morticia", {
				kind: "add",
				amountCents: 500,
				note: "tiny #trains",
				date: "2026-12-03",
				requestId: requestId(),
			}),
		);
		const withNone = await answerOf(
			await post("/api/entries", "morticia", {
				kind: "add",
				amountCents: 500,
				note: "tiny #nosuchtag",
				date: "2026-12-03",
				requestId: requestId(),
			}),
		);
		expect(withReal.kind).toBe(withNone.kind);
	});
});

describe("request size", () => {
	test("a write body over 16 KB is a 413 in the one error shape, before it is read", async () => {
		const big = "x".repeat(20_000);
		const answers = [
			await post("/api/entries", "morticia", { kind: "add", ...shoes, note: big, requestId: requestId() }),
			await post("/api/entries/entry-910/note", "morticia", { amountCents: -2_000, text: big }, "PATCH"),
			await post("/api/envelope-moves", "morticia", {
				fromEnvelopeId: "shopping",
				toEnvelopeId: big,
				cents: 100,
				requestId: requestId(),
			}),
		];
		for (const res of answers) {
			expect(await refused(res)).toMatchObject({ status: 413, code: "payload_too_large" });
		}
	});
});
