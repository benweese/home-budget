import { describe, expect, it } from "vitest";
import {
	PREVIEW_COUNT,
	RECURRING_DAY_CHOICES,
	RECURRING_KIND_CHOICES,
	RECURRING_NAME_MAX,
	RECURRING_STALE_WORDS,
	parseIsoDate,
	planWords,
	recurringBasis,
	RECURRING_KIND_FILTER_CHOICES,
	recurringBlankForm,
	recurringEndCheck,
	recurringFormCheck,
	recurringFormFor,
	recurringPage,
	recurringPreview,
	recurringProblems,
	recurringRemoveCheck,
	recurringSaveCheck,
	scheduleWords,
	signedMoney,
	type RecurringEndRequest,
	type RecurringFormInput,
	type RecurringRecord,
	type RecurringSaveRequest,
	type RecurringSnapshot,
	type Schedule,
} from "../src/index.ts";

const d = parseIsoDate;
const TODAY = d("2026-12-03");

type Monthly = Extract<Schedule, { day: number | "last" }>;
type Weekly = Extract<Schedule, { weekday: number }>;

const item = (id: string, over: Partial<RecurringRecord> & { schedule: Schedule }): RecurringRecord => ({
	id,
	name: id,
	amountCents: -1_000,
	kind: "fixed",
	entriesAhead: 0,
	...over,
});

const divSchedule: Weekly = { unit: "week", every: 2, weekday: 5, start: d("2026-01-02"), shift: "before" };
const insSchedule: Monthly = {
	unit: "month",
	every: 1,
	day: "last",
	start: d("2026-01-01"),
	shift: "none",
};

const dividends = item("r1", {
	name: "Gomez's dividends",
	amountCents: 310_000,
	kind: "income",
	paycheck: "mortgage paycheck",
	schedule: divSchedule,
});
const gallery = item("r2", {
	name: "Morticia's gallery",
	amountCents: 145_000,
	kind: "income",
	paycheck: "paycheck",
	schedule: { unit: "month", every: 1, day: 15, start: d("2026-01-01"), shift: "before" },
});
const setAside = item("r3", {
	name: "Mortgage set-aside",
	amountCents: -72_500,
	setAside: true,
	entriesAhead: 2,
	schedule: { unit: "week", every: 2, weekday: 5, start: d("2026-01-02"), shift: "before" },
});
const insurance = item("r4", {
	name: "Crypt insurance",
	amountCents: -9_800,
	schedule: insSchedule,
});
const oldRule = item("r5", {
	name: "Electric",
	amountCents: -20_000,
	kind: "variable bill",
	schedule: { unit: "month", every: 1, day: 20, start: d("2026-01-01"), end: d("2026-10-31"), shift: "none" },
});
const newRule = item("r6", {
	name: "Electric",
	amountCents: -21_350,
	kind: "variable bill",
	schedule: { unit: "month", every: 1, day: 20, start: d("2026-11-01"), shift: "none" },
});
const future = item("r7", {
	name: "Pool fund",
	amountCents: -5_000,
	kind: "transfer",
	schedule: { unit: "month", every: 1, day: 1, start: d("2027-02-01"), shift: "after" },
});

const snapshot = (
	items: readonly RecurringRecord[] = [dividends, gallery, setAside, insurance, oldRule, newRule, future],
): RecurringSnapshot => ({
	today: TODAY,
	items,
});

describe("scheduleWords", () => {
	const base = { start: d("2026-03-05"), shift: "none" } as const;
	it("says every kind of schedule in plain words", () => {
		expect(scheduleWords({ ...base, unit: "week", every: 1, weekday: 5 })).toBe("Every Friday");
		expect(scheduleWords({ ...base, unit: "week", every: 3, weekday: 6 })).toBe("Every 3 weeks on Saturday");
		expect(scheduleWords({ ...base, unit: "month", every: 1, day: 1 })).toBe("On the 1st of every month");
		expect(scheduleWords({ ...base, unit: "month", every: 1, day: 22 })).toBe("On the 22nd of every month");
		expect(scheduleWords({ ...base, unit: "month", every: 2, day: 13 })).toBe("On the 13th, every 2 months");
		expect(scheduleWords({ ...base, unit: "month", every: 1, day: 3 })).toBe("On the 3rd of every month");
		expect(scheduleWords({ ...base, unit: "month", every: 1, day: 11 })).toBe("On the 11th of every month");
		expect(scheduleWords({ ...base, unit: "month", every: 1, day: "last" })).toBe(
			"On the last day of every month",
		);
		expect(scheduleWords({ ...base, unit: "year", every: 1, day: 15 })).toBe(
			"Every year on the 15th of March",
		);
		expect(scheduleWords({ ...base, unit: "year", every: 2, day: 15 })).toBe(
			"Every 2 years on the 15th of March",
		);
	});
});

describe("recurringPage", () => {
	it("lists running items first by name, then ones yet to start, hides ended ones, and counts what is open", () => {
		const page = recurringPage(snapshot());
		expect(page.rows.map((r) => r.id)).toEqual(["r4", "r6", "r1", "r3", "r2", "r7"]);
		expect(page.countText).toBe("6 items.");
		expect(page.endedCount).toBe(1);
		expect(page.endedText).toBe("1 ended item is hidden.");
		expect(page.problemText).toBe("");
		expect(page.empty).toBe(false);
		expect(page.noneShown).toBe(false);
	});

	it("shows ended items when asked, last", () => {
		const page = recurringPage(snapshot(), { showEnded: true });
		expect(page.rows.map((r) => r.id)).toEqual(["r4", "r6", "r1", "r3", "r2", "r7", "r5"]);
		expect(page.endedText).toBe("Showing the 1 ended item.");
		const ended = page.rows.at(-1);
		expect(ended?.status).toBe("ended");
		expect(ended?.statusText).toBe("Ended Oct 31, 2026");
		expect(ended?.nextText).toBe("No more times.");
	});

	it("words a row: amount, kind, paycheck, schedule, status, next times, set-aside and entries", () => {
		const rows = recurringPage(snapshot()).rows;
		const div = rows.find((r) => r.id === "r1");
		expect(div?.amountText).toBe("+$3,100.00");
		expect(div?.directionText).toBe("Money in");
		expect(div?.kindLabel).toBe("Income");
		expect(div?.paycheckLabel).toBe("Mortgage paycheck");
		expect(div?.scheduleText).toBe("Every 2 weeks on Friday");
		expect(div?.shiftText).toBe("If the bank is closed, it moves to the business day before.");
		expect(div?.statusText).toBe("Running");
		expect(div?.nextText).toBe("Next: Fri, Dec 4; Fri, Dec 18; Thu, Dec 31.");
		const aside = rows.find((r) => r.id === "r3");
		expect(aside?.amountText).toBe("-$725.00");
		expect(aside?.directionText).toBe("Money out");
		expect(aside?.setAsideText).toContain("Settings");
		expect(aside?.entriesText).toBe("2 entries dated today or later are tied to it.");
		expect(rows.find((r) => r.id === "r4")?.setAsideText).toBe("");
		expect(rows.find((r) => r.id === "r4")?.entriesText).toBe("");
		expect(rows.find((r) => r.id === "r4")?.nextText).toBe("Next: Thu, Dec 31; Sun, Jan 31; Sun, Feb 28.");
		const pool = rows.find((r) => r.id === "r7");
		expect(pool?.status).toBe("upcoming");
		expect(pool?.statusText).toBe("Starts Feb 1, 2027");
		expect(pool?.nextText).toBe("Next: Mon, Feb 1; Mon, Mar 1; Thu, Apr 1.");
	});

	it("says when an item ends in the future, and one entry as singular", () => {
		const ending = item("e", {
			entriesAhead: 1,
			schedule: {
				unit: "month",
				every: 1,
				day: 5,
				start: d("2026-01-01"),
				end: d("2027-01-31"),
				shift: "none",
			},
		});
		const row = recurringPage(snapshot([ending])).rows.at(0);
		expect(row?.statusText).toBe("Runs through Jan 31, 2027");
		expect(row?.entriesText).toBe("1 entry dated today or later is tied to it.");
	});

	it("narrows by words in the name and says how many it shows of the open ones", () => {
		const page = recurringPage(snapshot(), { filter: "electric" });
		expect(page.rows.map((r) => r.id)).toEqual(["r6"]);
		expect(page.countText).toBe("Showing 1 of 6.");
		const none = recurringPage(snapshot(), { filter: "zzzz" });
		expect(none.rows).toEqual([]);
		expect(none.noneShown).toBe(true);
		expect(none.empty).toBe(false);
		expect(none.endedText).toBe("");
	});

	it("is empty with no items, and notes nothing about paychecks then", () => {
		const page = recurringPage(snapshot([]));
		expect(page.empty).toBe(true);
		expect(page.countText).toBe("No recurring items yet.");
		expect(page.notes).toEqual([]);
		expect(page.noneShown).toBe(false);
	});

	it("notes a table with no paycheck, or no mortgage paycheck, among the open items", () => {
		expect(recurringPage(snapshot([insurance])).notes).toEqual([
			"No paycheck is set up, so the dashboard can't tell whether you are okay.",
			"No mortgage paycheck is set up, so the day lock has no payday to start from.",
		]);
		expect(recurringPage(snapshot([insurance, gallery])).notes).toEqual([
			"No mortgage paycheck is set up, so the day lock has no payday to start from.",
		]);
		expect(recurringPage(snapshot([insurance, dividends])).notes).toEqual([]);
		// An ended mortgage paycheck doesn't count.
		const ended = { ...dividends, schedule: { ...divSchedule, end: d("2026-11-01") } };
		expect(recurringPage(snapshot([ended, gallery])).notes).toHaveLength(1);
	});

	it("flags rows with problems, counts them, and shows an ended row that has one", () => {
		const bad = item("b", {
			name: "Bad",
			amountCents: 0,
			schedule: { ...insSchedule, end: d("2026-01-31") },
		});
		const two = item("c", { name: "Worse", amountCents: 0, schedule: insSchedule });
		const page = recurringPage(snapshot([bad, two, insurance]));
		expect(page.problemText).toBe("2 need fixing.");
		expect(page.rows.find((r) => r.id === "b")?.problems.at(0)).toContain("$0.00");
		expect(page.rows.map((r) => r.id)).toContain("b");
		expect(recurringPage(snapshot([bad, insurance])).problemText).toBe("1 needs fixing.");
	});
});

describe("kinds: Subscription and Other", () => {
	const sub = (
		id: string,
		name: string,
		cents: number,
		schedule: Schedule,
		over: Partial<RecurringRecord> = {},
	) => item(id, { name, amountCents: cents, kind: "subscription", schedule, ...over });
	const monthly = (day: number, every = 1, start = "2026-01-01"): Monthly => ({
		unit: "month",
		every,
		day,
		start: d(start),
		shift: "none",
	});
	const weekly: Weekly = { unit: "week", every: 1, weekday: 5, start: d("2026-01-02"), shift: "none" };
	const yearly: Monthly = { unit: "year", every: 1, day: 1, start: d("2026-03-01"), shift: "none" };
	const pass = sub("s1", "Cobweb TV", -1_599, monthly(3));
	const times = sub("s2", "Spider times", -2_000, yearly);
	const weeks = sub("s3", "Weekly web", -100, weekly);
	const everyTwo = sub("s4", "Two-monthly", -1_200, monthly(5, 2));

	it("labels them and lets a row say its kind", () => {
		const rows = recurringPage(snapshot([pass, { ...insurance, kind: "other" }])).rows;
		expect(rows.map((r) => [r.kind, r.kindLabel]).sort()).toEqual([
			["other", "Other"],
			["subscription", "Subscription"],
		]);
		expect(RECURRING_KIND_CHOICES.map((c) => c.label)).toEqual([
			"Fixed bill",
			"Variable bill",
			"Flex spending",
			"Subscription",
			"Transfer",
			"Income",
			"Other",
		]);
		expect(RECURRING_KIND_FILTER_CHOICES.at(0)).toEqual({ value: "", label: "All kinds" });
		expect(RECURRING_KIND_FILTER_CHOICES).toHaveLength(RECURRING_KIND_CHOICES.length + 1);
	});

	it("totals what running subscriptions cost, as a month and as a year", () => {
		expect(recurringPage(snapshot([insurance, gallery])).subscriptionText).toBe("");
		// $15.99 a month = $191.88 a year.
		expect(recurringPage(snapshot([pass])).subscriptionText).toBe(
			"1 subscription costs about $15.99 a month ($191.88 a year).",
		);
		// 12 x 15.99 + 20.00 once a year + 52 x 1.00 weekly + 6 x 12.00 = 191.88 + 20 + 52 + 72 = 335.88 -> $27.99 a month.
		const all = recurringPage(snapshot([pass, times, weeks, everyTwo]));
		expect(all.subscriptionText).toBe("4 subscriptions cost about $27.99 a month ($335.88 a year).");
	});

	it("rounds to the cent: a share of a cent rounds to the nearest, in the year and in the month", () => {
		// $2.00 every 3 weeks = 52 / 3 x $2.00 = $34.67 a year (not 34.66); $12.07 a year is $1.0058 a month, so $1.01.
		const every3 = sub("w", "Every third", -200, { ...weekly, every: 3 });
		expect(recurringPage(snapshot([every3])).subscriptionText).toBe(
			"1 subscription costs about $2.89 a month ($34.67 a year).",
		);
		const odd = sub("y", "Odd year", -1_207, yearly);
		expect(recurringPage(snapshot([odd])).subscriptionText).toBe(
			"1 subscription costs about $1.01 a month ($12.07 a year).",
		);
	});

	it("counts only subscriptions that are running, go out, and are subscriptions", () => {
		// An amount of nothing is a problem of its own, not a cost.
		expect(recurringPage(snapshot([sub("z", "Free", 0, monthly(3))])).subscriptionText).toBe("");
		const ended = sub("e", "Gone", -500, { ...monthly(3), end: d("2026-11-30") });
		const notYet = sub("n", "Soon", -500, monthly(3, 1, "2027-01-01"));
		const coming = sub("c", "Refund", 500, monthly(3), { amountCents: 500 });
		const bill = { ...pass, id: "b", kind: "fixed" as const };
		expect(recurringPage(snapshot([ended, notYet, coming, bill])).subscriptionText).toBe("");
		// Cover the whole table even when a filter hides the row.
		expect(recurringPage(snapshot([pass]), { filter: "nothing like it" }).subscriptionText).not.toBe("");
	});

	it("narrows the list to one kind, and says so in the count", () => {
		const items = [pass, insurance, oldRule, newRule];
		const only = recurringPage(snapshot(items), { kind: "subscription" });
		expect(only.rows.map((r) => r.name)).toEqual(["Cobweb TV"]);
		expect(only.countText).toBe("Showing 1 of 3.");
		const variable = recurringPage(snapshot(items), { kind: "variable bill" });
		expect(variable.rows.map((r) => r.id)).toEqual(["r6"]);
		// A blank or unknown kind shows everything.
		expect(recurringPage(snapshot(items), { kind: "" }).rows).toHaveLength(3);
		expect(recurringPage(snapshot(items), { kind: "nonsense" }).rows).toHaveLength(3);
		expect(recurringPage(snapshot(items), { kind: "nonsense" }).countText).toBe("3 items.");
		// Together with the words.
		expect(recurringPage(snapshot(items), { kind: "subscription", filter: "crypt" }).noneShown).toBe(true);
		expect(recurringPage(snapshot(items), { kind: "flex" }).noneShown).toBe(true);
	});

	it("saves a subscription and an other item through the form", () => {
		const base: RecurringFormInput = {
			...recurringBlankForm(TODAY),
			name: "Cobweb TV",
			amount: "15.99",
			kind: "subscription",
			day: "3",
			shift: "none",
			start: "2026-12-10",
		};
		const made = recurringFormCheck(snapshot([]), base);
		expect(made.ok && made.request.kind).toBe("subscription");
		expect(recurringFormCheck(snapshot([]), { ...base, direction: "in" }).ok).toBe(false);
		expect(recurringFormCheck(snapshot([]), { ...base, kind: "other", direction: "in" }).ok).toBe(true);
	});
});

describe("recurringProblems", () => {
	const problems = (r: RecurringRecord, others: readonly RecurringRecord[] = []) =>
		recurringProblems([r, ...others])
			.get(r.id)
			?.map((p) => `${p.field}: ${p.text}`) ?? [];

	it("finds nothing wrong with a good table", () => {
		expect(recurringProblems(snapshot().items).size).toBe(0);
	});

	it("flags a blank or too long name", () => {
		expect(problems({ ...insurance, name: "  " })).toEqual(["name: Enter a name."]);
		expect(problems({ ...insurance, name: "x".repeat(81) })).toEqual([
			"name: Keep the name to 80 characters or fewer.",
		]);
		expect(problems({ ...insurance, name: "x".repeat(80) })).toEqual([]);
	});

	it("flags a zero amount and an amount past the limit", () => {
		expect(problems({ ...insurance, amountCents: 0 })).toEqual([
			"amount: The amount is $0.00, so this item does nothing. Enter an amount.",
		]);
		expect(problems({ ...insurance, amountCents: -100_000_001 })).toEqual([
			"amount: The amount has to be under $1,000,000.00.",
		]);
		expect(problems({ ...insurance, amountCents: -100_000_000 })).toEqual([]);
		expect(problems({ ...insurance, amountCents: -1.5 })).toEqual([
			"amount: The amount has to be under $1,000,000.00.",
		]);
	});

	it("flags income that goes out, a bill that comes in, and lets a transfer go either way", () => {
		expect(problems({ ...gallery, amountCents: -5 })).toEqual([
			"amount: Income brings money in. Choose Money in.",
		]);
		expect(problems({ ...insurance, amountCents: 5 })).toEqual([
			"amount: A bill takes money out. Choose Money out.",
		]);
		for (const kind of ["variable bill", "flex"] as const) {
			expect(problems({ ...insurance, kind, amountCents: 5 })).toEqual([
				"amount: A bill takes money out. Choose Money out.",
			]);
		}
		expect(problems({ ...insurance, kind: "subscription", amountCents: 5 })).toEqual([
			"amount: A subscription takes money out. Choose Money out.",
		]);
		expect(problems({ ...insurance, kind: "subscription", amountCents: -5 })).toEqual([]);
		// Other may go either way, like a transfer.
		expect(problems({ ...insurance, kind: "other", amountCents: 5 })).toEqual([]);
		expect(problems({ ...insurance, kind: "other", amountCents: -5 })).toEqual([]);
		expect(problems({ ...insurance, kind: "transfer", amountCents: 5 })).toEqual([]);
		expect(problems({ ...insurance, kind: "transfer", amountCents: -5 })).toEqual([]);
	});

	it("flags a paycheck that isn't income, and one that goes out", () => {
		expect(problems({ ...insurance, paycheck: "paycheck" })).toEqual([
			"paycheck: A paycheck is income. Change the kind to Income, or this to Not a paycheck.",
		]);
		expect(problems({ ...gallery, amountCents: -1 })).toEqual([
			"amount: Income brings money in. Choose Money in.",
		]);
	});

	it("flags a mortgage paycheck that doesn't come at least monthly", () => {
		const words =
			"paycheck: A mortgage paycheck has to come at least once a month, or some months have no payday for the day lock to start from.";
		const every = (n: number, unit: "week" | "month" | "year"): RecurringRecord => ({
			...dividends,
			schedule:
				unit === "week"
					? { unit, every: n, weekday: 5, start: d("2026-01-02"), shift: "before" }
					: { unit, every: n, day: 1, start: d("2026-01-02"), shift: "before" },
		});
		expect(problems(every(4, "week"))).toEqual([]);
		expect(problems(every(5, "week"))).toEqual([words]);
		expect(problems(every(1, "month"))).toEqual([]);
		expect(problems(every(2, "month"))).toEqual([words]);
		expect(problems(every(1, "year"))).toEqual([words]);
		// A plain paycheck may be as rare as it likes.
		expect(problems({ ...every(1, "year"), paycheck: "paycheck" })).toEqual([]);
	});

	it("flags the schedule's own mistakes on their fields", () => {
		const s = insSchedule;
		expect(problems({ ...insurance, schedule: { ...s, every: 0 } })).toEqual([
			"every: Enter a whole number from 1 to 99.",
		]);
		expect(problems({ ...insurance, schedule: { ...s, every: 100 } })).toEqual([
			"every: Enter a whole number from 1 to 99.",
		]);
		expect(problems({ ...insurance, schedule: { ...s, every: 99 } })).toEqual([]);
		expect(problems({ ...insurance, schedule: { ...s, end: d("2025-12-31") } })).toEqual([
			"end: The end day is before the start day.",
		]);
		expect(problems({ ...insurance, schedule: { ...s, day: 32 } })).toEqual([
			"day: Choose the day of the month.",
		]);
		expect(
			problems({
				...insurance,
				// A weekday outside 0 to 6 can only come from a corrupt row.
				schedule: Object.assign({}, divSchedule, { weekday: 9 }),
			}),
		).toEqual(["weekday: Choose the day of the week."]);
		expect(problems({ ...insurance, schedule: { ...s, start: d("1999-12-31") } })).toEqual([
			"start: Pick a start day from 2000 through 2100.",
		]);
		expect(problems({ ...insurance, schedule: { ...s, start: d("2101-01-01") } })).toEqual([
			"start: Pick a start day from 2000 through 2100.",
		]);
		expect(problems({ ...insurance, schedule: { ...s, end: d("2101-01-01") } })).toEqual([
			"end: Pick an end day from 2000 through 2100.",
		]);
		expect(problems({ ...insurance, schedule: { ...s, end: d("2100-12-31") } })).toEqual([]);
		expect(problems({ ...insurance, schedule: { ...s, start: d("2000-01-01") } })).toEqual([]);
	});

	it("flags two items with the same name that run at the same time, but not a rule change", () => {
		expect(recurringProblems([oldRule, newRule]).size).toBe(0);
		const clash = { ...newRule, id: "r8", schedule: { ...newRule.schedule, start: d("2026-10-20") } };
		const found = recurringProblems([oldRule, clash]);
		expect(found.get("r5")?.at(0)?.text).toContain(
			'Another item named "Electric" runs at the same time (from Oct 20, 2026) and falls on the same day.',
		);
		expect(found.get("r8")?.at(0)?.field).toBe("name");
		// Different spelling of the same name still clashes; a different name doesn't.
		expect(recurringProblems([insurance, { ...insurance, id: "x", name: "CRYPT  insurance!" }]).size).toBe(2);
		expect(recurringProblems([insurance, { ...insurance, id: "x", name: "Crypt roof" }]).size).toBe(0);
		// Touching at one day overlaps; a gap does not.
		const ends = { ...oldRule, schedule: { ...oldRule.schedule, end: d("2026-10-20") } };
		expect(
			recurringProblems([
				ends,
				{ ...newRule, id: "n", schedule: { ...newRule.schedule, start: d("2026-10-21") } },
			]).size,
		).toBe(0);
		expect(
			recurringProblems([
				ends,
				{ ...newRule, id: "n", schedule: { ...newRule.schedule, start: d("2026-10-20") } },
			]).size,
		).toBe(2);
	});

	describe("the same name on different days", () => {
		const car = (id: string, schedule: Schedule, amountCents = -45_000): RecurringRecord =>
			item(id, { name: "Hearse payment", amountCents, schedule });
		const monthly = (day: number | "last", extra: Partial<Monthly> = {}): Monthly => ({
			unit: "month",
			every: 1,
			day,
			start: d("2026-01-01"),
			shift: "none",
			...extra,
		});

		it("is not a duplicate: one payment on each of two paydays", () => {
			expect(recurringProblems([car("a", monthly(1)), car("b", monthly(15))]).size).toBe(0);
			expect(recurringProblems([car("a", monthly(15)), car("b", monthly("last"))]).size).toBe(0);
		});

		it("is still a duplicate when the days are the same, whatever the amounts", () => {
			expect(recurringProblems([car("a", monthly(1)), car("b", monthly(1), -10_000)]).size).toBe(2);
			// The 31st lands on the last day of a short month, so it meets "last".
			expect(recurringProblems([car("a", monthly(31)), car("b", monthly("last"))]).size).toBe(2);
		});

		it("is a duplicate when the days only meet some of the time", () => {
			const weekly: Weekly = { unit: "week", every: 1, weekday: 5, start: d("2026-01-02"), shift: "none" };
			// Every Friday meets the 2-weekly Friday, and a Friday the 1st meets "monthly on the 1st".
			expect(recurringProblems([car("a", weekly), car("b", divSchedule)]).size).toBe(2);
			expect(recurringProblems([car("a", weekly), car("b", monthly(1))]).size).toBe(2);
		});

		it("looks years ahead for a day that two slow rules finally share", () => {
			const every = (n: number, start: string): Monthly => ({
				unit: "year",
				every: n,
				day: 1,
				start: d(start),
				shift: "none",
			});
			// 2026, 2029, 2032, 2035 and 2027, 2031, 2035: they meet only in 2035.
			expect(
				recurringProblems([car("a", every(3, "2026-03-01")), car("b", every(4, "2027-03-01"))]).size,
			).toBe(2);
			// 2026, 2030, 2034 and 2028, 2032, 2036 never do.
			expect(
				recurringProblems([car("a", every(4, "2026-03-01")), car("b", every(4, "2028-03-01"))]).size,
			).toBe(0);
		});

		it("is not a duplicate for two every-other-week items on alternate weeks", () => {
			const other: Weekly = { ...divSchedule, start: d("2026-01-09") };
			expect(recurringProblems([car("a", divSchedule), car("b", other)]).size).toBe(0);
		});

		it("looks at where the bank shift puts each day, not where it was scheduled", () => {
			// Sat Jan 31, 2026 and the 30th (a Friday) both land on Fri Jan 30 when shifted back; "last" and 30 differ otherwise.
			const january = { end: d("2026-01-31") };
			expect(
				recurringProblems([
					car("a", monthly("last", { shift: "before", ...january })),
					car("b", monthly(30, { shift: "before", ...january })),
				]).size,
			).toBe(2);
			// Scheduled for different days that the bank calendar does not move together: not the same day.
			expect(
				recurringProblems([
					car("a", monthly("last", { shift: "none", ...january })),
					car("b", monthly(30, { shift: "none", ...january })),
				]).size,
			).toBe(0);
		});

		it("still refuses a twin it can't place (a schedule with a mistake)", () => {
			const broken = car("b", monthly(1, { every: 0 }));
			const found = recurringProblems([car("a", monthly(15)), broken]);
			expect(found.get("a")?.some((p) => p.field === "name")).toBe(true);
			expect(found.get("b")?.some((p) => p.field === "name")).toBe(true);
		});

		it("lets 'No end' stand when the days differ, and refuses it when they meet", () => {
			const first = { ...car("a", monthly(1, { end: d("2026-06-30") })), entriesAhead: 0 };
			const second = car("b", monthly(15, { start: d("2026-07-01") }));
			const asked = (items: readonly RecurringRecord[]) =>
				recurringEndCheck(snapshot(items), { id: "a", basis: recurringBasis(first), on: null });
			expect(asked([first, second]).ok).toBe(true);
			expect(asked([first, car("b", monthly(1, { start: d("2026-07-01") }))]).ok).toBe(false);
		});
	});

	it("lists a row's problems in the form's order", () => {
		const bad = {
			...gallery,
			name: "",
			amountCents: 0,
			paycheck: "mortgage paycheck" as const,
			schedule: { ...gallery.schedule, every: 2 },
		};
		const fields = recurringProblems([bad])
			.get("r2")
			?.map((p) => p.field);
		expect(fields).toEqual(["name", "amount", "paycheck"]);
	});
});

describe("recurringBasis", () => {
	it("changes with every field a person can change", () => {
		const base = recurringBasis(insurance);
		const same = recurringBasis({ ...insurance });
		expect(same).toBe(base);
		const variants: RecurringRecord[] = [
			{ ...insurance, name: "Other" },
			{ ...insurance, amountCents: -9_801 },
			{ ...insurance, kind: "flex" },
			{ ...insurance, paycheck: "paycheck" },
			{ ...insurance, schedule: { ...insSchedule, every: 2 } },
			{ ...insurance, schedule: { ...insSchedule, day: 30 } },
			{ ...insurance, schedule: { ...insSchedule, start: d("2026-01-02") } },
			{ ...insurance, schedule: { ...insSchedule, end: d("2027-01-01") } },
			{ ...insurance, schedule: { ...insSchedule, shift: "before" } },
			{ ...insurance, schedule: { ...insSchedule, unit: "year" } },
			{ ...dividends, schedule: { ...divSchedule, weekday: 4 } },
		];
		const seen = new Set([base]);
		for (const v of variants) seen.add(recurringBasis(v));
		expect(seen.size).toBe(variants.length + 1);
		// Nothing else counts: not the id, nor what the page says about entries.
		const other: RecurringRecord = { ...insurance, id: "zz", entriesAhead: 9, setAside: true };
		expect(recurringBasis(other)).toBe(base);
	});
});

describe("recurringSaveCheck", () => {
	const asRequest = (r: RecurringRecord, over: Partial<RecurringSaveRequest> = {}): RecurringSaveRequest => ({
		id: r.id,
		basis: recurringBasis(r),
		name: r.name,
		amountCents: r.amountCents,
		kind: r.kind,
		...(r.paycheck === undefined ? {} : { paycheck: r.paycheck }),
		schedule: r.schedule,
		...over,
	});

	it("creates a new item", () => {
		const check = recurringSaveCheck(snapshot(), {
			name: " Pool cleaning ",
			amountCents: -4_000,
			kind: "flex",
			schedule: { unit: "week", every: 1, weekday: 2, start: d("2026-12-08"), shift: "none" },
		});
		expect(check.ok && check.plan.kind).toBe("create");
		expect(check.ok && check.plan.kind === "create" && check.plan.fields.name).toBe("Pool cleaning");
		expect(check.ok && check.warnings).toEqual([]);
	});

	it("refuses a new item with a problem, on its field", () => {
		const check = recurringSaveCheck(snapshot(), {
			name: "",
			amountCents: 0,
			kind: "fixed",
			schedule: { unit: "month", every: 1, day: 1, start: d("2026-12-08"), shift: "none" },
		});
		expect(check.ok).toBe(false);
		expect(!check.ok && check.kind === "refused" && check.first).toBe("name");
		expect(!check.ok && check.kind === "refused" && Object.keys(check.errors)).toEqual(["name", "amount"]);
	});

	it("ignores a problem in another row of the table", () => {
		const broken = item("zz", { name: "Broken", amountCents: 0, schedule: insSchedule });
		const check = recurringSaveCheck(
			snapshot([insurance, broken]),
			asRequest(insurance, { name: "Crypt cover" }),
		);
		expect(check.ok).toBe(true);
	});

	it("says gone for an item that isn't there, and stale when it is not as the page saw it", () => {
		const gone = recurringSaveCheck(snapshot(), asRequest({ ...insurance, id: "nope" }));
		expect(gone).toEqual({
			ok: false,
			kind: "gone",
			message: "That item is already gone. The list has been read again.",
		});
		const stale = recurringSaveCheck(
			snapshot(),
			asRequest(insurance, { basis: recurringBasis({ ...insurance, amountCents: -1 }) }),
		);
		expect(stale).toEqual({ ok: false, kind: "stale", message: RECURRING_STALE_WORDS });
		// A change to an existing item with no basis at all is stale, never "the item is as it was".
		const noBasis = recurringSaveCheck(snapshot(), {
			id: "r4",
			name: insurance.name,
			amountCents: insurance.amountCents,
			kind: insurance.kind,
			schedule: insSchedule,
		});
		expect(noBasis).toMatchObject({ ok: false, kind: "stale" });
	});

	it("edits a name or kind in place, and keeps the item's first day", () => {
		const check = recurringSaveCheck(
			snapshot(),
			asRequest(insurance, { name: "Crypt cover", kind: "variable bill" }),
		);
		expect(check.ok && check.plan.kind).toBe("edit");
		expect(check.ok && check.plan.kind === "edit" && check.plan.fields.schedule.start).toBe("2026-01-01");
		expect(check.ok && planWords(check.plan)).toBe(
			"The item changes where it is. Its history stays as it was.",
		);
	});

	it("answers same when nothing is different (the name's spaces don't count)", () => {
		const check = recurringSaveCheck(snapshot(), asRequest(insurance, { name: " Crypt insurance " }));
		expect(check.ok && check.plan).toEqual({ kind: "same", id: "r4" });
		expect(check.ok && planWords(check.plan)).toBe("Nothing is different yet.");
	});

	it("sets or clears an end day in place on a running item", () => {
		const ends = recurringSaveCheck(
			snapshot(),
			asRequest(insurance, { schedule: { ...insSchedule, end: d("2027-06-30") } }),
		);
		expect(ends.ok && ends.plan.kind).toBe("edit");
		const open: Monthly = { unit: "month", every: 1, day: 5, start: d("2026-01-01"), shift: "none" };
		const gym = item("g", { name: "Gym", schedule: { ...open, end: d("2026-10-31") } });
		const cleared = recurringSaveCheck(snapshot([gym]), asRequest(gym, { schedule: open }));
		expect(cleared.ok && cleared.plan.kind).toBe("edit");
		// Clearing the end of the old half of a rule change would make the two overlap.
		const clash = recurringSaveCheck(
			snapshot(),
			asRequest(oldRule, {
				schedule: { unit: "month", every: 1, day: 20, start: oldRule.schedule.start, shift: "none" },
			}),
		);
		expect(!clash.ok && clash.kind === "refused" && clash.first).toBe("name");
	});

	it("refuses a different first day on a running item whose rule is the same", () => {
		const check = recurringSaveCheck(
			snapshot(),
			asRequest(insurance, { schedule: { ...insSchedule, start: d("2026-02-01") } }),
		);
		expect(!check.ok && check.kind === "refused" && check.errors.effective).toBe(
			"The first day of a running item can't change. End it and add a new one.",
		);
	});

	it("ends the old row the day before and starts a new one when the amount changes", () => {
		const check = recurringSaveCheck(
			snapshot(),
			asRequest(insurance, {
				amountCents: -10_500,
				schedule: { ...insSchedule, start: d("2026-12-10") },
			}),
		);
		expect(check.ok && check.plan.kind).toBe("change");
		if (!check.ok || check.plan.kind !== "change") throw new Error("expected a change");
		expect(check.plan.endOn).toBe("2026-12-09");
		expect(check.plan.fields.schedule.start).toBe("2026-12-10");
		expect(check.plan.fields.amountCents).toBe(-10_500);
		expect(check.plan.before.amountCents).toBe(-9_800);
		expect(planWords(check.plan)).toBe(
			"The old rule ends Dec 9, 2026, and a new one starts Dec 10, 2026. Earlier days keep the old rule.",
		);
	});

	it("treats a changed schedule, shift or paycheck flag as a rule change too", () => {
		const start = d("2026-12-04");
		const changes: Partial<RecurringSaveRequest>[] = [
			{ schedule: { ...insSchedule, every: 2, start } },
			{ schedule: { ...insSchedule, day: 15, start } },
			{ schedule: { ...insSchedule, shift: "after", start } },
			{ schedule: { ...insSchedule, unit: "year", start } },
		];
		for (const over of changes) {
			const check = recurringSaveCheck(snapshot(), asRequest(insurance, over));
			expect(check.ok && check.plan.kind).toBe("change");
		}
		const flag = recurringSaveCheck(
			snapshot(),
			asRequest(gallery, { paycheck: "mortgage paycheck", schedule: { ...gallery.schedule, start } }),
		);
		expect(flag.ok && flag.plan.kind).toBe("change");
		expect(flag.ok && flag.warnings).toEqual([
			"The day lock follows the mortgage paychecks. This moves the lock window.",
		]);
		const weekly = recurringSaveCheck(
			snapshot(),
			asRequest(dividends, { schedule: { ...divSchedule, weekday: 4, start } }),
		);
		expect(weekly.ok && weekly.plan.kind).toBe("change");
	});

	it("keeps the new rule's own end day, and the old row's end if it was already ahead", () => {
		const ends = item("e", {
			schedule: {
				unit: "month",
				every: 1,
				day: 5,
				start: d("2026-01-01"),
				end: d("2027-03-31"),
				shift: "none",
			},
		});
		const check = recurringSaveCheck(
			snapshot([ends]),
			asRequest(ends, { amountCents: -2_000, schedule: { ...ends.schedule, start: d("2026-12-20") } }),
		);
		expect(check.ok && check.plan.kind === "change" && check.plan.fields.schedule.end).toBe("2027-03-31");
		expect(check.ok && check.plan.kind === "change" && check.plan.endOn).toBe("2026-12-19");
	});

	it("refuses a new rule that starts too early, in the past, or after the item ended", () => {
		const early = recurringSaveCheck(
			snapshot(),
			asRequest(insurance, {
				amountCents: -1_000,
				schedule: { ...insSchedule, start: d("2026-01-01") },
			}),
		);
		expect(!early.ok && early.kind === "refused" && early.errors.effective).toBe(
			"The new rule has to start after this item's first day (Jan 1, 2026).",
		);
		const past = recurringSaveCheck(
			snapshot(),
			asRequest(insurance, {
				amountCents: -1_000,
				schedule: { ...insSchedule, start: d("2026-12-02") },
			}),
		);
		expect(!past.ok && past.kind === "refused" && past.errors.effective).toBe(
			"The new rule has to start today or later. Days that have passed are left as they are.",
		);
		const today = recurringSaveCheck(
			snapshot(),
			asRequest(insurance, { amountCents: -1_000, schedule: { ...insSchedule, start: TODAY } }),
		);
		expect(today.ok && today.plan.kind).toBe("change");
		const ended = recurringSaveCheck(
			snapshot(),
			asRequest(oldRule, { amountCents: -1_000, schedule: { ...oldRule.schedule, start: d("2026-12-10") } }),
		);
		expect(!ended.ok && ended.kind === "refused" && ended.errors.effective).toBe(
			"This item ended on Oct 31, 2026. Add a new item to start it again, or clear its end day first.",
		);
	});

	it("allows a change on the day after a future end day, but not later", () => {
		const ends = item("e", {
			schedule: {
				unit: "month",
				every: 1,
				day: 5,
				start: d("2026-01-01"),
				end: d("2026-12-09"),
				shift: "none",
			},
		});
		const base = { amountCents: -2_000 };
		const at = (day: string) =>
			recurringSaveCheck(
				snapshot([ends]),
				asRequest(ends, {
					...base,
					schedule: { unit: "month", every: 1, day: 5, start: d(day), shift: "none" },
				}),
			);
		expect(at("2026-12-10").ok).toBe(true);
		expect(at("2026-12-11").ok).toBe(false);
	});

	it("lets any field of an item that hasn't started be corrected in place, first day included", () => {
		const check = recurringSaveCheck(
			snapshot(),
			asRequest(future, { amountCents: -6_000, schedule: { ...future.schedule, start: d("2027-03-01") } }),
		);
		expect(check.ok && check.plan.kind).toBe("edit");
		expect(check.ok && check.plan.kind === "edit" && check.plan.fields.schedule.start).toBe("2027-03-01");
		const bad = recurringSaveCheck(
			snapshot(),
			asRequest(future, { schedule: { ...future.schedule, start: d("1990-03-01") } }),
		);
		expect(!bad.ok && bad.kind === "refused" && bad.first).toBe("start");
	});

	it("puts a first-day mistake on Effective from when a rule change is what starts there", () => {
		const bad = recurringSaveCheck(
			snapshot(),
			asRequest(insurance, { amountCents: 0, schedule: { ...insSchedule, start: d("2026-12-10") } }),
		);
		expect(!bad.ok && bad.kind === "refused" && Object.keys(bad.errors)).toEqual(["amount"]);
		const beyond = recurringSaveCheck(
			snapshot(),
			asRequest(insurance, { amountCents: -1, schedule: { ...insSchedule, start: d("2101-01-01") } }),
		);
		expect(!beyond.ok && beyond.kind === "refused" && beyond.errors.effective).toBe(
			"Pick a start day from 2000 through 2100.",
		);
	});

	it("warns about entries already tied to a changed item, singular and plural", () => {
		const one = { ...insurance, entriesAhead: 1 };
		const many = { ...insurance, entriesAhead: 3 };
		const change = (r: RecurringRecord) =>
			recurringSaveCheck(
				snapshot([r]),
				asRequest(r, { amountCents: -1, schedule: { ...r.schedule, start: d("2026-12-10") } }),
			);
		const w1 = change(one);
		expect(w1.ok && w1.warnings).toEqual([
			"1 entry dated today or later is already tied to this item. It stays where it is.",
		]);
		const w3 = change(many);
		expect(w3.ok && w3.warnings).toEqual([
			"3 entries dated today or later are already tied to this item. They stay where they are.",
		]);
		// An edit in place moves nothing, so says nothing.
		const edit = recurringSaveCheck(snapshot([many]), asRequest(many, { name: "Other" }));
		expect(edit.ok && edit.warnings).toEqual([]);
	});

	it("warns that the set-aside's amount comes from Settings", () => {
		const check = recurringSaveCheck(
			snapshot(),
			asRequest(setAside, {
				amountCents: -80_000,
				schedule: { ...setAside.schedule, start: d("2026-12-10") },
			}),
		);
		expect(check.ok && check.warnings).toContain(
			"This is the mortgage set-aside. Its amount comes from the Settings page, so this amount changes nothing.",
		);
		const rename = recurringSaveCheck(snapshot(), asRequest(setAside, { name: "Mortgage set aside" }));
		expect(rename.ok && rename.warnings).toEqual([]);
	});

	it("warns about a day past the 28th", () => {
		const check = recurringSaveCheck(snapshot(), {
			name: "Late bill",
			amountCents: -100,
			kind: "fixed",
			schedule: { unit: "month", every: 1, day: 29, start: d("2026-12-08"), shift: "none" },
		});
		expect(check.ok && check.warnings).toEqual(["Months with fewer than 29 days use their last day."]);
		const ok = recurringSaveCheck(snapshot(), {
			name: "Late bill",
			amountCents: -100,
			kind: "fixed",
			schedule: { unit: "month", every: 1, day: 28, start: d("2026-12-08"), shift: "none" },
		});
		expect(ok.ok && ok.warnings).toEqual([]);
		const last = recurringSaveCheck(snapshot(), {
			name: "Late bill",
			amountCents: -100,
			kind: "fixed",
			schedule: { unit: "month", every: 1, day: "last", start: d("2026-12-08"), shift: "none" },
		});
		expect(last.ok && last.warnings).toEqual([]);
	});
});

describe("recurringFormCheck", () => {
	const blank = recurringBlankForm(TODAY);
	const good: RecurringFormInput = {
		...blank,
		name: "Pool cleaning",
		amount: "40",
		kind: "flex",
		unit: "week",
		every: "2",
		weekday: "2",
		shift: "none",
		start: "2026-12-08",
	};

	it("starts blank: money out, monthly, starting today", () => {
		expect(blank).toMatchObject({
			direction: "out",
			unit: "month",
			every: "1",
			start: "2026-12-03",
			end: "",
			name: "",
		});
	});

	it("turns a good form into the request to send, with the sign from the direction", () => {
		const check = recurringFormCheck(snapshot(), good);
		expect(check.ok).toBe(true);
		if (!check.ok) return;
		expect(check.request).toEqual({
			name: "Pool cleaning",
			amountCents: -4_000,
			kind: "flex",
			schedule: { unit: "week", every: 2, weekday: 2, start: "2026-12-08", shift: "none" },
		});
		expect(check.plan.kind).toBe("create");
		const income = recurringFormCheck(snapshot(), {
			...good,
			direction: "in",
			kind: "income",
			paycheck: "paycheck",
			amount: "$1,200.50",
			end: "2027-01-31",
		});
		expect(income.ok && income.request.amountCents).toBe(120_050);
		expect(income.ok && income.request.paycheck).toBe("paycheck");
		expect(income.ok && income.request.schedule.end).toBe("2027-01-31");
	});

	it("reads a monthly item's day, a number or the last day", () => {
		const monthly = { ...good, unit: "month", weekday: "", day: "15" };
		const a = recurringFormCheck(snapshot(), monthly);
		expect(a.ok && a.request.schedule).toMatchObject({ unit: "month", day: 15 });
		const b = recurringFormCheck(snapshot(), { ...monthly, unit: "year", day: "last" });
		expect(b.ok && b.request.schedule).toMatchObject({ unit: "year", day: "last" });
	});

	it("puts every typing mistake on its own field and names the first", () => {
		const check = recurringFormCheck(snapshot(), {
			...blank,
			name: " ",
			amount: "abc",
			kind: "envelope",
			paycheck: "bonus",
			unit: "day",
			every: "0",
			shift: "never",
			start: "soon",
			end: "later",
		});
		expect(check.ok).toBe(false);
		if (check.ok) return;
		expect(check.first).toBe("name");
		expect(Object.keys(check.errors)).toEqual([
			"name",
			"amount",
			"kind",
			"paycheck",
			"unit",
			"every",
			"shift",
			"start",
			"end",
		]);
		expect(check.errors.kind).toBe("Pick what kind of item this is.");
		expect(check.errors.unit).toBe("Pick weeks, months or years.");
		expect(check.errors.start).toBe("Pick a real day.");
	});

	it("offers no envelope kind, and refuses one", () => {
		expect(recurringFormCheck(snapshot(), { ...good, kind: "envelope" }).ok).toBe(false);
	});

	it("asks for a weekday or a day of the month, whichever the unit needs", () => {
		const week = recurringFormCheck(snapshot(), { ...good, weekday: "" });
		expect(!week.ok && week.errors.weekday).toBe("Choose the day of the week.");
		const month = recurringFormCheck(snapshot(), { ...good, unit: "month", weekday: "", day: "" });
		expect(!month.ok && month.errors.day).toBe("Choose the day of the month.");
		const big = recurringFormCheck(snapshot(), { ...good, unit: "month", day: "32" });
		expect(!big.ok && big.errors.day).toBe("Choose the day of the month.");
		const text = recurringFormCheck(snapshot(), { ...good, weekday: "7" });
		expect(!text.ok && text.errors.weekday).toBe("Choose the day of the week.");
	});

	it("limits every to a whole number from 1 to 99", () => {
		for (const every of ["", "1.5", "-1", "100", "abc", "0"]) {
			const check = recurringFormCheck(snapshot(), { ...good, every });
			expect(!check.ok && check.errors.every, every).toBe("Enter a whole number from 1 to 99.");
		}
		expect(recurringFormCheck(snapshot(), { ...good, every: "99" }).ok).toBe(true);
		expect(recurringFormCheck(snapshot(), { ...good, every: "1" }).ok).toBe(true);
	});

	it("carries the check's own refusals (income going out, an end before the start, a name clash)", () => {
		const a = recurringFormCheck(snapshot(), { ...good, kind: "income" });
		expect(!a.ok && a.errors.amount).toBe("Income brings money in. Choose Money in.");
		const b = recurringFormCheck(snapshot(), { ...good, end: "2026-12-01" });
		expect(!b.ok && b.errors.end).toBe("The end day is before the start day.");
		const c = recurringFormCheck(snapshot(), { ...good, name: "Crypt insurance", start: "2026-12-08" });
		expect(!c.ok && c.errors.name).toContain("runs at the same time");
	});

	describe("changing an item", () => {
		it("opens with the item's own words, and the day a new rule would take over", () => {
			const form = recurringFormFor(setAside, TODAY);
			expect(form).toMatchObject({
				id: "r3",
				name: "Mortgage set-aside",
				direction: "out",
				amount: "725.00",
				kind: "fixed",
				paycheck: "",
				unit: "week",
				every: "2",
				weekday: "5",
				day: "",
				shift: "before",
				start: "2026-01-02",
				effective: "2026-12-03",
				end: "",
			});
			expect(form.basis).toBe(recurringBasis(setAside));
			const income = recurringFormFor(dividends, TODAY);
			expect(income).toMatchObject({ direction: "in", amount: "3100.00", paycheck: "mortgage paycheck" });
			const monthly = recurringFormFor(insurance, TODAY);
			expect(monthly).toMatchObject({ unit: "month", weekday: "", day: "last" });
			const sold = recurringFormFor(
				{ ...insurance, schedule: { ...insSchedule, end: d("2027-05-31") } },
				TODAY,
			);
			expect(sold.end).toBe("2027-05-31");
			// An item that starts today can't change before tomorrow.
			const todays = recurringFormFor({ ...insurance, schedule: { ...insSchedule, start: TODAY } }, TODAY);
			expect(todays.effective).toBe("2026-12-04");
			const small = recurringFormFor({ ...insurance, amountCents: -5 }, TODAY);
			expect(small.amount).toBe("0.05");
		});

		it("a name-only change is an edit in place and needs no effective day", () => {
			const form = { ...recurringFormFor(insurance, TODAY), name: "Crypt cover", effective: "" };
			const check = recurringFormCheck(snapshot(), form);
			expect(check.ok && check.plan.kind).toBe("edit");
			expect(check.ok && check.request.schedule.start).toBe("2026-01-01");
		});

		it("an unchanged form is the same", () => {
			const check = recurringFormCheck(snapshot(), recurringFormFor(insurance, TODAY));
			expect(check.ok && check.plan.kind).toBe("same");
		});

		it("a new amount is a rule change from the effective day", () => {
			const form = { ...recurringFormFor(insurance, TODAY), amount: "105.00", effective: "2026-12-10" };
			const check = recurringFormCheck(snapshot(), form);
			expect(check.ok && check.plan.kind).toBe("change");
			expect(check.ok && check.request.schedule.start).toBe("2026-12-10");
			expect(check.ok && check.request.id).toBe("r4");
			expect(check.ok && check.request.basis).toBe(recurringBasis(insurance));
		});

		it("a rule change with a missing or odd effective day is refused on Effective from", () => {
			const base = { ...recurringFormFor(insurance, TODAY), amount: "105.00" };
			const blank = recurringFormCheck(snapshot(), { ...base, effective: "" });
			expect(!blank.ok && blank.errors.effective).toBe("Pick a real day.");
			expect(!blank.ok && blank.first).toBe("effective");
			const past = recurringFormCheck(snapshot(), { ...base, effective: "2026-11-01" });
			expect(!past.ok && past.errors.effective).toContain("today or later");
		});

		it("an item that hasn't started takes its start day, not an effective day", () => {
			const form = { ...recurringFormFor(future, TODAY), amount: "60.00", start: "2027-03-01" };
			const check = recurringFormCheck(snapshot(), form);
			expect(check.ok && check.plan.kind).toBe("edit");
			const bad = recurringFormCheck(snapshot(), { ...form, start: "" });
			expect(!bad.ok && bad.errors.start).toBe("Pick a real day.");
		});

		it("says stale in words on the name field when the item has changed under the form", () => {
			const form = {
				...recurringFormFor(insurance, TODAY),
				basis: recurringBasis({ ...insurance, amountCents: -1 }),
			};
			const check = recurringFormCheck(snapshot(), form);
			expect(!check.ok && check.errors.name).toBe(RECURRING_STALE_WORDS);
			const gone = recurringFormCheck(snapshot([gallery]), recurringFormFor(insurance, TODAY));
			expect(!gone.ok && gone.errors.name).toContain("already gone");
		});
	});
});

describe("recurringPreview", () => {
	const blank = recurringBlankForm(TODAY);

	it("waits until the schedule is filled in", () => {
		const waiting = recurringPreview(snapshot(), blank);
		expect(waiting).toEqual({ lines: [], summary: "Fill in the schedule to see when it falls." });
		expect(recurringPreview(snapshot(), { ...blank, day: "5", start: "tomorrow" }).lines).toEqual([]);
		expect(recurringPreview(snapshot(), { ...blank, day: "5", every: "0" }).lines).toEqual([]);
		expect(recurringPreview(snapshot(), { ...blank, day: "5", start: "1999-01-01" }).lines).toEqual([]);
	});

	it("lists the next five times, with the amount once it is typed, and says where the bank's closing moved one", () => {
		const input = {
			...blank,
			name: "x",
			amount: "725",
			direction: "out",
			unit: "month",
			day: "last",
			shift: "before",
			start: "2026-12-03",
		};
		const preview = recurringPreview(snapshot(), input);
		expect(preview.lines).toHaveLength(PREVIEW_COUNT);
		expect(preview.lines.map((l) => l.dayText)).toEqual([
			"Thu, Dec 31",
			"Fri, Jan 29",
			"Fri, Feb 26",
			"Wed, Mar 31",
			"Fri, Apr 30",
		]);
		expect(preview.lines.at(0)?.amountText).toBe("-$725.00");
		expect(preview.lines.at(0)?.movedText).toBe("");
		expect(preview.lines.at(1)?.movedText).toBe(
			"Scheduled for Sun, Jan 31; the bank is closed, so it moves.",
		);
		expect(preview.summary).toBe(
			"5 times shown: Thu, Dec 31; Fri, Jan 29; Fri, Feb 26; Wed, Mar 31; Fri, Apr 30.",
		);
		const noAmount = recurringPreview(snapshot(), { ...input, amount: "" });
		expect(noAmount.lines.at(0)?.amountText).toBe("");
		expect(noAmount.lines).toHaveLength(5);
	});

	it("shows money in with a plus", () => {
		const preview = recurringPreview(snapshot(), {
			...blank,
			direction: "in",
			amount: "10",
			day: "5",
			start: "2026-12-03",
		});
		expect(preview.lines.at(0)?.amountText).toBe("+$10.00");
	});

	it("starts at the item's first day when it is ahead, and stops at its end day", () => {
		const ahead = recurringPreview(snapshot(), {
			...blank,
			day: "1",
			shift: "none",
			start: "2027-02-01",
			end: "2027-03-31",
		});
		expect(ahead.lines.map((l) => l.dayText)).toEqual(["Mon, Feb 1", "Mon, Mar 1"]);
		expect(ahead.summary).toBe("2 times shown: Mon, Feb 1; Mon, Mar 1.");
		const once = recurringPreview(snapshot(), {
			...blank,
			day: "1",
			shift: "none",
			start: "2027-02-01",
			end: "2027-02-01",
		});
		expect(once.summary).toBe("1 time shown: Mon, Feb 1.");
	});

	it("says so when the rule has ended or never falls", () => {
		const ended = recurringPreview(snapshot(), {
			...blank,
			day: "1",
			start: "2026-01-01",
			end: "2026-06-30",
		});
		expect(ended.lines).toEqual([]);
		expect(ended.summary).toBe("That rule has already ended, so it never falls again.");
	});

	it("reads a yearly rule", () => {
		const yearly = recurringPreview(snapshot(), {
			...blank,
			unit: "year",
			day: "15",
			shift: "none",
			start: "2026-03-15",
		});
		expect(yearly.lines.map((l) => l.dayText)).toEqual([
			"Mon, Mar 15",
			"Wed, Mar 15",
			"Thu, Mar 15",
			"Fri, Mar 15",
			"Sat, Mar 15",
		]);
	});

	it("for a running item, shows the old rule's times while nothing changed and the new rule from its effective day", () => {
		const form = recurringFormFor(insurance, TODAY);
		const same = recurringPreview(snapshot(), { ...form, effective: "" });
		expect(same.lines.at(0)?.dayText).toBe("Thu, Dec 31");
		const changed = recurringPreview(snapshot(), { ...form, day: "15", effective: "2026-12-20" });
		expect(changed.lines.map((l) => l.dayText).slice(0, 2)).toEqual(["Fri, Jan 15", "Mon, Feb 15"]);
		const waiting = recurringPreview(snapshot(), { ...form, day: "15", effective: "" });
		expect(waiting.lines).toEqual([]);
		// The amount alone changes the rule too: it needs the effective day.
		const amount = recurringPreview(snapshot(), { ...form, amount: "1.00", effective: "" });
		expect(amount.lines).toEqual([]);
		// A paycheck flag too.
		const flag = recurringPreview(snapshot(), {
			...recurringFormFor(gallery, TODAY),
			paycheck: "",
			effective: "",
		});
		expect(flag.lines).toEqual([]);
	});

	it("is not fooled by an unreadable amount", () => {
		const form = { ...recurringFormFor(insurance, TODAY), amount: "oops", effective: "" };
		const preview = recurringPreview(snapshot(), form);
		// The rule can't be told from the item's own while the amount is unreadable, so it waits for an effective day.
		expect(preview.lines).toEqual([]);
		const withDay = recurringPreview(snapshot(), { ...form, effective: "2026-12-20" });
		expect(withDay.lines.at(0)?.dayText).toBe("Thu, Dec 31");
		expect(withDay.lines.at(0)?.amountText).toBe("");
	});
});

describe("recurringEndCheck", () => {
	const ask = (over: { id?: string; basis?: string; on?: string } = {}): RecurringEndRequest => ({
		id: over.id ?? "r4",
		basis: over.basis ?? recurringBasis(insurance),
		on: d(over.on ?? "2026-12-31"),
	});

	it("ends an item on a day, and keeps what the old row was", () => {
		const check = recurringEndCheck(snapshot(), ask());
		expect(check.ok && check.plan).toEqual({
			id: "r4",
			before: { name: "Crypt insurance", amountCents: -9_800, kind: "fixed", schedule: insSchedule },
			endOn: "2026-12-31",
		});
		expect(check.ok && check.same).toBe(false);
		expect(check.ok && check.warnings).toEqual([]);
	});

	it("knows when the day is the one it already has", () => {
		const check = recurringEndCheck(
			snapshot(),
			ask({ id: "r5", basis: recurringBasis(oldRule), on: "2026-10-31" }),
		);
		expect(check.ok && check.same).toBe(true);
	});

	it("allows the first day itself and refuses an end before it, or outside the calendar", () => {
		expect(recurringEndCheck(snapshot(), ask({ on: "2026-01-01" })).ok).toBe(true);
		const early = recurringEndCheck(snapshot(), ask({ on: "2025-12-31" }));
		expect(early).toEqual({
			ok: false,
			kind: "refused",
			message: "It can't end before it starts (Jan 1, 2026).",
		});
		const wide = recurringEndCheck(snapshot(), ask({ on: "2101-01-01" }));
		expect(wide).toEqual({ ok: false, kind: "refused", message: "Pick an end day from 2000 through 2100." });
		expect(recurringEndCheck(snapshot(), ask({ on: "2100-12-31" })).ok).toBe(true);
	});

	it("says gone and stale, and warns about entries", () => {
		expect(recurringEndCheck(snapshot(), ask({ id: "zz" }))).toMatchObject({ ok: false, kind: "gone" });
		expect(recurringEndCheck(snapshot(), ask({ basis: "[]" }))).toEqual({
			ok: false,
			kind: "stale",
			message: RECURRING_STALE_WORDS,
		});
		const check = recurringEndCheck(
			snapshot(),
			ask({ id: "r3", basis: recurringBasis(setAside), on: "2026-12-31" }),
		);
		expect(check.ok && check.warnings).toEqual([
			"2 entries dated today or later are already tied to this item. They stay where they are.",
		]);
		const one = recurringEndCheck(snapshot([{ ...insurance, entriesAhead: 1 }]), ask());
		expect(one.ok && one.warnings).toEqual([
			"1 entry dated today or later is already tied to this item. It stays where it is.",
		]);
	});
});

describe("recurringEndCheck: no last day", () => {
	const clear = (
		id: string,
		record: RecurringRecord,
		items?: readonly RecurringRecord[],
	): ReturnType<typeof recurringEndCheck> =>
		recurringEndCheck(snapshot(items), { id, basis: recurringBasis(record), on: null });
	const ended = (end: string): RecurringRecord => ({
		...insurance,
		schedule: { ...insSchedule, end: d(end) },
	});

	it("clears a last day, and keeps what the old row was", () => {
		const record = ended("2026-12-31");
		const check = clear("r4", record, [record]);
		expect(check.ok && check.plan).toEqual({
			id: "r4",
			before: {
				name: "Crypt insurance",
				amountCents: -9_800,
				kind: "fixed",
				schedule: { ...insSchedule, end: "2026-12-31" },
			},
			endOn: null,
		});
		expect(check.ok && check.same).toBe(false);
		expect(check.ok && check.warnings).toEqual([]);
	});

	it("knows an item with no last day already has none", () => {
		const check = clear("r4", insurance);
		expect(check.ok && check.same).toBe(true);
		expect(check.ok && check.plan.endOn).toBeNull();
	});

	it("says gone and stale, and warns about entries that stay", () => {
		expect(recurringEndCheck(snapshot(), { id: "zz", basis: "[]", on: null })).toMatchObject({
			ok: false,
			kind: "gone",
		});
		expect(recurringEndCheck(snapshot(), { id: "r4", basis: "[]", on: null })).toEqual({
			ok: false,
			kind: "stale",
			message: RECURRING_STALE_WORDS,
		});
		const record = { ...ended("2026-12-31"), entriesAhead: 2 };
		const check = clear("r4", record, [record]);
		expect(check.ok && check.warnings).toEqual([
			"2 entries dated today or later are already tied to this item. They stay where they are.",
		]);
	});

	it("refuses to clear the last day of a row a new rule took over from", () => {
		const check = clear("r5", oldRule);
		expect(check).toEqual({
			ok: false,
			kind: "refused",
			message:
				'Without a last day it would run at the same time as another item named "Electric" (from Nov 1, 2026). Change a name, or end that one first.',
		});
	});

	it("only counts an item with the same name whose days really meet", () => {
		const record = ended("2026-12-31");
		const twin = (name: string, start: string, end?: string): RecurringRecord =>
			item("t1", {
				name,
				schedule: {
					unit: "month",
					every: 1,
					day: "last",
					start: d(start),
					shift: "none",
					...(end === undefined ? {} : { end: d(end) }),
				},
			});
		// Another name: fine. Same name ignoring case and spaces: refused.
		expect(clear("r4", record, [record, twin("Cobweb", "2026-02-01")]).ok).toBe(true);
		expect(clear("r4", record, [record, twin("  crypt   INSURANCE ", "2026-02-01")]).ok).toBe(false);
		// A twin that ended the day before this one starts never meets it; one that ends on its first day does.
		expect(clear("r4", record, [record, twin("Crypt insurance", "2025-01-01", "2025-12-31")]).ok).toBe(true);
		expect(clear("r4", record, [record, twin("Crypt insurance", "2025-01-01", "2026-01-31")]).ok).toBe(false);
		// A twin that starts long after this one still meets an item with no end.
		expect(clear("r4", record, [record, twin("Crypt insurance", "2100-12-31")]).ok).toBe(false);
		// An item is never its own twin.
		expect(clear("r4", record, [record]).ok).toBe(true);
		// Two blank names are not "the same name": that is a problem of its own, not this check's.
		const blank = { ...record, name: "  " };
		expect(clear("r4", blank, [blank, twin(" ", "2026-02-01")]).ok).toBe(true);
	});
});

describe("recurringRemoveCheck", () => {
	it("keeps what the row was, and warns about entries that stay", () => {
		const ok = recurringRemoveCheck(snapshot(), { id: "r3", basis: recurringBasis(setAside) });
		expect(ok.ok && ok.before.name).toBe("Mortgage set-aside");
		expect(ok.ok && ok.warnings).toEqual([
			"2 entries dated today or later are tied to this item. They stay where they are.",
		]);
		const none = recurringRemoveCheck(snapshot(), { id: "r4", basis: recurringBasis(insurance) });
		expect(none.ok && none.warnings).toEqual([]);
		const one = recurringRemoveCheck(snapshot([{ ...insurance, entriesAhead: 1 }]), {
			id: "r4",
			basis: recurringBasis(insurance),
		});
		expect(one.ok && one.warnings).toEqual([
			"1 entry dated today or later is tied to this item. It stays where it is.",
		]);
	});

	it("says gone and stale", () => {
		expect(recurringRemoveCheck(snapshot(), { id: "zz", basis: "x" })).toMatchObject({
			ok: false,
			kind: "gone",
		});
		expect(recurringRemoveCheck(snapshot(), { id: "r4", basis: "x" })).toEqual({
			ok: false,
			kind: "stale",
			message: RECURRING_STALE_WORDS,
		});
	});
});

// ---------------------------------------------------------------------------------------------------------------
// Edges found by the mutation sweep: each of these broke a comparison or a constant and went unnoticed.

describe("edges: days, dates and words", () => {
	it("offers every day of the month once, then the last day", () => {
		expect(RECURRING_DAY_CHOICES).toHaveLength(33);
		expect(RECURRING_DAY_CHOICES.at(1)).toEqual({ value: "1", label: "1" });
		expect(RECURRING_DAY_CHOICES.at(31)).toEqual({ value: "31", label: "31" });
		expect(RECURRING_DAY_CHOICES.at(-1)).toEqual({ value: "last", label: "The last day of the month" });
	});

	it("names the month of a yearly rule from its two digits", () => {
		const base = { every: 1, shift: "none", unit: "year", day: 5 } as const;
		expect(scheduleWords({ ...base, start: d("2026-12-05") })).toBe("Every year on the 5th of December");
		expect(scheduleWords({ ...base, start: d("2026-10-05") })).toBe("Every year on the 5th of October");
		expect(scheduleWords({ ...base, start: d("2026-01-05") })).toBe("Every year on the 5th of January");
	});

	it("signs money: a plus for money in, none for out or for nothing", () => {
		expect(signedMoney(1)).toBe("+$0.01");
		expect(signedMoney(0)).toBe("$0.00");
		expect(signedMoney(-1)).toBe("-$0.01");
	});
});

describe("edges: running, upcoming and ended", () => {
	const endsToday = item("e1", { name: "Ends today", schedule: { ...insSchedule, end: TODAY } });
	const endedYesterday = item("e2", {
		name: "Ended yesterday",
		schedule: { ...insSchedule, end: d("2026-12-02") },
	});
	const startsToday = item("e3", { name: "Starts today", schedule: { ...insSchedule, start: TODAY } });
	const startsTomorrow = item("e4", {
		name: "A tomorrow",
		schedule: { ...insSchedule, start: d("2026-12-04") },
	});
	const zebra = item("e5", { name: "Zebra feed", schedule: insSchedule });

	it("an item whose last day is today is still running, and one that ended yesterday is not", () => {
		const page = recurringPage(snapshot([endsToday, endedYesterday]), { showEnded: true });
		expect(page.rows.map((r) => [r.id, r.status])).toEqual([
			["e1", "running"],
			["e2", "ended"],
		]);
		expect(page.rows.at(0)?.statusText).toBe("Runs through Dec 3, 2026");
	});

	it("an item that starts today is running; one that starts tomorrow is upcoming and sorts after a running one", () => {
		const page = recurringPage(snapshot([startsTomorrow, zebra, startsToday]));
		expect(page.rows.map((r) => [r.id, r.status])).toEqual([
			["e3", "running"],
			["e5", "running"],
			["e4", "upcoming"],
		]);
	});

	it("a filter that hides the only item says none are shown, not that the table is empty", () => {
		const page = recurringPage(snapshot([zebra]), { filter: "nothing like it" });
		expect(page.noneShown).toBe(true);
		expect(page.empty).toBe(false);
		expect(recurringPage(snapshot([zebra]), { filter: "zebra" }).noneShown).toBe(false);
	});

	it("an item that starts today has begun: a new amount is a new rule from tomorrow, not an edit in place", () => {
		const form = { ...recurringFormFor(startsToday, TODAY), amount: "50.00" };
		const check = recurringFormCheck(snapshot([startsToday]), form);
		expect(check.ok && check.plan.kind).toBe("change");
		expect(form.effective).toBe("2026-12-04");
		const saved = recurringSaveCheck(
			snapshot([startsToday]),
			asChange(startsToday, {
				amountCents: -5_000,
				schedule: { ...startsToday.schedule, start: d("2026-12-04") },
			}),
		);
		expect(saved.ok && saved.plan.kind).toBe("change");
		const preview = recurringPreview(snapshot([startsToday]), form);
		expect(preview.lines.length).toBeGreaterThan(0);
	});
});

/** The request that changes `r` into `over`. */
function asChange(r: RecurringRecord, over: Partial<RecurringSaveRequest>): RecurringSaveRequest {
	return {
		id: r.id,
		basis: recurringBasis(r),
		name: r.name,
		amountCents: r.amountCents,
		kind: r.kind,
		...(r.paycheck === undefined ? {} : { paycheck: r.paycheck }),
		schedule: r.schedule,
		...over,
	};
}

describe("edges: what a problem is", () => {
	it("a bill that comes in by even one cent is a problem, and an item of a kind that isn't offered is too", () => {
		const bill = item("b1", { amountCents: 1, schedule: insSchedule });
		expect(
			recurringProblems([bill])
				.get("b1")
				?.map((p) => p.field),
		).toContain("amount");
		const envelope = Object.assign({}, insurance, { id: "b2", name: "Reserve", kind: "envelope" });
		expect(
			recurringProblems([envelope])
				.get("b2")
				?.map((p) => p.field),
		).toContain("kind");
		expect(recurringProblems([insurance]).size).toBe(0);
	});

	it("warns about the day lock only when a mortgage paycheck is involved", () => {
		const toMortgage = recurringSaveCheck(
			snapshot(),
			asChange(gallery, {
				paycheck: "mortgage paycheck",
				schedule: { ...gallery.schedule, start: d("2026-12-10") },
			}),
		);
		expect(toMortgage.ok && toMortgage.warnings.join(" ")).toContain("day lock");
		const fromMortgage = recurringSaveCheck(
			snapshot(),
			asChange(dividends, {
				paycheck: "paycheck",
				schedule: { ...dividends.schedule, start: d("2026-12-10") },
			}),
		);
		expect(fromMortgage.ok && fromMortgage.warnings.join(" ")).toContain("day lock");
		const neither = recurringSaveCheck(snapshot(), {
			id: gallery.id,
			basis: recurringBasis(gallery),
			name: gallery.name,
			amountCents: gallery.amountCents,
			kind: gallery.kind,
			schedule: { ...gallery.schedule, start: d("2026-12-10") },
		});
		expect(neither.ok).toBe(true);
		expect(neither.ok && neither.warnings.join(" ")).not.toContain("day lock");
		const dropsFlag = recurringSaveCheck(snapshot([gallery]), asChange(gallery, { name: "Gallery 2" }));
		expect(dropsFlag.ok && dropsFlag.warnings.join(" ")).not.toContain("day lock");
	});
});

describe("edges: the form", () => {
	const blank = recurringBlankForm(TODAY);
	const monthly: RecurringFormInput = {
		...blank,
		name: "Hearse wash",
		amount: "40",
		kind: "flex",
		day: "12",
	};

	it("reads every weekday, Sunday as 0", () => {
		for (const [i, text] of ["0", "1", "2", "3", "4", "5", "6"].entries()) {
			const check = recurringFormCheck(snapshot(), { ...monthly, unit: "week", weekday: text, day: "" });
			expect(check.ok && check.request.schedule, text).toMatchObject({ unit: "week", weekday: i });
		}
		expect(recurringFormCheck(snapshot(), { ...monthly, unit: "week", weekday: "7", day: "" }).ok).toBe(
			false,
		);
	});

	it("reads the days 1 through 31 and refuses 0 and 32", () => {
		for (const day of ["1", "15", "31", "last"]) {
			expect(recurringFormCheck(snapshot(), { ...monthly, day }).ok, day).toBe(true);
		}
		for (const day of ["0", "32", "-1", "1.5", "abc", ""]) {
			const check = recurringFormCheck(snapshot(), { ...monthly, day });
			expect(!check.ok && check.errors.day, day).toBe("Choose the day of the month.");
		}
	});

	it("keeps a name of exactly the limit and refuses one character more", () => {
		const exact = "x".repeat(RECURRING_NAME_MAX);
		expect(recurringFormCheck(snapshot(), { ...monthly, name: exact }).ok).toBe(true);
		const over = recurringFormCheck(snapshot(), { ...monthly, name: `${exact}x` });
		expect(!over.ok && over.errors.name).toBe("Keep the name to 80 characters or fewer.");
	});

	it("sends the paycheck flag only when there is one, and an item's own flag doesn't make a typed rule new", () => {
		const flagged = recurringFormCheck(snapshot(), {
			...monthly,
			direction: "in",
			kind: "income",
			paycheck: "paycheck",
		});
		expect(flagged.ok && flagged.request.paycheck).toBe("paycheck");
		const plain = recurringFormCheck(snapshot(), monthly);
		expect(plain.ok && "paycheck" in plain.request).toBe(false);
		// Renaming a paycheck, or a plain item, is an edit in place; the flag staying the same is not a rule change.
		const rename = recurringFormCheck(snapshot(), {
			...recurringFormFor(gallery, TODAY),
			name: "Gallery sales",
		});
		expect(rename.ok && rename.plan.kind).toBe("edit");
		const renamePlain = recurringFormCheck(snapshot(), {
			...recurringFormFor(insurance, TODAY),
			name: "Crypt cover",
		});
		expect(renamePlain.ok && renamePlain.plan.kind).toBe("edit");
		const unflag = recurringFormCheck(snapshot(), {
			...recurringFormFor(gallery, TODAY),
			paycheck: "",
			effective: "2026-12-10",
		});
		expect(unflag.ok && unflag.plan.kind).toBe("change");
		expect(unflag.ok && "paycheck" in unflag.request).toBe(false);
	});

	it("the preview of a new rule on an item that starts today runs from the day the new rule takes over", () => {
		const biweekly = item("w1", {
			name: "Biweekly",
			schedule: { unit: "week", every: 2, weekday: 4, start: TODAY, shift: "none" },
		});
		const form = { ...recurringFormFor(biweekly, TODAY), amount: "50.00" };
		expect(form.effective).toBe("2026-12-04");
		expect(recurringPreview(snapshot([biweekly]), form).lines.at(0)?.dayText).toBe("Thu, Dec 10");
		// Nothing changed: the item's own rule, which falls today.
		expect(recurringPreview(snapshot([biweekly]), { ...form, amount: "10.00" }).lines.at(0)?.dayText).toBe(
			"Thu, Dec 3",
		);
	});

	it("the preview of an item that starts tomorrow follows its Starts day, as nothing has begun", () => {
		const soon = item("w2", {
			name: "Friday soon",
			schedule: { unit: "week", every: 2, weekday: 5, start: d("2026-12-04"), shift: "none" },
		});
		const form = { ...recurringFormFor(soon, TODAY), amount: "50.00" };
		expect(recurringPreview(snapshot([soon]), form).lines.at(0)?.dayText).toBe("Fri, Dec 4");
		const check = recurringFormCheck(snapshot([soon]), form);
		expect(check.ok && check.plan.kind).toBe("edit");
	});

	it("the preview of a paycheck that hasn't changed shows its own rule", () => {
		const preview = recurringPreview(snapshot(), { ...recurringFormFor(gallery, TODAY), effective: "" });
		expect(preview.lines.length).toBe(PREVIEW_COUNT);
	});

	it("the preview waits while the rule has a mistake of its own, such as a last day before the first", () => {
		const wrong = recurringPreview(snapshot(), { ...monthly, start: "2026-12-08", end: "2026-12-01" });
		expect(wrong.lines).toEqual([]);
		expect(wrong.summary).toContain("Fill in");
	});

	it("the preview says never falls for a rule that ends today before its next day, and already ended for one that ended", () => {
		const today = recurringPreview(snapshot(), { ...monthly, day: "15", end: "2026-12-03" });
		expect(today.summary).toBe("That rule never falls from today on.");
		const earlier = recurringPreview(snapshot(), {
			...monthly,
			day: "15",
			start: "2026-01-01",
			end: "2026-12-02",
		});
		expect(earlier.summary).toBe("That rule has already ended, so it never falls again.");
	});
});
