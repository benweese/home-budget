import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { partnerCheck } from "@home-budget/core";
import { partnerSnapshotSchema, undoResultSchema } from "@home-budget/core/wire";
import { call, NOW, refused, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
let counter = 0;
const requestId = (): string => `undo-req-${String((counter += 1)).padStart(4, "0")}`;

const add = async (as: Who, extra: Record<string, unknown> = {}, now: string = NOW) => {
	const id = requestId();
	const res = await call("/api/entries", {
		as,
		method: "POST",
		now,
		body: {
			kind: "add",
			amountCents: 1_500,
			note: "socks",
			date: "2026-12-03",
			envelopeId: "shopping",
			requestId: id,
			...extra,
		},
	});
	expect(await res.json()).toMatchObject({ kind: "write" });
	return `entry-${id}`;
};
const undo = (as: Who, entryId: string, id: string = requestId(), now: string = NOW) =>
	call(`/api/entries/${entryId}/undo`, { as, method: "POST", body: { requestId: id }, now });
const answer = async (res: Response) => undoResultSchema.parse(await res.json());

describe("POST /api/entries/:id/undo", () => {
	test("the person who added an entry takes it back: it is archived, not deleted, with an audit line", async () => {
		const id = await add("morticia");
		const res = await undo("morticia", id);
		expect(res.status).toBe(200);
		expect(await answer(res)).toEqual({
			kind: "undone",
			entryId: id,
			movedBack: false,
			message: "Undone. The entry is archived, not deleted.",
		});
		expect(await rows(`SELECT archived_at FROM entries WHERE id = '${id}'`)).toEqual([
			{ archived_at: "2026-12-03T15:00:00.000Z" },
		]);
		const lines = await rows(
			`SELECT actor_id, action, table_name FROM audit_log WHERE record_id = '${id}' ORDER BY id`,
		);
		expect(lines).toEqual([
			{ actor_id: "morticia", action: "create", table_name: "entries" },
			{ actor_id: "morticia", action: "archive", table_name: "entries" },
		]);
		// Gone from the lists: the entry list no longer has it, and the parts are kept.
		const list = await (await call("/api/entries?from=2026-12-01&to=2026-12-31", { as: "morticia" })).text();
		expect(list).not.toContain(id);
		expect(await rows(`SELECT COUNT(*) AS n FROM entry_parts WHERE entry_id = '${id}'`)).toEqual([{ n: 1 }]);
	});

	test("the admin may undo what Morticia added", async () => {
		const id = await add("morticia");
		expect(await answer(await undo("gomez", id))).toMatchObject({ kind: "undone", entryId: id });
	});

	test("a Member can't undo the admin's entry: a refusal in plain words, nothing written", async () => {
		const id = await add("gomez");
		const before = await rows(`SELECT COUNT(*) AS n FROM audit_log`);
		const res = await undo("morticia", id);
		expect(res.status).toBe(200);
		expect(await answer(res)).toEqual({
			kind: "refused",
			reason: "not-yours",
			message: "Only the person who added this, or the admin, can undo it.",
		});
		expect(await rows(`SELECT archived_at FROM entries WHERE id = '${id}'`)).toEqual([{ archived_at: null }]);
		expect(await rows(`SELECT COUNT(*) AS n FROM audit_log`)).toEqual(before);
	});

	test("a repeat of the same request gets the first answer; another person reusing the id is a 409", async () => {
		const id = await add("morticia");
		const request = requestId();
		const first = await answer(await undo("morticia", id, request));
		const lines = await rows(`SELECT COUNT(*) AS n FROM audit_log`);
		expect(await answer(await undo("morticia", id, request))).toEqual(first);
		expect(await rows(`SELECT COUNT(*) AS n FROM audit_log`)).toEqual(lines);
		expect(await refused(await undo("gomez", id, request))).toMatchObject({ status: 409, code: "conflict" });
		// A new request on the same entry says it was already undone.
		expect(await answer(await undo("morticia", id))).toMatchObject({
			kind: "refused",
			reason: "already-undone",
		});
	});

	test("the request id of the Add it itself needs a new request to undo, said in words", async () => {
		const id = requestId();
		await call("/api/entries", {
			as: "morticia",
			method: "POST",
			body: { kind: "add", amountCents: 1_500, note: "socks", date: "2026-12-03", requestId: id },
		});
		const res = await undo("morticia", `entry-${id}`, id);
		expect(await refused(res)).toMatchObject({
			status: 409,
			code: "conflict",
			message: "That request id was already used to add this entry. Make a new request to undo it.",
		});
		expect(await rows(`SELECT archived_at FROM entries WHERE id = 'entry-${id}'`)).toEqual([
			{ archived_at: null },
		]);
		expect(await answer(await undo("morticia", `entry-${id}`))).toMatchObject({ kind: "undone" });
	});

	test("a Member probing ids learns nothing: someone else's, a bank entry and a missing one all read 'not yours'", async () => {
		const mine = await add("gomez");
		const archived = await add("gomez");
		await undo("gomez", archived);
		for (const id of [mine, archived, "entry-001", "entry-no-such-row"]) {
			expect(await answer(await undo("morticia", id))).toMatchObject({
				kind: "refused",
				reason: "not-yours",
			});
		}
	});

	test("a note saved after Add it changes the entry: undo refuses", async () => {
		const id = await add("morticia");
		await sql(
			`UPDATE entries SET note = 'socks and a hat', updated_at = '2026-12-03T16:00:00.000Z' WHERE id = '${id}'`,
		);
		expect(await answer(await undo("morticia", id))).toMatchObject({ kind: "refused", reason: "changed" });
		expect(await rows(`SELECT archived_at FROM entries WHERE id = '${id}'`)).toEqual([{ archived_at: null }]);
	});

	test("a later audit line alone (even with an untouched row) also refuses", async () => {
		const id = await add("morticia");
		await sql(
			`INSERT INTO audit_log (at, actor_kind, actor_id, action, table_name, record_id) VALUES ('2026-12-03T15:30:00.000Z', 'person', 'gomez', 'update', 'entries', '${id}')`,
		);
		expect(await answer(await undo("morticia", id))).toMatchObject({ kind: "refused", reason: "changed" });
	});

	test("a Posted entry refuses: locked when reconcile confirmed it, changed otherwise", async () => {
		const locked = await add("morticia");
		await sql(`UPDATE entries SET status = 'posted', confirmed = 1 WHERE id = '${locked}'`);
		expect(await answer(await undo("morticia", locked))).toMatchObject({ kind: "refused", reason: "locked" });
		const posted = await add("morticia");
		await sql(`UPDATE entries SET status = 'posted' WHERE id = '${posted}'`);
		expect(await answer(await undo("morticia", posted))).toMatchObject({
			kind: "refused",
			reason: "changed",
		});
	});

	test("an entry no person added (from the bank, or seeded with no creator) can't be undone, even by the admin", async () => {
		expect(await answer(await undo("gomez", "entry-001"))).toMatchObject({
			kind: "refused",
			reason: "not-added-by-person",
		});
		expect(await answer(await undo("gomez", "entry-no-such-row"))).toMatchObject({
			kind: "refused",
			reason: "not-found",
		});
	});

	test("an accepted pull's envelope move goes back with the entry", async () => {
		// Groceries are $20 over for the week, so a $30 snack offers a pull from another envelope.
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('entry-900', '2026-12-02', -11000, 'posted', 'bank', 0, 'Graveside Grocer', 'household', 'gomez', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		);
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('entry-900', 0, 'groceries', 11000)`,
		);
		const snapshot = partnerSnapshotSchema.parse(
			await (await call("/api/snapshot/partner", { as: "morticia" })).json(),
		);
		const request = { amountCents: 3_000, note: "snacks", date: "2026-12-03", envelopeId: "groceries" };
		const check = partnerCheck(snapshot, request, new Date(NOW));
		const offer = check.ok ? check.pulls.at(0) : undefined;
		if (offer === undefined) throw new Error("the seed should offer a pull here");
		const id = requestId();
		const added = await call("/api/entries", {
			as: "morticia",
			method: "POST",
			body: {
				kind: "add",
				...request,
				pull: { fromEnvelopeId: offer.fromEnvelopeId, cents: offer.cents },
				requestId: id,
			},
		});
		expect(await added.json()).toMatchObject({ kind: "write" });
		expect(await rows(`SELECT archived_at FROM envelope_moves WHERE id = 'pullmove-${id}'`)).toEqual([
			{ archived_at: null },
		]);
		const out = await answer(await undo("morticia", `entry-${id}`));
		expect(out).toMatchObject({ kind: "undone", movedBack: true });
		expect(out.kind === "undone" && out.message).toContain("move between envelopes");
		expect(await rows(`SELECT archived_at FROM envelope_moves WHERE id = 'pullmove-${id}'`)).toEqual([
			{ archived_at: "2026-12-03T15:00:00.000Z" },
		]);
		const lines = await rows(
			`SELECT table_name, action FROM audit_log WHERE record_id IN ('entry-${id}', 'pullmove-${id}') ORDER BY id`,
		);
		expect(lines).toEqual([
			{ table_name: "entries", action: "create" },
			{ table_name: "entries", action: "archive" },
			{ table_name: "envelope_moves", action: "archive" },
		]);
	});

	test("the clock override sets the moment written", async () => {
		const id = await add("morticia", {}, "2026-12-03T16:00:00Z");
		await undo("morticia", id, requestId(), "2026-12-03T16:30:00Z");
		expect(await rows(`SELECT archived_at FROM entries WHERE id = '${id}'`)).toEqual([
			{ archived_at: "2026-12-03T16:30:00.000Z" },
		]);
	});

	test("an unsigned request is 401 and a bad body is 400", async () => {
		expect(
			(await call("/api/entries/entry-001/undo", { method: "POST", body: { requestId: "undo-req-9999" } }))
				.status,
		).toBe(401);
		const bad = await call("/api/entries/entry-001/undo", { as: "morticia", method: "POST", body: {} });
		expect(await refused(bad)).toMatchObject({ status: 400, code: "invalid_request" });
	});
});
