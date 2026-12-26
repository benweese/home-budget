import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { lazyPage, loadOtherPages } from "../../src/lazy-page.tsx";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { mount } from "./render.tsx";

const Page = lazyPage((pages) => pages.DebtsPage, "Debts");

// This file's first test must run first: the second file is fetched once and then stays.
test("before the second file arrives the page shows its heading and says it is loading, then draws itself", async () => {
	const root = mount(<Page source={createMockDataSource()} />);
	expect(root.querySelector("h1")?.textContent).toBe("Debts");
	expect(root.querySelector('[role="status"]')?.textContent).toBe("Loading…");
	await loadOtherPages();
	await expect.element(page.getByRole("heading", { level: 2 }).first()).toBeVisible();
});

test("once it is here a page draws at once, with no loading line", async () => {
	await loadOtherPages();
	const root = mount(<Page source={createMockDataSource()} />);
	// The placeholder has the same heading, so its absence is what shows the page was drawn at once.
	expect(root.querySelector(".route-note")).toBeNull();
	await expect.element(page.getByRole("heading", { level: 2 }).first()).toBeVisible();
});
