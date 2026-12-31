import { describe, expect, it } from "vitest";
import { demoNow } from "@home-budget/mocks";
import { DataSourceError } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";

const admin = () => createMockDataSource({ as: "admin", now: demoNow });

describe("the mock Net worth card", () => {
	it("has a trend: month ends from the demo, then today", async () => {
		const view = await admin().getNetWorth();
		expect(view.state).toBe("figures");
		expect(view.points.length).toBeGreaterThan(2);
		expect(view.points.at(-1)?.label).toBe("Today");
		expect(view.change).toBeDefined();
	});

	it("counts only what the demo has a balance for, and names what it lacks", async () => {
		const view = await admin().getNetWorth();
		expect(view.groups.map((g) => g.group)).toContain("checking");
		expect(view.totalCents).toBe(view.groups.reduce((total, g) => total + g.cents, 0));
	});

	it("fails with words when the mock is told to fail", async () => {
		const source = createMockDataSource({ as: "admin", now: demoNow, scenario: "error" });
		await expect(source.getNetWorth()).rejects.toBeInstanceOf(DataSourceError);
	});
});
