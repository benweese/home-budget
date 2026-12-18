import { expect, test, vi } from "vitest";
import { cdp, page } from "vitest/browser";
import { ARRANGE_WORDS, type StoredEntry } from "@home-budget/core";
import type { DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { DashboardPage } from "../../src/pages/dashboard/DashboardPage.tsx";
import { mount } from "./render.tsx";

// The real thing in a real browser: a trusted mouse (Chrome's own input pipeline) drags a card to another place and drags
// its corner to resize it, and what is saved is core's reading of what the grid library said. The buttons that do the same
// are in DashboardArrange.test.tsx.

/**
 * The arranging tests are about where cards sit and how tall they are, with Savings as the subject: they read the page without the
 * backup fund's line (MR-400, no target) and without its Large deposit flag (MR-401), so the Savings and Flags cards are the heights
 * their words needed before those were on them.
 */
const withoutBackupTarget = <T extends DataSource>(mock: T): T => ({
	...mock,
	dashboardSnapshot: async () => {
		// eslint-disable-next-line @typescript-eslint/no-unused-vars -- taken out of the snapshot on purpose
		const { backupFundTargetCents: _target, ...rest } = await mock.dashboardSnapshot();
		return rest;
	},
	flagsSnapshot: async () => {
		const view = await mock.flagsSnapshot();
		return { ...view, flags: view.flags.filter((flag) => flag.rule !== "large-deposit") };
	},
});

async function openEditor() {
	await page.viewport(1280, 3200);
	const source = withoutBackupTarget(createMockDataSource({ as: "admin" }));
	const root = mount(<DashboardPage source={source} />);
	await expect.element(page.getByRole("button", { name: ARRANGE_WORDS.open })).toBeVisible();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await vi.waitFor(() => {
		expect(root.querySelectorAll(".grid-stack-item")).toHaveLength(10);
		// The library has taken the cards on and placed them.
		expect(
			root
				.querySelector<HTMLElement>('.grid-stack-item[data-dash-id="savings"]')
				?.style.getPropertyValue("--gs-w"),
		).toBe("1");
	});
	await new Promise((r) => setTimeout(r, 300));
	return { root, source };
}

const itemOf = (root: HTMLElement, id: string): HTMLElement => {
	const el = root.querySelector<HTMLElement>(`.grid-stack-item[data-dash-id="${id}"]`);
	if (el === null) throw new Error(`no ${id}`);
	return el;
};
const middle = (r: DOMRect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/** A press at one point, a drag in small steps to another and a release: a real mouse as far as the page can tell. */
async function drag(from: { x: number; y: number }, to: { x: number; y: number }) {
	const session = cdp();
	const send = (type: "mousePressed" | "mouseMoved" | "mouseReleased", at: { x: number; y: number }) =>
		session.send("Input.dispatchMouseEvent", {
			type,
			x: at.x,
			y: at.y,
			button: type === "mouseMoved" ? "none" : "left",
			buttons: type === "mouseReleased" ? 0 : 1,
			clickCount: type === "mouseMoved" ? 0 : 1,
		});
	await session.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x, y: from.y });
	await send("mousePressed", from);
	const steps = 12;
	for (let i = 1; i <= steps; i += 1) {
		await send("mouseMoved", {
			x: from.x + ((to.x - from.x) * i) / steps,
			y: from.y + ((to.y - from.y) * i) / steps,
		});
		await new Promise((r) => setTimeout(r, 16));
	}
	await send("mouseReleased", to);
}

const savedEntry = async (
	source: ReturnType<typeof createMockDataSource>,
	id: string,
): Promise<StoredEntry | undefined> =>
	(await source.dashboardSnapshot()).dashboardLayout?.wide?.find((e) => e.id === id);

test("dragging a card with the mouse moves it, says so, and saves the place core settled on", async () => {
	const { root, source } = await openEditor();
	const savings = itemOf(root, "savings").getBoundingClientRect();
	const owed = itemOf(root, "owed-to-family").getBoundingClientRect();
	await drag(middle(savings), { x: middle(owed).x, y: middle(savings).y });
	await vi.waitFor(() => {
		expect(
			root.querySelector<HTMLElement>('.grid-stack-item[data-dash-id="savings"]')?.getAttribute("gs-x"),
		).not.toBeNull();
	});
	await expect
		.element(page.getByText(/^Moved Savings\. It is now \d+ of 10, in column 2\.$/).first(), {
			timeout: 5000,
		})
		.toBeVisible();
	// It is selected, focus is back on its card, and the toolbar is about it.
	await expect.element(page.getByRole("heading", { name: "Selected: Savings" })).toBeVisible();
	await vi.waitFor(() => {
		expect(document.activeElement?.getAttribute("data-edit-select")).toBe("savings");
	});
	// Drawn where core put it, nothing overlapping, and saved.
	await vi.waitFor(async () => {
		expect(await savedEntry(source, "savings")).toMatchObject({ id: "savings", x: 1 });
	});
	const now = itemOf(root, "savings").getBoundingClientRect();
	expect(Math.abs(now.left - owed.left)).toBeLessThan(2);
	const others = [...root.querySelectorAll<HTMLElement>(".grid-stack-item")].filter(
		(el) => el.dataset["dashId"] !== "savings",
	);
	for (const el of others) {
		const r = el.getBoundingClientRect();
		const overlap =
			r.left < now.right - 1 && r.right > now.left + 1 && r.top < now.bottom - 1 && r.bottom > now.top + 1;
		expect(overlap).toBe(false);
	}
});

test("dragging a card's corner resizes it: two columns wide is saved as a width of two", async () => {
	const { root, source } = await openEditor();
	const item = itemOf(root, "savings");
	const handle = item.querySelector<HTMLElement>(".ui-resizable-se");
	if (handle === null) throw new Error("no resize handle");
	const column =
		itemOf(root, "owed-to-family").getBoundingClientRect().left - item.getBoundingClientRect().left;
	const before = item.getBoundingClientRect();
	const at = middle(handle.getBoundingClientRect());
	// The handle is a 44px target.
	expect(handle.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
	await drag(at, { x: at.x + column, y: at.y });
	await expect
		.element(page.getByText(/^Savings is now 2 columns wide\.$/).first(), { timeout: 5000 })
		.toBeVisible();
	await vi.waitFor(async () => {
		expect(await savedEntry(source, "savings")).toMatchObject({ span: 2 });
	});
	expect(itemOf(root, "savings").getBoundingClientRect().width).toBeGreaterThan(before.width * 1.8);
	// Where it grew into, the neighbour was moved out of the way: nothing overlaps.
	const a = itemOf(root, "savings").getBoundingClientRect();
	const b = itemOf(root, "owed-to-family").getBoundingClientRect();
	expect(b.left < a.right - 1 && b.right > a.left + 1 && b.top < a.bottom - 1 && b.bottom > a.top + 1).toBe(
		false,
	);
});

test("dragging a card's corner taller makes it taller, and it can't be dragged shorter than its words", async () => {
	const { root, source } = await openEditor();
	const item = itemOf(root, "savings");
	const handle = item.querySelector<HTMLElement>(".ui-resizable-se");
	if (handle === null) throw new Error("no resize handle");
	const at = middle(handle.getBoundingClientRect());
	await drag(at, { x: at.x, y: at.y + 64 });
	await expect
		.element(page.getByText(/^Savings is now \d+ rows tall\.$/).first(), { timeout: 5000 })
		.toBeVisible();
	await vi.waitFor(async () => {
		expect((await savedEntry(source, "savings"))?.h).toBeGreaterThan(5);
	});
	const tall = itemOf(root, "savings").getBoundingClientRect().height;
	const at2 = middle(
		(
			itemOf(root, "savings").querySelector<HTMLElement>(".ui-resizable-se") ?? handle
		).getBoundingClientRect(),
	);
	await drag(at2, { x: at2.x, y: at2.y - 400 });
	await new Promise((r) => setTimeout(r, 400));
	// Never shorter than the five rows its words need (2rem a row), whatever the mouse did.
	expect(itemOf(root, "savings").getBoundingClientRect().height).toBeGreaterThanOrEqual(5 * 32 - 1);
	expect(itemOf(root, "savings").getBoundingClientRect().height).toBeLessThan(tall);
});

test("a press on a card that doesn't move just selects it", async () => {
	const { root, source } = await openEditor();
	const at = middle(itemOf(root, "tiles").getBoundingClientRect());
	await drag(at, at);
	await expect.element(page.getByRole("heading", { name: "Selected: At a glance" })).toBeVisible();
	await new Promise((r) => setTimeout(r, 200));
	expect(await savedEntry(source, "tiles")).toBeUndefined();
});
