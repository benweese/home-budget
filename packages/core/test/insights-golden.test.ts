import { describe, expect, it } from "vitest";
import { buildInsights } from "../src/index.ts";
import { insightsViewSchema } from "../src/wire.ts";
import { loadFixture, readExpected } from "./insights-fixture.ts";

const NAMES = [
	"normal-three-months",
	"tag-split",
	"fund-spend",
	"private-envelope",
	"no-history-empty",
	"no-history-only-income",
	"history-this-month-only",
	"history-started-mid-month",
	"alias-merged",
	"dst-boundaries",
] as const;

describe("Insights golden fixtures", () => {
	for (const name of NAMES) {
		it(`${name}: the view is the reviewed one, and the wire schema accepts it`, () => {
			const { input, now, months } = loadFixture(name);
			const view = buildInsights(input, { now, ...(months === undefined ? {} : { months }) });
			expect(JSON.parse(JSON.stringify(view))).toEqual(readExpected(name, view));
			expect(insightsViewSchema.safeParse(view).success).toBe(true);
		});
	}
});
