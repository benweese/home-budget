import { netWorthView, parseIsoDate, type NetWorthItem, type NetWorthView } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { DashboardPage } from "../../src/pages/dashboard/DashboardPage.tsx";
import {
	createDashboardController,
	type NetWorthState,
} from "../../src/pages/dashboard/dashboard-controller.ts";
import { NetWorthCardView, NetWorthWidget } from "../../src/pages/dashboard/net-worth-widget.tsx";
import { NET_WORTH_WORDS } from "../../src/pages/dashboard/net-worth-words.ts";
import { mount } from "./render.tsx";

// The Net worth dashboard card (MR-640 to MR-643): one state at a time on the pure view, then on the dashboard.

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

const today = parseIsoDate("2027-03-15");
const item = (over: Pick<NetWorthItem, "key" | "group" | "name"> & Partial<NetWorthItem>): NetWorthItem => ({
	from: parseIsoDate("2026-01-01"),
	records: [],
	...over,
});
const at = (day: string, cents: number) => ({ day: parseIsoDate(day), asOf: parseIsoDate(day), cents });
const now = (cents: number, asOf = "2027-03-15") => ({ cents, asOf: parseIsoDate(asOf) });

const view = (items: readonly NetWorthItem[], since?: string): NetWorthView =>
	netWorthView({ today, items, ...(since === undefined ? {} : { recordingSince: parseIsoDate(since) }) });

const full = (): NetWorthView =>
	view(
		[
			item({
				key: "account:c",
				group: "checking",
				name: "Checking",
				now: now(100_000),
				records: [at("2027-01-31", 90_000)],
			}),
			item({
				key: "account:s",
				group: "savings",
				name: "Savings",
				now: now(12_345_600, "2027-03-01"),
				records: [at("2027-01-31", 12_000_000)],
			}),
			item({ key: "retirement:1", group: "retirement", name: "Gomez's 401(k)" }),
			item({
				key: "debt:d",
				group: "debt",
				name: "Car loan",
				now: now(20_000_000),
				records: [at("2027-01-31", 21_000_000)],
			}),
		],
		"2027-01-31",
	);

const ready = (of: NetWorthView = full()): NetWorthState => ({ kind: "ready", view: of });

/** The card in a box that is a size container, like a dashboard cell, `width` px wide. */
function card(state: NetWorthState, width = 420, onRetry: () => void = () => undefined) {
	const box = document.createElement("div");
	box.className = "dash-w";
	box.style.width = `${String(width)}px`;
	const root = mount(<NetWorthCardView state={state} onRetry={onRetry} />);
	box.append(root);
	document.body.append(box);
	return { root, box };
}

test("a named region with the card's title as its heading, then the trend's", async () => {
	const { root } = card(ready());
	await expect.element(page.getByRole("region", { name: "Net worth" })).toBeVisible();
	expect([...root.querySelectorAll("h1, h2, h3, h4")].map((h) => [h.tagName, h.textContent])).toEqual([
		["H2", "Net worth"],
		["H3", NET_WORTH_WORDS.trend],
	]);
});

test("the total below zero says so with a minus sign, and each group is a term with its amount", () => {
	const { root } = card(ready());
	expect(root.querySelector(".dash-widget-value")?.textContent).toContain("minus $75,544.00");
	const groups = [...root.querySelectorAll(".dash-nw-groups > div")].map((d) => [
		d.querySelector("dt")?.textContent,
		d.querySelector("dd")?.textContent,
	]);
	expect(groups.map(([term]) => term)).toEqual(["Checking", "Savings", "Debts"]);
	expect(groups.at(-1)?.[1]).toContain("minus $200,000.00");
});

test("says how it moved, what has no balance and what is old, in words", () => {
	const { root } = card(ready());
	expect(root.querySelector(".dash-nw-change")?.textContent).toContain("Change since Jan 31:");
	// A balance moved, not a transaction: never "Money in" or "Money out".
	expect(root.querySelector(".dash-nw-change")?.textContent).not.toMatch(/Money (in|out)/);
	const notes = [...root.querySelectorAll(".dash-nw-note")].map((n) => n.textContent);
	expect(notes).toEqual([
		"Not counted, no balance yet: Gomez's 401(k).",
		"Old balances, still counted: Savings (from Mar 1).",
	]);
});

test("the trend is a list with each amount in words; its bars are hidden from a screen reader", async () => {
	const { root } = card(ready());
	const points = [...root.querySelectorAll(".dash-nw-points > li")];
	expect(points.map((li) => li.querySelector(".dash-nw-when")?.textContent)).toEqual([
		"Jan 31",
		"Feb 28",
		"Today",
	]);
	for (const li of points) {
		expect(li.querySelector(".dash-nw-amount")?.textContent).toMatch(/\$/);
		expect(li.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
		// Below zero is drawn differently, and the sign already says it.
		expect(li.querySelector(".dash-nw-bar-below")).not.toBeNull();
	}
	await expect.element(page.getByRole("list")).toBeVisible();
	expect(root.textContent).not.toContain(NET_WORTH_WORDS.notYet);
});

test("above zero the bars are the plain fill", () => {
	const { root } = card(
		ready(view([item({ key: "account:c", group: "checking", name: "Checking", now: now(5) })])),
	);
	expect(root.querySelector(".dash-nw-bar-fill")?.getAttribute("width")).toBe("100");
	expect(root.querySelector(".dash-nw-bar-below")).toBeNull();
});

test("with today alone, says the trend fills in from here and shows no change", () => {
	const { root } = card(
		ready(view([item({ key: "account:c", group: "checking", name: "Checking", now: now(5) })])),
	);
	expect(root.textContent).toContain(NET_WORTH_WORDS.notYet);
	expect(root.querySelector(".dash-nw-change")).toBeNull();
});

test("nothing to add up says so and names what is missing, with no total", () => {
	const { root } = card(ready(view([item({ key: "account:s", group: "savings", name: "Savings" })])));
	expect(root.querySelector(".dash-in-empty")?.textContent).toBe(
		`${NET_WORTH_WORDS.empty}Not counted, no balance yet: Savings.`,
	);
	expect(root.querySelector(".dash-widget-value, ul, dl")).toBeNull();
});

test.each([{ kind: "idle" }, { kind: "loading" }] as const)(
	"$kind says it is loading in a polite status box, with no figures",
	(state) => {
		const { root } = card(state);
		expect(root.querySelector("[role='status']")?.textContent).toContain(NET_WORTH_WORDS.loading);
		expect(root.querySelector(".dash-widget-value")).toBeNull();
	},
);

test("an error says what failed in words with a Try again button that asks again", async () => {
	const retry = vi.fn();
	const { root } = card({ kind: "error", message: "The server is asleep." }, 420, retry);
	const status = root.querySelector("[role='status']");
	expect(status?.textContent).toContain(NET_WORTH_WORDS.loadErrorTitle);
	expect(status?.textContent).toContain("The server is asleep.");
	await page.getByRole("button", { name: "Try again" }).click();
	expect(retry).toHaveBeenCalledTimes(1);
});

test.each([
	[320, 16],
	[402, 16],
	[320, 48],
	[402, 48],
	// Narrower than one amount at that size: it may break, the card may not push out.
	[260, 48],
	[900, 16],
])("at %ipx wide with %ipx text (300% is 48): no sideways scroll", async (width, text) => {
	await page.viewport(Math.max(width, 500), 900);
	document.documentElement.style.fontSize = `${String(text)}px`;
	const { root, box } = card(ready(), width);
	for (const el of [box, root, ...root.querySelectorAll(".dash-nw-points > li, .dash-nw-groups > div")]) {
		expect(el.scrollWidth, "sideways scroll").toBeLessThanOrEqual(el.clientWidth + 1);
	}
});

// ---------------------------------------------------------------------------------------------------------------
// On the dashboard

function counted(as: "admin" | "member" = "admin", fail = false) {
	const mock = createMockDataSource({ as, now: demoNow });
	const asked = { count: 0 };
	const source: DataSource = {
		...mock,
		getNetWorth: () => {
			asked.count += 1;
			return fail && asked.count === 1
				? Promise.reject(new DataSourceError("The server is asleep."))
				: mock.getNetWorth();
		},
	};
	return { source, asked };
}

test.each(["admin", "member"] as const)(
	"the dashboard starts with the card for the %s, read once",
	async (as) => {
		const { source, asked } = counted(as);
		const root = mount(<DashboardPage source={source} />);
		await expect.element(page.getByRole("region", { name: "Net worth" })).toBeVisible();
		await vi.waitFor(() => {
			expect(root.querySelector(".dash-nw-points")).not.toBeNull();
		});
		expect(asked.count).toBe(1);
	},
);

test("Try again reads again, and focus goes to the card's status box while it loads", async () => {
	const { source, asked } = counted("admin", true);
	let answer: () => void = () => undefined;
	const slow: DataSource = {
		...source,
		getNetWorth: () => {
			const real = source.getNetWorth();
			return asked.count === 1
				? real
				: new Promise((resolve, reject) => {
						answer = () => void real.then(resolve, reject);
					});
		},
	};
	const ctrl = createDashboardController(slow);
	const root = mount(<NetWorthWidget ctrl={ctrl} />);
	await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	const status = root.querySelector("[role='status']");
	await vi.waitFor(() => {
		expect(status?.textContent).toContain(NET_WORTH_WORDS.loading);
	});
	expect(document.activeElement).toBe(status);
	answer();
	await vi.waitFor(() => {
		expect(root.querySelector(".dash-nw-points")).not.toBeNull();
	});
	expect(asked.count).toBe(2);
});
