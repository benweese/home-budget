import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { reconcileActionResultSchema } from "@home-budget/core/wire";
import { client, call, ok, seedApi, sql, refused, NOW } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03. Thanksgiving (Thu 2026-11-26) is a bank holiday.
const entry = (
	id: string,
	over: {
		date?: string;
		status?: string;
		note?: string;
		owner?: string;
		created?: string;
	} = {},
): Promise<unknown> =>
	sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
		 VALUES ('${id}', '${over.date ?? "2026-11-27"}', -3500, '${over.status ?? "charged"}', 'typed', 0, '${over.note ?? "Thing"}', '${over.owner ?? "gomez"}', 'gomez', '${over.created ?? "2026-11-20T12:00:00.000Z"}', '${over.created ?? "2026-11-20T12:00:00.000Z"}')`,
	);
const rolled = (id: string, origin: string) =>
	sql(`INSERT INTO roll_state (entry_id, origin) VALUES ('${id}', '${origin}')`);

const page = async (as: "gomez" | "morticia" = "gomez") => {
	const res = await client(as).api.reconcile.$get({ query: {} });
	return ok(res, await res.json()).needsAdmin;
};

describe("GET /api/reconcile: Didn't post, Not at bank and the buttons each item offers", () => {
	test("Didn't post lists an unposted entry that rolled past the cap, with its buttons", async () => {
		await entry("dp-late", { note: "Late bill" });
		await rolled("dp-late", "2026-11-25");
		await entry("dp-fresh", { note: "Fresh bill", date: "2026-12-02" });
		await rolled("dp-fresh", "2026-12-01");
		const { didntPost } = await page();
		expect(didntPost.map((i) => i.id)).toEqual(["didnt-post:dp-late"]);
		expect(didntPost[0]).toMatchObject({
			kind: "didnt-post",
			entryId: "dp-late",
			actions: ["still-coming", "skip", "ended"],
			origin: "2026-11-25",
			businessDays: 5,
			paycheck: false,
			entry: { id: "dp-late", note: "Late bill", amountCents: -3_500, status: "charged" },
		});
	});

	test("Not at bank lists a typed Posted entry the newest live run could have paired, and offers no button", async () => {
		await entry("nab-1", { date: "2026-11-24", status: "posted", note: "Never seen" });
		// Too new for the run's window (inside the matching tolerance) and added after the run: both left out.
		await entry("nab-new", { date: "2026-12-02", status: "posted" });
		await entry("nab-late", { date: "2026-11-24", status: "posted", created: "2026-12-03T14:00:00.000Z" });
		const { notAtBank } = await page();
		expect(notAtBank.map((i) => i.id)).toEqual(["not-at-bank:nab-1"]);
		expect(notAtBank[0]).toMatchObject({ kind: "not-at-bank", actions: [], daysAgo: 9 });
	});

	test("Not at bank needs a live run that worked: a dry run alone lists nothing", async () => {
		await sql(`UPDATE reconcile_runs SET mode = 'dry-run', added = 0, updated = 0 WHERE mode = 'live'`);
		expect((await page()).notAtBank).toEqual([]);
		await sql(`UPDATE reconcile_runs SET mode = 'live' WHERE id = 'run-003'`);
		expect((await page()).notAtBank.map((i) => i.entryId)).toEqual(["nab-1"]);
	});

	test("Drop this? items carry their id and button; Amount differs stays read only", async () => {
		await sql(`UPDATE roll_state SET vanished_on = '2026-11-25' WHERE entry_id = 'entry-003'`);
		const { dropAsks, amountDiffers } = await page();
		expect(dropAsks.map((d) => [d.id, d.actions, d.days])).toEqual([["drop-ask:entry-003", ["drop"], 8]]);
		expect(amountDiffers.map((e) => e.id)).toEqual(["entry-002"]);
	});

	test("the items are masked for the viewer: another person's private tag and envelope never show", async () => {
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('surprise', 'Fester surprise', 'surprise', 'budget', 'custom', '2026-12-01', '2026-12-31', 15000, 1, 0, 'morticia', '2026-12-01T00:00:00Z')`,
		);
		await entry("dp-secret", { note: "Wrapping paper #surprise:30", owner: "morticia" });
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('dp-secret', 0, 'surprise', 3500)`,
		);
		await rolled("dp-secret", "2026-11-25");
		const res = await call("/api/reconcile", { as: "gomez" });
		const text = await res.text();
		expect(text).toContain("dp-secret");
		expect(text).toContain("#private");
		expect(text).not.toMatch(/surprise|Fester surprise/i);
	});

	test("a Member gets no Reconcile data at all (403)", async () => {
		const res = await call("/api/reconcile", { as: "morticia" });
		expect(await refused(res)).toMatchObject({ status: 403, code: "forbidden" });
	});
});

const press = (
	as: "gomez" | "morticia",
	itemId: string,
	action: string,
	requestId: string,
	now: string = NOW,
) => call("/api/reconcile/actions", { as, method: "POST", body: { itemId, action, requestId }, now });
const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;

describe("POST /api/reconcile/actions", () => {
	test("a Member is refused (403) before the body is read, whatever it says", async () => {
		for (const body of [{}, { itemId: "didnt-post:dp-late", action: "skip", requestId: "member-req-1" }]) {
			const res = await call("/api/reconcile/actions", { as: "morticia", method: "POST", body });
			expect(await refused(res)).toMatchObject({
				status: 403,
				code: "forbidden",
				message: "Only an Admin can open the Reconcile page.",
			});
		}
		expect((await rows(`SELECT archived_at FROM entries WHERE id = 'dp-late'`))[0]).toEqual({
			archived_at: null,
		});
	});

	test("nobody signed in is 401; a bad body from the Admin is 400", async () => {
		expect((await call("/api/reconcile/actions", { method: "POST", body: {} })).status).toBe(401);
		const bad = await call("/api/reconcile/actions", { as: "gomez", method: "POST", body: { itemId: "x" } });
		expect(await refused(bad)).toMatchObject({ status: 400, code: "invalid_request" });
		const extra = await call("/api/reconcile/actions", {
			as: "gomez",
			method: "POST",
			body: { itemId: "didnt-post:dp-late", action: "skip", requestId: "extra-req-001", by: "gomez" },
		});
		expect(extra.status).toBe(400);
		const unknown = await call("/api/reconcile/actions", {
			as: "gomez",
			method: "POST",
			body: { itemId: "didnt-post:dp-late", action: "explode", requestId: "extra-req-002" },
		});
		expect(unknown.status).toBe(400);
	});

	test("Still coming starts the roll cap over, keeps the entry and writes an audit line", async () => {
		const res = await press("gomez", "didnt-post:dp-late", "still-coming", "still-req-01");
		const answer = reconcileActionResultSchema.parse(await res.json());
		expect(answer).toMatchObject({ kind: "done", itemId: "didnt-post:dp-late", action: "still-coming" });
		expect(await rows(`SELECT origin FROM roll_state WHERE entry_id = 'dp-late'`)).toEqual([
			{ origin: "2026-12-03" },
		]);
		expect(await rows(`SELECT archived_at FROM entries WHERE id = 'dp-late'`)).toEqual([
			{ archived_at: null },
		]);
		const audit = await rows(
			`SELECT actor_id, action, table_name, before, after FROM audit_log WHERE record_id = 'dp-late'`,
		);
		expect(audit).toHaveLength(1);
		expect(audit[0]).toMatchObject({ actor_id: "gomez", action: "update", table_name: "roll_state" });
		expect(JSON.parse(String(audit[0]?.before))).toEqual({ origin: "2026-11-25" });
		// It waits again: no longer listed.
		expect((await page()).didntPost.map((i) => i.entryId)).not.toContain("dp-late");
	});

	test("a repeat of the same request gets the first answer and writes nothing more", async () => {
		const before = await rows(`SELECT COUNT(*) AS n FROM audit_log`);
		const again = await press("gomez", "didnt-post:dp-late", "still-coming", "still-req-01");
		expect(await again.json()).toMatchObject({ kind: "done", action: "still-coming" });
		expect(await rows(`SELECT COUNT(*) AS n FROM audit_log`)).toEqual(before);
		// The same id for another button is a mistake, not a retry: 409, nothing written.
		const other = await press("gomez", "didnt-post:dp-late", "skip", "still-req-01");
		expect(await refused(other)).toMatchObject({
			status: 409,
			code: "conflict",
			message: "That request id was already used for a different button. Make a new request.",
		});
		expect(await rows(`SELECT archived_at FROM entries WHERE id = 'dp-late'`)).toEqual([
			{ archived_at: null },
		]);
	});

	test("an item that hasn't waited long enough isn't listed, so its button is refused in words", async () => {
		const res = await press("gomez", "didnt-post:dp-fresh", "still-coming", "still-req-02");
		expect(await res.json()).toMatchObject({ kind: "refused" });
		expect(await rows(`SELECT 1 FROM audit_log WHERE record_id = 'dp-fresh'`)).toEqual([]);
	});

	test("a button the item doesn't offer, or an item that isn't waiting, is refused in words and writes nothing", async () => {
		await entry("dp-two", { note: "Second bill" });
		await rolled("dp-two", "2026-11-25");
		const wrong = await press("gomez", "didnt-post:dp-two", "drop", "wrong-req-01");
		expect(await wrong.json()).toEqual({
			kind: "refused",
			message: "Drop this? isn't a choice for this item.",
		});
		const nab = await press("gomez", "not-at-bank:nab-1", "skip", "wrong-req-02");
		expect(await nab.json()).toMatchObject({ kind: "refused" });
		const none = await press("gomez", "didnt-post:no-such-entry", "skip", "wrong-req-03");
		expect(await none.json()).toMatchObject({ kind: "refused" });
		const garbage = await press("gomez", "garbage", "skip", "wrong-req-04");
		expect(await garbage.json()).toMatchObject({ kind: "refused" });
		expect(await rows(`SELECT archived_at FROM entries WHERE id = 'dp-two'`)).toEqual([
			{ archived_at: null },
		]);
	});

	test("Skip this one archives the entry (never a delete), its recurring item carries on, and it leaves the list", async () => {
		const res = await press("gomez", "didnt-post:dp-two", "skip", "skip-req-0001");
		expect(await res.json()).toMatchObject({ kind: "done", action: "skip" });
		expect(await rows(`SELECT archived_at, updated_at FROM entries WHERE id = 'dp-two'`)).toEqual([
			{ archived_at: "2026-12-03T15:00:00.000Z", updated_at: "2026-12-03T15:00:00.000Z" },
		]);
		const audit = await rows(`SELECT actor_id, action, table_name FROM audit_log WHERE record_id = 'dp-two'`);
		expect(audit).toEqual([{ actor_id: "gomez", action: "archive", table_name: "entries" }]);
		expect((await page()).didntPost.map((i) => i.entryId)).not.toContain("dp-two");
		// Archived rows are hidden everywhere: a second press has nothing to act on.
		const again = await press("gomez", "didnt-post:dp-two", "skip", "skip-req-0002");
		expect(await again.json()).toMatchObject({ kind: "refused" });
	});

	test("Ended archives the entry and ends its recurring item the day before the occurrence", async () => {
		const [item] = await rows(`SELECT id FROM recurring WHERE name = 'Thing''s manicure'`);
		const recurringId = String(item?.id);
		await entry("dp-end", { note: "Manicure" });
		await sql(
			`UPDATE entries SET recurring_id = '${recurringId}', scheduled_date = '2026-11-27' WHERE id = 'dp-end'`,
		);
		await rolled("dp-end", "2026-11-25");
		const res = await press("gomez", "didnt-post:dp-end", "ended", "ended-req-0001");
		expect(await res.json()).toMatchObject({ kind: "done", action: "ended" });
		expect(await rows(`SELECT end_date, archived_at FROM recurring WHERE id = '${recurringId}'`)).toEqual([
			{ end_date: "2026-11-26", archived_at: null },
		]);
		expect(await rows(`SELECT archived_at FROM entries WHERE id = 'dp-end'`)).toEqual([
			{ archived_at: "2026-12-03T15:00:00.000Z" },
		]);
		const tables = await rows(
			`SELECT table_name, action FROM audit_log WHERE after LIKE '%ended-req-0001%' OR record_id = '${recurringId}' ORDER BY id`,
		);
		expect(tables).toEqual([
			{ table_name: "entries", action: "archive" },
			{ table_name: "recurring", action: "update" },
		]);
	});

	const weeklyItem = (id: string, weekday: number, start: string) =>
		sql(
			`INSERT INTO recurring (id, name, amount_cents, kind, unit, every, weekday, last_day, start_date, shift, created_at)
			 VALUES ('${id}', 'Wednesday thing ${id}', -2000, 'flex', 'week', 1, ${String(weekday)}, 0, '${start}', 'none', '2026-01-01T00:00:00.000Z')`,
		);

	test("Ended on a rolled entry with no scheduled day ends the item the day before the day it started rolling", async () => {
		await weeklyItem("r-wed", 3, "2026-01-07");
		await entry("dp-rolled", { date: "2026-12-01", note: "Rolled thing" });
		await sql(`UPDATE entries SET recurring_id = 'r-wed' WHERE id = 'dp-rolled'`);
		await rolled("dp-rolled", "2026-11-25");
		const res = await press("gomez", "didnt-post:dp-rolled", "ended", "ended-req-0002");
		expect(await res.json()).toMatchObject({ kind: "done", action: "ended" });
		// The occurrence was Wed Nov 25 (where it started), not Dec 1 (where it sits).
		expect(await rows(`SELECT end_date, archived_at FROM recurring WHERE id = 'r-wed'`)).toEqual([
			{ end_date: "2026-11-24", archived_at: null },
		]);
	});

	test("Ended on the item's first occurrence archives the item itself (an audit line, nothing deleted)", async () => {
		await weeklyItem("r-first", 3, "2026-11-25");
		await entry("dp-first", { date: "2026-12-01", note: "First thing" });
		await sql(`UPDATE entries SET recurring_id = 'r-first' WHERE id = 'dp-first'`);
		await rolled("dp-first", "2026-11-25");
		const res = await press("gomez", "didnt-post:dp-first", "ended", "ended-req-0003");
		expect(await res.json()).toMatchObject({
			kind: "done",
			message: "Ended. It ended on its first day, so it is gone from the list. Nothing is deleted.",
		});
		expect(await rows(`SELECT end_date, archived_at FROM recurring WHERE id = 'r-first'`)).toEqual([
			{ end_date: null, archived_at: "2026-12-03T15:00:00.000Z" },
		]);
		expect(
			await rows(`SELECT actor_id, action, table_name FROM audit_log WHERE record_id = 'r-first'`),
		).toEqual([{ actor_id: "gomez", action: "archive", table_name: "recurring" }]);
		expect(await rows(`SELECT archived_at FROM entries WHERE id = 'dp-first'`)).toEqual([
			{ archived_at: "2026-12-03T15:00:00.000Z" },
		]);
		// An archived item leaves the Admin's recurring list.
		const list = await call("/api/recurring", { as: "gomez" });
		expect(await list.text()).not.toContain("r-first");
	});

	test("Drop this? archives a vanished pending entry", async () => {
		const res = await press("gomez", "drop-ask:entry-003", "drop", "drop-req-00001");
		expect(await res.json()).toMatchObject({ kind: "done", action: "drop" });
		expect(await rows(`SELECT archived_at FROM entries WHERE id = 'entry-003'`)).toEqual([
			{ archived_at: "2026-12-03T15:00:00.000Z" },
		]);
		expect((await page()).dropAsks).toEqual([]);
	});

	test("the clock override is respected: the audit moment and the restarted cap follow X-Now", async () => {
		await entry("dp-clock", { note: "Clock bill" });
		await rolled("dp-clock", "2026-11-25");
		const now = "2026-12-04T15:00:00Z";
		const res = await press("gomez", "didnt-post:dp-clock", "still-coming", "clock-req-0001", now);
		expect(await res.json()).toMatchObject({ kind: "done" });
		expect(await rows(`SELECT origin FROM roll_state WHERE entry_id = 'dp-clock'`)).toEqual([
			{ origin: "2026-12-04" },
		]);
		expect(await rows(`SELECT at FROM audit_log WHERE record_id = 'dp-clock'`)).toEqual([
			{ at: "2026-12-04T15:00:00.000Z" },
		]);
	});

	test("an entry that changed since it was read isn't touched by a stale press", async () => {
		await entry("dp-race", { note: "Race bill" });
		await rolled("dp-race", "2026-11-25");
		// Reconcile (or a person) touched it between the page and the press: the guard is its updated_at.
		const { persistReconcileAction } = await import("../../src/api/item-writes.ts");
		const { createDb } = await import("../../src/db/index.ts");
		const ok1 = await persistReconcileAction(createDb(env.DB), {
			entryId: "dp-race",
			updatedAt: "2026-01-01T00:00:00.000Z",
			requestId: "race-req-00001",
			itemId: "didnt-post:dp-race",
			action: "skip",
			viewer: { id: "gomez", name: "Gomez", role: "admin" },
			clock: {
				now: new Date(NOW),
				today: "2026-12-03" as never,
				timeZone: "America/New_York",
				overridden: true,
			},
			archive: true,
			answer: {},
		});
		expect(ok1).toBe(false);
		expect(await rows(`SELECT archived_at FROM entries WHERE id = 'dp-race'`)).toEqual([
			{ archived_at: null },
		]);
		expect(await rows(`SELECT 1 FROM audit_log WHERE record_id = 'dp-race'`)).toEqual([]);
	});

	test("a locked (Posted and confirmed) entry never changes", async () => {
		await entry("dp-locked", { note: "Locked bill", status: "posted" });
		await sql(`UPDATE entries SET confirmed = 1 WHERE id = 'dp-locked'`);
		await rolled("dp-locked", "2026-11-20");
		const res = await press("gomez", "didnt-post:dp-locked", "skip", "locked-req-0001");
		expect(await res.json()).toMatchObject({ kind: "refused" });
		expect(await rows(`SELECT archived_at FROM entries WHERE id = 'dp-locked'`)).toEqual([
			{ archived_at: null },
		]);
	});
});
