/**
 * The Addams household's retirement savings (MR-540 to MR-550), at the demo's Thursday Dec 3: a 401(k) the bank pull fills and an IRA
 * for Gomez, a 403(b) for Morticia, and this year's Social Security estimates for both. Every name and figure here is made up. Each call
 * builds a fresh copy.
 */

import { parseIsoDate, RETIREMENT_DEFAULT_ASSUMPTIONS, type RetirementSnapshot } from "@home-budget/core";
import { demoToday, people } from "./addams.ts";

const d = parseIsoDate;

const nameOf = (id: "gomez" | "morticia"): string => people.find((person) => person.id === id)?.name ?? id;

export function retirementFixture(): RetirementSnapshot {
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
				accounts: base.accounts.map((a) => (a.id === "ret-001" ? { ...a, ownMonthlyCents: 250_000 } : a)),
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
