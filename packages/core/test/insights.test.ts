import { describe, expect, it } from "vitest";
import {
	addMonths,
	barPercents,
	buildInsights,
	changePercentOf,
	changeText,
	compareText,
	dayOfMonth,
	daysInMonth,
	INSIGHTS_DEFAULT_MONTHS,
	insightsMonthCount,
	monthBefore,
	insightMonthLabel,
	monthName,
	monthOf,
	monthShort,
	monthStart,
	parseIsoDate,
	wholePercent,
	type Envelope,
	type ForecastEntry,
	type InsightsInput,
	type InsightsView,
	type LedgerEntryFacts,
} from "../src/index.ts";

const d = parseIsoDate;
const ZONE = "America/New_York";
const NOON = (day: string): Date => new Date(`${day}T17:00:00Z`);

const weekly = (id: string, name: string): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: d("2026-01-01"), cents: 20_000 }] },
	private: false,
	createdBy: "gomez",
	builtIn: true,
});
const ENVELOPES: readonly Envelope[] = [
	weekly("groceries", "Groceries"),
	weekly("shopping", "Shopping"),
	weekly("eatingout", "Eating out"),
];

let counter = 0;
const spend = (
	date: string,
	cents: number,
	note: string,
	envelopeId: string | null = "groceries",
	extra: Partial<ForecastEntry> = {},
): ForecastEntry => ({
	id: `u${String((counter += 1))}`,
	date: d(date),
	amountCents: -cents,
	status: "posted",
	note,
	parts: envelopeId === null ? [] : [{ envelopeId, cents }],
	...extra,
});

const WORDS = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ"],
	transferWords: ["transfer"],
};

const input = (entries: readonly ForecastEntry[], extra: Partial<InsightsInput> = {}): InsightsInput => ({
	viewerId: "gomez",
	timeZone: ZONE,
	envelopes: ENVELOPES,
	entries,
	entryFacts: [],
	aliases: [{ match: "Graveside", merchant: "Graveside Grocer", envelopeId: "groceries" }],
	movements: [{ match: "to trust", moneyOut: "hobby transfer" }],
	words: WORDS,
	...extra,
});

const view = (
	entries: readonly ForecastEntry[],
	now = "2026-12-10",
	extra: Partial<InsightsInput> = {},
	months?: number,
): InsightsView =>
	buildInsights(input(entries, extra), { now: NOON(now), ...(months === undefined ? {} : { months }) });

describe("months", () => {
	it("reads the month and the day of the month", () => {
		expect(monthOf(d("2026-12-03"))).toBe("2026-12");
		expect(dayOfMonth(d("2026-12-03"))).toBe(3);
		expect(dayOfMonth(d("2026-12-31"))).toBe(31);
		expect(monthStart("2026-02")).toBe("2026-02-01");
	});

	it("moves between months across a year end, both ways", () => {
		expect(addMonths("2026-12", 1)).toBe("2027-01");
		expect(addMonths("2026-01", -1)).toBe("2025-12");
		expect(addMonths("2026-01", -13)).toBe("2024-12");
		expect(addMonths("2026-06", 0)).toBe("2026-06");
		expect(addMonths("2026-03", 11)).toBe("2027-02");
	});

	it("counts the days of a month, leap years included", () => {
		expect(daysInMonth("2026-02")).toBe(28);
		expect(daysInMonth("2028-02")).toBe(29);
		expect(daysInMonth("2026-04")).toBe(30);
		expect(daysInMonth("2026-12")).toBe(31);
	});

	it("words a month and orders them", () => {
		expect(insightMonthLabel("2026-12")).toBe("December 2026");
		expect(monthName("2026-01")).toBe("January");
		expect(monthShort("2026-09")).toBe("Sep");
		expect(monthBefore("2026-11", "2026-12")).toBe(true);
		expect(monthBefore("2026-12", "2026-12")).toBe(false);
		expect(monthBefore("2027-01", "2026-12")).toBe(false);
	});
});

describe("bars", () => {
	it("is each figure's whole percent of the biggest, 100 for the biggest and 0 for nothing", () => {
		expect(barPercents([30_000, 15_000, 0])).toEqual([100, 50, 0]);
		expect(barPercents([3, 2, 1])).toEqual([100, 67, 33]);
		expect(barPercents([])).toEqual([]);
		expect(barPercents([0, 0])).toEqual([0, 0]);
	});

	it("keeps a small amount visible and a negative one empty", () => {
		expect(barPercents([1_000_000, 1])).toEqual([100, 1]);
		expect(barPercents([-5, 10])).toEqual([0, 100]);
		expect(barPercents([100])).toEqual([100]);
	});

	it("rounds half up", () => {
		expect(barPercents([200, 1])).toEqual([100, 1]);
		expect(barPercents([8, 1])).toEqual([100, 13]);
		expect(barPercents([200, 3])).toEqual([100, 2]);
	});
});

describe("percent and change words", () => {
	it("rounds half up, in integers", () => {
		expect(wholePercent(1, 3)).toBe(33);
		expect(wholePercent(2, 3)).toBe(67);
		expect(wholePercent(5, 200)).toBe(3);
		expect(wholePercent(1, 2)).toBe(50);
		expect(wholePercent(0, 5)).toBe(0);
		expect(wholePercent(5, 0)).toBe(0);
		expect(wholePercent(5, -4)).toBe(0);
	});

	it("is null with nothing to compare to, and signed otherwise (half away from zero)", () => {
		expect(changePercentOf(500, 0)).toBeNull();
		expect(changePercentOf(500, -1)).toBeNull();
		expect(changePercentOf(500, 1_000)).toBe(50);
		expect(changePercentOf(-500, 1_000)).toBe(-50);
		expect(changePercentOf(-5, 200)).toBe(-3);
		expect(changePercentOf(5, 200)).toBe(3);
		expect(changePercentOf(0, 200)).toBe(0);
	});

	it("words the change", () => {
		expect(changeText(11_240, 10_000)).toBe("Up $12.40 (12%) on last month");
		expect(changeText(7_000, 10_000)).toBe("Down $30.00 (30%) on last month");
		expect(changeText(10_000, 10_000)).toBe("Same as last month");
		expect(changeText(500, 0)).toBe("New this month");
		expect(changeText(0, 0)).toBe("Same as last month");
		expect(changeText(0, 500)).toBe("Down $5.00 (100%) on last month");
	});

	it("keeps the months asked for between 2 and 12", () => {
		expect(insightsMonthCount(undefined)).toBe(INSIGHTS_DEFAULT_MONTHS);
		expect(insightsMonthCount(Number.NaN)).toBe(INSIGHTS_DEFAULT_MONTHS);
		expect(insightsMonthCount(Number.POSITIVE_INFINITY)).toBe(INSIGHTS_DEFAULT_MONTHS);
		expect(insightsMonthCount(1)).toBe(2);
		expect(insightsMonthCount(2)).toBe(2);
		expect(insightsMonthCount(3.9)).toBe(3);
		expect(insightsMonthCount(12)).toBe(12);
		expect(insightsMonthCount(99)).toBe(12);
	});
});

describe("what counts as spending (MR-185)", () => {
	const some = (entries: readonly ForecastEntry[], extra: Partial<InsightsInput> = {}): InsightsView =>
		view([spend("2026-11-02", 1_000, "Graveside Grocer"), ...entries], "2026-12-10", extra);
	const thisMonth = (v: InsightsView): number => v.compare.thisCents;

	it("counts money out and nothing else", () => {
		const v = some([
			spend("2026-12-02", 2_000, "Graveside Grocer"),
			{ ...spend("2026-12-03", 0, "Free sample"), amountCents: 0 },
			{ ...spend("2026-12-04", 5_000, "Refund from Graveside"), amountCents: 5_000 },
			{ ...spend("2026-12-04", 9_900, "Gomez's dividends", null), amountCents: 310_000 },
		]);
		expect(thisMonth(v)).toBe(2_000);
	});

	it("leaves out a mortgage pot entry, a money movement fact, a name the Money movements table reads, and a fund's return", () => {
		const movementEntry = spend("2026-12-05", 3_000, "Moving money", null);
		const facts: LedgerEntryFacts[] = [
			{ entryId: movementEntry.id, source: "bank", confirmed: true, movement: true },
		];
		const v = some(
			[
				spend("2026-12-02", 2_000, "Graveside Grocer"),
				spend("2026-12-03", 4_000, "Mortgage", null, { mortgage: "set-aside" }),
				movementEntry,
				spend("2026-12-06", 6_000, "Transfer to trust", null),
				spend("2026-12-07", 7_000, "Check back to Fester", "groceries", { fundReturn: true }),
			],
			{ entryFacts: facts },
		);
		expect(thisMonth(v)).toBe(2_000);
	});

	it("leaves out a tag-read movement (a note's #tag that the Money movements table matches)", () => {
		const v = some(
			[
				spend("2026-12-02", 2_000, "Graveside Grocer"),
				spend("2026-12-03", 4_000, "Cash for cousin #cousin", null),
			],
			{ movements: [{ match: "#cousin", moneyOut: "family loan payback" }] },
		);
		expect(thisMonth(v)).toBe(2_000);
	});

	it("counts nothing dated after today (a plan is not spending yet), but a Planned line already past counts", () => {
		const v = some([
			spend("2026-12-10", 1_000, "Graveside Grocer"),
			spend("2026-12-11", 2_000, "Graveside Grocer", "groceries", { status: "planned" }),
			spend("2026-12-08", 4_000, "Graveside Grocer", "groceries", { status: "planned" }),
		]);
		expect(thisMonth(v)).toBe(5_000);
	});

	it("counts a rolled Charged line in the month it was spent (MR-050), and ignores a stale or Posted spentOn", () => {
		const v = view(
			[
				spend("2026-10-02", 100, "Graveside Grocer"),
				spend("2026-12-01", 1_000, "Graveside Grocer", "groceries", {
					status: "charged",
					spentOn: d("2026-11-30"),
				}),
				spend("2026-12-01", 2_000, "Graveside Grocer", "groceries", {
					status: "posted",
					spentOn: d("2026-11-30"),
				}),
				spend("2026-12-01", 4_000, "Graveside Grocer", "groceries", {
					status: "pending",
					spentOn: d("2026-12-02"),
				}),
			],
			"2026-12-10",
		);
		const nov = v.months.find((m) => m.month === "2026-11");
		const dec = v.months.find((m) => m.month === "2026-12");
		expect(nov?.totalCents).toBe(1_000);
		expect(dec?.totalCents).toBe(6_000);
	});

	it("counts each part in its envelope and puts what the parts leave in No envelope; a part past the amount is cut back", () => {
		const v = some([
			spend("2026-12-02", 4_200, "Hemlock #groceries:30 #shopping", null, {
				parts: [
					{ envelopeId: "groceries", cents: 3_000 },
					{ envelopeId: "shopping", cents: 1_200 },
				],
			}),
			spend("2026-12-03", 5_000, "Gift card #none", null, {
				parts: [{ envelopeId: "shopping", cents: 3_500 }],
			}),
			spend("2026-12-04", 3_000, "Over", null, {
				parts: [
					{ envelopeId: "shopping", cents: 2_500 },
					{ envelopeId: "groceries", cents: 2_500 },
				],
			}),
			spend("2026-12-05", 1_000, "Old envelope", null, { parts: [{ envelopeId: "gone", cents: 1_000 }] }),
			spend("2026-12-06", 1_000, "Twice", null, {
				parts: [
					{ envelopeId: "eatingout", cents: 400 },
					{ envelopeId: "eatingout", cents: 600 },
				],
			}),
			spend("2026-12-07", 700, "Empty part", null, { parts: [{ envelopeId: "shopping", cents: 0 }] }),
		]);
		const byId = Object.fromEntries(v.byEnvelope.map((r) => [r.id, r.thisCents]));
		expect(byId).toEqual({
			groceries: 3_500,
			shopping: 1_200 + 3_500 + 2_500,
			eatingout: 1_000,
			"no-envelope": 1_500 + 1_000 + 700,
		});
		expect(Object.values(byId).reduce((a, b) => a + b, 0)).toBe(thisMonth(v));
	});

	it("counts a fund's spending and says it is a fund", () => {
		const fund: Envelope = {
			id: "fester",
			name: "Uncle Fester's gift",
			tag: "fester",
			kind: "fund",
			cadence: { kind: "custom", start: d("2026-10-30"), end: d("2027-01-31"), cents: 25_000 },
			private: false,
			createdBy: "morticia",
			builtIn: false,
		};
		const v = some([spend("2026-12-02", 6_400, "Gift #fester", "fester")], {
			envelopes: [...ENVELOPES, fund],
		});
		expect(v.byEnvelope.find((r) => r.id === "fester")).toMatchObject({ kind: "fund", thisCents: 6_400 });
		const custom: Envelope = { ...fund, id: "reunion", kind: "budget" };
		const w = some([spend("2026-12-02", 100, "Gift #reunion", "reunion")], {
			envelopes: [...ENVELOPES, custom],
		});
		expect(w.byEnvelope.find((r) => r.id === "reunion")?.kind).toBe("custom");
	});

	it("names a store from the alias, and merges names whose words match", () => {
		const v = some([
			spend("2026-12-02", 1_000, "GRAVESIDE MKT #4"),
			spend("2026-12-03", 2_000, "Corner Bakery", null),
			spend("2026-12-04", 3_000, "corner  bakery.", null),
		]);
		expect(v.byStore.map((s) => [s.name, s.thisCents, s.count])).toEqual([
			["Corner Bakery", 5_000, 2],
			["Graveside Grocer", 1_000, 1],
		]);
	});

	it("gives a note with no words a store called No name", () => {
		const v = some([spend("2026-12-02", 1_500, "#groceries", "groceries")]);
		expect(v.byStore.find((s) => s.name === "No name")?.thisCents).toBe(1_500);
		// Its key is its own, never an empty string (which a store row's key must not be).
		expect(v.byStore.find((s) => s.name === "No name")?.key).not.toBe("");
	});

	it("does not change what it was given, and gives the same answer twice", () => {
		const entries = [
			spend("2026-11-02", 1_000, "Graveside Grocer"),
			spend("2026-12-02", 2_000, "Graveside Grocer"),
		];
		const before = JSON.stringify(entries);
		const a = view(entries);
		const b = view([...entries].reverse());
		expect(JSON.stringify(entries)).toBe(before);
		expect(b).toEqual(a);
	});
});

describe("this month against last month, like for like", () => {
	const entries = [
		spend("2026-11-03", 10_000, "Graveside Grocer"),
		spend("2026-11-10", 5_000, "Graveside Grocer"),
		spend("2026-11-11", 40_000, "Graveside Grocer"),
		spend("2026-11-30", 1_000, "Graveside Grocer"),
		spend("2026-12-03", 20_000, "Graveside Grocer"),
		spend("2026-12-10", 3_000, "Graveside Grocer"),
	];

	it("sets the 10th against the 10th, with the whole month beside it", () => {
		const { compare } = view(entries, "2026-12-10", { historyStart: d("2026-11-01") });
		expect(compare).toMatchObject({
			available: true,
			dayCount: 10,
			lastDayCount: 10,
			thisCents: 23_000,
			lastLikeForLikeCents: 15_000,
			lastFullCents: 56_000,
			changeCents: 8_000,
			changePercent: 53,
			rangeText: "Dec 1 to 10, against Nov 1 to 10",
			thisMonth: "2026-12",
			lastMonth: "2026-11",
			thisLabel: "December 2026",
			lastLabel: "November 2026",
		});
		expect(compare.gap).toBeUndefined();
	});

	it("on the 1st compares one day with one day", () => {
		const { compare } = view(
			[spend("2026-11-01", 700, "Graveside Grocer"), spend("2026-12-01", 900, "Graveside Grocer")],
			"2026-12-01",
		);
		expect(compare.dayCount).toBe(1);
		expect(compare.lastLikeForLikeCents).toBe(700);
		expect(compare.rangeText).toBe("Dec 1, against Nov 1");
	});

	it("uses the whole of a shorter last month", () => {
		const e = [
			spend("2026-02-05", 100, "Graveside Grocer"),
			spend("2026-02-28", 200, "Graveside Grocer"),
			spend("2026-03-31", 400, "Graveside Grocer"),
		];
		const { compare } = view(e, "2026-03-31", { historyStart: d("2026-01-01") });
		expect(compare).toMatchObject({
			dayCount: 31,
			lastDayCount: 28,
			lastLikeForLikeCents: 300,
			lastFullCents: 300,
		});
		expect(compare.rangeText).toBe("Mar 1 to 31, against Feb 1 to 28");
		const half = view(e, "2026-03-29", { historyStart: d("2026-01-01") }).compare;
		expect(half.lastDayCount).toBe(28);
		const early = view(e, "2026-03-27", { historyStart: d("2026-01-01") }).compare;
		expect(early.lastDayCount).toBe(27);
		expect(early.lastLikeForLikeCents).toBe(100);
	});

	it("reaches back over the new year", () => {
		const e = [spend("2026-12-15", 500, "Graveside Grocer"), spend("2027-01-04", 800, "Graveside Grocer")];
		const { compare } = view(e, "2027-01-05", { historyStart: d("2026-12-01") });
		expect(compare).toMatchObject({
			lastMonth: "2026-12",
			thisMonth: "2027-01",
			lastLikeForLikeCents: 0,
			lastFullCents: 500,
		});
	});

	it("is not available with no earlier month, or one that began part-way", () => {
		const none = view([spend("2026-12-02", 100, "Graveside Grocer")], "2026-12-10", {
			historyStart: d("2026-12-01"),
		});
		expect(none.compare).toMatchObject({
			available: false,
			gap: "no-history",
			changeCents: 0,
			changePercent: null,
		});
		const part = view(
			[spend("2026-11-20", 100, "Graveside Grocer"), spend("2026-12-02", 100, "Graveside Grocer")],
			"2026-12-10",
		);
		expect(part.compare).toMatchObject({
			available: false,
			gap: "last-month-partial",
			lastLikeForLikeCents: 0,
			lastFullCents: 0,
		});
		expect(part.byEnvelope.every((r) => r.lastCents === 0 && r.changeText === "")).toBe(true);
		expect(part.byStore.every((r) => r.changeCents === 0 && r.changePercent === null)).toBe(true);
	});

	it("gives a null percent when last month had nothing on those days", () => {
		const e = [spend("2026-11-20", 100, "Graveside Grocer"), spend("2026-12-02", 400, "Graveside Grocer")];
		const v = view(e, "2026-12-10", { historyStart: d("2026-11-01") });
		expect(v.compare.changePercent).toBeNull();
		expect(v.compare.changeCents).toBe(400);
		expect(v.byEnvelope.at(0)).toMatchObject({
			changePercent: null,
			changeText: "New this month",
			lastFullCents: 100,
		});
	});

	it("lists an envelope that was spent from last month and not yet this month", () => {
		const e = [
			spend("2026-11-03", 3_000, "Hemlock", "shopping"),
			spend("2026-11-04", 9_000, "Graveside Grocer"),
			spend("2026-12-03", 9_500, "Graveside Grocer"),
		];
		const v = view(e, "2026-12-10", { historyStart: d("2026-11-01") });
		expect(v.byEnvelope.map((r) => [r.id, r.thisCents, r.lastCents])).toEqual([
			["groceries", 9_500, 9_000],
			["shopping", 0, 3_000],
		]);
		expect(v.byEnvelope.at(1)).toMatchObject({ changeCents: -3_000, changePercent: -100, sharePercent: 0 });
	});
});

describe("a wider read for the card that shows twelve months", () => {
	// A year of ordinary spending in two envelopes, a store each month.
	const year = Array.from({ length: 12 }, (_, i) => {
		const month = String(((i + 0) % 12) + 1).padStart(2, "0");
		return [
			spend(`2026-${month}-03`, 10_000 + i * 700, "Graveside Grocer"),
			spend(`2026-${month}-05`, 4_000 + i * 150, "Corner Cafe", "eatingout"),
		];
	}).flat();

	it("changes only the months and the trend: every other figure and the sentences are the six-month read's", () => {
		const six = view(year, "2026-12-10", {}, 6);
		const twelve = view(year, "2026-12-10", {}, 12);
		expect(twelve.months).toHaveLength(12);
		expect(six.months).toHaveLength(6);
		expect(twelve.highlights).toEqual(six.highlights);
		expect(twelve.compare).toEqual(six.compare);
		expect(twelve.byEnvelope).toEqual(six.byEnvelope);
		expect(twelve.byStore).toEqual(six.byStore);
		expect(twelve.topStores).toEqual(six.topStores);
		expect(twelve.history.state).toBe(six.history.state);
	});

	it("says the same about an empty history whatever the read", () => {
		const six = view([], "2026-12-10", {}, 6);
		const twelve = view([], "2026-12-10", {}, 12);
		expect(twelve.highlights).toEqual(six.highlights);
	});
});

describe("the months", () => {
	it("lists only months with history, oldest first, this one flagged and counted so far", () => {
		const v = view(
			[spend("2026-10-12", 100, "Graveside Grocer"), spend("2026-12-02", 300, "Graveside Grocer")],
			"2026-12-10",
		);
		expect(v.months.map((m) => [m.month, m.totalCents, m.count, m.current, m.days, m.coverage])).toEqual([
			["2026-10", 100, 1, false, 31, "from-mid-month"],
			["2026-11", 0, 0, false, 30, "full"],
			["2026-12", 300, 1, true, 10, "full"],
		]);
		expect(v.history).toEqual({ state: "ok", firstDay: "2026-10-12", monthCount: 3 });
	});

	it("asks for as many months as it was told to, and ignores spending before them", () => {
		const e = [
			spend("2026-05-02", 100, "Graveside Grocer"),
			spend("2026-11-02", 200, "Graveside Grocer"),
			spend("2026-12-02", 300, "Graveside Grocer"),
		];
		const two = view(e, "2026-12-10", {}, 2);
		expect(two.months.map((m) => m.month)).toEqual(["2026-11", "2026-12"]);
		expect(two.trend.at(0)?.totalCents).toBe(500);
		const six = view(e, "2026-12-10");
		expect(six.months.map((m) => m.month)).toEqual([
			"2026-07",
			"2026-08",
			"2026-09",
			"2026-10",
			"2026-11",
			"2026-12",
		]);
		const twelve = view(e, "2026-12-10", {}, 12);
		expect(twelve.months.at(0)?.month).toBe("2026-05");
		expect(twelve.months).toHaveLength(8);
	});

	it("takes the history start from the input, else the earliest entry", () => {
		const e = [spend("2026-12-02", 300, "Graveside Grocer")];
		expect(view(e, "2026-12-10").history.firstDay).toBe("2026-12-02");
		expect(view(e, "2026-12-10", { historyStart: d("2026-09-15") }).history.firstDay).toBe("2026-09-15");
		expect(view(e, "2026-12-10", { historyStart: d("2026-09-15") }).months).toHaveLength(4);
	});

	it("reads an empty household as empty", () => {
		const v = view([], "2026-12-10");
		expect(v.history).toEqual({ state: "empty", monthCount: 1 });
		expect(v.months).toHaveLength(1);
		expect(v.highlights.map((h) => h.kind)).toEqual(["history-empty"]);
		expect(v.byEnvelope).toEqual([]);
		expect(v.trend).toEqual([]);
	});

	it("reads one month of history as one month", () => {
		const v = view([spend("2026-12-02", 300, "Graveside Grocer")], "2026-12-10");
		expect(v.history.state).toBe("one-month");
		expect(v.highlights.map((h) => h.kind)).toEqual(["history-short", "top-store", "top-envelope"]);
	});
});

describe("the household's own day (daylight saving)", () => {
	const entries = [
		spend("2026-02-28", 2_000, "Graveside Grocer"),
		spend("2026-03-01", 4_000, "Graveside Grocer"),
		spend("2026-03-31", 16_000, "Graveside Grocer"),
		spend("2026-04-01", 32_000, "Graveside Grocer"),
		spend("2026-10-31", 1_100, "Graveside Grocer"),
		spend("2026-11-01", 2_200, "Graveside Grocer"),
		spend("2026-11-30", 8_800, "Graveside Grocer"),
		spend("2026-12-01", 17_600, "Graveside Grocer"),
	];
	const at = (iso: string): InsightsView =>
		buildInsights(input(entries, { historyStart: d("2026-01-01") }), { now: new Date(iso) });

	it("a moment late on the 31st (UTC says April) is still March", () => {
		const v = at("2026-04-01T03:30:00Z");
		expect(v.today).toBe("2026-03-31");
		expect(v.compare).toMatchObject({
			thisMonth: "2026-03",
			dayCount: 31,
			thisCents: 20_000,
			lastMonth: "2026-02",
		});
	});

	it("midnight in the household is the first of April", () => {
		const v = at("2026-04-01T04:00:00Z");
		expect(v.today).toBe("2026-04-01");
		expect(v.compare).toMatchObject({
			thisMonth: "2026-04",
			dayCount: 1,
			thisCents: 32_000,
			lastLikeForLikeCents: 20_000 + 0 - 16_000,
		});
	});

	it("the last minute of February (before the clocks go forward) and the first of March", () => {
		expect(at("2026-03-01T04:59:00Z").today).toBe("2026-02-28");
		expect(at("2026-03-01T05:00:00Z").today).toBe("2026-03-01");
		expect(at("2026-03-01T05:00:00Z").compare.thisCents).toBe(4_000);
	});

	it("both 1:30 on the day the clocks go back are the 1st of November; the last minute of November is the 30th", () => {
		expect(at("2026-11-01T05:30:00Z").today).toBe("2026-11-01");
		expect(at("2026-11-01T06:30:00Z").today).toBe("2026-11-01");
		expect(at("2026-12-01T04:59:00Z").today).toBe("2026-11-30");
		expect(at("2026-12-01T04:59:00Z").compare).toMatchObject({
			dayCount: 30,
			thisCents: 11_000,
			lastDayCount: 30,
			lastLikeForLikeCents: 0,
			lastFullCents: 1_100,
		});
		expect(at("2026-12-01T05:00:00Z").compare).toMatchObject({
			thisMonth: "2026-12",
			dayCount: 1,
			thisCents: 17_600,
		});
	});
});

describe("by store and the top lists", () => {
	const stores = (count: number): ForecastEntry[] =>
		Array.from({ length: count }, (_, i) =>
			spend("2026-12-02", 1_000 + i * 10, `Shop ${String.fromCharCode(65 + i)}`, null),
		);

	it("keeps 12 stores and adds up the rest", () => {
		const e = [
			...stores(15),
			spend("2026-11-02", 500, "Shop A", null),
			spend("2026-11-02", 700, "Shop Z", null),
		];
		const v = view(e, "2026-12-10", { historyStart: d("2026-11-01") });
		expect(v.byStore).toHaveLength(12);
		expect(v.byStore.at(0)?.name).toBe("Shop O");
		expect(v.otherStores).toEqual({ count: 4, thisCents: 1_000 + 1_010 + 1_020, lastCents: 500 + 700 });
		const exactly = view(stores(12), "2026-12-10");
		expect(exactly.otherStores).toBeUndefined();
	});

	it("ranks the top five, biggest first and by name when equal, with their share", () => {
		const e = [
			...stores(2).map((x) => ({ ...x, amountCents: -1_000 })),
			...stores(6)
				.slice(2)
				.map((x) => ({ ...x, amountCents: -3_000 })),
		];
		const v = view(e, "2026-12-10");
		expect(v.topStores.thisMonth.map((s) => s.name)).toEqual([
			"Shop C",
			"Shop D",
			"Shop E",
			"Shop F",
			"Shop A",
		]);
		expect(v.topStores.thisMonth.at(0)).toMatchObject({ cents: 3_000, count: 1, sharePercent: 21 });
	});

	it("adds the last three months for its second list, naming them", () => {
		const e = [
			spend("2026-09-02", 9_000, "Old Shop", null),
			spend("2026-10-02", 1_000, "Shop A", null),
			spend("2026-11-02", 2_000, "Shop B", null),
			spend("2026-12-02", 3_000, "Shop A", null),
		];
		const v = view(e, "2026-12-10");
		expect(v.topStores.lastThreeMonths.map((s) => [s.name, s.cents, s.count, s.sharePercent])).toEqual([
			["Shop A", 4_000, 2, 67],
			["Shop B", 2_000, 1, 33],
		]);
		expect(v.topStores.threeMonthsText).toBe("October, November and December");
		const two = view([spend("2026-12-02", 3_000, "Shop A", null)], "2026-12-10", {
			historyStart: d("2026-11-01"),
		});
		expect(two.topStores.threeMonthsText).toBe("November and December");
		const one = view([spend("2026-12-02", 3_000, "Shop A", null)], "2026-12-10");
		expect(one.topStores.threeMonthsText).toBe("December");
	});

	it("shows each envelope across the months, biggest total first", () => {
		const e = [
			spend("2026-10-02", 1_000, "Hemlock", "shopping"),
			spend("2026-11-02", 2_000, "Hemlock", "shopping"),
			spend("2026-11-03", 5_000, "Graveside Grocer"),
			spend("2026-12-02", 700, "Graveside Grocer"),
		];
		const v = view(e, "2026-12-10");
		expect(v.trend.map((t) => [t.id, t.cents, t.totalCents])).toEqual([
			["groceries", [0, 5_000, 700], 5_700],
			["shopping", [1_000, 2_000, 0], 3_000],
		]);
	});
});

describe("private things keep their amount and lose their name (MR-056, MR-113)", () => {
	const hidden: Envelope = {
		id: "private-1",
		name: "Private",
		tag: "private-1",
		kind: "budget",
		cadence: { kind: "custom", start: d("2026-11-01"), end: d("2026-12-31"), cents: 40_000 },
		private: true,
		createdBy: "morticia",
		builtIn: false,
	};
	const mine: Envelope = {
		...hidden,
		id: "trains",
		name: "Gomez's train set",
		tag: "trains",
		createdBy: "gomez",
	};

	it("shows another person's private envelope as Private, with its amount, and never names its store", () => {
		const e = [
			spend("2026-11-02", 2_000, "Graveside Grocer"),
			spend("2026-12-02", 16_000, "Secret Admirer Boutique", "private-1"),
			spend("2026-12-03", 1_000, "Graveside Grocer"),
		];
		const v = view(e, "2026-12-10", { envelopes: [...ENVELOPES, hidden] });
		expect(v.byEnvelope.at(0)).toMatchObject({
			id: "private-1",
			name: "Private",
			hidden: true,
			thisCents: 16_000,
		});
		expect(v.byStore.at(0)).toMatchObject({ name: "Private purchases", hidden: true, thisCents: 16_000 });
		expect(v.topStores.thisMonth.map((s) => s.name)).toEqual(["Graveside Grocer"]);
		expect(v.trend.at(0)).toMatchObject({ name: "Private", hidden: true });
		expect(JSON.stringify(v)).not.toMatch(/Secret|Admirer|Boutique|Morticia/);
		expect(v.highlights.map((h) => h.text).join(" ")).not.toMatch(/Private\b(?! purchases)/);
	});

	it("withholds the name of a store whose alias belongs to another person's private envelope, even on a charge with no envelope", () => {
		const aliases = [{ match: "Secret", merchant: "Secret Admirer Boutique", envelopeId: "private-1" }];
		const e = [spend("2026-12-02", 7_000, "Secret Admirer Boutique", null)];
		const v = view(e, "2026-12-10", { envelopes: [...ENVELOPES, hidden], aliases });
		expect(v.byStore.map((s) => [s.name, s.hidden, s.thisCents])).toEqual([
			["Private purchases", true, 7_000],
		]);
		expect(v.byEnvelope.at(0)).toMatchObject({ name: "No envelope", thisCents: 7_000 });
		expect(JSON.stringify(v)).not.toMatch(/Secret|Admirer|Boutique/);
		// The person who made the envelope reads the alias's name.
		const mineToo = view(e, "2026-12-10", {
			viewerId: "morticia",
			envelopes: [...ENVELOPES, hidden],
			aliases,
		});
		expect(mineToo.byStore.at(0)).toMatchObject({ name: "Secret Admirer Boutique", hidden: false });
	});

	it("names an envelope to the person who made it", () => {
		const v = view([spend("2026-12-02", 16_000, "Model Rail Emporium", "trains")], "2026-12-10", {
			envelopes: [...ENVELOPES, mine],
		});
		expect(v.byEnvelope.at(0)).toMatchObject({ name: "Gomez's train set", hidden: false });
		expect(v.byStore.at(0)?.name).toBe("Model Rail Emporium");
	});

	it("hides the name of a purchase someone else ticked Private, but not one the viewer ticked", () => {
		// The note is a real name, so only the fact (ticked Private by morticia) can hide it from gomez.
		const theirs = spend("2026-12-02", 9_000, "Hush Hush Gifts", "eatingout");
		const ownNote = spend("2026-12-03", 4_000, "Cinema night", "eatingout");
		const facts: LedgerEntryFacts[] = [
			{ entryId: theirs.id, source: "typed", confirmed: false, privateBy: "morticia" },
			{ entryId: ownNote.id, source: "typed", confirmed: false, privateBy: "gomez" },
		];
		const v = view([theirs, ownNote], "2026-12-10", { entryFacts: facts });
		expect(v.byStore.map((s) => [s.name, s.hidden, s.thisCents])).toEqual([
			["Private purchases", true, 9_000],
			["Cinema night", false, 4_000],
		]);
		expect(JSON.stringify(v)).not.toContain("Hush");
		// An unflagged note that already reads "Private transaction" (withheld by the server) is hidden too.
		const bare = view([spend("2026-12-02", 100, "Private transaction", "eatingout")]);
		expect(bare.byStore.at(0)).toMatchObject({ hidden: true });
	});
});

const kinds = (v: InsightsView): string[] => v.highlights.map((h) => h.kind);

describe("private purchases in the top lists", () => {
	const theirs = (date: string, cents: number): ForecastEntry =>
		spend(date, cents, "Private transaction", "eatingout");
	const flagged = (entries: readonly ForecastEntry[]): LedgerEntryFacts[] =>
		entries.map((e) => ({ entryId: e.id, source: "typed", confirmed: false, privateBy: "morticia" }));

	it("counts what private purchases came to beside the lists, without naming one", () => {
		const secret = [theirs("2026-11-20", 3_000), theirs("2026-12-02", 4_000), theirs("2026-12-03", 500)];
		const e = [...secret, spend("2026-12-04", 9_000, "Graveside Grocer")];
		const v = view(e, "2026-12-10", { entryFacts: flagged(secret) });
		expect(v.topStores.privateThisCents).toBe(4_500);
		expect(v.topStores.privateLastThreeCents).toBe(7_500);
		expect(v.topStores.thisMonth.map((s) => s.name)).toEqual(["Graveside Grocer"]);
		expect(v.topStores.lastThreeMonths.map((s) => s.name)).toEqual(["Graveside Grocer"]);
	});

	it("is 0 when nothing private was spent", () => {
		const v = view([spend("2026-12-04", 9_000, "Graveside Grocer")]);
		expect(v.topStores.privateThisCents).toBe(0);
		expect(v.topStores.privateLastThreeCents).toBe(0);
	});

	it("does not say where the most went when private purchases took more than the top named store", () => {
		const secret = [theirs("2026-12-02", 4_000), theirs("2026-12-03", 5_001)];
		const e = [...secret, spend("2026-12-04", 9_000, "Graveside Grocer")];
		const v = view(e, "2026-12-10", { entryFacts: flagged(secret) });
		expect(kinds(v)).not.toContain("top-store");
	});

	it("still says it when private purchases took the same or less", () => {
		const secret = [theirs("2026-12-02", 4_000), theirs("2026-12-03", 5_000)];
		const e = [...secret, spend("2026-12-04", 9_000, "Graveside Grocer")];
		const v = view(e, "2026-12-10", { entryFacts: flagged(secret) });
		expect(kinds(v)).toContain("top-store");
	});
});

describe("the sentences", () => {
	it("says how this month compares, the envelope that rose most and where it came from", () => {
		const e = [
			spend("2026-11-03", 10_000, "Graveside Grocer"),
			spend("2026-11-05", 5_000, "Corner Bakery"),
			spend("2026-12-03", 10_000, "Graveside Grocer"),
			spend("2026-12-04", 11_000, "Cellar Market"),
			spend("2026-12-05", 5_000, "Corner Bakery"),
		];
		const v = view(e, "2026-12-10", { historyStart: d("2026-11-01") });
		const [first, second] = v.highlights;
		expect(first).toMatchObject({
			kind: "month-vs-last",
			text: "You have spent $260.00 so far this month, 73% more than the same days last month ($150.00).",
			facts: { thisCents: 26_000, lastCents: 15_000, changeCents: 11_000, changePercent: 73, dayCount: 10 },
		});
		expect(second).toMatchObject({
			kind: "envelope-up",
			text: "Groceries is up $110.00 (73%) on last month, mostly from Cellar Market.",
			facts: {
				envelope: "Groceries",
				changeCents: 11_000,
				changePercent: 73,
				thisCents: 26_000,
				lastCents: 15_000,
				store: "Cellar Market",
			},
		});
	});

	it("does not say 'mostly' below 60 percent, and says it at exactly 60", () => {
		const base = [
			spend("2026-11-03", 10_000, "Graveside Grocer"),
			spend("2026-12-03", 10_000, "Graveside Grocer"),
		];
		const at59 = view(
			[...base, spend("2026-12-04", 5_900, "Cellar Market"), spend("2026-12-05", 4_100, "Corner Bakery")],
			"2026-12-10",
			{ historyStart: d("2026-11-01") },
		);
		expect(at59.highlights.find((h) => h.kind === "envelope-up")?.text).toBe(
			"Groceries is up $100.00 (100%) on last month.",
		);
		const at60 = view(
			[...base, spend("2026-12-04", 6_000, "Cellar Market"), spend("2026-12-05", 4_000, "Corner Bakery")],
			"2026-12-10",
			{ historyStart: d("2026-11-01") },
		);
		expect(at60.highlights.find((h) => h.kind === "envelope-up")?.text).toBe(
			"Groceries is up $100.00 (100%) on last month, mostly from Cellar Market.",
		);
	});

	it("says the envelope that fell most, without a store", () => {
		const e = [
			spend("2026-11-03", 10_000, "Corner Bakery", "eatingout"),
			spend("2026-11-04", 10_000, "Graveside Grocer"),
			spend("2026-12-03", 4_000, "Corner Bakery", "eatingout"),
			spend("2026-12-04", 10_000, "Graveside Grocer"),
		];
		const v = view(e, "2026-12-10", { historyStart: d("2026-11-01") });
		expect(v.highlights.find((h) => h.kind === "envelope-down")).toMatchObject({
			text: "Eating out is down $60.00 (60%) on last month.",
			facts: { envelope: "Eating out", changeCents: -6_000, changePercent: -60 },
		});
		expect(kinds(v)).not.toContain("envelope-up");
	});

	it("leaves out a small or slight move", () => {
		const small = view(
			[spend("2026-11-03", 1_000, "Graveside Grocer"), spend("2026-12-03", 1_999, "Graveside Grocer")],
			"2026-12-10",
			{ historyStart: d("2026-11-01") },
		);
		expect(kinds(small)).not.toContain("envelope-up");
		const edge = view(
			[spend("2026-11-03", 1_000, "Graveside Grocer"), spend("2026-12-03", 2_000, "Graveside Grocer")],
			"2026-12-10",
			{ historyStart: d("2026-11-01") },
		);
		expect(kinds(edge)).toContain("envelope-up");
		const slight = view(
			[spend("2026-11-03", 100_000, "Graveside Grocer"), spend("2026-12-03", 109_000, "Graveside Grocer")],
			"2026-12-10",
			{ historyStart: d("2026-11-01") },
		);
		expect(kinds(slight)).not.toContain("envelope-up");
		const tenPercent = view(
			[spend("2026-11-03", 100_000, "Graveside Grocer"), spend("2026-12-03", 110_000, "Graveside Grocer")],
			"2026-12-10",
			{ historyStart: d("2026-11-01") },
		);
		expect(kinds(tenPercent)).toContain("envelope-up");
	});

	it("says nothing about an envelope with no spending last month, or about No envelope", () => {
		const v = view(
			[
				spend("2026-11-03", 10_000, "Graveside Grocer"),
				spend("2026-12-03", 10_000, "Graveside Grocer"),
				spend("2026-12-04", 90_000, "Hemlock", "shopping"),
				spend("2026-11-04", 1_000, "Odd job", null),
				spend("2026-12-04", 80_000, "Odd job", null),
			],
			"2026-12-10",
			{ historyStart: d("2026-11-01") },
		);
		expect(kinds(v)).not.toContain("envelope-up");
	});

	it("says the same thing as last month in words, and when nothing was spent then", () => {
		const same = view(
			[spend("2026-11-03", 1_000, "Graveside Grocer"), spend("2026-12-03", 1_000, "Graveside Grocer")],
			"2026-12-10",
			{ historyStart: d("2026-11-01") },
		);
		expect(same.highlights.at(0)?.text).toBe(
			"You have spent $10.00 so far this month, the same as on the same days last month.",
		);
		const fresh = view(
			[spend("2026-11-20", 1_000, "Graveside Grocer"), spend("2026-12-03", 2_500, "Graveside Grocer")],
			"2026-12-10",
			{ historyStart: d("2026-11-01") },
		);
		expect(fresh.highlights.at(0)?.text).toBe(
			"You have spent $25.00 so far this month. Nothing was spent on the same days last month.",
		);
		const less = view(
			[spend("2026-11-03", 4_000, "Graveside Grocer"), spend("2026-12-03", 3_000, "Graveside Grocer")],
			"2026-12-10",
			{ historyStart: d("2026-11-01") },
		);
		expect(less.highlights.at(0)?.text).toBe(
			"You have spent $30.00 so far this month, 25% less than the same days last month ($40.00).",
		);
	});

	it("says a quiet month is quiet", () => {
		const v = view([spend("2026-11-03", 4_000, "Graveside Grocer")], "2026-12-10", {
			historyStart: d("2026-11-01"),
		});
		expect(kinds(v)).toEqual(["quiet-month"]);
		expect(v.highlights.at(0)?.text).toBe("Nothing has been spent yet this month.");
	});

	it("words the top store and envelope, singular and plural, and the average of full months", () => {
		const e = [
			spend("2026-09-03", 10_001, "Graveside Grocer"),
			spend("2026-10-03", 10_000, "Graveside Grocer"),
			spend("2026-11-03", 10_000, "Graveside Grocer"),
			spend("2026-11-04", 5_000, "Graveside Grocer"),
			spend("2026-12-03", 2_000, "Graveside Grocer"),
			spend("2026-12-04", 3_000, "Graveside Grocer"),
		];
		const v = view(e, "2026-12-10");
		const texts = Object.fromEntries(v.highlights.map((h) => [h.kind, h.text]));
		expect(texts["top-store"]).toBe(
			"Graveside Grocer is where the most went this month: $50.00 in 2 purchases, 100% of everything spent.",
		);
		expect(texts["top-envelope"]).toBe(
			"Groceries took the most this month: $50.00, 100% of everything spent.",
		);
		expect(v.highlights).toHaveLength(5);
		expect(kinds(v)).toEqual([
			"month-vs-last",
			"envelope-down",
			"top-store",
			"top-envelope",
			"monthly-average",
		]);
		const average = view(
			[
				spend("2026-09-03", 10_001, "Graveside Grocer"),
				spend("2026-10-03", 10_000, "Graveside Grocer"),
				spend("2026-12-03", 100, "Graveside Grocer"),
			],
			"2026-12-10",
			{ historyStart: d("2026-09-01") },
		);
		expect(average.highlights.at(-1)).toMatchObject({
			kind: "monthly-average",
			text: "Over the last 3 full months you spent about $66.67 a month.",
			facts: { months: 3, averageCents: 6_667 },
		});
		expect(average.highlights.find((h) => h.kind === "top-store")?.text).toContain("$1.00 in 1 purchase,");
		// The average is rounded to the nearest cent (half up), not cut: $100.00 + $100.01 + $100.01 over 3 is $100.0066...
		const rounded = view(
			[
				spend("2026-09-03", 10_000, "Graveside Grocer"),
				spend("2026-10-03", 10_001, "Graveside Grocer"),
				spend("2026-11-03", 10_001, "Graveside Grocer"),
				spend("2026-12-03", 100, "Graveside Grocer"),
			],
			"2026-12-10",
			{ historyStart: d("2026-09-01") },
		);
		expect(rounded.highlights.at(-1)?.facts).toEqual({ months: 3, averageCents: 10_001 });
		// And a half rounds up: two months of $100.00 and $100.01.
		const half = view(
			[
				spend("2026-10-03", 10_000, "Graveside Grocer"),
				spend("2026-11-03", 10_001, "Graveside Grocer"),
				spend("2026-12-03", 100, "Graveside Grocer"),
			],
			"2026-12-10",
			{ historyStart: d("2026-10-01") },
		);
		expect(half.highlights.at(-1)?.facts).toEqual({ months: 2, averageCents: 10_001 });
	});

	it("has no average from fewer than two full months, or from a month that began part-way", () => {
		const one = view(
			[spend("2026-11-03", 10_000, "Graveside Grocer"), spend("2026-12-03", 100, "Graveside Grocer")],
			"2026-12-10",
			{ historyStart: d("2026-11-01") },
		);
		expect(kinds(one)).not.toContain("monthly-average");
		const part = view(
			[
				spend("2026-10-20", 10_000, "Graveside Grocer"),
				spend("2026-11-03", 10_000, "Graveside Grocer"),
				spend("2026-12-03", 100, "Graveside Grocer"),
			],
			"2026-12-10",
		);
		expect(kinds(part)).not.toContain("monthly-average");
	});

	it("never says more than five, and the facts sit beside every sentence", () => {
		const e = [
			spend("2026-09-03", 10_000, "Graveside Grocer"),
			spend("2026-10-03", 10_000, "Graveside Grocer"),
			spend("2026-11-03", 10_000, "Graveside Grocer"),
			spend("2026-11-03", 10_000, "Corner Bakery", "eatingout"),
			spend("2026-12-03", 20_000, "Graveside Grocer"),
			spend("2026-12-03", 1_000, "Corner Bakery", "eatingout"),
		];
		const v = view(e, "2026-12-10");
		expect(v.highlights.length).toBeLessThanOrEqual(5);
		expect(kinds(v)).toEqual(["month-vs-last", "envelope-up", "envelope-down", "top-store", "top-envelope"]);
		for (const h of v.highlights) expect(Object.keys(h.facts).length).toBeGreaterThan(0);
	});

	it("tells a partial month's history honestly and still says where the money went", () => {
		const v = view(
			[spend("2026-11-20", 100, "Graveside Grocer"), spend("2026-12-03", 200, "Graveside Grocer")],
			"2026-12-10",
		);
		expect(kinds(v)).toEqual(["history-short", "top-store", "top-envelope"]);
		expect(v.highlights.at(0)?.text).toContain("started part-way through it");
		const one = view([spend("2026-12-03", 200, "Graveside Grocer")], "2026-12-10");
		expect(one.highlights.at(0)?.text).toContain("only this month on record");
		expect(view([], "2026-12-10", {}, 3).highlights.at(0)?.text).toBe(
			"Nothing has been spent in the last 3 months, so there is nothing to show yet.",
		);
	});

	it("does not call a private envelope by its name, nor name a private store behind a rise", () => {
		const hidden: Envelope = {
			id: "private-1",
			name: "Private",
			tag: "private-1",
			kind: "budget",
			cadence: { kind: "custom", start: d("2026-11-01"), end: d("2026-12-31"), cents: 40_000 },
			private: true,
			createdBy: "morticia",
			builtIn: false,
		};
		const e = [
			spend("2026-11-03", 10_000, "Secret", "private-1"),
			spend("2026-12-03", 30_000, "Secret", "private-1"),
		];
		const v = view(e, "2026-12-10", { envelopes: [...ENVELOPES, hidden], historyStart: d("2026-11-01") });
		const text = v.highlights.map((h) => h.text);
		expect(text).toContain(
			"A private envelope is up $200.00 (200%) on last month, mostly from private purchases.",
		);
		expect(text).toContain("A private envelope took the most this month: $300.00, 100% of everything spent.");
		expect(v.highlights.find((h) => h.kind === "envelope-up")?.facts).toMatchObject({
			envelope: null,
			store: null,
		});
		expect(kinds(v)).not.toContain("top-store");
	});
});

describe("the small edges", () => {
	const ID = (id: string, e: ForecastEntry): ForecastEntry => ({ ...e, id });

	it("orders text, equal text and all", () => {
		expect([compareText("a", "b"), compareText("b", "a"), compareText("a", "a")]).toEqual([-1, 1, 0]);
	});

	it("percent edges: one cent of base, and one cent of change", () => {
		expect(wholePercent(1, 1)).toBe(100);
		expect(changePercentOf(5, 1)).toBe(500);
		expect(changeText(101, 100)).toBe("Up $0.01 (1%) on last month");
	});

	it("names a store from the first entry in day-then-id order, whatever order they come in", () => {
		const late = ID("b2", spend("2026-12-02", 1_000, "Corner Bakery", null));
		const early = ID("a1", spend("2026-12-02", 2_000, "corner bakery", null));
		const sooner = ID("z9", spend("2026-12-01", 3_000, "CORNER BAKERY", null));
		expect(view([late, early]).byStore.at(0)?.name).toBe("corner bakery");
		expect(view([early, late]).byStore.at(0)?.name).toBe("corner bakery");
		expect(view([late, early, sooner]).byStore.at(0)?.name).toBe("CORNER BAKERY");
	});

	it("counts a one-cent part and a one-cent leftover, and makes no row for a part of nothing", () => {
		const v = view([
			spend("2026-12-02", 100, "Odd", null, { parts: [{ envelopeId: "groceries", cents: 1 }] }),
			spend("2026-12-03", 51, "Even", null, {
				parts: [
					{ envelopeId: "shopping", cents: 50 },
					{ envelopeId: "eatingout", cents: 0 },
				],
			}),
		]);
		expect(v.byEnvelope.map((r) => [r.id, r.thisCents]).sort()).toEqual([
			["groceries", 1],
			["no-envelope", 99 + 1],
			["shopping", 50],
		]);
	});

	it("writes a range of two days as two days", () => {
		const v = view(
			[spend("2026-11-01", 100, "Graveside Grocer"), spend("2026-12-01", 100, "Graveside Grocer")],
			"2026-12-02",
			{
				historyStart: d("2026-11-01"),
			},
		);
		expect(v.compare.rangeText).toBe("Dec 1 to 2, against Nov 1 to 2");
	});

	it("a month with one cent in it still has its sentences, and an envelope with one cent last month can rise", () => {
		const one = view(
			[spend("2026-11-03", 5, "Graveside Grocer"), spend("2026-12-03", 1, "Graveside Grocer")],
			"2026-12-10",
			{
				historyStart: d("2026-11-01"),
			},
		);
		expect(one.highlights.map((h) => h.kind)).toEqual(["month-vs-last", "top-store", "top-envelope"]);
		const tiny = view(
			[spend("2026-11-03", 1, "Graveside Grocer"), spend("2026-12-03", 5_000, "Graveside Grocer")],
			"2026-12-10",
			{
				historyStart: d("2026-11-01"),
			},
		);
		expect(tiny.highlights.find((h) => h.kind === "envelope-up")?.text).toContain("Groceries is up $49.99");
	});

	it("says a quiet month's fact", () => {
		const v = view([spend("2026-11-03", 400, "Graveside Grocer")], "2026-12-10", {
			historyStart: d("2026-11-01"),
		});
		expect(v.highlights.at(0)?.facts).toEqual({ thisCents: 0 });
	});

	it("draws a tie by last month, then by name (A before B whatever the order given)", () => {
		const e = [
			spend("2026-11-03", 500, "Zed Shop", "shopping"),
			spend("2026-11-03", 900, "Yak Shop", "eatingout"),
			spend("2026-11-03", 100, "Cat Shop", "groceries"),
			spend("2026-12-03", 2_000, "Zed Shop", "shopping"),
			spend("2026-12-03", 2_000, "Yak Shop", "eatingout"),
			spend("2026-12-03", 2_000, "Cat Shop", "groceries"),
			spend("2026-12-04", 2_000, "Bee Shop", "groceries"),
			spend("2026-12-04", 2_000, "Ant Shop", "groceries"),
		];
		const v = view([...e].reverse(), "2026-12-10", { historyStart: d("2026-11-01") });
		// Same this-month total: the one with more last month first; Groceries (this 6,000 or more) leads.
		expect(v.byEnvelope.map((r) => r.name)).toEqual(["Groceries", "Eating out", "Shopping"]);
		expect(v.byStore.map((s) => s.name)).toEqual([
			"Yak Shop",
			"Zed Shop",
			"Cat Shop",
			"Ant Shop",
			"Bee Shop",
		]);
		expect(v.topStores.thisMonth.map((s) => s.name)).toEqual([
			"Ant Shop",
			"Bee Shop",
			"Cat Shop",
			"Yak Shop",
			"Zed Shop",
		]);
	});

	it("draws a tie in the trend by name", () => {
		const e = [
			spend("2026-12-02", 100, "A", "shopping"),
			spend("2026-12-02", 100, "B", "eatingout"),
			spend("2026-12-02", 100, "C", "groceries"),
		];
		expect(view(e).trend.map((t) => t.name)).toEqual(["Eating out", "Groceries", "Shopping"]);
	});

	it("names the envelope that moved most, and by name when two moved the same", () => {
		const e = [
			spend("2026-11-03", 10_000, "A", "shopping"),
			spend("2026-11-03", 10_000, "B", "eatingout"),
			spend("2026-12-03", 15_000, "A", "shopping"),
			spend("2026-12-03", 15_000, "B", "eatingout"),
		];
		const v = view([...e].reverse(), "2026-12-10", { historyStart: d("2026-11-01") });
		expect(v.highlights.find((h) => h.kind === "envelope-up")?.facts["envelope"]).toBe("Eating out");
		const down = [
			spend("2026-11-03", 20_000, "A", "shopping"),
			spend("2026-11-03", 20_000, "B", "eatingout"),
			spend("2026-12-03", 15_000, "A", "shopping"),
			spend("2026-12-03", 15_000, "B", "eatingout"),
		];
		const w = view([...down].reverse(), "2026-12-10", { historyStart: d("2026-11-01") });
		expect(w.highlights.find((h) => h.kind === "envelope-down")?.facts["envelope"]).toBe("Eating out");
	});

	it("names the envelope with the biggest move, not the first by name", () => {
		const e = [
			spend("2026-11-03", 10_000, "A", "shopping"),
			spend("2026-11-03", 10_000, "B", "eatingout"),
			spend("2026-12-03", 16_000, "A", "shopping"),
			spend("2026-12-03", 12_000, "B", "eatingout"),
		];
		const v = view(e, "2026-12-10", { historyStart: d("2026-11-01") });
		expect(v.highlights.find((h) => h.kind === "envelope-up")?.facts["envelope"]).toBe("Shopping");
		const down = [
			spend("2026-11-03", 20_000, "A", "shopping"),
			spend("2026-11-03", 20_000, "B", "eatingout"),
			spend("2026-12-03", 5_000, "A", "shopping"),
			spend("2026-12-03", 15_000, "B", "eatingout"),
		];
		const w = view(down, "2026-12-10", { historyStart: d("2026-11-01") });
		expect(w.highlights.find((h) => h.kind === "envelope-down")?.facts["envelope"]).toBe("Shopping");
	});

	it("is 'mostly' from a store only from 60 percent of the rise, counting cents exactly", () => {
		const run = (leadCents: number, otherCents: number, offset: number): string | undefined => {
			const e = [
				spend("2026-11-03", 10_000, "Graveside Grocer"),
				spend("2026-12-03", 10_000, "Graveside Grocer"),
				spend("2026-12-04", leadCents, "Cellar Market"),
				spend("2026-12-05", otherCents, "Corner Bakery"),
				spend("2026-11-04", offset, "Corner Bakery"),
				spend("2026-12-06", offset, "Corner Bakery"),
			];
			return view(e, "2026-12-10", { historyStart: d("2026-11-01") }).highlights.find(
				(h) => h.kind === "envelope-up",
			)?.text;
		};
		expect(run(5_999, 4_001, 0)).toBe("Groceries is up $100.00 (100%) on last month.");
		expect(run(6_000, 4_000, 0)).toBe(
			"Groceries is up $100.00 (100%) on last month, mostly from Cellar Market.",
		);
	});

	it("when two stores tie for the rise it names the first by name", () => {
		const e = [
			spend("2026-11-03", 10_000, "Graveside Grocer"),
			spend("2026-11-04", 6_000, "Cellar Market"),
			spend("2026-12-03", 4_000, "Graveside Grocer"),
			spend("2026-12-04", 8_000, "Cellar Market"),
			spend("2026-12-05", 8_000, "Bakery Row"),
			spend("2026-12-06", 8_000, "Another Place"),
		];
		const text = view([...e].reverse(), "2026-12-10", { historyStart: d("2026-11-01") }).highlights.find(
			(h) => h.kind === "envelope-up",
		)?.text;
		expect(text).toBe("Groceries is up $120.00 (75%) on last month, mostly from Another Place.");
	});
});

describe("review fixes: nothing about another person's envelope but its amount, and sentences that match their figures", () => {
	const hiddenFund: Envelope = {
		id: "private-1",
		name: "Private",
		tag: "private-1",
		kind: "fund",
		cadence: { kind: "custom", start: d("2026-11-01"), end: d("2027-12-31"), cents: 40_000 },
		private: true,
		createdBy: "morticia",
		builtIn: false,
	};
	const ownFund: Envelope = { ...hiddenFund, id: "gift", name: "Gift fund", tag: "gift", createdBy: "gomez" };

	it("does not say another person's private envelope is a fund (or weekly, or custom): only that it is one", () => {
		const e = [
			spend("2026-11-02", 2_000, "Graveside Grocer"),
			spend("2026-12-02", 16_000, "Secret Admirer Boutique", "private-1"),
		];
		const v = view(e, "2026-12-10", { envelopes: [...ENVELOPES, hiddenFund], historyStart: d("2026-11-01") });
		expect(v.byEnvelope.find((r) => r.id === "private-1")).toMatchObject({ hidden: true, kind: "none" });
		expect(v.trend.find((r) => r.id === "private-1")).toMatchObject({ hidden: true, kind: "none" });
	});

	it("still says a fund the viewer made is a fund", () => {
		const e = [spend("2026-12-02", 16_000, "Corner Bakery", "gift")];
		const v = view(e, "2026-12-10", { envelopes: [...ENVELOPES, ownFund] });
		expect(v.byEnvelope.at(0)).toMatchObject({ name: "Gift fund", hidden: false, kind: "fund" });
	});

	it("says 'mostly from private purchases' (they are pooled, so it can't say one) when a hidden store leads the rise", () => {
		const e = [
			spend("2026-11-03", 10_000, "Secret", "private-1"),
			spend("2026-12-03", 15_000, "Secret", "private-1"),
			spend("2026-12-04", 15_000, "Secret", "private-1"),
		];
		const v = view(e, "2026-12-10", { envelopes: [...ENVELOPES, hiddenFund], historyStart: d("2026-11-01") });
		expect(v.highlights.find((h) => h.kind === "envelope-up")?.text).toBe(
			"A private envelope is up $200.00 (200%) on last month, mostly from private purchases.",
		);
	});

	it("does not say '0% more' for a change too small to round to a percent", () => {
		const e = [
			spend("2026-11-03", 10_000, "Graveside Grocer"),
			spend("2026-12-03", 10_001, "Graveside Grocer"),
		];
		const v = view(e, "2026-12-10", { historyStart: d("2026-11-01") });
		expect(v.compare.changePercent).toBe(0);
		expect(v.highlights.find((h) => h.kind === "month-vs-last")?.text).toBe(
			"You have spent $100.01 so far this month, about the same as on the same days last month ($100.00).",
		);
		const less = [
			spend("2026-11-03", 10_001, "Graveside Grocer"),
			spend("2026-12-03", 10_000, "Graveside Grocer"),
		];
		expect(
			view(less, "2026-12-10", { historyStart: d("2026-11-01") }).highlights.find(
				(h) => h.kind === "month-vs-last",
			)?.text,
		).toBe(
			"You have spent $100.00 so far this month, about the same as on the same days last month ($100.01).",
		);
	});

	it("does not call 'No name' the place where the most went", () => {
		const e = [spend("2026-12-03", 9_000, ""), spend("2026-12-04", 1_000, "Graveside Grocer")];
		const v = view(e, "2026-12-10", { historyStart: d("2026-11-01") });
		expect(v.topStores.thisMonth.at(0)?.name).toBe("No name");
		expect(kinds(v)).not.toContain("top-store");
		const named = [spend("2026-12-03", 1_000, ""), spend("2026-12-04", 9_000, "Graveside Grocer")];
		expect(kinds(view(named, "2026-12-10", { historyStart: d("2026-11-01") }))).toContain("top-store");
	});
});
