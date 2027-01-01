/**
 * The Addams household's retirement savings (MR-540 to MR-550), at the demo's Thursday Dec 3: a 401(k) the bank pull fills and an IRA
 * for Gomez, a 403(b) for Morticia, and this year's Social Security estimates for both. Every name and figure here is made up. Each call
 * builds a fresh copy.
 */

import {
	accountDeposits,
	depositBy,
	parseIsoDate,
	RETIREMENT_BANK_LINES_SHOWN,
	RETIREMENT_DEFAULT_ASSUMPTIONS,
	type DepositLine,
	type RetirementSnapshot,
} from "@home-budget/core";
import { demoToday, people } from "./addams.ts";

const d = parseIsoDate;

const nameOf = (id: "gomez" | "morticia"): string => people.find((person) => person.id === id)?.name ?? id;

/** The first day the demo's 401(k) lines have been watched; they run through the day before the demo's today. */
export const RETIREMENT_FEED = { since: d("2026-09-01"), through: d("2026-12-02") };

/** Gomez's 401(k) lines at the bank, newest first: two paydays a month, adding up to the typed figures. */
export function retirementBankLines(): DepositLine[] {
	const paydays = ["2026-11-30", "2026-11-13", "2026-10-30", "2026-10-15", "2026-09-30", "2026-09-15"];
	return paydays.flatMap((day) => [
		{ day: d(day), cents: 45_000, text: "Employee contribution" },
		{ day: d(day), cents: 15_000, text: "Employer match" },
	]);
}

export function retirementFixture(): RetirementSnapshot {
	const lines = retirementBankLines();
	return {
		today: demoToday,
		people: [
			{ id: "gomez", name: nameOf("gomez"), birthMonth: "1978-04", targetAge: 65 },
			{ id: "morticia", name: nameOf("morticia"), birthMonth: "1981-10", targetAge: 65 },
		],
		accounts: [
			{
				id: "ret-001",
				personId: "gomez",
				name: "Sample 401(k)",
				kind: "workplace",
				ownMonthlyCents: 90_000,
				employerMonthlyCents: 30_000,
				last4: "0042",
				linked: true,
				balance: { asOf: d("2026-12-02"), cents: 12_800_000, source: "bank" },
				deposits: accountDeposits(lines, RETIREMENT_FEED, RETIREMENT_FEED.through),
				pay: { ownPercentBp: 600, employerPercentBp: 200, salaryCents: 18_000_000 },
				bankLines: lines
					.slice(0, RETIREMENT_BANK_LINES_SHOWN)
					.map((line) => ({ ...line, counted: depositBy(line) !== undefined })),
			},
			{
				id: "ret-002",
				personId: "gomez",
				name: "Example IRA",
				kind: "ira",
				ownMonthlyCents: 50_000,
				employerMonthlyCents: 0,
				linked: false,
				balance: { asOf: d("2026-11-28"), cents: 4_200_000, source: "manual" },
			},
			{
				id: "ret-003",
				personId: "morticia",
				name: "Sample 403(b)",
				kind: "workplace",
				ownMonthlyCents: 60_000,
				employerMonthlyCents: 20_000,
				linked: false,
				balance: { asOf: d("2026-12-01"), cents: 9_600_000, source: "manual" },
				pay: { ownPercentBp: 600, employerPercentBp: 200, salaryCents: 12_000_000 },
			},
		],
		estimates: [
			{ personId: "gomez", enteredYear: 2026, at62Cents: 190_000, at67Cents: 270_000, at70Cents: 335_000 },
			{ personId: "morticia", enteredYear: 2026, at62Cents: 150_000, at67Cents: 210_000, at70Cents: 260_000 },
		],
		assumptions: { ...RETIREMENT_DEFAULT_ASSUMPTIONS },
	};
}

export type RetirementScenario = "list" | "empty" | "over" | "due" | "stale";

/**
 * The starting households of the mock Retirement page (`?retirement=`): the usual one, nothing entered, contributions over a limit,
 * last year's estimates (so the January reminder shows) and balances gone stale.
 */
export function retirementScenario(scenario: RetirementScenario = "list"): RetirementSnapshot {
	const base = retirementFixture();
	switch (scenario) {
		case "list":
			return base;
		case "empty":
			return {
				...base,
				people: base.people.map(({ id, name }) => ({ id, name, targetAge: 65 })),
				accounts: [],
				estimates: [],
			};
		case "over":
			return {
				...base,
				accounts: base.accounts.map((a) => {
					if (a.id !== "ret-001") return a;
					// Pay only: the bank's lines would stand in for it. 15% of $200,000.00 is $2,500.00 a month.
					const rest = {
						...a,
						ownMonthlyCents: 250_000,
						pay: { ownPercentBp: 1_500, employerPercentBp: 180, salaryCents: 20_000_000 },
					};
					delete rest.deposits;
					delete rest.bankLines;
					return rest;
				}),
			};
		case "due":
			return {
				...base,
				estimates: base.estimates.map((e) => ({ ...e, enteredYear: e.enteredYear - 1 })),
			};
		case "stale":
			return {
				...base,
				accounts: base.accounts.map((a) =>
					a.balance === undefined ? a : { ...a, balance: { ...a.balance, asOf: d("2026-10-01") } },
				),
			};
	}
}
