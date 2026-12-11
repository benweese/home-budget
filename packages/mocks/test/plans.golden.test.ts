import { describe, expect, it } from "vitest";
import { planSavings, plansPage, parseIsoDate } from "@home-budget/core";
import { demoToday, planFixtures, plansSnapshotOf, shiftPlan, shiftDay } from "../src/index.ts";

describe("Savings plans on the Addams household (MR-220 to MR-226)", () => {
	it("Morticia sees every plan and where each stands", () => {
		const page = plansPage(plansSnapshotOf("morticia", planFixtures(), demoToday));
		expect(page.open.map((r) => [r.name, r.statusWords, r.percentText])).toEqual([
			["Telescope for the tower", "Behind", "15% saved"],
			["Anniversary surprise", "Ahead", "46% saved"],
			["Greenhouse for the roses", "On track", "56% saved"],
		]);
		expect(page.closed.map((r) => [r.name, r.statusWords])).toEqual([["Garden gnome", "Closed"]]);
		expect(page.hidden).toEqual([]);
		expect(page.setAsideCents).toBe(442_000);
		expect([page.freePaycheckCents, page.freeWeekCents]).toEqual([123_539, 62_890]);
		const greenhouse = page.open.find((r) => r.name === "Greenhouse for the roses");
		expect(greenhouse?.nextText).toBe("Next set-aside: $700.00 on Fri, Dec 4.");
		expect(greenhouse?.reviewWords).toBe(
			"On track. $2,700.00 is set aside and the plan expected $2,700.00 by now.",
		);
	});

	it("Gomez sees the shared plans, and Morticia's private one only as the amount set aside", () => {
		const snapshot = plansSnapshotOf("gomez", planFixtures(), demoToday);
		const page = plansPage(snapshot);
		expect(page.open.map((r) => r.name)).toEqual(["Telescope for the tower", "Greenhouse for the roses"]);
		expect(page.hidden).toEqual([{ name: "Private plan", savedCents: 112_000 }]);
		expect(page.setAsideCents).toBe(442_000);
		const text = JSON.stringify(snapshot);
		for (const word of ["Anniversary", "pocket watch", "green dial", "plan-gift", "240000", "2027-02-14"]) {
			expect(text, word).not.toContain(word);
		}
		// Its planned $250.00 each paycheck still comes off what is free, without a name.
		expect(snapshot.planning.hiddenCommitted).toEqual({ paycheckCents: 25_000, weekCents: 17_500 });
	});

	it("starts with no plans, or with little free", () => {
		expect(plansPage(plansSnapshotOf("morticia", planFixtures("empty"), demoToday, "empty")).empty).toBe(
			true,
		);
		const lean = plansSnapshotOf("morticia", [], demoToday, "lean");
		expect(lean.planning.headroom).toEqual({ paycheckCents: 30_000, weekCents: 14_000 });
		const choices = planSavings({
			today: demoToday,
			costCents: 900_000,
			savedCents: 0,
			period: "paycheck",
			planning: lean.planning,
		});
		expect(choices.options.map((o) => [o.key, o.amountCents, o.fit])).toEqual([
			["faster", 30_000, "tight"],
			["steady", 15_000, "comfortable"],
		]);
	});

	it("moves with the public demo's days", () => {
		const shifted = planFixtures().map((p) => shiftPlan(p, (day) => shiftDay(day, 14)));
		const page = plansPage(plansSnapshotOf("morticia", shifted, shiftDay(demoToday, 14), "list", 14));
		expect(page.open.map((r) => r.statusWords)).toEqual(["Behind", "Ahead", "On track"]);
		expect(parseIsoDate("2026-12-17")).toBe(shiftDay(demoToday, 14));
	});
});
