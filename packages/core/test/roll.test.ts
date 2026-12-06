import { describe, expect, it } from "vitest";
import {
	addDays,
	DEFAULT_ROLL_CAP_DAYS,
	DROP_ASK_DAYS,
	parseIsoDate,
	reconcileMatch,
	reconcilePlan,
	rollPlan,
	type BankItem,
	type BankLineWords,
	type Entry,
	type IsoDate,
	type MatchContext,
	type ReconcileEntry,
	type RollState,
} from "../src/index.ts";

const d = parseIsoDate;
const words: BankLineWords = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ"],
	transferWords: ["transfer"],
};
const ctx: MatchContext = { aliases: [], movements: [], words, accounts: [], mortgageWords: [] };
const opts = { rollCapDays: 3, paycheckWords: ["payroll"] };

const bank = (id: string, cents: number, description: string, posted?: string): BankItem => ({
	id,
	amountCents: cents,
	description,
	pending: posted === undefined,
	...(posted === undefined ? {} : { posted: d(posted) }),
});
const entry = (
	id: string,
	date: string,
	cents: number,
	note: string,
	more: Partial<Entry> = {},
): ReconcileEntry => ({
	id,
	date: d(date),
	amountCents: cents,
	note,
	status: "charged",
	source: "typed",
	confirmed: false,
	...more,
});
/** A bank line posted on `day`, so the bank has posted through it. */
const postedOn = (day: string) => bank(`p-${day}`, -1, "Unrelated", day);
const roll = (
	items: BankItem[],
	record: ReconcileEntry[],
	today: string,
	state: ReadonlyMap<string, RollState> = new Map(),
	rollCapDays = 3,
) => {
	const w = { from: d("2026-11-20"), to: d(today), today: d(today) };
	return rollPlan(items, reconcileMatch(items, record, w, ctx), d(today), state, { ...opts, rollCapDays });
};
const moves = (r: ReturnType<typeof roll>) => r.moves.map((m) => [m.entryId, m.to, m.reason]);

describe("rollPlan: not posted", () => {
	it("caps at 3 business days and asks after 7 days unless set", () => {
		expect([DEFAULT_ROLL_CAP_DAYS, DROP_ASK_DAYS]).toEqual([3, 7]);
	});

	it("keeps rolling entries' state when the bank hasn't posted anything", () => {
		const state = new Map([["e1", { origin: d("2026-12-03") }]]);
		const r = roll(
			[bank("b1", -500, "Coffee")],
			[entry("e1", "2026-12-05", -3_500, "manicure")],
			"2026-12-08",
			state,
		);
		expect(r.nextState).toEqual(state);
	});

	it("does nothing before the bank has posted anything", () => {
		const r = roll(
			[bank("b1", -500, "Coffee")],
			[entry("e1", "2026-12-05", -3_500, "manicure")],
			"2026-12-08",
		);
		expect(r).toEqual({ moves: [], vanished: [], didntPost: [], dropAsk: [], nextState: new Map() });
	});

	it("rolls an unmatched entry on or before the posted-through day to the next business day", () => {
		const r = roll(
			[postedOn("2026-12-07")],
			[entry("e1", "2026-12-05", -3_500, "manicure"), entry("e2", "2026-12-07", -900, "tea")],
			"2026-12-08",
		);
		expect(moves(r)).toEqual([
			["e1", "2026-12-08", "not posted"],
			["e2", "2026-12-08", "not posted"],
		]);
		expect(r.nextState).toEqual(
			new Map([
				["e1", { origin: "2026-12-05" }],
				["e2", { origin: "2026-12-07" }],
			]),
		);
	});

	it("leaves an entry after the posted-through day alone and keeps its state", () => {
		const state = new Map([["e1", { origin: d("2026-12-03") }]]);
		const r = roll(
			[postedOn("2026-12-07")],
			[entry("e1", "2026-12-08", -3_500, "manicure")],
			"2026-12-08",
			state,
		);
		expect(r.moves).toEqual([]);
		expect(r.nextState).toEqual(state);
	});

	it("keeps an entry's start over a weekend, when its move went past today", () => {
		const fri = roll([postedOn("2026-12-03")], [entry("e1", "2026-12-03", -3_500, "manicure")], "2026-12-04");
		expect(moves(fri)).toEqual([["e1", "2026-12-04", "not posted"]]);
		const sat = roll(
			[postedOn("2026-12-04")],
			[entry("e1", "2026-12-04", -3_500, "manicure")],
			"2026-12-05",
			fri.nextState,
		);
		expect(moves(sat)).toEqual([["e1", "2026-12-07", "not posted"]]);
		const sun = roll(
			[postedOn("2026-12-04")],
			[entry("e1", "2026-12-07", -3_500, "manicure")],
			"2026-12-06",
			sat.nextState,
		);
		expect(sun.nextState).toEqual(new Map([["e1", { origin: "2026-12-03" }]]));
		const tue = roll(
			[postedOn("2026-12-07")],
			[entry("e1", "2026-12-07", -3_500, "manicure")],
			"2026-12-08",
			sun.nextState,
		);
		expect(moves(tue)).toEqual([["e1", "2026-12-08", "not posted"]]);
		const wed = roll(
			[postedOn("2026-12-08")],
			[entry("e1", "2026-12-08", -3_500, "manicure")],
			"2026-12-09",
			tue.nextState,
		);
		expect(wed.didntPost).toEqual([
			{ entryId: "e1", origin: "2026-12-03", businessDays: 3, paycheck: false },
		]);
	});

	it("drops the state of an entry that matched or posted", () => {
		const state = new Map([
			["e1", { origin: d("2026-12-03") }],
			["e2", { origin: d("2026-12-03") }],
		]);
		const r = roll(
			[postedOn("2026-12-07"), bank("b1", -500, "Coffee", "2026-12-07")],
			[
				entry("e1", "2026-12-07", -500, "Coffee"),
				entry("e2", "2026-12-07", -900, "tea", { status: "posted" }),
			],
			"2026-12-08",
			state,
		);
		expect(r.nextState).toEqual(new Map());
	});

	it("stops after the roll cap in business days from where it started: Didn't post", () => {
		const state = new Map([["e1", { origin: d("2026-12-05") }]]);
		const r = roll(
			[postedOn("2026-12-09")],
			[entry("e1", "2026-12-09", -3_500, "manicure")],
			"2026-12-10",
			state,
		);
		expect(r.moves).toEqual([]);
		expect(r.didntPost).toEqual([{ entryId: "e1", origin: "2026-12-05", businessDays: 3, paycheck: false }]);
		expect(r.nextState).toEqual(state);
		const longer = roll(
			[postedOn("2026-12-09")],
			[entry("e1", "2026-12-09", -3_500, "manicure")],
			"2026-12-10",
			state,
			4,
		);
		expect(moves(longer)).toEqual([["e1", "2026-12-10", "not posted"]]);
	});

	it("a paycheck waits one business day, then is listed", () => {
		const pay = entry("e1", "2026-12-04", 150_000, "Morticia payroll", { status: "planned" });
		const first = roll([postedOn("2026-12-04")], [pay], "2026-12-05");
		expect(moves(first)).toEqual([["e1", "2026-12-07", "not posted"]]);
		const state = new Map([["e1", { origin: d("2026-12-04") }]]);
		const second = roll([postedOn("2026-12-07")], [{ ...pay, date: d("2026-12-07") }], "2026-12-08", state);
		expect(second.didntPost).toEqual([
			{ entryId: "e1", origin: "2026-12-04", businessDays: 1, paycheck: true },
		]);
		const tax = entry("e3", "2026-12-04", -150_000, "payroll tax");
		const notIn = roll(
			[postedOn("2026-12-07")],
			[{ ...tax, date: d("2026-12-07") }],
			"2026-12-08",
			new Map([["e3", { origin: d("2026-12-04") }]]),
		);
		expect(moves(notIn)).toEqual([["e3", "2026-12-08", "not posted"]]);
		const gallery = entry("e2", "2026-12-07", 150_000, "gallery sale");
		const notPay = roll([postedOn("2026-12-07")], [gallery], "2026-12-08", state);
		expect(moves(notPay)).toEqual([["e2", "2026-12-08", "not posted"]]);
	});

	it("never moves a Posted entry, hand-posted or locked", () => {
		const r = roll(
			[postedOn("2026-12-07")],
			[
				entry("e1", "2026-12-05", -900, "tea", { status: "posted" }),
				entry("e2", "2026-12-05", -800, "scones", { status: "posted", confirmed: true }),
			],
			"2026-12-08",
		);
		expect(r).toEqual({ moves: [], vanished: [], didntPost: [], dropAsk: [], nextState: new Map() });
	});
});

describe("rollPlan: pending", () => {
	it("moves an entry matched to a pending item to the day after the posted-through day", () => {
		const r = roll(
			[postedOn("2026-12-07"), bank("b1", -500, "Coffee")],
			[entry("e1", "2026-12-07", -500, "Coffee")],
			"2026-12-08",
		);
		expect(moves(r)).toEqual([["e1", "2026-12-08", "pending"]]);
	});

	it("keeps the day it was spent while it rolls as pending: the first move records it, a later run keeps it", () => {
		const first = roll(
			[postedOn("2026-12-07"), bank("b1", -500, "Coffee")],
			[entry("e1", "2026-12-06", -500, "Coffee")],
			"2026-12-08",
		);
		expect(moves(first)).toEqual([["e1", "2026-12-08", "pending"]]);
		expect(first.nextState).toEqual(new Map([["e1", { origin: "2026-12-06" }]]));
		// Next run: the line now sits on Dec 8 and is still pending; its origin stays the day it was spent.
		const later = roll(
			[postedOn("2026-12-08"), bank("b1", -500, "Coffee")],
			[entry("e1", "2026-12-08", -500, "Coffee", { status: "pending" })],
			"2026-12-09",
			first.nextState,
		);
		expect(moves(later)).toEqual([["e1", "2026-12-09", "pending"]]);
		expect(later.nextState).toEqual(new Map([["e1", { origin: "2026-12-06" }]]));
		expect(later.didntPost).toEqual([]);
	});

	it("keeps an origin from rolling as unmatched when the line then shows as pending, though it doesn't move", () => {
		const state = new Map([["e1", { origin: d("2026-12-04") }]]);
		const r = roll(
			[postedOn("2026-12-07"), bank("b1", -500, "Coffee")],
			[entry("e1", "2026-12-08", -500, "Coffee")],
			"2026-12-08",
			state,
		);
		expect(r.moves).toEqual([]);
		expect(r.nextState).toEqual(new Map([["e1", { origin: "2026-12-04" }]]));
		expect(r.didntPost).toEqual([]);
	});

	it("a pending match that doesn't move and has no origin records none", () => {
		const r = roll(
			[postedOn("2026-12-07"), bank("b1", -500, "Coffee")],
			[entry("e1", "2026-12-08", -500, "Coffee")],
			"2026-12-08",
		);
		expect(r.nextState).toEqual(new Map());
	});

	it("clears an old vanish when the line is matched pending again, but keeps its origin", () => {
		const state = new Map([["e1", { origin: d("2026-12-04"), vanishedOn: d("2026-12-06") }]]);
		const r = roll(
			[postedOn("2026-12-07"), bank("b2", -500, "Coffee")],
			[entry("e1", "2026-12-08", -500, "Coffee")],
			"2026-12-08",
			state,
		);
		expect(r.nextState).toEqual(new Map([["e1", { origin: "2026-12-04" }]]));
	});

	it("drops the origin when the line matches a posted item, or is Posted", () => {
		const state = new Map([
			["e1", { origin: d("2026-12-04") }],
			["e2", { origin: d("2026-12-04") }],
		]);
		const r = roll(
			[postedOn("2026-12-08"), bank("b1", -500, "Coffee", "2026-12-08"), bank("b2", -900, "Tea")],
			[
				entry("e1", "2026-12-08", -500, "Coffee", { status: "pending" }),
				entry("e2", "2026-12-08", -900, "Tea", { status: "posted" }),
			],
			"2026-12-09",
			state,
		);
		expect(r.nextState).toEqual(new Map());
	});

	it("drops the origin when the bank posted a different amount than the entry's", () => {
		const r = roll(
			[postedOn("2026-12-08"), bank("b1", -3_180, "Ravens Roost", "2026-12-08")],
			[entry("e1", "2026-12-08", -2_650, "Ravens Roost")],
			"2026-12-09",
			new Map([["e1", { origin: d("2026-12-04") }]]),
		);
		expect(r.nextState).toEqual(new Map());
	});

	it("a split with one posted part and one pending part keeps the origin", () => {
		const r = roll(
			[
				postedOn("2026-12-07"),
				bank("s1", 200_000, "NIGHTSHADE DIVIDEND", "2026-12-07"),
				bank("s2", 100_000, "NIGHTSHADE DIVIDEND"),
			],
			[entry("e1", "2026-12-06", 300_000, "dividends")],
			"2026-12-08",
		);
		expect(r.nextState).toEqual(new Map([["e1", { origin: "2026-12-06" }]]));
	});

	it("moves an amount-differs entry with a pending item the same way", () => {
		const r = roll(
			[postedOn("2026-12-07"), bank("b1", -3_180, "Ravens Roost")],
			[entry("e1", "2026-12-07", -2_650, "Ravens Roost")],
			"2026-12-08",
		);
		expect(moves(r)).toEqual([["e1", "2026-12-08", "pending"]]);
	});

	it("never moves a pending entry already on that day, or back from a later one", () => {
		const r = roll(
			[postedOn("2026-12-07"), bank("b1", -500, "Coffee"), bank("b2", -600, "Tea")],
			[
				entry("e1", "2026-12-08", -500, "Coffee"),
				entry("e2", "2026-12-10", -600, "Tea", { status: "planned" }),
			],
			"2026-12-08",
		);
		expect(r.moves).toEqual([]);
	});

	it("keeps a pending entry within a day of today when the bank is quiet", () => {
		const r = roll(
			[postedOn("2026-12-01"), bank("b1", -500, "Coffee")],
			[entry("e1", "2026-12-07", -500, "Coffee", { status: "pending" })],
			"2026-12-09",
		);
		expect(moves(r)).toEqual([["e1", "2026-12-08", "pending"]]);
	});

	it("a split with pending parts rolls once", () => {
		const r = roll(
			[
				postedOn("2026-12-07"),
				bank("s1", 200_000, "NIGHTSHADE DIVIDEND"),
				bank("s2", 100_000, "NIGHTSHADE DIVIDEND"),
			],
			[entry("e1", "2026-12-07", 300_000, "dividends")],
			"2026-12-08",
		);
		expect(moves(r)).toEqual([["e1", "2026-12-08", "pending"]]);
	});

	it("never moves a Posted entry matched to a pending item", () => {
		const r = roll(
			[postedOn("2026-12-07"), bank("b1", -500, "Coffee")],
			[entry("e1", "2026-12-07", -500, "Coffee", { status: "posted" })],
			"2026-12-08",
		);
		expect(r.moves).toEqual([]);
	});
});

describe("rollPlan: vanished", () => {
	it("a Pending entry whose bank item is gone goes back to Charged and keeps rolling, with no cap", () => {
		const r = roll(
			[postedOn("2026-12-07")],
			[entry("e1", "2026-12-02", -1_200, "Hemlock & Co", { status: "pending" })],
			"2026-12-08",
		);
		expect(r.vanished).toEqual(["e1"]);
		expect(moves(r)).toEqual([["e1", "2026-12-08", "vanished"]]);
		expect(r.nextState).toEqual(new Map([["e1", { vanishedOn: "2026-12-08" }]]));
		expect(r.didntPost).toEqual([]);
	});

	it("asks Drop this? 7 days after it vanished, and keeps asking", () => {
		const state = new Map([["e1", { vanishedOn: d("2026-12-02") }]]);
		const charged = entry("e1", "2026-12-08", -1_200, "Hemlock & Co");
		const sixth = roll([postedOn("2026-12-07")], [charged], "2026-12-08", state);
		expect(sixth.dropAsk).toEqual([]);
		expect(sixth.vanished).toEqual([]);
		const seventh = roll([postedOn("2026-12-08")], [charged], "2026-12-09", state);
		expect(seventh.dropAsk).toEqual([{ entryId: "e1", vanishedOn: "2026-12-02", days: 7 }]);
		expect(moves(seventh)).toEqual([["e1", "2026-12-09", "vanished"]]);
		expect(seventh.nextState).toEqual(state);
	});

	it("forgets the vanish when the entry matches again, even under a new bank id", () => {
		const state = new Map([["e1", { vanishedOn: d("2026-12-02") }]]);
		const r = roll(
			[bank("b-new", -1_200, "Hemlock & Co", "2026-12-08")],
			[entry("e1", "2026-12-08", -1_200, "Hemlock & Co")],
			"2026-12-09",
			state,
		);
		expect(r).toEqual({ moves: [], vanished: [], didntPost: [], dropAsk: [], nextState: new Map() });
	});
});

describe("rollPlan with the write plan, run after run", () => {
	/** One daily run: plan the writes and the rolls, then apply them the way a caller would. */
	const run = (
		items: BankItem[],
		record: ReconcileEntry[],
		today: IsoDate,
		state: Map<string, RollState>,
	) => {
		const w = { from: d("2026-11-25"), to: today, today };
		const match = reconcileMatch(items, record, w, ctx);
		const writes = reconcilePlan(items, match, w, ctx, opts.paycheckWords);
		const rolls = rollPlan(items, match, today, state, opts);
		const byId = new Map(record.map((e) => [e.id, e]));
		for (const u of writes.updates) byId.set(u.before.id, { ...u.before, ...u.after });
		for (const id of rolls.vanished) {
			const e = byId.get(id);
			if (e) byId.set(id, { ...e, status: "charged" });
		}
		for (const m of rolls.moves) {
			const e = byId.get(m.entryId);
			if (e) byId.set(m.entryId, { ...e, date: m.to });
		}
		const added = writes.adds.map((a) => ({ id: `${a.bank.id}@${today}`, note: a.note, ...a.entry }));
		return { record: [...byId.values(), ...added], state: rolls.nextState, writes, rolls };
	};

	it("a card hold pending for over a week on a busy account is added once and posts onto it", () => {
		const hold = bank("inn", -18_000, "Purchase authorized on 12/02 Crypt Inn Gloomsville NJ Card 1313");
		let record: ReconcileEntry[] = [];
		let state = new Map<string, RollState>();
		let adds = 0;
		for (let day = 2; day <= 10; day++) {
			const today = d(`2026-12-${String(day).padStart(2, "0")}`);
			const r = run([postedOn(addDays(today, -1)), hold], record, today, state);
			adds += r.writes.adds.filter((a) => a.bank.id === "inn").length;
			expect(r.rolls.vanished).toEqual([]);
			record = r.record;
			state = r.state;
		}
		expect(adds).toBe(1);
		const posted = run(
			[{ ...hold, pending: false, posted: d("2026-12-11") }],
			record,
			d("2026-12-11"),
			state,
		);
		expect(posted.writes.adds).toEqual([]);
		expect(posted.writes.updates.map((u) => u.after.status)).toEqual(["posted"]);
	});

	it("a non-card pending item on a quiet account is added once and stays matched until it posts", () => {
		const atm = bank("atm", -6_000, "ATM WITHDRAWAL 0042");
		let record: ReconcileEntry[] = [];
		let state = new Map<string, RollState>();
		let adds = 0;
		for (let day = 2; day <= 12; day++) {
			const today = d(`2026-12-${String(day).padStart(2, "0")}`);
			const r = run([postedOn("2026-12-01"), atm], record, today, state);
			adds += r.writes.adds.filter((a) => a.bank.id === "atm").length;
			expect(r.rolls.vanished).toEqual([]);
			record = r.record;
			state = r.state;
		}
		expect(adds).toBe(1);
		const posted = run(
			[postedOn("2026-12-01"), { ...atm, pending: false, posted: d("2026-12-13") }],
			record,
			d("2026-12-13"),
			state,
		);
		expect(posted.writes.adds).toEqual([]);
		expect(posted.writes.updates.map((u) => u.after.status)).toEqual(["posted"]);
	});
});
