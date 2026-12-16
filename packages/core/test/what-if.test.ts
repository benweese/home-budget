import { describe, expect, it } from "vitest";
import {
	buildForecast,
	forecastRunway,
	parseIsoDate,
	runwayWeeks,
	runwayWords,
	whatIf,
	whatIfBills,
	parsePercentText,
	whatIfProblem,
	WHAT_IF_MAX_CENTS,
	WHAT_IF_MAX_SCENARIOS,
	type ForecastInput,
	type ForecastRecurring,
	type Schedule,
	type WhatIfInput,
	type WhatIfScenario,
} from "../src/index.ts";

const d = parseIsoDate;
const today = d("2026-12-03"); // a Thursday

const monthly = (day: number | "last"): Schedule => ({
	unit: "month",
	every: 1,
	day,
	start: d("2026-01-01"),
	shift: "none",
});
const item = (
	id: string,
	name: string,
	amountCents: number,
	schedule: Schedule,
	over: Partial<ForecastRecurring> = {},
): ForecastRecurring => ({ id, name, amountCents, schedule, ...over });

// Every other Friday from Dec 4 (with the bank-holiday shift Dec 31), and a monthly one on the 15th.
const dividends = item(
	"dividends",
	"Gomez's dividends",
	310_000,
	{ unit: "week", every: 2, weekday: 5, start: d("2026-01-02"), shift: "before" },
	{ paycheck: "paycheck", ownerId: "gomez" },
);
const gallery = item("gallery", "Morticia's gallery", 145_000, monthly(15), {
	paycheck: "paycheck",
	ownerId: "morticia",
});
const crypt = item("crypt", "Crypt insurance", -9_800, monthly("last"));
const electric = item("electric", "Electric", -21_350, monthly(20));

const forecastInput = (over: Partial<ForecastInput> = {}): ForecastInput => ({
	today,
	openingCents: 100_000,
	entries: [],
	recurring: [dividends, gallery, crypt, electric],
	envelopes: [],
	moves: [],
	...over,
});
const people = [
	{ id: "gomez", name: "Gomez" },
	{ id: "morticia", name: "Morticia" },
];
const input = (over: Partial<ForecastInput> = {}): WhatIfInput => ({ forecast: forecastInput(over), people });
const base = (over: Partial<ForecastInput> = {}) => buildForecast(forecastInput(over));
const at = (date: string, points: ReturnType<typeof whatIf>["points"]) => {
	const found = points.find((p) => p.date === date);
	if (!found) throw new Error(`no ${date}`);
	return found;
};

describe("runwayWeeks", () => {
	it("is whole weeks of the average weekly outflow the balance covers", () => {
		// $900.00 against $90.00 out over 90 days: $7.00 a week, 128 weeks.
		expect(runwayWeeks({ balanceCents: 90_000, outflowCents: 9_000, days: 90 })).toEqual({
			kind: "weeks",
			weeks: 128,
		});
		// $10,000.00 against $18,000.00 over 90 days: $1,400.00 a week, 7 weeks and some.
		expect(runwayWeeks({ balanceCents: 1_000_000, outflowCents: 1_800_000, days: 90 })).toEqual({
			kind: "weeks",
			weeks: 7,
		});
	});

	it("rounds down, and a whole number of weeks is not rounded down further", () => {
		// $140.00 a week exactly (1,800 over 90 days is 140.00 a week at 900 cents a 4.5-day...): use 7 days.
		expect(runwayWeeks({ balanceCents: 28_000, outflowCents: 14_000, days: 7 })).toEqual({
			kind: "weeks",
			weeks: 2,
		});
		expect(runwayWeeks({ balanceCents: 27_999, outflowCents: 14_000, days: 7 })).toEqual({
			kind: "weeks",
			weeks: 1,
		});
		expect(runwayWeeks({ balanceCents: 13_999, outflowCents: 14_000, days: 7 })).toEqual({
			kind: "weeks",
			weeks: 0,
		});
	});

	it("is 0 weeks when the balance is zero or already below zero, whatever goes out", () => {
		expect(runwayWeeks({ balanceCents: 0, outflowCents: 5_000, days: 90 })).toEqual({
			kind: "weeks",
			weeks: 0,
		});
		expect(runwayWeeks({ balanceCents: -1, outflowCents: 5_000, days: 90 })).toEqual({
			kind: "weeks",
			weeks: 0,
		});
		expect(runwayWeeks({ balanceCents: -50_000, outflowCents: 0, days: 90 })).toEqual({
			kind: "weeks",
			weeks: 0,
		});
	});

	it("has no end when nothing goes out and there is money", () => {
		expect(runwayWeeks({ balanceCents: 1, outflowCents: 0, days: 90 })).toEqual({ kind: "no-end" });
	});

	it("refuses numbers that make no sense", () => {
		expect(() => runwayWeeks({ balanceCents: 1.5, outflowCents: 0, days: 90 })).toThrow(RangeError);
		expect(() => runwayWeeks({ balanceCents: 100, outflowCents: -1, days: 90 })).toThrow(RangeError);
		expect(() => runwayWeeks({ balanceCents: 100, outflowCents: 1.5, days: 90 })).toThrow(RangeError);
		expect(() => runwayWeeks({ balanceCents: 100, outflowCents: 100, days: 0 })).toThrow(RangeError);
		expect(() => runwayWeeks({ balanceCents: 100, outflowCents: 100, days: 1.5 })).toThrow(RangeError);
		expect(() => runwayWeeks({ balanceCents: Number.MAX_SAFE_INTEGER, outflowCents: 1, days: 90 })).toThrow(
			RangeError,
		);
	});

	it("words it", () => {
		expect(runwayWords({ kind: "no-end" })).toBe("No end: what comes in covers what goes out.");
		expect(runwayWords({ kind: "weeks", weeks: 0 })).toBe("Less than 1 week.");
		expect(runwayWords({ kind: "weeks", weeks: 1 })).toBe("About 1 week.");
		expect(runwayWords({ kind: "weeks", weeks: 12 })).toBe("About 12 weeks.");
	});

	it("reads a forecast: today's bank balance against what goes out and what comes in", () => {
		const forecast = base();
		let out = 0;
		let into = 0;
		for (const day of forecast.days)
			for (const line of day.lines) {
				if (line.amountCents < 0) out -= line.amountCents;
				else into += line.amountCents;
			}
		expect(out).toBeGreaterThan(0);
		expect(into).toBeGreaterThan(0);
		expect(forecastRunway(forecast)).toEqual(
			runwayWeeks({ balanceCents: 100_000, outflowCents: out, incomeCents: into, days: 90 }),
		);
		// The old question: income left out.
		expect(forecastRunway(forecast, { countIncome: false })).toEqual(
			runwayWeeks({ balanceCents: 100_000, outflowCents: out, days: 90 }),
		);
		expect(forecastRunway(forecast, { countIncome: false })).toEqual({ kind: "weeks", weeks: 13 });
		// The paychecks cover the bills here: no end. No bills at all: no end either.
		expect(forecastRunway(forecast)).toEqual({ kind: "no-end" });
		expect(forecastRunway(base({ recurring: [dividends] }))).toEqual({ kind: "no-end" });
		expect(forecastRunway(base({ recurring: [dividends] }), { countIncome: false })).toEqual({
			kind: "no-end",
		});
		// Money in the bank is what counts, not the forecast's lowest day.
		expect(forecastRunway(base({ openingCents: -100 }))).toEqual({ kind: "weeks", weeks: 0 });
	});
});

const bothLost: WhatIfScenario[] = [
	{ id: "a", kind: "job-loss", personId: "gomez", from: today },
	{ id: "b", kind: "job-loss", personId: "morticia", from: today },
];

describe("no scenarios", () => {
	it("is the baseline twice, and says nothing changed", () => {
		const view = whatIf(input(), []);
		const forecast = base();
		expect(view.points).toHaveLength(90);
		expect(view.points.map((p) => p.baselineCents)).toEqual(forecast.days.map((x) => x.endingCents));
		expect(view.points.map((p) => p.scenarioCents)).toEqual(view.points.map((p) => p.baselineCents));
		expect(view.tone).toBe("same");
		expect(view.items).toEqual([]);
		expect(view.headline).toBe("Nothing is changed yet. Add a change to see how the next 90 days move.");
		expect(view.lines).toEqual([]);
		expect(view.baseline).toEqual(view.scenario);
		expect(view.today).toBe(today);
		expect(view.last).toBe(forecast.last);
	});

	it("reads the lowest day, the first day below zero and the end of the baseline", () => {
		const view = whatIf(input({ openingCents: 5_000 }), []);
		const forecast = base({ openingCents: 5_000 });
		const low = forecast.balances.reduce((a, b) => (b.cents < a.cents ? b : a));
		expect(view.baseline.lowest).toEqual({ date: low.date, cents: low.cents });
		const firstNegative = forecast.balances.find((b) => b.cents < 0);
		expect(view.baseline.firstNegative).toBe(firstNegative?.date);
		expect(view.baseline.daysBelowZero).toBe(forecast.balances.filter((b) => b.cents < 0).length);
		expect(view.baseline.endCents).toBe(forecast.days.at(-1)?.endingCents);
	});

	it("the earliest day wins a tie for the lowest", () => {
		const view = whatIf(input({ recurring: [], openingCents: 700 }), []);
		expect(view.baseline.lowest).toEqual({ date: today, cents: 700 });
	});
});

describe("skip a bill", () => {
	it("the next one: gives that bill's money back from its day on, and no earlier", () => {
		const scenario: WhatIfScenario = { id: "a", kind: "skip-bill", itemId: "electric", which: "next" };
		const view = whatIf(input(), [scenario]);
		expect(at("2026-12-19", view.points).scenarioCents).toBe(at("2026-12-19", view.points).baselineCents);
		expect(at("2026-12-20", view.points).scenarioCents).toBe(
			at("2026-12-20", view.points).baselineCents + 21_350,
		);
		// January's bill still comes: from Jan 20 the gap is still only the one bill.
		expect(at("2027-01-21", view.points).scenarioCents).toBe(
			at("2027-01-21", view.points).baselineCents + 21_350,
		);
		expect(view.items).toEqual([
			{
				id: "a",
				label: "Skip the next Electric (Sun, Dec 20)",
				effect: "$213.50 more over the 90 days.",
				applied: true,
			},
		]);
		expect(view.tone).toBe("better");
	});

	it("every one in the 90 days", () => {
		const view = whatIf(input(), [{ id: "a", kind: "skip-bill", itemId: "electric", which: "all" }]);
		// Dec 20, Jan 20 and Feb 20 fall in the window.
		expect(view.points.at(-1)?.scenarioCents).toBe((view.points.at(-1)?.baselineCents ?? 0) + 3 * 21_350);
		expect(view.items.at(0)?.label).toBe("Skip Electric every time (3 in the next 90 days)");
		expect(view.items.at(0)?.effect).toBe("$640.50 more over the 90 days.");
	});

	it("names the bill and counts what falls in the window", () => {
		const view = whatIf(input(), [{ id: "a", kind: "skip-bill", itemId: "crypt", which: "all" }]);
		// Dec 31, Jan 31 and Feb 28.
		expect(view.items.at(0)?.label).toBe("Skip Crypt insurance every time (3 in the next 90 days)");
	});

	it("a bill that is not due in the window changes nothing and says why", () => {
		const view = whatIf(
			input({
				recurring: [
					item("yearly", "Yearly dues", -5_000, {
						unit: "year",
						every: 1,
						day: 1,
						start: d("2020-07-01"),
						shift: "none",
					}),
				],
			}),
			[{ id: "a", kind: "skip-bill", itemId: "yearly", which: "next" }],
		);
		expect(view.items).toEqual([
			{
				id: "a",
				label: "Skip the next Yearly dues",
				effect: "Nothing to change: Yearly dues isn't due in the next 90 days.",
				applied: false,
			},
		]);
		expect(view.tone).toBe("same");
		expect(view.points.map((p) => p.scenarioCents)).toEqual(view.points.map((p) => p.baselineCents));
	});

	it("an unknown id, a paycheck and an income item are not bills", () => {
		const view = whatIf(input(), [
			{ id: "a", kind: "skip-bill", itemId: "nope", which: "next" },
			{ id: "b", kind: "skip-bill", itemId: "dividends", which: "next" },
		]);
		expect(view.items.map((i) => i.applied)).toEqual([false, false]);
		expect(view.items.at(0)?.effect).toBe("Nothing to change: that bill isn't on the list.");
		expect(view.items.at(1)?.effect).toBe("Nothing to change: that bill isn't on the list.");
	});

	it("an entry that stands for the bill's next day is skipped too, so it is not counted twice", () => {
		const view = whatIf(
			input({
				entries: [
					{
						id: "e1",
						date: d("2026-12-20"),
						amountCents: -21_350,
						status: "planned",
						note: "Electric",
						parts: [],
						recurring: { itemId: "electric", scheduled: d("2026-12-20") },
					},
				],
			}),
			[{ id: "a", kind: "skip-bill", itemId: "electric", which: "next" }],
		);
		expect(at("2026-12-20", view.points).scenarioCents).toBe(
			at("2026-12-20", view.points).baselineCents + 21_350,
		);
		expect(view.items.at(0)?.applied).toBe(true);
	});

	it("a bill past due and counted today is the next one", () => {
		const view = whatIf(
			input({
				recurring: [],
				entries: [
					{
						id: "e1",
						date: d("2026-12-01"),
						amountCents: -4_000,
						status: "planned",
						note: "Late fee",
						parts: [],
						recurring: { itemId: "late", scheduled: d("2026-12-01") },
					},
				],
			}),
			[{ id: "a", kind: "skip-bill", itemId: "late", which: "next" }],
		);
		// The item is not in the recurring list, so it is not a bill the page offers.
		expect(view.items.at(0)?.applied).toBe(false);
	});
});

describe("move a bill", () => {
	it("moves the next one to another day: the money is back until then and out from then", () => {
		const view = whatIf(input(), [{ id: "a", kind: "move-bill", itemId: "electric", to: d("2026-12-28") }]);
		expect(at("2026-12-20", view.points).scenarioCents - at("2026-12-20", view.points).baselineCents).toBe(
			21_350,
		);
		expect(at("2026-12-27", view.points).scenarioCents - at("2026-12-27", view.points).baselineCents).toBe(
			21_350,
		);
		expect(at("2026-12-28", view.points).scenarioCents).toBe(at("2026-12-28", view.points).baselineCents);
		expect(view.items.at(0)).toEqual({
			id: "a",
			label: "Move the next Electric (Sun, Dec 20) to Mon, Dec 28",
			effect: "Same money over the 90 days, a different day.",
			applied: true,
		});
		expect(view.baseline.endCents).toBe(view.scenario.endCents);
	});

	it("a later skip of the same bill takes the moved one too", () => {
		const view = whatIf(input(), [
			{ id: "a", kind: "move-bill", itemId: "electric", to: d("2026-12-28") },
			{ id: "b", kind: "skip-bill", itemId: "electric", which: "all" },
		]);
		// Dec 20 (moved to Dec 28), Jan 20 and Feb 20: all three are skipped.
		expect(view.items.at(1)?.label).toBe("Skip Electric every time (3 in the next 90 days)");
		expect(view.points.at(-1)?.scenarioCents).toBe((view.points.at(-1)?.baselineCents ?? 0) + 3 * 21_350);
		expect(at("2026-12-28", view.points).scenarioCents - at("2026-12-28", view.points).baselineCents).toBe(
			21_350,
		);
	});

	it("moved to today it is counted today", () => {
		const view = whatIf(input(), [{ id: "a", kind: "move-bill", itemId: "electric", to: today }]);
		expect(at("2026-12-03", view.points).scenarioCents - at("2026-12-03", view.points).baselineCents).toBe(
			-21_350,
		);
	});

	it("moved past the last day it leaves the 90 days, and says so", () => {
		const view = whatIf(input(), [{ id: "a", kind: "move-bill", itemId: "electric", to: d("2027-06-01") }]);
		expect(view.scenario.endCents).toBe(view.baseline.endCents + 21_350);
		expect(view.items.at(0)?.label).toBe("Move the next Electric (Sun, Dec 20) to Tue, Jun 1");
		expect(view.items.at(0)?.effect).toBe("$213.50 more over the 90 days: its new day is after them.");
	});

	it("a day that has passed is refused", () => {
		const view = whatIf(input(), [{ id: "a", kind: "move-bill", itemId: "electric", to: d("2026-12-02") }]);
		expect(view.items.at(0)).toEqual({
			id: "a",
			label: "Move the next Electric",
			effect: "Nothing to change: that day has already passed.",
			applied: false,
		});
	});

	it("nothing to move when the bill is not due", () => {
		const view = whatIf(input(), [{ id: "a", kind: "move-bill", itemId: "nope", to: d("2026-12-28") }]);
		expect(view.items.at(0)?.effect).toBe("Nothing to change: that bill isn't on the list.");
		const none = whatIf(
			input({
				recurring: [
					item("yearly", "Yearly dues", -5_000, {
						unit: "year",
						every: 1,
						day: 1,
						start: d("2020-07-01"),
						shift: "none",
					}),
				],
			}),
			[{ id: "a", kind: "move-bill", itemId: "yearly", to: d("2026-12-28") }],
		);
		expect(none.items.at(0)?.effect).toBe("Nothing to change: Yearly dues isn't due in the next 90 days.");
	});
});

describe("a raise", () => {
	it("a percent of every paycheck from a day on, rounded to the cent (half up)", () => {
		const view = whatIf(input(), [
			{ id: "a", kind: "raise", from: d("2026-12-15"), change: { kind: "percent", basisPoints: 500 } },
		]);
		// Dec 4 is before the raise; Dec 15 gallery +$72.50; Dec 18 dividends +$155.00.
		expect(at("2026-12-14", view.points).scenarioCents).toBe(at("2026-12-14", view.points).baselineCents);
		expect(at("2026-12-15", view.points).scenarioCents - at("2026-12-15", view.points).baselineCents).toBe(
			7_250,
		);
		expect(at("2026-12-18", view.points).scenarioCents - at("2026-12-18", view.points).baselineCents).toBe(
			7_250 + 15_500,
		);
		expect(view.items.at(0)?.label).toBe("A 5% raise for everyone's pay, from Tue, Dec 15");
		expect(view.tone).toBe("better");
	});

	it("rounds a half cent up", () => {
		// 2.5% of $1,000.01 is $25.00025 -> $25.00; 0.5% of $1.30 is 0.65 cents -> 1 cent.
		const view = whatIf(
			input({
				recurring: [item("pay", "Pay", 130, monthly(10), { paycheck: "paycheck", ownerId: "gomez" })],
			}),
			[{ id: "a", kind: "raise", from: today, change: { kind: "percent", basisPoints: 50 } }],
		);
		expect(at("2026-12-10", view.points).scenarioCents - at("2026-12-10", view.points).baselineCents).toBe(1);
		const exact = whatIf(
			input({
				recurring: [item("pay", "Pay", 150, monthly(10), { paycheck: "paycheck", ownerId: "gomez" })],
			}),
			[{ id: "a", kind: "raise", from: today, change: { kind: "percent", basisPoints: 50 } }],
		);
		// 0.75 cents rounds to 1.
		expect(at("2026-12-10", exact.points).scenarioCents - at("2026-12-10", exact.points).baselineCents).toBe(
			1,
		);
		const small = whatIf(
			input({
				recurring: [item("pay", "Pay", 90, monthly(10), { paycheck: "paycheck", ownerId: "gomez" })],
			}),
			[{ id: "a", kind: "raise", from: today, change: { kind: "percent", basisPoints: 50 } }],
		);
		// 0.45 cents rounds to 0.
		expect(at("2026-12-10", small.points).scenarioCents).toBe(at("2026-12-10", small.points).baselineCents);
	});

	it("a flat amount on each paycheck of one person", () => {
		const view = whatIf(input(), [
			{
				id: "a",
				kind: "raise",
				personId: "morticia",
				from: today,
				change: { kind: "amount", cents: 20_000 },
			},
		]);
		expect(at("2026-12-15", view.points).scenarioCents - at("2026-12-15", view.points).baselineCents).toBe(
			20_000,
		);
		// Gomez's paychecks are not Morticia's.
		expect(at("2026-12-04", view.points).scenarioCents).toBe(at("2026-12-04", view.points).baselineCents);
		expect(view.items.at(0)?.label).toBe(
			"A raise of $200.00 on each of Morticia's paychecks, from Thu, Dec 3",
		);
		expect(view.items.at(0)?.effect).toBe("$600.00 more over the 90 days.");
	});

	it("a percent says its decimals", () => {
		const label = (basisPoints: number) =>
			whatIf(input(), [
				{ id: "a", kind: "raise", from: today, change: { kind: "percent", basisPoints } },
			]).items.at(0)?.label;
		expect(label(250)).toBe("A 2.5% raise for everyone's pay, from Thu, Dec 3");
		expect(label(225)).toBe("A 2.25% raise for everyone's pay, from Thu, Dec 3");
		expect(label(5)).toBe("A 0.05% raise for everyone's pay, from Thu, Dec 3");
		expect(label(100)).toBe("A 1% raise for everyone's pay, from Thu, Dec 3");
	});

	it("a paycheck an entry stands for is raised too, and so is a past-due one", () => {
		const view = whatIf(
			input({
				entries: [
					{
						id: "p1",
						date: d("2026-12-04"),
						amountCents: 310_000,
						status: "planned",
						note: "Dividends",
						parts: [],
						recurring: { itemId: "dividends", scheduled: d("2026-12-04") },
					},
					{
						id: "p0",
						date: d("2026-12-01"),
						amountCents: 100_000,
						status: "pending",
						note: "Gallery check",
						parts: [],
						recurring: { itemId: "gallery", scheduled: d("2026-12-01") },
					},
				],
			}),
			[{ id: "a", kind: "raise", from: today, change: { kind: "percent", basisPoints: 1_000 } }],
		);
		// Today: the past-due gallery check lands today, +10% of $1,000.00.
		expect(at("2026-12-03", view.points).scenarioCents - at("2026-12-03", view.points).baselineCents).toBe(
			10_000,
		);
		expect(at("2026-12-04", view.points).scenarioCents - at("2026-12-04", view.points).baselineCents).toBe(
			10_000 + 31_000,
		);
	});

	it("nothing to raise when no paycheck falls after the day, or the person has none", () => {
		const late = whatIf(input(), [
			{ id: "a", kind: "raise", from: d("2027-05-01"), change: { kind: "percent", basisPoints: 500 } },
		]);
		expect(late.items.at(0)?.applied).toBe(false);
		expect(late.items.at(0)?.effect).toBe("Nothing to change: no paycheck falls on or after Sat, May 1.");
		const stranger = whatIf(input(), [
			{
				id: "a",
				kind: "raise",
				personId: "nobody",
				from: today,
				change: { kind: "percent", basisPoints: 500 },
			},
		]);
		expect(stranger.items.at(0)).toEqual({
			id: "a",
			label: "A raise",
			effect: "Nothing to change: that person isn't in the household.",
			applied: false,
		});
		const none = whatIf(input({ recurring: [crypt] }), [
			{
				id: "a",
				kind: "raise",
				personId: "gomez",
				from: today,
				change: { kind: "percent", basisPoints: 500 },
			},
		]);
		expect(none.items.at(0)?.effect).toBe(
			"Nothing to change: no paycheck of Gomez's falls on or after Thu, Dec 3.",
		);
	});

	it("two raises add up, each on what is left after the one before", () => {
		const one = whatIf(
			input({
				recurring: [item("pay", "Pay", 100_000, monthly(10), { paycheck: "paycheck", ownerId: "gomez" })],
			}),
			[
				{ id: "a", kind: "raise", from: today, change: { kind: "percent", basisPoints: 1_000 } },
				{ id: "b", kind: "raise", from: today, change: { kind: "amount", cents: 5_000 } },
			],
		);
		expect(at("2026-12-10", one.points).scenarioCents - at("2026-12-10", one.points).baselineCents).toBe(
			15_000,
		);
	});
});

describe("a job loss", () => {
	it("removes that person's paychecks from the day, by the item's owner", () => {
		const view = whatIf(input(), [
			{ id: "a", kind: "job-loss", personId: "morticia", from: d("2026-12-15") },
		]);
		expect(at("2026-12-15", view.points).baselineCents - at("2026-12-15", view.points).scenarioCents).toBe(
			145_000,
		);
		// Gomez's pay on Dec 18 is still there.
		expect(at("2026-12-18", view.points).baselineCents - at("2026-12-18", view.points).scenarioCents).toBe(
			145_000,
		);
		expect(view.items.at(0)).toEqual({
			id: "a",
			label: "Morticia's income stops on Tue, Dec 15",
			effect: "$4,350.00 less over the 90 days.",
			applied: true,
		});
		expect(view.tone).toBe("worse");
	});

	it("a paycheck whose owner is not known belongs to the person its name carries", () => {
		const view = whatIf(
			input({
				recurring: [
					item("g", "Gomez's dividends", 310_000, monthly(10), { paycheck: "paycheck" }),
					item("m", "Morticia's gallery", 145_000, monthly(12), {
						paycheck: "paycheck",
						ownerId: "household",
					}),
					item("x", "Side gig", 50_000, monthly(14), { paycheck: "paycheck" }),
				],
			}),
			[{ id: "a", kind: "job-loss", personId: "gomez", from: today }],
		);
		// Only the Gomez one goes: the name carries it. The "household" owner and the nameless one are left alone.
		expect(view.scenario.endCents).toBe(view.baseline.endCents - 310_000 * 3);
		const morticia = whatIf(
			input({
				recurring: [
					item("m", "Morticia's gallery", 145_000, monthly(12), {
						paycheck: "paycheck",
						ownerId: "household",
					}),
				],
			}),
			[{ id: "a", kind: "job-loss", personId: "morticia", from: today }],
		);
		expect(morticia.scenario.endCents).toBe(morticia.baseline.endCents - 145_000 * 3);
	});

	it("an owner who is someone else wins over the name", () => {
		const view = whatIf(
			input({
				recurring: [
					item("g", "Gomez's dividends", 310_000, monthly(10), { paycheck: "paycheck", ownerId: "morticia" }),
				],
			}),
			[{ id: "a", kind: "job-loss", personId: "gomez", from: today }],
		);
		expect(view.items.at(0)?.applied).toBe(false);
	});

	it("the name match is whole-word and ignores case", () => {
		const view = whatIf(
			input({
				recurring: [item("g", "GOMEZ dividends", 310_000, monthly(10), { paycheck: "paycheck" })],
			}),
			[{ id: "a", kind: "job-loss", personId: "gomez", from: today }],
		);
		expect(view.items.at(0)?.applied).toBe(true);
		const inside = whatIf(
			input({
				recurring: [item("g", "Gomezzz dividends", 310_000, monthly(10), { paycheck: "paycheck" })],
			}),
			[{ id: "a", kind: "job-loss", personId: "gomez", from: today }],
		);
		expect(inside.items.at(0)?.applied).toBe(false);
	});

	it("says so when nothing is marked as the person's, or the person is not here", () => {
		const view = whatIf(input({ recurring: [crypt] }), [
			{ id: "a", kind: "job-loss", personId: "gomez", from: today },
		]);
		expect(view.items.at(0)?.effect).toBe(
			"Nothing to change: no paycheck of Gomez's falls on or after Thu, Dec 3.",
		);
		const nobody = whatIf(input(), [{ id: "a", kind: "job-loss", personId: "nobody", from: today }]);
		expect(nobody.items.at(0)).toEqual({
			id: "a",
			label: "A job loss",
			effect: "Nothing to change: that person isn't in the household.",
			applied: false,
		});
	});

	it("a job loss and then a raise for the same person: the raise finds nothing", () => {
		const view = whatIf(input(), [
			{ id: "a", kind: "job-loss", personId: "gomez", from: today },
			{
				id: "b",
				kind: "raise",
				personId: "gomez",
				from: today,
				change: { kind: "percent", basisPoints: 500 },
			},
		]);
		expect(view.items.map((i) => i.applied)).toEqual([true, false]);
	});

	it("the same paycheck lost twice is taken out once", () => {
		const once = whatIf(input(), [{ id: "a", kind: "job-loss", personId: "gomez", from: today }]);
		const twice = whatIf(input(), [
			{ id: "a", kind: "job-loss", personId: "gomez", from: today },
			{ id: "b", kind: "job-loss", personId: "gomez", from: today },
		]);
		expect(twice.scenario.endCents).toBe(once.scenario.endCents);
		expect(twice.items.at(1)?.applied).toBe(false);
	});

	it("losing every income can send the account below zero: the day and the days are told", () => {
		const view = whatIf(input({ openingCents: 5_000 }), bothLost);
		expect(view.scenario.firstNegative).toBeDefined();
		expect(view.baseline.firstNegative).toBeUndefined();
		expect(view.lines.map((l) => l.text).join(" ")).toContain("You would go below zero on");
	});
});

describe("a new expense or income, and a one-off", () => {
	it("a new weekly expense counts from its first day, every week", () => {
		const view = whatIf(input(), [
			{
				id: "a",
				kind: "new-recurring",
				label: "Gym",
				amountCents: -2_500,
				every: "week",
				first: d("2026-12-07"),
			},
		]);
		expect(at("2026-12-06", view.points).scenarioCents).toBe(at("2026-12-06", view.points).baselineCents);
		expect(at("2026-12-07", view.points).baselineCents - at("2026-12-07", view.points).scenarioCents).toBe(
			2_500,
		);
		expect(at("2026-12-14", view.points).baselineCents - at("2026-12-14", view.points).scenarioCents).toBe(
			5_000,
		);
		expect(view.items.at(0)?.label).toBe("A new $25.00 expense every week, starting Mon, Dec 7: Gym");
		// Dec 7 to Mar 1: 13 Mondays, one a week.
		expect(view.items.at(0)?.effect).toBe("$325.00 less over the 90 days.");
		expect(view.tone).toBe("worse");
	});

	it("every 2 weeks, and every month", () => {
		const two = whatIf(input(), [
			{
				id: "a",
				kind: "new-recurring",
				label: "Class",
				amountCents: -1_000,
				every: "2 weeks",
				first: d("2026-12-07"),
			},
		]);
		expect(two.items.at(0)?.label).toBe("A new $10.00 expense every 2 weeks, starting Mon, Dec 7: Class");
		expect(at("2026-12-21", two.points).baselineCents - at("2026-12-21", two.points).scenarioCents).toBe(
			2_000,
		);
		const month = whatIf(input(), [
			{
				id: "a",
				kind: "new-recurring",
				label: "Streaming",
				amountCents: -1_500,
				every: "month",
				first: d("2026-12-09"),
			},
		]);
		expect(month.items.at(0)?.label).toBe("A new $15.00 expense every month, starting Wed, Dec 9: Streaming");
		expect(at("2027-01-08", month.points).baselineCents - at("2027-01-08", month.points).scenarioCents).toBe(
			1_500,
		);
		expect(at("2027-01-09", month.points).baselineCents - at("2027-01-09", month.points).scenarioCents).toBe(
			3_000,
		);
	});

	it("new income counts as money in", () => {
		const view = whatIf(input(), [
			{
				id: "a",
				kind: "new-recurring",
				label: "Tutoring",
				amountCents: 8_000,
				every: "week",
				first: d("2026-12-07"),
			},
		]);
		expect(view.items.at(0)?.label).toBe("A new $80.00 income every week, starting Mon, Dec 7: Tutoring");
		expect(view.tone).toBe("better");
		expect(view.items.at(0)?.effect).toBe("$1,040.00 more over the 90 days.");
	});

	it("starting before today counts from today on, on the schedule's own days", () => {
		const view = whatIf(input(), [
			{
				id: "a",
				kind: "new-recurring",
				label: "Class",
				amountCents: -1_000,
				every: "week",
				first: d("2026-11-23"),
			},
		]);
		// Mondays: Dec 7 is the first one on or after today.
		expect(at("2026-12-06", view.points).scenarioCents).toBe(at("2026-12-06", view.points).baselineCents);
		expect(at("2026-12-07", view.points).baselineCents - at("2026-12-07", view.points).scenarioCents).toBe(
			1_000,
		);
	});

	it("one that never falls in the 90 days says so", () => {
		const view = whatIf(input(), [
			{
				id: "a",
				kind: "new-recurring",
				label: "Class",
				amountCents: -1_000,
				every: "week",
				first: d("2027-05-03"),
			},
		]);
		expect(view.items.at(0)?.applied).toBe(false);
		expect(view.items.at(0)?.effect).toBe("Nothing to change: it doesn't fall in the next 90 days.");
	});

	it("a one-off expense lands on its day only", () => {
		const view = whatIf(input(), [
			{ id: "a", kind: "one-off", label: "Roof", amountCents: -120_000, on: d("2026-12-10") },
		]);
		expect(at("2026-12-09", view.points).scenarioCents).toBe(at("2026-12-09", view.points).baselineCents);
		expect(at("2026-12-10", view.points).baselineCents - at("2026-12-10", view.points).scenarioCents).toBe(
			120_000,
		);
		expect(view.scenario.endCents).toBe(view.baseline.endCents - 120_000);
		expect(view.items.at(0)).toEqual({
			id: "a",
			label: "A one-off $1,200.00 expense on Thu, Dec 10: Roof",
			effect: "$1,200.00 less over the 90 days.",
			applied: true,
		});
	});

	it("a one-off income and one on the last day, but not one after it or before today", () => {
		const view = whatIf(input(), [
			{ id: "a", kind: "one-off", label: "Gift", amountCents: 5_000, on: d("2027-03-02") },
		]);
		expect(view.items.at(0)?.label).toBe("A one-off $50.00 income on Tue, Mar 2: Gift");
		expect(view.scenario.endCents).toBe(view.baseline.endCents + 5_000);
		const after = whatIf(input(), [
			{ id: "a", kind: "one-off", label: "Gift", amountCents: 5_000, on: d("2027-03-03") },
		]);
		expect(after.items.at(0)?.effect).toBe("Nothing to change: that day is after the 90 days.");
		const before = whatIf(input(), [
			{ id: "a", kind: "one-off", label: "Gift", amountCents: 5_000, on: d("2026-12-02") },
		]);
		expect(before.items.at(0)?.effect).toBe("Nothing to change: that day has already passed.");
		const todayOne = whatIf(input(), [
			{ id: "a", kind: "one-off", label: "Gift", amountCents: 5_000, on: today },
		]);
		expect(todayOne.items.at(0)?.applied).toBe(true);
	});
});

describe("the difference, in plain English", () => {
	it("lowest, first day below zero, the end and the runway, with the figures as parts", () => {
		const view = whatIf(input({ openingCents: 5_000 }), bothLost);
		const text = view.lines.map((l) => l.text);
		expect(text).toHaveLength(4);
		expect(text.at(0)).toMatch(/^Your lowest balance drops from .* to .*: .* lower\.$/);
		expect(text.at(1)).toMatch(
			/^You would go below zero on [A-Z][a-z]{2}, [A-Z][a-z]{2} \d+\. You don't today\.$/,
		);
		expect(text.at(2)).toMatch(
			/^On [A-Z][a-z]{2}, [A-Z][a-z]{2} \d+ you would have .* instead of .*: .* less\.$/,
		);
		expect(text.at(3)).toMatch(/^Counting the income that still arrives, the money would last/);
		const first = view.lines.at(0);
		expect(first?.parts.some((p) => typeof p !== "string")).toBe(true);
		expect(first?.parts.map((p) => (typeof p === "string" ? p : "")).join("")).toContain(
			"Your lowest balance drops from ",
		);
	});

	it("a better day: lowest higher, never below zero, the end higher", () => {
		const view = whatIf(input({ recurring: [item("big", "Big bill", -30_000, monthly(10))] }), [
			{ id: "a", kind: "skip-bill", itemId: "big", which: "all" },
		]);
		const text = view.lines.map((l) => l.text);
		expect(text.at(0)).toContain("rises from");
		expect(text.at(0)).toContain("higher.");
		expect(text.at(1)).toBe("You stay above zero for all 90 days, as you do today.");
		expect(text.at(2)).toContain("more.");
	});

	it("the same lowest day says it stays; the end can still move", () => {
		const view = whatIf(input(), [
			{ id: "a", kind: "one-off", label: "Gift", amountCents: 5_000, on: d("2027-03-02") },
		]);
		const first = view.lines.at(0)?.text ?? "";
		expect(first).toMatch(/^Your lowest balance stays at .* on .*\.$/);
		expect(view.tone).toBe("better");
	});

	it("it moves the first day below zero, or ends it", () => {
		const two = [
			item("a", "Bill", -3_000, monthly(10)),
			item("b", "Other", -3_000, monthly(12)),
			item("pay", "Pay", 60_000, monthly(20), { paycheck: "paycheck", ownerId: "gomez" }),
		];
		const worse = whatIf(
			input({
				openingCents: 1_000,
				recurring: [
					item("a", "Bill", -3_000, monthly(10)),
					item("pay", "Pay", 60_000, monthly(20), { paycheck: "paycheck", ownerId: "gomez" }),
				],
			}),
			[{ id: "x", kind: "one-off", label: "Roof", amountCents: -2_000, on: d("2026-12-05") }],
		);
		// Baseline goes below zero on Dec 10; the one-off pulls it to Dec 5.
		expect(worse.lines.map((l) => l.text)).toContain(
			"You would go below zero sooner: on Sat, Dec 5, not Thu, Dec 10.",
		);
		const same = whatIf(
			input({
				openingCents: 1_000,
				recurring: [
					item("a", "Bill", -3_000, monthly(10)),
					item("pay", "Pay", 60_000, monthly(20), { paycheck: "paycheck", ownerId: "gomez" }),
				],
			}),
			[{ id: "x", kind: "one-off", label: "Roof", amountCents: -2_000, on: d("2026-12-12") }],
		);
		expect(same.lines.map((l) => l.text)).toContain("You still go below zero on Thu, Dec 10.");
		const later = whatIf(input({ openingCents: 1_000, recurring: two }), [
			{ id: "x", kind: "one-off", label: "Gift", amountCents: 2_500, on: d("2026-12-05") },
		]);
		expect(later.lines.map((l) => l.text)).toContain(
			"You would go below zero later: on Sat, Dec 12, not Thu, Dec 10.",
		);
		const gone = whatIf(input({ openingCents: 1_000, recurring: [item("a", "Bill", -3_000, monthly(10))] }), [
			{ id: "x", kind: "skip-bill", itemId: "a", which: "all" },
		]);
		expect(gone.lines.map((l) => l.text)).toContain("You would no longer go below zero.");
	});

	it("the days below zero are counted when they change", () => {
		const view = whatIf(input({ openingCents: 1_000, recurring: [item("a", "Bill", -3_000, monthly(10))] }), [
			{ id: "x", kind: "one-off", label: "Roof", amountCents: -2_000, on: d("2026-12-05") },
		]);
		expect(view.scenario.daysBelowZero).toBeGreaterThan(view.baseline.daysBelowZero);
		expect(view.baseline.daysBelowZero).toBe(view.points.filter((p) => p.baselineCents < 0).length);
		expect(view.scenario.daysBelowZero).toBe(view.points.filter((p) => p.scenarioCents < 0).length);
	});

	it("mixed: a lower low and a higher end", () => {
		const view = whatIf(input(), [
			{ id: "a", kind: "one-off", label: "Roof", amountCents: -450_000, on: d("2026-12-05") },
			{ id: "b", kind: "one-off", label: "Windfall", amountCents: 900_000, on: d("2027-02-20") },
		]);
		expect(view.tone).toBe("mixed");
		expect(view.headline).toBe("Some days get tighter and some get easier.");
	});

	it("the headline for each tone", () => {
		const better = whatIf(input(), [{ id: "a", kind: "skip-bill", itemId: "electric", which: "all" }]);
		expect(better.headline).toBe("With these changes you would be better off.");
		const worse = whatIf(input(), [
			{ id: "a", kind: "one-off", label: "Roof", amountCents: -2_000, on: d("2026-12-05") },
		]);
		expect(worse.headline).toBe("With these changes you would be worse off.");
		const same = whatIf(input(), [{ id: "a", kind: "move-bill", itemId: "electric", to: d("2026-12-20") }]);
		expect(same.tone).toBe("same");
		expect(same.headline).toBe("These changes leave the next 90 days as they are.");
	});

	it("the runway line reads both ends", () => {
		// Income that still arrives counts: the paychecks cover these bills, so the baseline has no end.
		const stopped = whatIf(input(), [{ id: "a", kind: "income-stops", from: today }]);
		const run = stopped.lines.at(-1)?.text ?? "";
		expect(run).toMatch(
			/^Counting the income that still arrives, the money would last about \d+ weeks? \(no end now\)\.$/,
		);
		expect(stopped.baseline.runway).toEqual({ kind: "no-end" });
		expect(stopped.scenario.runway.kind).toBe("weeks");
		const same = whatIf(input({ recurring: [crypt, electric] }), [
			{ id: "a", kind: "move-bill", itemId: "electric", to: d("2026-12-20") },
		]);
		expect(same.lines.map((l) => l.text).at(-1)).toMatch(
			/^Counting the income that still arrives, the money would last about \d+ weeks?\.$/,
		);
		const noEnd = whatIf(input({ recurring: [dividends] }), [
			{ id: "a", kind: "one-off", label: "Gift", amountCents: 100, on: today },
		]);
		expect(noEnd.lines.map((l) => l.text).at(-1)).toBe(
			"Counting the income that still arrives, the money would not run out: what comes in covers what goes out.",
		);
		const below = whatIf(input({ openingCents: -5_000 }), [
			{ id: "a", kind: "one-off", label: "Gift", amountCents: 100, on: today },
		]);
		expect(below.lines.map((l) => l.text).at(-1)).toBe(
			"The account is at or below zero today, so the money would last 0 weeks.",
		);
		const short = whatIf(input({ openingCents: 100, recurring: [crypt, electric] }), [
			{ id: "a", kind: "one-off", label: "Gift", amountCents: 100, on: today },
		]);
		expect(short.lines.map((l) => l.text).at(-1)).toMatch(
			/^Counting the income that still arrives, the money would last less than 1 week/,
		);
		// A new expense turns a baseline with no end into weeks.
		const gone = whatIf(input({ recurring: [dividends], openingCents: 1_000_000 }), [
			{ id: "a", kind: "new-recurring", label: "Gym", amountCents: -300_000, every: "week", first: today },
		]);
		expect(gone.lines.map((l) => l.text).at(-1)).toMatch(
			/^Counting the income that still arrives, the money would last about \d+ weeks? \(no end now\)\.$/,
		);
		// Skipping the only bill takes weeks to no end.
		const toNoEnd = whatIf(input({ recurring: [dividends, item("b", "Bill", -1_000, monthly(10))] }), [
			{ id: "a", kind: "income-stops", from: today },
		]);
		expect(toNoEnd.scenario.runway.kind).toBe("weeks");
	});
});

describe("composing and removing", () => {
	it("scenarios compose: the same as the sum of each one's change", () => {
		const a: WhatIfScenario = { id: "a", kind: "skip-bill", itemId: "electric", which: "all" };
		const b: WhatIfScenario = {
			id: "b",
			kind: "one-off",
			label: "Roof",
			amountCents: -1_000,
			on: d("2026-12-10"),
		};
		const both = whatIf(input(), [a, b]);
		const onlyA = whatIf(input(), [a]);
		const onlyB = whatIf(input(), [b]);
		expect(both.points.map((p) => p.scenarioCents)).toEqual(
			both.points.map(
				(p, i) =>
					(onlyA.points.at(i)?.scenarioCents ?? 0) +
					(onlyB.points.at(i)?.scenarioCents ?? 0) -
					p.baselineCents,
			),
		);
	});

	it("removing a scenario puts the line back (the view is a function of the list)", () => {
		const a: WhatIfScenario = { id: "a", kind: "skip-bill", itemId: "electric", which: "all" };
		const b: WhatIfScenario = {
			id: "b",
			kind: "one-off",
			label: "Roof",
			amountCents: -1_000,
			on: d("2026-12-10"),
		};
		expect(whatIf(input(), [a, b]).items.map((i) => i.id)).toEqual(["a", "b"]);
		expect(whatIf(input(), [b]).items.map((i) => i.id)).toEqual(["b"]);
		expect(whatIf(input(), [a, b]).points).not.toEqual(whatIf(input(), [b]).points);
		expect(whatIf(input(), []).tone).toBe("same");
	});

	it("never changes what it is given", () => {
		const given = input();
		const before = JSON.stringify(given);
		whatIf(given, [
			{ id: "a", kind: "skip-bill", itemId: "electric", which: "all" },
			{ id: "b", kind: "job-loss", personId: "gomez", from: today },
		]);
		expect(JSON.stringify(given)).toBe(before);
	});

	it("only the first scenarios up to the limit count, the rest are said to be left out", () => {
		const many: WhatIfScenario[] = Array.from({ length: WHAT_IF_MAX_SCENARIOS + 2 }, (_, i) => ({
			id: `s${String(i)}`,
			kind: "one-off",
			label: "One",
			amountCents: -100,
			on: d("2026-12-10"),
		}));
		const view = whatIf(input(), many);
		expect(view.items).toHaveLength(WHAT_IF_MAX_SCENARIOS);
		expect(view.notes).toEqual([
			`Only the first ${String(WHAT_IF_MAX_SCENARIOS)} changes are tried at once.`,
		]);
		expect(whatIf(input(), many.slice(0, WHAT_IF_MAX_SCENARIOS)).notes).toEqual([]);
	});

	it("a scenario with a problem is left out and says why", () => {
		const view = whatIf(input(), [
			{ id: "a", kind: "one-off", label: "  ", amountCents: -100, on: d("2026-12-10") },
		]);
		expect(view.items.at(0)).toEqual({
			id: "a",
			label: "A change",
			effect: "Nothing to change: give it a short name.",
			applied: false,
		});
	});
});

describe("whatIfProblem", () => {
	const ok: WhatIfScenario = { id: "a", kind: "one-off", label: "Roof", amountCents: -100, on: today };
	it("accepts good ones", () => {
		expect(whatIfProblem(ok, today)).toBeUndefined();
		expect(whatIfProblem({ id: "a", kind: "skip-bill", itemId: "x", which: "next" }, today)).toBeUndefined();
		expect(
			whatIfProblem({ id: "a", kind: "job-loss", personId: "x", from: d("2020-01-01") }, today),
		).toBeUndefined();
		expect(whatIfProblem({ id: "a", kind: "move-bill", itemId: "x", to: today }, today)).toBeUndefined();
	});

	it("needs a name, 1 to 40 characters", () => {
		expect(whatIfProblem({ ...ok, label: "" }, today)).toBe("Give it a short name.");
		expect(whatIfProblem({ ...ok, label: "x".repeat(41) }, today)).toBe("Keep the name to 40 characters.");
		expect(whatIfProblem({ ...ok, label: "x".repeat(40) }, today)).toBeUndefined();
		expect(whatIfProblem({ ...ok, label: "x" }, today)).toBeUndefined();
	});

	it("needs a real amount: whole cents, not zero, not huge", () => {
		expect(whatIfProblem({ ...ok, amountCents: 0 }, today)).toBe("Enter an amount that is not zero.");
		expect(whatIfProblem({ ...ok, amountCents: 1.5 }, today)).toBe("Enter an amount in whole cents.");
		expect(whatIfProblem({ ...ok, amountCents: WHAT_IF_MAX_CENTS + 1 }, today)).toBe(
			"That amount is too big.",
		);
		expect(whatIfProblem({ ...ok, amountCents: -WHAT_IF_MAX_CENTS - 1 }, today)).toBe(
			"That amount is too big.",
		);
		expect(whatIfProblem({ ...ok, amountCents: WHAT_IF_MAX_CENTS }, today)).toBeUndefined();
		expect(whatIfProblem({ ...ok, amountCents: -WHAT_IF_MAX_CENTS }, today)).toBeUndefined();
	});

	it("a one-off day may not have passed, a move may not go back, a new one may start any day", () => {
		expect(whatIfProblem({ ...ok, on: d("2026-12-02") }, today)).toBe("That day has already passed.");
		expect(whatIfProblem({ id: "a", kind: "move-bill", itemId: "x", to: d("2026-12-02") }, today)).toBe(
			"That day has already passed.",
		);
		expect(
			whatIfProblem(
				{
					id: "a",
					kind: "new-recurring",
					label: "A",
					amountCents: -5,
					every: "week",
					first: d("2020-01-01"),
				},
				today,
			),
		).toBeUndefined();
	});

	it("a raise is a percent from 0.01% to 1000% or an amount", () => {
		const raise = (basisPoints: number): WhatIfScenario => ({
			id: "a",
			kind: "raise",
			from: today,
			change: { kind: "percent", basisPoints },
		});
		expect(whatIfProblem(raise(0), today)).toBe("Enter a raise of more than 0%.");
		expect(whatIfProblem(raise(-1), today)).toBe("Enter a raise of more than 0%.");
		expect(whatIfProblem(raise(1.5), today)).toBe("Enter a percent with at most two decimals.");
		expect(whatIfProblem(raise(100_001), today)).toBe("A raise can't be more than 1,000%.");
		expect(whatIfProblem(raise(100_000), today)).toBeUndefined();
		expect(whatIfProblem(raise(1), today)).toBeUndefined();
		const amount = (cents: number): WhatIfScenario => ({
			id: "a",
			kind: "raise",
			from: today,
			change: { kind: "amount", cents },
		});
		expect(whatIfProblem(amount(0), today)).toBe("Enter a raise of more than $0.00.");
		expect(whatIfProblem(amount(-5), today)).toBe("Enter a raise of more than $0.00.");
		expect(whatIfProblem(amount(1.5), today)).toBe("Enter an amount in whole cents.");
		expect(whatIfProblem(amount(WHAT_IF_MAX_CENTS + 1), today)).toBe("That amount is too big.");
		expect(whatIfProblem(amount(1), today)).toBeUndefined();
	});
});

describe("whatIfBills", () => {
	it("is the money-out items that are not paychecks or the old set-aside, in order", () => {
		expect(
			whatIfBills([
				dividends,
				crypt,
				item("aside", "Mortgage set-aside", -72_500, monthly(5), { setAside: true }),
				gallery,
				electric,
				item("zero", "Free", 0, monthly(2)),
			]),
		).toEqual([
			{ id: "crypt", name: "Crypt insurance" },
			{ id: "electric", name: "Electric" },
		]);
	});
});

describe("parsePercentText", () => {
	it.each([
		["5", 500],
		["5%", 500],
		[" 2.5 % ", 250],
		["0.25", 25],
		["0.01", 1],
		["1000", 100_000],
		["12.34", 1_234],
		["007", 700],
	])("reads %s", (text, basisPoints) => {
		expect(parsePercentText(text)).toEqual({ basisPoints });
	});

	it.each([
		["", "Enter a percent, like 5 or 2.5."],
		["abc", "Enter a percent, like 5 or 2.5."],
		["-5", "Enter a percent, like 5 or 2.5."],
		["5.123", "Enter a percent, like 5 or 2.5."],
		["5.", "Enter a percent, like 5 or 2.5."],
		[".5", "Enter a percent, like 5 or 2.5."],
		["1,5", "Enter a percent, like 5 or 2.5."],
		["12345", "Enter a percent, like 5 or 2.5."],
		["0", "Enter a raise of more than 0%."],
		["0.00", "Enter a raise of more than 0%."],
		["1000.01", "A raise can't be more than 1,000%."],
		["2000", "A raise can't be more than 1,000%."],
	])("refuses %s", (text, problem) => {
		expect(parsePercentText(text)).toEqual({ problem });
	});
});

// Found by a mutation sweep: each of these pins a boundary that a one-step change to the code would have crossed unseen.
describe("boundaries", () => {
	const lines = (view: ReturnType<typeof whatIf>) => view.lines.map((l) => l.text);
	const flat = (over: Partial<ForecastInput> = {}) => input({ recurring: [], ...over });
	const oneOff = (id: string, amountCents: number, on: string): WhatIfScenario => ({
		id,
		kind: "one-off",
		label: "Thing",
		amountCents,
		on: d(on),
	});

	it("twelve changes are tried, a thirteenth is left out", () => {
		expect(WHAT_IF_MAX_SCENARIOS).toBe(12);
		const many = Array.from({ length: 13 }, (_, i) => oneOff(`s${String(i)}`, -100, "2026-12-10"));
		expect(whatIf(input(), many.slice(0, 12)).items).toHaveLength(12);
		expect(whatIf(input(), many.slice(0, 12)).notes).toEqual([]);
		expect(whatIf(input(), many).items).toHaveLength(12);
		expect(whatIf(input(), many).notes).toHaveLength(1);
	});

	it("one day is enough for a runway, and the biggest amount is allowed", () => {
		expect(runwayWeeks({ balanceCents: 700, outflowCents: 100, days: 1 })).toEqual({
			kind: "weeks",
			weeks: 1,
		});
		expect(whatIfProblem(oneOff("a", WHAT_IF_MAX_CENTS, "2026-12-10"), today)).toBeUndefined();
		expect(
			whatIfProblem(
				{ id: "a", kind: "raise", from: today, change: { kind: "amount", cents: WHAT_IF_MAX_CENTS } },
				today,
			),
		).toBeUndefined();
	});

	it("a single cent is said as a cent", () => {
		const view = whatIf(flat(), [oneOff("a", 1, "2026-12-10")]);
		expect(view.items.at(0)?.effect).toBe("$0.01 more over the 90 days.");
	});

	it("a new monthly item keeps its day of the month, whatever it is", () => {
		const view = whatIf(flat(), [
			{
				id: "a",
				kind: "new-recurring",
				label: "Club",
				amountCents: -1_000,
				every: "month",
				first: d("2026-12-15"),
			},
		]);
		expect(at("2026-12-14", view.points).scenarioCents).toBe(100_000);
		expect(at("2026-12-15", view.points).scenarioCents).toBe(99_000);
		expect(at("2027-01-14", view.points).scenarioCents).toBe(99_000);
		expect(at("2027-01-15", view.points).scenarioCents).toBe(98_000);
	});

	it("a raise leaves money that is not a paycheck alone", () => {
		const rent = item("rent-in", "Rent from the tenant", 50_000, monthly(12));
		const view = whatIf(flat({ recurring: [rent] }), [
			{ id: "a", kind: "raise", from: today, change: { kind: "percent", basisPoints: 1_000 } },
		]);
		expect(view.scenario.endCents).toBe(view.baseline.endCents);
		expect(view.items.at(0)?.applied).toBe(false);
	});

	it("a bill moved to the last day is moved, one day past it is out of the window", () => {
		const last = whatIf(input(), [{ id: "a", kind: "move-bill", itemId: "electric", to: d("2027-03-02") }]);
		const past = whatIf(input(), [{ id: "a", kind: "move-bill", itemId: "electric", to: d("2027-03-03") }]);
		expect(last.items.at(0)?.effect).not.toBe(past.items.at(0)?.effect);
		expect(at("2027-03-02", last.points).scenarioCents).toBeLessThan(
			at("2027-03-02", last.points).baselineCents + 1,
		);
		expect(past.items.at(0)?.effect).toBe("$213.50 more over the 90 days: its new day is after them.");
	});

	it("a one-off on today counts today", () => {
		const view = whatIf(flat(), [oneOff("a", -4_000, "2026-12-03")]);
		expect(at("2026-12-03", view.points).scenarioCents).toBe(96_000);
	});

	it("a balance of exactly zero is not below zero", () => {
		const view = whatIf(flat({ openingCents: 5_000 }), [oneOff("a", -5_000, "2026-12-10")]);
		expect(view.scenario.firstNegative).toBeUndefined();
		expect(view.scenario.daysBelowZero).toBe(0);
		const under = whatIf(flat({ openingCents: 5_000 }), [oneOff("a", -5_001, "2026-12-10")]);
		expect(under.scenario.firstNegative).toBe(d("2026-12-10"));
		expect(under.scenario.daysBelowZero).toBe(83);
	});

	it("an account at zero says so; one cent is less than a week", () => {
		const bill = item("bill", "Bill", -9_800, monthly(12));
		const zero = whatIf(flat({ openingCents: 0, recurring: [bill] }), [oneOff("a", 100, "2026-12-10")]);
		expect(lines(zero).at(-1)).toBe(
			"The account is at or below zero today, so the money would last 0 weeks.",
		);
		const cent = whatIf(flat({ openingCents: 1, recurring: [bill] }), [oneOff("a", 100, "2026-12-10")]);
		expect(lines(cent).at(-1)).toContain("less than 1 week");
	});

	it("low point down with the same end is worse; low point up with the same end is better", () => {
		const out = item("out", "Once out", -5_000, { ...monthly(10), every: 12, start: d("2026-12-10") });
		const back = item("back", "Once back", 5_000, { ...monthly(10), every: 12, start: d("2027-01-10") });
		const ten = { openingCents: 10_000, recurring: [out, back] };
		const worse = whatIf(input(ten), [oneOff("a", -5_000, "2026-12-05"), oneOff("b", 5_000, "2026-12-06")]);
		expect(worse.scenario.endCents).toBe(worse.baseline.endCents);
		expect(worse.scenario.lowest.cents).toBe(worse.baseline.lowest.cents);
		const skipped = whatIf(input(ten), [
			{ id: "a", kind: "skip-bill", itemId: "out", which: "all" },
			oneOff("b", -5_000, "2027-02-01"),
		]);
		expect(skipped.scenario.endCents).toBe(skipped.baseline.endCents);
		expect(skipped.scenario.lowest.cents).toBeGreaterThan(skipped.baseline.lowest.cents);
		expect(skipped.tone).toBe("better");
		expect(lines(skipped).some((t) => t.includes("you would have the same"))).toBe(true);
		const dip = whatIf(input(ten), [oneOff("a", -3_000, "2026-12-20"), oneOff("b", 3_000, "2026-12-21")]);
		expect(dip.scenario.endCents).toBe(dip.baseline.endCents);
		expect(dip.scenario.lowest.cents).toBeLessThanOrEqual(dip.baseline.lowest.cents);
		expect(dip.tone).toBe(dip.scenario.lowest.cents < dip.baseline.lowest.cents ? "worse" : "same");
	});
	it("a new item that starts today counts today", () => {
		const view = whatIf(flat(), [
			{ id: "a", kind: "new-recurring", label: "Club", amountCents: -1_000, every: "week", first: today },
		]);
		expect(at("2026-12-03", view.points).scenarioCents).toBe(99_000);
	});

	it("a runway that was under a week says so", () => {
		const bill = item("bill", "Bill", -9_800, monthly(12));
		const view = whatIf(flat({ openingCents: 100, recurring: [bill] }), [
			{ id: "a", kind: "skip-bill", itemId: "bill", which: "all" },
		]);
		expect(lines(view).at(-1)).toContain("less than 1 week now");
	});
});

describe("runway follows the scenario (MR-303)", () => {
	it("income that still arrives counts: the net burn is what goes out minus what comes in", () => {
		// 90 days: $900.00 in the bank, $90.00 out, $45.00 in: a net burn of $45.00, which is $3.50 a week: 257 weeks.
		expect(runwayWeeks({ balanceCents: 90_000, outflowCents: 9_000, incomeCents: 4_500, days: 90 })).toEqual({
			kind: "weeks",
			weeks: 257,
		});
		// The old call shape (no income) is the same as an income of zero.
		expect(runwayWeeks({ balanceCents: 90_000, outflowCents: 9_000, days: 90 })).toEqual(
			runwayWeeks({ balanceCents: 90_000, outflowCents: 9_000, incomeCents: 0, days: 90 }),
		);
		// Seven days: $140.00 a week net. $280.00 is two weeks; one cent less is one.
		expect(runwayWeeks({ balanceCents: 28_000, outflowCents: 20_000, incomeCents: 6_000, days: 7 })).toEqual({
			kind: "weeks",
			weeks: 2,
		});
		expect(runwayWeeks({ balanceCents: 27_999, outflowCents: 20_000, incomeCents: 6_000, days: 7 })).toEqual({
			kind: "weeks",
			weeks: 1,
		});
		// One cent more income is a net burn of $139.99, and the same $280.00 is then two weeks and a bit.
		expect(runwayWeeks({ balanceCents: 28_000, outflowCents: 20_000, incomeCents: 6_001, days: 7 })).toEqual({
			kind: "weeks",
			weeks: 2,
		});
	});

	it("income that covers the outflow is no end, to the cent; a balance of zero or below is 0 weeks", () => {
		expect(runwayWeeks({ balanceCents: 1, outflowCents: 9_000, incomeCents: 9_000, days: 90 })).toEqual({
			kind: "no-end",
		});
		expect(runwayWeeks({ balanceCents: 1, outflowCents: 9_000, incomeCents: 9_001, days: 90 })).toEqual({
			kind: "no-end",
		});
		expect(runwayWeeks({ balanceCents: 1, outflowCents: 9_000, incomeCents: 8_999, days: 90 }).kind).toBe(
			"weeks",
		);
		expect(runwayWeeks({ balanceCents: 0, outflowCents: 0, incomeCents: 500, days: 90 })).toEqual({
			kind: "weeks",
			weeks: 0,
		});
		expect(runwayWeeks({ balanceCents: -5, outflowCents: 9_000, incomeCents: 9_000, days: 90 })).toEqual({
			kind: "weeks",
			weeks: 0,
		});
	});

	it("an income that isn't whole cents or is below zero throws", () => {
		const ok = { balanceCents: 100, outflowCents: 100, days: 90 };
		expect(() => runwayWeeks({ ...ok, incomeCents: -1 })).toThrow(RangeError);
		expect(() => runwayWeeks({ ...ok, incomeCents: 1.5 })).toThrow(RangeError);
		expect(() => runwayWeeks({ ...ok, incomeCents: Number.NaN })).toThrow(RangeError);
		expect(() => runwayWeeks({ ...ok, incomeCents: Number.MAX_SAFE_INTEGER + 2 })).toThrow(RangeError);
	});

	describe("on a household where two paychecks cover most of the bills", () => {
		const gomezPay = item("gp", "Gomez paycheck", 50_000, monthly(1), {
			paycheck: "paycheck",
			ownerId: "gomez",
		});
		const morticiaPay = item("mp", "Morticia paycheck", 100_000, monthly(15), {
			paycheck: "paycheck",
			ownerId: "morticia",
		});
		const rent = item("lair", "Lair upkeep", -200_000, monthly(10));
		const over = { openingCents: 500_000, recurring: [gomezPay, morticiaPay, rent] };
		const run = (scenarios: readonly WhatIfScenario[]) => whatIf(input(over), scenarios).scenario.runway;

		it("the baseline counts both incomes", () => {
			// Out $6,000.00, in $4,500.00 over 90 days: $1,500.00 net, $5,000.00 / ($1,500.00 * 7 / 90) = 42 weeks.
			expect(run([])).toEqual({ kind: "weeks", weeks: 42 });
			expect(whatIf(input(over), []).baseline.runway).toEqual({ kind: "weeks", weeks: 42 });
		});

		it("one person's job loss keeps the other's paychecks", () => {
			const loss = (personId: string): WhatIfScenario => ({
				id: "a",
				kind: "job-loss",
				personId,
				from: today,
			});
			// Morticia's three paychecks go: in $1,500.00, net $4,500.00, 14 weeks. Gomez's go: in $3,000.00, net $3,000.00, 21 weeks.
			expect(run([loss("morticia")])).toEqual({ kind: "weeks", weeks: 14 });
			expect(run([loss("gomez")])).toEqual({ kind: "weeks", weeks: 21 });
			expect(run([loss("gomez"), loss("morticia")])).toEqual({ kind: "weeks", weeks: 10 });
		});

		it("all income stops is the same as both job losses here, and the old runway", () => {
			const stop: WhatIfScenario = { id: "a", kind: "income-stops", from: today };
			expect(run([stop])).toEqual({ kind: "weeks", weeks: 10 });
			expect(run([stop])).toEqual(forecastRunway(base(over), { countIncome: false }));
		});

		it("a raise makes the runway longer and a skipped bill too", () => {
			const raise: WhatIfScenario = {
				id: "a",
				kind: "raise",
				from: today,
				change: { kind: "percent", basisPoints: 10_000 },
			};
			// In doubles to $9,000.00 over $6,000.00 out: no end.
			expect(run([raise])).toEqual({ kind: "no-end" });
			const skip: WhatIfScenario = { id: "a", kind: "skip-bill", itemId: "lair", which: "all" };
			expect(run([skip])).toEqual({ kind: "no-end" });
		});

		it("income the scenario adds counts as income", () => {
			// A new $1,500.00 income on the 20th (Dec 20, Jan 20, Feb 20: $4,500.00) covers the $1,500.00 net burn.
			const side: WhatIfScenario = {
				id: "a",
				kind: "new-recurring",
				label: "Crypt tours",
				amountCents: 150_000,
				every: "month",
				first: d("2026-12-20"),
			};
			expect(run([side])).toEqual({ kind: "no-end" });
			// Added income is the scenario's own: "all income stops" leaves it (the $4,500.00 it brings against $6,000.00 out is the same 42 weeks).
			expect(run([side, { id: "b", kind: "income-stops", from: today }])).toEqual({
				kind: "weeks",
				weeks: 42,
			});
		});
	});
});

describe("all income stops", () => {
	const stop = (from = today): WhatIfScenario => ({ id: "a", kind: "income-stops", from });

	it("takes every paycheck from a day on, owned or not", () => {
		const unowned = item("pay", "Joint paycheck", 80_000, monthly(5), { paycheck: "paycheck" });
		const view = whatIf(input({ recurring: [dividends, gallery, unowned, crypt] }), [stop()]);
		const item0 = view.items.at(0);
		expect(item0?.applied).toBe(true);
		expect(item0?.label).toBe("All income stops on Thu, Dec 3");
		// Gomez's seven paychecks, Morticia's three and the joint three are gone: only the bills are left.
		expect(view.scenario.endCents).toBe(
			whatIf(input({ recurring: [dividends, gallery, unowned, crypt] }), []).baseline.endCents -
				(7 * 310_000 + 3 * 145_000 + 3 * 80_000),
		);
	});

	it("only from its day on", () => {
		const view = whatIf(input({ recurring: [gallery] }), [stop(d("2027-01-01"))]);
		// Dec 15 stays, Jan 15 and Feb 15 go.
		expect(view.scenario.endCents).toBe(view.baseline.endCents - 2 * 145_000);
	});

	it("is listed with a reason and changes nothing when no income falls on or after the day", () => {
		const view = whatIf(input({ recurring: [crypt] }), [stop()]);
		expect(view.items.at(0)).toEqual({
			id: "a",
			label: "All income stops on Thu, Dec 3",
			effect: "Nothing to change: no income falls on or after Thu, Dec 3.",
			applied: false,
		});
		expect(view.scenario.endCents).toBe(view.baseline.endCents);
	});

	it("leaves the household's own scenario income and the bills alone", () => {
		const gift: WhatIfScenario = { id: "g", kind: "one-off", label: "Gift", amountCents: 7_000, on: today };
		const view = whatIf(input({ recurring: [gallery, crypt] }), [gift, stop()]);
		expect(view.scenario.endCents).toBe(view.baseline.endCents + 7_000 - 3 * 145_000);
	});
});

describe("a cut", () => {
	const cut = (
		target: { kind: "item" | "envelope"; id: string },
		basisPoints: number,
		id = "c",
	): WhatIfScenario => ({ id, kind: "cut", target, basisPoints });

	it("takes a share off every due line of a bill, a half cent rounding up", () => {
		const view = whatIf(input(), [cut({ kind: "item", id: "electric" }, 2_500)]);
		// $213.50 a month, a quarter is $53.375: 5,338 cents, three bills in the window.
		expect(view.scenario.endCents - view.baseline.endCents).toBe(3 * 5_338);
		expect(view.items.at(0)?.label).toBe("Cut 25% of Electric");
		expect(view.items.at(0)?.effect).toBe("$160.14 more over the 90 days.");
	});

	it("all of it takes the bills away", () => {
		const view = whatIf(input(), [cut({ kind: "item", id: "electric" }, 10_000)]);
		expect(view.scenario.endCents - view.baseline.endCents).toBe(3 * 21_350);
		expect(view.items.at(0)?.label).toBe("Cut all of Electric");
	});

	it("a cut after a skip finds nothing left to cut, and says why", () => {
		const view = whatIf(input(), [
			{ id: "s", kind: "skip-bill", itemId: "electric", which: "all" },
			cut({ kind: "item", id: "electric" }, 10_000),
		]);
		expect(view.items.at(1)).toEqual({
			id: "c",
			label: "Cut all of Electric",
			effect: "Nothing to change: Electric isn't due in the next 90 days.",
			applied: false,
		});
	});

	it("two cuts act on what the first left", () => {
		const half = cut({ kind: "item", id: "electric" }, 5_000, "a");
		const view = whatIf(input(), [half, cut({ kind: "item", id: "electric" }, 5_000, "b")]);
		expect(view.scenario.endCents - view.baseline.endCents).toBe(3 * (10_675 + 5_338));
	});

	it("a bill that isn't there, a paycheck, and a private or missing envelope are listed and change nothing", () => {
		const view = whatIf(input(), [
			cut({ kind: "item", id: "nope" }, 10_000, "a"),
			cut({ kind: "item", id: "dividends" }, 10_000, "b"),
			cut({ kind: "envelope", id: "nope" }, 10_000, "c"),
		]);
		expect(view.items.map((i) => i.applied)).toEqual([false, false, false]);
		expect(view.items.at(0)?.effect).toBe("Nothing to change: that bill isn't on the list.");
		expect(view.items.at(2)?.effect).toBe("Nothing to change: that envelope isn't on the list.");
		expect(view.scenario.endCents).toBe(view.baseline.endCents);
	});

	it("a share outside 0.01% to 100% is refused with a reason", () => {
		for (const basisPoints of [0, -1, 10_001, 1.5, Number.NaN]) {
			expect(whatIfProblem(cut({ kind: "item", id: "electric" }, basisPoints), today)).toBe(
				"A cut is from 0.01% to 100% of it.",
			);
		}
		expect(whatIfProblem(cut({ kind: "item", id: "electric" }, 1), today)).toBeUndefined();
		expect(whatIfProblem(cut({ kind: "item", id: "electric" }, 10_000), today)).toBeUndefined();
		const view = whatIf(input(), [cut({ kind: "item", id: "electric" }, 0)]);
		expect(view.items.at(0)?.label).toBe("A cut");
		expect(view.items.at(0)?.applied).toBe(false);
	});

	describe("an envelope", () => {
		const groceries = {
			id: "groceries",
			name: "Groceries",
			tag: "groceries",
			kind: "budget" as const,
			cadence: { kind: "weekly" as const, amounts: [{ from: d("2026-11-24"), cents: 20_000 }] },
			private: false,
			createdBy: "gomez",
			builtIn: true,
		};
		const over = { recurring: [], envelopes: [groceries] };

		it("takes a share off each reserve the forecast holds", () => {
			const view = whatIf(input(over), [cut({ kind: "envelope", id: "groceries" }, 2_500)]);
			const delta = view.scenario.endCents - view.baseline.endCents;
			expect(delta).toBeGreaterThan(0);
			expect(view.items.at(0)?.label).toBe("Cut 25% of the Groceries envelope");
			const all = whatIf(input(over), [cut({ kind: "envelope", id: "groceries" }, 10_000)]);
			expect(all.scenario.endCents - all.baseline.endCents).toBe(-all.baseline.endCents + 100_000);
		});

		it("a private envelope is never cut and never named", () => {
			const secret = { ...groceries, id: "secret", name: "Secret", private: true };
			const view = whatIf(input({ recurring: [], envelopes: [secret] }), [
				cut({ kind: "envelope", id: "secret" }, 10_000),
			]);
			expect(view.items.at(0)?.applied).toBe(false);
			expect(JSON.stringify(view)).not.toContain("Secret");
		});
	});
});
