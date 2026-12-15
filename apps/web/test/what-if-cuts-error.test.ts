import { describe, expect, it, vi } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createWhatIfController } from "../src/pages/what-if/what-if-controller.ts";

vi.mock("@home-budget/core", async (importOriginal) => {
	const original = await importOriginal<typeof import("@home-budget/core")>();
	return {
		...original,
		whatIfCuts: () => {
			throw new RangeError("the cuts could not be worked out");
		},
	};
});

describe("when the cuts cannot be worked out", () => {
	it("is an error state, the rest of the page works, and adding a cut does nothing", async () => {
		const ctrl = createWhatIfController(createMockDataSource({ as: "member" }));
		await ctrl.open();
		expect(ctrl.cuts.value).toEqual({ kind: "error" });
		expect(ctrl.view.value?.items).toEqual([]);
		ctrl.addCut("item:crypt-insurance");
		ctrl.addChosenCuts();
		expect(ctrl.scenarios.value).toEqual([]);
		ctrl.setKind("income-stops");
		ctrl.add();
		expect(ctrl.view.value?.items).toHaveLength(1);
	});
});
