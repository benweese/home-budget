import { afterEach, beforeEach, expect, test } from "vitest";
import { render } from "preact";
import { page, userEvent } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import { SidebarNav } from "../../src/components/Sidebar.tsx";
import { navigate } from "../../src/router.ts";
import type { NavLink } from "../../src/route-match.ts";
import { sidebarStorageKey, type GroupStorage } from "../../src/sidebar-state.ts";
import { mount } from "./render.tsx";
import { linkTexts, openPanel, shown } from "./sidebar-helpers.ts";

beforeEach(() => {
	localStorage.clear();
});
afterEach(async () => {
	localStorage.clear();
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
	link("/dashboard", "Dashboard", { current: true }),
	link("/spend", "Can I spend this?"),
	link("/reconcile", "Reconcile", { group: "Manage" }),
	link("/aliases", "Aliases", { group: "Manage" }),
	link("/bob", "Ask Bob", { group: "Bob" }),
];
const memory = (initial: Record<string, string> = {}): GroupStorage & { data: Map<string, string> } => {
	const data = new Map(Object.entries(initial));
	return {
		data,
		getItem: (key) => data.get(key) ?? null,
		setItem: (key, value) => {
			data.set(key, value);
		},
	};
};
const summaryOf = (root: ParentNode, name: string): HTMLElement => {
	const found = [...root.querySelectorAll("summary")].find((s) => s.textContent.startsWith(name));
	if (!(found instanceof HTMLElement)) throw new Error(`no group ${name}`);
	return found;
};
const groupOf = (root: ParentNode, name: string): HTMLDetailsElement => {
	const details = summaryOf(root, name).closest("details");
	if (details === null) throw new Error("no details");
	return details;
};

// ---------------------------------------------------------------------------------------------------------------
// The groups

test("a first visit has every group open, and a group's name is a native summary button, not a heading", async () => {
	await page.viewport(1280, 900);
	const root = mount(<SidebarNav links={LINKS} personId="gomez" storage={memory()} />);
	expect([...root.querySelectorAll("details")].map((d) => d instanceof HTMLDetailsElement && d.open)).toEqual(
		[true, true, true],
	);
	expect([...root.querySelectorAll("summary")].map((s) => s.textContent)).toEqual(["Daily", "Manage", "Bob"]);
	expect(root.querySelectorAll("nav")).toHaveLength(1);
	expect(root.querySelector("nav")?.getAttribute("aria-label")).toBe("Switch page");
	expect(root.querySelector("h1, h2, h3, h4, h5, h6")).toBeNull();
	for (const summary of root.querySelectorAll("summary"))
		expect(summary.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	expect(linkTexts(root, "Switch page")).toEqual([
		"Dashboard",
		"Can I spend this?",
		"Reconcile",
		"Aliases",
		"Ask Bob",
	]);
});

test("pressing a group's name closes it (its pages leave the page and the tab order), and pressing again opens it", async () => {
	await page.viewport(1280, 900);
	const root = mount(<SidebarNav links={LINKS} personId="gomez" storage={memory()} />);
	const manage = summaryOf(root, "Manage");
	manage.click();
	await expect.poll(() => groupOf(root, "Manage").open).toBe(false);
	expect(shown(root.querySelector('a[href^="/reconcile"]'))).toBe(false);
	expect(linkTexts(root, "Switch page")).toEqual(["Dashboard", "Can I spend this?", "Ask Bob"]);
	manage.click();
	await expect.poll(() => groupOf(root, "Manage").open).toBe(true);
	await expect.poll(() => shown(root.querySelector('a[href^="/reconcile"]'))).toBe(true);
});

test("the keyboard opens and closes a group: Enter and Space on its name", async () => {
	await page.viewport(1280, 900);
	const root = mount(<SidebarNav links={LINKS} personId="gomez" storage={memory()} />);
	const daily = summaryOf(root, "Daily");
	daily.focus();
	await userEvent.keyboard("{Enter}");
	await expect.poll(() => groupOf(root, "Daily").open).toBe(false);
	await userEvent.keyboard(" ");
	await expect.poll(() => groupOf(root, "Daily").open).toBe(true);
	// A closed group is skipped by Tab.
	await userEvent.keyboard("{Enter}");
	await expect.poll(() => groupOf(root, "Daily").open).toBe(false);
	await userEvent.tab();
	expect(document.activeElement?.textContent).toBe("Manage");
});

test("each group is remembered per person: closed groups are kept, in the one key for that person, and nothing leaks to the other", async () => {
	await page.viewport(1280, 900);
	const storage = memory();
	const first = mount(<SidebarNav links={LINKS} personId="gomez" storage={storage} />);
	summaryOf(first, "Manage").click();
	await expect.poll(() => groupOf(first, "Manage").open).toBe(false);
	summaryOf(first, "Bob").click();
	await expect.poll(() => groupOf(first, "Bob").open).toBe(false);
	await expect
		.poll(() => [...storage.data.entries()])
		.toEqual([[sidebarStorageKey("gomez"), '{"closed":["Bob","Manage"]}']]);
	// The same person next visit: those two closed, Daily open.
	const again = mount(<SidebarNav links={LINKS} personId="gomez" storage={storage} />);
	expect(
		[...again.querySelectorAll("details")].map((d) => d instanceof HTMLDetailsElement && d.open),
	).toEqual([true, false, false]);
	// The other person on the same device: everything open, and their choice goes under their own key.
	const other = mount(<SidebarNav links={LINKS} personId="morticia" storage={storage} />);
	expect(
		[...other.querySelectorAll("details")].map((d) => d instanceof HTMLDetailsElement && d.open),
	).toEqual([true, true, true]);
	summaryOf(other, "Daily").click();
	await expect.poll(() => groupOf(other, "Daily").open).toBe(false);
	await expect.poll(() => storage.data.get(sidebarStorageKey("morticia"))).toBe('{"closed":["Daily"]}');
	expect(storage.data.get(sidebarStorageKey("gomez"))).toBe('{"closed":["Bob","Manage"]}');
	// Opening a group again is remembered too.
	summaryOf(first, "Manage").click();
	await expect.poll(() => storage.data.get(sidebarStorageKey("gomez"))).toBe('{"closed":["Bob"]}');
});

test("a person who is known a moment after the first drawing still gets their closed groups, not everything open", async () => {
	await page.viewport(1280, 900);
	const storage = memory();
	storage.data.set(sidebarStorageKey("gomez"), '{"closed":["Manage"]}');
	const root = mount(<SidebarNav links={LINKS} personId={undefined} storage={storage} />);
	expect(groupOf(root, "Manage").open).toBe(true);
	render(<SidebarNav links={LINKS} personId="gomez" storage={storage} />, root);
	await expect.poll(() => groupOf(root, "Manage").open).toBe(false);
	expect(groupOf(root, "Daily").open).toBe(true);
});

test("with no person (the session could not be read) a choice lasts the visit and is written nowhere", async () => {
	await page.viewport(1280, 900);
	const storage = memory();
	const root = mount(<SidebarNav links={LINKS} personId={undefined} storage={storage} />);
	summaryOf(root, "Manage").click();
	await expect.poll(() => groupOf(root, "Manage").open).toBe(false);
	await new Promise((resolve) => setTimeout(resolve, 50));
	expect(storage.data.size).toBe(0);
});

test("the gallery's startClosed draws the groups closed and writes nothing", async () => {
	await page.viewport(1280, 900);
	const storage = memory({ [sidebarStorageKey("gomez")]: '{"closed":["Daily"]}' });
	const root = mount(<SidebarNav links={LINKS} personId="gomez" storage={storage} startClosed={["Bob"]} />);
	expect([...root.querySelectorAll("details")].map((d) => d instanceof HTMLDetailsElement && d.open)).toEqual(
		[true, true, false],
	);
	summaryOf(root, "Manage").click();
	await expect.poll(() => groupOf(root, "Manage").open).toBe(false);
	await new Promise((resolve) => setTimeout(resolve, 50));
	expect(storage.data.get(sidebarStorageKey("gomez"))).toBe('{"closed":["Daily"]}');
});

test("a closed group that holds the page you are on says so in words and is underlined; an open one does not", async () => {
	await page.viewport(1280, 900);
	const here = LINKS.map((l) => ({ ...l, current: l.path === "/aliases" }));
	const root = mount(<SidebarNav links={here} personId="gomez" storage={memory()} />);
	expect(summaryOf(root, "Manage").getAttribute("data-here")).toBeNull();
	expect(summaryOf(root, "Manage").textContent).toBe("Manage");
	summaryOf(root, "Manage").click();
	await expect.poll(() => groupOf(root, "Manage").open).toBe(false);
	await expect.poll(() => summaryOf(root, "Manage").textContent).toBe("Manage, current section");
	const name = summaryOf(root, "Manage").querySelector(".sidebar-group-name");
	expect(getComputedStyle(name ?? root).textDecorationLine).toBe("underline");
	expect(getComputedStyle(name ?? root).textDecorationThickness).toBe("2px");
});

test("a group that has no page for this person is not drawn, and with no page at all there is no navigation", async () => {
	await page.viewport(1280, 900);
	const memberLinks = LINKS.filter((l) => l.group !== "Manage");
	const root = mount(<SidebarNav links={memberLinks} personId="morticia" storage={memory()} />);
	expect([...root.querySelectorAll("summary")].map((s) => s.textContent)).toEqual(["Daily", "Bob"]);
	const none = mount(<SidebarNav links={[]} personId="morticia" storage={memory()} />);
	expect(none.querySelector("nav")).toBeNull();
});

test("a desktop-only page is left out below 56rem and listed from it", async () => {
	const links = [link("/a", "A"), link("/wide", "Wide one", { desktopOnly: true })];
	await page.viewport(800, 900);
	const narrow = mount(<SidebarNav links={links} label="Switch page, narrow" storage={memory()} />);
	expect(linkTexts(narrow, "Switch page, narrow")).toEqual(["A"]);
	await page.viewport(1000, 900);
	await expect.poll(() => linkTexts(narrow, "Switch page, narrow")).toEqual(["A", "Wide one"]);
});

// ---------------------------------------------------------------------------------------------------------------
// The current page and the badge slot

test("the current page has aria-current, a bar and bold words; every other row has the same box with a clear bar", async () => {
	await page.viewport(1280, 900);
	const root = mount(<SidebarNav links={LINKS} personId="gomez" storage={memory()} />);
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
	link("/bob", "Ask Bob", { group: "Bob" }),
	// Made up: no page has a count yet. This is the slot the Inbox will use.
	link("/inbox", "Inbox", { group: "Bob", badge: { count: 3, words: "3 unread" } }),
	link("/inbox-big", "Big inbox", { group: "Bob", badge: { count: 120, words: "120 unread" } }),
];

test("a page with a count draws a badge after its name, and a screen reader hears the count with its words", async () => {
	await page.viewport(1280, 900);
	const root = mount(<SidebarNav links={WITH_BADGE} personId="gomez" storage={memory()} />);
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
	const root = mount(<SidebarNav links={WITH_BADGE} personId="gomez" storage={memory()} />);
	for (const a of root.querySelectorAll("a")) {
		expect(a.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		expect(a.getBoundingClientRect().right).toBeLessThanOrEqual(document.documentElement.clientWidth);
	}
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
});

// ---------------------------------------------------------------------------------------------------------------
// The shell: the demo's two people keep their own groups

async function shell(who: "admin" | "member", width = 1280): Promise<HTMLElement> {
	await page.viewport(width, 900);
	history.replaceState(null, "", `/spend?as=${who}`);
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByRole("button", { name: /^Logged in as / })).toBeVisible();
	// Where the sidebar is the permanent column its avatar menu is drawn from the session read, so it is the signal.
	if (root.querySelector(".site-sidebar") !== null)
		await expect.poll(() => root.querySelector(".site-account-summary") !== null).toBe(true);
	return root;
}

test("the demo's switch between Gomez and Morticia keeps a separate choice for each, under keys with their own ids", async () => {
	const root = await shell("member");
	// Morticia closes Daily.
	summaryOf(root, "Daily").click();
	await expect.poll(() => groupOf(root, "Daily").open).toBe(false);
	// Gomez (the admin) starts with everything open, and closes Manage.
	await page.getByRole("button", { name: "Logged in as Morticia" }).click();
	await expect.element(page.getByRole("button", { name: "Logged in as Gomez" })).toBeVisible();
	await expect.poll(() => root.querySelectorAll('nav[aria-label="Switch page"] details').length).toBe(3);
	expect(
		[...root.querySelectorAll('nav[aria-label="Switch page"] details')].map(
			(d) => d instanceof HTMLDetailsElement && d.open,
		),
	).toEqual([true, true, true]);
	summaryOf(root, "Manage").click();
	await expect.poll(() => groupOf(root, "Manage").open).toBe(false);
	// Back to Morticia: her Daily is still closed and she has no Manage; then Gomez again: Manage still closed, Daily open.
	await page.getByRole("button", { name: "Logged in as Gomez" }).click();
	await expect.element(page.getByRole("button", { name: "Logged in as Morticia" })).toBeVisible();
	await expect
		.poll(() =>
			[...root.querySelectorAll('nav[aria-label="Switch page"] details')].map(
				(d) => d instanceof HTMLDetailsElement && d.open,
			),
		)
		.toEqual([false, true]);
	await page.getByRole("button", { name: "Logged in as Morticia" }).click();
	await expect
		.poll(() =>
			[...root.querySelectorAll('nav[aria-label="Switch page"] details')].map(
				(d) => d instanceof HTMLDetailsElement && d.open,
			),
		)
		.toEqual([true, false, true]);
	const keys = Object.keys(localStorage)
		.filter((k) => k.startsWith("hb-sidebar-groups:"))
		.sort();
	expect(keys).toHaveLength(2);
	expect(keys.every((k) => /^hb-sidebar-groups:.+$/.test(k))).toBe(true);
	const values = keys.map((k) => localStorage.getItem(k)).sort();
	expect(values).toEqual(['{"closed":["Daily"]}', '{"closed":["Manage"]}']);
});

test("closed groups come back on the next visit of the same person (a new mount of the whole app)", async () => {
	const first = await shell("admin");
	summaryOf(first, "Manage").click();
	await expect.poll(() => groupOf(first, "Manage").open).toBe(false);
	const second = await shell("admin");
	expect(second).not.toBe(first);
	await expect
		.poll(() =>
			[...second.querySelectorAll('nav[aria-label="Switch page"] details')].map(
				(d) => d instanceof HTMLDetailsElement && d.open,
			),
		)
		.toEqual([true, false, true]);
});

// ---------------------------------------------------------------------------------------------------------------
// The phone's panel

test("below 74rem the pages are behind the header's Menu button: closed there is no navigation in the page", async () => {
	const root = await shell("admin", 390);
	const button = page.getByRole("button", { name: "Menu" });
	await expect.element(button).toBeVisible();
	const menu = root.querySelector(".site-menu-button");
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
	const menu = root.querySelector(".site-menu-button");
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

test("Escape closes the panel and puts focus back on the Menu button", async () => {
	const root = await shell("admin", 390);
	const dialog = await openPanel(root);
	await userEvent.keyboard("{Escape}");
	await expect.poll(() => dialog.open).toBe(false);
	await expect.poll(() => root.querySelector("nav[aria-label='Switch page']")).toBeNull();
	expect(document.activeElement).toBe(root.querySelector(".site-menu-button"));
	expect(root.querySelector(".site-menu-button")?.getAttribute("aria-expanded")).toBe("false");
	expect(getComputedStyle(document.documentElement).overflow).not.toBe("hidden");
});

test("the Close button closes the panel and focus goes back to the Menu button", async () => {
	const root = await shell("admin", 390);
	const dialog = await openPanel(root);
	await page.getByRole("button", { name: "Close menu" }).click();
	await expect.poll(() => dialog.open).toBe(false);
	expect(document.activeElement).toBe(root.querySelector(".site-menu-button"));
});

test("a press on the page behind the panel (the dim strip at its right) closes it, and focus goes back to the Menu button", async () => {
	const root = await shell("admin", 402);
	const dialog = await openPanel(root);
	const box = dialog.getBoundingClientRect();
	await page.getByRole("dialog", { name: "Menu" }).click({ position: { x: box.width + 20, y: 400 } });
	await expect.poll(() => dialog.open).toBe(false);
	expect(document.activeElement).toBe(root.querySelector(".site-menu-button"));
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
	const inside = dialog.querySelector(".sidebar-group-name");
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

test("picking a page closes the panel and goes there; focus lands on the page, not on the Menu button", async () => {
	const root = await shell("admin", 390);
	const dialog = await openPanel(root);
	await page.getByRole("link", { name: "Cards" }).click();
	await expect.poll(() => location.pathname).toBe("/cards");
	await expect.poll(() => dialog.open).toBe(false);
	await expect.element(page.getByRole("heading", { level: 1, name: "Cards" })).toBeVisible();
	await expect.poll(() => document.activeElement?.id).toBe("main");
});

test("the avatar menu is at the bottom of the panel; Escape closes it first, and a second Escape closes the panel", async () => {
	const root = await shell("admin", 390);
	const dialog = await openPanel(root);
	const summary = dialog.querySelector(".site-account-summary");
	if (!(summary instanceof HTMLElement)) throw new Error("no avatar button");
	expect(dialog.querySelector(".sidebar-foot")).toBe(
		dialog.querySelector(".site-panel-body")?.lastElementChild,
	);
	const nav = dialog.querySelector("nav[aria-label='Switch page']")?.getBoundingClientRect();
	expect(summary.getBoundingClientRect().top).toBeGreaterThan(nav?.bottom ?? 0);
	summary.focus();
	await userEvent.keyboard("{Enter}");
	await expect.poll(() => dialog.querySelector(".site-account-menu")?.hasAttribute("open")).toBe(true);
	await userEvent.keyboard("{Escape}");
	await expect.poll(() => dialog.querySelector(".site-account-menu")?.hasAttribute("open")).toBe(false);
	expect(dialog.open).toBe(true);
	expect(document.activeElement).toBe(summary);
	await userEvent.keyboard("{Escape}");
	await expect.poll(() => dialog.open).toBe(false);
});

test("picking Account from the avatar menu inside the panel closes both and opens the page", async () => {
	const root = await shell("member", 390);
	const dialog = await openPanel(root);
	dialog.querySelector<HTMLElement>(".site-account-summary")?.click();
	await page.getByRole("link", { name: "Account", exact: true }).click();
	await expect.poll(() => location.pathname).toBe("/account");
	await expect.poll(() => dialog.open).toBe(false);
});

test("the groups in the panel open, close and are remembered, as in the column", async () => {
	const root = await shell("admin", 390);
	let dialog = await openPanel(root);
	summaryOf(dialog, "Bob").click();
	await expect.poll(() => groupOf(dialog, "Bob").open).toBe(false);
	await userEvent.keyboard("{Escape}");
	await expect.poll(() => dialog.open).toBe(false);
	dialog = await openPanel(root);
	expect(groupOf(dialog, "Bob").open).toBe(false);
	expect(groupOf(dialog, "Daily").open).toBe(true);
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
	test(`${name} (${String(width)}px): ${wide ? "the sidebar is a column beside the page" : "the Menu button opens a panel"}, and only one navigation is ever in the page`, async () => {
		const root = await shell("admin", width);
		expect(root.querySelector(".site-sidebar") !== null).toBe(wide);
		expect(root.querySelector(".site-menu-button") !== null).toBe(!wide);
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
		expect(root.querySelector(".site-menu-button")).not.toBeNull();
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
		if (root.querySelector(".site-menu-button") === null) return;
		const dialog = await openPanel(root);
		fits();
		for (const a of dialog.querySelectorAll("a, summary, button")) {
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
		expect(document.activeElement?.textContent, `${String(width)}px`).toBe("Skip to main content");
		expect(document.activeElement?.getAttribute("href")).toBe("#main");
		await userEvent.keyboard("{Enter}");
		await expect.poll(() => location.hash).toBe("#main");
		expect(root.querySelector("main")?.id).toBe("main");
		root.remove();
		history.replaceState(null, "", location.pathname + location.search);
	}
});

test("the landmarks: one banner, one Switch page navigation, one Account menu, one main, and no heading in the navigation", async () => {
	const root = await shell("admin", 1280);
	expect(root.querySelectorAll("header")).toHaveLength(1);
	expect(root.querySelectorAll("main")).toHaveLength(1);
	expect(root.querySelectorAll('nav[aria-label="Switch page"]')).toHaveLength(1);
	expect(root.querySelectorAll('nav[aria-label="Account menu"]')).toHaveLength(1);
	expect(root.querySelector("nav h1, nav h2, nav h3, nav h4")).toBeNull();
	expect(root.querySelectorAll("h1")).toHaveLength(1);
	// The banner is the brand and the demo login; the pages are in the sidebar after it, before the page.
	const order = [...root.querySelectorAll("header, nav[aria-label], main, footer")].map(
		(el) => el.getAttribute("aria-label") ?? el.tagName.toLowerCase(),
	);
	expect(order).toEqual(["header", "Switch page", "Account menu", "main", "Help and emergency", "footer"]);
});
