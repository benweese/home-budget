import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import { TabBar } from "../../src/components/TabBar.tsx";
import { navigate } from "../../src/router.ts";
import { routes } from "../../src/routes.tsx";
import { TAB_BAR_SHOWS_WORDS, tabBar } from "../../src/tab-bar.ts";
import { mount } from "./render.tsx";
import { openPanel } from "./sidebar-helpers.ts";

afterEach(async () => {
	history.replaceState(null, "", "/");
	navigate("/", { replace: true });
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

/** Opens the whole app at a path as one of the demo's two people, at a screen width, and waits for the person to be read. */
async function shell(
	who: "admin" | "member",
	width: number,
	path = "/spend",
	height = 900,
): Promise<HTMLElement> {
	await page.viewport(width, height);
	history.replaceState(null, "", `${path}?as=${who}`);
	navigate(path, { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByRole("button", { name: /^Logged in as / })).toBeVisible();
	return root;
}
const barOf = (root: ParentNode): HTMLElement => {
	const bar = root.querySelector("nav.tab-bar");
	if (!(bar instanceof HTMLElement)) throw new Error("no tab bar");
	return bar;
};
const pageOf = (root: ParentNode): HTMLElement => {
	const el = root.querySelector(".shell-page");
	if (!(el instanceof HTMLElement)) throw new Error("no page");
	return el;
};
const tabsOf = (root: ParentNode): HTMLElement[] => [
	...barOf(root).querySelectorAll<HTMLElement>(".tab-bar-tab"),
];
const fits = (): void => {
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
};

// ---------------------------------------------------------------------------------------------------------------
// The five tabs

for (const who of ["admin", "member"] as const) {
	test(`${who}: five icon-only tabs in a nav named Pages, in the owner's order: four links, then the Menu button`, async () => {
		const root = await shell(who, 402);
		const bar = barOf(root);
		expect(bar.getAttribute("aria-label")).toBe("Pages");
		expect(root.querySelectorAll('nav[aria-label="Pages"]')).toHaveLength(1);
		const tabs = tabsOf(root);
		expect(tabs.map((t) => t.tagName)).toEqual(["A", "A", "A", "A", "BUTTON"]);
		// Each name is exactly the page's name in the sidebar (hidden text), the fifth is exactly "Menu".
		expect(tabs.map((t) => t.textContent)).toEqual([
			"Can I spend this?",
			"The Lynx Ledger",
			"Goals",
			"Ask Bob",
			"Menu",
		]);
		for (const tab of tabs) {
			expect(tab.querySelector("svg.hb-icon")?.getAttribute("aria-hidden"), tab.textContent).toBe("true");
			// Icons only: no word is drawn (the name is visually hidden).
			expect(tab.querySelector(".tab-bar-word"), tab.textContent).toBeNull();
			expect(tab.querySelector(".visually-hidden")?.textContent, tab.textContent).toBe(tab.textContent);
		}
		await expect
			.element(page.getByRole("navigation", { name: "Pages", exact: true }).getByRole("link"))
			.toHaveLength(4);
		await expect.element(page.getByRole("button", { name: "Menu", exact: true })).toBeVisible();
		expect(tabs.map((t) => t.getAttribute("href"))).toEqual([
			`/spend?as=${who}`,
			`/ledger?as=${who}`,
			`/goals?as=${who}`,
			`/bob?as=${who}`,
			null,
		]);
		expect(root.querySelector("button.tab-bar-tab")?.getAttribute("aria-haspopup")).toBe("dialog");
		expect(root.querySelector("button.tab-bar-tab")?.getAttribute("aria-expanded")).toBe("false");
		// The icons are the five distinct drawings.
		expect(new Set(tabs.map((t) => t.querySelector("svg path")?.getAttribute("d"))).size).toBe(5);
	});
}

test("the bar is the last thing in the page (DOM order is focus order) and the header has no Menu button", async () => {
	const root = await shell("admin", 402);
	expect(barOf(root).nextElementSibling).toBeNull();
	expect(barOf(root).parentElement).toBe(root);
	expect(root.querySelector(".site-header button[aria-haspopup]")).toBeNull();
	expect(root.querySelector(".site-header")?.textContent).not.toMatch(/\bMenu\b/);
});

test("the current page's tab has aria-current=page, a bar on top, a heavier filled icon and bold, never colour alone", async () => {
	const root = await shell("admin", 402, "/ledger");
	const [spend, ledger] = tabsOf(root);
	if (spend === undefined || ledger === undefined) throw new Error("no tabs");
	expect(ledger.getAttribute("aria-current")).toBe("page");
	expect(root.querySelectorAll(".tab-bar [aria-current]")).toHaveLength(1);
	const here = getComputedStyle(ledger);
	const other = getComputedStyle(spend);
	// A bar on top: 4px on every tab (so nothing moves), clear on the others, the brand colour on the current one.
	expect(here.borderTopWidth).toBe("4px");
	expect(other.borderTopWidth).toBe("4px");
	expect(other.borderTopColor).toBe("rgba(0, 0, 0, 0)");
	expect(here.borderTopColor).not.toBe("rgba(0, 0, 0, 0)");
	expect(here.fontWeight).toBe("700");
	// A heavier line and a fill, where the others are thin and empty.
	const icon = (el: HTMLElement): SVGSVGElement => {
		const svg = el.querySelector<SVGSVGElement>("svg");
		if (svg === null) throw new Error("no icon");
		return svg;
	};
	expect(icon(ledger).getAttribute("stroke-width")).toBe("3.5");
	expect(icon(spend).getAttribute("stroke-width")).toBe("2.5");
	expect(getComputedStyle(icon(ledger)).fill).not.toBe("none");
	expect(getComputedStyle(icon(spend)).fill).toBe("none");
	expect(getComputedStyle(ledger).backgroundColor).not.toBe(getComputedStyle(spend).backgroundColor);
});

test("on a page inside a section the tab says so with aria-current=true (the Ledger's Search page); the Menu stays unmarked", async () => {
	const root = await shell("member", 402, "/ledger/search");
	const [, ledger] = tabsOf(root);
	expect(ledger?.getAttribute("aria-current")).toBe("true");
	expect(root.querySelectorAll(".tab-bar [aria-current='page']")).toHaveLength(0);
	expect(root.querySelector("button.tab-bar-tab")?.hasAttribute("aria-current")).toBe(false);
});

test("on Goals its own tab is the current page (aria-current=page) and the Menu stays unmarked; Envelopes is in the panel, not the bar", async () => {
	const root = await shell("member", 402, "/goals");
	const tabs = tabsOf(root);
	expect(tabs.at(2)?.textContent).toBe("Goals");
	expect(tabs.at(2)?.getAttribute("aria-current")).toBe("page");
	expect(root.querySelectorAll(".tab-bar [aria-current]")).toHaveLength(1);
	expect(root.querySelector("button.tab-bar-tab")?.hasAttribute("aria-current")).toBe(false);
	expect(tabs.map((t) => t.textContent)).not.toContain("Envelopes");
	const dialog = await openPanel(root);
	expect([...dialog.querySelectorAll("nav[aria-label='Switch page'] a")].map((a) => a.textContent)).toContain(
		"Envelopes",
	);
});

test("on a page the Goals hub holds, the Goals tab is the current section (not the Menu), and so is Goals in the panel", async () => {
	const root = await shell("member", 402, "/debts");
	const goals = tabsOf(root).at(2);
	expect(goals?.getAttribute("aria-current")).toBe("true");
	expect(root.querySelector("button.tab-bar-tab")?.hasAttribute("aria-current")).toBe(false);
	const dialog = await openPanel(root);
	const marked = [...dialog.querySelectorAll("nav[aria-label='Switch page'] a[aria-current]")];
	expect(marked.map((a) => [a.textContent, a.getAttribute("aria-current")])).toEqual([["Goals", "true"]]);
});

for (const [path, who] of [
	["/dashboard", "admin"],
	["/envelopes", "member"],
	["/envelopes/groceries", "admin"],
	["/bills", "member"],
	["/recap", "admin"],
	["/account", "member"],
	["/settings", "admin"],
	["/aliases", "admin"],
] as const) {
	test(`on ${path} (a page the panel holds) the Menu is the current section, with the bar, the heavier icon and aria-current=true, and its name stays "Menu"`, async () => {
		const root = await shell(who, 402, path);
		const menu = root.querySelector("button.tab-bar-tab");
		expect(menu?.getAttribute("aria-current")).toBe("true");
		expect(menu?.textContent).toBe("Menu");
		expect(menu?.querySelector("svg")?.getAttribute("stroke-width")).toBe("3.5");
		if (menu === null) throw new Error("no Menu tab");
		expect(getComputedStyle(menu).borderTopColor).not.toBe("rgba(0, 0, 0, 0)");
		expect(root.querySelectorAll(".tab-bar a[aria-current]")).toHaveLength(0);
		await expect.element(page.getByRole("button", { name: "Menu", exact: true })).toBeVisible();
	});
}

test("the real routes table: both roles get the four pages and the Menu; the Menu is marked for the Dashboard and not for a tab page", () => {
	for (const role of ["admin", "member"] as const) {
		expect(tabBar(routes, "/spend", role).tabs.map((t) => t.label)).toEqual([
			"Can I spend this?",
			"The Lynx Ledger",
			"Goals",
			"Ask Bob",
		]);
		expect(tabBar(routes, "/dashboard", role).menu.state).toBe("section");
		expect(tabBar(routes, "/envelopes", role).menu.state).toBe("section");
		expect(tabBar(routes, "/plans", role).menu.state).toBeUndefined();
		expect(tabBar(routes, "/bob", role).menu.state).toBeUndefined();
	}
});

// ---------------------------------------------------------------------------------------------------------------
// The Menu tab opens the existing panel

test("the Menu tab opens the modal panel with the whole list (Dashboard, Envelopes) and the Account link; Escape returns focus to the tab", async () => {
	const root = await shell("admin", 402);
	const dialog = await openPanel(root);
	const menu = root.querySelector<HTMLElement>("#tab-bar-menu");
	expect(menu?.getAttribute("aria-expanded")).toBe("true");
	expect(menu?.getAttribute("aria-controls")).toBe(dialog.id);
	expect(dialog.matches(":modal")).toBe(true);
	// The Dashboard link carries the count of open flags once they are read ("Dashboard, 8 flags8"): the page's name is what is checked.
	const withoutCount = (text: string | null): string | null => text?.replace(/, \d+ flags?\d+$/, "") ?? null;
	expect(
		[...dialog.querySelectorAll("nav[aria-label='Switch page'] a")].map((a) => withoutCount(a.textContent)),
	).toEqual([
		"Can I spend this?",
		"Dashboard",
		"The Lynx Ledger",
		"Envelopes",
		"Bills and dates",
		"Goals",
		"Reports",
		"Ask Bob",
	]);
	expect(dialog.querySelector(".sidebar-foot-link")?.textContent).toContain("Account and settings");
	// The tab bar is behind the dim page: the page behind the modal panel is inert.
	expect(barOf(root).matches(":modal, :modal *")).toBe(false);
	await userEvent.keyboard("{Escape}");
	await expect.poll(() => dialog.open).toBe(false);
	expect(document.activeElement).toBe(menu);
	expect(menu?.getAttribute("aria-expanded")).toBe("false");
});

test("a tab link goes to its page with no reload, the bar follows the page and focus lands on the page", async () => {
	const root = await shell("admin", 402);
	const [, ledger] = tabsOf(root);
	await page
		.getByRole("navigation", { name: "Pages", exact: true })
		.getByRole("link", { name: "The Lynx Ledger" })
		.click();
	await expect.poll(() => location.pathname).toBe("/ledger");
	await expect.poll(() => ledger?.getAttribute("aria-current")).toBe("page");
	expect(tabsOf(root)[0]?.hasAttribute("aria-current")).toBe(false);
	await expect.poll(() => document.activeElement?.id).toBe("main");
});

// ---------------------------------------------------------------------------------------------------------------
// Only where the sidebar is not permanent

for (const [name, width, size] of [
	["a laptop", 1280, "100%"],
	["a large screen", 1920, "100%"],
] as const) {
	test(`${name} (${String(width)}px, ${size} text): no tab bar, the sidebar is there, and the page has no bottom padding for a bar`, async () => {
		const root = await shell("admin", width);
		expect(root.querySelector(".tab-bar")).toBeNull();
		expect(root.querySelector(".site-sidebar")).not.toBeNull();
		expect(document.documentElement.style.getPropertyValue("--hb-tabbar-h")).toBe("");
		expect(getComputedStyle(pageOf(root)).paddingBottom).toBe("0px");
	});
}

test("the bar is measured in the page's own text size: at 200% text a desktop-wide window gets the bar, and widening back removes it", async () => {
	document.documentElement.style.setProperty("font-size", "200%", "important");
	const root = await shell("admin", 1280);
	expect(root.querySelector(".site-sidebar")).toBeNull();
	expect(root.querySelector(".tab-bar")).not.toBeNull();
	document.documentElement.style.removeProperty("font-size");
	await expect.poll(() => root.querySelector(".tab-bar")).toBeNull();
	expect(document.documentElement.style.getPropertyValue("--hb-tabbar-h")).toBe("");
});

test("a panel left open when the window is widened closes, and the bar goes with it", async () => {
	const root = await shell("admin", 402);
	await openPanel(root);
	await page.viewport(1280, 900);
	await expect.poll(() => root.querySelector("dialog")).toBeNull();
	expect(root.querySelector(".tab-bar")).toBeNull();
});

// ---------------------------------------------------------------------------------------------------------------
// Layout: fixed at the bottom, targets, one row, nothing covered, nothing sideways

test("the bar is fixed to the bottom of the screen, full width, with the safe area padded, in one row of equal columns", async () => {
	const root = await shell("admin", 402);
	const bar = barOf(root);
	const style = getComputedStyle(bar);
	expect(style.position).toBe("fixed");
	const box = bar.getBoundingClientRect();
	expect(box.bottom).toBe(window.innerHeight);
	expect(box.left).toBe(0);
	expect(box.width).toBe(document.documentElement.clientWidth);
	const tabs = tabsOf(root).map((t) => t.getBoundingClientRect());
	expect(new Set(tabs.map((t) => t.top)).size).toBe(1);
	const widths = tabs.map((t) => Math.round(t.width * 10) / 10);
	expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
	// No animation.
	expect(style.transitionDuration === "0s" || style.transitionDuration === "0s, 0s").toBe(true);
	expect(style.animationName).toBe("none");
});

for (const [width, size] of [
	[402, "100%"],
	[402, "200%"],
	[402, "300%"],
	[320, "100%"],
	[320, "200%"],
	[320, "300%"],
] as const) {
	test(`${String(width)}px at ${size} text: one row, every tab 44px wide and 56px tall, nothing sideways, the page can be scrolled clear of the bar`, async () => {
		document.documentElement.style.setProperty("font-size", size, "important");
		const root = await shell("admin", width, "/spend", 800);
		const bar = barOf(root);
		const tabs = tabsOf(root).map((t) => t.getBoundingClientRect());
		expect(tabs).toHaveLength(5);
		expect(new Set(tabs.map((t) => t.top)).size).toBe(1);
		for (const t of tabs) {
			expect(t.width).toBeGreaterThanOrEqual(44);
			expect(t.height).toBeGreaterThanOrEqual(56);
		}
		// The bar does not take a big share of the screen at any size (icons stop at half a column).
		const height = bar.getBoundingClientRect().height;
		expect(height).toBeLessThan(window.innerHeight * 0.15);
		// Icons grow with the text (until half a column) and never overflow their column.
		const icon = tabsOf(root)[0]?.querySelector("svg")?.getBoundingClientRect();
		expect(icon?.width ?? 0).toBeGreaterThanOrEqual(24);
		expect(icon?.width ?? 99).toBeLessThanOrEqual((tabs[0]?.width ?? 0) / 2 + 0.5);
		fits();
		// The page's own bottom padding is the bar's height, published as it is measured.
		const published = Number.parseFloat(document.documentElement.style.getPropertyValue("--hb-tabbar-h"));
		expect(published).toBeCloseTo(height, 0);
		expect(Number.parseFloat(getComputedStyle(pageOf(root)).paddingBottom)).toBeCloseTo(height, 0);
		expect(Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom)).toBeCloseTo(
			height,
			0,
		);
		// Scrolled to the end, the last thing in the page (the footer's last line) ends above the bar.
		window.scrollTo(0, document.documentElement.scrollHeight);
		const footer = root.querySelector(".site-footer");
		expect(footer?.getBoundingClientRect().bottom ?? 9999).toBeLessThanOrEqual(
			bar.getBoundingClientRect().top + 0.5,
		);
		// The panel does not make it scroll sideways either.
		await openPanel(root);
		fits();
	});
}

test("a control that takes focus is scrolled clear of the bar (the footer's link, reached by keyboard at the end of the page)", async () => {
	const root = await shell("admin", 402, "/spend", 600);
	const link = root.querySelector<HTMLElement>(".site-footer a");
	if (link === null) throw new Error("no footer link");
	link.focus();
	const bar = barOf(root).getBoundingClientRect();
	expect(link.getBoundingClientRect().bottom).toBeLessThanOrEqual(bar.top + 0.5);
	// Tabbing from the last stop of the page lands on the first tab, which is in view (it is the bar).
	await userEvent.tab();
	expect(document.activeElement).toBe(tabsOf(root)[0]);
});

test("tab order: the page first, the bar last, the five tabs in the order drawn", async () => {
	const root = await shell("admin", 402);
	const stops = [...root.querySelectorAll<HTMLElement>("a[href], button")].filter(
		(el) => el.checkVisibility() || el.closest(".visually-hidden") !== null,
	);
	const barStops = tabsOf(root);
	expect(stops.slice(-5)).toEqual(barStops);
});

test("on a short landscape screen (874x402) the bar is one row and the page still reaches the end above it", async () => {
	const root = await shell("admin", 874, "/spend", 402);
	expect(root.querySelector(".tab-bar")).not.toBeNull();
	const bar = barOf(root).getBoundingClientRect();
	expect(bar.height).toBeLessThan(402 * 0.2);
	window.scrollTo(0, document.documentElement.scrollHeight);
	expect(root.querySelector(".site-footer")?.getBoundingClientRect().bottom ?? 9999).toBeLessThanOrEqual(
		bar.top + 0.5,
	);
	fits();
});

// ---------------------------------------------------------------------------------------------------------------
// Words mode: the one constant

test("TAB_BAR_SHOWS_WORDS is off (icons only), and the app draws no word", async () => {
	expect(TAB_BAR_SHOWS_WORDS).toBe(false);
	const root = await shell("admin", 402);
	expect(root.querySelectorAll(".tab-bar-word")).toHaveLength(0);
	expect(barOf(root).classList.contains("tab-bar--words")).toBe(false);
});

test("flipping the constant is all it takes: with the words on every tab draws its short word under the icon, aria-hidden, and the name stays the full name", async () => {
	await page.viewport(402, 800);
	const model = tabBar(routes, "/spend", "admin");
	const off = mount(<TabBar model={model} words={false} label="Pages, icons" />);
	const on = mount(<TabBar model={model} words label="Pages, words" />);
	expect(off.querySelectorAll(".tab-bar-word")).toHaveLength(0);
	expect([...on.querySelectorAll(".tab-bar-word")].map((w) => w.textContent)).toEqual([
		"Spend",
		"Ledger",
		"Goals",
		"Ask Bob",
		"Menu",
	]);
	for (const word of on.querySelectorAll(".tab-bar-word"))
		expect(word.getAttribute("aria-hidden")).toBe("true");
	// The accessible text is the same in both modes.
	const names = (root: HTMLElement) =>
		[...root.querySelectorAll(".tab-bar-tab")].map((t) => t.querySelector(".visually-hidden")?.textContent);
	expect(names(on)).toEqual(names(off));
	// A word is drawn under its icon, inside the tab, and the bar is taller for it.
	const tab = on.querySelector(".tab-bar-tab");
	const icon = tab?.querySelector("svg")?.getBoundingClientRect();
	const word = tab?.querySelector(".tab-bar-word")?.getBoundingClientRect();
	expect(word?.top ?? 0).toBeGreaterThanOrEqual(icon?.bottom ?? 9999);
	expect(on.querySelector(".tab-bar")?.getBoundingClientRect().height ?? 0).toBeGreaterThan(
		off.querySelector(".tab-bar")?.getBoundingClientRect().height ?? 99999,
	);
	expect(on.querySelector(".tab-bar--words")).not.toBeNull();
});
