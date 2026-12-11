import { dateInZone } from "@home-budget/core";
import { insightsViewSchema } from "@home-budget/core/wire";
import { demoNow } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { mockOptionsFromSearch } from "../src/data/mock-options.ts";

// The mock's Insights read: the Addams household's history summed by core, for the person using the page. The API source's own
// test (fake fetch) is in api-data-source.test.ts and the real Worker's in apps/worker/test/api/insights.test.ts.

const source = (as: "admin" | "member") => createMockDataSource({ as, now: demoNow });

describe("the mock Insights read", () => {
	it("answers a view the wire schema accepts, for both roles", async () => {
		for (const as of ["admin", "member"] as const) {
			const view = await source(as).getInsights();
			expect(insightsViewSchema.safeParse(view).success, as).toBe(true);
			expect(view.highlights.length, as).toBeGreaterThan(0);
		}
	});

	it("is the same read twice (nothing is kept or changed between asks)", async () => {
		const mock = source("admin");
		expect(await mock.getInsights()).toEqual(await mock.getInsights());
	});

	it("starts with four months of history and names the current month from the mock's moment", async () => {
		const view = await source("admin").getInsights();
		expect(view.history.state).not.toBe("empty");
		const thisMonth = dateInZone(demoNow, "America/New_York").slice(0, 7);
		expect(view.months.at(-1)?.month).toBe(thisMonth);
		expect(view.months.at(-1)?.current).toBe(true);
	});

	it("shows the Member their own private envelope by name and the admin's as Private", async () => {
		const asMember = await source("member").getInsights();
		const asAdmin = await source("admin").getInsights();
		const names = (view: typeof asAdmin) => view.trend.map((row) => row.name);
		expect(names(asMember)).toContain("Surprise gifts");
		expect(names(asAdmin)).not.toContain("Surprise gifts");
		expect(names(asMember).join()).not.toMatch(/train/i);
	});

	it.each(["history", "one-month", "partial", "empty"] as const)(
		"?insights=%s starts that history",
		async (name) => {
			const options = mockOptionsFromSearch(`?insights=${name}`, true);
			expect(options.insights).toBe(name);
			const view = await createMockDataSource({ as: "admin", now: demoNow, ...options }).getInsights();
			expect(insightsViewSchema.safeParse(view).success).toBe(true);
			expect(view.history.state === "empty").toBe(name === "empty");
		},
	);

	it("ignores an insights word it doesn't know", () => {
		expect(mockOptionsFromSearch("?insights=lots", true).insights).toBeUndefined();
	});

	it("fails like every other mock read when the mock says so", async () => {
		const options = mockOptionsFromSearch("?mock=error", true);
		await expect(createMockDataSource({ as: "admin", ...options }).getInsights()).rejects.toThrow();
	});
});
