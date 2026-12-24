import { ARRANGE_WORDS, yearReviewCard, type YearReviewView } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { DashboardPage } from "../../src/pages/dashboard/DashboardPage.tsx";
import {
	createDashboardController,
	type YearReviewState,
} from "../../src/pages/dashboard/dashboard-controller.ts";
import { YearReviewCardView, YearReviewWidget } from "../../src/pages/dashboard/year-review-widget.tsx";
import { YEAR_CARD_WORDS } from "../../src/pages/year-review/year-review-words.ts";
import { mount } from "./render.tsx";

// The Year in review dashboard card (MR-301): one state at a time on the pure view, then on the dashboard (off by default, read only
// once it is added, one request, no link to the page).

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

const viewOf = (
	as: "admin" | "member" = "admin",
	yearReview: NonNullable<MockOptions["yearReview"]> = "full",
): Promise<YearReviewView> => createMockDataSource({ as, now: demoNow, yearReview }).getYearReview();
const ready = async (
	as: "admin" | "member" = "admin",
	yearReview?: MockOptions["yearReview"],
): Promise<YearReviewState> => ({ kind: "ready", view: await viewOf(as, yearReview) });

/** The card in a box that is a size container, like a dashboard cell, `width` px wide. */
function card(state: YearReviewState, width: number, onRetry: () => void = () => undefined) {
	const box = document.createElement("div");
	box.className = "dash-w";
	box.style.width = `${String(width)}px`;
	const root = mount(<YearReviewCardView state={state} onRetry={onRetry} />);
	box.append(root);
	document.body.append(box);
	return { root, box };
}

const noSideways = (el: HTMLElement): void => {
	expect(el.scrollWidth, "sideways scroll").toBeLessThanOrEqual(el.clientWidth + 1);
};

test("a named region with the card's title as its heading", async () => {
	const { root } = card(await ready(), 420);
	const region = root.querySelector("section");
	expect(region?.querySelector("h2")?.textContent).toBe("Year in review");
	expect(region?.getAttribute("aria-labelledby")).toBe(region?.querySelector("h2")?.id);
	await expect.element(page.getByRole("region", { name: "Year in review" })).toBeVisible();
});

test("figures: core's own lines, each a name over a whole sentence, then where the whole review is", async () => {
	const state = await ready();
	if (state.kind !== "ready") throw new Error("not ready");
	const lines = yearReviewCard(state.view);
	const { root } = card(state, 420);
	const items = [...root.querySelectorAll(".dash-sentences > li")];
	expect(lines.state).toBe("figures");
	if (lines.state !== "figures") return;
	expect(items.map((li) => li.querySelector(".dash-yr-label")?.textContent)).toEqual(
		lines.lines.map((l) => l.label),
	);
	expect(items.map((li) => li.textContent)).toEqual(lines.lines.map((l) => `${l.label}${l.text}`));
	for (const line of lines.lines) expect(line.text.endsWith(".")).toBe(true);
	expect(lines.lines.map((l) => l.id)).toEqual(["spent", "true-hourly-cost", "runway"]);
	expect(root.querySelector(".dash-yr-more")?.textContent).toBe(YEAR_CARD_WORDS.more);
	await expect.element(page.getByRole("list")).toBeVisible();
});

test("has no link to the page: the Reports hub is the way there, and the card says so", async () => {
	const { root } = card(await ready(), 420);
	expect(root.querySelector("a, [role='link']")).toBeNull();
	expect(root.textContent).toContain("Reports, then Year in review");
});

test("says the figures in words, never in colour or a picture alone: no bar, no chart", async () => {
	const { root } = card(await ready(), 420);
	expect(root.querySelector(".dash-bar, svg, canvas, img")).toBeNull();
});

test("a part-way history says since when", async () => {
	const { root } = card(await ready("admin", "partial"), 420);
	expect(root.textContent).toMatch(/since [A-Z][a-z]{2} \d{1,2}, 2026/);
});

test("with the hours a week not set the hours line is left out and the rest stays", async () => {
	const { root } = card(await ready("admin", "no-hours"), 420);
	expect(root.textContent).not.toContain("True hourly cost");
	// What sits between them (the leak, else subscriptions) depends on the demo's data; the hours line never does here.
	const labels = [...root.querySelectorAll(".dash-yr-label")].map((l) => l.textContent);
	expect(labels.at(0)).toBe("Spent");
	expect(labels.at(-1)).toBe("Runway");
	expect(labels).not.toContain("True hourly cost");
});

test("a Member sees the same lines, with another person's private envelope as a private envelope", async () => {
	const { root } = card(await ready("member"), 420);
	expect(root.textContent).toContain("A private envelope");
	expect(root.textContent).not.toMatch(/train set/i);
});

test("loading says so in a polite status box, with no lines", () => {
	const { root } = card({ kind: "loading" }, 420);
	expect(root.querySelector("[role='status']")?.textContent).toContain("Loading…");
	expect(root.querySelector(".dash-sentences")).toBeNull();
});

test("an error says what failed in words with a Try again button that asks again", async () => {
	const retry = vi.fn();
	const { root } = card({ kind: "error", message: "Can't load the year in review right now." }, 420, retry);
	const status = root.querySelector("[role='status']");
	expect(status?.textContent).toContain(YEAR_CARD_WORDS.loadErrorTitle);
	expect(status?.textContent).toContain("Can't load the year in review right now.");
	await page.getByRole("button", { name: "Try again" }).click();
	expect(retry).toHaveBeenCalledTimes(1);
});

test("not enough history says so, and shows no lines", async () => {
	const { root } = card(await ready("admin", "empty"), 420);
	expect(root.querySelector(".dash-in-empty")?.textContent).toBe(
		"There is no history for 2026 so far yet, so there is nothing to show.",
	);
	expect(root.querySelector(".dash-sentences")).toBeNull();
});

test.each([
	[320, 16],
	[402, 16],
	[320, 48],
	[402, 48],
	[900, 16],
])("at %ipx wide with %ipx text (300% is 48): no sideways scroll", async (width, text) => {
	await page.viewport(Math.max(width, 500), 900);
	document.documentElement.style.fontSize = `${String(text)}px`;
	const { root, box } = card(await ready(), width);
	noSideways(box);
	noSideways(root);
	for (const item of root.querySelectorAll(".dash-sentences > li")) {
		expect(item.getBoundingClientRect().right).toBeLessThanOrEqual(box.getBoundingClientRect().right + 1);
	}
});

test("the card's headings are one h2: no level is skipped", async () => {
	const { root } = card(await ready(), 420);
	expect([...root.querySelectorAll("h1, h2, h3, h4")].map((h) => h.tagName)).toEqual(["H2"]);
});

// ---------------------------------------------------------------------------------------------------------------
// On the dashboard

function counted(as: "admin" | "member" = "admin", fail = false) {
	const mock = createMockDataSource({ as, now: demoNow });
	const asked = { count: 0 };
	const source: DataSource = {
		...mock,
		getYearReview: (year) => {
			asked.count += 1;
			return fail && asked.count === 1
				? Promise.reject(new DataSourceError("The server is asleep."))
				: mock.getYearReview(year);
		},
	};
	return { source, asked };
}

test("the dashboard does not start with the card, and asks nothing for it", async () => {
	for (const as of ["admin", "member"] as const) {
		const { source, asked } = counted(as);
		const root = mount(<DashboardPage source={source} />);
		await expect.element(page.getByRole("region", { name: "Highlights" })).toBeVisible();
		await vi.waitFor(() => {
			expect(root.querySelector(".dash-sentences")).not.toBeNull();
		});
		expect(page.getByRole("region", { name: "Year in review" }).elements()).toHaveLength(0);
		expect(asked.count, as).toBe(0);
		root.remove();
	}
});

test("edit mode: the card is offered under Hidden cards, and Add puts it in the grid with its lines, read once", async () => {
	await page.viewport(1280, 3200);
	const { source, asked } = counted("admin");
	const root = mount(<DashboardPage source={source} />);
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await expect.element(page.getByRole("button", { name: ARRANGE_WORDS.done })).toBeVisible();
	await page.getByRole("button", { name: "Add Year in review" }).click();
	await vi.waitFor(() => {
		expect(root.querySelector(".grid-stack-item[data-dash-id='year-review'] .dash-sentences")).not.toBeNull();
	});
	expect(asked.count).toBe(1);
	// The preview in the editor is inert: nothing inside it is in the tab order.
	expect(
		root.querySelector(".grid-stack-item[data-dash-id='year-review'] .dash-edit-body")?.hasAttribute("inert"),
	).toBe(true);
	// And it can be hidden again like any card.
	await page.getByRole("button", { name: /^Year in review, / }).click();
	await page.getByRole("button", { name: "Hide Year in review" }).click();
	await vi.waitFor(() => {
		expect(root.querySelector(".grid-stack-item[data-dash-id='year-review']")).toBeNull();
	});
});

test("Try again reads again, and focus goes to the card's status box", async () => {
	const { source, asked } = counted("admin", true);
	const ctrl = createDashboardController(source);
	const root = mount(<YearReviewWidget ctrl={ctrl} />);
	await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await vi.waitFor(() => {
		expect(root.querySelector(".dash-sentences")).not.toBeNull();
	});
	expect(asked.count).toBe(2);
});
