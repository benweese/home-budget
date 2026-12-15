import { describe, expect, it } from "vitest";
import {
	buildForecast,
	hiddenEntryIdsOf,
	parseIsoDate,
	PRIVATE_DESCRIPTION,
	upcomingBills,
	type Envelope,
	type EntryStatus,
	type Forecast,
	type ForecastEntry,
	type ForecastRecurring,
} from "../src/index.ts";

const d = parseIsoDate;
// Thu Dec 3 2026.
const TODAY = d("2026-12-03");
const CUSHION = 50_000;

const entry = (
	id: string,
	date: string,
	amountCents: number,
	status: EntryStatus = "planned",
	over: Partial<ForecastEntry> = {},
): ForecastEntry => ({ id, date: d(date), amountCents, status, note: `note ${id}`, parts: [], ...over });

const monthly = (
	id: string,
	day: number,
	amountCents: number,
	over: Partial<ForecastRecurring> = {},
): ForecastRecurring => ({
	id,
	name: `Name ${id}`,
	amountCents,
	schedule: { unit: "month", every: 1, day, start: d("2026-01-01"), shift: "none" },
	...over,
});

const forecastOf = (
	parts: { entries?: ForecastEntry[]; recurring?: ForecastRecurring[]; envelopes?: Envelope[] } = {},
	openingCents = 1_000_000,
): Forecast =>
	buildForecast({
		today: TODAY,
		openingCents,
		entries: parts.entries ?? [],
		recurring: parts.recurring ?? [],
		envelopes: parts.envelopes ?? [],
		moves: [],
	});

const bills = (f: Forecast, from = "2026-12-03", to = "2026-12-09", hidden?: ReadonlySet<string>) =>
	upcomingBills(f, d(from), d(to), {
		cushionCents: CUSHION,
		...(hidden === undefined ? {} : { hiddenEntryIds: hidden }),
	});

describe("upcomingBills: which lines are bills", () => {
	it("takes planned money-out entries and money-out recurring occurrences, in day order", () => {
		const f = forecastOf({
			entries: [entry("e1", "2026-12-05", -2_000)],
			recurring: [monthly("r1", 4, -1_500), monthly("r2", 5, -700)],
		});
		const result = bills(f);
		expect(result.bills.map((b) => [b.date, b.source, b.name, b.amountCents])).toEqual([
			["2026-12-04", "recurring", "Name r1", -1_500],
			["2026-12-05", "entry", "note e1", -2_000],
			["2026-12-05", "recurring", "Name r2", -700],
		]);
		expect(result.count).toBe(3);
		expect(result.totalCents).toBe(-4_200);
	});

	it("leaves out money in, zero amounts, paychecks, reserves and anything that already happened", () => {
		const weekly: Envelope = {
			id: "groceries",
			name: "Groceries",
			tag: "groceries",
			kind: "budget",
			cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents: 20_000 }] },
			private: false,
			createdBy: "gomez",
			builtIn: true,
		};
		const f = forecastOf({
			entries: [
				entry("in", "2026-12-04", 5_000),
				entry("zero", "2026-12-04", 0),
				entry("charged", "2026-12-04", -1_000, "charged"),
				entry("pending", "2026-12-04", -1_100, "pending"),
				entry("posted", "2026-12-04", -1_200, "posted"),
				entry("bill", "2026-12-04", -1_300),
			],
			recurring: [
				monthly("pay", 4, 300_000, { paycheck: "paycheck" }),
				monthly("nothing", 4, 0),
				monthly("income", 4, 1_000),
			],
			envelopes: [weekly],
		});
		// The week's reserve lands on Friday (Dec 4) and is money out, but it is not a bill.
		expect(f.days.some((day) => day.lines.some((l) => l.kind === "reserve"))).toBe(true);
		expect(bills(f).bills.map((b) => b.name)).toEqual(["note bill"]);
	});

	it("does not call a money-out paycheck line a bill when it lands in the window, and never a negative zero", () => {
		const f = forecastOf({ recurring: [monthly("dud", 4, -0)] });
		expect(bills(f).count).toBe(0);
		expect(bills(f).totalCents).toBe(0);
	});

	it("counts a weekly bill each time it falls", () => {
		const weekly: ForecastRecurring = {
			id: "w",
			name: "Weekly",
			amountCents: -1_000,
			schedule: { unit: "week", every: 1, weekday: 5, start: d("2026-01-02"), shift: "none" },
		};
		const result = bills(forecastOf({ recurring: [weekly] }), "2026-12-03", "2026-12-18");
		expect(result.bills.map((b) => b.date)).toEqual(["2026-12-04", "2026-12-11", "2026-12-18"]);
	});

	it("puts a planned bill whose day has passed on today and says the day it was due", () => {
		const result = bills(forecastOf({ entries: [entry("late", "2026-11-30", -4_000)] }));
		expect(result.bills).toHaveLength(1);
		expect(result.bills.at(0)).toMatchObject({
			date: "2026-12-03",
			wasDue: "2026-11-30",
			amountCents: -4_000,
		});
		// An on-time bill has no such day.
		const onTime = bills(forecastOf({ entries: [entry("soon", "2026-12-04", -4_000)] }));
		expect(onTime.bills.at(0)).not.toHaveProperty("wasDue");
	});
});

describe("upcomingBills: the window", () => {
	const f = forecastOf({
		recurring: [
			monthly("before", 2, -100),
			monthly("first", 3, -200),
			monthly("middle", 6, -300),
			monthly("last", 9, -400),
			monthly("after", 10, -500),
		],
	});

	it("includes both ends and nothing outside", () => {
		expect(bills(f, "2026-12-03", "2026-12-09").bills.map((b) => b.name)).toEqual([
			"Name first",
			"Name middle",
			"Name last",
		]);
	});

	it("has one day per date, bills or not, each with the forecast's own ending balance", () => {
		const result = bills(f, "2026-12-03", "2026-12-09");
		expect(result.days.map((day) => day.date)).toEqual([
			"2026-12-03",
			"2026-12-04",
			"2026-12-05",
			"2026-12-06",
			"2026-12-07",
			"2026-12-08",
			"2026-12-09",
		]);
		for (const day of result.days) {
			expect(day.endingCents).toBe(f.days.find((x) => x.date === day.date)?.endingCents);
		}
		expect(result.days.map((day) => day.bills.length)).toEqual([1, 0, 0, 1, 0, 0, 1]);
		expect(result.days.map((day) => day.billsCents)).toEqual([-200, 0, 0, -300, 0, 0, -400]);
	});

	it("starts no earlier than today and ends no later than the forecast's last day", () => {
		const early = bills(f, "2026-11-20", "2026-12-04");
		expect(early.days.at(0)?.date).toBe("2026-12-03");
		expect([early.from, early.to]).toEqual(["2026-12-03", "2026-12-04"]);
		const late = bills(f, "2027-02-28", "2027-03-20");
		expect(late.days.at(0)?.date).toBe("2027-02-28");
		expect(late.days.at(-1)?.date).toBe(f.last);
		expect([late.from, late.to]).toEqual(["2027-02-28", f.last]);
	});

	it("is empty when the window is backwards or outside the forecast", () => {
		for (const [from, to] of [
			["2026-12-09", "2026-12-03"],
			["2026-11-01", "2026-11-30"],
			["2027-06-01", "2027-06-30"],
		] as const) {
			const result = bills(f, from, to);
			expect(result.days).toEqual([]);
			expect(result.count).toBe(0);
			expect(result.totalCents).toBe(0);
			expect(result.lowest).toBeUndefined();
		}
	});

	it("is one day when from is to", () => {
		expect(bills(f, "2026-12-06", "2026-12-06").days.map((day) => day.date)).toEqual(["2026-12-06"]);
	});
});

describe("upcomingBills: the low balance", () => {
	// Opening 600_000; bills of exactly the amounts below take the balance to known days.
	const at = (opening: number, recurring: ForecastRecurring[]) => bills(forecastOf({ recurring }, opening));

	it("names the lowest day: the earliest when two tie", () => {
		const result = at(100_000, [monthly("a", 4, -20_000), monthly("b", 6, 20_000)]);
		// Dec 3: 100,000; Dec 4..5: 80,000; Dec 6..9: 100,000.
		expect(result.lowest).toEqual({ date: "2026-12-04", cents: 80_000, level: "ok" });
		expect(result.days.filter((day) => day.lowest).map((day) => day.date)).toEqual(["2026-12-04"]);
		const tie = at(100_000, [monthly("a", 4, -20_000), monthly("b", 6, 20_000), monthly("c", 8, -20_000)]);
		expect(tie.lowest?.date).toBe("2026-12-04");
	});

	it("is the first day when nothing moves", () => {
		const result = at(100_000, []);
		expect(result.lowest).toEqual({ date: "2026-12-03", cents: 100_000, level: "ok" });
		expect(result.days.filter((day) => day.lowest)).toHaveLength(1);
	});

	it("reads the cushion strictly: exactly the cushion is fine, one cent under is not", () => {
		expect(at(CUSHION + 1_000, [monthly("a", 4, -1_000)]).days.at(1)?.level).toBe("ok");
		expect(at(CUSHION + 1_000, [monthly("a", 4, -1_001)]).days.at(1)?.level).toBe("under-cushion");
	});

	it("reads zero strictly: exactly zero is under the cushion, one cent under zero is below zero", () => {
		const zero = at(1_000, [monthly("a", 4, -1_000)]);
		expect(zero.days.at(1)).toMatchObject({ endingCents: 0, level: "under-cushion" });
		const below = at(1_000, [monthly("a", 4, -1_001)]);
		expect(below.days.at(1)).toMatchObject({ endingCents: -1, level: "below-zero" });
		expect(below.lowest).toEqual({ date: "2026-12-04", cents: -1, level: "below-zero" });
	});

	it("takes the level from the window's lowest day, not from the whole forecast", () => {
		// The dip is on Dec 12, outside a Dec 3 to 9 window.
		const result = at(100_000, [monthly("a", 12, -90_000)]);
		expect(result.lowest?.level).toBe("ok");
	});

	it("counts a day low by what the forecast ends it at, bills or not", () => {
		const result = at(CUSHION + 100, [monthly("a", 4, -1_000)]);
		expect(result.days.map((day) => day.level)).toEqual([
			"ok",
			"under-cushion",
			"under-cushion",
			"under-cushion",
			"under-cushion",
			"under-cushion",
			"under-cushion",
		]);
		expect(result.days.at(2)?.bills).toEqual([]);
	});
});

describe("upcomingBills: private lines", () => {
	const f = forecastOf({
		entries: [entry("secret", "2026-12-04", -9_900), entry("open", "2026-12-04", -100)],
		recurring: [monthly("rent", 4, -50_000)],
	});

	it("keeps the amount and the day of a hidden entry and nothing that names it", () => {
		const result = bills(f, "2026-12-03", "2026-12-09", new Set(["secret"]));
		const hidden = result.bills.find((b) => b.amountCents === -9_900);
		expect(Object.keys(hidden ?? {}).toSorted()).toEqual(["amountCents", "date", "key", "private", "source"]);
		expect(hidden).toMatchObject({ date: "2026-12-04", source: "entry", amountCents: -9_900, private: true });
		expect(JSON.stringify(result)).not.toContain("note secret");
		expect(JSON.stringify(result)).not.toContain("secret");
		const open = result.bills.find((b) => b.amountCents === -100);
		expect(open).toMatchObject({ name: "note open", private: false });
	});

	it("never hides a recurring item, and totals still count the hidden bill", () => {
		const result = bills(f, "2026-12-03", "2026-12-09", new Set(["secret"]));
		expect(result.bills.find((b) => b.source === "recurring")).toMatchObject({
			name: "Name rent",
			private: false,
		});
		expect(result.totalCents).toBe(-60_000);
		expect(result.days.at(1)?.billsCents).toBe(-60_000);
	});

	it("gives every bill its own key without using an id", () => {
		const result = bills(f);
		const keys = result.bills.map((b) => b.key);
		expect(new Set(keys).size).toBe(keys.length);
	});
});

describe("hiddenEntryIdsOf: the brief's rule for what loses its name", () => {
	const privateEnvelope: Envelope = {
		id: "private-1",
		name: "Private",
		tag: "private-1",
		kind: "budget",
		cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents: 1_000 }] },
		private: true,
		createdBy: "morticia",
		builtIn: false,
	};
	const open: Envelope = {
		...privateEnvelope,
		id: "groceries",
		name: "Groceries",
		tag: "groceries",
		private: false,
	};
	const ids = (entries: ForecastEntry[]): string[] => [
		...hiddenEntryIdsOf({ envelopes: [privateEnvelope, open], entries }),
	];

	it("hides an entry with a part in a private envelope", () => {
		expect(
			ids([
				entry("a", "2026-12-04", -1, "planned", { parts: [{ envelopeId: "private-1", cents: -1 }] }),
				entry("b", "2026-12-04", -1, "planned", { parts: [{ envelopeId: "groceries", cents: -1 }] }),
			]),
		).toEqual(["a"]);
	});

	it("hides a Private transaction by its whole description", () => {
		expect(ids([entry("a", "2026-12-04", -1, "planned", { note: PRIVATE_DESCRIPTION })])).toEqual(["a"]);
		expect(ids([entry("a", "2026-12-04", -1, "planned", { note: `${PRIVATE_DESCRIPTION} too` })])).toEqual(
			[],
		);
	});

	it("hides a note that still carries the private tag as a whole word, not the start of another", () => {
		const hidden = (note: string): string[] => ids([entry("a", "2026-12-04", -1, "planned", { note })]);
		expect(hidden("dentist #private")).toEqual(["a"]);
		expect(hidden("dentist #PRIVATE:12.50")).toEqual(["a"]);
		expect(hidden("#private")).toEqual(["a"]);
		expect(hidden("dentist #privateschool")).toEqual([]);
		expect(hidden("dentist ##private")).toEqual([]);
		expect(hidden("dentist private")).toEqual([]);
	});
});
