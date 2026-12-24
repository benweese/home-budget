import { describe, expect, it } from "vitest";
import {
	buildYearReview,
	hoursText,
	parseIsoDate,
	runwayTenthsAtPace,
	weeksText,
	yearlyCentsOf,
	yearReviewYears,
	type Envelope,
	type ForecastEntry,
	type ForecastRecurring,
	type LedgerEntryFacts,
	type YearInsight,
	type YearReviewInput,
	type YearReviewView,
} from "../src/index.ts";
import { yearReviewViewSchema } from "../src/wire.ts";

const d = parseIsoDate;
const ZONE = "America/New_York";
const NOON = (day: string): Date => new Date(`${day}T17:00:00Z`);

const weekly = (id: string, name: string, cents = 10_000): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: d("2024-01-01"), cents }] },
	private: false,
	createdBy: "gomez",
	builtIn: true,
});
const ENVELOPES: readonly Envelope[] = [
	weekly("groceries", "Groceries"),
	weekly("shopping", "Shopping", 5_000),
	weekly("eatingout", "Eating out", 4_000),
];

const WORDS = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ"],
	transferWords: ["transfer"],
};

let counter = 0;
const spend = (
	date: string,
	cents: number,
	note: string,
	envelopeId: string | null = "groceries",
	extra: Partial<ForecastEntry> = {},
): ForecastEntry => ({
	id: `y${String((counter += 1))}`,
	date: d(date),
	amountCents: -cents,
	status: "posted",
	note,
	parts: envelopeId === null ? [] : [{ envelopeId, cents }],
	...extra,
});

const PAY: ForecastRecurring = {
	id: "pay",
	name: "Gallery pay",
	amountCents: 300_000,
	schedule: { unit: "month", every: 1, day: 15, start: d("2024-01-01"), shift: "none" },
	paycheck: "paycheck",
	kind: "income",
};
const pay = (date: string, cents: number): ForecastEntry => ({
	id: `y${String((counter += 1))}`,
	date: d(date),
	amountCents: cents,
	status: "posted",
	note: "Gallery pay",
	parts: [],
	recurring: { itemId: "pay", scheduled: d(date) },
});

const input = (entries: readonly ForecastEntry[], extra: Partial<YearReviewInput> = {}): YearReviewInput => ({
	viewerId: "gomez",
	timeZone: ZONE,
	envelopes: ENVELOPES,
	entries,
	entryFacts: [],
	aliases: [{ match: "Graveside", merchant: "Graveside Grocer", envelopeId: "groceries" }],
	movements: [
		{ match: "to trust", moneyOut: "hobby transfer" },
		{ match: "to savings", moneyOut: "savings out", moneyIn: "savings in" },
	],
	words: WORDS,
	recurring: [PAY],
	...extra,
});

const view = (
	entries: readonly ForecastEntry[],
	now = "2026-12-10",
	extra: Partial<YearReviewInput> = {},
	year?: number,
): YearReviewView =>
	buildYearReview(input(entries, extra), { now: NOON(now), ...(year === undefined ? {} : { year }) });

const insight = <Id extends YearInsight["id"]>(
	v: YearReviewView,
	id: Id,
): Extract<YearInsight, { id: Id }> => {
	const found = v.insights.find((i): i is Extract<YearInsight, { id: Id }> => i.id === id);
	if (found === undefined) throw new Error(`no ${id}`);
	return found;
};

/** One purchase of `cents` on the Monday of each of `count` weeks from `first`, at Graveside. */
const weekly7 = (first: string, count: number, cents: number, envelopeId = "groceries"): ForecastEntry[] =>
	Array.from({ length: count }, (_, i) => {
		const date = new Date(`${first}T00:00:00Z`);
		date.setUTCDate(date.getUTCDate() + i * 7);
		return spend(date.toISOString().slice(0, 10), cents, "Graveside", envelopeId);
	});

describe("the average month", () => {
	const entries = [spend("2026-11-20", 20_000, "Graveside"), spend("2026-12-02", 7_600, "Graveside")];
	it("is the total at the period's own pace, rounded half up, from 28 days covered", () => {
		// Nov 13 to Dec 10 is 28 days: 27,600 * 365 / (12 * 28) = 29,982.1
		const month = view(entries, "2026-12-10", { historyStart: d("2026-11-13") });
		expect(month.history.daysCovered).toBe(28);
		expect(month.perMonthCents).toBe(29_982);
		// 31 days: 27,600 * 365 / 372 = 27,080.6
		expect(view(entries, "2026-12-10", { historyStart: d("2026-11-10") }).perMonthCents).toBe(27_081);
	});

	it("is left out under 28 days, and with no history", () => {
		const short = view(entries, "2026-12-10", { historyStart: d("2026-11-14") });
		expect(short.history.daysCovered).toBe(27);
		expect(short).not.toHaveProperty("perMonthCents");
		expect(view([], "2026-12-10")).not.toHaveProperty("perMonthCents");
	});

	it("covers a whole past year as twelve months of its own spending", () => {
		const whole = view(
			[spend("2025-03-01", 36_500, "Graveside")],
			"2026-12-10",
			{ historyStart: d("2025-01-01") },
			2025,
		);
		expect(whole.history.daysCovered).toBe(365);
		expect(whole.perMonthCents).toBe(3_042);
	});
});

describe("the years a person may look back on", () => {
	it("lists this year and each earlier one back to the first day on record, newest first", () => {
		expect(yearReviewYears(d("2026-12-10"), d("2024-06-01"))).toEqual([2026, 2025, 2024]);
		expect(yearReviewYears(d("2026-12-10"), d("2026-03-14"))).toEqual([2026]);
		expect(yearReviewYears(d("2026-01-01"), d("2025-12-31"))).toEqual([2026, 2025]);
	});

	it("offers only this year with no history, and never a year before 2000 or after this one", () => {
		expect(yearReviewYears(d("2026-12-10"), undefined)).toEqual([2026]);
		expect(yearReviewYears(d("2002-05-01"), d("1990-01-01"))).toEqual([2002, 2001, 2000]);
		expect(yearReviewYears(d("2026-12-10"), d("2031-01-01"))).toEqual([2026]);
	});
});

describe("the period and how much history there is", () => {
	it("is the year to date for this year, and the whole year for a past one", () => {
		const entries = [spend("2025-03-01", 1_000, "Graveside"), spend("2026-02-01", 2_000, "Graveside")];
		const now = view(entries, "2026-12-10", { historyStart: d("2025-01-01") });
		expect(now.period).toEqual({
			year: 2026,
			start: "2026-01-01",
			end: "2026-12-10",
			toDate: true,
			label: "2026 so far",
		});
		expect(now.totalCents).toBe(2_000);
		expect(now.history).toMatchObject({
			state: "full",
			daysCovered: 344,
			sinceText: "",
			coverText: "so far in 2026",
		});
		const past = view(entries, "2026-12-10", { historyStart: d("2025-01-01") }, 2025);
		expect(past.period).toMatchObject({ year: 2025, end: "2025-12-31", toDate: false, label: "2025" });
		expect(past.totalCents).toBe(1_000);
		expect(past.history).toMatchObject({ state: "full", daysCovered: 365, coverText: "in 2025" });
	});

	it("reads a year that is not a year as this one", () => {
		for (const asked of [2027, 1999, 2025.5, Number.NaN]) {
			expect(view([spend("2026-02-01", 1_000, "x")], "2026-12-10", {}, asked).period.year).toBe(2026);
		}
		expect(view([spend("2026-02-01", 1_000, "x")], "2026-12-10", {}, 2026).period.year).toBe(2026);
		expect(view([spend("2000-02-01", 1_000, "x")], "2026-12-10", {}, 2000).period.year).toBe(2000);
	});

	it("says since the first day when the history began part-way, never a made-up full year", () => {
		const v = view([spend("2026-03-14", 1_000, "Graveside"), spend("2026-05-01", 2_000, "Graveside")]);
		expect(v.history).toMatchObject({
			state: "partial",
			firstDay: "2026-03-14",
			coverStart: "2026-03-14",
			sinceText: "since Mar 14, 2026",
			coverText: "since Mar 14, 2026",
		});
		expect(v.history.daysCovered).toBe(272);
		const past = view([spend("2025-03-14", 1_000, "Graveside")], "2026-12-10", {}, 2025);
		expect(past.history).toMatchObject({
			state: "partial",
			coverText: "in 2025, from Mar 14",
			daysCovered: 293,
		});
	});

	it("is empty with no history, and when the history starts after the period", () => {
		const none = view([]);
		expect(none.history).toEqual({
			state: "empty",
			daysCovered: 0,
			sinceText: "",
			coverText: "so far in 2026",
		});
		expect(none.totalCents).toBe(0);
		expect(none.byEnvelope).toEqual([]);
		const later = view([spend("2026-02-01", 1_000, "x")], "2026-12-10", {}, 2025);
		expect(later.history.state).toBe("empty");
		expect(later.history.firstDay).toBe("2026-02-01");
		expect(later.totalCents).toBe(0);
		const quiet = view([], "2026-12-10", { historyStart: d("2026-12-01") });
		expect(quiet.history.state).toBe("empty");
	});

	it("uses the household's time zone for today", () => {
		// 03:00 UTC on Jan 1 is still Dec 31 in New York: this is 2025's last day, not 2026's first.
		const v = buildYearReview(input([spend("2025-12-30", 1_000, "x")]), {
			now: new Date("2026-01-01T03:00:00Z"),
		});
		expect(v.today).toBe("2025-12-31");
		expect(v.period.year).toBe(2025);
	});
});

describe("spending by envelope, top stores and funds", () => {
	const entries = [
		spend("2026-02-02", 8_000, "Graveside 123"),
		spend("2026-02-09", 4_000, "Graveside 456"),
		spend("2026-03-02", 3_000, "Hemlock Hardware", "shopping"),
		spend("2026-03-03", 2_000, "Cash for the fair", null),
		spend("2026-03-04", 6_000, "Hemlock Hardware #groceries:2000 #shopping", null, {
			parts: [
				{ envelopeId: "groceries", cents: 2_000 },
				{ envelopeId: "shopping", cents: 4_000 },
			],
		}),
		// Not spending: income, a transfer, a savings movement given by the note, a fund's check back, a mortgage entry.
		pay("2026-03-15", 300_000),
		spend("2026-03-05", 50_000, "Transfer to trust", null),
		spend("2026-03-06", 9_000, "x", "groceries", { fundReturn: true }),
		spend("2026-03-07", 70_000, "Set-aside", null, { mortgage: "set-aside" }),
		// Not yet: after today.
		spend("2026-12-20", 99_999, "Graveside", "groceries"),
	];

	it("totals money out by envelope with its share, and a No envelope row", () => {
		const v = view(entries, "2026-12-10", { historyStart: d("2026-01-01") });
		expect(v.totalCents).toBe(8_000 + 4_000 + 3_000 + 2_000 + 6_000);
		expect(v.count).toBe(5);
		expect(v.byEnvelope.map((r) => [r.id, r.cents, r.count, r.sharePercent])).toEqual([
			["groceries", 14_000, 3, 61],
			["shopping", 7_000, 2, 30],
			["no-envelope", 2_000, 1, 9],
		]);
		expect(v.byEnvelope.at(2)).toMatchObject({ name: "No envelope", hidden: false, kind: "none" });
		expect(v.byEnvelope.at(0)).toMatchObject({ name: "Groceries", kind: "weekly" });
	});

	it("ranks stores by their alias name and leaves out private and nameless ones", () => {
		const v = view(entries, "2026-12-10", { historyStart: d("2026-01-01") });
		expect(v.merchants.rows.map((r) => [r.name, r.cents, r.count])).toEqual([
			["Graveside Grocer", 12_000, 2],
			["Hemlock Hardware", 9_000, 2],
			["Cash for the fair", 2_000, 1],
		]);
		expect(v.merchants.rows.at(0)?.sharePercent).toBe(52);
		expect(v.merchants).toMatchObject({ privateCents: 0, privateCount: 0, unnamedCents: 0, unnamedCount: 0 });
	});

	it("keeps ten stores, the biggest first, ties by name", () => {
		const many = Array.from({ length: 12 }, (_, i) =>
			spend("2026-02-02", 1_000 + (i < 2 ? 0 : i), `Store ${String.fromCharCode(65 + i)}`),
		);
		const v = view(many);
		expect(v.merchants.rows).toHaveLength(10);
		expect(v.merchants.rows.map((r) => r.name)).toEqual([
			"Store L",
			"Store K",
			"Store J",
			"Store I",
			"Store H",
			"Store G",
			"Store F",
			"Store E",
			"Store D",
			"Store C",
		]);
		const ties = view([spend("2026-02-02", 500, "Beta"), spend("2026-02-02", 500, "Alpha")]);
		expect(ties.merchants.rows.map((r) => r.name)).toEqual(["Alpha", "Beta"]);
	});

	it("counts a purchase the viewer may not read and names no one", () => {
		const secret = spend("2026-03-01", 4_000, "Private transaction", "groceries");
		const v = view([secret, spend("2026-03-02", 1_000, "Graveside")], "2026-12-10", {
			entryFacts: [{ entryId: secret.id, source: "typed", confirmed: false, privateBy: "morticia" }],
			historyStart: d("2026-01-01"),
		});
		expect(v.merchants.privateCents).toBe(4_000);
		expect(v.merchants.privateCount).toBe(1);
		expect(v.merchants.rows.map((r) => r.name)).toEqual(["Graveside Grocer"]);
		expect(v.byEnvelope.at(0)?.cents).toBe(5_000);
		expect(JSON.stringify(v)).not.toMatch(/Private transaction|Private purchases/);
	});

	it("counts a note with no words but ranks it nowhere", () => {
		const v = view([spend("2026-03-01", 1_200, "#groceries")]);
		expect(v.merchants.rows).toEqual([]);
		expect(v.merchants).toMatchObject({ unnamedCents: 1_200, unnamedCount: 1 });
	});

	it("shows another person's private envelope as Private, with its amount", () => {
		const mine: Envelope = {
			...weekly("hers", "Surprise gifts"),
			builtIn: false,
			private: true,
			createdBy: "morticia",
		};
		const masked: Envelope = { ...mine, id: "private-1", name: "Private", tag: "private-1" };
		const e = spend("2026-03-01", 5_400, "Secret florist", "private-1");
		const v = view([e], "2026-12-10", { envelopes: [...ENVELOPES, masked], historyStart: d("2026-01-01") });
		expect(v.byEnvelope.at(0)).toMatchObject({
			id: "private-1",
			name: "Private",
			hidden: true,
			cents: 5_400,
		});
		expect(JSON.stringify(v)).not.toMatch(/Secret florist|Surprise/);
		const own = view([spend("2026-03-01", 5_400, "Secret florist", "hers")], "2026-12-10", {
			envelopes: [...ENVELOPES, mine],
			viewerId: "morticia",
			historyStart: d("2026-01-01"),
		});
		expect(own.byEnvelope.at(0)).toMatchObject({ name: "Surprise gifts", hidden: false });
	});
});

describe("what the funds saved", () => {
	const fund: Envelope = {
		id: "fester",
		name: "Uncle Fester's gift",
		tag: "fester",
		kind: "fund",
		cadence: { kind: "custom", start: d("2026-03-01"), end: d("2027-01-31"), cents: 25_000 },
		private: false,
		createdBy: "morticia",
		builtIn: false,
	};
	const old: Envelope = {
		...fund,
		id: "old",
		name: "Old fund",
		tag: "old",
		cadence: { kind: "custom", start: d("2025-03-01"), end: d("2027-01-31"), cents: 10_000 },
	};
	const idle: Envelope = {
		...fund,
		id: "idle",
		name: "Idle fund",
		tag: "idle",
		cadence: { kind: "custom", start: d("2025-01-01"), end: d("2027-01-31"), cents: 5_000 },
	};
	const put = (
		date: string,
		cents: number,
		id: string,
		extra: Partial<ForecastEntry> = {},
	): ForecastEntry => ({
		...spend(date, cents, `gift #${id}`, id, extra),
	});

	it("puts in the starting amount of a fund begun in the period and takes what was spent and given back from it", () => {
		const entries = [
			put("2026-04-01", 6_400, "fester"),
			put("2026-05-01", 5_000, "fester", { fundReturn: true }),
			{ ...put("2026-06-01", 2_000, "fester"), amountCents: 2_000 },
			put("2026-07-01", 1_500, "old"),
			put("2025-07-01", 700, "old"),
		];
		const v = view(entries, "2026-12-10", {
			envelopes: [...ENVELOPES, fund, old, idle],
			historyStart: d("2025-01-01"),
		});
		expect(
			v.funds.rows.map((r) => [
				r.id,
				r.putInCents,
				r.spentCents,
				r.returnedCents,
				r.paidBackCents,
				r.netCents,
			]),
		).toEqual([
			["fester", 25_000, 6_400, 5_000, 2_000, 13_600],
			["old", 0, 1_500, 0, 0, -1_500],
		]);
		expect(v.funds).toMatchObject({
			putInCents: 25_000,
			spentCents: 7_900,
			returnedCents: 5_000,
			netCents: 12_100,
		});
		expect(v.funds.sentence).toBe(
			"The funds had $250.00 put in and $129.00 spent or given back so far in 2026: $121.00 more went in than came out.",
		);
		// A fund's spending is not the household's spending (money put aside or given paid for it), and neither is a check back.
		expect(v.byEnvelope).toEqual([]);
		expect(v.totalCents).toBe(0);
		expect(v.count).toBe(0);
	});

	it("counts a correction as spending from its day, and a fund begun last year as put in last year", () => {
		const corrected: Envelope = {
			...fund,
			corrections: [{ id: "c1", date: d("2026-05-01"), cents: 1_000, note: "", by: "gomez" }],
		};
		const v = view([put("2026-04-01", 400, "fester")], "2026-12-10", {
			envelopes: [...ENVELOPES, corrected],
			historyStart: d("2026-01-01"),
		});
		expect(v.funds.rows.at(0)).toMatchObject({ spentCents: 1_400, netCents: 23_600 });
		const last = view(
			[put("2025-04-01", 400, "old")],
			"2026-12-10",
			{ envelopes: [...ENVELOPES, old], historyStart: d("2025-01-01") },
			2025,
		);
		expect(last.funds.rows.at(0)).toMatchObject({ putInCents: 10_000, spentCents: 400, netCents: 9_600 });
	});

	it("words an outflow, and no fund, and no history", () => {
		const out = view([put("2026-04-01", 30_000, "fester")], "2026-12-10", {
			envelopes: [...ENVELOPES, fund],
			historyStart: d("2026-01-01"),
		});
		expect(out.funds.sentence).toBe(
			"The funds had $250.00 put in and $300.00 spent or given back so far in 2026: $50.00 more came out than went in.",
		);
		expect(
			view([spend("2026-04-01", 100, "x")], "2026-12-10", { historyStart: d("2026-01-01") }).funds.sentence,
		).toBe("No fund was started or used so far in 2026.");
		expect(view([]).funds.sentence).toBe(
			"There is no history yet, so there is nothing to say about the funds.",
		);
	});

	it("names a fund by its own words only to people who may read it", () => {
		const hidden: Envelope = { ...fund, private: true, createdBy: "morticia" };
		const v = view([put("2026-04-01", 400, "fester")], "2026-12-10", {
			envelopes: [...ENVELOPES, hidden],
			historyStart: d("2026-01-01"),
		});
		expect(v.funds.rows.at(0)).toMatchObject({ name: "Private", hidden: true });
	});
});

describe("true hourly cost", () => {
	const from = { historyStart: d("2026-12-01") };
	const entries = [
		pay("2026-12-05", 140_000),
		spend("2026-12-02", 20_000, "Graveside", "groceries"),
		spend("2026-12-03", 5_000, "Hemlock", "shopping"),
		spend("2026-12-04", 1_000, "Cash", null),
	];

	it("asks for the household's hours a week when none is set, and takes a whole number from 1 to 80", () => {
		for (const hours of [undefined, 0, 81, 2.5, Number.NaN]) {
			const r = insight(
				view(entries, "2026-12-10", { ...from, ...(hours === undefined ? {} : { hoursPerWeek: hours }) }),
				"true-hourly-cost",
			);
			expect(r.state).toBe("needs-setting");
			expect(r.figures).toBeUndefined();
			expect(r.sentence).toContain("Settings");
		}
		for (const hours of [1, 80]) {
			expect(
				insight(view(entries, "2026-12-10", { ...from, hoursPerWeek: hours }), "true-hourly-cost").state,
			).toBe("figures");
		}
		expect(insight(view([], "2026-12-10"), "true-hourly-cost").state).toBe("needs-setting");
	});

	it("turns spending into hours of take-home pay over the days covered", () => {
		const r = insight(view(entries, "2026-12-10", { ...from, hoursPerWeek: 40 }), "true-hourly-cost");
		expect(r.state).toBe("figures");
		expect(r.figures).toEqual({
			hoursPerWeek: 40,
			daysCovered: 10,
			takeHomeCents: 140_000,
			paycheckCount: 1,
			perHourCents: 2_450,
			spendCents: 26_000,
			spendHoursTenths: 106,
			envelopes: [
				{ id: "groceries", name: "Groceries", hidden: false, cents: 20_000, hoursTenths: 82 },
				{ id: "shopping", name: "Shopping", hidden: false, cents: 5_000, hoursTenths: 20 },
			],
		});
		expect(r.sentence).toBe(
			"Take-home pay was $1,400.00 from 1 paycheck over 1.4 weeks since Dec 1, 2026. At 40 household hours a week that is $24.50 an hour, so $260.00 of spending cost 10.6 hours of work. Groceries cost 8.2 hours of work. Shopping cost 2 hours of work.",
		);
	});

	it("names only the top five envelopes and reads a private one as Private", () => {
		const many: Envelope[] = ["a", "b", "c", "d", "e", "f"].map((id, i) => weekly(id, `Env ${id}`, 100 + i));
		const spends = many.map((e, i) => spend("2026-12-02", 1_000 * (i + 1), "Store", e.id));
		const v = view([pay("2026-12-05", 140_000), ...spends], "2026-12-10", {
			...from,
			hoursPerWeek: 40,
			envelopes: many,
		});
		const r = insight(v, "true-hourly-cost");
		expect(r.figures?.envelopes.map((e) => e.id)).toEqual(["f", "e", "d", "c", "b"]);
		const hidden: Envelope = {
			...weekly("private-1", "Private"),
			private: true,
			createdBy: "morticia",
			builtIn: false,
		};
		const p = view(
			[pay("2026-12-05", 140_000), spend("2026-12-02", 7_000, "Store", "private-1")],
			"2026-12-10",
			{ ...from, hoursPerWeek: 40, envelopes: [hidden] },
		);
		expect(insight(p, "true-hourly-cost").sentence).toContain("A private envelope cost 2.9 hours of work.");
	});

	it("has no hourly pay without paycheck money, and counts only flagged paychecks inside the period", () => {
		const none = insight(
			view([spend("2026-12-02", 20_000, "Graveside")], "2026-12-10", { ...from, hoursPerWeek: 40 }),
			"true-hourly-cost",
		);
		expect(none.state).toBe("not-enough-history");
		const gift: ForecastEntry = {
			...pay("2026-12-05", 140_000),
			recurring: { itemId: "other", scheduled: d("2026-12-05") },
		};
		const unflagged = insight(
			view([gift, spend("2026-12-02", 100, "x")], "2026-12-10", { ...from, hoursPerWeek: 40 }),
			"true-hourly-cost",
		);
		expect(unflagged.state).toBe("not-enough-history");
		const early = insight(
			view([pay("2026-11-30", 140_000), spend("2026-12-02", 100, "x")], "2026-12-10", {
				...from,
				hoursPerWeek: 40,
			}),
			"true-hourly-cost",
		);
		expect(early.state).toBe("not-enough-history");
	});

	it("counts a paycheck no recurring item made, but not a refund, a movement or a planned line", () => {
		const bank = (
			id: string,
			date: string,
			cents: number,
			note: string,
			extra: Partial<ForecastEntry> = {},
		): ForecastEntry => ({
			id,
			date: d(date),
			amountCents: cents,
			status: "posted",
			note,
			parts: [],
			...extra,
		});
		const entries = [
			bank("p1", "2026-12-03", 120_000, "PAYROLL GALLERY"),
			bank("p2", "2026-12-04", 80_000, "PAYROLL GRAVEYARD"),
			bank("refund", "2026-12-05", 4_500, "Graveside refund"),
			bank("sav", "2026-12-06", 90_000, "from savings to savings"),
			bank("fact", "2026-12-06", 70_000, "Odd deposit"),
			bank("paidback", "2026-12-07", 25_000, "Back from Gift fund", {
				parts: [{ envelopeId: "gift", cents: 25_000 }],
			}),
			bank("plan", "2026-12-07", 100_000, "PAYROLL LATER", { status: "planned" }),
			bank("mort", "2026-12-07", 60_000, "Set-aside", { mortgage: "set-aside" }),
			spend("2026-12-02", 100, "x"),
		];
		const r = insight(
			view(entries, "2026-12-10", {
				...from,
				hoursPerWeek: 40,
				entryFacts: [{ entryId: "fact", source: "bank", confirmed: true, movement: true }],
			}),
			"true-hourly-cost",
		);
		expect(r.figures).toMatchObject({ takeHomeCents: 200_000, paycheckCount: 2 });
	});

	it("counts an unlinked deposit from exactly the minimum and not a cent below", () => {
		const dep = (id: string, cents: number): ForecastEntry => ({
			id,
			date: d("2026-12-03"),
			amountCents: cents,
			status: "posted",
			note: "PAYROLL",
			parts: [],
		});
		const take = (cents: number): number | undefined =>
			insight(
				view([dep("a", cents), pay("2026-12-04", 100_000)], "2026-12-10", { ...from, hoursPerWeek: 40 }),
				"true-hourly-cost",
			).figures?.takeHomeCents;
		expect(take(19_999)).toBe(100_000);
		expect(take(20_000)).toBe(120_000);
	});

	it("measures an 80-hour household week against a realistic take-home", () => {
		const r = insight(
			view(
				[pay("2026-12-05", 300_000), pay("2026-12-12", 300_000), spend("2026-12-02", 100, "x")],
				"2026-12-14",
				{
					...from,
					hoursPerWeek: 80,
				},
			),
			"true-hourly-cost",
		);
		expect(r.figures).toMatchObject({ takeHomeCents: 600_000, daysCovered: 14, perHourCents: 3_750 });
	});

	it("leaves a fund's spending out of what was spent, the count and the hours", () => {
		const fund: Envelope = {
			id: "gift",
			name: "Gift fund",
			tag: "gift",
			kind: "fund",
			cadence: { kind: "custom", start: d("2026-12-01"), end: d("2027-01-31"), cents: 50_000 },
			private: false,
			createdBy: "morticia",
			builtIn: false,
		};
		const v = view(
			[
				pay("2026-12-05", 140_000),
				spend("2026-12-03", 10_000, "Graveside"),
				spend("2026-12-04", 30_000, "Toys", "gift"),
			],
			"2026-12-10",
			{ ...from, hoursPerWeek: 40, envelopes: [...ENVELOPES, fund] },
		);
		expect(v.totalCents).toBe(10_000);
		expect(v.count).toBe(1);
		expect(v.byEnvelope.map((r) => r.id)).toEqual(["groceries"]);
		expect(insight(v, "true-hourly-cost").figures?.spendCents).toBe(10_000);
		expect(v.funds.spentCents).toBe(30_000);
	});

	it("words an hour and a part of one", () => {
		expect(hoursText(10)).toBe("1 hour");
		expect(hoursText(11)).toBe("1.1 hours");
		expect(hoursText(5)).toBe("0.5 hours");
		expect(hoursText(310)).toBe("31 hours");
		expect(weeksText(10)).toBe("1 week");
		expect(weeksText(124)).toBe("12.4 weeks");
	});
});

describe("leak finder", () => {
	const small = (date: string, cents: number, store: string): ForecastEntry =>
		spend(date, cents, store, "eatingout");

	it("finds stores with four or more purchases under $15.00 and shows a year at this pace from 28 days", () => {
		const entries = [
			small("2026-01-05", 450, "Bean Counter"),
			small("2026-01-12", 450, "Bean Counter"),
			small("2026-01-19", 500, "Bean Counter"),
			small("2026-01-26", 1_499, "Bean Counter"),
			small("2026-01-06", 1_500, "Bean Counter"),
			small("2026-01-07", 300, "Corner Shop"),
			small("2026-01-08", 300, "Corner Shop"),
			small("2026-01-09", 300, "Corner Shop"),
			spend("2026-01-10", 9_000, "Graveside", "groceries"),
		];
		const v = view(entries, "2026-02-04", { historyStart: d("2026-01-01") });
		const r = insight(v, "leak-finder");
		expect(r.state).toBe("figures");
		expect(r.figures).toEqual({
			maxCents: 1_500,
			minCount: 4,
			daysCovered: 35,
			stores: [{ key: "beancounter", name: "Bean Counter", cents: 2_899, count: 4 }],
			storeCount: 1,
			totalCents: 2_899,
			count: 4,
			privateCents: 0,
			privateCount: 0,
			perYearCents: Math.floor((2_899 * 365) / 35),
		});
		expect(r.sentence).toBe(
			"Purchases under $15.00 at stores you went to 4 or more times added up to $28.99 in 4 purchases at 1 store so far in 2026. Most: Bean Counter ($28.99 in 4 purchases). At this pace that is $302.32 a year.",
		);
	});

	it("leaves the pace out under 28 days and shows it at exactly 28", () => {
		const four = [1, 2, 3, 4].map((n) => small(`2026-01-0${String(n)}`, 100, "Bean Counter"));
		expect(
			insight(view(four, "2026-01-27", { historyStart: d("2026-01-01") }), "leak-finder").figures
				?.perYearCents,
		).toBeUndefined();
		expect(
			insight(view(four, "2026-01-28", { historyStart: d("2026-01-01") }), "leak-finder").figures
				?.perYearCents,
		).toBe(Math.floor((400 * 365) / 28));
	});

	it("says so when no store leaks, counts a private store without naming it, and sets aside nameless notes", () => {
		const three = [1, 2, 3].map((n) => small(`2026-01-0${String(n)}`, 100, "Bean Counter"));
		const none = insight(view(three, "2026-02-04", { historyStart: d("2026-01-01") }), "leak-finder");
		expect(none.figures).toMatchObject({ stores: [], storeCount: 0, totalCents: 0, count: 0 });
		expect(none.sentence).toBe("No store had 4 or more purchases under $15.00 so far in 2026.");
		const secrets = [1, 2, 3, 4, 5].map((n) =>
			spend(`2026-01-0${String(n)}`, 200, "Private transaction", "eatingout"),
		);
		const facts = secrets.map((e) => ({
			entryId: e.id,
			source: "typed" as const,
			confirmed: false,
			privateBy: "morticia",
		}));
		const hidden = insight(
			view(
				[...secrets, ...[1, 2, 3, 4].map((n) => small(`2026-01-1${String(n)}`, 100, "#eatingout"))],
				"2026-02-04",
				{ historyStart: d("2026-01-01"), entryFacts: facts },
			),
			"leak-finder",
		);
		expect(hidden.figures).toMatchObject({ stores: [], privateCents: 1_000, privateCount: 5 });
		expect(hidden.sentence).toContain("$10.00 more went on 5 small private purchases, which are not named.");
		expect(JSON.stringify(hidden)).not.toContain("Private transaction");
	});

	it("is not enough history when there is none", () => {
		expect(insight(view([]), "leak-finder").state).toBe("not-enough-history");
	});
});

describe("annualized subscriptions", () => {
	const sub = (
		id: string,
		name: string,
		cents: number,
		schedule: ForecastRecurring["schedule"],
		extra: Partial<ForecastRecurring> = {},
	): ForecastRecurring => ({
		id,
		name,
		amountCents: -cents,
		kind: "subscription",
		schedule,
		...extra,
	});
	const monthly = (every = 1) =>
		({ unit: "month", every, day: 3, start: d("2026-01-01"), shift: "none" }) as const;
	const weeklyS = (every: number) =>
		({ unit: "week", every, weekday: 1, start: d("2026-01-01"), shift: "none" }) as const;

	it("costs each running subscription over a year, biggest first, and adds them up", () => {
		const recurring = [
			sub("a", "Streaming", 1_599, monthly()),
			sub("b", "Gym", 500, weeklyS(1)),
			sub("c", "Magazine", 1_000, weeklyS(2)),
			sub("d", "Antivirus", 5_999, { unit: "year", every: 1, day: 5, start: d("2026-01-01"), shift: "none" }),
			sub("e", "Box", 3_000, monthly(3)),
		];
		const r = insight(
			view([spend("2026-02-01", 1, "x")], "2026-12-10", { recurring }),
			"annualized-subscriptions",
		);
		expect(r.figures?.items).toEqual(
			[
				{ id: "b", name: "Gym", yearCents: 26_000 },
				{ id: "c", name: "Magazine", yearCents: 26_000 },
				{ id: "a", name: "Streaming", yearCents: 19_188 },
				{ id: "d", name: "Antivirus", yearCents: 5_999 },
				{ id: "e", name: "Box", yearCents: 12_000 },
			].sort((x, y) => y.yearCents - x.yearCents || (x.name < y.name ? -1 : 1)),
		);
		expect(r.figures?.totalYearCents).toBe(26_000 + 26_000 + 19_188 + 5_999 + 12_000);
		expect(r.sentence).toBe(
			"5 running subscriptions cost $891.87 a year. The biggest is Gym at $260.00 a year. This is what they cost, not how much they are used.",
		);
	});

	it("leaves out what is not a running subscription", () => {
		const recurring = [
			sub("ended", "Old", 1_000, { ...monthly(), end: d("2026-12-09") }),
			sub("later", "Next year", 1_000, { ...monthly(), start: d("2026-12-11") }),
			sub("last", "Last day", 1_000, { ...monthly(), end: d("2026-12-10") }),
			sub("bill", "Rent", 1_000, monthly(), { kind: "fixed" }),
			{ ...sub("in", "Refund club", 1_000, monthly()), amountCents: 1_000 },
			sub("bad", "Broken", 1_000, { unit: "month", every: 0, day: 3, start: d("2026-01-01"), shift: "none" }),
			sub("zero", "Free", 0, monthly()),
		];
		const r = insight(view([], "2026-12-10", { recurring }), "annualized-subscriptions");
		expect(r.figures?.items.map((i) => i.id)).toEqual(["last"]);
		const none = insight(view([], "2026-12-10"), "annualized-subscriptions");
		expect(none.sentence).toBe("No running subscription is on the Recurring page.");
		expect(none.figures).toEqual({ items: [], totalYearCents: 0 });
		expect(yearlyCentsOf({ amountCents: -1_599, schedule: monthly() })).toBe(-19_188);
		expect(yearlyCentsOf({ amountCents: -1_001, schedule: weeklyS(3) })).toBe(-17_351);
	});

	it("says one subscription in the singular", () => {
		const r = insight(
			view([], "2026-12-10", { recurring: [sub("a", "Streaming", 1_000, monthly())] }),
			"annualized-subscriptions",
		);
		expect(r.sentence).toBe(
			"1 running subscription costs $120.00 a year. The biggest is Streaming at $120.00 a year. This is what they cost, not how much they are used.",
		);
	});
});

describe("runway", () => {
	it("is whole tenths of a week, rounded down, nothing when there is nothing to spend, and no pace without spending", () => {
		expect(runwayTenthsAtPace(100_000, 8_000)).toBe(125);
		expect(runwayTenthsAtPace(79_999, 8_000)).toBe(99);
		expect(runwayTenthsAtPace(0, 8_000)).toBe(0);
		expect(runwayTenthsAtPace(-5, 8_000)).toBe(0);
		expect(runwayTenthsAtPace(100, 0)).toBeUndefined();
		expect(runwayTenthsAtPace(100, -1)).toBeUndefined();
	});

	// 91 days back from Dec 10 is Sep 11. $910.00 over 91 days is $70.00 a week.
	const spendDays = (from: string, days: number, cents: number): ForecastEntry[] =>
		Array.from({ length: days }, (_, i) => {
			const date = new Date(`${from}T00:00:00Z`);
			date.setUTCDate(date.getUTCDate() + i);
			return spend(date.toISOString().slice(0, 10), cents, "Graveside");
		});
	const balances = { checkingCents: 150_000, heldBackCents: 25_000 };

	it("lasts the spendable money at the average week of the last 13 weeks", () => {
		const r = insight(
			view(spendDays("2026-09-11", 91, 1_000), "2026-12-10", { balances, historyStart: d("2026-01-01") }),
			"runway",
		);
		expect(r.figures).toEqual({
			spendableCents: 125_000,
			weeklySpendCents: 7_000,
			daysCovered: 91,
			weeksTenths: 178,
		});
		expect(r.sentence).toBe(
			"If income stopped today, the $1,250.00 you can spend would last about 17.8 weeks at the average of $70.00 a week.",
		);
	});

	it("looks at 91 days and no more", () => {
		const r = insight(
			view([...spendDays("2026-09-10", 1, 99_999), ...spendDays("2026-09-11", 91, 1_000)], "2026-12-10", {
				balances,
				historyStart: d("2026-01-01"),
			}),
			"runway",
		);
		expect(r.figures?.weeklySpendCents).toBe(7_000);
	});

	it("uses the weeks there are, and says so", () => {
		const r = insight(
			view(spendDays("2026-11-26", 15, 1_000), "2026-12-10", { balances, historyStart: d("2026-11-26") }),
			"runway",
		);
		expect(r.figures).toMatchObject({ daysCovered: 15, weeklySpendCents: 7_000 });
		expect(r.sentence).toContain("This uses the 15 days of history there are, not the full 13 weeks.");
		const seven = insight(
			view(spendDays("2026-12-04", 7, 1_000), "2026-12-10", { balances, historyStart: d("2026-12-04") }),
			"runway",
		);
		expect(seven.state).toBe("figures");
		const six = insight(
			view(spendDays("2026-12-05", 6, 1_000), "2026-12-10", { balances, historyStart: d("2026-12-05") }),
			"runway",
		);
		expect(six.state).toBe("not-enough-history");
		expect(six.sentence).toContain("Only 6 days of history");
	});

	it("floors the spendable money at 0 and is not enough history with no spending or no balances", () => {
		const broke = insight(
			view(spendDays("2026-09-11", 91, 1_000), "2026-12-10", {
				balances: { checkingCents: 1_000, heldBackCents: 5_000 },
				historyStart: d("2026-01-01"),
			}),
			"runway",
		);
		expect(broke.figures).toMatchObject({ spendableCents: 0, weeksTenths: 0 });
		const idle = insight(
			view([spend("2026-01-02", 100, "x")], "2026-12-10", { balances, historyStart: d("2026-01-01") }),
			"runway",
		);
		expect(idle.state).toBe("not-enough-history");
		expect(idle.sentence).toContain("Nothing was spent in the last 91 days");
		const tiny = insight(
			view([spend("2026-12-01", 5, "x")], "2026-12-10", { balances, historyStart: d("2026-01-01") }),
			"runway",
		);
		expect(tiny.state).toBe("not-enough-history");
		expect(tiny.sentence).toContain("Almost nothing was spent");
		const unknown = insight(
			view(spendDays("2026-09-11", 91, 1_000), "2026-12-10", { historyStart: d("2026-01-01") }),
			"runway",
		);
		expect(unknown.state).toBe("not-enough-history");
		expect(unknown.sentence).toContain("balances are not known");
		expect(insight(view([], "2026-12-10", { balances }), "runway").state).toBe("not-enough-history");
	});

	it("looks back across new year", () => {
		const r = insight(
			view(spendDays("2025-12-20", 30, 1_000), "2026-01-18", { balances, historyStart: d("2025-12-20") }),
			"runway",
		);
		expect(r.figures).toMatchObject({ daysCovered: 30, weeklySpendCents: 7_000 });
	});
});

describe("paycheck drift", () => {
	// Whole months of 2025 from Jan 1 to Dec 31 are 12; with six a half. Paychecks on the 15th.
	const months = (n: number): string[] => Array.from({ length: n }, (_, i) => String(i + 1).padStart(2, "0"));
	const payments = (amounts: readonly number[]): ForecastEntry[] =>
		amounts.map((cents, i) => pay(`2025-${String(i + 1).padStart(2, "0")}-15`, cents));
	// The whole year of 2025 by default; `now` set to Sep 1 2025 instead reads Jan to Aug (eight whole months).
	const ask = (entries: readonly ForecastEntry[], extra: Partial<YearReviewInput> = {}, now?: string) =>
		insight(
			now === undefined
				? view(entries, "2026-02-01", { historyStart: d("2025-01-01"), ...extra }, 2025)
				: view(entries, now, { historyStart: d("2025-01-01"), ...extra }),
			"paycheck-drift",
		);
	const EIGHT = "2025-09-01";

	it("compares the first half of the whole months with the last and splits a raise between savings and spending", () => {
		const entries = [
			...payments([
				300_000, 300_000, 300_000, 300_000, 300_000, 300_000, 330_000, 330_000, 330_000, 330_000, 330_000,
				330_000,
			]),
			// Savings moved: $100 a month in the first half, $250 in the second (a note the Money movements table reads).
			...months(12).map((m, i) =>
				spend(`2025-${m}-20`, i < 6 ? 10_000 : 25_000, "Transfer to savings", null),
			),
			// Spending: $1,000 a month in the first half, $1,100 in the second, one purchase a month.
			...months(12).map((m, i) => spend(`2025-${m}-10`, i < 6 ? 100_000 : 110_000, "Graveside")),
		];
		const r = ask(entries);
		expect(r.state).toBe("figures");
		expect(r.figures).toEqual({
			outcome: "raise",
			firstMonths: ["2025-01", "2025-02", "2025-03", "2025-04", "2025-05", "2025-06"],
			secondMonths: ["2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12"],
			firstAvgCents: 300_000,
			secondAvgCents: 330_000,
			raiseCents: 30_000,
			raisePercent: 10,
			savingsRiseCents: 15_000,
			spendRiseCents: 10_000,
			savingsSharePercent: 50,
			spendSharePercent: 33,
		});
		expect(r.sentence).toBe(
			"Paycheck money rose $300.00 a month (10%), from $3,000.00 to $3,300.00 (the first 6 whole months against the last 6). Of that raise, 50% went to savings, and 33% went to spending.",
		);
	});

	it("is a raise from exactly 3%, and no raise just under it", () => {
		const flat = (second: number) =>
			payments([100_000, 100_000, 100_000, 100_000, second, second, second, second]);
		const at = ask(flat(103_000), {}, EIGHT);
		expect(at.figures).toMatchObject({ outcome: "raise", raisePercent: 3, raiseCents: 3_000 });
		const under = ask(flat(102_999), {}, EIGHT);
		expect(under.figures).toMatchObject({ outcome: "no-raise", raiseCents: 2_999, raisePercent: 3 });
		expect(under.figures?.savingsRiseCents).toBeUndefined();
		expect(under.sentence).toBe(
			"Paycheck money did not rise by 3% or more (the first 4 whole months against the last 4): an average month went from $1,000.00 to $1,029.99.",
		);
		const fell = ask(flat(90_000), {}, EIGHT);
		expect(fell.figures).toMatchObject({ outcome: "no-raise", raiseCents: -10_000, raisePercent: -10 });
		expect(fell.sentence).toContain("went from $1,000.00 to $900.00");
	});

	it("words a share over 100% or under 0% for what it is", () => {
		const entries = [
			...payments([100_000, 100_000, 100_000, 100_000, 110_000, 110_000, 110_000, 110_000]),
			// Spending rises by $101 a month on a $100 raise; savings fall by $50 a month.
			...months(8).map((m, i) => spend(`2025-${m}-10`, i < 4 ? 50_000 : 60_100, "Graveside")),
			...months(8)
				.map((m, i) => spend(`2025-${m}-20`, i < 4 ? 5_000 : 0, "Transfer to savings", null))
				.filter((e) => e.amountCents !== 0),
		];
		const r = ask(entries, {}, EIGHT);
		expect(r.figures).toMatchObject({
			raiseCents: 10_000,
			spendRiseCents: 10_100,
			savingsRiseCents: -5_000,
			spendSharePercent: 101,
			savingsSharePercent: -50,
		});
		expect(r.sentence).toContain(
			"Of that raise, savings moved the other way, by an amount equal to 50% of the raise, and spending took 101% of it, more than the whole raise.",
		);
	});

	it("counts a fund begun in a month as money put aside that month", () => {
		const fund: Envelope = {
			id: "gift",
			name: "Gift",
			tag: "gift",
			kind: "fund",
			cadence: { kind: "custom", start: d("2025-06-10"), end: d("2026-01-31"), cents: 40_000 },
			private: false,
			createdBy: "gomez",
			builtIn: false,
		};
		const r = ask(
			payments([100_000, 100_000, 100_000, 100_000, 110_000, 110_000, 110_000, 110_000]),
			{ envelopes: [...ENVELOPES, fund] },
			EIGHT,
		);
		// $400.00 in June is in the second half's four months (May to August): $100.00 a month.
		expect(r.figures?.savingsRiseCents).toBe(10_000);
		expect(r.figures?.savingsSharePercent).toBe(100);
	});

	it("leaves the middle month out of an odd count, and needs four whole months", () => {
		const five = ask(payments([100_000, 100_000, 100_000, 100_000, 100_000]), {}, "2025-06-01");
		expect(five.figures?.firstMonths).toEqual(["2025-01", "2025-02"]);
		expect(five.figures?.secondMonths).toEqual(["2025-04", "2025-05"]);
		const seven = insight(
			view(payments([100_000, 100_000, 100_000, 100_000, 110_000, 110_000, 110_000]), "2025-08-01", {
				historyStart: d("2025-01-01"),
			}),
			"paycheck-drift",
		);
		expect(seven.figures?.firstMonths).toEqual(["2025-01", "2025-02", "2025-03"]);
		expect(seven.figures?.secondMonths).toEqual(["2025-05", "2025-06", "2025-07"]);
		const four = insight(
			view(payments([100_000, 100_000, 100_000, 100_000]), "2025-05-01", { historyStart: d("2025-01-01") }),
			"paycheck-drift",
		);
		expect(four.state).toBe("figures");
		const three = insight(
			view(payments([100_000, 100_000, 100_000]), "2025-04-01", { historyStart: d("2025-01-01") }),
			"paycheck-drift",
		);
		expect(three.state).toBe("not-enough-history");
		expect(three.sentence).toContain("Four whole months are needed");
	});

	it("leaves out the month still going and a month the history began part-way through", () => {
		const entries = payments([100_000, 100_000, 100_000, 100_000, 100_000, 100_000]);
		const midYear = insight(view(entries, "2025-06-20", { historyStart: d("2025-01-02") }), "paycheck-drift");
		// Jan (began on the 2nd) and June (still going) are out: Feb to May is four months.
		expect(midYear.figures?.firstMonths).toEqual(["2025-02", "2025-03"]);
		expect(midYear.figures?.secondMonths).toEqual(["2025-04", "2025-05"]);
		const lastDay = insight(view(entries, "2025-06-30", { historyStart: d("2025-01-02") }), "paycheck-drift");
		expect(lastDay.figures?.secondMonths).toEqual(["2025-05", "2025-06"]);
	});

	it("has nothing to compare with no paychecks in the first half", () => {
		const r = ask(
			payments([0, 0, 0, 0, 100_000, 100_000, 100_000, 100_000]).filter((e) => e.amountCents > 0),
			{},
			EIGHT,
		);
		expect(r.state).toBe("not-enough-history");
		expect(r.sentence).toContain("No paycheck money came in during the first 4 months");
		expect(ask([]).state).toBe("not-enough-history");
	});
});

describe("envelope honesty (envelope weeks, MR-054)", () => {
	// History from Tue Jul 1 2025; the weeks starting in Jul, Aug, Sep, Oct and Nov are whole (Dec 29's runs into January).
	// Jul 7, 14, 21, 28 | Aug 4, 11, 18, 25 | Sep 1, 8, 15, 22, 29 | Oct 6, 13, 20, 27 | Nov 3, 10, 17, 24.
	const FROM = { historyStart: d("2025-07-01") };
	const monthly = [
		["2025-07-07", 4, 11_000],
		["2025-08-04", 4, 11_000],
		["2025-09-01", 5, 11_000],
		["2025-10-06", 4, 11_000],
		["2025-11-03", 4, 9_000],
	] as const;
	const entries = monthly.flatMap(([first, count, cents]) => weekly7(first, count, cents));
	const ask = (list: readonly ForecastEntry[], extra: Partial<YearReviewInput> = {}) =>
		insight(view(list, "2026-02-01", { ...FROM, ...extra }, 2025), "envelope-honesty");

	it("says the budget looks too small when an envelope ran over in most whole months", () => {
		const r = ask(entries);
		expect(r.state).toBe("figures");
		expect(r.figures?.wholeMonths).toBe(5);
		expect(r.figures?.rows).toEqual([
			{
				id: "groceries",
				name: "Groceries",
				hidden: false,
				monthsOver: 4,
				monthsCounted: 5,
				typicalMonthCents: 44_000,
				budgetMonthCents: 42_000,
				sentence:
					"Groceries ran over in 4 of 5 months: the budget looks too small, not you. A typical month cost $440.00, against $420.00 budgeted.",
			},
		]);
		expect(r.sentence).toBe(r.figures?.rows.at(0)?.sentence);
	});

	it("needs 3 months over and 60% of them", () => {
		const overIn = (months: number, of: number) =>
			monthly.slice(0, of).flatMap(([first, count], i) => weekly7(first, count, i < months ? 11_000 : 9_000));
		// 3 of 5 is exactly 60%: flagged. 2 of 3 is 67% but only two months: not. 3 of 6 is under 60%: not.
		expect(ask(overIn(3, 5)).figures?.rows.map((r) => r.monthsOver)).toEqual([3]);
		expect(ask(overIn(2, 3)).state).toBe("figures");
		expect(ask(overIn(2, 5)).figures?.rows).toEqual([]);
		expect(ask(overIn(3, 3)).figures?.rows.map((r) => [r.monthsOver, r.monthsCounted])).toEqual([[3, 5]]);
	});

	it("counts only a month strictly over its weeks' amounts", () => {
		const exactly = monthly.flatMap(([first, count]) => weekly7(first, count, 10_000));
		expect(ask(exactly).figures?.rows).toEqual([]);
		expect(ask(exactly).sentence).toBe(
			"No weekly envelope ran over in 3 or more of the 5 whole months in 2025, from Jul 1.",
		);
		const one = monthly.flatMap(([first, count], i) => weekly7(first, count, i < 4 ? 10_000 : 10_001));
		expect(ask(one).figures?.rows).toEqual([]);
	});

	it("holds each week to the amount in force that week, and leaves a closed week out", () => {
		const raised: Envelope = {
			...weekly("groceries", "Groceries"),
			cadence: {
				kind: "weekly",
				amounts: [
					{ from: d("2024-01-01"), cents: 10_000 },
					{ from: d("2025-09-01"), cents: 12_000 },
				],
			},
		};
		// Sep and later are held to $120.00 a week: 11,000 a week is under in Sep and Oct, over only in Jul and Aug.
		const r = ask(entries, { envelopes: [raised, ...ENVELOPES.slice(1)] });
		expect(r.figures?.rows).toEqual([]);
		const closed: Envelope = {
			...weekly("groceries", "Groceries"),
			closedWeeks: [d("2025-07-07"), d("2025-07-14"), d("2025-07-21"), d("2025-07-28")],
		};
		// July is all closed: its budget is 0, so it is not counted; 3 of 4 months remain over.
		const c = ask(entries, { envelopes: [closed, ...ENVELOPES.slice(1)] });
		expect(c.figures?.rows.at(0)).toMatchObject({ monthsOver: 3, monthsCounted: 4 });
	});

	it("leaves out a month in which an envelope has no amount for some week", () => {
		const late: Envelope = {
			...weekly("groceries", "Groceries"),
			cadence: { kind: "weekly", amounts: [{ from: d("2025-08-04"), cents: 10_000 }] },
		};
		const r = ask(entries, { envelopes: [late, ...ENVELOPES.slice(1)] });
		expect(r.figures?.rows.at(0)).toMatchObject({ monthsOver: 3, monthsCounted: 4 });
		const zero: Envelope = { ...weekly("groceries", "Groceries", 0) };
		expect(ask(entries, { envelopes: [zero, ...ENVELOPES.slice(1)] }).figures?.rows).toEqual([]);
	});

	it("uses whole months only: not the one still going, not one the history began in part-way", () => {
		const r = insight(view(entries, "2025-11-12", FROM), "envelope-honesty");
		// Nov 12: the week of Nov 10 runs to Nov 16, so Nov is not whole; Jul to Oct are four whole months.
		expect(r.figures?.wholeMonths).toBe(4);
		const mid = insight(
			view(entries, "2026-02-01", { historyStart: d("2025-07-03") }, 2025),
			"envelope-honesty",
		);
		// History from Thu Jul 3: July's first week began Jun 30, before it, so July is partial.
		expect(mid.figures?.wholeMonths).toBe(4);
	});

	it("is not enough history under three whole months, and with none", () => {
		const two = insight(view(entries, "2025-09-30", FROM), "envelope-honesty");
		expect(two.state).toBe("not-enough-history");
		expect(two.sentence).toContain("3 whole months are needed");
		expect(ask([]).state).toBe("not-enough-history");
		expect(insight(view([]), "envelope-honesty").sentence).toContain("no history");
	});

	it("reads a private envelope as a private envelope, and a custom one never", () => {
		const hidden: Envelope = {
			...weekly("private-1", "Private"),
			private: true,
			createdBy: "morticia",
			builtIn: false,
		};
		const r = ask(
			monthly.flatMap(([first, count, cents]) => weekly7(first, count, cents, "private-1")),
			{ envelopes: [hidden] },
		);
		expect(r.figures?.rows.at(0)).toMatchObject({ name: "Private", hidden: true });
		expect(r.sentence.startsWith("A private envelope ran over in 4 of 5 months")).toBe(true);
		const custom: Envelope = {
			...weekly("trip", "Trip"),
			cadence: { kind: "custom", start: d("2025-01-01"), end: d("2025-12-31"), cents: 1_000 },
		};
		expect(ask(weekly7("2025-07-07", 20, 5_000, "trip"), { envelopes: [custom] }).figures?.rows).toEqual([]);
	});
});

describe("best and worst weeks (envelope weeks, MR-054)", () => {
	// Whole weeks from Mon Jan 6 2025: each gets one grocery purchase and, on some, a small eating-out one.
	const FROM = { historyStart: d("2025-01-01") };
	const WEEKS = [
		// first day, groceries, eating out (a small one), count of small ones
		["2025-01-06", 5_000, 0],
		["2025-01-13", 6_000, 0],
		["2025-01-20", 7_000, 0],
		["2025-01-27", 20_000, 3],
		["2025-02-03", 30_000, 4],
		["2025-02-10", 25_000, 2],
		["2025-02-17", 12_000, 0],
	] as const;
	const entries = WEEKS.flatMap(([day, cents, smalls]) => [
		spend(day, cents, "Graveside", "groceries"),
		...Array.from({ length: smalls }, () => spend(day, 500, "Bean Counter", "eatingout")),
	]);
	const ask = (list: readonly ForecastEntry[], extra: Partial<YearReviewInput> = {}) =>
		insight(view(list, "2026-02-01", { ...FROM, ...extra }, 2025), "best-and-worst-weeks");

	it("sets the three cheapest weeks against the three costliest, as facts", () => {
		const r = ask(entries);
		expect(r.state).toBe("figures");
		expect(r.figures?.weeksCounted).toBe(7);
		expect(r.figures?.cheap).toEqual({
			weekStarts: ["2025-01-06", "2025-01-13", "2025-01-20"],
			totalCents: 18_000,
			averageCents: 6_000,
			purchaseCount: 3,
			smallCount: 0,
		});
		expect(r.figures?.costly).toEqual({
			weekStarts: ["2025-01-27", "2025-02-03", "2025-02-10"],
			totalCents: 75_000 + 3 * 500 + 4 * 500 + 2 * 500,
			averageCents: 26_500,
			purchaseCount: 12,
			smallCount: 9,
		});
		expect(r.figures?.biggestDifference).toEqual({
			id: "groceries",
			name: "Groceries",
			hidden: false,
			cheapCents: 18_000,
			costlyCents: 75_000,
		});
		expect(r.sentence).toBe(
			"The 3 cheapest weeks averaged $60.00 (3 purchases, 0 under $15.00); the 3 costliest averaged $265.00 (12 purchases, 9 under $15.00). Groceries differed most: $750.00 in the costliest weeks against $180.00 in the cheapest.",
		);
		expect(r.sentence).not.toMatch(/because|caused|due to/);
	});

	it("needs six whole weeks with spending, and a week with none is not a cheap week", () => {
		expect(ask(entries.filter((e) => e.date !== "2025-02-17")).state).toBe("figures");
		const five = ask(entries.filter((e) => e.date !== "2025-02-17" && e.date !== "2025-02-10"));
		expect(five.state).toBe("not-enough-history");
		expect(five.sentence).toContain("6 whole weeks with spending are needed");
		expect(ask([]).state).toBe("not-enough-history");
	});

	it("breaks a tie by the earlier week and leaves out a week that runs past the period", () => {
		const flat = Array.from({ length: 8 }, (_, i) =>
			spend(new Date(Date.UTC(2025, 0, 6 + i * 7)).toISOString().slice(0, 10), 1_000, "Graveside"),
		);
		const r = ask(flat);
		expect(r.figures?.cheap.weekStarts).toEqual(["2025-01-06", "2025-01-13", "2025-01-20"]);
		expect(r.figures?.costly.weekStarts).toEqual(["2025-01-06", "2025-01-13", "2025-01-20"]);
		expect(r.figures?.biggestDifference).toBeUndefined();
		// The week of Dec 29 2025 ends Jan 4, past the period, and the first week (from Jan 1, a Wednesday) began before the history.
		const edge = ask([
			...flat,
			spend("2025-12-30", 99_000, "Graveside"),
			spend("2025-01-02", 99_000, "Graveside"),
		]);
		expect(edge.figures?.weeksCounted).toBe(8);
	});

	it("names the envelope that differs most, ties by name, and an unspent-in envelope counts as 0", () => {
		const r = ask([...entries, spend("2025-02-03", 80_000, "Hemlock", "shopping")]);
		expect(r.figures?.biggestDifference).toMatchObject({
			id: "shopping",
			cheapCents: 0,
			costlyCents: 80_000,
		});
		const noEnvelope = ask([...entries, spend("2025-02-03", 80_000, "Cash", null)]);
		expect(noEnvelope.figures?.biggestDifference).toMatchObject({ id: "no-envelope", name: "No envelope" });
	});

	it("counts a purchase once however many envelopes it is split across, and small by the whole purchase", () => {
		const split = spend("2025-01-06", 1_400, "Hemlock #groceries:700 #shopping", null, {
			parts: [
				{ envelopeId: "groceries", cents: 700 },
				{ envelopeId: "shopping", cents: 700 },
			],
		});
		const r = ask([...entries, split]);
		expect(r.figures?.cheap).toMatchObject({ purchaseCount: 4, smallCount: 1 });
	});

	it("shows another person's private envelope as Private when it differs most", () => {
		const hidden: Envelope = {
			...weekly("private-1", "Private"),
			private: true,
			createdBy: "morticia",
			builtIn: false,
		};
		const r = ask([...entries, spend("2025-02-03", 90_000, "Secret", "private-1")], {
			envelopes: [...ENVELOPES, hidden],
		});
		expect(r.figures?.biggestDifference).toMatchObject({ name: "Private", hidden: true });
		expect(r.sentence).toContain("A private envelope differed most");
		expect(JSON.stringify(r)).not.toContain("Secret");
	});
});

describe("the view as a whole", () => {
	const entries = [pay("2026-12-05", 140_000), spend("2026-12-02", 20_000, "Graveside", "groceries")];
	const v = view(entries, "2026-12-10", { historyStart: d("2026-12-01"), hoursPerWeek: 40 });

	it("has the seven insights in order, each with a sentence in every state", () => {
		expect(v.insights.map((i) => i.id)).toEqual([
			"true-hourly-cost",
			"leak-finder",
			"annualized-subscriptions",
			"runway",
			"paycheck-drift",
			"envelope-honesty",
			"best-and-worst-weeks",
		]);
		for (const state of [v, view([]), view(entries, "2026-12-10", { historyStart: d("2026-12-01") })]) {
			for (const i of state.insights) {
				expect(i.sentence.length).toBeGreaterThan(10);
				expect(i.sentence).not.toMatch(/undefined|NaN|\[object|Infinity/);
				expect(i.state === "figures" ? i.figures !== undefined : i.figures === undefined).toBe(true);
			}
		}
	});

	it("is the same JSON on a second run, whole cents everywhere, no emoji", () => {
		expect(
			JSON.stringify(
				buildYearReview(input(entries, { historyStart: d("2026-12-01"), hoursPerWeek: 40 }), {
					now: NOON("2026-12-10"),
				}),
			),
		).toBe(JSON.stringify(v));
		const numbers: number[] = [];
		JSON.stringify(v, (_k, value: unknown) => {
			if (typeof value === "number") numbers.push(value);
			return value;
		});
		expect(numbers.every((n) => Number.isInteger(n))).toBe(true);
		expect(JSON.stringify(v)).not.toMatch(/\p{Extended_Pictographic}/u);
	});

	it("passes the wire schema, and the schema refuses what is not the shape", () => {
		expect(yearReviewViewSchema.safeParse(JSON.parse(JSON.stringify(v))).success).toBe(true);
		expect(yearReviewViewSchema.safeParse({ ...v, extra: 1 }).success).toBe(false);
		expect(yearReviewViewSchema.safeParse({ ...v, totalCents: 1.5 }).success).toBe(false);
		expect(
			yearReviewViewSchema.safeParse({ ...v, period: { ...v.period, start: "2026-13-01" } }).success,
		).toBe(false);
	});
});

/** The same entry with an id that sorts where the test needs it (lines of one day are read in id order). */
const idd = (entry: ForecastEntry, id: string): ForecastEntry => ({ ...entry, id });

describe("edges the mutation sweep found", () => {
	const FROM = { historyStart: d("2025-06-01") };
	const ask = <Id extends "envelope-honesty" | "best-and-worst-weeks">(
		list: readonly ForecastEntry[],
		id: Id,
		now: string,
		extra: Partial<YearReviewInput> = {},
	): Extract<YearInsight, { id: Id }> =>
		insight(view(list, now, { ...FROM, ...extra }, now.startsWith("2026") ? 2025 : undefined), id);
	/** Runs of weekly purchases: the first Monday, how many weeks. */
	const runs = (
		spans: readonly (readonly [string, number])[],
		cents: (index: number) => number,
	): ForecastEntry[] => spans.flatMap(([first, n], i) => weekly7(first, n, cents(i)));

	it("names the hourly envelopes with equal spending by name, whatever order the entries come in", () => {
		const v = view(
			[
				pay("2026-12-05", 140_000),
				idd(spend("2026-12-02", 1_000, "x", "shopping"), "a1"),
				idd(spend("2026-12-02", 1_000, "y", "groceries"), "b1"),
				idd(spend("2026-12-02", 1_000, "z", "eatingout"), "c1"),
			],
			"2026-12-10",
			{ historyStart: d("2026-12-01"), hoursPerWeek: 40 },
		);
		expect(insight(v, "true-hourly-cost").figures?.envelopes.map((e) => e.name)).toEqual([
			"Eating out",
			"Groceries",
			"Shopping",
		]);
	});

	it("counts a subscription that starts today, and a share of exactly 0% or 100% as a share", () => {
		const today: ForecastRecurring = {
			id: "t",
			name: "Today",
			amountCents: -1_000,
			kind: "subscription",
			schedule: { unit: "month", every: 1, day: 10, start: d("2026-12-10"), shift: "none" },
		};
		expect(
			insight(view([], "2026-12-10", { recurring: [today] }), "annualized-subscriptions").figures?.items,
		).toHaveLength(1);
		const free: ForecastRecurring = { ...today, id: "f", amountCents: 0 };
		expect(
			insight(view([], "2026-12-10", { recurring: [free] }), "annualized-subscriptions").figures?.items,
		).toEqual([]);
		const pays = [100_000, 100_000, 100_000, 100_000, 110_000, 110_000, 110_000, 110_000].map((cents, i) =>
			pay(`2025-0${String(i + 1)}-15`, cents),
		);
		const none = insight(view(pays, "2025-09-01", { historyStart: d("2025-01-01") }), "paycheck-drift");
		expect(none.figures).toMatchObject({ savingsSharePercent: 0, spendSharePercent: 0 });
		expect(none.sentence).toContain("0% went to savings, and 0% went to spending");
		const fund: Envelope = {
			id: "gift",
			name: "Gift",
			tag: "gift",
			kind: "fund",
			cadence: { kind: "custom", start: d("2025-06-10"), end: d("2026-01-31"), cents: 40_000 },
			private: false,
			createdBy: "gomez",
			builtIn: false,
		};
		const all = insight(
			view(pays, "2025-09-01", { historyStart: d("2025-01-01"), envelopes: [...ENVELOPES, fund] }),
			"paycheck-drift",
		);
		expect(all.sentence).toContain("100% went to savings");
	});

	it("leaves out a month that ends in a week still going, even on the week's first day", () => {
		// Monday Jun 30 2025 starts a week that ends Jul 6: June is not whole, so March to May are the three whole months.
		const list = runs(
			[
				["2025-03-03", 5],
				["2025-04-07", 4],
				["2025-05-05", 4],
				["2025-06-02", 5],
			],
			() => 11_000,
		);
		const r = ask(list, "envelope-honesty", "2025-06-30", { historyStart: d("2025-03-01") });
		expect(r.figures?.wholeMonths).toBe(3);
		const next = ask(list, "envelope-honesty", "2025-07-06", { historyStart: d("2025-03-01") });
		expect(next.figures?.wholeMonths).toBe(4);
	});

	it("takes exactly three whole months, and 60% of them, as enough", () => {
		const mix = (over: number): ForecastEntry[] =>
			runs(
				[
					["2025-06-02", 5],
					["2025-07-07", 4],
					["2025-08-04", 4],
					["2025-09-01", 5],
					["2025-10-06", 4],
					["2025-11-03", 4],
				],
				(i) => (i < over ? 11_000 : 9_000),
			);
		// Six whole months: June to November. 3 of 6 is 50%: not enough. 4 of 6 is 67%: flagged.
		expect(ask(mix(3), "envelope-honesty", "2026-02-01").figures?.rows).toEqual([]);
		expect(
			ask(mix(4), "envelope-honesty", "2026-02-01").figures?.rows.map((r) => [r.monthsOver, r.monthsCounted]),
		).toEqual([[4, 6]]);
		const three = ask(mix(3), "envelope-honesty", "2025-10-05", { historyStart: d("2025-07-01") });
		expect(three.state).toBe("figures");
		expect(three.figures?.wholeMonths).toBe(3);
	});

	it("rounds the average budget down and lists envelopes by months over, then name", () => {
		const odd: Envelope = weekly("groceries", "Groceries", 10_001);
		const shop: Envelope = weekly("shopping", "Shopping", 10_001);
		const list = [
			...weekly7("2025-07-07", 4, 11_000),
			...weekly7("2025-08-04", 4, 11_000),
			...weekly7("2025-09-01", 5, 11_000),
			...weekly7("2025-10-06", 4, 11_000),
		];
		const both = [
			...list,
			...list.map((e) => ({ ...e, id: `${e.id}s`, parts: [{ envelopeId: "shopping", cents: 11_000 }] })),
		];
		const r = ask(both, "envelope-honesty", "2026-02-01", {
			historyStart: d("2025-07-01"),
			envelopes: [shop, odd],
		});
		expect(r.figures?.rows.map((x) => [x.name, x.budgetMonthCents])).toEqual([
			["Groceries", 42_004],
			["Shopping", 42_004],
		]);
	});

	it("sorts the cheapest and costliest weeks from any order, and counts a $15.00 purchase as not small", () => {
		const totals = [5_000, 3_000, 7_000, 1_000, 6_000, 2_000, 4_000];
		const list = totals.flatMap((cents, i) =>
			weekly7(new Date(Date.UTC(2025, 0, 6 + i * 7)).toISOString().slice(0, 10), 1, cents),
		);
		const r = ask(list, "best-and-worst-weeks", "2026-02-01", { historyStart: d("2025-01-01") });
		expect(r.figures?.cheap.weekStarts).toEqual(["2025-01-13", "2025-01-27", "2025-02-10"]);
		expect(r.figures?.costly.weekStarts).toEqual(["2025-01-06", "2025-01-20", "2025-02-03"]);
		// Exactly $15.00 is not a small purchase, $14.99 is.
		const fifteen = ask(
			[1_500, 1_499, 2_000, 5_000, 6_000, 7_000].map((cents, i) =>
				spend(
					new Date(Date.UTC(2025, 0, 6 + i * 7)).toISOString().slice(0, 10),
					cents,
					"Graveside",
					"groceries",
				),
			),
			"best-and-worst-weeks",
			"2026-02-01",
			{ historyStart: d("2025-01-01") },
		);
		expect(fifteen.figures?.cheap).toMatchObject({ purchaseCount: 3, smallCount: 1 });
	});

	it("counts the week that begins on the first covered day and the one that ends on the last", () => {
		// History from Mon Jan 6 2025, read on Sun Jun 1: the first week starts on the first day, the last ends on today.
		const list = Array.from({ length: 21 }, (_, i) =>
			spend(new Date(Date.UTC(2025, 0, 6 + i * 7)).toISOString().slice(0, 10), 1_000 + i * 100, "Graveside"),
		);
		const r = insight(view(list, "2025-06-01", { historyStart: d("2025-01-06") }), "best-and-worst-weeks");
		expect(r.figures?.weeksCounted).toBe(21);
		expect(r.figures?.cheap.weekStarts.at(0)).toBe("2025-01-06");
		expect(r.figures?.costly.weekStarts.at(-1)).toBe("2025-05-26");
	});

	it("names the envelope that differs most by the size of the gap, and breaks a tie by name from either side", () => {
		const base = [1_000, 1_100, 1_200, 5_000, 5_100, 5_200].flatMap((cents, i) =>
			weekly7(new Date(Date.UTC(2025, 0, 6 + i * 7)).toISOString().slice(0, 10), 1, cents, "shopping").map(
				(e) => idd(e, `a-${String(i)}`),
			),
		);
		// Eating out is high in both groups (big sum, small gap), Groceries differs by more.
		const steady = [0, 1, 2, 3, 4, 5].map((i) =>
			idd(
				spend(
					new Date(Date.UTC(2025, 0, 6 + i * 7)).toISOString().slice(0, 10),
					50_000,
					"Raven",
					"eatingout",
				),
				`b-${String(i)}`,
			),
		);
		const r = ask([...base, ...steady], "best-and-worst-weeks", "2026-02-01", {
			historyStart: d("2025-01-01"),
		});
		expect(r.figures?.biggestDifference).toMatchObject({ id: "shopping" });
		// Two envelopes with the same gap: the first by name wins, whichever comes first in the entries.
		const at = (i: number): string => new Date(Date.UTC(2025, 0, 6 + i * 7)).toISOString().slice(0, 10);
		const common = [0, 1, 2, 3, 4, 5].map((i) => idd(spend(at(i), 100, "c", "shopping"), `a-${String(i)}`));
		const eat = (prefix: string) =>
			[3, 4, 5].map((i) => idd(spend(at(i), 1_000, "e", "eatingout"), `${prefix}-${String(i)}`));
		const gro = (prefix: string) =>
			[3, 4, 5].map((i) => idd(spend(at(i), 1_000, "g", "groceries"), `${prefix}-${String(i)}`));
		const opts = { historyStart: d("2025-01-01") };
		expect(
			ask([...common, ...eat("b"), ...gro("c")], "best-and-worst-weeks", "2026-02-01", opts).figures
				?.biggestDifference?.name,
		).toBe("Eating out");
		expect(
			ask([...common, ...gro("b"), ...eat("c")], "best-and-worst-weeks", "2026-02-01", opts).figures
				?.biggestDifference?.name,
		).toBe("Eating out");
		// When nothing differs there is nothing to say about the difference.
		const flat = Array.from({ length: 6 }, (_, i) =>
			spend(new Date(Date.UTC(2025, 0, 6 + i * 7)).toISOString().slice(0, 10), 1_000, "Graveside"),
		);
		expect(
			ask(flat, "best-and-worst-weeks", "2026-02-01", { historyStart: d("2025-01-01") }).sentence,
		).not.toContain("differed most");
	});

	it("orders envelopes and funds that tie by name, and never reads a custom budget as a fund", () => {
		const v = view(
			[spend("2026-03-01", 1_000, "x", "shopping"), spend("2026-03-01", 1_000, "y", "eatingout")],
			"2026-12-10",
			{ historyStart: d("2026-01-01") },
		);
		expect(v.byEnvelope.map((r) => r.name)).toEqual(["Eating out", "Shopping"]);
		const fund = (id: string, name: string): Envelope => ({
			id,
			name,
			tag: id,
			kind: "fund",
			cadence: { kind: "custom", start: d("2026-03-01"), end: d("2027-01-31"), cents: 10_000 },
			private: false,
			createdBy: "gomez",
			builtIn: false,
		});
		const budget: Envelope = { ...fund("fair", "Fair"), kind: "budget" };
		const f = view([spend("2026-04-01", 1, "x", "shopping")], "2026-12-10", {
			historyStart: d("2026-01-01"),
			envelopes: [...ENVELOPES, fund("b", "Beta"), fund("a", "Alpha"), budget],
		});
		expect(f.funds.rows.map((r) => r.name)).toEqual(["Alpha", "Beta"]);
		const filler = spend("2026-04-01", 1, "x", "shopping");
		const zero = view([filler], "2026-12-10", {
			historyStart: d("2026-01-01"),
			envelopes: [fund("a", "Alpha")],
		});
		expect(zero.funds.sentence).toBe(
			"The funds had $100.00 put in and $0.00 spent or given back so far in 2026: $100.00 more went in than came out.",
		);
		const even = view([spend("2026-04-01", 10_000, "gift #a", "a")], "2026-12-10", {
			historyStart: d("2026-01-01"),
			envelopes: [fund("a", "Alpha")],
		});
		expect(even.funds.sentence).toBe(
			"The funds had $100.00 put in and $100.00 spent or given back so far in 2026: what went in matched what came out.",
		);
	});

	it("counts a correction made on the fund's first day, and ignores one dated before it", () => {
		const fund = (corrections: Envelope["corrections"]): Envelope => ({
			id: "f",
			name: "F",
			tag: "f",
			kind: "fund",
			cadence: { kind: "custom", start: d("2026-03-01"), end: d("2027-01-31"), cents: 10_000 },
			private: false,
			createdBy: "gomez",
			builtIn: false,
			...(corrections === undefined ? {} : { corrections }),
		});
		const filler = spend("2026-04-01", 1, "x", "shopping");
		const on = view([filler], "2026-12-10", {
			historyStart: d("2026-01-01"),
			envelopes: [fund([{ id: "c", date: d("2026-03-01"), cents: 700, note: "", by: "gomez" }])],
		});
		expect(on.funds.rows.at(0)?.spentCents).toBe(700);
		const before = view([filler], "2026-12-10", {
			historyStart: d("2026-01-01"),
			envelopes: [fund([{ id: "c", date: d("2026-02-28"), cents: 700, note: "", by: "gomez" }])],
		});
		expect(before.funds.rows.at(0)?.spentCents).toBe(0);
	});
});

describe("the leak finder's list", () => {
	it("lists the ten biggest leaking stores, names three in the sentence, and totals them all, ties by name", () => {
		const stores = Array.from({ length: 12 }, (_, i) => `Shop ${String.fromCharCode(65 + i)}`);
		const entries = stores.flatMap((name, s) =>
			[1, 2, 3, 4].map((n) =>
				idd(
					spend(`2026-01-0${String(n)}`, 100 + (s < 2 ? 0 : s), name, "eatingout"),
					`${String.fromCharCode(122 - s)}-${String(n)}`,
				),
			),
		);
		const r = insight(view(entries, "2026-02-04", { historyStart: d("2026-01-01") }), "leak-finder");
		expect(r.figures?.stores).toHaveLength(10);
		expect(r.figures?.storeCount).toBe(12);
		expect(r.figures?.count).toBe(48);
		expect(r.figures?.totalCents).toBe(
			4 * (100 + 100 + [2, 3, 4, 5, 6, 7, 8, 9, 10, 11].reduce((t, x) => t + 100 + x, 0)),
		);
		expect(r.sentence).toContain(
			"Most: Shop L ($4.44 in 4 purchases), Shop K ($4.40 in 4 purchases) and Shop J ($4.36 in 4 purchases).",
		);
		expect(r.sentence).not.toContain("Shop I (");
		// Two stores with the same total: by name, whichever came first.
		const tie = [1, 2, 3, 4].flatMap((n) => [
			idd(spend(`2026-01-0${String(n)}`, 100, "Zed", "eatingout"), `a-${String(n)}`),
			idd(spend(`2026-01-0${String(n)}`, 100, "Abe", "eatingout"), `b-${String(n)}`),
		]);
		const t = insight(view(tie, "2026-02-04", { historyStart: d("2026-01-01") }), "leak-finder");
		expect(t.figures?.stores.map((s) => s.name)).toEqual(["Abe", "Zed"]);
	});
});

describe("why money came out of savings", () => {
	const savingsIn = (
		date: string,
		cents: number,
		reason?: string,
		extra: Partial<ForecastEntry> = {},
	): { entry: ForecastEntry; fact: LedgerEntryFacts } => {
		const entry: ForecastEntry = {
			id: `y${String((counter += 1))}`,
			date: d(date),
			amountCents: cents,
			status: "posted",
			note: "Transfer from savings",
			parts: [],
			...extra,
		};
		return {
			entry,
			fact: {
				entryId: entry.id,
				source: "bank",
				confirmed: true,
				movement: true,
				savingsIn: true,
				...(reason === undefined ? {} : { userNote: reason }),
			},
		};
	};
	const read = (lines: ReturnType<typeof savingsIn>[], extra: Partial<YearReviewInput> = {}) =>
		view(
			lines.map((l) => l.entry),
			"2026-12-10",
			{ entryFacts: lines.map((l) => l.fact), historyStart: d("2026-01-01"), ...extra },
		).savingsReasons;

	it("groups the reasons, ignoring case and spacing, biggest first, and counts the lines with none", () => {
		const r = read([
			savingsIn("2026-02-01", 30_000, "Car repair"),
			savingsIn("2026-03-01", 20_000, " car  repair "),
			savingsIn("2026-04-01", 60_000, "Roof"),
			savingsIn("2026-05-01", 5_000),
			savingsIn("2025-05-01", 99_000, "Last year"),
		]);
		expect(r.rows.map((x) => [x.reason, x.cents, x.count])).toEqual([
			["Roof", 60_000, 1],
			["Car repair", 50_000, 2],
		]);
		expect(r).toMatchObject({ totalCents: 115_000, count: 4, noReasonCents: 5_000, noReasonCount: 1 });
		expect(r.sentence).toContain("$1,150.00");
		expect(yearReviewViewSchema.safeParse(view([], "2026-12-10")).success).toBe(true);
	});

	it("ignores a savings-in line that is not money in a planned line and a line that is not a savings-in, and says so plainly when there are none", () => {
		const out = savingsIn("2026-02-01", -4_000, "Oops");
		const other = savingsIn("2026-03-01", 9_000, "Not a savings line");
		const planned = savingsIn("2026-04-01", 8_000, "Not yet", { status: "planned" });
		const r = read([out, planned, { ...other, fact: { ...other.fact, savingsIn: false } }]);
		expect(r).toMatchObject({ totalCents: 0, count: 0, rows: [] });
		expect(r.sentence).toBe("No money came out of savings so far in 2026.");
	});

	it("counts another person's Private line as money but never names its reason", () => {
		const hidden = savingsIn("2026-02-01", 7_000, undefined, {});
		const r = read([{ ...hidden, fact: { ...hidden.fact, privateBy: "morticia" } }]);
		expect(r).toMatchObject({ totalCents: 7_000, privateCents: 7_000, privateCount: 1, noReasonCount: 0 });
		expect(r.rows).toEqual([]);
	});

	it("rolls reasons past the top few into one 'other' figure", () => {
		const lines = Array.from({ length: 10 }, (_, i) =>
			savingsIn("2026-02-01", 1_000 * (i + 1), `reason ${String(i)}`),
		);
		const r = read(lines);
		expect(r.rows).toHaveLength(8);
		expect(r).toMatchObject({ otherCents: 3_000, otherCount: 2, totalCents: 55_000 });
	});
});
