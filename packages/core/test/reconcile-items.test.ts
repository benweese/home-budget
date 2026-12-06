import { describe, expect, it } from "vitest";
import {
	actionLabel,
	actionOffered,
	actionsFor,
	parseIsoDate,
	parseReconcileItemId,
	planReconcileAction,
	RECONCILE_ACTION_LABELS,
	RECONCILE_ACTIONS,
	RECONCILE_ITEM_KINDS,
	reconcileItemId,
	reconcileLists,
	type ReconcileActionInput,
	type ReconcileEntryFacts,
	type ReconcileListsInput,
	type RollState,
	type Schedule,
} from "../src/index.ts";

const d = parseIsoDate;
// 2026-12-09 is a Wednesday. A manicure started Sat 2026-12-05: Mon, Tue, Wed = 3 business days.
const today = d("2026-12-09");

const entry = (id: string, over: Partial<ReconcileEntryFacts> = {}): ReconcileEntryFacts => ({
	id,
	date: d("2026-12-05"),
	amountCents: -3_500,
	note: "Manicure",
	status: "charged",
	source: "typed",
	confirmed: false,
	createdAt: "2026-12-01T10:00:00.000Z",
	...over,
});

const lists = (
	entries: ReconcileEntryFacts[],
	states: Record<string, RollState> = {},
	over: Partial<ReconcileListsInput> = {},
) =>
	reconcileLists({
		entries,
		rollStates: new Map(Object.entries(states)),
		lastLiveRun: undefined,
		today,
		rollCapDays: 3,
		paycheckWords: ["payroll"],
		...over,
	});

describe("kinds, buttons and ids", () => {
	it("each kind offers only its own buttons, in order", () => {
		expect(actionsFor("didnt-post")).toEqual(["still-coming", "skip", "ended"]);
		expect(actionsFor("drop-ask")).toEqual(["drop"]);
		expect(actionsFor("not-at-bank")).toEqual([]);
		expect(actionsFor("amount-differs")).toEqual([]);
	});

	it("every button belongs to exactly one kind", () => {
		for (const action of RECONCILE_ACTIONS) {
			expect(RECONCILE_ITEM_KINDS.filter((k) => actionOffered(k, action))).toHaveLength(1);
		}
	});

	it("the buttons read as the page words them", () => {
		expect(RECONCILE_ACTION_LABELS).toEqual({
			"still-coming": "Still coming",
			skip: "Skip this one",
			ended: "Ended",
			drop: "Drop this?",
		});
		for (const action of RECONCILE_ACTIONS) expect(actionLabel(action)).toBe(RECONCILE_ACTION_LABELS[action]);
	});

	it("an item id is its kind, a colon and the entry; it parses back, and a bad one doesn't", () => {
		expect(reconcileItemId("didnt-post", "entry-006")).toBe("didnt-post:entry-006");
		expect(parseReconcileItemId("didnt-post:entry-006")).toEqual({
			kind: "didnt-post",
			entryId: "entry-006",
		});
		expect(parseReconcileItemId("drop-ask:a:b")).toEqual({ kind: "drop-ask", entryId: "a:b" });
		expect(parseReconcileItemId("nope:entry-006")).toBeUndefined();
		expect(parseReconcileItemId("didnt-post:")).toBeUndefined();
		expect(parseReconcileItemId(":entry-006")).toBeUndefined();
		expect(parseReconcileItemId("didnt-post")).toBeUndefined();
	});
});

describe("Didn't post", () => {
	it("lists an unposted entry once it has waited more than the cap in business days (not at the cap)", () => {
		const e = entry("e1");
		const atCap = lists([e], { e1: { origin: d("2026-12-05") } });
		expect(atCap.didntPost).toEqual([]);
		const past = lists([e], { e1: { origin: d("2026-12-03") } });
		expect(past.didntPost).toEqual([
			{
				id: "didnt-post:e1",
				kind: "didnt-post",
				entryId: "e1",
				actions: ["still-coming", "skip", "ended"],
				origin: d("2026-12-03"),
				businessDays: 4,
				paycheck: false,
			},
		]);
	});

	it("follows the roll cap setting", () => {
		const e = entry("e1");
		const state = { e1: { origin: d("2026-12-05") } };
		expect(lists([e], state, { rollCapDays: 2 }).didntPost).toHaveLength(1);
		expect(lists([e], state, { rollCapDays: 3 }).didntPost).toHaveLength(0);
	});

	it("a paycheck waits one business day, not the cap", () => {
		const pay = entry("p1", { amountCents: 200_000, note: "Payroll" });
		const state = { p1: { origin: d("2026-12-07") } };
		// Mon -> Wed is two business days: more than one.
		expect(lists([pay], state).didntPost).toMatchObject([{ entryId: "p1", paycheck: true, businessDays: 2 }]);
		const money = entry("m1", { amountCents: -200_000, note: "Payroll" });
		expect(lists([money], { m1: { origin: d("2026-12-07") } }).didntPost).toEqual([]);
		const oneDay = { p1: { origin: d("2026-12-08") } };
		expect(lists([pay], oneDay).didntPost).toEqual([]);
	});

	it("money in or out of nothing isn't a paycheck, and a state with no origin and no vanished day lists nothing", () => {
		const zero = entry("z1", { amountCents: 0, note: "Payroll" });
		// Two business days (Mon to Wed) is within the cap of 3 for an ordinary entry.
		expect(lists([zero], { z1: { origin: d("2026-12-07") } }).didntPost).toEqual([]);
		expect(lists([entry("e1")], { e1: {} }).didntPost).toEqual([]);
	});

	it("never lists a posted entry, an entry nobody rolled, or one whose bank item vanished", () => {
		const old = { origin: d("2026-11-20") };
		expect(lists([entry("e1", { status: "posted" })], { e1: old }).didntPost).toEqual([]);
		expect(lists([entry("e1")], {}).didntPost).toEqual([]);
		expect(lists([entry("e1")], { e1: { vanishedOn: d("2026-12-08") } }).didntPost).toEqual([]);
		expect(lists([entry("e1")], { e1: { ...old, vanishedOn: d("2026-12-08") } }).didntPost).toEqual([]);
	});

	it("never lists a Pending entry: the bank has it, so a kept origin (the day it was spent) is not a missed one", () => {
		const old = { origin: d("2026-11-20") };
		expect(lists([entry("e1", { status: "pending" })], { e1: old }).didntPost).toEqual([]);
		// The same entry back at Charged (its pending item vanished and a hand put it back) is listed again.
		expect(lists([entry("e1", { status: "charged" })], { e1: old }).didntPost).toHaveLength(1);
	});

	it("is listed oldest day first, then by id", () => {
		const state: RollState = { origin: d("2026-11-20") };
		const out = lists(
			[
				entry("b", { date: d("2026-12-02") }),
				entry("a", { date: d("2026-12-02") }),
				entry("c", { date: d("2026-12-01") }),
			],
			{ a: state, b: state, c: state },
		);
		expect(out.didntPost.map((i) => i.entryId)).toEqual(["c", "a", "b"]);
	});
});

describe("Drop this?", () => {
	it("asks from the seventh day after the bank item vanished, and only for an unposted entry", () => {
		const e = entry("e1", { status: "charged" });
		expect(lists([e], { e1: { vanishedOn: d("2026-12-03") } }).dropAsks).toEqual([]);
		expect(lists([e], { e1: { vanishedOn: d("2026-12-02") } }).dropAsks).toEqual([
			{
				id: "drop-ask:e1",
				kind: "drop-ask",
				entryId: "e1",
				actions: ["drop"],
				vanishedOn: d("2026-12-02"),
				days: 7,
			},
		]);
		const posted = entry("e1", { status: "posted" });
		expect(lists([posted], { e1: { vanishedOn: d("2026-11-01") } }).dropAsks).toEqual([]);
	});
});

describe("Not at bank", () => {
	const run = {
		startedAt: "2026-12-08T14:00:00.000Z",
		windowFrom: d("2026-11-25"),
		windowTo: d("2026-12-08"),
	};
	const posted = (id: string, over: Partial<ReconcileEntryFacts> = {}) =>
		entry(id, { status: "posted", ...over });

	it("lists a typed, Posted, never-confirmed entry the last live run's window could have paired", () => {
		const out = lists([posted("e1", { date: d("2026-12-01") })], {}, { lastLiveRun: run });
		expect(out.notAtBank).toEqual([
			{ id: "not-at-bank:e1", kind: "not-at-bank", entryId: "e1", actions: [], daysAgo: 8 },
		]);
	});

	it("says nothing without a live run", () => {
		expect(lists([posted("e1", { date: d("2026-12-01") })]).notAtBank).toEqual([]);
	});

	it("leaves out what the run could not have judged: too new, before the window, added after the run", () => {
		const rows = [
			posted("edge", { date: d("2026-12-05") }),
			posted("late", { date: d("2026-12-06") }),
			posted("start", { date: d("2026-11-25") }),
			posted("early", { date: d("2026-11-24") }),
			posted("after", { date: d("2026-12-01"), createdAt: "2026-12-08T14:00:00.000Z" }),
			posted("before", { date: d("2026-12-01"), createdAt: "2026-12-08T13:59:59.999Z" }),
		];
		expect(lists(rows, {}, { lastLiveRun: run }).notAtBank.map((i) => i.entryId)).toEqual([
			"start",
			"before",
			"edge",
		]);
	});

	it("compares the moments, not their text: with and without milliseconds", () => {
		const text = { ...run, startedAt: "2026-12-08T14:00:05.123Z" };
		// 14:00:05Z is before 14:00:05.123Z (the text '...05Z' sorts after '...05.123Z'); 14:00:06Z is after.
		const rows = [
			posted("before", { date: d("2026-12-01"), createdAt: "2026-12-08T14:00:05Z" }),
			posted("after", { date: d("2026-12-01"), createdAt: "2026-12-08T14:00:06Z" }),
			posted("sameMs", { date: d("2026-12-01"), createdAt: "2026-12-08T14:00:05.123Z" }),
		];
		expect(lists(rows, {}, { lastLiveRun: text }).notAtBank.map((i) => i.entryId)).toEqual(["before"]);
	});

	it("leaves out confirmed, bank-sourced and unposted entries", () => {
		const rows = [
			posted("confirmed", { date: d("2026-12-01"), confirmed: true }),
			posted("bank", { date: d("2026-12-01"), source: "bank" }),
			entry("charged", { date: d("2026-12-01") }),
		];
		expect(lists(rows, {}, { lastLiveRun: run }).notAtBank).toEqual([]);
	});

	it("leaves out a typed entry the admin unlocked: the bank had it, it is waiting to be locked again (MR-140)", () => {
		const rows = [
			posted("unlocked", { date: d("2026-12-01"), unlocked: true }),
			posted("plain", { date: d("2026-12-01") }),
		];
		expect(lists(rows, {}, { lastLiveRun: run }).notAtBank.map((i) => i.entryId)).toEqual(["plain"]);
	});
});

describe("what a button does", () => {
	const waiting = lists([entry("e1"), entry("e2", { status: "charged" })], {
		e1: { origin: d("2026-11-20") },
		e2: { vanishedOn: d("2026-11-20") },
	});
	const row = {
		id: "e1",
		date: d("2026-12-08"),
		scheduledDate: d("2026-12-05"),
		locked: false,
	};
	const press = (over: Partial<ReconcileActionInput>): ReturnType<typeof planReconcileAction> =>
		planReconcileAction({
			itemId: "didnt-post:e1",
			action: "still-coming",
			lists: waiting,
			entry: row,
			today,
			...over,
		});

	it("Still coming starts the roll cap over from today and keeps the entry", () => {
		expect(press({})).toMatchObject({
			ok: true,
			kind: "didnt-post",
			entryId: "e1",
			archive: false,
			restartRollOn: today,
		});
	});

	// Weekly on a weekday (0 = Sunday), from a start day, with an optional last day.
	const weekly = (weekday: 0 | 1 | 2 | 3 | 4 | 5 | 6, start: string, end?: string): Schedule => ({
		unit: "week",
		every: 1,
		weekday,
		start: d(start),
		shift: "none",
		...(end === undefined ? {} : { end: d(end) }),
	});
	const saturdays = weekly(6, "2026-01-03");

	it("Skip this one archives the entry and leaves its recurring item alone", () => {
		const plan = press({
			action: "skip",
			entry: { ...row, recurring: { id: "r1", schedule: saturdays } },
		});
		expect(plan).toMatchObject({ ok: true, archive: true });
		expect(plan).not.toHaveProperty("endRecurring");
		expect(plan).not.toHaveProperty("archiveRecurring");
		expect(plan).not.toHaveProperty("restartRollOn");
	});

	it("Ended archives the entry and ends its recurring item the day before the scheduled day", () => {
		const plan = press({
			action: "ended",
			entry: { ...row, recurring: { id: "r1", schedule: saturdays } },
		});
		expect(plan).toMatchObject({ ok: true, archive: true, endRecurring: { id: "r1", on: d("2026-12-04") } });
		expect(plan).not.toHaveProperty("archiveRecurring");
	});

	describe("Ended on a rolled entry with no scheduled day", () => {
		// Started rolling on Wed Nov 25; it sits on Dec 1 now. The item ends the day before the Nov 25 occurrence.
		const rolled = lists([entry("e1", { date: d("2026-12-01") })], { e1: { origin: d("2026-11-25") } });
		const noScheduled = { id: "e1", date: d("2026-12-01"), locked: false };
		const endedWith = (schedule: Schedule, over: Partial<ReconcileActionInput> = {}) =>
			press({
				action: "ended",
				lists: rolled,
				entry: { ...noScheduled, recurring: { id: "r1", schedule } },
				...over,
			});

		it("uses the day it started rolling, not the day it sits on", () => {
			const plan = endedWith(weekly(3, "2026-01-07"));
			expect(plan).toMatchObject({
				ok: true,
				archive: true,
				endRecurring: { id: "r1", on: d("2026-11-24") },
			});
		});

		it("finds the scheduled day of a shifted occurrence (a bank holiday moved it)", () => {
			// The 1st, shifted after a closed day: Fri Jan 1 2027 is a holiday, so it lands on Mon Jan 4.
			const monthly: Schedule = { unit: "month", every: 1, day: 1, start: d("2026-01-01"), shift: "after" };
			const shifted = lists(
				[entry("e1", { date: d("2027-01-08") })],
				{ e1: { origin: d("2027-01-04") } },
				{
					today: d("2027-01-12"),
				},
			);
			expect(
				endedWith(monthly, {
					lists: shifted,
					today: d("2027-01-12"),
					entry: { ...noScheduled, recurring: { id: "r1", schedule: monthly } },
				}),
			).toMatchObject({ endRecurring: { on: d("2026-12-31") } });
		});

		it("falls back to the day it started rolling when the schedule has no occurrence there", () => {
			expect(endedWith(weekly(1, "2026-01-05"))).toMatchObject({ endRecurring: { on: d("2026-11-24") } });
		});
	});

	it("Ended on the item's first occurrence archives the item itself, and says so", () => {
		const rolled = lists([entry("e1", { date: d("2026-12-01") })], { e1: { origin: d("2026-11-25") } });
		const plan = press({
			action: "ended",
			lists: rolled,
			entry: {
				id: "e1",
				date: d("2026-12-01"),
				locked: false,
				recurring: { id: "r1", schedule: weekly(3, "2026-11-25") },
			},
		});
		expect(plan).toMatchObject({
			ok: true,
			archive: true,
			archiveRecurring: { id: "r1" },
			message: "Ended. It ended on its first day, so it is gone from the list. Nothing is deleted.",
		});
		expect(plan).not.toHaveProperty("endRecurring");
		// Starting the day before its first occurrence still leaves a day to end on (the end can equal the start).
		const dayBefore = press({
			action: "ended",
			lists: rolled,
			entry: {
				id: "e1",
				date: d("2026-12-01"),
				locked: false,
				recurring: { id: "r1", schedule: weekly(3, "2026-11-24") },
			},
		});
		expect(dayBefore).toMatchObject({ endRecurring: { id: "r1", on: d("2026-11-24") } });
		expect(dayBefore).not.toHaveProperty("archiveRecurring");
		// One day later it has a day to end on, so the item stays.
		const second = press({
			action: "ended",
			entry: { ...row, recurring: { id: "r1", schedule: weekly(6, "2026-11-28") } },
		});
		expect(second).not.toHaveProperty("archiveRecurring");
	});

	it("Ended keeps an item that already ends sooner, and shortens one that ends later", () => {
		const earlier = press({
			action: "ended",
			entry: { ...row, recurring: { id: "r1", schedule: weekly(6, "2026-01-03", "2026-12-04") } },
		});
		expect(earlier).toMatchObject({ ok: true, archive: true });
		expect(earlier).not.toHaveProperty("endRecurring");
		const later = press({
			action: "ended",
			entry: { ...row, recurring: { id: "r1", schedule: weekly(6, "2026-01-03", "2026-12-12") } },
		});
		expect(later).toMatchObject({ endRecurring: { on: d("2026-12-04") } });
	});

	it("Ended on an entry with no recurring item just archives it", () => {
		const plan = press({ action: "ended" });
		expect(plan).toMatchObject({ ok: true, archive: true });
		expect(plan).not.toHaveProperty("endRecurring");
		expect(plan).not.toHaveProperty("archiveRecurring");
	});

	it("Drop this? archives a vanished pending entry", () => {
		expect(press({ itemId: "drop-ask:e2", action: "drop", entry: { ...row, id: "e2" } })).toMatchObject({
			ok: true,
			kind: "drop-ask",
			entryId: "e2",
			archive: true,
		});
	});

	it("refuses a button the item doesn't offer", () => {
		expect(press({ action: "drop" })).toEqual({
			ok: false,
			message: "Drop this? isn't a choice for this item.",
		});
		expect(press({ itemId: "drop-ask:e2", action: "skip", entry: { ...row, id: "e2" } })).toMatchObject({
			ok: false,
		});
		expect(press({ itemId: "not-at-bank:e1", action: "skip" })).toMatchObject({ ok: false });
	});

	it("refuses an item that isn't waiting any more, a missing entry, a wrong entry or a bad id", () => {
		const gone = "That item isn't waiting on you any more. Reload the page.";
		expect(press({ itemId: "didnt-post:zzz", entry: { ...row, id: "zzz" } })).toEqual({
			ok: false,
			message: gone,
		});
		expect(press({ entry: undefined })).toEqual({ ok: false, message: gone });
		expect(press({ entry: { ...row, id: "other" } })).toEqual({ ok: false, message: gone });
		expect(press({ itemId: "garbage" })).toEqual({ ok: false, message: gone });
		expect(press({ lists: lists([]) })).toEqual({ ok: false, message: gone });
	});

	it("never changes a locked entry", () => {
		expect(press({ entry: { ...row, locked: true } })).toEqual({
			ok: false,
			message: "That entry is locked, so it can't change here.",
		});
	});
});
