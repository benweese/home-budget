import { describe, expect, test } from "vitest";
import {
	netWorthView,
	NET_WORTH_BANK_STALE_DAYS,
	NET_WORTH_TYPED_STALE_DAYS,
	type NetWorthItem,
} from "../src/net-worth.ts";
import { addDays, parseIsoDate as day, type IsoDate } from "../src/dates.ts";

const today = day("2027-03-15");

const item = (over: Partial<NetWorthItem> & Pick<NetWorthItem, "key" | "group" | "name">): NetWorthItem => ({
	from: day("2026-01-01"),
	records: [],
	...over,
});

const at = (date: string, cents: number, asOf = date) => ({ day: day(date), cents, asOf: day(asOf) });
const now = (cents: number, asOf: IsoDate = today) => ({ cents, asOf });

const checking = item({ key: "account:c", group: "checking", name: "Checking", now: now(100_000) });
const savings = item({ key: "account:s", group: "savings", name: "Savings", now: now(500_000) });
const card = item({ key: "debt:d", group: "debt", name: "Card", now: now(150_000) });

describe("net worth today (MR-640)", () => {
	test("adds what is owned and takes away what is owed", () => {
		const view = netWorthView({ today, items: [checking, savings, card] });
		expect(view.state).toBe("figures");
		expect(view.totalCents).toBe(450_000);
		expect(view.groups).toEqual([
			{ group: "checking", label: "Checking", cents: 100_000 },
			{ group: "savings", label: "Savings", cents: 500_000 },
			{ group: "debt", label: "Debts", cents: -150_000 },
		]);
		expect(view.missing).toBeUndefined();
		expect(view.old).toBeUndefined();
	});

	test("lists the groups in one order, adding the items of each", () => {
		const view = netWorthView({
			today,
			items: [
				card,
				item({ key: "college:1", group: "college", name: "A", now: now(100) }),
				item({ key: "retirement:1", group: "retirement", name: "R", now: now(200) }),
				item({ key: "retirement:2", group: "retirement", name: "S", now: now(300) }),
			],
		});
		expect(view.groups.map((g) => [g.group, g.cents])).toEqual([
			["retirement", 500],
			["college", 100],
			["debt", -150_000],
		]);
		expect(view.totalCents).toBe(600 - 150_000);
	});

	test("can be below zero", () => {
		expect(netWorthView({ today, items: [checking, card] }).totalCents).toBe(-50_000);
	});

	test("says nothing to add up when no balance is known", () => {
		const view = netWorthView({
			today,
			items: [item({ key: "account:s", group: "savings", name: "Savings" })],
		});
		expect(view.state).toBe("empty");
		expect(view.points).toEqual([]);
		expect(view.groups).toEqual([]);
	});

	test("is empty with no items at all", () => {
		expect(netWorthView({ today, items: [] }).state).toBe("empty");
	});

	test("leaves out a debt paid off and anything removed", () => {
		const view = netWorthView({
			today,
			items: [
				checking,
				item({ ...card, ended: { day: day("2027-03-01"), how: "paid-off" } }),
				item({ ...savings, ended: { day: today, how: "removed" } }),
			],
		});
		expect(view.totalCents).toBe(100_000);
		expect(view.missing).toBeUndefined();
	});
});

describe("missing and old balances (MR-641)", () => {
	const noBalance = item({ key: "retirement:1", group: "retirement", name: "Gomez's IRA" });

	test("names what has no balance instead of counting it as zero", () => {
		const view = netWorthView({ today, items: [checking, noBalance] });
		expect(view.totalCents).toBe(100_000);
		expect(view.missing).toBe("Not counted, no balance yet: Gomez's IRA.");
		expect(view.groups.map((g) => g.group)).toEqual(["checking"]);
	});

	test("names every one of them", () => {
		const view = netWorthView({
			today,
			items: [noBalance, item({ key: "account:s", group: "savings", name: "Savings" })],
		});
		expect(view.missing).toBe("Not counted, no balance yet: Savings, Gomez's IRA.");
	});

	test.each([
		["checking", NET_WORTH_BANK_STALE_DAYS],
		["savings", NET_WORTH_BANK_STALE_DAYS],
		["retirement", NET_WORTH_TYPED_STALE_DAYS],
		["college", NET_WORTH_TYPED_STALE_DAYS],
		["debt", NET_WORTH_TYPED_STALE_DAYS],
	] as const)("calls a %s balance old only after %i days", (group, limit) => {
		const aged = (days: number) =>
			netWorthView({
				today,
				items: [item({ key: "k", group, name: "Thing", now: now(100, addDays(today, -days)) })],
			});
		expect(aged(limit).old).toBeUndefined();
		expect(aged(limit + 1).old).toContain("Old balances, still counted: Thing (from ");
	});

	test("gives each old balance its day", () => {
		const view = netWorthView({
			today,
			items: [
				item({ ...savings, now: now(1, day("2027-03-01")) }),
				item({ ...card, now: now(1, day("2027-01-04")) }),
			],
		});
		expect(view.old).toBe("Old balances, still counted: Savings (from Mar 1), Card (from Jan 4).");
	});
});

describe("the trend (MR-642)", () => {
	const recorded = item({
		...checking,
		records: [
			at("2026-12-10", 10_000),
			at("2026-12-31", 20_000),
			at("2027-01-31", 30_000),
			at("2027-02-27", 40_000),
		],
	});

	test("has the first recorded day, each month end since, and today", () => {
		const view = netWorthView({ today, items: [recorded], recordingSince: day("2026-12-10") });
		expect(view.points.map((p) => [p.day, p.label, p.totalCents])).toEqual([
			["2026-12-10", "Dec 10", 10_000],
			["2026-12-31", "Dec 31", 20_000],
			["2027-01-31", "Jan 31", 30_000],
			// The 28th was never recorded: the day before carries over.
			["2027-02-28", "Feb 28", 40_000],
			["2027-03-15", "Today", 100_000],
		]);
	});

	test("starts with today alone before anything was recorded", () => {
		const view = netWorthView({ today, items: [checking] });
		expect(view.points.map((p) => p.day)).toEqual(["2027-03-15"]);
		expect(view.change).toBeUndefined();
	});

	test("shows one point on the day recording starts, and on a month end only once", () => {
		expect(netWorthView({ today, items: [checking], recordingSince: today }).points).toHaveLength(1);
		const view = netWorthView({
			today,
			items: [item({ ...checking, records: [at("2027-02-28", 5)] })],
			recordingSince: day("2027-02-28"),
		});
		expect(view.points.map((p) => p.day)).toEqual(["2027-02-28", "2027-03-15"]);
	});

	test("keeps today and the twelve points before it", () => {
		const view = netWorthView({
			today,
			items: [item({ ...checking, records: [at("2025-01-01", 5)] })],
			recordingSince: day("2025-01-01"),
		});
		expect(view.points).toHaveLength(13);
		expect(view.points.at(0)?.day).toBe("2026-03-31");
		expect(view.points.at(-1)?.day).toBe("2027-03-15");
	});

	test("says on a point what it could not count", () => {
		const view = netWorthView({
			today,
			items: [
				recorded,
				item({ ...savings, records: [at("2027-01-05", 1_000)] }),
				item({ ...card, from: day("2027-02-01") }),
			],
			recordingSince: day("2026-12-10"),
		});
		expect(view.points.at(0)?.note).toBe("Not counting Savings.");
		expect(view.points.at(0)?.totalCents).toBe(10_000);
		expect(view.points.at(2)?.note).toBeUndefined();
		// The card existed from February and nothing was recorded for it.
		expect(view.points.at(3)?.note).toBe("Not counting Card.");
	});

	test("leaves out a point where nothing was known", () => {
		const view = netWorthView({
			today,
			items: [item({ ...checking, records: [at("2027-02-01", 7)] })],
			recordingSince: day("2026-12-10"),
		});
		expect(view.points.map((p) => p.day)).toEqual(["2027-02-28", "2027-03-15"]);
	});

	test("counts a paid-off debt before the day it was paid and not from then on", () => {
		const paid = item({
			key: "debt:p",
			group: "debt",
			name: "Loan",
			ended: { day: day("2027-01-31"), how: "paid-off" },
			records: [at("2026-12-10", 4_000)],
		});
		const view = netWorthView({ today, items: [recorded, paid], recordingSince: day("2026-12-10") });
		expect(view.points.map((p) => p.totalCents)).toEqual([6_000, 16_000, 30_000, 40_000, 100_000]);
		expect(view.points.every((p) => p.note === undefined)).toBe(true);
	});

	test("draws each bar as its share of the largest total, whichever side of zero", () => {
		const view = netWorthView({
			today,
			items: [item({ ...checking, now: now(50), records: [at("2027-02-28", -200)] })],
			recordingSince: day("2027-02-28"),
		});
		expect(view.points.map((p) => p.barPercent)).toEqual([100, 25]);
	});

	test("draws no bar when every total is zero", () => {
		const view = netWorthView({ today, items: [item({ ...checking, now: now(0) })] });
		expect(view.points.map((p) => p.barPercent)).toEqual([0]);
	});
});

describe("the change (MR-643)", () => {
	const since = day("2026-12-31");
	const rich = item({
		...checking,
		records: [at("2026-12-31", 40_000), at("2027-01-31", 60_000), at("2027-02-28", 90_000)],
	});

	test("compares today with the latest point at least 28 days back", () => {
		const view = netWorthView({ today, items: [rich], recordingSince: since });
		expect(view.change).toEqual({ cents: 40_000, sinceLabel: "Jan 31" });
	});

	test("compares with the oldest point while none is 28 days back", () => {
		const view = netWorthView({
			today,
			items: [item({ ...checking, records: [at("2027-03-01", 70_000)] })],
			recordingSince: day("2027-03-01"),
		});
		expect(view.change).toEqual({ cents: 30_000, sinceLabel: "Mar 1" });
	});

	test("takes a point exactly 28 days back and not one 27 days back", () => {
		const view = (first: string) =>
			netWorthView({
				today,
				items: [item({ ...checking, records: [at(first, 1), at("2027-02-28", 90_000)] })],
				recordingSince: day(first),
			}).change?.sinceLabel;
		// Feb 28 is 15 days back, so the older one is taken either way; on Mar 28 it is exactly 28 days.
		expect(view("2027-02-15")).toBe("Feb 15");
		const later = netWorthView({
			today: day("2027-03-28"),
			items: [item({ ...checking, records: [at("2027-01-31", 1), at("2027-02-28", 90_000)] })],
			recordingSince: day("2027-01-31"),
		});
		expect(later.change?.sinceLabel).toBe("Feb 28");
		const dayShort = netWorthView({
			today: day("2027-03-27"),
			items: [item({ ...checking, records: [at("2027-01-31", 1), at("2027-02-28", 90_000)] })],
			recordingSince: day("2027-01-31"),
		});
		expect(dayShort.change?.sinceLabel).toBe("Jan 31");
	});

	test("leaves out what had no balance back then, and says so", () => {
		const view = netWorthView({ today, items: [rich, savings], recordingSince: since });
		expect(view.change).toEqual({
			cents: 40_000,
			sinceLabel: "Jan 31",
			leftOut: "Savings had no balance then or was removed since, so it isn't in this change.",
		});
	});

	test("leaves out what was removed since, on both sides", () => {
		const moved = item({
			key: "retirement:old",
			group: "retirement",
			name: "Old 401(k)",
			ended: { day: day("2027-03-01"), how: "removed" },
			records: [at("2027-01-05", 800_000)],
		});
		const view = netWorthView({
			today,
			items: [rich, moved, item({ ...card, records: [at("2027-01-31", 150_000)] })],
			recordingSince: since,
		});
		expect(view.change).toEqual({
			cents: 40_000,
			sinceLabel: "Jan 31",
			leftOut: "Old 401(k) had no balance then or was removed since, so it isn't in this change.",
		});
	});

	test("counts a debt paid off since as a gain", () => {
		const paid = item({
			...card,
			ended: { day: day("2027-03-01"), how: "paid-off" },
			records: [at("2027-01-31", 25_000)],
		});
		const view = netWorthView({ today, items: [rich, paid], recordingSince: since });
		expect(view.change).toEqual({ cents: 65_000, sinceLabel: "Jan 31" });
	});

	test("says nothing when no item is known at both ends", () => {
		const view = netWorthView({
			today,
			items: [
				item({
					...checking,
					ended: { day: day("2027-03-01"), how: "removed" },
					records: [at("2027-01-31", 5)],
				}),
				savings,
			],
			recordingSince: since,
		});
		expect(view.change).toBeUndefined();
	});

	test("names several left-out items in the plural", () => {
		const view = netWorthView({ today, items: [rich, savings, card], recordingSince: since });
		expect(view.change?.leftOut).toBe(
			"Savings, Card had no balance then or were removed since, so they aren't in this change.",
		);
	});
});

describe("the edges of the trend and of old balances (MR-641, MR-643)", () => {
	const kid = (asOf: IsoDate) => item({ key: "college:1", group: "college", name: "A", now: now(100, asOf) });

	test("a balance typed by hand is old on its 36th day, not its 35th", () => {
		expect(netWorthView({ today, items: [kid(addDays(today, -35))] }).old).toBeUndefined();
		expect(netWorthView({ today, items: [kid(addDays(today, -36))] }).old).toContain("A (from ");
	});

	test("something added on a recorded day counts that day", () => {
		const view = netWorthView({
			today,
			recordingSince: day("2027-02-28"),
			items: [
				item({
					key: "account:s",
					group: "savings",
					name: "Savings",
					from: day("2027-02-28"),
					now: now(10),
					records: [at("2027-02-28", 7)],
				}),
			],
		});
		expect(view.points.map((p) => p.totalCents)).toEqual([7, 10]);
	});

	test("on the first recorded day there is only today", () => {
		const view = netWorthView({
			today,
			recordingSince: today,
			items: [{ ...checking, records: [at(today, 1)] }],
		});
		expect(view.points.map((p) => p.label)).toEqual(["Today"]);
		expect(view.change).toBeUndefined();
	});

	test("something removed that had no balance back then is not mentioned in the change", () => {
		const view = netWorthView({
			today,
			recordingSince: day("2027-01-31"),
			items: [
				{ ...checking, records: [at("2027-01-31", 90_000)] },
				item({
					key: "debt:gone",
					group: "debt",
					name: "Old loan",
					ended: { day: day("2027-02-10"), how: "paid-off" },
				}),
			],
		});
		expect(view.change).toEqual({ cents: 10_000, sinceLabel: "Jan 31" });
	});

	test("history still shows when nothing has a balance today", () => {
		const view = netWorthView({
			today,
			recordingSince: day("2027-01-31"),
			items: [
				item({
					key: "debt:gone",
					group: "debt",
					name: "Old loan",
					ended: { day: day("2027-02-10"), how: "paid-off" },
					records: [at("2027-01-31", 500)],
				}),
			],
		});
		expect(view.state).toBe("figures");
		expect(view.totalCents).toBe(0);
		expect(view.points.map((p) => p.totalCents)).toEqual([-500, 0]);
	});

	test("with every recorded day newer than four weeks, the change looks back to the oldest", () => {
		const view = netWorthView({
			today,
			recordingSince: day("2027-02-20"),
			items: [{ ...checking, records: [at("2027-02-20", 40_000), at("2027-02-28", 70_000)] }],
		});
		expect(view.change).toEqual({ cents: 60_000, sinceLabel: "Feb 20" });
	});
});

describe("what the change names, and old balances from another year (MR-641, MR-643)", () => {
	const base = { ...checking, records: [at("2027-01-31", 90_000)] };
	const loan = (over: Partial<NetWorthItem> = {}) =>
		item({ key: "debt:new", group: "debt", name: "Family loan", from: day("2027-02-10"), ...over });
	const since = (...items: NetWorthItem[]) =>
		netWorthView({ today, recordingSince: day("2027-01-31"), items: [base, ...items] }).change;

	test("says what was added since, so new borrowing isn't read as a gain", () => {
		expect(since(loan({ now: now(1_000_000) }))).toEqual({
			cents: 10_000,
			sinceLabel: "Jan 31",
			leftOut: "Family loan was added since Jan 31, so this change doesn't count it.",
		});
	});

	test("names two added things together", () => {
		const other = loan({ key: "debt:other", name: "Card", now: now(5) });
		expect(since(loan({ now: now(1) }), other)?.leftOut).toBe(
			"Family loan, Card were added since Jan 31, so this change doesn't count them.",
		);
	});

	test("names a debt taken on and paid off in between, and not one removed in between", () => {
		const paid = loan({ ended: { day: day("2027-03-01"), how: "paid-off" } });
		expect(since(paid)?.leftOut).toBe("Family loan was added since Jan 31, so this change doesn't count it.");
		expect(since(loan({ ended: { day: day("2027-03-01"), how: "removed" } }))?.leftOut).toBeUndefined();
	});

	test("says both kinds in two sentences", () => {
		const blank = item({ key: "account:s", group: "savings", name: "Savings", now: now(5) });
		expect(since(loan({ now: now(1) }), blank)?.leftOut).toBe(
			"Family loan was added since Jan 31, so this change doesn't count it. " +
				"Savings had no balance then or was removed since, so it isn't in this change.",
		);
	});

	test("something added on the earlier day itself was there then", () => {
		expect(since(loan({ from: day("2027-01-31"), now: now(1) }))?.leftOut).toContain("had no balance then");
	});

	test("an old balance from another year says the year", () => {
		const kid = item({ key: "college:1", group: "college", name: "A", now: now(1, day("2024-03-10")) });
		expect(netWorthView({ today, items: [kid] }).old).toBe(
			"Old balances, still counted: A (from Mar 10, 2024).",
		);
	});
});
