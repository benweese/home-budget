import { describe, expect, it } from "vitest";
import {
	LOW_BALANCE_LOOK_AHEAD_DAYS,
	LOW_BALANCE_MAX_LOOK_AHEAD_DAYS,
	LOW_BALANCE_MIN_LOOK_AHEAD_DAYS,
	LOW_BALANCE_WORSEN_CENTS,
	PRIVATE_DESCRIPTION,
	buildForecast,
	dashboardHome,
	lowBalanceAlertDue,
	lowBalanceWarning,
	parseIsoDate,
	privateEntryIds,
	type DashboardSnapshot,
	type Envelope,
	type ForecastEntry,
	type ForecastRecurring,
	type LowBalanceDip,
	type LowBalanceOptions,
	type LowBalanceResult,
} from "../src/index.ts";

const d = parseIsoDate;
const HOUR = 3_600_000;
// Thu Dec 3 2026, 10:00 in New York (UTC-5).
const now = new Date("2026-12-03T15:00:00Z");

const planned = (
	id: string,
	date: string,
	amountCents: number,
	note = id,
	partIn?: string,
): ForecastEntry => ({
	id,
	date: d(date),
	amountCents,
	status: "planned",
	note,
	parts: partIn === undefined ? [] : [{ envelopeId: partIn, cents: amountCents }],
});

/** A paycheck of nothing on the 20th: it only gives the forecast a payday (so there is a verdict) without moving a balance. */
const payday: ForecastRecurring = {
	id: "pay-marker",
	name: "Pay marker",
	amountCents: 0,
	paycheck: "paycheck",
	schedule: { unit: "month", every: 1, day: 20, start: d("2026-01-01"), shift: "none" },
};

const rent: ForecastRecurring = {
	id: "rent",
	name: "Rent",
	amountCents: -80_000,
	schedule: { unit: "month", every: 1, day: 5, start: d("2026-01-01"), shift: "none" },
};

const base: DashboardSnapshot = {
	viewerId: "gomez",
	people: [
		{ id: "gomez", name: "Gomez", role: "admin", avatar: "badge-1" },
		{ id: "morticia", name: "Morticia", role: "member", avatar: null },
	],
	timeZone: "America/New_York",
	cushionCents: 10_000,
	freshness: { mode: "live", lastLiveOkAt: now.getTime() - 5 * HOUR, needsReauth: false },
	tagVocabulary: { envelopes: [], owners: [{ tag: "morticia", ownerId: "morticia" }] },
	escrow: [],
	familyLoanOwed: [],
	ledger: { openingCents: 100_000, entries: [], recurring: [payday], moves: [], envelopes: [] },
};

const snap = (
	ledger: Partial<DashboardSnapshot["ledger"]> = {},
	extra: Partial<DashboardSnapshot> = {},
): DashboardSnapshot => ({
	...base,
	...extra,
	ledger: { ...base.ledger, ...ledger },
});

const CUSHION = 50_000;
const opts = (over: Partial<LowBalanceOptions> = {}): LowBalanceOptions => ({
	cushionCents: CUSHION,
	lookAheadDays: LOW_BALANCE_LOOK_AHEAD_DAYS,
	...over,
});
const warn = (s: DashboardSnapshot, over: Partial<LowBalanceOptions> = {}): LowBalanceResult =>
	lowBalanceWarning(s, now, opts(over));
const dipOf = (result: LowBalanceResult): LowBalanceDip => {
	if (result.kind !== "dip") throw new Error(`expected a dip, got ${result.kind}`);
	return result.dip;
};

describe("the constants", () => {
	it("are the ones the docs say", () => {
		expect(LOW_BALANCE_LOOK_AHEAD_DAYS).toBe(5);
		expect(LOW_BALANCE_MIN_LOOK_AHEAD_DAYS).toBe(1);
		expect(LOW_BALANCE_MAX_LOOK_AHEAD_DAYS).toBe(14);
		expect(LOW_BALANCE_WORSEN_CENTS).toBe(5000);
	});
});

describe("when there is no dip", () => {
	it("is clear for a forecast that stays above the cushion", () => {
		expect(warn(snap({ entries: [planned("bill", "2026-12-05", -20_000)] }))).toEqual({ kind: "clear" });
	});

	it("is clear when a day ends exactly at the cushion, and a dip with one cent less", () => {
		expect(warn(snap({ entries: [planned("bill", "2026-12-05", -50_000)] }))).toEqual({ kind: "clear" });
		const dip = dipOf(warn(snap({ entries: [planned("bill", "2026-12-05", -50_001)] })));
		expect(dip.balanceCents).toBe(49_999);
		expect(dip.shortfallCents).toBe(1);
	});

	it("a cushion of zero is only about a balance below zero", () => {
		expect(warn(snap({ entries: [planned("bill", "2026-12-05", -100_000)] }), { cushionCents: 0 })).toEqual({
			kind: "clear",
		});
		const dip = dipOf(
			warn(snap({ entries: [planned("bill", "2026-12-05", -100_001)] }), { cushionCents: 0 }),
		);
		expect(dip.balanceCents).toBe(-1);
		expect(dip.shortfallCents).toBe(1);
	});
});

describe("the first dip in the window", () => {
	const entries = [planned("big", "2026-12-05", -60_000, "Big bill")];

	it("names the day, the balance, how far away it is and how far under the cushion", () => {
		const dip = dipOf(warn(snap({ entries })));
		expect(dip).toEqual({
			date: "2026-12-05",
			balanceCents: 40_000,
			daysAway: 2,
			shortfallCents: 10_000,
			alreadyBelow: false,
			causes: [{ amountCents: -60_000, name: "Big bill" }],
		});
	});

	it("is the earliest under-cushion day, not the lowest", () => {
		const dip = dipOf(
			warn(snap({ entries: [planned("a", "2026-12-04", -60_000), planned("b", "2026-12-06", -30_000)] })),
		);
		expect(dip.date).toBe("2026-12-04");
		expect(dip.daysAway).toBe(1);
		expect(dip.balanceCents).toBe(40_000);
	});

	it("includes the last day of the window and leaves the day after it out", () => {
		// Dec 3 + 5 days = Dec 8.
		expect(dipOf(warn(snap({ entries: [planned("x", "2026-12-08", -60_000)] }))).daysAway).toBe(5);
		expect(warn(snap({ entries: [planned("x", "2026-12-09", -60_000)] }))).toEqual({ kind: "clear" });
		expect(
			dipOf(warn(snap({ entries: [planned("x", "2026-12-09", -60_000)] }), { lookAheadDays: 6 })).daysAway,
		).toBe(6);
	});

	it("looks the number of days the caller asks for, from 1 to 14", () => {
		const far = snap({ entries: [planned("x", "2026-12-17", -60_000)] });
		expect(warn(far, { lookAheadDays: 13 })).toEqual({ kind: "clear" });
		expect(dipOf(warn(far, { lookAheadDays: 14 })).date).toBe("2026-12-17");
		const tomorrow = snap({ entries: [planned("x", "2026-12-04", -60_000)] });
		expect(dipOf(warn(tomorrow, { lookAheadDays: 1 })).daysAway).toBe(1);
		expect(warn(snap({ entries: [planned("x", "2026-12-05", -60_000)] }), { lookAheadDays: 1 })).toEqual({
			kind: "clear",
		});
	});

	it("can be today, with today's own bill as the cause", () => {
		const dip = dipOf(warn(snap({ entries: [planned("now", "2026-12-03", -70_000, "Water bill")] })));
		expect(dip).toMatchObject({ date: "2026-12-03", daysAway: 0, alreadyBelow: false });
		expect(dip.causes).toEqual([{ amountCents: -70_000, name: "Water bill" }]);
	});

	it("an overdue planned bill counts today and is today's cause", () => {
		const dip = dipOf(warn(snap({ entries: [planned("late", "2026-12-01", -70_000, "Late bill")] })));
		expect(dip.date).toBe("2026-12-03");
		expect(dip.causes).toEqual([{ amountCents: -70_000, name: "Late bill" }]);
	});

	it("is already below when the balance starts under the cushion: no bill to blame", () => {
		const dip = dipOf(
			warn(snap({ openingCents: 30_000, entries: [planned("small", "2026-12-04", -1_000)] })),
		);
		expect(dip).toMatchObject({ date: "2026-12-03", daysAway: 0, alreadyBelow: true, causes: [] });
	});

	it("a balance exactly at the cushion going into the day is not already below it", () => {
		const dip = dipOf(
			warn(snap({ openingCents: CUSHION, entries: [planned("one", "2026-12-03", -1, "Penny bill")] })),
		);
		expect(dip).toMatchObject({ date: "2026-12-03", balanceCents: 49_999, alreadyBelow: false });
		expect(dip.causes).toEqual([{ amountCents: -1, name: "Penny bill" }]);
	});

	it("names causes for the first dip day only, not for the days after", () => {
		const result = dipOf(
			warn(snap({ entries: [planned("a", "2026-12-04", -60_000), planned("b", "2026-12-05", -5_000)] })),
		);
		expect(result.date).toBe("2026-12-04");
		expect(result.causes).toHaveLength(1);
	});

	it("is a dip for a day that ends under the cushion after a payday lifted it before", () => {
		const entries = [
			planned("pay", "2026-12-04", 200_000, "Dividends"),
			planned("rent", "2026-12-05", -260_000, "Rent"),
		];
		const dip = dipOf(warn(snap({ entries })));
		expect(dip).toMatchObject({ date: "2026-12-05", balanceCents: 40_000, alreadyBelow: false });
		expect(dip.causes).toEqual([{ amountCents: -260_000, name: "Rent" }]);
	});
});

describe("the causes", () => {
	it("are the money-out lines of the day, biggest first; money in and a zero are left out", () => {
		const entries = [
			planned("small", "2026-12-05", -5_000, "Small"),
			planned("in", "2026-12-05", 1_000, "Refund"),
			planned("zero", "2026-12-05", 0, "Nothing"),
			planned("big", "2026-12-05", -70_000, "Big"),
			planned("mid", "2026-12-05", -20_000, "Mid"),
		];
		expect(dipOf(warn(snap({ entries }))).causes.map((c) => [c.name, c.amountCents])).toEqual([
			["Big", -70_000],
			["Mid", -20_000],
			["Small", -5_000],
		]);
	});

	it("break a tie by name, a private line last", () => {
		const entries = [
			planned("z", "2026-12-05", -30_000, "Zed"),
			planned("p", "2026-12-05", -30_000, PRIVATE_DESCRIPTION),
			planned("a", "2026-12-05", -30_000, "Able"),
			planned("m", "2026-12-05", -30_000, "Mid"),
		];
		expect(dipOf(warn(snap({ entries }))).causes.map((c) => c.name)).toEqual([
			"Able",
			"Mid",
			"Zed",
			undefined,
		]);
	});

	it("tie-break is the same whatever order the lines come in", () => {
		const a = planned("a", "2026-12-05", -30_000, "Able");
		const z = planned("z", "2026-12-05", -30_000, "Zed");
		const p = planned("p", "2026-12-05", -30_000, PRIVATE_DESCRIPTION);
		for (const entries of [
			[a, z, p],
			[p, z, a],
			[z, p, a],
		]) {
			expect(dipOf(warn(snap({ entries }))).causes.map((c) => c.name)).toEqual(["Able", "Zed", undefined]);
		}
	});

	it("include a recurring bill by its name", () => {
		const dip = dipOf(warn(snap({ recurring: [payday, rent] })));
		expect(dip.date).toBe("2026-12-05");
		expect(dip.balanceCents).toBe(20_000);
		expect(dip.causes).toEqual([{ amountCents: -80_000, name: "Rent" }]);
	});

	it("leave an envelope's reserve out: money held back is not a bill", () => {
		const envelope: Envelope = {
			id: "groceries",
			name: "Groceries",
			tag: "groceries",
			kind: "budget",
			cadence: { kind: "weekly", amounts: [{ from: d("2026-01-01"), cents: 200_000 }] },
			private: false,
			createdBy: "gomez",
			builtIn: true,
		};
		const s = snap({ envelopes: [envelope] });
		// The forecast really does hold something back on some day in the window; it is the dip, and no bill is blamed.
		const forecast = buildForecast({ ...s.ledger, today: d("2026-12-03") });
		const reserved = forecast.days.slice(0, 6).filter((day) => day.lines.some((l) => l.kind === "reserve"));
		expect(reserved.length).toBeGreaterThan(0);
		const dip = dipOf(warn(s));
		expect(dip.alreadyBelow).toBe(false);
		expect(dip.causes).toEqual([]);
	});
});

describe("private lines keep their amount and lose their name", () => {
	const privateEnvelope: Envelope = {
		id: "private-1",
		name: "Private",
		tag: "private-1",
		kind: "budget",
		cadence: { kind: "weekly", amounts: [{ from: d("2026-01-01"), cents: 0 }] },
		private: true,
		createdBy: "morticia",
		builtIn: false,
	};

	it("an entry with a part in a private envelope has no name", () => {
		const s = snap({
			envelopes: [privateEnvelope],
			entries: [planned("p", "2026-12-05", -70_000, "Surprise gift", "private-1")],
		});
		expect(dipOf(warn(s)).causes).toEqual([{ amountCents: -70_000 }]);
		expect([...privateEntryIds(s)]).toEqual(["p"]);
	});

	it("an entry ticked Private (its note is the masked words) has no name", () => {
		const s = snap({ entries: [planned("p", "2026-12-05", -70_000, PRIVATE_DESCRIPTION)] });
		expect(dipOf(warn(s)).causes).toEqual([{ amountCents: -70_000 }]);
	});

	it("a note with a hidden tag has no name, but #privateschool is only a name", () => {
		const hidden = snap({ entries: [planned("p", "2026-12-05", -70_000, "Gift #private:50")] });
		expect(dipOf(warn(hidden)).causes).toEqual([{ amountCents: -70_000 }]);
		const school = snap({ entries: [planned("s", "2026-12-05", -70_000, "Tuition #privateschool")] });
		expect(dipOf(warn(school)).causes).toEqual([{ amountCents: -70_000, name: "Tuition #privateschool" }]);
		const word = snap({ entries: [planned("w", "2026-12-05", -70_000, "x#private")] });
		expect(dipOf(warn(word)).causes).toEqual([{ amountCents: -70_000, name: "x#private" }]);
	});

	it("never carries the name anywhere in the answer", () => {
		const s = snap({ entries: [planned("p", "2026-12-05", -70_000, PRIVATE_DESCRIPTION)] });
		const text = JSON.stringify(warn(s));
		expect(text).not.toContain("Private");
		expect(text).not.toContain("note");
	});
});

describe("old or missing bank data says nothing either way", () => {
	const dips = [planned("big", "2026-12-05", -60_000)];

	it("is unknown when the numbers are stale, even with a dip coming", () => {
		const stale = snap(
			{ entries: dips },
			{ freshness: { mode: "live", lastLiveOkAt: now.getTime() - 100 * HOUR, needsReauth: false } },
		);
		expect(dashboardHome(stale, now).freshness.stale).toBe(true);
		expect(warn(stale)).toEqual({ kind: "unknown", reason: "stale" });
	});

	it("is unknown when the bank was never read", () => {
		const never = snap({ entries: dips }, { freshness: { mode: "live", needsReauth: false } });
		expect(warn(never)).toEqual({ kind: "unknown", reason: "stale" });
	});

	it("is unknown (no data) when there is nothing to judge: no paycheck is set up", () => {
		const noPay = snap({ entries: dips, recurring: [] });
		expect(dashboardHome(noPay, now).freshness.stale).toBe(false);
		expect(warn(noPay)).toEqual({ kind: "unknown", reason: "no-data" });
	});
});

describe("asking badly is a bug, not data", () => {
	const s = snap();
	it("refuses a cushion that isn't whole cents of zero or more", () => {
		for (const cushionCents of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
			expect(() => warn(s, { cushionCents })).toThrow(RangeError);
		}
		expect(() => warn(s, { cushionCents: 0 })).not.toThrow();
	});

	it("refuses a look-ahead that isn't a whole number from 1 to 14", () => {
		for (const lookAheadDays of [0, 15, -1, 2.5, Number.NaN]) {
			expect(() => warn(s, { lookAheadDays })).toThrow(RangeError);
		}
		expect(() => warn(s, { lookAheadDays: 1 })).not.toThrow();
		expect(() => warn(s, { lookAheadDays: 14 })).not.toThrow();
	});
});

describe("once per dip", () => {
	const dip = (balanceCents: number): LowBalanceDip => ({
		date: d("2026-12-05"),
		balanceCents,
		daysAway: 2,
		shortfallCents: CUSHION - balanceCents,
		alreadyBelow: false,
		causes: [],
	});

	it("pings a dip nobody was told about", () => {
		expect(lowBalanceAlertDue(dip(40_000), [])).toBe(true);
	});

	it("stays quiet for the same balance, a better one, and one worse by less than $50.00", () => {
		expect(lowBalanceAlertDue(dip(40_000), [40_000])).toBe(false);
		expect(lowBalanceAlertDue(dip(45_000), [40_000])).toBe(false);
		expect(lowBalanceAlertDue(dip(35_001), [40_000])).toBe(false);
	});

	it("pings again for a dip that is $50.00 or more worse than what was pinged", () => {
		expect(lowBalanceAlertDue(dip(35_000), [40_000])).toBe(true);
		expect(lowBalanceAlertDue(dip(-100), [40_000])).toBe(true);
	});

	it("compares with the lowest figure already pinged", () => {
		// Pinged at $400, then at $350: $340 is worse than $400 by $60 but only $10 worse than $350.
		expect(lowBalanceAlertDue(dip(34_000), [40_000, 35_000])).toBe(false);
		expect(lowBalanceAlertDue(dip(30_000), [40_000, 35_000])).toBe(true);
		// Order of the list never matters.
		expect(lowBalanceAlertDue(dip(34_000), [35_000, 40_000])).toBe(false);
	});
});
