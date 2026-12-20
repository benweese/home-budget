import { createHash } from "node:crypto";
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

describe("the demo's debt management plan scenario (MR-480 to MR-483)", () => {
	const planPage = (role: "admin" | "member" = "admin", extraCents = 0) => {
		const { debts, paychecksLeft, plan } = debtsScenario("plan");
		return debtsPage(
			{ today: demoToday, debts, extraCents, paychecksLeft, ...(plan === undefined ? {} : { plan }) },
			role,
		);
	};

	it("shows the plan beside debts outside it, for both people", () => {
		const admin = planPage("admin");
		expect(admin.plan).toMatchObject({
			name: "Example Credit Counseling",
			state: "paid_off",
			paymentCents: 36_500,
		});
		expect(admin.plan?.debts.map((x) => x.name).sort()).toEqual([
			"Sample Medical Card",
			"Sample Personal Loan",
			"Sample Store Card",
		]);
		const outside = admin.active.filter((r) => r.planText === "").map((r) => r.name);
		expect(outside).toContain("Example Card");
		expect(planPage("member").plan).toEqual(admin.plan);
	});

	it("extra money does not move the plan's date, and the other scenarios have no plan", () => {
		expect(planPage("admin", 100_000).plan).toEqual(planPage("admin", 0).plan);
		for (const scenario of ["list", "empty", "promo", "never", "kinds"] as const) {
			expect(debtsScenario(scenario).plan).toBeUndefined();
			expect(debtsScenario(scenario).debts.every((debt) => debt.planId === undefined)).toBe(true);
		}
	});
});

describe("households with no plan are paid off exactly as before the plan existed (MR-481)", () => {
	// A fingerprint of the maths and the summary the page words, taken from the code as it stood before debt management plans. A change
	// to any figure, date or sentence of a household with no plan changes the hash.
	const BEFORE: Readonly<Record<string, string>> = {
		"list:0": "1f95acde55ad3c6e",
		"list:25000": "0228dc9cd78b689a",
		"list:100000": "70e8f6d72d03d9f6",
		"empty:0": "241d5788c8cdd9e5",
		"empty:25000": "241d5788c8cdd9e5",
		"empty:100000": "241d5788c8cdd9e5",
		"promo:0": "249d2477a2e69240",
		"promo:25000": "cf5936feccb1a233",
		"promo:100000": "8beb6fdede2b4822",
		"never:0": "de63614a2c3c1487",
		"never:25000": "f803e40cef7d9eba",
		"never:100000": "93de8e4045bc3bdd",
		"kinds:0": "b33a02186cfc38f1",
		"kinds:25000": "675842f6f56efa61",
		"kinds:100000": "598441773da57236",
	};
	it.each(Object.entries(BEFORE))("%s", (key, expected) => {
		const [scenario, extra] = key.split(":");
		const extraCents = Number(extra);
		const { debts, paychecksLeft } = debtsScenario(scenario as Parameters<typeof debtsScenario>[0]);
		const result = simulatePayoff({ today: demoToday, debts, extraCents });
		const page = debtsPage({ today: demoToday, debts, extraCents, paychecksLeft }, "admin");
		const hash = createHash("sha256")
			.update(JSON.stringify([result, page.payoff, page.totals, page.reminders, page.nextPromo]))
			.digest("hex")
			.slice(0, 16);
		expect(hash).toBe(expected);
	});
});
