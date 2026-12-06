import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { ledgerView, parseIsoDate, PRIVATE_DESCRIPTION, type LedgerDay } from "@home-budget/core";
import { ledgerSnapshotSchema } from "@home-budget/core/wire";
import { createDb } from "../../src/db/index.ts";
import { persistReorder } from "../../src/api/ledger-writes.ts";
import { call, NOW, refused, seedApi, type Who } from "./helpers.ts";

seedApi();

const all = async (query: string): Promise<Record<string, unknown>[]> => {
	const { results } = await env.DB.prepare(query).all();
	return results;
};

let counter = 0;
const requestId = (): string => `order-request-${String((counter += 1)).padStart(4, "0")}`;

const Answer = z.looseObject({
	ok: z.boolean().optional(),
	kind: z.string().optional(),
	message: z.string().optional(),
	day: z.string().optional(),
	usual: z.boolean().optional(),
	confirmation: z.string().optional(),
	entryId: z.string().optional(),
	undoId: z.string().optional(),
});
const read = async (res: Response) => Answer.parse(await res.json());

/** Adds a transaction on `date` as `as` and returns its id. */
async function add(as: Who, note: string, date: string, over: Record<string, unknown> = {}): Promise<string> {
	const res = await call("/api/ledger/transactions", {
		as,
		method: "POST",
		body: {
			direction: "out",
			amountText: "5.00",
			note,
			date,
			envelopeId: "shopping",
			private: false,
			requestId: requestId(),
			...over,
		},
	});
	const body = await read(res);
	expect(body.ok, JSON.stringify(body)).toBe(true);
	return String(body.entryId);
}

/** The day as `as` is shown it: the column's lines in order. */
async function dayOf(as: Who, key: string): Promise<LedgerDay> {
	const res = await call("/api/snapshot/ledger", { as });
	const snapshot = ledgerSnapshotSchema.parse(await res.json());
	const column = ledgerView(snapshot, new Date(NOW), parseIsoDate(key)).columns.find((c) => c.key === key);
	if (column === undefined) throw new Error(`no column ${key}`);
	return column;
}

const order = (
	as: Who,
	day: string,
	body: { expected: readonly string[]; order?: readonly string[] },
	rid = requestId(),
) => call(`/api/ledger/days/${day}/order`, { as, method: "POST", body: { ...body, requestId: rid } });

const DAY = "2026-12-10";
const stored = async (id: string) =>
	(await all(`SELECT sort_order, updated_at FROM entries WHERE id = '${id}'`)).at(0);

describe("reordering a day's lines", () => {
	/** The three lines the first test adds. */
	let made: string[] = [];
	test("saves the order for the whole household, and every read draws it", async () => {
		const a = await add("gomez", "Order alpha", DAY);
		const b = await add("gomez", "Order bravo", DAY);
		const c = await add("morticia", "Order charlie", DAY);
		made = [a, b, c];
		const before = await dayOf("gomez", DAY);
		expect(before.order.ids).toEqual([a, b, c]);
		const updatedBefore = await all(`SELECT id, updated_at FROM entries WHERE date = '${DAY}' ORDER BY id`);

		const res = await order("gomez", DAY, { expected: [a, b, c], order: [c, a, b] });
		expect(res.status).toBe(200);
		expect(await read(res)).toMatchObject({
			ok: true,
			day: DAY,
			usual: false,
			confirmation: "Reordered Thu Dec 10.",
		});

		// Saved as places 0, 1, 2 and no line's updated_at moved.
		expect(await stored(c)).toMatchObject({ sort_order: 0 });
		expect(await stored(a)).toMatchObject({ sort_order: 1 });
		expect(await stored(b)).toMatchObject({ sort_order: 2 });
		expect(await all(`SELECT id, updated_at FROM entries WHERE date = '${DAY}' ORDER BY id`)).toEqual(
			updatedBefore,
		);
		// Both people are shown it.
		for (const as of ["gomez", "morticia"] as const) {
			expect(
				(await dayOf(as, DAY)).entries.map((e) => e.id),
				as,
			).toEqual([c, a, b]);
		}
	});

	test("writes one activity line with the count and nothing else", async () => {
		const lines = await all(`SELECT * FROM audit_log WHERE action = 'reorder'`);
		expect(lines).toHaveLength(1);
		const line = lines[0];
		expect(line).toMatchObject({
			actor_kind: "person",
			actor_id: "gomez",
			table_name: "ledger_day",
			record_id: DAY,
		});
		expect(JSON.parse(String(line?.after))).toEqual({
			what: "Reordered a day on the Lynx Ledger.",
			lines: 3,
		});
		expect(line?.before).toBeNull();
		expect(JSON.stringify(line)).not.toMatch(/alpha|bravo|charlie|5\.00|500/i);
		// No line of its own for any entry (only the three adds): an Undo of an edit stays good.
		expect(
			(
				await all(`SELECT action FROM audit_log WHERE record_id IN (${made.map((m) => `'${m}'`).join(", ")})`)
			).map((l) => l.action),
		).toEqual(["create", "create", "create"]);
	});

	test("a repeated request id answers the same and writes once", async () => {
		const day = await dayOf("gomez", DAY);
		const [first, second, third] = day.order.ids;
		const rid = requestId();
		const body = { expected: day.order.ids, order: [third, first, second] as string[] };
		const one = await read(await order("gomez", DAY, body, rid));
		expect(one.ok).toBe(true);
		const lines = (await all(`SELECT id FROM audit_log WHERE action = 'reorder'`)).length;
		// The same press again (even after the day moved on) gets the first answer, and nothing more is written.
		const two = await read(await order("gomez", DAY, body, rid));
		expect(two).toEqual(one);
		expect((await all(`SELECT id FROM audit_log WHERE action = 'reorder'`)).length).toBe(lines);
		// Another person can't use it, and it can't be used for another kind of change.
		expect((await refused(await order("morticia", DAY, body, rid))).status).toBe(409);
		const asEdit = await call("/api/ledger/transactions", {
			as: "gomez",
			method: "POST",
			body: {
				direction: "out",
				amountText: "1.00",
				note: "x",
				date: DAY,
				envelopeId: "shopping",
				private: false,
				requestId: rid,
			},
		});
		expect((await refused(asEdit)).status).toBe(409);
	});

	test("refuses a day that changed since the page drew it, and writes nothing", async () => {
		const day = await dayOf("gomez", DAY);
		const ids = day.order.ids;
		const lines = (await all(`SELECT id FROM audit_log WHERE action = 'reorder'`)).length;
		const before = await all(`SELECT id, sort_order FROM entries WHERE date = '${DAY}' ORDER BY id`);
		const stale = await read(await order("gomez", DAY, { expected: [...ids].reverse(), order: ids }));
		expect(stale).toMatchObject({ ok: false, kind: "stale" });
		expect(stale.message).toMatch(/changed while you were moving a line/);
		expect((await all(`SELECT id FROM audit_log WHERE action = 'reorder'`)).length).toBe(lines);
		expect(await all(`SELECT id, sort_order FROM entries WHERE date = '${DAY}' ORDER BY id`)).toEqual(before);
	});

	test("loses a race cleanly: a line that changed place between the read and the write leaves nothing behind", async () => {
		const day = await dayOf("gomez", DAY);
		const lines = day.order.ids.map((entryId, i) => ({
			entryId,
			date: DAY,
			// The first line is said to have held a place it doesn't hold.
			was: i === 0 ? 7 : i,
			// A reversed order, so a write that went through would show.
			sortOrder: day.order.ids.length - 1 - i,
		}));
		const before = await all(`SELECT id, sort_order FROM entries WHERE date = '${DAY}' ORDER BY id`);
		const auditBefore = (await all(`SELECT id FROM audit_log WHERE action = 'reorder'`)).length;
		const rid = requestId();
		const done = await persistReorder(createDb(env.DB), {
			requestId: rid,
			viewer: { id: "gomez", name: "Gomez", role: "admin" },
			clock: {
				now: new Date(NOW),
				today: parseIsoDate("2026-12-03"),
				timeZone: "America/New_York",
				overridden: true,
			},
			day: DAY,
			lines,
			answer: { ok: true },
		});
		expect(done).toBe(false);
		expect(await all(`SELECT id, sort_order FROM entries WHERE date = '${DAY}' ORDER BY id`)).toEqual(before);
		expect((await all(`SELECT id FROM audit_log WHERE action = 'reorder'`)).length).toBe(auditBefore);
		expect(await all(`SELECT key FROM ledger_work WHERE key = 'request:${rid}'`)).toEqual([]);
	});

	test("answers stale, and writes no place, when another save lands between the route's read and its write", async () => {
		const day = "2026-12-18";
		const one = await add("gomez", "Order raced one", day);
		await add("gomez", "Order raced two", day);
		const ids = (await dayOf("gomez", day)).order.ids;
		expect(ids).toContain(one);
		// The other save, standing in as a trigger: the moment this one's activity line goes in, the first line takes a place.
		await env.DB.exec(
			`CREATE TRIGGER raced_reorder BEFORE INSERT ON audit_log WHEN NEW.action = 'reorder' BEGIN UPDATE entries SET sort_order = 5 WHERE id = '${one}'; END`,
		);
		let res: Response;
		try {
			res = await order("gomez", day, { expected: ids, order: [...ids].reverse() });
		} finally {
			await env.DB.exec(`DROP TRIGGER raced_reorder`);
		}
		const answered = await read(res);
		expect(answered, JSON.stringify(answered)).toMatchObject({ ok: false, kind: "stale" });
		expect(answered.message).toMatch(/changed while you were moving a line/);
		// None of this save's places were written (the other save's place stands), and it holds no request.
		expect((await stored(one))?.sort_order).toBe(5);
		for (const id of ids.filter((id) => id !== one)) expect((await stored(id))?.sort_order, id).toBeNull();
		await env.DB.exec(`UPDATE entries SET sort_order = NULL WHERE id = '${one}'`);
	});

	test("gives the same request id landing twice at once the first answer, not stale", async () => {
		const day = "2026-12-19";
		const one = await add("gomez", "Order twin one", day);
		await add("gomez", "Order twin two", day);
		const ids = (await dayOf("gomez", day)).order.ids;
		const rid = requestId();
		const winner = JSON.stringify({
			kind: "reorder",
			answer: { ok: true, day, usual: false, confirmation: "The first press's answer." },
		}).replaceAll("'", "''");
		// The first press, standing in as a trigger: the moment this one's activity line goes in, the other press has
		// written its places and its request row (so this one's own guard fails: the places are no longer what it read).
		await env.DB.exec(
			`CREATE TRIGGER twin_reorder BEFORE INSERT ON audit_log WHEN NEW.action = 'reorder' BEGIN UPDATE entries SET sort_order = 5 WHERE id = '${one}'; INSERT INTO ledger_work (key, kind, actor_id, entry_id, payload, audit_count, created_at) VALUES ('request:${rid}', 'request', 'gomez', 'day-${day}', '${winner}', 0, '${NOW}'); END`,
		);
		let res: Response;
		try {
			res = await order("gomez", day, { expected: ids, order: [...ids].reverse() }, rid);
		} finally {
			await env.DB.exec(`DROP TRIGGER twin_reorder`);
		}
		expect(await read(res)).toMatchObject({ ok: true, confirmation: "The first press's answer." });
		await env.DB.exec(`UPDATE entries SET sort_order = NULL WHERE id = '${one}'`);
	});

	test("a line that moved to another day between the read and the write is not given a place on its new day", async () => {
		const day = "2026-12-20";
		const one = await add("gomez", "Order moved one", day);
		const two = await add("gomez", "Order moved two", day);
		// The line is on another day by the time the write lands, with no place, as an edit leaves it.
		await env.DB.prepare(`UPDATE entries SET date = '2026-12-21' WHERE id = ?`).bind(two).run();
		const rid = requestId();
		const done = await persistReorder(createDb(env.DB), {
			requestId: rid,
			viewer: { id: "gomez", name: "Gomez", role: "admin" },
			clock: {
				now: new Date(NOW),
				today: parseIsoDate("2026-12-03"),
				timeZone: "America/New_York",
				overridden: true,
			},
			day,
			lines: [
				{ entryId: two, was: null, date: day, sortOrder: 0 },
				{ entryId: one, was: null, date: day, sortOrder: 1 },
			],
			answer: { ok: true },
		});
		expect(done).toBe(false);
		expect((await stored(one))?.sort_order).toBeNull();
		expect((await stored(two))?.sort_order).toBeNull();
		expect(await all(`SELECT key FROM ledger_work WHERE key = 'request:${rid}'`)).toEqual([]);
	});

	test("updates only the lines whose place changes, and still guards the whole day", async () => {
		const day = "2026-12-22";
		const a = await add("gomez", "Order few one", day);
		const b = await add("gomez", "Order few two", day);
		const c = await add("gomez", "Order few three", day);
		const d = await add("gomez", "Order few four", day);
		const ids = [a, b, c, d];
		await env.DB.exec(
			`UPDATE entries SET sort_order = CASE id WHEN '${a}' THEN 0 WHEN '${b}' THEN 1 WHEN '${c}' THEN 2 ELSE 3 END WHERE id IN ('${ids.join("','")}')`,
		);
		await env.DB.exec(`CREATE TABLE written_places (id TEXT NOT NULL)`);
		await env.DB.exec(
			`CREATE TRIGGER written_places_log AFTER UPDATE OF sort_order ON entries BEGIN INSERT INTO written_places VALUES (NEW.id); END`,
		);
		try {
			// Swap the last two: only those two are written.
			const swapped = await read(
				await order("gomez", day, { expected: ids, order: [a, b, d, c] as string[] }, requestId()),
			);
			expect(swapped).toMatchObject({ ok: true });
			expect((await all(`SELECT id FROM written_places ORDER BY id`)).map((r) => r.id)).toEqual(
				[c, d].sort(),
			);
			expect((await dayOf("gomez", day)).order.ids).toEqual([a, b, d, c]);
		} finally {
			await env.DB.exec(`DROP TRIGGER written_places_log`);
			await env.DB.exec(`DROP TABLE written_places`);
		}
		// The guard still covers the unchanged lines: one of them holding another place than was read loses the write.
		const done = await persistReorder(createDb(env.DB), {
			requestId: requestId(),
			viewer: { id: "gomez", name: "Gomez", role: "admin" },
			clock: {
				now: new Date(NOW),
				today: parseIsoDate("2026-12-03"),
				timeZone: "America/New_York",
				overridden: true,
			},
			day,
			lines: [
				{ entryId: a, was: 9, date: day, sortOrder: 9 },
				{ entryId: b, was: 1, date: day, sortOrder: 0 },
			],
			answer: { ok: true },
		});
		expect(done).toBe(false);
		expect((await stored(b))?.sort_order).toBe(1);
	});

	test("reorders a column that folds a weekend, whose lines are on other days than the column's own", async () => {
		const column = "2026-11-30";
		const sat = await add("gomez", "Order folded sat", "2026-11-28");
		const sun = await add("gomez", "Order folded sun", "2026-11-29");
		const mon = await add("gomez", "Order folded mon", column);
		// A weekend with nothing unposted on it is folded into the Monday after it.
		await env.DB.exec(`UPDATE entries SET status = 'posted' WHERE id IN ('${sat}', '${sun}')`);
		const ids = (await dayOf("gomez", column)).order.ids;
		expect(ids).toEqual(expect.arrayContaining([sat, sun, mon]));
		const reversed = [...ids].reverse();
		const answered = await read(await order("gomez", column, { expected: ids, order: reversed }));
		expect(answered, JSON.stringify(answered)).toMatchObject({ ok: true, day: column });
		expect((await dayOf("gomez", column)).order.ids).toEqual(reversed);
		// Each line stays on its own day.
		expect(
			await all(`SELECT date FROM entries WHERE id IN ('${sat}', '${sun}', '${mon}') ORDER BY id`),
		).toHaveLength(3);
		expect((await all(`SELECT date FROM entries WHERE id = '${sat}'`)).at(0)?.date).toBe("2026-11-28");
	});

	test("loses a race cleanly when a line was archived between the read and the write", async () => {
		const day = "2026-12-16";
		const one = await add("gomez", "Order archived one", day);
		const two = await add("gomez", "Order archived two", day);
		await env.DB.prepare(`UPDATE entries SET archived_at = ? WHERE id = ?`).bind(NOW, two).run();
		const done = await persistReorder(createDb(env.DB), {
			requestId: requestId(),
			viewer: { id: "gomez", name: "Gomez", role: "admin" },
			clock: {
				now: new Date(NOW),
				today: parseIsoDate("2026-12-03"),
				timeZone: "America/New_York",
				overridden: true,
			},
			day,
			lines: [
				{ entryId: two, was: null, date: day, sortOrder: 0 },
				{ entryId: one, was: null, date: day, sortOrder: 1 },
			],
			answer: { ok: true },
		});
		expect(done).toBe(false);
		expect((await stored(one))?.sort_order).toBeNull();
	});

	test("refuses a request id that another kind of write used, once its stored answer has expired", async () => {
		const day = await dayOf("gomez", DAY);
		const id = await add("gomez", "Order id owner", "2026-12-17");
		expect(id).toMatch(/^entry-order-request-/);
		const rid = id.replace("entry-", "");
		// Two hours on, the stored answer is gone; the add's own audit line still says the id is spent.
		const late = await call(`/api/ledger/days/${DAY}/order`, {
			as: "gomez",
			method: "POST",
			now: "2026-12-03T17:30:00Z",
			body: { expected: day.order.ids, order: [...day.order.ids].reverse(), requestId: rid },
		});
		expect((await refused(late)).status).toBe(409);
	});

	test("puts a line added afterwards after the placed ones and never reshuffles the day", async () => {
		const day = await dayOf("gomez", DAY);
		const added = await add("gomez", "Order late arrival", DAY);
		const after = await dayOf("gomez", DAY);
		expect(after.entries.map((e) => e.id)).toEqual([...day.order.ids, added]);
		expect(await stored(added)).toMatchObject({ sort_order: null });
	});

	test("takes a line to another day with no place", async () => {
		const day = await dayOf("gomez", DAY);
		const moving = day.order.ids[0] ?? "";
		const current = (await all(`SELECT * FROM entries WHERE id = '${moving}'`))[0];
		expect(current?.sort_order).not.toBeNull();
		const res = await call(`/api/ledger/transactions/${moving}`, {
			as: "gomez",
			method: "PATCH",
			body: {
				amountText: "5.00",
				note: String(current?.note),
				date: "2026-12-11",
				envelopeId: "shopping",
				status: String(current?.status),
				private: false,
				requestId: requestId(),
			},
		});
		const answer = await read(res);
		expect(answer.ok, JSON.stringify(answer)).toBe(true);
		expect(await stored(moving)).toMatchObject({ sort_order: null });
		// An edit that leaves the day alone keeps the place of the line it edits.
		const second = day.order.ids[1] ?? "";
		const row = (await all(`SELECT * FROM entries WHERE id = '${second}'`))[0];
		const keep = await call(`/api/ledger/transactions/${second}`, {
			as: "gomez",
			method: "PATCH",
			body: {
				amountText: "6.00",
				note: String(row?.note),
				date: DAY,
				envelopeId: "shopping",
				status: String(row?.status),
				private: false,
				requestId: requestId(),
			},
		});
		const kept = await read(keep);
		expect(kept.ok, JSON.stringify(kept)).toBe(true);
		expect(await stored(second)).toMatchObject({ sort_order: row?.sort_order });
		// Undoing the move puts the line back on its day without a place.
		const undo = await call(`/api/ledger/undo/${answer.undoId ?? ""}`, {
			as: "gomez",
			method: "POST",
			body: { requestId: requestId() },
		});
		expect(await undo.json()).toMatchObject({ kind: "undone" });
		expect((await all(`SELECT date, sort_order FROM entries WHERE id = '${moving}'`))[0]).toEqual({
			date: DAY,
			sort_order: null,
		});
	});

	test("an Undo of an edit stays good after the day is reordered", async () => {
		const id = await add("gomez", "Order undoable", "2026-12-14");
		const other = await add("gomez", "Order other", "2026-12-14");
		const edited = await read(
			await call(`/api/ledger/transactions/${id}`, {
				as: "gomez",
				method: "PATCH",
				body: {
					amountText: "9.00",
					note: "Order undoable",
					date: "2026-12-14",
					envelopeId: "shopping",
					status: "charged",
					private: false,
					requestId: requestId(),
				},
			}),
		);
		expect(edited.ok).toBe(true);
		const day = await dayOf("gomez", "2026-12-14");
		expect((await order("gomez", "2026-12-14", { expected: day.order.ids, order: [other, id] })).status).toBe(
			200,
		);
		const undo = await call(`/api/ledger/undo/${edited.undoId ?? ""}`, {
			as: "gomez",
			method: "POST",
			body: { requestId: requestId() },
		});
		expect(await undo.json()).toMatchObject({ kind: "undone" });
	});
});

describe("who may reorder, and what stays put", () => {
	const PRIVATE_DAY = "2026-12-15";
	test("a Private line of someone else keeps its place, and nobody is shown its words", async () => {
		const first = await add("gomez", "Mine one", PRIVATE_DAY);
		const secret = await add("morticia", "Surprise gift for Gomez", PRIVATE_DAY, { private: true });
		const third = await add("gomez", "Mine two", PRIVATE_DAY);
		const fourth = await add("gomez", "Mine three", PRIVATE_DAY);
		const day = await dayOf("gomez", PRIVATE_DAY);
		expect(day.order.ids).toEqual([first, secret, third, fourth]);
		expect(day.entries.find((e) => e.id === secret)?.name).toBe(PRIVATE_DESCRIPTION);
		expect(day.order.movable).toEqual([first, third, fourth]);

		// Moving the line that is held is refused, and nothing is written.
		const bad = await read(
			await order("gomez", PRIVATE_DAY, { expected: day.order.ids, order: [secret, first, third, fourth] }),
		);
		expect(bad).toMatchObject({ ok: false, kind: "refused" });
		expect(bad.message).toBe("Not reordered. A line you can't move has to stay where it is.");
		expect((await stored(secret))?.sort_order).toBeNull();

		// The others fill their places around it.
		const good = await read(
			await order("gomez", PRIVATE_DAY, { expected: day.order.ids, order: [fourth, secret, first, third] }),
		);
		expect(good.ok).toBe(true);
		const mine = await dayOf("gomez", PRIVATE_DAY);
		expect(mine.order.ids).toEqual([fourth, secret, first, third]);
		// The day's planned occurrence with no row stays after the placed lines.
		expect(mine.entries.at(-1)?.virtual).toBe(true);
		expect(mine.entries.find((e) => e.id === secret)?.name).toBe(PRIVATE_DESCRIPTION);
		// The one who made it Private sees the same order, with her own words, and may move it.
		const hers = await dayOf("morticia", PRIVATE_DAY);
		expect(hers.order.ids).toEqual([fourth, secret, first, third]);
		expect(hers.entries.find((e) => e.id === secret)?.name).toBe("Surprise gift for Gomez");
		expect(hers.order.movable).toContain(secret);
		// Nothing a request or an answer says carries the words.
		const audit = JSON.stringify(await all(`SELECT * FROM audit_log WHERE action = 'reorder'`));
		const work = JSON.stringify(await all(`SELECT * FROM ledger_work WHERE entry_id LIKE 'day-%'`));
		expect(audit + work).not.toContain("Surprise gift");
	});

	test("the Member may reorder too, and a signed-out caller may not", async () => {
		const day = await dayOf("morticia", PRIVATE_DAY);
		const ids = day.order.ids;
		const res = await order("morticia", PRIVATE_DAY, { expected: ids, order: [...ids].reverse() });
		expect(await read(res)).toMatchObject({ ok: true });
		expect((await refused(await order("nobody", PRIVATE_DAY, { expected: ids }))).status).toBe(401);
	});

	test("back to the usual order clears the day, once", async () => {
		const day = await dayOf("gomez", PRIVATE_DAY);
		expect(day.order.custom).toBe(true);
		const res = await read(await order("gomez", PRIVATE_DAY, { expected: day.order.ids }));
		expect(res).toMatchObject({ ok: true, usual: true, confirmation: "Back in the usual order." });
		const usual = await dayOf("gomez", PRIVATE_DAY);
		expect(usual.order.custom).toBe(false);
		expect(
			await all(`SELECT id FROM entries WHERE date = '${PRIVATE_DAY}' AND sort_order IS NOT NULL`),
		).toEqual([]);
		expect(await read(await order("gomez", PRIVATE_DAY, { expected: usual.order.ids }))).toEqual({
			ok: false,
			kind: "same",
		});
	});

	test("refuses nonsense in words or as a bad request", async () => {
		const day = await dayOf("gomez", PRIVATE_DAY);
		const ids = day.order.ids;
		expect(await read(await order("gomez", "2026-11-28", { expected: ids, order: ids }))).toMatchObject({
			ok: false,
			kind: "refused",
			message: "Not reordered. That day isn't on the ledger.",
		});
		expect(await read(await order("gomez", "2030-01-01", { expected: ids, order: ids }))).toMatchObject({
			ok: false,
			kind: "refused",
			message: "Not reordered. That day isn't on the ledger.",
		});
		expect(
			await read(await order("gomez", PRIVATE_DAY, { expected: ids, order: [...ids.slice(1), "ghost"] })),
		).toMatchObject({ ok: false, kind: "refused" });
		expect((await refused(await order("gomez", "not-a-day", { expected: ids }))).status).toBe(400);
		const long = await call(`/api/ledger/days/${PRIVATE_DAY}/order`, {
			as: "gomez",
			method: "POST",
			body: { expected: ids, requestId: "x".repeat(80) },
		});
		expect((await refused(long)).status).toBe(400);
		const extra = await call(`/api/ledger/days/${PRIVATE_DAY}/order`, {
			as: "gomez",
			method: "POST",
			body: { expected: ids, requestId: requestId(), sneaky: 1 },
		});
		expect((await refused(extra)).status).toBe(400);
	});
});
