import { describe, expect, it } from "vitest";
import {
	MORTGAGE_SPLIT_MIN_PAYCHECK_CENTS,
	MORTGAGE_TRANSFER_ID,
	MORTGAGE_TRANSFER_NAME,
	buildForecast,
	monthlyMortgageForMonth,
	monthlyMortgageOn,
	mortgagePaydayShifts,
	mortgageSplit,
	parseIsoDate,
	type ForecastEntry,
	type ForecastInput,
	type ForecastRecurring,
	type MonthlyMortgage,
	type MortgageEntry,
	type MortgageSplitInput,
	type Schedule,
} from "../src/index.ts";

const d = parseIsoDate;
const on = (date: string) => ({ scheduled: d(date), actual: d(date) });
const pot = (date: string, cents: number, kind: MortgageEntry["kind"]): MortgageEntry => ({
	date: d(date),
	amountCents: kind === "borrow" ? cents : -cents,
	kind,
});
const monthly = (cents: number, from = "2026-01-01"): MonthlyMortgage[] => [{ from: d(from), cents }];

/** A month with three paychecks: Fridays the 4th, 18th and a 31st payday for a 3-pay month. */
const run = (over: Partial<MortgageSplitInput> = {}) =>
	mortgageSplit({
		today: d("2026-12-01"),
		monthly: monthly(300_000),
		paychecks: [on("2026-12-04"), on("2026-12-18"), on("2026-12-31")],
		potEntries: [],
		shifts: new Map(),
		...over,
	});

describe("monthlyMortgageOn", () => {
	const history: MonthlyMortgage[] = [
		{ from: d("2026-01-01"), cents: 100_000 },
		{ from: d("2026-06-01"), cents: 120_000 },
		{ from: d("2026-09-01"), cents: 0, off: true },
	];
	it("is the latest row on or before the day", () => {
		expect(monthlyMortgageOn(history, d("2026-05-31"))).toBe(100_000);
		expect(monthlyMortgageOn(history, d("2026-06-01"))).toBe(120_000);
	});
	it("is nothing before the first row, once turned off, or at $0", () => {
		expect(monthlyMortgageOn(history, d("2025-12-31"))).toBeUndefined();
		expect(monthlyMortgageOn(history, d("2026-09-01"))).toBeUndefined();
		expect(monthlyMortgageOn(monthly(0), d("2026-12-01"))).toBeUndefined();
		expect(monthlyMortgageOn([], d("2026-12-01"))).toBeUndefined();
	});
});

describe("monthlyMortgageForMonth", () => {
	const history: MonthlyMortgage[] = [
		{ from: d("2026-01-01"), cents: 100_000 },
		{ from: d("2026-12-05"), cents: 120_000 },
	];
	it("reads today's amount for this month and the 1st's for a later one", () => {
		expect(monthlyMortgageForMonth(history, d("2026-12-18"), d("2026-12-03"))).toBe(100_000);
		expect(monthlyMortgageForMonth(history, d("2026-12-18"), d("2026-12-10"))).toBe(120_000);
		expect(monthlyMortgageForMonth(history, d("2027-01-08"), d("2026-12-03"))).toBe(120_000);
		expect(monthlyMortgageForMonth(history, d("2026-12-08"), d("2026-12-20"))).toBe(120_000);
	});
});

describe("mortgageSplit", () => {
	it("divides the month by its paychecks, each on its own day", () => {
		expect(run().map((t) => [t.actual, t.cents, t.paychecks])).toEqual([
			["2026-12-04", 100_000, 1],
			["2026-12-18", 100_000, 1],
			["2026-12-31", 100_000, 1],
		]);
	});

	it("counts a paycheck by its scheduled month: one shifted into the next month belongs there", () => {
		const shifted = { scheduled: d("2027-01-01"), actual: d("2026-12-31") };
		const out = run({ paychecks: [on("2026-12-04"), on("2026-12-18"), shifted] });
		expect(out.map((t) => [t.actual, t.cents])).toEqual([
			["2026-12-04", 150_000],
			["2026-12-18", 150_000],
			["2026-12-31", 300_000],
		]);
	});

	it("makes one combined transfer for paychecks on one day", () => {
		const out = run({ paychecks: [on("2026-12-04"), on("2026-12-04"), on("2026-12-18")] });
		expect(out.map((t) => [t.actual, t.cents, t.paychecks])).toEqual([
			["2026-12-04", 200_000, 2],
			["2026-12-18", 100_000, 1],
		]);
	});

	it("spreads a borrow over the paychecks left (1000 a paycheck, 500 out, two left: +250 each)", () => {
		const out = run({
			today: d("2026-12-10"),
			potEntries: [pot("2026-12-04", 100_000, "set-aside"), pot("2026-12-08", 50_000, "borrow")],
		});
		expect(out.map((t) => [t.actual, t.cents])).toEqual([
			["2026-12-18", 125_000],
			["2026-12-31", 125_000],
		]);
	});

	it("shrinks the transfers when money comes back (a payback)", () => {
		const out = run({
			today: d("2026-12-10"),
			potEntries: [
				pot("2026-12-04", 100_000, "set-aside"),
				pot("2026-12-08", 50_000, "borrow"),
				pot("2026-12-09", 30_000, "payback"),
			],
		});
		expect(out.map((t) => t.cents)).toEqual([110_000, 110_000]);
	});

	it("gives the cents that don't divide one each to the earliest paychecks", () => {
		const out = run({ monthly: monthly(100_001) });
		expect(out.map((t) => t.cents)).toEqual([33_334, 33_334, 33_333]);
		expect(out.reduce((sum, t) => sum + t.cents, 0)).toBe(100_001);
	});

	it("gives a combined day its cents too, and never a transfer of $0", () => {
		const two = run({
			monthly: monthly(2),
			paychecks: [on("2026-12-04"), on("2026-12-04"), on("2026-12-18")],
		});
		expect(two.map((t) => [t.actual, t.cents])).toEqual([["2026-12-04", 2]]);
	});

	it("makes nothing when the trust already holds the month, or holds more", () => {
		const full = [pot("2026-12-02", 300_000, "set-aside")];
		expect(run({ potEntries: full })).toEqual([]);
		expect(run({ potEntries: [pot("2026-12-02", 400_000, "set-aside")] })).toEqual([]);
	});

	it("skips a day that already has a set-aside entry, and counts its money", () => {
		const out = run({ potEntries: [pot("2026-12-04", 100_000, "set-aside")] });
		expect(out.map((t) => [t.actual, t.cents])).toEqual([
			["2026-12-18", 100_000],
			["2026-12-31", 100_000],
		]);
	});

	it("leaves out paychecks before today (their set-asides are already in the pot)", () => {
		const out = run({
			today: d("2026-12-10"),
			potEntries: [pot("2026-12-04", 100_000, "set-aside")],
			paychecks: [on("2026-12-18"), on("2026-12-31")],
		});
		expect(out).toHaveLength(2);
	});

	it("counts a paycheck that lands today", () => {
		const out = run({ today: d("2026-12-04") });
		expect(out.map((t) => t.actual)).toEqual(["2026-12-04", "2026-12-18", "2026-12-31"]);
	});

	it("makes nothing with no monthly amount, a turned-off one, or no paycheck left", () => {
		expect(run({ monthly: [] })).toEqual([]);
		expect(run({ monthly: [{ from: d("2026-01-01"), cents: 0, off: true }] })).toEqual([]);
		expect(run({ paychecks: [] })).toEqual([]);
		expect(run({ today: d("2027-01-05") })).toEqual([]);
	});

	it("reads the amount in force at the month's start for a later month, and today for this one", () => {
		const raised: MonthlyMortgage[] = [
			{ from: d("2026-01-01"), cents: 300_000 },
			{ from: d("2026-12-02"), cents: 600_000 },
			{ from: d("2027-01-01"), cents: 900_000 },
		];
		const out = mortgageSplit({
			today: d("2026-12-01"),
			monthly: raised,
			paychecks: [on("2026-12-04"), on("2027-01-08")],
			potEntries: [],
			shifts: new Map(),
		});
		// December: today's amount (300,000), not the one that starts tomorrow. January: its first day's (900,000).
		expect(out.map((t) => [t.actual, t.cents])).toEqual([
			["2026-12-04", 300_000],
			["2027-01-08", 900_000],
		]);
	});

	it("counts a set-aside on a shifted payday in the month it was scheduled for", () => {
		const shifted = { scheduled: d("2027-01-01"), actual: d("2026-12-31") };
		const shifts = mortgagePaydayShifts([shifted]);
		// A January paycheck paid on Dec 31 with its set-aside already entered: January's pot already holds it.
		const out = mortgageSplit({
			today: d("2026-12-20"),
			monthly: monthly(200_000),
			paychecks: [shifted, on("2027-01-15")],
			potEntries: [pot("2026-12-31", 100_000, "set-aside")],
			shifts,
		});
		expect(out.map((t) => [t.actual, t.cents])).toEqual([["2027-01-15", 100_000]]);
	});

	it("uses today's amount for this month even when it changed after the 1st", () => {
		const raised: MonthlyMortgage[] = [
			{ from: d("2026-01-01"), cents: 300_000 },
			{ from: d("2026-12-05"), cents: 600_000 },
		];
		const out = run({ today: d("2026-12-10"), monthly: raised, paychecks: [on("2026-12-18")] });
		expect(out.map((t) => t.cents)).toEqual([600_000]);
	});

	it("is not settled by a borrow or payback on a paycheck day, only by a set-aside", () => {
		const out = run({
			potEntries: [pot("2026-12-04", 10_000, "borrow"), pot("2026-12-18", 10_000, "payback")],
		});
		expect(out.map((t) => t.actual)).toEqual(["2026-12-04", "2026-12-18", "2026-12-31"]);
	});

	it("reads a row turned off as nothing, whatever amount it carries", () => {
		const off = [{ from: d("2026-01-01"), cents: 5_000, off: true as const }];
		expect(monthlyMortgageOn(off, d("2026-12-01"))).toBeUndefined();
	});

	it("rejects nothing odd: months are done separately, each from its own pot", () => {
		const out = mortgageSplit({
			today: d("2026-12-01"),
			monthly: monthly(200_000),
			paychecks: [on("2026-12-04"), on("2027-01-08"), on("2027-01-22")],
			potEntries: [pot("2026-12-20", 50_000, "borrow")],
			shifts: new Map(),
		});
		expect(out.map((t) => [t.actual, t.cents])).toEqual([
			["2026-12-04", 250_000],
			["2027-01-08", 100_000],
			["2027-01-22", 100_000],
		]);
	});
});

describe("the split in the forecast", () => {
	const biweeklyFriday: Schedule = {
		unit: "week",
		every: 2,
		weekday: 5,
		start: d("2026-01-02"),
		shift: "before",
	};
	const pay = (id: string, cents: number): ForecastRecurring => ({
		id,
		name: id,
		amountCents: cents,
		schedule: biweeklyFriday,
		paycheck: "mortgage paycheck",
	});
	const smallPay: ForecastRecurring = {
		id: "side",
		name: "side",
		amountCents: MORTGAGE_SPLIT_MIN_PAYCHECK_CENTS - 1,
		schedule: biweeklyFriday,
		paycheck: "paycheck",
	};
	const base = (over: Partial<ForecastInput> = {}): ForecastInput => ({
		today: d("2026-12-03"),
		openingCents: 500_000,
		entries: [],
		recurring: [pay("pay", 310_000)],
		envelopes: [],
		moves: [],
		setAside: [],
		mortgageMonthly: monthly(300_000),
		...over,
	});
	const transfers = (input: ForecastInput) =>
		buildForecast(input).days.flatMap((day) =>
			day.lines.flatMap((line) =>
				line.kind === "recurring" && line.itemId === MORTGAGE_TRANSFER_ID
					? [[day.date, line.amountCents, line.name] as const]
					: [],
			),
		);

	it("puts a Mortgage to trust line on each paycheck: December's two, then January's three", () => {
		// The paycheck scheduled on Jan 1 is paid Dec 31 (the bank is closed) but belongs to January.
		expect(transfers(base()).slice(0, 5)).toEqual([
			["2026-12-04", -150_000, MORTGAGE_TRANSFER_NAME],
			["2026-12-18", -150_000, MORTGAGE_TRANSFER_NAME],
			["2026-12-31", -100_000, MORTGAGE_TRANSFER_NAME],
			["2027-01-15", -100_000, MORTGAGE_TRANSFER_NAME],
			["2027-01-29", -100_000, MORTGAGE_TRANSFER_NAME],
		]);
	});

	it("lowers the balance by the transfers and feeds the mortgage pot", () => {
		const withSplit = buildForecast(base());
		const without = buildForecast(base({ mortgageMonthly: [] }));
		const dec31 = (f: ReturnType<typeof buildForecast>) =>
			f.days.find((day) => day.date === "2026-12-31")?.endingCents ?? 0;
		expect(dec31(without) - dec31(withSplit)).toBe(400_000);
		expect(
			withSplit.mortgage.entries
				.filter((e) => e.kind === "set-aside")
				.map((e) => e.amountCents)
				.slice(0, 5),
		).toEqual([-150_000, -150_000, -100_000, -100_000, -100_000]);
	});

	it("ignores a paycheck under the minimum, and counts one at it", () => {
		expect(transfers(base({ recurring: [smallPay] }))).toEqual([]);
		const atMin = { ...smallPay, amountCents: MORTGAGE_SPLIT_MIN_PAYCHECK_CENTS };
		expect(transfers(base({ recurring: [atMin] })).length).toBeGreaterThan(0);
	});

	it("combines two paychecks that land on one day", () => {
		const out = transfers(
			base({ recurring: [pay("a", 310_000), pay("b", 250_000)], mortgageMonthly: monthly(600_000) }),
		);
		expect(out.slice(0, 2)).toEqual([
			["2026-12-04", -300_000, MORTGAGE_TRANSFER_NAME],
			["2026-12-18", -300_000, MORTGAGE_TRANSFER_NAME],
		]);
	});

	it("follows the pot: a borrow dated this month raises the transfers still to come", () => {
		const borrow: ForecastEntry = {
			id: "borrow",
			date: d("2026-12-02"),
			amountCents: 50_000,
			status: "posted",
			note: "borrow mortgage",
			parts: [],
			mortgage: "borrow",
		};
		expect(transfers(base({ entries: [borrow] })).slice(0, 2)).toEqual([
			["2026-12-04", -175_000, MORTGAGE_TRANSFER_NAME],
			["2026-12-18", -175_000, MORTGAGE_TRANSFER_NAME],
		]);
	});

	it("replaces the set-aside items while a monthly amount is in force", () => {
		const setAsideItem: ForecastRecurring = {
			id: "sa",
			name: "sa",
			amountCents: -72_500,
			schedule: biweeklyFriday,
			setAside: true,
		};
		const input = base({
			recurring: [pay("pay", 310_000), setAsideItem],
			setAside: [{ from: d("2026-01-01"), cents: 72_500 }],
		});
		const ids = (f: ForecastInput) =>
			new Set(
				buildForecast(f).days.flatMap((day) =>
					day.lines.flatMap((line) => (line.kind === "recurring" ? [line.itemId] : [])),
				),
			);
		expect(ids(input).has("sa")).toBe(false);
		expect(ids(input).has(MORTGAGE_TRANSFER_ID)).toBe(true);
		const off = ids({ ...input, mortgageMonthly: [] });
		expect(off.has("sa")).toBe(true);
		expect(off.has(MORTGAGE_TRANSFER_ID)).toBe(false);
	});

	it("is the same as before when no monthly amount is set", () => {
		const withEmpty = buildForecast(base({ mortgageMonthly: [] }));
		const { mortgageMonthly, ...without } = base();
		expect(mortgageMonthly).toBeDefined();
		expect(buildForecast(without)).toEqual(withEmpty);
	});

	it("takes a paycheck of exactly $2,000.00 and not one cent less", () => {
		expect(transfers(base({ recurring: [pay("pay", 200_000)] })).length).toBeGreaterThan(0);
		expect(transfers(base({ recurring: [pay("pay", 199_999)] }))).toEqual([]);
	});

	it("only counts items flagged as paychecks", () => {
		const dividends: ForecastRecurring = {
			id: "div",
			name: "div",
			amountCents: 310_000,
			schedule: biweeklyFriday,
		};
		expect(transfers(base({ recurring: [dividends] }))).toEqual([]);
	});

	it("keeps transfers past the forecast out of the pot and the lines", () => {
		const f = buildForecast(base());
		const last = f.days.at(-1)?.date ?? "";
		expect(f.mortgage.entries.every((e) => e.date <= last)).toBe(true);
	});

	it("leaves the shifted paydays alone while the split is off", () => {
		// A plain paycheck scheduled Jan 1 and paid Dec 31 is a shifted payday only when the split reads it.
		const plain: ForecastRecurring = { ...pay("plain", 310_000), paycheck: "paycheck" };
		const off = buildForecast(base({ recurring: [plain], mortgageMonthly: [] }));
		expect(off.mortgage.shifts.size).toBe(0);
		const turnedOff = buildForecast(
			base({ recurring: [plain], mortgageMonthly: [{ from: d("2026-01-01"), cents: 0, off: true }] }),
		);
		expect(turnedOff.mortgage.shifts.size).toBe(0);
		expect(buildForecast(base({ recurring: [plain] })).mortgage.shifts.get(d("2026-12-31"))).toBe(
			d("2027-01-01"),
		);
	});

	it("counts a paycheck the bank's closed days push into the next month's first days", () => {
		// Oct 31 2026 is a Saturday: a last-day paycheck paid after is paid Mon Nov 2, just past the forecast.
		const mid: ForecastRecurring = {
			id: "mid",
			name: "mid",
			amountCents: 250_000,
			schedule: { unit: "month", every: 1, day: 15, start: d("2026-01-01"), shift: "before" },
			paycheck: "paycheck",
		};
		const tail: ForecastRecurring = {
			...mid,
			id: "tail",
			name: "tail",
			schedule: { unit: "month", every: 1, day: "last", start: d("2026-01-01"), shift: "after" },
		};
		const out = transfers(
			base({ today: d("2026-08-03"), recurring: [mid, tail], mortgageMonthly: monthly(200_000) }),
		);
		expect(out.find(([date]) => date === "2026-10-15")?.[1]).toBe(-100_000);
	});

	it("sizes a next-month paycheck paid early from all of its month, even when the forecast ends the day before", () => {
		// Jan 1 2027's paycheck is paid Dec 31. With the forecast ending Dec 31 the other two January paychecks lie past it.
		for (const today of ["2026-10-03", "2026-10-04"]) {
			const out = transfers(base({ today: d(today), mortgageMonthly: monthly(145_000) }));
			expect(out.find(([date]) => date === "2026-12-31")?.[1], today).toBe(-48_334);
		}
	});

	it("moves a shifted set-aside to its scheduled month for any paycheck kind, even before today", () => {
		const plain: ForecastRecurring = { ...pay("plain", 310_000), paycheck: "paycheck" };
		const setAside: ForecastEntry = {
			id: "dec31",
			date: d("2026-12-31"),
			amountCents: -72_500,
			status: "posted",
			note: "to trust",
			parts: [],
			mortgage: "set-aside",
		};
		for (const paycheck of ["paycheck", "mortgage paycheck"] as const) {
			const out = transfers(
				base({
					today: d("2027-01-03"),
					recurring: [{ ...plain, paycheck }],
					entries: [setAside],
					mortgageMonthly: monthly(145_000),
				}),
			);
			// January already holds $725.00, so its two paychecks left share the other $725.00.
			expect(out.slice(0, 2), paycheck).toEqual([
				["2027-01-15", -36_250, MORTGAGE_TRANSFER_NAME],
				["2027-01-29", -36_250, MORTGAGE_TRANSFER_NAME],
			]);
		}
	});

	const setAsideItem: ForecastRecurring = {
		id: "sa",
		name: "sa",
		amountCents: -72_500,
		schedule: biweeklyFriday,
		setAside: true,
	};
	const itemLines = (input: ForecastInput) =>
		buildForecast(input).days.flatMap((day) =>
			day.lines.flatMap((line) =>
				line.kind === "recurring" && line.itemId === "sa" ? [day.date as string] : [],
			),
		);

	it("keeps the set-aside items in a month the monthly amount doesn't reach yet", () => {
		// The amount starts Jan 15: December and January have none in force when they are read, so their set-asides stay.
		const input = base({
			recurring: [pay("pay", 310_000), setAsideItem],
			setAside: [{ from: d("2026-01-01"), cents: 72_500 }],
			mortgageMonthly: [{ from: d("2027-01-15"), cents: 145_000 }],
		});
		expect(itemLines(input)).toEqual(expect.arrayContaining(["2027-01-15", "2027-01-29"]));
		expect(transfers(input).filter(([date]) => date < "2027-02-01")).toEqual([]);
	});

	it("keeps the set-aside items when no paycheck qualifies, rather than losing the money", () => {
		const input = base({
			recurring: [pay("pay", 150_000), setAsideItem],
			setAside: [{ from: d("2026-01-01"), cents: 72_500 }],
		});
		expect(transfers(input)).toEqual([]);
		expect(itemLines(input).length).toBeGreaterThan(0);
	});

	it("refuses a monthly amount that isn't whole cents or is below zero", () => {
		expect(() => buildForecast(base({ mortgageMonthly: monthly(1.5) }))).toThrow(RangeError);
		expect(() => buildForecast(base({ mortgageMonthly: monthly(-1) }))).toThrow(RangeError);
	});
});
