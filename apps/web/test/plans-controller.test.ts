import { beforeEach, describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createPlansController } from "../src/pages/plans/plans-controller.ts";
import { changeToasts, clearToasts, pressUndo } from "../src/toast/toasts.ts";

const counter = () => {
	let n = 0;
	return () => `request-${String((n += 1)).padStart(4, "0")}`;
};

async function ready() {
	const source = createMockDataSource({ as: "admin" });
	const ctrl = createPlansController(source, counter());
	await ctrl.start();
	return { ctrl, source };
}

const last = () => changeToasts.value.toasts.at(-1);

beforeEach(() => {
	clearToasts();
});

describe("the way back after a savings plan changes", () => {
	it("an edit offers Undo that puts the name back", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("plan-greenhouse");
		const old = ctrl.planOf("plan-greenhouse")?.name ?? "";
		ctrl.setField("name", "Orchid house");
		await ctrl.save();
		expect(ctrl.planOf("plan-greenhouse")?.name).toBe("Orchid house");
		const toast = last();
		expect(toast?.kind).toBe("saved");
		expect(toast?.phase).toBe("offered");
		await pressUndo(toast?.id ?? 0);
		expect(ctrl.planOf("plan-greenhouse")?.name).toBe(old);
		expect(last()?.phase).toBe("undone");
	});

	it("Undo is refused when the plan was changed again since", async () => {
		const { ctrl, source } = await ready();
		ctrl.openEdit("plan-greenhouse");
		ctrl.setField("name", "Orchid house");
		await ctrl.save();
		const id = last()?.id ?? 0;
		const plan = ctrl.planOf("plan-greenhouse");
		await source.writePlan("other-0001", {
			kind: "edit",
			planId: "plan-greenhouse",
			changes: { name: "Fern house" },
		});
		expect(plan).toBeDefined();
		await pressUndo(id);
		expect(last()?.phase).toBe("failed");
		expect(last()?.canRetry).toBe(false);
		expect((await source.plansSnapshot()).plans.find((p) => p.id === "plan-greenhouse")?.name).toBe(
			"Fern house",
		);
	});

	it("closing offers Undo that reopens it", async () => {
		const { ctrl } = await ready();
		await ctrl.close("plan-greenhouse");
		expect(ctrl.planOf("plan-greenhouse")?.closedOn).not.toBeNull();
		await pressUndo(last()?.id ?? 0);
		expect(ctrl.planOf("plan-greenhouse")?.closedOn).toBeNull();
		expect(last()?.phase).toBe("undone");
	});
});
