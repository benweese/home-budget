import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import { SidebarNav } from "../../src/components/Sidebar.tsx";
import { navigate } from "../../src/router.ts";
import type { NavLink } from "../../src/route-match.ts";
import { mount } from "./render.tsx";
import { linkTexts, openPanel } from "./sidebar-helpers.ts";

afterEach(async () => {
	history.replaceState(null, "", "/");
	navigate("/", { replace: true });
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

const link = (path: string, label: string, extra: Partial<NavLink> = {}): NavLink => ({
	path,
	label,
	current: false,
	desktopOnly: false,
	...extra,
});
const LINKS: readonly NavLink[] = [
	link("/spend", "Can I spend this?", { current: true }),
	link("/dashboard", "Dashboard"),
	link("/ledger", "The Lynx Ledger"),
	link("/envelopes", "Envelopes"),
	link("/plans", "Savings plans"),
	link("/planned-costs", "Planned costs"),
	link("/reminders", "Reminders"),
	link("/receipts", "Receipts"),
	link("/bob", "Ask Bob"),
];

// ---------------------------------------------------------------------------------------------------------------
// The flat list

test("the page list is ONE nav holding ONE flat list of links, in the order given: no groups, no summaries, no headings", async () => {
	await page.viewport(1280, 900);
	const root = mount(<SidebarNav links={LINKS} />);
	expect(root.querySelectorAll("nav")).toHaveLength(1);
	expect(root.querySelector("nav")?.getAttribute("aria-label")).toBe("Switch page");
	expect(root.querySelectorAll("ul")).toHaveLength(1);
	expect(root.querySelector("details, summary, button")).toBeNull();
	expect(root.querySelector("h1, h2, h3, h4, h5, h6")).toBeNull();
	expect(linkTexts(root, "Switch page")).toEqual([
		"Can I spend this?",
		"Dashboard",
		"The Lynx Ledger",
		"Envelopes",
		"Savings plans",
		"Planned costs",
		"Reminders",
		"Receipts",
		"Ask Bob",
	]);
});

test("with no page at all there is no navigation", () => {
	const none = mount(<SidebarNav links={[]} />);
	expect(none.querySelector("nav")).toBeNull();
});

test("a desktop-only page is left out below 56rem and listed from it", async () => {
	const links = [link("/a", "A"), link("/wide", "Wide one", { desktopOnly: true })];
	await page.viewport(800, 900);
	const narrow = mount(<SidebarNav links={links} label="Switch page, narrow" />);
	expect(linkTexts(narrow, "Switch page, narrow")).toEqual(["A"]);
	await page.viewport(1000, 900);
	await expect.poll(() => linkTexts(narrow, "Switch page, narrow")).toEqual(["A", "Wide one"]);
});

// ---------------------------------------------------------------------------------------------------------------
// The current page and the badge slot

test("the current page has aria-current, a bar and bold words; every other row has the same box with a clear bar", async () => {
	await page.viewport(1280, 900);
	const root = mount(<SidebarNav links={LINKS} />);
	const [here, other] = [...root.querySelectorAll("a")];
	if (here === undefined || other === undefined) throw new Error("no links");
	expect(here.getAttribute("aria-current")).toBe("page");
	expect(other.getAttribute("aria-current")).toBeNull();
	const a = getComputedStyle(here);
	const b = getComputedStyle(other);
	expect(Number(a.fontWeight)).toBeGreaterThanOrEqual(700);
	expect(Number(b.fontWeight)).toBeLessThan(700);
	expect(a.borderInlineStartWidth).toBe("4px");
	expect(b.borderInlineStartWidth).toBe("4px");
	expect(a.borderInlineStartColor).not.toBe(b.borderInlineStartColor);
	// Nothing moves when the page changes: the two rows have the same box.
	expect(here.getBoundingClientRect().height).toBe(other.getBoundingClientRect().height);
	expect(here.getBoundingClientRect().left).toBe(other.getBoundingClientRect().left);
	expect(here.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});

const WITH_BADGE: readonly NavLink[] = [
	link("/bob", "Ask Bob"),
	// Made up: no page has a count yet. This is the slot the Inbox will use.
	link("/inbox", "Inbox", { badge: { count: 3, words: "3 unread" } }),
	link("/inbox-big", "Big inbox", { badge: { count: 120, words: "120 unread" } }),
];

test("a page with a count draws a badge after its name, and a screen reader hears the count with its words", async () => {
	await page.viewport(1280, 900);
	const root = mount(<SidebarNav links={WITH_BADGE} />);
	await expect.element(page.getByRole("link", { name: /^Inbox\s?, 3 unread$/ })).toBeVisible();
	await expect.element(page.getByRole("link", { name: /^Big inbox\s?, 120 unread$/ })).toBeVisible();
	await expect.element(page.getByRole("link", { name: "Ask Bob", exact: true })).toBeVisible();
	const badges = [...root.querySelectorAll(".sidebar-badge")];
	// The page with no count has no badge at all; the drawn number is hidden from a screen reader, its words are not.
	expect(badges).toHaveLength(2);
	expect(badges.map((b) => b.textContent)).toEqual(["3", "99+"]);
	expect(badges.map((b) => b.getAttribute("aria-hidden"))).toEqual(["true", "true"]);
	// The badge is after the name, on the right of the row, with a written number: not colour alone.
	const row = root.querySelector('a[href^="/inbox"]');
	const label = row?.querySelector(".sidebar-link-label")?.getBoundingClientRect();
	const badge = badges[0]?.getBoundingClientRect();
	if (label === undefined || badge === undefined) throw new Error("no badge");
	expect(badge.left).toBeGreaterThanOrEqual(label.right);
	expect(badge.height).toBeGreaterThan(16);
	expect(getComputedStyle(badges[0] ?? root).fontWeight).toBe("700");
});

test("a badge never makes the row shorter than 44px or push it sideways at 320px with large text", async () => {
	await page.viewport(320, 700);
	document.documentElement.style.setProperty("font-size", "200%", "important");
	const root = mount(<SidebarNav links={WITH_BADGE} />);
	for (const a of root.querySelectorAll("a")) {
		expect(a.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		expect(a.getBoundingClientRect().right).toBeLessThanOrEqual(document.documentElement.clientWidth);
	}
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
});

// ---------------------------------------------------------------------------------------------------------------
// The shell: the same flat list for both demo people, and the foot's one Account link

async function shell(who: "admin" | "member", width = 1280, path = "/spend"): Promise<HTMLElement> {
	await page.viewport(width, 900);
	history.replaceState(null, "", `${path}?as=${who}`);
	navigate(path, { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByRole("button", { name: /^Logged in as / })).toBeVisible();
	// Where the sidebar is the permanent column its foot link is drawn from the session read, so it is the signal.
	if (root.querySelector(".site-sidebar") !== null)
		await expect.poll(() => root.querySelector(".sidebar-foot-link") !== null).toBe(true);
	return root;
}

/** A page's name without the count of open flags the Dashboard link may carry (", 7 flags" for a screen reader, then the digits). */
const pageName = (text: string | null | undefined) => text?.replace(/, \d+ flags?\d+$/, "");
const everydayLinks = (root: HTMLElement) => linkTexts(root, "Switch page").map(pageName);

const EVERYDAY = [
	"Can I spend this?",
	"Dashboard",
	"The Lynx Ledger",
	"Bill calendar",
	"Envelopes",
	"Savings plans",
	"Christmas",
	"Debts",
	"College",
	"Taxes",
	"Planned costs",
	"Reminders",
	"Receipts",
	"What if",
	"Ask Bob",
];

test("the demo's admin and Member each see the same pages in the same order, with no Manage link and no groups", async () => {
	const root = await shell("admin");
	expect(everydayLinks(root)).toEqual(EVERYDAY);
	expect(
		root.querySelector("nav[aria-label='Switch page'] details, nav[aria-label='Switch page'] summary"),
	).toBeNull();
	// The switch to Morticia keeps the list (the pages check the role themselves) and the foot says who she is.
	await page.getByRole("button", { name: "Logged in as Gomez" }).click();
	await expect.element(page.getByRole("button", { name: "Logged in as Morticia" })).toBeVisible();
	await expect.poll(() => root.querySelector(".sidebar-foot-name")?.textContent).toBe("Morticia");
	expect(everydayLinks(root)).toEqual(EVERYDAY);
});

test("nothing is remembered on the device any more: pressing around the sidebar writes no storage", async () => {
	localStorage.clear();
	const root = await shell("admin");
	await page.getByRole("link", { name: /^Dashboard/ }).click();
	await expect.poll(() => location.pathname).toBe("/dashboard");
	expect(pageName(root.querySelector('a[aria-current="page"]')?.textContent)).toBe("Dashboard");
	expect(Object.keys(localStorage).filter((k) => k.startsWith("hb-sidebar"))).toEqual([]);
});

test("the foot is ONE plain link to the Account page: avatar, name, a second line, 44px or more, and no pop-up", async () => {
	const root = await shell("admin");
	const foot = root.querySelector(".sidebar-foot-link");
	if (!(foot instanceof HTMLAnchorElement)) throw new Error("the foot is not a link");
	expect(foot.getAttribute("href")).toMatch(/^\/account(\?|$)/);
	expect(foot.querySelector(".sidebar-foot-name")?.textContent).toBe("Gomez");
	expect(foot.querySelector(".sidebar-foot-note")?.textContent).toBe("Account and settings");
	expect(foot.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
	expect(foot.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	// Its written name holds the visible words; not on Account, so no current marks.
	await expect.element(page.getByRole("link", { name: "Gomez Account and settings" })).toBeVisible();
	expect(foot.getAttribute("aria-current")).toBeNull();
	expect(foot.classList.contains("sidebar-foot-link--section")).toBe(false);
	// No pop-up machinery: no details, no summary, no buttons in the foot; its landmark holds that one link and nothing else.
	const area = root.querySelector(".sidebar-foot");
	expect(area?.tagName).toBe("NAV");
	expect(area?.getAttribute("aria-label")).toBe("Account");
	expect(area?.querySelector("details, summary, button")).toBeNull();
	expect(area?.querySelectorAll("a")).toHaveLength(1);
	expect(root.querySelector('nav[aria-label="Account menu"]')).toBeNull();
	// It is the last thing in the sidebar, under the list.
	const list = root.querySelector("nav[aria-label='Switch page']")?.getBoundingClientRect();
	expect(foot.getBoundingClientRect().top).toBeGreaterThan(list?.bottom ?? 0);
});

test("pressing the foot opens the Account page, and there the link is the current page (aria-current, bar, bold)", async () => {
	const root = await shell("admin");
	await page.getByRole("link", { name: "Gomez Account and settings" }).click();
	await expect.poll(() => location.pathname).toBe("/account");
	await expect.element(page.getByRole("heading", { level: 1, name: "Your account" })).toBeVisible();
	const foot = root.querySelector(".sidebar-foot-link");
	expect(foot?.getAttribute("aria-current")).toBe("page");
	expect(getComputedStyle(foot ?? root).borderInlineStartColor).not.toBe(
		getComputedStyle(root.querySelector(".sidebar-link") ?? root).borderInlineStartColor,
	);
	expect(
		Number(getComputedStyle(foot?.querySelector(".sidebar-foot-name") ?? root).fontWeight),
	).toBeGreaterThanOrEqual(700);
	// The list above it has no current page (Account is not in it).
	expect(root.querySelector('nav[aria-label="Switch page"] a[aria-current]')).toBeNull();
});

test("on Settings or a Manage page the foot has the current-section marks, but no aria-current", async () => {
	for (const path of ["/settings", "/aliases", "/cleanup", "/money-movements"]) {
		const root = await shell("admin", 1280, path);
		const foot = root.querySelector(".sidebar-foot-link");
		expect(foot?.getAttribute("aria-current"), path).toBeNull();
		expect(foot?.classList.contains("sidebar-foot-link--section"), path).toBe(true);
		await expect
			.element(page.getByRole("link", { name: /^Gomez Account and settings\s?, current section$/ }))
			.toBeVisible();
		expect(
			Number(getComputedStyle(foot?.querySelector(".sidebar-foot-name") ?? root).fontWeight),
			path,
		).toBeGreaterThanOrEqual(700);
		expect(root.querySelector('nav[aria-label="Switch page"] a[aria-current]'), path).toBeNull();
		root.remove();
	}
});

test("on an everyday page the foot has no current marks and the page link does", async () => {
	const root = await shell("member", 1280, "/ledger");
	const foot = root.querySelector(".sidebar-foot-link");
	expect(foot?.getAttribute("aria-current")).toBeNull();
	expect(foot?.classList.contains("sidebar-foot-link--section")).toBe(false);
	expect(root.querySelector('nav[aria-label="Switch page"] a[aria-current="page"]')?.textContent).toBe(
		"The Lynx Ledger",
	);
});

// ---------------------------------------------------------------------------------------------------------------
// The phone's panel

test("below 74rem the pages are behind the bottom bar's Menu tab: closed there is no navigation in the page", async () => {
	const root = await shell("admin", 390);
	const button = page.getByRole("button", { name: "Menu" });
	await expect.element(button).toBeVisible();
	const menu = root.querySelector("#tab-bar-menu");
	expect(menu?.textContent).toBe("Menu");
	expect(menu?.querySelector("svg path")?.getAttribute("d")).toBe("M4 7h16M4 12h16M4 17h16");
	expect(menu?.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	expect(menu?.getAttribute("aria-expanded")).toBe("false");
	expect(menu?.getAttribute("aria-haspopup")).toBe("dialog");
	expect(root.querySelector("nav[aria-label='Switch page']")).toBeNull();
	expect(root.querySelector("dialog")?.open).toBe(false);
});

test("pressing Menu opens a modal panel at the left edge: focus goes into it, the page behind is inert, the page does not scroll", async () => {
	const root = await shell("admin", 390);
	const menu = root.querySelector("#tab-bar-menu");
	const dialog = await openPanel(root);
	expect(dialog.matches(":modal")).toBe(true);
	expect(menu?.getAttribute("aria-expanded")).toBe("true");
	expect(dialog.getAttribute("aria-label")).toBe("Menu");
	// At the left edge, covering part of the page: a strip of the page stays at the right.
	const box = dialog.getBoundingClientRect();
	expect(box.left).toBe(0);
	expect(box.top).toBe(0);
	expect(box.height).toBe(window.innerHeight);
	expect(box.width).toBeGreaterThan(200);
	expect(box.width).toBeLessThan(document.documentElement.clientWidth - 40);
	// Focus is inside the panel.
	expect(dialog.contains(document.activeElement)).toBe(true);
	// The page behind cannot be reached: Tab stays in the panel (or leaves the page for the browser's own controls, where
	// nothing is focused) however often it is pressed, and never lands on the header, the page or the footer.
	for (let i = 0; i < 25; i++) {
		await userEvent.tab();
		const inPanel = dialog.contains(document.activeElement);
		const nowhere = document.activeElement === document.body || document.activeElement === null;
		expect(inPanel || nowhere, `Tab ${String(i)}`).toBe(true);
	}
	expect(document.elementFromPoint(box.right + 10, 300)).toBe(dialog);
	// No scrolling behind it.
	expect(getComputedStyle(document.documentElement).overflow).toBe("hidden");
});

test("the panel has no animation: it is drawn at once, and its styles carry no transition or animation", async () => {
	const root = await shell("admin", 390);
	const dialog = await openPanel(root);
	const style = getComputedStyle(dialog);
	expect(style.transitionDuration === "0s" || style.transitionDuration === "0s, 0s").toBe(true);
	expect(style.animationName).toBe("none");
});

test("Escape closes the panel and puts focus back on the Menu tab", async () => {
	const root = await shell("admin", 390);
	const dialog = await openPanel(root);
	await userEvent.keyboard("{Escape}");
	await expect.poll(() => dialog.open).toBe(false);
	await expect.poll(() => root.querySelector("nav[aria-label='Switch page']")).toBeNull();
	expect(document.activeElement).toBe(root.querySelector("#tab-bar-menu"));
	expect(root.querySelector("#tab-bar-menu")?.getAttribute("aria-expanded")).toBe("false");
	expect(getComputedStyle(document.documentElement).overflow).not.toBe("hidden");
});

test("the Close button closes the panel and focus goes back to the Menu tab", async () => {
	const root = await shell("admin", 390);
	const dialog = await openPanel(root);
	await page.getByRole("button", { name: "Close menu" }).click();
	await expect.poll(() => dialog.open).toBe(false);
	expect(document.activeElement).toBe(root.querySelector("#tab-bar-menu"));
});

test("a press on the page behind the panel (the dim strip at its right) closes it, and focus goes back to the Menu tab", async () => {
	const root = await shell("admin", 402);
	const dialog = await openPanel(root);
	const box = dialog.getBoundingClientRect();
	await page.getByRole("dialog", { name: "Menu" }).click({ position: { x: box.width + 20, y: 400 } });
	await expect.poll(() => dialog.open).toBe(false);
	expect(document.activeElement).toBe(root.querySelector("#tab-bar-menu"));
	// A press inside the panel does not close it.
	await openPanel(root);
	const body = root.querySelector(".site-panel-body");
	expect(body).not.toBeNull();
	// The panel body's own corner: padding, no link or button under it.
	if (body !== null) await page.elementLocator(body).click({ position: { x: 2, y: 2 } });
	expect(root.querySelector("dialog")?.open).toBe(true);
});

test("a press that starts inside the panel and ends on the page behind it (a text selection dragged out) does not close it", async () => {
	const root = await shell("admin", 402);
	const dialog = await openPanel(root);
	const inside = dialog.querySelector(".sidebar-link-label");
	expect(inside).not.toBeNull();
	// The browser reports such a drag as a click on the dialog itself (the common ancestor), after a pointerdown inside it.
	inside?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
	dialog.dispatchEvent(new MouseEvent("click", { bubbles: true }));
	await new Promise((resolve) => setTimeout(resolve, 100));
	expect(dialog.open).toBe(true);
	// A press that starts on the page behind it still closes it.
	dialog.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
	dialog.dispatchEvent(new MouseEvent("click", { bubbles: true }));
	await expect.poll(() => dialog.open).toBe(false);
});

test("picking a page closes the panel and goes there; focus lands on the page, not on the Menu tab", async () => {
	const root = await shell("admin", 390);
	const dialog = await openPanel(root);
	await page.getByRole("dialog", { name: "Menu" }).getByRole("link", { name: "Envelopes" }).click();
	await expect.poll(() => location.pathname).toBe("/envelopes");
	await expect.poll(() => dialog.open).toBe(false);
	await expect.element(page.getByRole("heading", { level: 1, name: "Envelopes" })).toBeVisible();
	await expect.poll(() => document.activeElement?.id).toBe("main");
});

test("the Account link is at the bottom of the panel, under the list, and is the panel's last stop", async () => {
	const root = await shell("admin", 390);
	const dialog = await openPanel(root);
	const foot = dialog.querySelector(".sidebar-foot-link");
	if (!(foot instanceof HTMLElement)) throw new Error("no foot link");
	expect(dialog.querySelector(".sidebar-foot")).toBe(
		dialog.querySelector(".site-panel-body")?.lastElementChild,
	);
	const nav = dialog.querySelector("nav[aria-label='Switch page']")?.getBoundingClientRect();
	expect(foot.getBoundingClientRect().top).toBeGreaterThan(nav?.bottom ?? 0);
	expect(dialog.querySelector("details, summary")).toBeNull();
	// One Escape closes the panel (there is no pop-up inside it to close first).
	foot.focus();
	await userEvent.keyboard("{Escape}");
	await expect.poll(() => dialog.open).toBe(false);
});

test("picking the Account link inside the panel closes it and opens the page, focus on the page", async () => {
	const root = await shell("member", 390);
	const dialog = await openPanel(root);
	await page.getByRole("link", { name: "Morticia Account and settings" }).click();
	await expect.poll(() => location.pathname).toBe("/account");
	await expect.poll(() => dialog.open).toBe(false);
	await expect.poll(() => document.activeElement?.id).toBe("main");
});

test("a panel left open when the window is widened closes and the column takes over", async () => {
	const root = await shell("admin", 390);
	await openPanel(root);
	await page.viewport(1280, 900);
	await expect.poll(() => root.querySelector("dialog")).toBeNull();
	await expect.poll(() => root.querySelector(".site-sidebar") !== null).toBe(true);
	expect(root.querySelectorAll("nav[aria-label='Switch page']")).toHaveLength(1);
	expect(getComputedStyle(document.documentElement).overflow).not.toBe("hidden");
});

// ---------------------------------------------------------------------------------------------------------------
// The width: one navigation at any size, the panel at large text

for (const [name, width, wide] of [
	["a phone", 390, false],
	["a tablet", 834, false],
	["just under 74rem", 1183, false],
	["74rem", 1184, true],
	["a laptop", 1280, true],
	["a large screen", 1920, true],
] as const) {
	test(`${name} (${String(width)}px): ${wide ? "the sidebar is a column beside the page" : "the Menu tab opens a panel"}, and only one navigation is ever in the page`, async () => {
		const root = await shell("admin", width);
		expect(root.querySelector(".site-sidebar") !== null).toBe(wide);
		expect(root.querySelector("#tab-bar-menu") !== null).toBe(!wide);
		if (!wide) await openPanel(root);
		expect(root.querySelectorAll('nav[aria-label="Switch page"]')).toHaveLength(1);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		if (wide) {
			const chrome = root.querySelector(".site-chrome")?.getBoundingClientRect();
			const main = root.querySelector("main")?.getBoundingClientRect();
			// A fixed width in rem (15rem = 240px), with the page beside it and nothing under it.
			expect(chrome?.width).toBe(240);
			expect(main?.left).toBeGreaterThanOrEqual(chrome?.right ?? 0);
			// The page keeps at least the 59rem it is laid out for.
			expect(main?.width).toBeGreaterThanOrEqual(59 * 16 - 1);
		}
	});
}

for (const size of ["150%", "200%", "300%"]) {
	test(`at ${size} text a desktop-wide window gets the panel, not a squeezed page`, async () => {
		document.documentElement.style.setProperty("font-size", size, "important");
		const root = await shell("admin", 1280);
		expect(root.querySelector(".site-sidebar")).toBeNull();
		expect(root.querySelector("#tab-bar-menu")).not.toBeNull();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		await openPanel(root);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		// Back to normal text: the column returns, live.
		await userEvent.keyboard("{Escape}");
		document.documentElement.style.removeProperty("font-size");
		await expect.poll(() => root.querySelector(".site-sidebar") !== null).toBe(true);
	});
}

test("the sidebar's own column and the page agree on 74rem: the CSS and the script switch at the same width", async () => {
	for (const width of [1183, 1184]) {
		const root = await shell("admin", width);
		const chrome = getComputedStyle(root.querySelector(".site-chrome") ?? root);
		const column = chrome.position === "sticky";
		expect(column, `${String(width)}px`).toBe(root.querySelector(".site-sidebar") !== null);
		root.remove();
	}
});

for (const [width, size] of [
	[320, "100%"],
	[402, "100%"],
	[320, "300%"],
	[402, "300%"],
	[1280, "100%"],
	[1280, "300%"],
] as const) {
	test(`no sideways scroll at ${String(width)}px and ${size} text, closed and with the panel open`, async () => {
		document.documentElement.style.setProperty("font-size", size, "important");
		const root = await shell("admin", width);
		const fits = (): void => {
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		};
		fits();
		if (root.querySelector("#tab-bar-menu") === null) return;
		const dialog = await openPanel(root);
		fits();
		for (const a of dialog.querySelectorAll("a, button")) {
			const r = a.getBoundingClientRect();
			expect(r.left).toBeGreaterThanOrEqual(0);
			expect(r.right).toBeLessThanOrEqual(dialog.getBoundingClientRect().right + 0.5);
		}
	});
}

// ---------------------------------------------------------------------------------------------------------------
// The skip link and the landmarks

test("the skip link is the first thing Tab reaches, at every width, and it moves focus to the main content", async () => {
	for (const width of [390, 1280]) {
		const root = await shell("member", width);
		(document.activeElement as HTMLElement | null)?.blur();
		await userEvent.tab();
		// The first real Tab of a page can be swallowed while the browser window takes focus: focus is still on the body, so
		// press again (from the top of the page, so it still has to land on the skip link and nowhere else).
		for (let tries = 0; tries < 3 && document.activeElement === document.body; tries += 1)
			await userEvent.tab();
		expect(document.activeElement?.textContent, `${String(width)}px`).toBe("Skip to main content");
		expect(document.activeElement?.getAttribute("href")).toBe("#main");
		await userEvent.keyboard("{Enter}");
		await expect.poll(() => location.hash).toBe("#main");
		expect(root.querySelector("main")?.id).toBe("main");
		root.remove();
		history.replaceState(null, "", location.pathname + location.search);
	}
});

test("the landmarks: one banner, one Switch page navigation, one Account navigation (the foot's one link), one main, and no heading in the navigation", async () => {
	const root = await shell("admin", 1280);
	expect(root.querySelectorAll("header")).toHaveLength(1);
	expect(root.querySelectorAll("main")).toHaveLength(1);
	expect(root.querySelectorAll('nav[aria-label="Switch page"]')).toHaveLength(1);
	expect(root.querySelectorAll('nav[aria-label="Account"]')).toHaveLength(1);
	expect(root.querySelectorAll('nav[aria-label="Account menu"]')).toHaveLength(0);
	expect(root.querySelector("nav h1, nav h2, nav h3, nav h4")).toBeNull();
	expect(root.querySelectorAll("h1")).toHaveLength(1);
	// The banner is the brand and the demo login; the pages are in the sidebar after it, before the page.
	const order = [...root.querySelectorAll("header, nav[aria-label], main, footer")].map(
		(el) => el.getAttribute("aria-label") ?? el.tagName.toLowerCase(),
	);
	expect(order).toEqual(["header", "Switch page", "Account", "main", "Help and emergency", "footer"]);
});
