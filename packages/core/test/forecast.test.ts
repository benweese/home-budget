import { describe, expect, it } from "vitest";
import {
	addDays,
	buildForecast,
	checkCashFlow,
	daysBetween,
	daysUnder,
	envelopeReserve,
	envelopeSummary,
	envelopeWeek,
	FORECAST_DAYS,
	isInLockWindow,
	latestSpendDate,
	mortgagePot,
	nextPayday,
	parseIsoDate,
	reserveHoldDay,
	scariestDay,
	spendHorizon,
	type Envelope,
	type EnvelopeMove,
	type Forecast,
	type ForecastEntry,
	type ForecastInput,
	type ForecastRecurring,
	type IsoDate,
	type Schedule,
	amountInForce,
} from "../src/index.ts";

const d = parseIsoDate;
const today = d("2026-12-03"); // a Thursday

const input = (over: Partial<ForecastInput> = {}): ForecastInput => ({
	today,
	openingCents: 100_000,
	entries: [],
	recurring: [],
	envelopes: [],
	moves: [],
	setAside: [],
	...over,
});

const entry = (
	over: Partial<ForecastEntry> & Pick<ForecastEntry, "id" | "date" | "amountCents">,
): ForecastEntry => ({
	status: "planned",
	note: over.id,
	parts: [],
	...over,
});

const item = (
	id: string,
	amountCents: number,
	schedule: Schedule,
	over: Partial<ForecastRecurring> = {},
): ForecastRecurring => ({ id, name: id, amountCents, schedule, ...over });

const day = (f: Forecast, date: string) => {
	const found = f.days.find((x) => x.date === date);
	if (!found) throw new Error(`no day ${date}`);
	return found;
};
const end = (f: Forecast) => f.days.at(-1)?.endingCents;

const biweeklyFriday: Schedule = {
	unit: "week",
	every: 2,
	weekday: 5,
	start: d("2026-01-02"),
	shift: "before",
};

const weekly = (id: string, cents: number, over: Partial<Envelope> = {}): Envelope => ({
	id,
	name: id,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents }] },
	private: false,
	createdBy: "gomez",
	builtIn: true,
	...over,
});

describe("the window", () => {
	it("is 90 days from today with the opening balance flat when nothing is known", () => {
		const f = buildForecast(input());
		expect(FORECAST_DAYS).toBe(90);
		expect(f.days).toHaveLength(90);
		expect(f.days.at(0)?.date).toBe("2026-12-03");
		expect(f.last).toBe("2027-03-02");
		expect(f.days.at(-1)?.date).toBe("2027-03-02");
		expect(f.openingCents).toBe(100_000);
		expect(
			f.days.every((x) => x.endingCents === 100_000 && x.changeCents === 0 && x.lines.length === 0),
		).toBe(true);
		expect(f.balances).toHaveLength(90);
		expect(f.balances.at(0)).toEqual({ date: "2026-12-03", cents: 100_000 });
		expect(f.mortgage.entries).toEqual([]);
		expect(f.mortgage.paydays).toEqual([]);
	});

	it("flags today, weekends and bank holidays", () => {
		const f = buildForecast(input());
		expect(day(f, "2026-12-03").flags).toEqual({
			today: true,
			payday: false,
			mortgagePayday: false,
			weekend: false,
		});
		expect(day(f, "2026-12-04").flags.today).toBe(false);
		expect(day(f, "2026-12-05").flags.weekend).toBe(true);
		expect(day(f, "2026-12-06").flags.weekend).toBe(true);
		expect(day(f, "2026-12-07").flags.weekend).toBe(false);
		expect(day(f, "2026-12-25").flags.holiday).toBe("Christmas Day");
		expect(day(f, "2026-12-24").flags.holiday).toBeUndefined();
		expect(day(f, "2027-01-01").flags.holiday).toBe("New Year's Day");
	});

	it("steps one calendar day at a time across a leap day and a daylight-saving change", () => {
		for (const start of ["2028-02-20", "2027-03-01", "2026-12-03"]) {
			const f = buildForecast(input({ today: d(start) }));
			f.days.forEach((x, i) => {
				expect(x.date).toBe(addDays(d(start), i));
			});
		}
		expect(buildForecast(input({ today: d("2028-02-20") })).days.some((x) => x.date === "2028-02-29")).toBe(
			true,
		);
	});

	it("rejects amounts that aren't whole cents", () => {
		expect(() => buildForecast(input({ openingCents: 10.5 }))).toThrow(RangeError);
		expect(() =>
			buildForecast(input({ entries: [entry({ id: "a", date: today, amountCents: 1.5 })] })),
		).toThrow(RangeError);
		expect(() =>
			buildForecast(
				input({
					recurring: [
						item("a", 1.5, { unit: "month", every: 1, day: 1, start: d("2026-01-01"), shift: "none" }),
					],
				}),
			),
		).toThrow(RangeError);
		expect(() => buildForecast(input({ setAside: [{ from: d("2026-01-01"), cents: 1.5 }] }))).toThrow(
			RangeError,
		);
		expect(() => buildForecast(input({ setAside: [{ from: d("2026-01-01"), cents: -1 }] }))).toThrow(
			RangeError,
		);
	});
});

describe("entries", () => {
	it("counts what the bank balance doesn't have yet, on its day", () => {
		const f = buildForecast(
			input({
				entries: [
					entry({ id: "old", date: d("2026-12-02"), amountCents: -5_000, status: "posted" }),
					entry({ id: "posted today", date: today, amountCents: -2_000, status: "posted" }),
					entry({ id: "charged", date: today, amountCents: -1_500, status: "charged" }),
					entry({ id: "later", date: d("2026-12-10"), amountCents: 30_000 }),
					entry({ id: "too far", date: d("2027-03-03"), amountCents: -99_000 }),
					entry({ id: "last day", date: d("2027-03-02"), amountCents: -1_000 }),
				],
			}),
		);
		expect(day(f, "2026-12-03").lines.map((l) => (l.kind === "entry" ? l.entryId : ""))).toEqual(["charged"]);
		expect(day(f, "2026-12-03").endingCents).toBe(98_500);
		expect(day(f, "2026-12-09").endingCents).toBe(98_500);
		expect(day(f, "2026-12-10").endingCents).toBe(128_500);
		expect(day(f, "2026-12-10").changeCents).toBe(30_000);
		expect(end(f)).toBe(127_500);
	});

	it("counts a posted entry dated after today (the bank balance can't have it)", () => {
		const f = buildForecast(
			input({ entries: [entry({ id: "x", date: d("2026-12-04"), amountCents: -700, status: "posted" })] }),
		);
		expect(day(f, "2026-12-04").endingCents).toBe(99_300);
	});

	it("counts a past-due entry today and marks it", () => {
		const f = buildForecast(
			input({
				entries: [
					entry({ id: "pending", date: d("2026-12-01"), amountCents: -2_650, status: "pending" }),
					entry({ id: "planned", date: d("2026-11-20"), amountCents: 500, status: "planned" }),
					entry({ id: "on time", date: today, amountCents: -100, status: "planned" }),
				],
			}),
		);
		const lines = day(f, "2026-12-03").lines;
		expect(lines).toHaveLength(3);
		expect(lines.map((l) => (l.kind === "entry" ? [l.entryId, l.pastDue, l.entryDate] : []))).toEqual([
			["pending", true, "2026-12-01"],
			["planned", true, "2026-11-20"],
			["on time", false, "2026-12-03"],
		]);
		expect(day(f, "2026-12-03").endingCents).toBe(97_750);
		expect(f.days.slice(1).every((x) => x.lines.length === 0)).toBe(true);
	});

	it("counts a far-past Pending entry today, keeping the day it sits on", () => {
		const f = buildForecast(
			input({
				entries: [
					entry({ id: "stuck", date: d("2026-06-01"), amountCents: -4_000, status: "pending" }),
					entry({ id: "old posted", date: d("2026-06-01"), amountCents: -9_000, status: "posted" }),
				],
			}),
		);
		expect(day(f, "2026-12-03").lines).toEqual([
			expect.objectContaining({
				entryId: "stuck",
				pastDue: true,
				entryDate: "2026-06-01",
				amountCents: -4_000,
			}),
		]);
		expect(day(f, "2026-12-03").endingCents).toBe(96_000);
	});

	it("puts entries before recurring lines before reserves on a day", () => {
		const f = buildForecast(
			input({
				entries: [entry({ id: "e", date: d("2026-12-11"), amountCents: -1 })],
				recurring: [
					item("r", -2, { unit: "month", every: 1, day: 11, start: d("2026-01-01"), shift: "none" }),
				],
				envelopes: [weekly("groceries", 22_500)],
			}),
		);
		expect(day(f, "2026-12-11").lines.map((l) => l.kind)).toEqual(["entry", "recurring", "reserve"]);
	});
});

describe("recurring items", () => {
	const bill = item("bill", -21_350, {
		unit: "month",
		every: 1,
		day: 20,
		start: d("2026-01-01"),
		shift: "none",
	});
	const allowance = item("allowance", -1_000, {
		unit: "week",
		every: 1,
		weekday: 0,
		start: d("2026-01-04"),
		shift: "none",
	});

	it("falls on each schedule date in the window", () => {
		const f = buildForecast(input({ recurring: [bill, allowance] }));
		const lines = f.days.flatMap((x) => x.lines);
		expect(lines.filter((l) => l.kind === "recurring" && l.itemId === "allowance")).toHaveLength(13);
		expect(lines.filter((l) => l.kind === "recurring" && l.itemId === "bill")).toHaveLength(3);
		expect(day(f, "2026-12-20").lines.map((l) => (l.kind === "recurring" ? l.name : ""))).toEqual([
			"bill",
			"allowance",
		]);
		expect(day(f, "2026-12-19").endingCents).toBe(98_000);
		expect(day(f, "2026-12-20").endingCents).toBe(98_000 - 1_000 - 21_350);
		expect(end(f)).toBe(100_000 - 13_000 - 3 * 21_350);
	});

	it("skips an occurrence an entry stands for, even when the entry rolled to another day", () => {
		const standing = entry({
			id: "bill-dec",
			date: d("2026-12-21"),
			amountCents: -21_350,
			recurring: { itemId: "bill", scheduled: d("2026-12-20") },
		});
		const f = buildForecast(input({ recurring: [bill], entries: [standing] }));
		expect(day(f, "2026-12-20").lines).toEqual([]);
		expect(day(f, "2026-12-21").lines.map((l) => l.kind)).toEqual(["entry"]);
		expect(end(f)).toBe(100_000 - 3 * 21_350);
	});

	it("skips an occurrence whose entry is posted (already in the balance)", () => {
		const monthly = item("b3", -500, {
			unit: "month",
			every: 1,
			day: 3,
			start: d("2026-01-01"),
			shift: "none",
		});
		const posted = entry({
			id: "b3-dec",
			date: today,
			amountCents: -500,
			status: "posted",
			recurring: { itemId: "b3", scheduled: d("2026-12-03") },
		});
		const f = buildForecast(input({ recurring: [monthly], entries: [posted] }));
		expect(day(f, "2026-12-03").lines).toEqual([]);
		// The other months still count.
		expect(end(f)).toBe(100_000 - 2 * 500);
	});

	it("doesn't skip an occurrence for an entry of another item or another scheduled date", () => {
		const other = entry({
			id: "o",
			date: d("2026-12-20"),
			amountCents: -1,
			recurring: { itemId: "other", scheduled: d("2026-12-20") },
		});
		const wrongDate = entry({
			id: "w",
			date: d("2026-12-20"),
			amountCents: -1,
			recurring: { itemId: "bill", scheduled: d("2026-12-19") },
		});
		const f = buildForecast(input({ recurring: [bill], entries: [other, wrongDate] }));
		expect(day(f, "2026-12-20").lines.map((l) => l.kind)).toEqual(["entry", "entry", "recurring"]);
	});

	it("honours start and end dates and the shift", () => {
		const ended = item("ended", -100, {
			unit: "month",
			every: 1,
			day: 10,
			start: d("2026-01-01"),
			end: d("2026-12-31"),
			shift: "none",
		});
		const f = buildForecast(input({ recurring: [ended] }));
		expect(f.days.flatMap((x) => x.lines)).toHaveLength(1);
		expect(day(f, "2026-12-10").changeCents).toBe(-100);
		const christmas = item("c", -100, {
			unit: "month",
			every: 1,
			day: 25,
			start: d("2026-01-01"),
			shift: "before",
		});
		const g = buildForecast(input({ recurring: [christmas] }));
		expect(day(g, "2026-12-24").changeCents).toBe(-100);
		expect(day(g, "2026-12-25").changeCents).toBe(0);
	});

	it("lands a last-of-month item on each month's last day, leap day included", () => {
		const last = item("last", -9_800, {
			unit: "month",
			every: 1,
			day: "last",
			start: d("2026-01-01"),
			shift: "none",
		});
		const f = buildForecast(input({ today: d("2027-01-25"), recurring: [last] }));
		const dates = f.days.filter((x) => x.changeCents !== 0).map((x) => x.date);
		expect(dates).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"]);
		const leap = buildForecast(input({ today: d("2028-02-20"), recurring: [last] }));
		expect(leap.days.filter((x) => x.changeCents !== 0).map((x) => x.date)).toEqual([
			"2028-02-29",
			"2028-03-31",
			"2028-04-30",
		]);
	});
});

describe("paydays and the mortgage lock", () => {
	const mortgagePay = item("mpay", 310_000, biweeklyFriday, { paycheck: "mortgage paycheck" });
	const gallery = item(
		"gallery",
		145_000,
		{ unit: "month", every: 1, day: 4, start: d("2026-01-01"), shift: "before" },
		{ paycheck: "paycheck" },
	);
	const christmasPay = item(
		"xmas",
		1_000,
		{ unit: "month", every: 1, day: 25, start: d("2026-01-01"), shift: "before" },
		{ paycheck: "paycheck" },
	);

	it("flags paydays on their shifted day, and mortgage paydays apart", () => {
		const f = buildForecast(input({ recurring: [mortgagePay, gallery, christmasPay] }));
		const paydays = f.days.filter((x) => x.flags.payday).map((x) => x.date);
		expect(paydays.slice(0, 5)).toEqual([
			"2026-12-04",
			"2026-12-18",
			"2026-12-24",
			"2026-12-31",
			"2027-01-04",
		]);
		expect(day(f, "2026-12-25").flags.payday).toBe(false);
		expect(day(f, "2027-01-01").flags.payday).toBe(false);
		expect(day(f, "2026-12-04").flags.mortgagePayday).toBe(true);
		expect(day(f, "2026-12-24").flags.mortgagePayday).toBe(false);
		expect(day(f, "2026-12-31").flags.mortgagePayday).toBe(true);
	});

	it("names the next payday after today with the day's paychecks added together", () => {
		const f = buildForecast(input({ recurring: [mortgagePay, gallery] }));
		expect(nextPayday(f)).toEqual({ date: "2026-12-04", cents: 455_000 });
		// Today's pay is already in the balance: from the 4th the next one is the 18th.
		const g = buildForecast(input({ today: d("2026-12-04"), recurring: [mortgagePay, gallery] }));
		expect(day(g, "2026-12-04").flags.payday).toBe(true);
		expect(nextPayday(g)).toEqual({ date: "2026-12-18", cents: 310_000 });
	});

	it("has no next payday when there are no paychecks, and ignores bills", () => {
		expect(nextPayday(buildForecast(input()))).toBeUndefined();
		const f = buildForecast(
			input({
				recurring: [
					item("m", -5_000, { unit: "month", every: 1, day: 10, start: d("2026-01-01"), shift: "none" }),
				],
			}),
		);
		expect(nextPayday(f)).toBeUndefined();
		// A paycheck-flagged outflow (a refund of it, say) doesn't add to the payday's amount.
		const odd = buildForecast(
			input({ recurring: [item("p", -5_000, biweeklyFriday, { paycheck: "paycheck" }), mortgagePay] }),
		);
		expect(nextPayday(odd)).toEqual({ date: "2026-12-04", cents: 310_000 });
	});

	it("adds only paychecks into the payday's amount, not other money in that day", () => {
		const refund = entry({ id: "refund", date: d("2026-12-04"), amountCents: 5_000 });
		const f = buildForecast(input({ recurring: [mortgagePay], entries: [refund] }));
		expect(nextPayday(f)).toEqual({ date: "2026-12-04", cents: 310_000 });
	});

	it("flags a payday from its entry: posted today, or rolled to a later day", () => {
		const postedToday = entry({
			id: "p",
			date: today,
			amountCents: 310_000,
			status: "posted",
			recurring: { itemId: "mpay", scheduled: d("2026-12-02") },
		});
		const f = buildForecast(input({ recurring: [mortgagePay], entries: [postedToday] }));
		expect(day(f, "2026-12-03").flags).toMatchObject({ payday: true, mortgagePayday: true });
		expect(day(f, "2026-12-03").lines).toEqual([]);
		const rolled = entry({
			id: "r",
			date: d("2026-12-07"),
			amountCents: 310_000,
			recurring: { itemId: "mpay", scheduled: d("2026-12-04") },
		});
		const g = buildForecast(input({ recurring: [mortgagePay], entries: [rolled] }));
		expect(day(g, "2026-12-04").flags.payday).toBe(false);
		expect(day(g, "2026-12-07").flags.payday).toBe(true);
		expect(nextPayday(g)).toEqual({ date: "2026-12-07", cents: 310_000 });
		// An entry without a link to a paycheck item is no payday.
		const plain = buildForecast(
			input({ entries: [entry({ id: "n", date: d("2026-12-07"), amountCents: 5 })] }),
		);
		expect(plain.days.some((x) => x.flags.payday)).toBe(false);
	});

	it("flags today as the payday of a past-due paycheck entry, and not for one posted before today", () => {
		const late = entry({
			id: "late",
			date: d("2026-12-01"),
			amountCents: 310_000,
			status: "planned",
			recurring: { itemId: "mpay", scheduled: d("2026-11-20") },
		});
		const f = buildForecast(input({ recurring: [mortgagePay], entries: [late] }));
		expect(day(f, "2026-12-03").flags).toMatchObject({ payday: true, mortgagePayday: true });
		expect(day(f, "2026-12-03").lines.at(0)).toMatchObject({ pastDue: true, paycheck: "mortgage paycheck" });
		// Today's pay is already in the balance for next-payday purposes.
		expect(nextPayday(f)?.date).toBe("2026-12-04");
		const posted = entry({ ...late, id: "p", status: "posted" });
		const g = buildForecast(input({ recurring: [mortgagePay], entries: [posted] }));
		expect(day(g, "2026-12-03").flags.payday).toBe(false);
		expect(day(g, "2026-12-03").lines).toEqual([]);
	});

	it("handles a payday due Jan 1 and paid Dec 31 when today is Dec 31", () => {
		const first = item(
			"first",
			310_000,
			{ unit: "month", every: 1, day: 1, start: d("2026-01-01"), shift: "before" },
			{ paycheck: "mortgage paycheck" },
		);
		const f = buildForecast(input({ today: d("2026-12-31"), recurring: [first] }));
		expect(day(f, "2026-12-31").flags).toMatchObject({ today: true, payday: true, mortgagePayday: true });
		expect(day(f, "2026-12-31").lines.at(0)).toMatchObject({ scheduled: "2027-01-01", amountCents: 310_000 });
		expect(day(f, "2027-01-01").lines).toEqual([]);
		expect(f.mortgage.shifts.get(d("2026-12-31"))).toBe("2027-01-01");
		expect(f.mortgage.paydays).toContain(d("2026-12-31"));
		expect(nextPayday(f)).toEqual({ date: "2027-02-01", cents: 310_000 });
	});

	it("gives the spend check its mortgage facts: paydays and shifted paydays", () => {
		const f = buildForecast(input({ recurring: [mortgagePay] }));
		expect(f.mortgage.paydays).toEqual(
			expect.arrayContaining([d("2026-12-04"), d("2026-12-18"), d("2026-12-31"), d("2027-01-15")]),
		);
		expect(f.mortgage.paydays).not.toContain(d("2027-01-01"));
		// Through the end of the month holding the last forecast day.
		expect(f.mortgage.paydays).toContain(d("2027-03-26"));
		expect(f.mortgage.paydays).not.toContain(d("2027-04-09"));
		expect(f.mortgage.shifts.get(d("2026-12-31"))).toBe("2027-01-01");
		// Lock window from the month's last payday: Dec 31 on, and before the first one.
		expect(isInLockWindow(d("2026-12-30"), f.mortgage.paydays)).toBe(false);
		expect(isInLockWindow(d("2026-12-31"), f.mortgage.paydays)).toBe(true);
		expect(isInLockWindow(d("2026-12-02"), f.mortgage.paydays)).toBe(true);
	});

	it("takes only mortgage paychecks for the lock, and only through the month holding the last day", () => {
		const f = buildForecast(input({ recurring: [gallery, christmasPay] }));
		expect(f.mortgage.paydays).toEqual([]);
		// A payday scheduled on the 1st, a Sunday on Aug 1 2027, is paid Fri Jul 30; its month is August.
		const first = item(
			"first",
			1,
			{ unit: "month", every: 1, day: 1, start: d("2026-01-01"), shift: "before" },
			{ paycheck: "mortgage paycheck" },
		);
		const aug = buildForecast(input({ today: d("2027-08-05"), recurring: [first] }));
		expect(aug.mortgage.shifts.get(d("2027-07-30"))).toBe("2027-08-01");
		expect(aug.mortgage.paydays).toContain(d("2027-11-01"));
		// The last forecast day is Nov 2: December's first isn't read.
		expect(aug.mortgage.paydays).not.toContain(d("2027-12-01"));
	});

	it("reads the month's earlier paydays too, so the window before the first one is known", () => {
		// Today is mid-month: the 2nd's payday is before the window but still opens the month's unlocked days.
		const f = buildForecast(input({ today: d("2026-12-10"), recurring: [mortgagePay] }));
		expect(f.mortgage.paydays).toContain(d("2026-12-04"));
		expect(isInLockWindow(d("2026-12-05"), f.mortgage.paydays)).toBe(false);
		// A shifted payday from the last days of last month still counts toward its month.
		const jan = buildForecast(input({ today: d("2027-01-05"), recurring: [mortgagePay] }));
		expect(jan.mortgage.shifts.get(d("2026-12-31"))).toBe("2027-01-01");
	});
});

describe("the set-aside setting", () => {
	const setAside = item("set-aside", -72_500, biweeklyFriday, { setAside: true });
	const settings = [
		{ from: d("2026-12-15"), cents: 80_000 },
		{ from: d("2026-12-01"), cents: 70_000 },
	];

	it("takes each day's amount from the setting in force, not from the item", () => {
		const f = buildForecast(input({ recurring: [setAside], setAside: settings }));
		expect(day(f, "2026-12-04").changeCents).toBe(-70_000);
		expect(day(f, "2026-12-18").changeCents).toBe(-80_000);
		expect(day(f, "2026-12-31").changeCents).toBe(-80_000);
		const line = day(f, "2026-12-18").lines.at(0);
		expect(line).toMatchObject({ kind: "recurring", itemId: "set-aside", scheduled: "2026-12-18" });
	});

	it("reads the setting on the day the set-aside is paid, not its scheduled day", () => {
		// Due Fri Jan 1 (a holiday), paid Thu Dec 31: the setting that starts Jan 1 doesn't apply yet.
		const first = item(
			"first",
			-72_500,
			{ unit: "month", every: 1, day: 1, start: d("2026-01-01"), shift: "before" },
			{ setAside: true },
		);
		const f = buildForecast(
			input({
				recurring: [first],
				setAside: [
					{ from: d("2026-01-01"), cents: 70_000 },
					{ from: d("2027-01-01"), cents: 80_000 },
				],
			}),
		);
		expect(day(f, "2026-12-31").lines.at(0)).toMatchObject({ scheduled: "2027-01-01", amountCents: -70_000 });
		expect(day(f, "2027-02-01").changeCents).toBe(-80_000);
	});

	it("switches on the day the setting starts", () => {
		const f = buildForecast(
			input({
				recurring: [setAside],
				setAside: [
					{ from: d("2026-12-01"), cents: 70_000 },
					{ from: d("2026-12-18"), cents: 80_000 },
				],
			}),
		);
		expect(day(f, "2026-12-18").changeCents).toBe(-80_000);
	});

	it("falls back to the item's amount when no setting is in force yet", () => {
		const none = buildForecast(input({ recurring: [setAside] }));
		expect(day(none, "2026-12-04").changeCents).toBe(-72_500);
		const later = buildForecast(
			input({ recurring: [setAside], setAside: [{ from: d("2026-12-10"), cents: 1 }] }),
		);
		expect(day(later, "2026-12-04").changeCents).toBe(-72_500);
		expect(day(later, "2026-12-18").changeCents).toBe(-1);
	});

	it("goes back to the item's own amount from the day the setting was turned off, and an off row skips the cents check", () => {
		const f = buildForecast(
			input({
				recurring: [setAside],
				setAside: [
					{ from: d("2026-12-01"), cents: 70_000 },
					{ from: d("2026-12-15"), cents: 0, off: true },
				],
			}),
		);
		expect(day(f, "2026-12-04").changeCents).toBe(-70_000);
		expect(day(f, "2026-12-18").changeCents).toBe(-72_500);
		expect(
			buildForecast(
				input({ recurring: [setAside], setAside: [{ from: d("2026-12-01"), cents: -5, off: true }] }),
			),
		).toBeDefined();
	});

	it("allows a set-aside of $0", () => {
		const f = buildForecast(
			input({ recurring: [setAside], setAside: [{ from: d("2026-01-01"), cents: 0 }] }),
		);
		expect(day(f, "2026-12-04").changeCents).toBe(0);
		expect(day(f, "2026-12-04").lines.at(0)?.amountCents).toBe(0);
	});

	it("leaves an ordinary item alone", () => {
		const plain = item("x", -5, biweeklyFriday);
		const f = buildForecast(input({ recurring: [plain], setAside: settings }));
		expect(day(f, "2026-12-04").changeCents).toBe(-5);
	});

	it("adds its rows to the mortgage pot, with entries already typed", () => {
		const typed = entry({
			id: "borrow",
			date: d("2026-12-01"),
			amountCents: 15_000,
			status: "posted",
			mortgage: "borrow",
		});
		const mortgagePay = item("mpay", 310_000, biweeklyFriday, { paycheck: "mortgage paycheck" });
		const f = buildForecast(
			input({ recurring: [setAside, mortgagePay], setAside: settings, entries: [typed] }),
		);
		const pot = (date: string) => mortgagePot(f.mortgage.entries, d(date), f.mortgage.shifts);
		expect(
			f.mortgage.entries.filter((e) => e.kind === "set-aside").map((e) => [e.date, e.amountCents]),
		).toEqual(
			expect.arrayContaining([
				[d("2026-12-04"), -70_000],
				[d("2026-12-18"), -80_000],
			]),
		);
		expect(pot("2026-12-03")).toBe(-15_000);
		expect(pot("2026-12-04")).toBe(55_000);
		expect(pot("2026-12-18")).toBe(135_000);
		// The payday shifted to Dec 31 counts toward January.
		expect(pot("2026-12-31")).toBe(135_000);
		expect(pot("2027-01-01")).toBe(80_000);
	});

	it("doesn't add a row an entry already stands for", () => {
		const standing = entry({
			id: "sa",
			date: d("2026-12-04"),
			amountCents: -72_500,
			mortgage: "set-aside",
			recurring: { itemId: "set-aside", scheduled: d("2026-12-04") },
		});
		const f = buildForecast(input({ recurring: [setAside], setAside: settings, entries: [standing] }));
		expect(day(f, "2026-12-04").changeCents).toBe(-72_500);
		expect(f.mortgage.entries.filter((e) => e.date === "2026-12-04")).toEqual([
			{ date: "2026-12-04", amountCents: -72_500, kind: "set-aside" },
		]);
	});

	it("keeps pot entries from before today in the facts, whatever their status or date", () => {
		const f = buildForecast(
			input({
				entries: [
					entry({
						id: "old",
						date: d("2026-12-01"),
						amountCents: -72_500,
						status: "posted",
						mortgage: "set-aside",
					}),
				],
			}),
		);
		expect(f.mortgage.entries).toEqual([{ date: "2026-12-01", amountCents: -72_500, kind: "set-aside" }]);
		expect(f.days.at(0)?.lines).toEqual([]);
	});
});

describe("envelope reserves", () => {
	const groceries = weekly("groceries", 22_500);
	const charged = (id: string, date: string, cents: number, envelopeId = "groceries") =>
		entry({
			id,
			date: d(date),
			amountCents: -cents,
			status: "charged",
			parts: [{ envelopeId, cents }],
		});
	const reserves = (f: Forecast) =>
		f.days.flatMap((x) =>
			x.lines.flatMap((l) => (l.kind === "reserve" ? [[x.date, l.envelopeId, l.amountCents] as const] : [])),
		);

	it("holds back what's left this week on its Friday, then the full amount on each coming Friday", () => {
		const f = buildForecast(input({ envelopes: [groceries], entries: [charged("g", "2026-12-01", 8_740)] }));
		const lines = reserves(f);
		expect(lines).toHaveLength(13);
		expect(lines.at(0)).toEqual(["2026-12-04", "groceries", -13_760]);
		expect(lines.slice(1, 4).map((l) => l[0])).toEqual(["2026-12-11", "2026-12-18", "2026-12-25"]);
		expect(lines.slice(1).every((l) => l[2] === -22_500)).toBe(true);
		expect(lines.at(-1)?.[0]).toBe("2027-02-26");
		// The charge itself counts once, today (it's dated before today and hasn't posted).
		expect(end(f)).toBe(100_000 - 8_740 - 13_760 - 12 * 22_500);
		const reserve = day(f, "2026-12-04").lines.find((l) => l.kind === "reserve");
		expect(reserve).toMatchObject({ periodStart: "2026-12-01" });
		// Nothing is held on today or on a Tuesday.
		expect(day(f, "2026-12-03").lines.map((l) => l.kind)).toEqual(["entry"]);
		expect(day(f, "2026-12-08").lines).toEqual([]);
	});

	it("holds what's left as of today, so a charge planned later counts on top (this week and future weeks)", () => {
		const planned = (id: string, date: string) =>
			entry({ id, date: d(date), amountCents: -10_000, parts: [{ envelopeId: "groceries", cents: 10_000 }] });
		const f = buildForecast(
			input({
				envelopes: [groceries],
				entries: [planned("sat", "2026-12-05"), planned("next", "2026-12-09")],
			}),
		);
		expect(day(f, "2026-12-04").changeCents).toBe(-22_500);
		expect(day(f, "2026-12-05").changeCents).toBe(-10_000);
		expect(day(f, "2026-12-05").endingCents).toBe(100_000 - 22_500 - 10_000);
		expect(day(f, "2026-12-09").changeCents).toBe(-10_000);
		expect(day(f, "2026-12-11").changeCents).toBe(-22_500);
	});

	it("holds nothing back for a week that's over, and takes a move into account", () => {
		const over = buildForecast(
			input({ envelopes: [groceries], entries: [charged("g", "2026-12-02", 30_000)] }),
		);
		expect(reserves(over).at(0)?.[0]).toBe("2026-12-11");
		const move: EnvelopeMove = {
			periodStart: d("2026-12-01"),
			from: "shopping",
			to: "groceries",
			cents: 10_000,
			by: "gomez",
			madeOn: d("2026-12-02"),
		};
		const moved = buildForecast(
			input({
				envelopes: [groceries, weekly("shopping", 9_000)],
				entries: [charged("g", "2026-12-02", 30_000)],
				moves: [move],
			}),
		);
		expect(reserves(moved).filter((l) => l[0] === "2026-12-04")).toEqual([
			["2026-12-04", "groceries", -2_500],
		]);
		// Shopping gave away more than it had: nothing to hold back this week.
		expect(
			reserves(moved)
				.filter((l) => l[1] === "shopping")
				.at(0)?.[0],
		).toBe("2026-12-11");
	});

	it("reserves a custom envelope on its start day, or today when it has started", () => {
		const future: Envelope = weekly("trip", 0, {
			builtIn: false,
			cadence: { kind: "custom", start: d("2026-12-10"), end: d("2026-12-31"), cents: 40_000 },
		});
		const f = buildForecast(input({ envelopes: [future] }));
		expect(reserves(f)).toEqual([["2026-12-10", "trip", -40_000]]);
		const running: Envelope = weekly("trains", 0, {
			builtIn: false,
			cadence: { kind: "custom", start: d("2026-12-01"), end: d("2026-12-31"), cents: 40_000 },
		});
		const g = buildForecast(
			input({ envelopes: [running], entries: [charged("t", "2026-12-02", 12_900, "trains")] }),
		);
		expect(reserves(g)).toEqual([["2026-12-03", "trains", -27_100]]);
		// Past its end but still open: the leftover stays held back until it's closed.
		const late = buildForecast(input({ today: d("2027-01-05"), envelopes: [running] }));
		expect(reserves(late)).toEqual([["2027-01-05", "trains", -40_000]]);
		const closed = buildForecast(
			input({ today: d("2027-01-05"), envelopes: [{ ...running, closedOn: d("2027-01-02") }] }),
		);
		expect(reserves(closed)).toEqual([]);
		// Nothing for a custom range that ends before it starts.
		const broken: Envelope = {
			...running,
			cadence: { kind: "custom", start: d("2026-12-20"), end: d("2026-12-10"), cents: 100 },
		};
		expect(reserves(buildForecast(input({ envelopes: [broken] })))).toEqual([]);
	});

	it("stops reserving from the day an envelope closes", () => {
		const closing = weekly("groceries", 22_500, { closedOn: d("2026-12-15") });
		const f = buildForecast(input({ envelopes: [closing] }));
		expect(reserves(f).map((l) => l[0])).toEqual(["2026-12-04", "2026-12-11"]);
		// Closing the day after a period starts still reserves that period.
		const dayAfter = buildForecast(
			input({ envelopes: [weekly("groceries", 22_500, { closedOn: d("2026-12-09") })] }),
		);
		expect(reserves(dayAfter).map((l) => l[0])).toEqual(["2026-12-04", "2026-12-11"]);
		const closedToday = buildForecast(input({ envelopes: [weekly("g", 100, { closedOn: today })] }));
		expect(reserves(closedToday)).toEqual([]);
	});

	it("holds back nothing where no amount is in force", () => {
		const later = weekly("g", 100, {
			cadence: { kind: "weekly", amounts: [{ from: d("2027-01-12"), cents: 500 }] },
		});
		const f = buildForecast(input({ envelopes: [later] }));
		// Weeks starting Tue Jan 12 on, held on their Fridays.
		expect(reserves(f)[0]).toEqual(["2027-01-15", "g", -500]);
		expect(reserves(f).every((l) => l[0] >= "2027-01-15")).toBe(true);
		expect(
			buildForecast(
				input({ envelopes: [weekly("g", 100, { cadence: { kind: "weekly", amounts: [] } })] }),
			).days.every((x) => x.lines.length === 0),
		).toBe(true);
	});

	it("carries no envelope names (a private envelope's name stays with the page that may show it)", () => {
		const secret = weekly("trains", 1_000, { private: true, name: "Secret name" });
		const f = buildForecast(input({ envelopes: [secret] }));
		expect(JSON.stringify(f)).not.toContain("Secret name");
	});
});

describe("years of history", () => {
	const ids = ["snacks", "games", "pets"];
	const weeklyEnvelope = (id: string): Envelope => ({
		id,
		name: id,
		tag: id,
		kind: "budget",
		cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents: 20_000 }] },
		private: false,
		createdBy: "pat",
		builtIn: true,
	});
	const trip: Envelope = {
		id: "trip",
		name: "Trip",
		tag: "trip",
		kind: "budget",
		cadence: { kind: "custom", start: d("2026-11-01"), end: d("2027-01-15"), cents: 90_000 },
		private: false,
		createdBy: "pat",
		builtIn: false,
	};
	const envelopes = [...ids.map(weeklyEnvelope), trip];

	// Made-up spending over about three years before today: mostly charges, some refunds, split across envelopes.
	const history = (count: number): ForecastEntry[] =>
		Array.from({ length: count }, (_, i) => {
			const cents = 300 + ((i * 7_919) % 9_000);
			const refund = i % 9 === 0;
			const id = ids.at(i % ids.length) ?? "snacks";
			return entry({
				id: `h${String(i)}`,
				date: addDays(today, 5 - (i % 1_100)),
				amountCents: refund ? cents : -cents,
				status: "posted",
				parts: refund ? [] : [{ envelopeId: i % 7 === 0 ? "trip" : id, cents }],
			});
		});

	const weekStartsThrough = (last: IsoDate): IsoDate[] => {
		const out: IsoDate[] = [];
		for (
			let week = envelopeWeek(addDays(today, -7));
			week.start <= last;
			week = envelopeWeek(addDays(week.end, 1))
		) {
			out.push(week.start);
		}
		return out;
	};

	// What the forecast held back before the entries were indexed: every period read the whole history.
	const reservesByScanning = (entries: readonly ForecastEntry[]): Map<string, number> => {
		const held = new Map<string, number>();
		for (const envelope of envelopes) {
			const starts =
				envelope.cadence.kind === "custom"
					? [envelope.cadence.start]
					: weekStartsThrough(addDays(today, FORECAST_DAYS - 1));
			for (const start of starts) {
				const summary = envelopeSummary(envelope, start, today, entries, [], envelopes);
				// A weekly period holds nothing once its Friday has passed, and shows nothing when its Friday is past the window.
				const hold = summary ? reserveHoldDay(envelope, summary.period, today) : undefined;
				if (summary && (hold === undefined || hold > addDays(today, FORECAST_DAYS - 1))) continue;
				const reserve = summary ? envelopeReserve(envelope, summary, today) : 0;
				if (summary && reserve > 0) held.set(`${envelope.id}|${summary.period.start}`, reserve);
			}
		}
		return held;
	};

	it("holds back the same reserves as reading every entry for every period", () => {
		const entries = history(3_000);
		const f = buildForecast(input({ entries, envelopes }));
		const held = new Map<string, number>();
		for (const day of f.days) {
			for (const line of day.lines) {
				if (line.kind === "reserve") held.set(`${line.envelopeId}|${line.periodStart}`, -line.amountCents);
			}
		}
		const expected = reservesByScanning(entries);
		expect(expected.size).toBeGreaterThan(10);
		expect(held).toEqual(expected);
	});

	it("builds from 10,000 entries in a blink, and well ahead of reading them all for every period", () => {
		const entries = history(10_000);
		const fastest = (run: () => void): number => {
			let best = Infinity;
			for (let i = 0; i < 3; i++) {
				const start = performance.now();
				run();
				best = Math.min(best, performance.now() - start);
			}
			return best;
		};
		const indexed = fastest(() => buildForecast(input({ entries, envelopes })));
		const scanning = fastest(() => reservesByScanning(entries));
		// Measured on a laptop: about 3 ms against about 20 ms, and about 430 ms before the dates got cheaper. The ratio
		// leaves a slow runner plenty of room (both sides slow down together) and catches a return to scanning everything.
		expect(indexed).toBeLessThan(scanning / 2);
	});
});

describe("envelope reserve day: the week's Friday", () => {
	const groceries = weekly("groceries", 22_500);
	const shopping = weekly("shopping", 9_000);
	const eating = weekly("eating", 7_500);
	const three = [groceries, shopping, eating];
	const reserves = (f: Forecast) =>
		f.days.flatMap((x) =>
			x.lines.flatMap((l) => (l.kind === "reserve" ? [[x.date, l.envelopeId, l.amountCents] as const] : [])),
		);
	const spend = (id: string, date: string, cents: number, envelopeId: string): ForecastEntry =>
		entry({
			id,
			date: d(date),
			amountCents: -cents,
			status: "charged",
			parts: [{ envelopeId, cents }],
		});

	it("holds next week's three envelopes on that week's Friday, not its Tuesday", () => {
		// Thu Dec 3: this week (Dec 1-7) has Friday Dec 4 ahead; next week (Dec 8-14) has Friday Dec 11.
		const f = buildForecast(input({ envelopes: three }));
		expect(day(f, "2026-12-08").lines).toEqual([]);
		expect(day(f, "2026-12-08").changeCents).toBe(0);
		const friday = day(f, "2026-12-11");
		expect(friday.changeCents).toBe(-(22_500 + 9_000 + 7_500));
		expect(friday.lines.map((l) => l.kind)).toEqual(["reserve", "reserve", "reserve"]);
		expect(friday.lines.at(0)).toMatchObject({ periodStart: "2026-12-08" });
		// Next Friday's balance is the Sheet's: nothing is held in between.
		expect(day(f, "2026-12-10").endingCents).toBe(day(f, "2026-12-04").endingCents);
	});

	it("holds what's left on this week's Friday when today is before it", () => {
		const f = buildForecast(
			input({ envelopes: three, entries: [spend("g", "2026-12-02", 8_740, "groceries")] }),
		);
		expect(day(f, "2026-12-03").lines).toEqual([expect.objectContaining({ kind: "entry", entryId: "g" })]);
		expect(
			day(f, "2026-12-04").lines.map((l) => (l.kind === "reserve" ? [l.envelopeId, l.amountCents] : l.kind)),
		).toEqual([
			["groceries", -13_760],
			["shopping", -9_000],
			["eating", -7_500],
		]);
	});

	it("holds what's left on today when today is the Friday", () => {
		const f = buildForecast(input({ today: d("2026-12-04"), envelopes: [groceries] }));
		expect(reserves(f).at(0)).toEqual(["2026-12-04", "groceries", -22_500]);
		expect(reserves(f).at(1)).toEqual(["2026-12-11", "groceries", -22_500]);
	});

	it("holds nothing for this week once its Friday has passed (Saturday on)", () => {
		for (const [on, firstHold] of [
			["2026-12-05", "2026-12-11"],
			["2026-12-07", "2026-12-11"],
			["2026-12-08", "2026-12-11"],
		] as const) {
			const f = buildForecast(input({ today: d(on), envelopes: three }));
			expect(reserves(f).at(0)?.[0]).toBe(firstHold);
			expect(day(f, on).lines).toEqual([]);
		}
		// And not last week's leftover either, even on the Tuesday and Wednesday it used to be held through.
		const tue = buildForecast(
			input({
				today: d("2026-12-01"),
				envelopes: [groceries],
				entries: [spend("p", "2026-11-25", 5_000, "groceries")],
			}),
		);
		expect(reserves(tue).at(0)).toEqual(["2026-12-04", "groceries", -22_500]);
		const wed = buildForecast(
			input({
				today: d("2026-12-02"),
				envelopes: [groceries],
				entries: [spend("p", "2026-11-25", 5_000, "groceries")],
			}),
		);
		expect(reserves(wed).at(0)).toEqual(["2026-12-04", "groceries", -22_500]);
	});

	it("holds a Monday-start week on its Friday (start + 4), the bridge week on its first Friday, a Tuesday week on start + 3", () => {
		const old: Envelope = weekly("old", 10_000, {
			cadence: { kind: "weekly", amounts: [{ from: d("2026-11-02"), cents: 10_000 }] },
		});
		// Mon Nov 9 starts a Monday week (Nov 9-15, Friday Nov 13); the bridge week is Nov 16-23 (Friday Nov 20);
		// Tue Nov 24 starts the first Tuesday week (Friday Nov 27).
		const f = buildForecast(input({ today: d("2026-11-09"), envelopes: [old] }));
		expect(reserves(f).slice(0, 4)).toEqual([
			["2026-11-13", "old", -10_000],
			["2026-11-20", "old", -10_000],
			["2026-11-27", "old", -10_000],
			["2026-12-04", "old", -10_000],
		]);
		// Inside the bridge week, before its Friday: what's left on that Friday.
		const bridge = buildForecast(input({ today: d("2026-11-23"), envelopes: [old] }));
		expect(reserves(bridge).at(0)).toEqual(["2026-11-27", "old", -10_000]);
	});

	it("a this-week row and a next-week row change the reserve for exactly those weeks, and never an earlier one (MR-183)", () => {
		// What the weekly amount form writes: a row from this week's Tuesday (Dec 1) and one from next week's (Dec 8).
		const changed = weekly("shopping", 10_000, {
			cadence: {
				kind: "weekly",
				amounts: [
					{ from: d("2026-11-24"), cents: 10_000 },
					{ from: d("2026-12-01"), cents: 12_000 },
					{ from: d("2026-12-08"), cents: 8_000 },
				],
			},
		});
		const held = (f: Forecast) =>
			f.days.flatMap((x) =>
				x.lines.flatMap((l) => (l.kind === "reserve" ? [[x.date, l.amountCents] as const] : [])),
			);
		// Standing on Thursday Dec 3: this week (held Fri Dec 4) takes the first row, the next two the second, whatever the older amount.
		expect(held(buildForecast(input({ envelopes: [changed] }))).slice(0, 3)).toEqual([
			["2026-12-04", -12_000],
			["2026-12-11", -8_000],
			["2026-12-18", -8_000],
		]);
		// Standing a week earlier, the week before the rows begin is still the old amount.
		expect(held(buildForecast(input({ today: d("2026-11-26"), envelopes: [changed] }))).slice(0, 4)).toEqual([
			["2026-11-27", -10_000],
			["2026-12-04", -12_000],
			["2026-12-11", -8_000],
			["2026-12-18", -8_000],
		]);
	});

	it("leaves a custom envelope where it was (its start day, or today when it has passed); a fund holds back only what was put in", () => {
		const fund: Envelope = weekly("fund", 0, {
			kind: "fund",
			builtIn: false,
			cadence: { kind: "custom", start: d("2026-12-09"), end: d("2026-12-31"), cents: 25_000 },
		});
		const running: Envelope = weekly("run", 0, {
			builtIn: false,
			cadence: { kind: "custom", start: d("2026-12-01"), end: d("2026-12-31"), cents: 40_000 },
		});
		const f = buildForecast(input({ envelopes: [fund, running] }));
		expect(reserves(f)).toEqual([["2026-12-03", "run", -40_000]]);
	});
});

describe("a charge that rolled forward still counts in its own week", () => {
	const groceries = weekly("groceries", 22_500);
	const reserves = (f: Forecast) =>
		f.days.flatMap((x) =>
			x.lines.flatMap((l) => (l.kind === "reserve" ? [[x.date, l.envelopeId, l.amountCents] as const] : [])),
		);
	// Spent Fri Dec 4 (the original day), rolled by the bank pull to Mon Dec 7.
	const rolled = (status: ForecastEntry["status"], cents = 30_000): ForecastEntry =>
		entry({
			id: "rolled",
			date: d("2026-12-07"),
			spentOn: d("2026-12-04"),
			amountCents: -cents,
			status,
			parts: [{ envelopeId: "groceries", cents }],
		});

	it("on the Saturday it is overspent only because the rolled charge counts, and nothing is held for the week", () => {
		const sat = d("2026-12-05");
		const summary = envelopeSummary(groceries, sat, sat, [rolled("charged")], [], [groceries]);
		expect(summary).toMatchObject({ spent: 30_000, left: -7_500, over: true });
		const f = buildForecast(input({ today: sat, envelopes: [groceries], entries: [rolled("charged")] }));
		// The charge itself lands on Monday once; the week holds nothing (its Friday is behind us).
		expect(day(f, "2026-12-07").lines.map((l) => l.kind)).toEqual(["entry"]);
		expect(reserves(f).at(0)?.[0]).toBe("2026-12-11");
		expect(day(f, "2026-12-07").endingCents).toBe(100_000 - 30_000);
	});

	it("does not hold the envelope's money on top of the charge on the Friday itself (no double hold)", () => {
		const fri = d("2026-12-04");
		const f = buildForecast(input({ today: fri, envelopes: [groceries], entries: [rolled("charged")] }));
		// Over once the charge counts: nothing held for this week.
		expect(reserves(f).at(0)?.[0]).toBe("2026-12-11");
		expect(day(f, "2026-12-04").lines).toEqual([]);
		// A smaller charge leaves only what is left: 225 - 60 = 165 on the Friday, not 225.
		const small = buildForecast(
			input({ today: fri, envelopes: [groceries], entries: [rolled("pending", 6_000)] }),
		);
		expect(reserves(small).at(0)).toEqual(["2026-12-04", "groceries", -16_500]);
	});

	it("still holds the full amount for a planned line dated after today (a planned line counts only up to today)", () => {
		const fri = d("2026-12-04");
		const planned = entry({
			id: "plan",
			date: d("2026-12-07"),
			spentOn: d("2026-12-04"),
			amountCents: -30_000,
			status: "planned",
			parts: [{ envelopeId: "groceries", cents: 30_000 }],
		});
		const f = buildForecast(input({ today: fri, envelopes: [groceries], entries: [planned] }));
		expect(reserves(f).at(0)).toEqual(["2026-12-04", "groceries", -22_500]);
	});
});

describe("selectors", () => {
	const dip = (over: Partial<ForecastInput> = {}) =>
		buildForecast(
			input({
				entries: [
					entry({ id: "a", date: d("2026-12-05"), amountCents: -50_000 }),
					entry({ id: "b", date: d("2026-12-20"), amountCents: 50_000 }),
					entry({ id: "c", date: d("2026-12-25"), amountCents: -50_000 }),
				],
				...over,
			}),
		);

	it("scariestDay is the lowest balance, the earliest on a tie", () => {
		expect(scariestDay(dip())).toEqual({ date: "2026-12-05", cents: 50_000 });
		expect(scariestDay(buildForecast(input()))).toEqual({ date: "2026-12-03", cents: 100_000 });
		const deeper = buildForecast(
			input({ entries: [entry({ id: "z", date: d("2027-02-01"), amountCents: -1 })] }),
		);
		expect(scariestDay(deeper)).toEqual({ date: "2027-02-01", cents: 99_999 });
		// Today counts.
		const low = buildForecast(
			input({ entries: [entry({ id: "t", date: today, amountCents: -9, status: "charged" })] }),
		);
		expect(scariestDay(low)).toEqual({ date: "2026-12-03", cents: 99_991 });
	});

	it("daysUnder counts days strictly under a threshold", () => {
		const f = dip();
		expect(daysUnder(f, 50_000)).toEqual([]);
		const under = daysUnder(f, 50_001);
		expect(under).toHaveLength(83);
		expect(under.at(0)?.date).toBe("2026-12-05");
		expect(under.at(14)?.date).toBe("2026-12-19");
		expect(under.at(15)?.date).toBe("2026-12-25");
		expect(daysUnder(f, 0)).toEqual([]);
		expect(() => daysUnder(f, 0.5)).toThrow(RangeError);
	});

	it("covers the spend horizon: a purchase today always fits, and the last date that fits is named", () => {
		let start = d("2026-01-01");
		for (let i = 0; i < 800; i++, start = addDays(start, 1)) {
			const last = addDays(start, 89);
			expect(daysBetween(spendHorizon(start), last)).toBeGreaterThanOrEqual(0);
			const latest = latestSpendDate(start);
			expect(daysBetween(spendHorizon(latest), last)).toBeGreaterThanOrEqual(0);
			expect(daysBetween(start, latest)).toBeGreaterThanOrEqual(58);
			if (latest !== last) expect(daysBetween(spendHorizon(addDays(latest, 1)), last)).toBeLessThan(0);
		}
		expect(latestSpendDate(today)).toBe("2027-02-14");
	});

	it("runs through checkCashFlow unchanged, with no 'month isn't set up' state", () => {
		const bill = item("big", -90_000, {
			unit: "month",
			every: 1,
			day: 12,
			start: d("2026-01-01"),
			shift: "none",
		});
		const f = buildForecast(input({ recurring: [bill] }));
		const cushion = 50_000;
		const check = (amount: number, date: IsoDate) =>
			checkCashFlow(amount, date, today, cushion, f.balances, f.mortgage);
		// Dec 12 drops the balance to 10,000, under the cushion; with no mortgage paydays the whole month is locked.
		expect(check(10_000, today)).toMatchObject({ status: "no", reason: "locked", horizon: "2026-12-15" });
		expect(check(1, d("2026-12-20"))).toMatchObject({ status: "no", horizon: "2027-01-15" });
		// Fine: a small purchase, with the dip after the horizon.
		const calm = buildForecast(input());
		expect(checkCashFlow(10_000, today, today, cushion, calm.balances, calm.mortgage)).toEqual({
			status: "yes",
			horizon: "2026-12-15",
			lowest: { date: "2026-12-03", cents: 90_000 },
		});
		// The last date that fits is answered; the day after isn't (its horizon is past the forecast).
		const latest = latestSpendDate(today);
		expect(checkCashFlow(1, latest, today, cushion, calm.balances, calm.mortgage).status).toBe("yes");
		expect(checkCashFlow(1, addDays(latest, 1), today, cushion, calm.balances, calm.mortgage)).toMatchObject({
			status: "unknown",
			reason: "forecast too short",
		});
	});

	it("reads the pot on a forecast day", () => {
		const f = buildForecast(
			input({
				recurring: [item("sa", -72_500, biweeklyFriday, { setAside: true })],
				entries: [],
			}),
		);
		expect(mortgagePot(f.mortgage.entries, d("2026-12-18"), f.mortgage.shifts)).toBe(145_000);
	});
});

describe("amountInForce", () => {
	const amounts = [
		{ from: parseIsoDate("2026-06-01"), cents: 100 },
		{ from: parseIsoDate("2026-01-01"), cents: 50 },
		{ from: parseIsoDate("2027-01-01"), cents: 200 },
	];
	it("is the latest amount that has started, whatever the order", () => {
		expect(amountInForce(amounts, parseIsoDate("2026-12-31"))).toBe(100);
		expect(amountInForce(amounts, parseIsoDate("2027-01-01"))).toBe(200);
		expect(amountInForce(amounts, parseIsoDate("2026-06-01"))).toBe(100);
		expect(amountInForce(amounts, parseIsoDate("2026-05-31"))).toBe(50);
	});
	it("is nothing from a day it was turned off, and the amount again when a later one starts", () => {
		const turnedOff = [
			{ from: parseIsoDate("2026-01-01"), cents: 50 },
			{ from: parseIsoDate("2026-06-01"), cents: 0, off: true as const },
			{ from: parseIsoDate("2027-01-01"), cents: 200 },
		];
		expect(amountInForce(turnedOff, parseIsoDate("2026-05-31"))).toBe(50);
		expect(amountInForce(turnedOff, parseIsoDate("2026-06-01"))).toBeUndefined();
		expect(amountInForce(turnedOff, parseIsoDate("2026-12-31"))).toBeUndefined();
		expect(amountInForce(turnedOff, parseIsoDate("2027-01-01"))).toBe(200);
	});
	it("keeps the first one listed when two start the same day", () => {
		const twice = [
			{ from: parseIsoDate("2026-06-01"), cents: 100 },
			{ from: parseIsoDate("2026-06-01"), cents: 999 },
		];
		expect(amountInForce(twice, parseIsoDate("2026-06-02"))).toBe(100);
	});
	it("is nothing before the first one starts, or with none", () => {
		expect(amountInForce(amounts, parseIsoDate("2025-12-31"))).toBeUndefined();
		expect(amountInForce([], parseIsoDate("2026-12-31"))).toBeUndefined();
	});
});
