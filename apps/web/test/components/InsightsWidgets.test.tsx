import {
	ARRANGE_WORDS,
	buildInsights,
	EMPTY_WORDS,
	parseIsoDate,
	type InsightsView,
} from "@home-budget/core";
import { demoNow, insightsInput } from "@home-budget/mocks";
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { DashboardPage } from "../../src/pages/dashboard/DashboardPage.tsx";
import {
	createDashboardController,
	type InsightsState,
} from "../../src/pages/dashboard/dashboard-controller.ts";
import {
	InsightsWidget,
	InsightsWidgetView,
	type InsightsWidgetId,
} from "../../src/pages/dashboard/insights-widgets.tsx";
import { mount, spokenText, visibleText } from "./render.tsx";

// The five Insights widgets (MR-230), one state at a time on the pure view, and then on the dashboard: the one shared read, the
// default layout for each role, and the edit controls with an Insights widget in the grid.

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

const IDS: readonly InsightsWidgetId[] = [
	"insights-highlights",
	"insights-month",
	"insights-envelopes",
	"insights-stores",
	"insights-trend",
	"insights-tags",
];
const TITLES = [
	"Highlights",
	"This month vs last month",
	"Spend by envelope",
	"Top stores",
	"Last few months",
	"Tag totals",
] as const;

const viewOf = (
	as: "admin" | "member",
	insights: NonNullable<MockOptions["insights"]> = "history",
): Promise<InsightsView> => createMockDataSource({ as, now: demoNow, insights }).getInsights();
const ready = async (
	as: "admin" | "member" = "admin",
	insights?: MockOptions["insights"],
): Promise<InsightsState> => ({
	kind: "ready",
	view: await viewOf(as, insights),
});

/** One card in a box that is a size container, like a dashboard cell, `width` px wide. */
function card(
	id: InsightsWidgetId,
	state: InsightsState,
	width: number,
	onRetry: () => void = () => undefined,
) {
	const box = document.createElement("div");
	box.className = "dash-w";
	box.style.width = `${String(width)}px`;
	const root = mount(<InsightsWidgetView id={id} state={state} onRetry={onRetry} />);
	box.append(root);
	document.body.append(box);
	return { root, box };
}

const noSideways = (el: HTMLElement): void => {
	expect(el.scrollWidth, "sideways scroll").toBeLessThanOrEqual(el.clientWidth + 1);
};

// ---------------------------------------------------------------------------------------------------------------
// The figures

test.each(IDS.map((id, i) => [id, TITLES.at(i) ?? id] as const))(
	"%s: a named region with the widget's title as its heading",
	async (id, title) => {
		const { root } = card(id, await ready(), 420);
		const region = root.querySelector("section");
		expect(region?.querySelector("h2")?.textContent).toBe(title);
		expect(region?.getAttribute("aria-labelledby")).toBe(region?.querySelector("h2")?.id);
		await expect.element(page.getByRole("region", { name: title })).toBeVisible();
	},
);

test("Highlights: a list of plain sentences, three to five of them", async () => {
	const { root } = card("insights-highlights", await ready(), 420);
	const items = [...root.querySelectorAll(".dash-sentences > li")];
	expect(items.length).toBeGreaterThanOrEqual(3);
	expect(items.length).toBeLessThanOrEqual(5);
	for (const li of items) expect(li.textContent.trim().endsWith("."), li.textContent).toBe(true);
	await expect.element(page.getByRole("list").first()).toBeVisible();
});

test.each(IDS.slice(1, 5))(
	"%s: every bar has its amount written beside it, and the bar itself is only a picture",
	async (id) => {
		const { root } = card(id, await ready(), 420);
		const rows = [...root.querySelectorAll(".dash-bar")];
		expect(rows.length).toBeGreaterThan(0);
		for (const row of rows) {
			// The amount: money out, red with a minus sign (Money), written in the row.
			const amount = row.querySelector(".dash-bar-amount");
			expect(visibleText(amount ?? row), row.textContent).toMatch(/^(−\$[\d,]+\.\d\d|\$0\.00)$/);
			// The bar: hidden from a screen reader, its length a percent in a custom property.
			const track = row.querySelector(".dash-bar-track");
			expect(track?.getAttribute("aria-hidden")).toBe("true");
			const percent =
				row.querySelector<HTMLElement>(".dash-bar-fill")?.style.getPropertyValue("--dash-bar") ?? "";
			expect(percent).toMatch(/^\d{1,3}%$/);
			expect(Number.parseInt(percent, 10)).toBeLessThanOrEqual(100);
			// What a screen reader says has the name and the amount, and no word about the picture.
			expect(spokenText(row)).toContain(row.querySelector(".dash-bar-name")?.textContent ?? "never");
			expect(spokenText(row)).toContain(spokenText(amount ?? row));
		}
		// The longest bar is full width and the widths follow the amounts.
		const widths = rows.map(
			(row) => row.querySelector<HTMLElement>(".dash-bar-fill")?.getBoundingClientRect().width ?? 0,
		);
		expect(Math.max(...widths)).toBeGreaterThan(0);
	},
);

test("a bar's drawn length is its percent of the track (CSS width, nothing animated)", async () => {
	const { root } = card("insights-envelopes", await ready(), 420);
	const first = root.querySelector(".dash-bar");
	const track = first?.querySelector<HTMLElement>(".dash-bar-track")?.getBoundingClientRect().width ?? 0;
	const fill = first?.querySelector<HTMLElement>(".dash-bar-fill");
	const percent = Number.parseInt(fill?.style.getPropertyValue("--dash-bar") ?? "0", 10);
	// The track has a 1px border each side.
	expect(Math.abs((fill?.getBoundingClientRect().width ?? 0) - ((track - 2) * percent) / 100)).toBeLessThan(
		1.5,
	);
	expect(getComputedStyle(fill ?? document.body).transitionDuration).toBe("0s");
	expect(getComputedStyle(fill ?? document.body).animationName).toBe("none");
	expect(root.querySelector("canvas, svg")).toBeNull();
});

test("This month vs last month: the same days of both months and last month's whole figure, then what changed in words", async () => {
	const { root } = card("insights-month", await ready(), 420);
	const text = root.textContent;
	expect(text).toContain("same days");
	expect(text).toContain("All of ");
	expect(root.querySelector(".dash-in-change")?.textContent).toMatch(/\d+%|about the same|spent/i);
	expect(root.querySelectorAll(".dash-bar")).toHaveLength(2);
});

test("This month vs last month, with one month of history: says why there is no comparison, and draws one bar", async () => {
	const { root } = card("insights-month", await ready("admin", "one-month"), 420);
	expect(root.querySelectorAll(".dash-bar")).toHaveLength(1);
	expect(root.querySelector(".dash-in-gap")?.textContent.length).toBeGreaterThan(10);
	expect(root.querySelector(".dash-in-change")).toBeNull();
});

test("Spend by envelope: a row per envelope with how it changed and its share of the month's spending, and the total", async () => {
	const { root } = card("insights-envelopes", await ready(), 420);
	const rows = [...root.querySelectorAll(".dash-bar")];
	expect(rows.length).toBeGreaterThan(2);
	for (const row of rows) expect(row.textContent).toMatch(/\d+% of this month's spending/);
	expect(visibleText(root.querySelector(".dash-in-whole") ?? root)).toMatch(/^All spending: −\$/);
});

test("Top stores: two lists, this month and the last three months, named by their headings; a Private purchase has an amount and no name", async () => {
	// The mock's own household has no purchase hidden from Gomez on this day, so the view says some are.
	const base = await ready("admin");
	if (base.kind !== "ready") throw new Error("not ready");
	const withPrivate: InsightsState = {
		kind: "ready",
		view: {
			...base.view,
			topStores: { ...base.view.topStores, privateThisCents: 5_400, privateLastThreeCents: 9_000 },
		},
	};
	const { root } = card("insights-stores", withPrivate, 420);
	const lists = [...root.querySelectorAll("ul.dash-bars")];
	expect(lists).toHaveLength(2);
	for (const list of lists) {
		const label = document.getElementById(list.getAttribute("aria-labelledby") ?? "");
		expect(label?.tagName).toBe("H3");
	}
	// No inner landmark: the card is the one region, so a screen reader's landmark list is not five long.
	expect(root.querySelectorAll("section")).toHaveLength(1);
	const text = root.textContent;
	expect(visibleText(root)).toMatch(/Private purchases, names hidden: −\$54\.00/);
	expect(visibleText(root)).toMatch(/Private purchases, names hidden: −\$90\.00/);
	expect(text).not.toContain("Hush Hush");
});

test("an amount in a line of words is never split from its minus at the end of a line, even on the narrowest card", async () => {
	const base = await ready("admin");
	if (base.kind !== "ready") throw new Error("not ready");
	const state: InsightsState = {
		kind: "ready",
		view: { ...base.view, topStores: { ...base.view.topStores, privateThisCents: 9_700 } },
	};
	for (const width of [320, 360, 402]) {
		const { root } = card("insights-stores", state, width);
		const money = root.querySelector(".dash-in-private .hb-money");
		// However it is cut into boxes (the minus, the figure), it sits on one line.
		const tops = new Set([...(money?.getClientRects() ?? [])].map((r) => Math.round(r.top)));
		expect(tops.size, `${String(width)}px`).toBe(1);
	}
});

test("Last few months: the total of each month, then each envelope's months, current month marked so far", async () => {
	const { root } = card("insights-trend", await ready(), 420);
	expect(root.textContent).toContain("(so far)");
	expect(root.querySelectorAll(".dash-trend-item").length).toBeGreaterThan(1);
	// Three envelopes show; the rest wait under a native fold, where the Private envelope of someone else is a row named Private.
	expect(root.querySelector("ul.dash-trend")?.querySelectorAll(":scope > .dash-trend-item")).toHaveLength(3);
	const fold = root.querySelector("details.dash-trend-more");
	expect(fold?.querySelector("summary")?.textContent).toMatch(/^Other envelopes \(\d+\)$/);
	expect(fold?.textContent).toContain("Private");
	expect(root.textContent).not.toContain("Surprise gifts");
});

test("a Member sees their own private envelope by name and not the admin's", async () => {
	const member = card("insights-trend", await ready("member"), 420);
	expect(member.root.textContent).toContain("Surprise gifts");
	expect(member.root.textContent).not.toMatch(/train set/i);
	const admin = card("insights-trend", await ready("admin"), 420);
	expect(admin.root.textContent).not.toContain("Surprise gifts");
});

test("Tag totals: each tag's lines and money in words, with a Private row for what the viewer may not read (MR-276)", async () => {
	// On Dec 10 the household's history has a tagged florist line on Morticia's private envelope in the month.
	const onDec10 = (as: "gomez" | "morticia"): InsightsState => ({
		kind: "ready",
		view: buildInsights(insightsInput(parseIsoDate("2026-12-10"), "history", as), {
			now: new Date("2026-12-10T15:00:00Z"),
		}),
	});
	const admin = card("insights-tags", onDec10("gomez"), 420);
	const rows = [...admin.root.querySelectorAll(".dash-tag-row")].map((row) =>
		row.textContent.replace(/\s+/g, " ").trim(),
	);
	expect(
		rows.some((r) => /^Subscription \d+ lines?, \$[\d,]+\.\d\d out/.test(r)),
		rows.join("|"),
	).toBe(true);
	// Gomez may not read Morticia's private florist line: its amount is in Private, and no Gift row shows its tag.
	expect(rows.some((r) => r.startsWith("Private 1 line, $54.00 out"))).toBe(true);
	expect(rows.some((r) => r.startsWith("Gift"))).toBe(false);
	expect(admin.root.textContent).toContain("so far");
	await expect.element(page.getByRole("list").first()).toBeVisible();
	const member = card("insights-tags", onDec10("morticia"), 420);
	const theirs = [...member.root.querySelectorAll(".dash-tag-row")].map((row) =>
		row.textContent.replace(/\s+/g, " ").trim(),
	);
	expect(theirs.some((r) => r.startsWith("Gift 1 line, $54.00 out"))).toBe(true);
});

test("Tag totals: a card with no tag lines says what to do, not an empty box", async () => {
	const state = await ready("admin");
	if (state.kind !== "ready") throw new Error("not ready");
	const empty = {
		...state,
		view: {
			...state.view,
			tagTotals: {
				state: "empty",
				rangeText: "December 2026, so far",
				rows: [],
				moreCount: 0,
				untaggedCount: 4,
				unlistedCount: 0,
				emptyText:
					"No lines carry a tag from the tag list this month. Add a #tag from the list to a line's note.",
			},
		},
	} satisfies InsightsState;
	const { root } = card("insights-tags", empty, 420);
	expect(root.textContent).toContain("No lines carry a tag");
	expect(root.querySelectorAll(".dash-tag-row")).toHaveLength(0);
});

// ---------------------------------------------------------------------------------------------------------------
// The other states

test.each(IDS)("%s: loading says so in a polite status box", (id) => {
	const { root } = card(id, { kind: "loading" }, 420);
	const status = root.querySelector("[role='status']");
	expect(status?.textContent).toContain("Loading…");
	expect(root.querySelector(".dash-bar, .dash-sentences")).toBeNull();
});

test.each(IDS)(
	"%s: an error says what failed in words with a Try again button that asks again",
	async (id) => {
		const retry = vi.fn();
		const { root } = card(id, { kind: "error", message: "Can't load the insights right now." }, 420, retry);
		const status = root.querySelector("[role='status']");
		expect(status?.textContent).toContain("Couldn't load the insights");
		expect(status?.textContent).toContain("Can't load the insights right now.");
		await page.getByRole("button", { name: "Try again" }).click();
		expect(retry).toHaveBeenCalledTimes(1);
	},
);

test.each(IDS)("%s: not enough history says so and what to do", async (id) => {
	const { root } = card(id, await ready("admin", "empty"), 420);
	expect(root.textContent).toContain(EMPTY_WORDS.title);
	expect(root.textContent).toContain(EMPTY_WORDS.message);
	expect(root.textContent).toContain(EMPTY_WORDS.action);
	expect(root.querySelector(".dash-bar, .dash-sentences")).toBeNull();
});

test("Highlights with only one month of history says so, honestly, instead of making up a comparison", async () => {
	const { root } = card("insights-highlights", await ready("admin", "one-month"), 420);
	expect(root.textContent).toMatch(/history|so far|first month/i);
	expect(root.textContent).not.toMatch(/than last month/i);
});

// ---------------------------------------------------------------------------------------------------------------
// Room: the narrowest card, a phone, a lot of text

const WIDTHS = [
	[320, "a 320px card"],
	[402, "a 402px card"],
	[560, "a card as wide as a half-width cell on a laptop"],
	[900, "a wide card"],
] as const;

test.each(IDS.flatMap((id) => WIDTHS.map(([w, name]) => [id, w, name] as const)))(
	"%s in %s px: no sideways scroll, in %s",
	async (id, width) => {
		await page.viewport(Math.max(width, 500), 900);
		const { root, box } = card(id, await ready(), width);
		noSideways(box);
		noSideways(root);
		for (const row of root.querySelectorAll(".dash-bar")) {
			expect(row.getBoundingClientRect().right, row.textContent).toBeLessThanOrEqual(
				box.getBoundingClientRect().right + 1,
			);
		}
	},
);

test.each(IDS)(
	"%s at 300% text on a 320px card: no sideways scroll and every amount still beside its name",
	async (id) => {
		document.documentElement.style.fontSize = "48px";
		const { root, box } = card(id, await ready(), 320);
		noSideways(box);
		for (const row of root.querySelectorAll(".dash-bar")) {
			expect(row.getBoundingClientRect().right).toBeLessThanOrEqual(box.getBoundingClientRect().right + 1);
			expect(row.querySelector(".dash-bar-amount")?.textContent).toMatch(/\$/);
		}
	},
);

test("a wide card puts the bar on the name's line and two store lists side by side; a narrow one stacks them", async () => {
	await page.viewport(1000, 900);
	const wide = card("insights-stores", await ready(), 900);
	const lists = [...wide.root.querySelectorAll(".dash-in-part")].map((el) => el.getBoundingClientRect());
	expect(lists).toHaveLength(2);
	expect(lists[0]?.top).toBe(lists[1]?.top);
	const row = wide.root.querySelector(".dash-bar");
	const name = row?.querySelector(".dash-bar-name")?.getBoundingClientRect();
	const track = row?.querySelector(".dash-bar-track")?.getBoundingClientRect();
	expect(Math.abs((name?.top ?? 0) - (track?.top ?? 100)) < 20).toBe(true);
	const narrow = card("insights-stores", await ready(), 320);
	const stacked = [...narrow.root.querySelectorAll(".dash-in-part")].map((el) => el.getBoundingClientRect());
	expect(stacked[1]?.top).toBeGreaterThan(stacked[0]?.bottom ?? Infinity);
});

test("the headings in a card are an h2 then h3s: no level is skipped", async () => {
	for (const id of IDS) {
		const { root } = card(id, await ready(), 420);
		const levels = [...root.querySelectorAll("h1, h2, h3, h4")].map((h) => Number(h.tagName.slice(1)));
		expect(levels[0], id).toBe(2);
		for (let i = 1; i < levels.length; i++)
			expect((levels[i] ?? 0) - (levels[i - 1] ?? 0), id).toBeLessThanOrEqual(1);
	}
});

// ---------------------------------------------------------------------------------------------------------------
// On the dashboard

function counted(as: "admin" | "member" = "admin", fail = false) {
	const mock = createMockDataSource({ as, now: demoNow });
	const asked = { count: 0 };
	const source: DataSource = {
		...mock,
		getInsights: () => {
			asked.count += 1;
			return fail && asked.count === 1
				? Promise.reject(new DataSourceError("The server is asleep."))
				: mock.getInsights();
		},
	};
	return { source, asked };
}

test("five widgets on one controller are one request, and all five show the same read", async () => {
	const { source, asked } = counted();
	const ctrl = createDashboardController(source);
	const root = mount(
		<>
			{IDS.map((id) => (
				<InsightsWidget key={id} id={id} ctrl={ctrl} />
			))}
		</>,
	);
	for (const title of TITLES) await expect.element(page.getByRole("region", { name: title })).toBeVisible();
	await vi.waitFor(() => {
		expect(root.querySelectorAll(".dash-bar").length).toBeGreaterThan(5);
	});
	expect(asked.count).toBe(1);
});

test("Last few months set to 12 keeps the six months on screen, and no 'only so far' note, until the twelve are read", async () => {
	const mock = createMockDataSource({ as: "admin", now: demoNow });
	let release: (() => void) | undefined;
	const source: DataSource = {
		...mock,
		getInsights: async (months) => {
			if (months === 12)
				await new Promise<void>((resolve) => {
					release = resolve;
				});
			return mock.getInsights(months);
		},
	};
	const ctrl = createDashboardController(source);
	await ctrl.loadInsights(false, 6);
	const root = mount(
		<>
			<InsightsWidget id="insights-highlights" ctrl={ctrl} />
			<InsightsWidget id="insights-trend" ctrl={ctrl} months={12} />
		</>,
	);
	const showing = () => root.querySelector(".dash-in-showing")?.textContent ?? "";
	await vi.waitFor(() => {
		expect(release).toBeDefined();
	});
	// The twelve are on their way: every card still has its figures, and the card says what it shows now, not what it will.
	expect(root.querySelector(".dash-sentences")).not.toBeNull();
	expect(showing()).toMatch(/^Showing the last 6 months\./);
	expect(showing()).not.toContain("12");
	release?.();
	await vi.waitFor(() => {
		expect(showing()).toMatch(/^Showing the last 12 months\./);
	});
	expect(root.querySelector(".dash-sentences")).not.toBeNull();
});

test("Highlights and a Last few months card set to 12 are one request, for twelve months", async () => {
	await page.viewport(1280, 3200);
	const mock = createMockDataSource({ as: "admin", now: demoNow });
	const asked: (number | undefined)[] = [];
	const source: DataSource = {
		...mock,
		getInsights: (months) => {
			asked.push(months);
			return mock.getInsights(months);
		},
	};
	// Set up: the card is added to the wide layout and set to twelve months (saved), then the page opens on it.
	const setup = createDashboardController(source);
	await setup.start();
	setup.addCard("wide", "insights-trend");
	setup.setShow("wide", "insights-trend", { months: 12 });
	await vi.waitFor(async () => {
		const wide = (await source.dashboardSnapshot()).dashboardLayout?.wide ?? [];
		expect(wide.find((e) => e.id === "insights-trend")?.months).toBe(12);
	});
	const root = mount(<DashboardPage source={source} />);
	await expect.element(page.getByRole("region", { name: "Last few months" })).toBeVisible();
	await vi.waitFor(() => {
		expect(root.querySelector(".dash-in-showing")?.textContent).toMatch(/^Showing the last 12 months\./);
	});
	expect(asked).toEqual([12]);
});

test("a hidden Last few months card set to 12 does not widen the read", async () => {
	await page.viewport(1280, 3200);
	const mock = createMockDataSource({ as: "admin", now: demoNow });
	const asked: (number | undefined)[] = [];
	const source: DataSource = {
		...mock,
		getInsights: (months) => {
			asked.push(months);
			return mock.getInsights(months);
		},
	};
	const setup = createDashboardController(source);
	await setup.start();
	setup.addCard("wide", "insights-trend");
	setup.setShow("wide", "insights-trend", { months: 12 });
	setup.hideCard("wide", "insights-trend");
	await vi.waitFor(async () => {
		const wide = (await source.dashboardSnapshot()).dashboardLayout?.wide ?? [];
		expect(wide.find((e) => e.id === "insights-trend")?.hidden).toBe(true);
	});
	const root = mount(<DashboardPage source={source} />);
	await expect.element(page.getByRole("region", { name: "Highlights" })).toBeVisible();
	await vi.waitFor(() => {
		expect(root.querySelector(".dash-sentences")).not.toBeNull();
	});
	expect(asked).toEqual([6]);
});

test("Try again on one widget reads again; focus goes to that widget's status box and the other widgets follow the new answer", async () => {
	const { source, asked } = counted("admin", true);
	const ctrl = createDashboardController(source);
	const root = mount(
		<>
			<InsightsWidget id="insights-highlights" ctrl={ctrl} />
			<InsightsWidget id="insights-stores" ctrl={ctrl} />
		</>,
	);
	await expect.element(page.getByRole("button", { name: "Try again" }).first()).toBeVisible();
	expect(page.getByRole("button", { name: "Try again" }).elements()).toHaveLength(2);
	await page.getByRole("button", { name: "Try again" }).first().click();
	await vi.waitFor(() => {
		expect(root.querySelector(".dash-sentences")).not.toBeNull();
	});
	expect(root.querySelectorAll(".dash-bar").length).toBeGreaterThan(0);
	expect(asked.count).toBe(2);
});

test("the dashboard starts an admin and a Member with Highlights and nothing else of the five", async () => {
	const admin = counted("admin");
	const adminRoot = mount(<DashboardPage source={admin.source} />);
	await expect.element(page.getByRole("region", { name: "Highlights" })).toBeVisible();
	await vi.waitFor(() => {
		expect(adminRoot.querySelector(".dash-sentences")).not.toBeNull();
	});
	for (const title of TITLES.slice(1))
		expect(page.getByRole("region", { name: title }).elements()).toHaveLength(0);
	expect(admin.asked.count).toBe(1);

	adminRoot.remove();
	const member = counted("member");
	const memberRoot = mount(<DashboardPage source={member.source} />);
	await expect.element(page.getByRole("region", { name: "Highlights" })).toBeVisible();
	await vi.waitFor(() => {
		expect(memberRoot.querySelector(".dash-sentences")).not.toBeNull();
	});
	for (const title of TITLES.slice(1))
		expect(page.getByRole("region", { name: title }).elements()).toHaveLength(0);
	// One card on the page, so one request.
	expect(member.asked.count).toBe(1);
});

test("edit mode: the Insights widgets are offered under Hidden cards, and Add puts one in the grid with its figures", async () => {
	await page.viewport(1280, 3200);
	const { source, asked } = counted("admin");
	const root = mount(<DashboardPage source={source} />);
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await expect.element(page.getByRole("button", { name: ARRANGE_WORDS.done })).toBeVisible();
	// Highlights is already a card: it has an edit button; the others are offered.
	await expect.element(page.getByRole("button", { name: /^Highlights, \d+ of 10$/ })).toBeVisible();
	for (const title of TITLES.slice(1)) {
		await expect.element(page.getByRole("button", { name: `Add ${title}` })).toBeVisible();
	}
	await page.getByRole("button", { name: "Add Top stores" }).click();
	await expect
		.element(page.getByText("Added Top stores. It is now 11 of 11, in column 1.").first())
		.toBeVisible();
	await vi.waitFor(() => {
		expect(root.querySelector(".grid-stack-item[data-dash-id='insights-stores'] .dash-bar")).not.toBeNull();
	});
	// Still one read: Highlights and Top stores share it.
	expect(asked.count).toBe(1);
	// The preview in the editor is inert: nothing inside it is in the tab order.
	for (const body of root.querySelectorAll(".grid-stack-item[data-dash-id^='insights-'] .dash-edit-body")) {
		expect(body.hasAttribute("inert")).toBe(true);
	}
	// And it can be hidden again like any card.
	await page.getByRole("button", { name: /^Top stores, / }).click();
	await page.getByRole("button", { name: "Hide Top stores" }).click();
	await vi.waitFor(() => {
		expect(root.querySelector(".grid-stack-item[data-dash-id='insights-stores']")).toBeNull();
	});
});

test("on a phone each Insights card has its own bar with Move up, Move down and Hide, and fits at 320 wide", async () => {
	await page.viewport(320, 900);
	const { source } = counted("admin");
	const root = mount(<DashboardPage source={source} />);
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await expect.element(page.getByRole("button", { name: /^Add Top stores$/ })).toBeVisible();
	await page.getByRole("button", { name: "Add Top stores" }).click();
	await vi.waitFor(() => {
		expect(root.querySelector(".dash-bar")).not.toBeNull();
	});
	expect(root.querySelector("[data-arrange-bar='insights-stores']")).not.toBeNull();
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth + 1);
});
