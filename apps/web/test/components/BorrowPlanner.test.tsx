import { demoNow } from "@home-budget/mocks";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { MoneyMovementsPage } from "../../src/pages/money-movements/MoneyMovementsPage.tsx";
import { MOVEMENTS_WORDS as W } from "../../src/pages/money-movements/money-movements-words.ts";
import { mount } from "./render.tsx";

async function open(width = 402, role: "admin" | "member" = "admin") {
	await page.viewport(width, 844);
	const source = createMockDataSource({ as: role, now: demoNow });
	const root = mount(<MoneyMovementsPage role={role} source={source} />);
	return { root, source };
}
const amount = () => page.getByLabelText(W.borrowAmount, { exact: true });
const day = () => page.getByLabelText(W.borrowDay, { exact: true });
const commit = () => page.getByRole("button", { name: W.borrowCommit });
const ready = async (): Promise<void> => {
	await expect.element(page.getByRole("heading", { level: 2, name: W.borrowTitle })).toBeVisible();
	await expect.element(amount()).toBeVisible();
};

test("a good borrow previews the pot and the refill, then plans it and can be taken back", async () => {
	await open();
	await ready();
	await amount().fill("150");
	await day().fill("2026-12-10");
	await expect.element(page.getByText("Yes: borrowing $150.00 on Thu, Dec 10 works.")).toBeVisible();
	await expect.element(page.getByText("$725.00 now, $575.00 after the borrow")).toBeVisible();
	await expect.element(page.getByText("$150.00 more to the trust ($725.00 becomes $875.00)")).toBeVisible();
	await commit().click();
	await expect.element(page.getByText(W.borrowSaved)).toBeVisible();
	await expect.element(page.getByText(W.borrowSavedBody)).toBeVisible();
	await page.getByRole("button", { name: W.borrowUndo }).click();
	await expect.element(page.getByText(W.borrowUndone)).toBeVisible();
	await expect.element(page.getByText(W.borrowSaved)).not.toBeInTheDocument();
});

test("a borrow the pot can't cover says why and the button says it can't act", async () => {
	await open();
	await ready();
	await amount().fill("150");
	await day().fill("2026-12-03");
	await expect.element(page.getByText("No: borrowing $150.00 on Thu, Dec 3 isn't allowed.")).toBeVisible();
	await expect.element(page.getByText("The pot only has $0.00 on Thu, Dec 3.")).toBeVisible();
	await expect.element(commit()).toHaveAttribute("aria-disabled", "true");
	await expect.element(page.getByText(W.borrowBlocked)).toBeVisible();
	// A button that can't act stays focusable and ignores a press (Playwright won't click it): press it from the keyboard.
	commit().element().focus();
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByText(W.borrowSaved)).not.toBeInTheDocument();
});

test("a bad amount is an error on its own field, after the person has typed", async () => {
	await open();
	await ready();
	await expect.element(page.getByText("Enter an amount more than $0.")).not.toBeInTheDocument();
	await amount().fill("abc");
	await expect.element(page.getByText("Enter an amount in dollars and cents, like 12.50.")).toBeVisible();
	await expect.element(amount()).toHaveAttribute("aria-invalid", "true");
	await expect.element(commit()).toHaveAttribute("aria-disabled", "true");
});

test("the fields have visible labels, 44px targets and nothing scrolls sideways at 402px and 320px", async () => {
	for (const width of [402, 320]) {
		const { root } = await open(width);
		await ready();
		await amount().fill("150");
		await day().fill("2026-12-10");
		await expect.element(page.getByText("Yes: borrowing $150.00 on Thu, Dec 10 works.")).toBeVisible();
		for (const control of [amount(), day(), commit()]) {
			expect(control.element().getBoundingClientRect().height, `${String(width)}px`).toBeGreaterThanOrEqual(
				44,
			);
		}
		expect(document.documentElement.scrollWidth, `${String(width)}px`).toBeLessThanOrEqual(width);
		root.remove();
	}
});

test("a Member is told it is the admin's page and sees no form", async () => {
	await open(402, "member");
	await expect.element(page.getByText(W.forAdminTitle)).toBeVisible();
	await expect.element(page.getByRole("heading", { name: W.borrowTitle })).not.toBeInTheDocument();
});
