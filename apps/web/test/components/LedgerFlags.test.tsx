import { afterEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { mount } from "./render.tsx";

// A flag under a Lynx Ledger line: the demo's Graveside Grocer line of Nov 27 is the one that is bigger than usual.

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

async function open(source: DataSource, width = 414) {
	await page.viewport(width, 900);
	const root = mount(<LedgerPage source={source} />);
	root.style.paddingInline = "var(--hb-gutter)";
	await expect.element(page.getByRole("button", { name: "Add a transaction" })).toBeVisible();
	return root;
}

/** Shows Fri Nov 27, where the flagged line is. */
async function showFlaggedDay(root: HTMLElement) {
	await page.getByLabelText("Pick a day").fill("2026-11-27");
	await userEvent.click(page.getByRole("button", { name: "Show this day" }));
	await vi.waitFor(() => {
		expect(root.querySelector(".ledger-flag")).not.toBeNull();
	});
}

const summary = () => page.getByText("Flag: bigger than usual");

describe("a flagged line", () => {
	test("says what the flag is in words under the line, outside the line's own button", async () => {
		const root = await open(createMockDataSource({ as: "admin" }));
		await showFlaggedDay(root);
		const flag = root.querySelector(".ledger-flag-summary");
		expect(flag?.textContent).toBe("Flag: bigger than usual");
		expect(flag?.closest("button")).toBeNull();
		expect(flag?.closest("li")?.querySelector(".ledger-entry-button")).not.toBeNull();
		// Only the one line has one.
		expect(root.querySelectorAll(".ledger-flag")).toHaveLength(1);
	});

	test("opening it gives the plain reason, how much it matters in words and both answers", async () => {
		const root = await open(createMockDataSource({ as: "admin" }));
		await showFlaggedDay(root);
		await summary().click();
		await expect.element(page.getByText(/3\.1x the usual at Graveside Grocer/)).toBeVisible();
		await expect.element(page.getByText("Just so you know")).toBeVisible();
		await expect.element(page.getByRole("button", { name: /^It's fine: Bigger than usual/ })).toBeVisible();
		await expect
			.element(page.getByRole("button", { name: /^Remind me in a week: Bigger than usual/ }))
			.toBeVisible();
	});

	test("It's fine says so where the flag was, with Undo; focus lands on Undo, and then back on the flag", async () => {
		const root = await open(createMockDataSource({ as: "admin" }));
		await showFlaggedDay(root);
		await summary().click();
		await page.getByRole("button", { name: /^It's fine: Bigger than usual/ }).click();
		await vi.waitFor(() => {
			expect(root.querySelector(".ledger-flag-summary")).toBeNull();
		});
		await expect.element(page.getByText("It's fine: Bigger than usual.").first()).toBeVisible();
		await vi.waitFor(() => {
			expect(document.activeElement?.textContent).toBe("Undo");
		});
		await page.getByRole("button", { name: /^Undo/ }).click();
		await vi.waitFor(() => {
			expect(root.querySelector(".ledger-flag-summary")).not.toBeNull();
		});
		await vi.waitFor(() => {
			expect(document.activeElement?.className).toContain("ledger-flag-summary");
		});
		expect(root.querySelector(".flag-undo")).toBeNull();
	});

	test("Remind me in a week says the day it comes back, with Undo; Undo brings the flag back and focus follows", async () => {
		const root = await open(createMockDataSource({ as: "admin" }));
		await showFlaggedDay(root);
		await summary().click();
		await page.getByRole("button", { name: /^Remind me in a week: Bigger than usual/ }).click();
		await vi.waitFor(() => {
			expect(root.querySelector(".ledger-flag-summary")).toBeNull();
		});
		await expect
			.element(page.getByText("Reminded in a week: Bigger than usual. It comes back on Thu, Dec 10.").first())
			.toBeVisible();
		await vi.waitFor(() => {
			expect(document.activeElement?.textContent).toBe("Undo");
		});
		await page.getByRole("button", { name: /^Undo/ }).click();
		await vi.waitFor(() => {
			expect(document.activeElement?.className).toContain("ledger-flag-summary");
		});
		expect(root.querySelector(".flag-undo")).toBeNull();
	});

	test("the Member sees it too, with the same words", async () => {
		const root = await open(createMockDataSource({ as: "member" }));
		await showFlaggedDay(root);
		await expect.element(summary()).toBeVisible();
	});

	test("the summary is a 44px target", async () => {
		const root = await open(createMockDataSource({ as: "admin" }));
		await showFlaggedDay(root);
		const box = root.querySelector(".ledger-flag-summary")?.getBoundingClientRect();
		expect(box?.height).toBeGreaterThanOrEqual(44);
	});
});

describe("when the flags can't be read", () => {
	test("the Ledger is still the Ledger: no flags are drawn and nothing is said on the lines", async () => {
		const good = createMockDataSource({ as: "admin" });
		const root = await open({
			...good,
			flagsSnapshot: () => Promise.reject(new DataSourceError("Can't reach the server right now.")),
		});
		await page.getByLabelText("Pick a day").fill("2026-11-27");
		await userEvent.click(page.getByRole("button", { name: "Show this day" }));
		await vi.waitFor(() => {
			const days = [...root.querySelectorAll(".ledger-day")].filter(
				(d) => getComputedStyle(d).display !== "none",
			);
			expect(days.map((d) => d.querySelector("h2")?.textContent)).toEqual(["Fri Nov 27"]);
		});
		expect(root.querySelector(".ledger-flag")).toBeNull();
	});
});

describe.each([320, 402] as const)("at %ipx", (width) => {
	test.each(["100%", "200%", "300%"] as const)(
		"and %s text, with the flag open, nothing of the flag sticks out past the screen",
		async (size) => {
			document.documentElement.style.setProperty("font-size", size, "important");
			const root = await open(createMockDataSource({ as: "admin" }), width);
			await showFlaggedDay(root);
			await summary().click();
			await expect.element(page.getByText(/the usual at Graveside Grocer/)).toBeVisible();
			const edge = document.documentElement.clientWidth;
			// The flag's own boxes (not the day's amounts or its holiday tag, which the Ledger's own tests hold to the screen).
			for (const el of root.querySelectorAll(".ledger-flag, .ledger-flag *")) {
				expect(
					el.getBoundingClientRect().right,
					`${String(width)}px ${size}: ${el.className}`,
				).toBeLessThanOrEqual(edge);
			}
		},
	);
});
