/** Reading contributions off a savings account's own bank lines (MR-590 and MR-591). */

import { describe, expect, test } from "vitest";
import { parseIsoDate as d } from "../src/dates.ts";
import { accountDeposits, depositBy, depositCoverage, type DepositLine } from "../src/deposits.ts";

const line = (day: string, cents: number, text = "Contribution"): DepositLine => ({
	day: d(day),
	cents,
	text,
});
const year = { since: d("2026-01-01"), through: d("2026-04-10") };

describe("what counts as a deposit (MR-590)", () => {
	test.each([
		["Contribution", "unsaid"],
		["CONTRIB 529", "unsaid"],
		["Payroll deposit", "unsaid"],
		["ACH Deposit", "unsaid"],
		["AUTOMATIC INVESTMENT", "unsaid"],
		["Auto Invest", "unsaid"],
		["Employee Contribution", "own"],
		["Salary deferral", "own"],
		["Pre-tax deferrals", "own"],
		["Roth contribution", "own"],
		["Elective Deferral", "own"],
		["Employer Contribution", "employer"],
		["Company match", "employer"],
		["MATCHING", "employer"],
		["Safe Harbor", "employer"],
		["Profit Sharing", "employer"],
		["Employer Roth match", "employer"],
	] as const)("%s is a deposit (%s)", (text, by) => {
		expect(depositBy({ cents: 1, text })).toBe(by);
	});

	test.each([
		"Dividend reinvestment deposit",
		"DIV CONTRIBUTION",
		"Interest deposit",
		"Capital gain deposit",
		"Earnings on contributions",
		"Reinvested contribution",
		"Rollover contribution",
		"Roll-over deposit",
		"Roth conversion deposit",
		"Refund of contribution",
		"Contribution reversal",
		"Contribution correction",
		"Deposit adjustment",
		"Contribution fee",
		"Fees deposit",
		"Exchange deposit",
		"Distribution deposit",
		"Withdrawal of deposit",
		"Loan deposit",
		"Change in market value",
		"Buy Target Date Fund",
		"",
	])("%s is not", (text) => {
		expect(depositBy({ cents: 1, text })).toBeUndefined();
	});

	test("money out and a zero line are never deposits", () => {
		expect(depositBy({ cents: 0, text: "Contribution" })).toBeUndefined();
		expect(depositBy({ cents: -1, text: "Contribution" })).toBeUndefined();
	});
});

describe("the usual month (MR-591)", () => {
	const months = [
		line("2026-01-15", 10_000),
		line("2026-01-31", 10_000),
		line("2026-02-15", 10_000),
		line("2026-02-28", 10_000),
		line("2026-03-15", 10_000),
		line("2026-03-31", 10_001),
	];

	test("is the average of the last three full months, half a cent up", () => {
		expect(accountDeposits(months, year, d("2026-04-10")).monthly).toEqual({
			cents: 20_000,
			fromMonth: "2026-01",
			toMonth: "2026-03",
		});
		const odd = [line("2026-02-02", 1), line("2026-03-02", 2)];
		expect(
			accountDeposits(odd, { since: d("2026-02-01"), through: d("2026-04-01") }, d("2026-04-10")).monthly
				?.cents,
		).toBe(2);
	});

	test("never counts the month still running, or a month only partly watched", () => {
		const running = [...months, line("2026-04-01", 900_000)];
		expect(accountDeposits(running, year, d("2026-04-10")).monthly?.cents).toBe(20_000);
		// Watched from Jan 2: January is partial, so two months count.
		expect(
			accountDeposits(months, { ...year, since: d("2026-01-02") }, d("2026-04-10")).monthly?.fromMonth,
		).toBe("2026-02");
		// Through the last day of March: March is still running.
		expect(
			accountDeposits(months, { ...year, through: d("2026-03-31") }, d("2026-04-10")).monthly?.toMonth,
		).toBe("2026-02");
		expect(
			accountDeposits(months, { ...year, through: d("2026-04-01") }, d("2026-04-10")).monthly?.toMonth,
		).toBe("2026-03");
	});

	test("takes three months at most", () => {
		const found = accountDeposits(
			[line("2025-12-15", 900_000), ...months],
			{
				since: d("2025-12-01"),
				through: d("2026-04-10"),
			},
			d("2026-04-10"),
		);
		expect(found.monthly).toEqual({ cents: 20_000, fromMonth: "2026-01", toMonth: "2026-03" });
	});

	test("needs deposits on two different days", () => {
		const oneDay = [line("2026-02-10", 700_000), line("2026-02-10", 100)];
		expect(accountDeposits(oneDay, year, d("2026-04-10")).monthly).toBeUndefined();
		expect(
			accountDeposits([...oneDay, line("2026-03-10", 100)], year, d("2026-04-10")).monthly,
		).toBeDefined();
	});

	test("counts a month at twice the usual at most, so a one-off lump sum can't run the projection", () => {
		const lumpy = [line("2026-01-15", 50_000), line("2026-02-15", 50_000), line("2026-03-15", 550_000)];
		// The usual month is $500, so March counts as $1,000: (500 + 500 + 1,000) / 3.
		expect(accountDeposits(lumpy, year, d("2026-04-10")).monthly?.cents).toBe(66_667);
		// Exactly twice the usual is counted whole.
		const twice = [line("2026-01-15", 100), line("2026-02-15", 100), line("2026-03-15", 200)];
		expect(accountDeposits(twice, year, d("2026-04-10")).monthly?.cents).toBe(133);
	});

	test("an empty month inside the three counts as nothing", () => {
		const gap = [line("2026-01-15", 30_000), line("2026-03-15", 30_000)];
		expect(accountDeposits(gap, year, d("2026-04-10")).monthly?.cents).toBe(20_000);
	});

	test("the person's own share is told apart only when every line says whose it is", () => {
		const labelled = [
			line("2026-02-15", 900, "Employee deferral"),
			line("2026-02-15", 300, "Employer match"),
			line("2026-03-15", 900, "Employee deferral"),
			line("2026-03-15", 300, "Employer match"),
		];
		const two = { since: d("2026-02-01"), through: d("2026-04-10") };
		expect(accountDeposits(labelled, two, d("2026-04-10")).monthly).toMatchObject({
			cents: 1200,
			ownCents: 900,
		});
		expect(
			accountDeposits([...labelled, line("2026-03-20", 1)], two, d("2026-04-10")).monthly,
		).not.toHaveProperty("ownCents");
		const employerOnly = labelled.filter((l) => l.text === "Employer match");
		expect(accountDeposits(employerOnly, two, d("2026-04-10")).monthly?.ownCents).toBe(0);
	});

	test("says what has been seen so far, from the first day watched", () => {
		const seen = accountDeposits(
			[line("2026-03-20", 500), line("2026-04-02", 700), line("2026-04-03", -100)],
			{ since: d("2026-03-18"), through: d("2026-04-10") },
			d("2026-04-10"),
		);
		expect(seen).toEqual({ since: "2026-03-18", soFarCents: 1200 });
	});

	test("what was seen so far goes back to the start of the third month at most", () => {
		const seen = accountDeposits(
			[line("2025-12-31", 1), line("2026-01-01", 2)],
			{
				since: d("2025-06-01"),
				through: d("2026-04-10"),
			},
			d("2026-04-10"),
		);
		expect(seen).toMatchObject({ since: "2026-01-01", soFarCents: 2 });
	});
});

describe("how long an account has been watched", () => {
	const window = (from: string, to: string) => ({ from: d(from), to: d(to) });

	test("starts with the first pull's window", () => {
		expect(depositCoverage(undefined, window("2026-03-01", "2026-03-14"))).toEqual({
			since: "2026-03-01",
			through: "2026-03-14",
		});
	});

	test("grows while the windows touch, and never shrinks", () => {
		const held = { since: d("2026-01-01"), through: d("2026-03-14") };
		expect(depositCoverage(held, window("2026-03-15", "2026-03-20"))).toEqual({
			since: "2026-01-01",
			through: "2026-03-20",
		});
		expect(depositCoverage(held, window("2025-12-25", "2026-03-01"))).toEqual({
			since: "2025-12-25",
			through: "2026-03-14",
		});
	});

	test("starts again after a day nobody saw", () => {
		const held = { since: d("2026-01-01"), through: d("2026-03-14") };
		expect(depositCoverage(held, window("2026-03-16", "2026-03-29"))).toEqual({
			since: "2026-03-16",
			through: "2026-03-29",
		});
	});
});

describe("the person's own share (MR-591)", () => {
	test("is never more than the whole, however uneven the months", () => {
		const monthly = accountDeposits(
			[
				{ day: d("2026-09-15"), cents: 100_000, text: "Employee contribution" },
				{ day: d("2026-10-15"), cents: 10_000, text: "Employer match" },
				{ day: d("2026-11-15"), cents: 10_000, text: "Employer match" },
			],
			{ since: d("2026-09-01"), through: d("2026-12-02") },
			d("2026-12-02"),
		).monthly;
		expect(monthly?.cents).toBe(13_333);
		expect(monthly?.ownCents).toBe(6_667);
	});
});

describe("the usual month's edges (MR-591)", () => {
	const watched = { since: d("2026-09-01"), through: d("2026-12-02") };
	const months = (september: number, october: number, november: number): DepositLine[] =>
		[line("2026-09-15", september), line("2026-10-15", october), line("2026-11-15", november)].filter(
			(l) => l.cents > 0,
		);

	test("a lump in the middle month is held, whatever order the months come in", () => {
		expect(accountDeposits(months(500, 5_000, 500), watched, d("2026-12-02")).monthly?.cents).toBe(667);
	});

	test("of two months with money the lower is the usual", () => {
		expect(accountDeposits(months(0, 500, 5_000), watched, d("2026-12-02")).monthly?.cents).toBe(500);
	});

	test("empty months don't pull the usual to nothing", () => {
		const lines = [line("2026-11-13", 300), line("2026-11-30", 300)];
		expect(accountDeposits(lines, watched, d("2026-12-02")).monthly?.cents).toBe(200);
	});

	test("a line dated after the last day watched isn't counted", () => {
		expect(accountDeposits([line("2026-12-03", 700)], watched, d("2026-12-02")).soFarCents).toBe(0);
	});
});

describe("review findings: stale feeds and look-alike words", () => {
	const lines = [line("2026-06-15", 90_000), line("2026-07-15", 90_000), line("2026-08-15", 90_000)];
	const covered = { since: d("2026-01-01"), through: d("2026-09-15") };

	test("a feed read in the last 35 days keeps its figure", () => {
		expect(accountDeposits(lines, covered, d("2026-10-20")).monthly?.cents).toBe(90_000);
	});

	test("a feed not read for longer gives no figure and says how far it was read", () => {
		const seen = accountDeposits(lines, covered, d("2026-10-21"));
		expect(seen.monthly).toBeUndefined();
		expect(seen.readThrough).toBe("2026-09-15");
	});

	test.each([
		["ADDAMS COMPANY PAYROLL DEPOSIT", "unsaid"],
		["Company 401k employee deferral", "own"],
		["Company match", "employer"],
		["Company contribution", "employer"],
		["FDIC Insured Deposit Sweep", undefined],
	])("%s is %s", (text, by) => {
		expect(depositBy({ cents: 1, text })).toBe(by);
	});
});
