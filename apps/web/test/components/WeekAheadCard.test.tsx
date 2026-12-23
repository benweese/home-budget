import { ARRANGE_WORDS, dashboardHome, parseIsoDate, type WeekAheadCard } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { DashboardPage } from "../../src/pages/dashboard/DashboardPage.tsx";
import { WeekAheadCardView } from "../../src/pages/dashboard/week-ahead-widget.tsx";
import { WEEK_WORDS } from "../../src/pages/dashboard/week-ahead-words.ts";
import { mount } from "./render.tsx";

// The "This week" dashboard card: each state on the pure view, then on the dashboard (off by default, Add brings it).

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

const bill = (key: string, name: string, amountCents: number, wasDue?: string) => ({
	key,
	name,
	amountCents,
	...(wasDue === undefined ? {} : { wasDue }),
});

const WITH_BILLS: WeekAheadCard = {
	state: "bills",
	dueCents: 41_700,
	days: [
		{
			date: parseIsoDate("2026-12-03"),
			label: "Today",
			bills: [bill("a", "Water", -1_000, "was due Tue, Dec 1")],
		},
		{
			date: parseIsoDate("2026-12-05"),
			label: "Sat, Dec 5",
			bills: [
				bill("b", "Private bill", -30_000),
				bill("c", "A very long name for a bill that has to wrap", -10_700),
			],
		},
	],
	more: 2,
	lowest: {
		date: parseIsoDate("2026-12-05"),
		label: "Sat, Dec 5",
		cents: 40_000,
		level: "under-cushion",
		words: "Under the cushion",
	},
};
const QUIET: WeekAheadCard = {
	state: "quiet",
	dueCents: 0,
	days: [],
	more: 0,
	lowest: {
		date: parseIsoDate("2026-12-03"),
		label: "Today",
		cents: 1_000_000,
		level: "ok",
		words: "Above the cushion",
	},
};

/** The card in a box that is a size container, like a dashboard cell, `width` px wide. */
function card(value: WeekAheadCard, width: number) {
	const box = document.createElement("div");
	box.className = "dash-w";
	box.style.width = `${String(width)}px`;
	const root = mount(<WeekAheadCardView card={value} />);
	box.append(root);
	document.body.append(box);
	return { root, box };
}

const noSideways = (el: HTMLElement): void => {
	expect(el.scrollWidth, "sideways scroll").toBeLessThanOrEqual(el.clientWidth + 1);
};

test("a named region with the card's title as its one h2, and a h3 per day", () => {
	const { root } = card(WITH_BILLS, 420);
	const region = root.querySelector("section");
	expect(region?.querySelector("h2")?.textContent).toBe("This week");
	expect(region?.getAttribute("aria-labelledby")).toBe(region?.querySelector("h2")?.id);
	expect([...root.querySelectorAll("h1, h2, h3, h4")].map((h) => h.tagName)).toEqual(["H2", "H3", "H3"]);
});

test("bills: the total, each day with its bills, the day an overdue one was due and how many more", async () => {
	const { root } = card(WITH_BILLS, 420);
	expect(root.querySelector(".dash-week-total")?.textContent).toBe(`${WEEK_WORDS.dueInAll} $417.00`);
	expect([...root.querySelectorAll(".dash-week-day")].map((h) => h.textContent)).toEqual([
		"Today",
		"Sat, Dec 5",
	]);
	const lines = [...root.querySelectorAll(".dash-week-bills > li")].map((li) => li.textContent);
	expect(lines).toEqual([
		"Water (was due Tue, Dec 1)Money out −$10.00",
		"Private billMoney out −$300.00",
		"A very long name for a bill that has to wrapMoney out −$107.00",
	]);
	expect(root.querySelector(".dash-week-more")?.textContent).toBe("and 2 more bills, on the Bill calendar");
	await expect.element(page.getByRole("region", { name: "This week", exact: true })).toBeVisible();
});

test("one more bill is said in the singular", () => {
	const { root } = card({ ...WITH_BILLS, more: 1 }, 420);
	expect(root.querySelector(".dash-week-more")?.textContent).toBe("and 1 more bill, on the Bill calendar");
});

test("nothing more to list says nothing about more", () => {
	const { root } = card({ ...WITH_BILLS, more: 0 }, 420);
	expect(root.querySelector(".dash-week-more")).toBeNull();
});

test("a dip under the cushion is said in words with an icon; above it there is no icon", () => {
	const dip = card(WITH_BILLS, 420).root;
	expect(dip.querySelector(".dash-week-low")?.textContent).toContain("Lowest balance, Sat, Dec 5:");
	expect(dip.querySelector(".dash-week-low")?.textContent).toContain("Under the cushion.");
	expect(dip.querySelector(".dash-week-low--warn svg")).not.toBeNull();
	const fine = card(QUIET, 420).root;
	expect(fine.querySelector(".dash-week-low")?.textContent).toContain("Above the cushion.");
	expect(fine.querySelector(".dash-week-low--warn")).toBeNull();
	expect(fine.querySelector(".dash-week-low svg")).toBeNull();
});

test("a quiet week says nothing is due, lists no days and still says the lowest balance", () => {
	const { root } = card(QUIET, 420);
	expect(root.querySelector(".dash-week-quiet")?.textContent).toBe(WEEK_WORDS.nothingDue);
	expect(root.querySelector(".dash-week-days")).toBeNull();
	expect(root.querySelector(".dash-week-total")).toBeNull();
	expect(root.querySelector(".dash-week-low")?.textContent).toContain("Lowest balance, Today:");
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
	const { root, box } = card(WITH_BILLS, width);
	noSideways(box);
	noSideways(root);
	for (const li of root.querySelectorAll(".dash-week-bills > li")) {
		expect(li.getBoundingClientRect().right).toBeLessThanOrEqual(box.getBoundingClientRect().right + 1);
	}
});

test("nothing to judge: the bills are listed and no lowest balance is claimed", () => {
	const { state, dueCents, days, more } = WITH_BILLS;
	const { root } = card({ state, dueCents, days, more }, 420);
	expect(root.querySelector(".dash-week-low")).toBeNull();
	expect(root.querySelectorAll(".dash-week-bills > li")).toHaveLength(3);
});

test("the mock household's week, from the dashboard's own snapshot", async () => {
	for (const as of ["admin", "member"] as const) {
		const home = dashboardHome(await createMockDataSource({ as, now: demoNow }).dashboardSnapshot(), demoNow);
		expect(
			home.week.days.flatMap((day) => day.bills.map((b) => [day.label, b.name, b.amountCents])),
			as,
		).toEqual([
			["Fri, Dec 4", "Mortgage set-aside", -72_500],
			["Sat, Dec 5", "Thing's manicure", -3_500],
			["Sun, Dec 6", "Pugsley's allowance", -1_000],
		]);
	}
});

test("at 300% text on a 320px card no word of a bill's name is broken", async () => {
	await page.viewport(500, 1200);
	document.documentElement.style.fontSize = "48px";
	const { root } = card(WITH_BILLS, 320);
	for (const name of root.querySelectorAll(".dash-week-name")) {
		const text = name.firstChild;
		if (!(text instanceof Text)) throw new Error("no name text");
		for (const word of text.data.matchAll(/\S+/g)) {
			const range = document.createRange();
			range.setStart(text, word.index);
			range.setEnd(text, word.index + word[0].length);
			expect(range.getClientRects(), word[0]).toHaveLength(1);
		}
	}
});

test("the dashboard does not start with the card; edit mode offers it under Hidden cards and Add puts it in the grid", async () => {
	for (const as of ["admin", "member"] as const) {
		const root = mount(<DashboardPage source={createMockDataSource({ as, now: demoNow })} />);
		await expect.element(page.getByRole("region", { name: "Highlights" })).toBeVisible();
		expect(page.getByRole("region", { name: "This week", exact: true }).elements()).toHaveLength(0);
		root.remove();
	}
	await page.viewport(1280, 3200);
	const root = mount(<DashboardPage source={createMockDataSource({ as: "member", now: demoNow })} />);
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await page.getByRole("button", { name: "Add This week" }).click();
	await expect
		.poll(() => root.querySelector(".grid-stack-item[data-dash-id='week-ahead'] .dash-week") !== null)
		.toBe(true);
});
