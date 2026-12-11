import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { ARRANGE_WORDS } from "@home-budget/core";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { DashboardPage } from "../../src/pages/dashboard/DashboardPage.tsx";
import { mount } from "./render.tsx";

// When the drag library can't be loaded (a network failure on its own file), the editor still works with its buttons, says so,
// and Try again loads it. The library is replaced here by a loader that fails once.
const state = vi.hoisted(() => ({ fails: 1 }));
vi.mock("../../src/pages/dashboard/grid-binding.ts", async (importActual) => {
	const actual = await importActual<typeof import("../../src/pages/dashboard/grid-binding.ts")>();
	return {
		...actual,
		loadGridstack: () => {
			if (state.fails > 0) {
				state.fails -= 1;
				return Promise.reject(new Error("offline"));
			}
			return actual.loadGridstack();
		},
	};
});

test("without the drag library the editor says so, the buttons still move a card, and Try again loads it", async () => {
	await page.viewport(1280, 3200);
	const root = mount(<DashboardPage source={createMockDataSource({ as: "admin" })} />);
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await expect.element(page.getByText(/Couldn't load the drag editor/)).toBeVisible();
	// The cards are still there, drawn on the page's own grid, and the same buttons work.
	expect(root.querySelectorAll(".grid-stack-item")).toHaveLength(0);
	await page.getByRole("button", { name: /^Savings, /, exact: false }).click();
	await page.getByRole("button", { name: "Move right, Savings" }).click();
	await expect.element(page.getByText(/^Moved Savings right\./).first()).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await vi.waitFor(() => {
		expect(root.querySelectorAll(".grid-stack-item")).toHaveLength(10);
	});
	expect(root.textContent).not.toContain("Couldn't load the drag editor");
});
