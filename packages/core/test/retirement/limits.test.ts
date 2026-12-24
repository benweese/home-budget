import { describe, expect, it } from "vitest";
import {
	CONTRIBUTION_LIMITS,
	contributionLimitCents,
	contributionLimitsFor,
} from "../../src/retirement/limits.ts";

describe("contribution limits", () => {
	it("holds 2026 and 2027 as the IRS published them, each with its source", () => {
		expect(CONTRIBUTION_LIMITS).toEqual([
			{
				year: 2026,
				workplaceCents: 2_450_000,
				catchUp50Cents: 800_000,
				catchUp60to63Cents: 1_125_000,
				iraCents: 750_000,
				iraCatchUp50Cents: 110_000,
				source: expect.stringContaining("irs.gov") as string,
			},
			{
				year: 2027,
				workplaceCents: 2_550_000,
				catchUp50Cents: 850_000,
				catchUp60to63Cents: 1_175_000,
				iraCents: 750_000,
				iraCatchUp50Cents: 110_000,
				source: expect.stringContaining("irs.gov") as string,
			},
		]);
	});

	it("uses the year's own row, else the newest one, and says which year that was", () => {
		expect(contributionLimitsFor(2026).year).toBe(2026);
		expect(contributionLimitsFor(2027).year).toBe(2027);
		expect(contributionLimitsFor(2028).year).toBe(2027);
		expect(contributionLimitsFor(2025).year).toBe(2027);
	});

	it.each([
		["workplace", 49, 2_450_000],
		["workplace", 50, 3_250_000],
		["workplace", 59, 3_250_000],
		["workplace", 60, 3_575_000],
		["workplace", 63, 3_575_000],
		["workplace", 64, 3_250_000],
		["ira", 49, 750_000],
		["ira", 50, 860_000],
		["ira", 61, 860_000],
	] as const)("a %s limit at age %i in 2026 is %i cents", (kind, age, cents) => {
		expect(contributionLimitCents(kind, age, contributionLimitsFor(2026))).toBe(cents);
	});
});
