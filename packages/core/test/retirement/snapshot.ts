/** A made-up household for the Retirement tests: the Addams admin and member on Thu Dec 3, 2026. */

import { parseIsoDate } from "../../src/dates.ts";
import {
	RETIREMENT_DEFAULT_ASSUMPTIONS,
	type RetirementAccount,
	type RetirementSnapshot,
} from "../../src/retirement/types.ts";

export const today = parseIsoDate("2026-12-03");

export const workplace = (over: Partial<RetirementAccount> = {}): RetirementAccount => ({
	id: "acct-gomez",
	personId: "gomez",
	name: "Sample 401(k)",
	kind: "workplace",
	ownMonthlyCents: 50_000,
	employerMonthlyCents: 0,
	linked: false,
	balance: { asOf: today, cents: 10_000_000, source: "manual" },
	...over,
});

export const snapshot = (over: Partial<RetirementSnapshot> = {}): RetirementSnapshot => ({
	today,
	people: [
		{ id: "gomez", name: "Gomez", birthMonth: "1980-02", targetAge: 65 },
		{ id: "morticia", name: "Morticia", birthMonth: "1982-10", targetAge: 67 },
	],
	accounts: [workplace()],
	estimates: [
		{ personId: "gomez", enteredYear: 2026, at62Cents: 190_000, at67Cents: 270_000, at70Cents: 335_000 },
	],
	// Pinned here, so the worked figures don't move when a default does.
	assumptions: { ...RETIREMENT_DEFAULT_ASSUMPTIONS, growthBp: 500 },
	...over,
});
