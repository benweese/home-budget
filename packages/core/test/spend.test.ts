import { describe, expect, it } from "vitest";
import {
	addDays,
	checkCashFlow,
	checkEnvelope,
	daysBetween,
	envelopeCovers,
	envelopeSummary,
	parseIsoDate,
	pullStillCovers,
	spendAnswer,
	spendHorizon,
	type CashFlowResult,
	type DailyBalance,
	type Envelope,
	type EnvelopeSummary,
	type IsoDate,
	type MortgageFacts,
} from "../src/index.ts";

const d = parseIsoDate;
const today = d("2026-12-03");
const cushion = 50_000;

/** Flat balances from `from` to `to`, with some days overridden. */
function balances(
	from: string,
	to: string,
	cents: number,
	overrides: Record<string, number> = {},
): DailyBalance[] {
	const out: DailyBalance[] = [];
	for (let day: IsoDate = d(from); daysBetween(day, d(to)) >= 0; day = addDays(day, 1)) {
		out.push({ date: day, cents: overrides[day] ?? cents });
	}
	return out;
}

// Mortgage paydays 12-11 and 12-24: the lock window is 12-01..12-10 and 12-24 on.
const mortgage: MortgageFacts = {
	entries: [
		{ date: d("2026-12-11"), amountCents: -70_000, kind: "set-aside" },
		{ date: d("2026-12-24"), amountCents: -70_000, kind: "set-aside" },
	],
	shifts: new Map(),
	paydays: [d("2026-12-11"), d("2026-12-24")],
};
const check = (amount: number, date: IsoDate, b: DailyBalance[]) =>
	checkCashFlow(amount, date, today, cushion, b, mortgage);

describe("spendHorizon", () => {
	it.each([
		["2026-12-01", "2026-12-15"],
		["2026-12-14", "2026-12-15"],
		["2026-12-15", "2027-01-15"],
		["2026-12-31", "2027-01-15"],
		["2026-11-30", "2026-12-15"],
	])("%s checks through %s", (date, horizon) => {
		expect(spendHorizon(d(date))).toBe(horizon);
	});
});

describe("checkCashFlow", () => {
	it("yes when no day goes under the cushion (exactly the cushion is fine)", () => {
		const r = check(10_000, today, balances("2026-12-03", "2026-12-15", 60_000));
		expect(r).toEqual({
			status: "yes",
			horizon: "2026-12-15",
			lowest: { date: "2026-12-03", cents: 50_000 },
		});
	});

	it("checks from today when the purchase date is in the past", () => {
		const r = check(10_000, d("2026-11-20"), balances("2026-12-03", "2026-12-15", 60_000));
		expect(r.status).toBe("yes");
	});

	it("no when a dip falls in the lock window", () => {
		const r = check(10_000, today, balances("2026-12-03", "2026-12-15", 60_000, { "2026-12-08": 55_000 }));
		expect(r).toMatchObject({ status: "no", reason: "locked" });
	});

	it("ask when every dip is outside the lock and that day's pot covers it", () => {
		const r = check(10_000, today, balances("2026-12-03", "2026-12-15", 60_000, { "2026-12-12": 40_000 }));
		expect(r).toEqual({
			status: "ask",
			horizon: "2026-12-15",
			lowest: { date: "2026-12-12", cents: 30_000 },
			shortfall: 20_000,
			alreadyUnder: 10_000,
			needBy: "2026-12-12",
			pot: 70_000,
		});
	});

	it("an ask's shortfall is the purchase plus how far under the cushion the day already is", () => {
		// 12-12 ends at $400.00 before the purchase: $100.00 under the $500.00 cushion. A $182.33 purchase adds on top.
		const r = check(18_233, today, balances("2026-12-03", "2026-12-15", 80_000, { "2026-12-12": 40_000 }));
		expect(r).toMatchObject({ status: "ask", shortfall: 28_233, alreadyUnder: 10_000 });
	});

	it("an ask on a day that was at the cushion has nothing already under it", () => {
		const r = check(10_000, today, balances("2026-12-03", "2026-12-15", 60_000, { "2026-12-12": 50_000 }));
		expect(r).toMatchObject({ status: "ask", shortfall: 10_000, alreadyUnder: 0 });
	});

	it("no when that day's pot can't cover the shortfall", () => {
		const r = check(10_000, today, balances("2026-12-03", "2026-12-15", 60_000, { "2026-12-12": -30_000 }));
		expect(r).toMatchObject({
			status: "no",
			reason: "pot too small",
			shortfall: 90_000,
			needBy: "2026-12-12",
			pot: 70_000,
		});
	});

	it("unknown when the forecast doesn't reach the horizon", () => {
		expect(check(10_000, today, balances("2026-12-03", "2026-12-14", 60_000))).toEqual({
			status: "unknown",
			reason: "forecast too short",
			horizon: "2026-12-15",
		});
	});

	it("yes when nothing new leaves the forecast, even if it already dips or the forecast is short", () => {
		expect(check(0, today, balances("2026-12-03", "2026-12-15", 10_000))).toEqual({
			status: "yes",
			horizon: "2026-12-15",
		});
		expect(check(0, today, []).status).toBe("yes");
	});

	it("checks each dip against that day's pot, not just the lowest day's", () => {
		// The pot is 70,000 from 12-11 and 140,000 from the second set-aside on 12-18.
		const twoSetAsides: MortgageFacts = {
			entries: [
				{ date: d("2026-12-11"), amountCents: -70_000, kind: "set-aside" },
				{ date: d("2026-12-18"), amountCents: -70_000, kind: "set-aside" },
			],
			shifts: new Map(),
			paydays: [d("2026-12-11"), d("2026-12-24")],
		};
		const day = d("2026-12-15");
		// 12-16 is short 110,000 with a 70,000 pot; the lowest day, 12-20, is short 130,000 with a 140,000 pot.
		const b = balances("2026-12-15", "2027-01-15", 60_000, { "2026-12-16": -50_000, "2026-12-20": -70_000 });
		expect(checkCashFlow(10_000, day, day, cushion, b, twoSetAsides)).toMatchObject({
			status: "no",
			reason: "pot too small",
			shortfall: 110_000,
			needBy: "2026-12-16",
			pot: 70_000,
			lowest: { date: "2026-12-20", cents: -80_000 },
		});
	});

	it("starts at a future purchase date", () => {
		const b = balances("2026-12-03", "2026-12-15", 60_000, { "2026-12-05": 0 });
		expect(check(10_000, d("2026-12-10"), b).status).toBe("yes");
	});

	it("takes the horizon from today when the purchase date is in the past", () => {
		const r = check(10_000, d("2026-11-10"), balances("2026-12-03", "2026-12-15", 60_000));
		expect(r).toMatchObject({ status: "yes", horizon: "2026-12-15" });
	});

	it("rejects a negative amount or cents that aren't whole", () => {
		expect(() => check(-1, today, [])).toThrow(RangeError);
		expect(() => check(1.5, today, [])).toThrow(RangeError);
	});
});

const weekly = (id: string, cents: number): Envelope => ({
	id,
	name: id,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents }] },
	private: false,
	createdBy: "pat",
	builtIn: true,
});
const snacks = weekly("snacks", 15_000);
const games = weekly("games", 8_000);
const envelopes = [snacks, games];
const spent = [
	{ date: d("2026-12-02"), amountCents: -12_000, parts: [{ envelopeId: "snacks", cents: 12_000 }] },
];
const summaryOn = (e: Envelope, date: IsoDate): EnvelopeSummary => {
	const s = envelopeSummary(e, date, today, spent, [], envelopes);
	if (!s) throw new Error("no period");
	return s;
};
const thisWeek = envelopes.map((e) => summaryOn(e, today));

describe("checkEnvelope", () => {
	it("ok with what's left after", () => {
		expect(checkEnvelope(summaryOn(snacks, today), 2_000, today, thisWeek, envelopes)).toEqual({
			status: "ok",
			when: "this",
			envelopeId: "snacks",
			left: 3_000,
			after: 1_000,
		});
	});

	it("over this week offers pulls that cover the shortfall alone", () => {
		const c = checkEnvelope(summaryOn(snacks, today), 5_000, today, thisWeek, envelopes);
		expect(c).toMatchObject({ status: "over", when: "this", left: 3_000, shortfall: 2_000 });
		expect(c.status === "over" && c.pulls.map((p) => p.envelopeId)).toEqual(["games"]);
	});

	it("over in a future week offers no pulls", () => {
		const c = checkEnvelope(summaryOn(snacks, d("2026-12-10")), 20_000, today, thisWeek, envelopes);
		expect(c).toMatchObject({ status: "over", when: "future", pulls: [] });
	});

	it("a past week is only logged", () => {
		expect(checkEnvelope(summaryOn(snacks, d("2026-11-25")), 2_000, today, thisWeek, envelopes)).toEqual({
			status: "log",
			when: "past",
			envelopeId: "snacks",
		});
	});

	it("unset when no amount is in force", () => {
		expect(
			checkEnvelope(summaryOn(snacks, d("2026-11-20")), 2_000, d("2026-11-20"), [], envelopes),
		).toMatchObject({
			status: "unset",
		});
	});
});

describe("envelopeCovers", () => {
	it("is what's left (never below 0) plus an accepted pull", () => {
		const over = checkEnvelope(summaryOn(snacks, today), 5_000, today, thisWeek, envelopes);
		expect(envelopeCovers(over, 5_000)).toBe(3_000);
		expect(envelopeCovers(over, 5_000, 2_000)).toBe(5_000);
		expect(envelopeCovers({ status: "log", when: "past", envelopeId: "snacks" }, 5_000, 2_000)).toBe(0);
	});

	it("never covers more than the purchase, and adds a pull only this week", () => {
		const ok = checkEnvelope(summaryOn(snacks, today), 2_000, today, thisWeek, envelopes);
		expect(envelopeCovers(ok, 2_000)).toBe(2_000);
		const future = checkEnvelope(summaryOn(snacks, d("2026-12-10")), 20_000, today, thisWeek, envelopes);
		expect(envelopeCovers(future, 20_000, 5_000)).toBe(15_000);
	});
});

describe("spendAnswer", () => {
	const yes: CashFlowResult = {
		status: "yes",
		horizon: d("2026-12-15"),
		lowest: { date: today, cents: 60_000 },
	};
	const no: CashFlowResult = {
		status: "no",
		reason: "locked",
		horizon: d("2026-12-15"),
		lowest: { date: today, cents: 1 },
	};
	const over = checkEnvelope(summaryOn(snacks, today), 5_000, today, thisWeek, envelopes);

	it("stale data asks the admin, whatever the numbers", () => {
		expect(spendAnswer(yes, undefined, true)).toEqual({ answer: "ask", reason: "stale data" });
	});

	it("cash flow first: no wins, and no pull is offered", () => {
		expect(spendAnswer(no, over, false)).toEqual({ answer: "no", cash: no });
	});

	it("offers a pull when over this week, with yes on decline", () => {
		expect(spendAnswer(yes, over, false)).toMatchObject({ answer: "pull", decline: "yes" });
	});

	it("yes when over with no pull available", () => {
		const noPulls = checkEnvelope(summaryOn(snacks, today), 20_000, today, thisWeek, envelopes);
		expect(spendAnswer(yes, noPulls, false)).toEqual({ answer: "yes", envelope: noPulls });
	});

	it("yes without an envelope", () => {
		expect(spendAnswer(yes, undefined, false)).toEqual({ answer: "yes" });
	});
});

describe("pullStillCovers", () => {
	it("writes the pull only if the source still has the shortfall", () => {
		const source = summaryOn(games, today);
		expect(pullStillCovers(source, 8_000)).toBe(true);
		expect(pullStillCovers(source, 8_001)).toBe(false);
	});
});
