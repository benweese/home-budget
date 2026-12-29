/**
 * The College page's made-up household (MR-560 to MR-566), at the demo's Thursday Dec 3: three kids called only "Kid A",
 * "Kid B" and "Kid C", with made-up birth months and balances chosen so two of them are in college at once. Each call builds
 * a fresh copy. The Worker's local seed has no College rows.
 */

import {
	accountDeposits,
	COLLEGE_DEFAULTS,
	DEPOSIT_LINES_SHOWN,
	listedLines,
	parseIsoDate,
	type CollegeKid,
	type CollegeSnapshot,
	type DepositLine,
} from "@home-budget/core";
import { demoToday } from "./addams.ts";

const d = parseIsoDate;

/** `list` is the usual three; `empty` has none; `edges` has a kid in college, one finished and one starting this fall. */
export const COLLEGE_SCENARIOS = ["list", "empty", "edges"] as const;
export type CollegeScenario = (typeof COLLEGE_SCENARIOS)[number];

/** The made-up last 4 the demo links a kid's 529 by. */
export const COLLEGE_LAST4: Readonly<Record<string, string>> = { "college-001": "0529" };

/** The days Kid A's linked 529 has been watched. */
export const COLLEGE_FEED = { since: d("2026-09-01"), through: d("2026-12-02") } as const;

/** Two deposits a month into Kid A's 529, newest first: together the same $500.00 a month that was typed. */
export const collegeBankLines = (): readonly DepositLine[] =>
	["2026-11-30", "2026-11-15", "2026-10-30", "2026-10-15", "2026-09-30", "2026-09-15"].map((day) => ({
		day: d(day),
		cents: 25_000,
		text: "Contribution",
	}));

export function collegeFixtures(): readonly CollegeKid[] {
	const lines = collegeBankLines();
	return [
		{
			id: "college-001",
			name: "Kid A",
			birthYear: 2012,
			birthMonth: 3,
			goal: "four_year",
			balanceCents: 4_200_000,
			balanceAsOf: d("2026-12-01"),
			monthlyCents: 50_000,
			balanceFromBank: true,
			deposits: accountDeposits(lines, COLLEGE_FEED, COLLEGE_FEED.through),
			bankLines: listedLines(lines, DEPOSIT_LINES_SHOWN),
		},
		{
			id: "college-002",
			name: "Kid B",
			birthYear: 2013,
			birthMonth: 10,
			goal: "two_year",
			balanceCents: 2_100_000,
			balanceAsOf: d("2026-11-15"),
			monthlyCents: 12_500,
		},
		{
			id: "college-003",
			name: "Kid C",
			birthYear: 2018,
			birthMonth: 6,
			goal: "undecided",
			balanceCents: 200_000,
			balanceAsOf: d("2026-12-01"),
			monthlyCents: 7_500,
		},
	];
}

/** A kid already in college, one who has finished, and one starting this fall with nothing saved. */
function edgeKids(): readonly CollegeKid[] {
	const usual = { balanceAsOf: d("2026-12-01"), monthlyCents: 10_000 };
	return [
		{
			...usual,
			id: "college-101",
			name: "Kid A",
			birthYear: 2008,
			birthMonth: 2,
			goal: "four_year",
			balanceCents: 6_000_000,
		},
		{
			...usual,
			id: "college-102",
			name: "Kid B",
			birthYear: 2002,
			birthMonth: 4,
			goal: "two_year",
			balanceCents: 35_000,
		},
		{
			...usual,
			id: "college-103",
			name: "Kid C",
			birthYear: 2009,
			birthMonth: 5,
			goal: "two_year",
			startYear: 2027,
			balanceCents: 0,
			yearCostCents: 900_000,
			yearCostPriceYear: 2026,
		},
	];
}

export function collegeScenario(scenario: CollegeScenario): CollegeSnapshot {
	const kids = scenario === "empty" ? [] : scenario === "edges" ? edgeKids() : collegeFixtures();
	return { today: demoToday, kids, assumptions: COLLEGE_DEFAULTS };
}
