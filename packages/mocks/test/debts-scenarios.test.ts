import { debtsPage, simulatePayoff } from "@home-budget/core";
import { describe, expect, it } from "vitest";
import { debtsScenario, demoToday } from "../src/index.ts";

const pageOf = (scenario: Parameters<typeof debtsScenario>[0]) => {
	const { debts, paychecksLeft } = debtsScenario(scenario);
	return debtsPage({ today: demoToday, debts, extraCents: 0, paychecksLeft }, "admin");
};

describe("the demo's Debts scenarios", () => {
	it("list is the household's fixtures with the paychecks left before the store deal", () => {
		const { debts, paychecksLeft } = debtsScenario("list");
		expect(debts).toHaveLength(6);
		expect(paychecksLeft).toEqual({ "debt-003": 6 });
	});

	it("empty has no debts", () => {
		expect(pageOf("empty").empty).toBe(true);
	});

	it("promo has a reminder at 30 days and one past due, in that urgency", () => {
		expect(pageOf("promo").reminders.map((r) => [r.name, r.stage])).toEqual([
			["Sample Garden Deal", "past_due"],
			["Sample Furniture Deal", "thirty"],
		]);
	});

	it("never is a plan that does not pay off, and the other scenarios do", () => {
		expect(pageOf("never").payoff?.state).toBe("never");
		for (const scenario of ["list", "promo", "kinds"] as const) {
			expect(pageOf(scenario).payoff?.state, scenario).toBe("paid_off");
		}
	});

	it("kinds has one active debt of each kind", () => {
		const { debts } = debtsScenario("kinds");
		expect(new Set(debts.filter((d) => d.status === "active").map((d) => d.kind)).size).toBe(6);
		expect(debts.every((d) => d.status === "active")).toBe(true);
	});

	it("each call is a fresh copy, so a write to one never reaches another", () => {
		expect(debtsScenario("list").debts).not.toBe(debtsScenario("list").debts);
		const result = simulatePayoff({ today: demoToday, debts: debtsScenario("never").debts, extraCents: 0 });
		expect(result.plan.status).toBe("never");
	});
});
