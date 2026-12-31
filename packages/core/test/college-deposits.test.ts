/** A linked 529's deposits read from the bank (MR-594). */

import { describe, expect, it } from "vitest";
import { collegePage } from "../src/college-page.ts";
import {
	COLLEGE_DEFAULTS,
	collegeMonthlyCents,
	collegeMonthlyNeededCents,
	simulateCollege,
	type CollegeKid,
} from "../src/college.ts";
import { parseIsoDate as d } from "../src/dates.ts";
import { listedLines } from "../src/deposits.ts";

const today = d("2026-12-03");
const typed: CollegeKid = {
	id: "college-1",
	name: "Kid A",
	birthYear: 2015,
	birthMonth: 3,
	goal: "four_year",
	balanceCents: 1_000_000,
	balanceAsOf: d("2026-12-01"),
	monthlyCents: 10_000,
};
const seen = (monthly?: number): CollegeKid => ({
	...typed,
	deposits: {
		since: d("2026-09-01"),
		soFarCents: monthly === undefined ? 0 : monthly * 3,
		...(monthly === undefined
			? {}
			: { monthly: { cents: monthly, fromMonth: "2026-09", toMonth: "2026-11" } }),
	},
});
const run = (kid: CollegeKid) => simulateCollege(kid, COLLEGE_DEFAULTS, today, COLLEGE_DEFAULTS.growthBp);
const cardOf = (kid: CollegeKid) =>
	collegePage({ today, kids: [kid], assumptions: COLLEGE_DEFAULTS }, "admin");
const words = (parts: readonly unknown[]): string => JSON.stringify(parts);

describe("a 529 with deposits read from the bank", () => {
	it("uses the bank's usual month in place of the typed one", () => {
		expect(collegeMonthlyCents(seen(30_000))).toBe(30_000);
		expect(run(seen(30_000))).toEqual(run({ ...typed, monthlyCents: 30_000 }));
		expect(cardOf(seen(30_000)).savingCents).toBe(30_000);
		expect(collegeMonthlyNeededCents(seen(30_000), COLLEGE_DEFAULTS, today)).toBe(
			collegeMonthlyNeededCents({ ...typed, monthlyCents: 30_000 }, COLLEGE_DEFAULTS, today),
		);
	});

	it("keeps the typed figure while the bank gives no usual month", () => {
		expect(collegeMonthlyCents(seen())).toBe(10_000);
		expect(collegeMonthlyCents(typed)).toBe(10_000);
		expect(run(seen())).toEqual(run(typed));
	});

	it("says where the figure is from and lists the latest lines", () => {
		const row = cardOf({
			...seen(30_000),
			bankLines: [{ day: d("2026-11-30"), cents: 30_000, text: "Contribution", counted: true }],
		}).kids.at(0);
		expect(words(row?.savingParts ?? [])).toContain("a month, by the bank's deposits.");
		expect(row?.depositsText).toBe(
			"Worked out from the bank's deposits, September 2026 to November 2026. The typed figure is kept in case the bank stops showing deposits.",
		);
		expect(row?.bankLines).toEqual([
			{ dayText: "Mon, Nov 30, 2026", cents: 30_000, text: "Contribution", counted: true },
		]);
	});

	it("says why the typed figure is still used, and nothing for an account never read", () => {
		expect(cardOf(seen()).kids.at(0)?.depositsText).toBe(
			"No deposits seen in the bank's lines since Tue, Sep 1, 2026, so the typed figure is used.",
		);
		expect(cardOf(typed).kids.at(0)?.depositsText).toBe("");
		expect(cardOf(typed).kids.at(0)?.bankLines).toEqual([]);
	});
});

describe("the edges of the bank's figure", () => {
	const older = { ...typed, balanceAsOf: d("2026-09-01") };

	it("is used for the months already gone by as well as the ones to come", () => {
		const bank: CollegeKid = { ...seen(30_000), balanceAsOf: older.balanceAsOf };
		expect(run(bank)).toEqual(run({ ...older, monthlyCents: 30_000 }));
	});

	it("isn't claimed for an account whose lines give no usual month", () => {
		expect(words(cardOf(seen()).kids.at(0)?.savingParts ?? [])).toContain('" a month."');
		expect(words(cardOf(seen()).kids.at(0)?.savingParts ?? [])).not.toContain("by the bank's deposits");
	});

	it("lists only the newest lines, each marked for whether it counts", () => {
		const lines = [
			{ day: d("2026-11-30"), cents: 500, text: "Dividend" },
			{ day: d("2026-11-15"), cents: 700, text: "Contribution" },
			{ day: d("2026-10-15"), cents: 900, text: "Contribution" },
		];
		expect(listedLines(lines, 2).map((l) => [l.cents, l.counted])).toEqual([
			[500, false],
			[700, true],
		]);
	});
});
