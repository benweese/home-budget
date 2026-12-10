import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import { AppLink } from "../../src/components/AppLink.tsx";
import { Icon } from "../../src/components/Icon.tsx";
import { LinkButton } from "../../src/components/LinkButton.tsx";
import { SiteNav } from "../../src/components/SiteNav.tsx";
import { ReconcilePage } from "../../src/pages/reconcile/ReconcilePage.tsx";
import { navigate } from "../../src/router.ts";
import { DashboardRoute, ReconcileRoute } from "../../src/routes.tsx";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { DataSource } from "../../src/data/data-source.ts";
import { mount, unmountAll } from "./render.tsx";

afterEach(async () => {
	history.replaceState(null, "", "/");
	navigate("/", { replace: true });
	await page.viewport(414, 800);
});

const links = [
	{ path: "/dashboard", label: "Dashboard", current: true, desktopOnly: false },
	{ path: "/spend", label: "Can I spend this?", current: false, desktopOnly: false },
];

const shown = (el: Element | null): boolean =>
	el !== null && el.checkVisibility({ checkVisibilityCSS: true, contentVisibilityAuto: true });
const visibleLinks = (root: HTMLElement) =>
	[...root.querySelectorAll("nav[aria-label^='Switch page'] a")].filter(shown);
const menuButton = () => page.getByText("Menu", { exact: true });
const rect = (el: Element | null) => el?.getBoundingClientRect() ?? new DOMRect();

// ---------------------------------------------------------------------------------------------------------------
// Switch page: one menu at every width

for (const [name, width, height] of [
	["phone", 390, 844],
	["tablet under 56rem", 800, 900],
] as const) {
	test(`${name} width: one bordered Menu button (three lines and the word), the list closed, no row of links`, async () => {
		await page.viewport(width, height);
		const root = mount(<SiteNav links={links} />);
		await expect.element(page.getByRole("navigation", { name: "Switch page" })).toBeVisible();
		await expect.element(menuButton()).toBeVisible();
		const summary = root.querySelector("summary");
		expect(summary?.textContent).toBe("Menu");
		expect(summary?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
		expect(summary?.querySelector("svg path")?.getAttribute("d")).toBe("M4 7h16M4 12h16M4 17h16");
		expect(getComputedStyle(summary ?? root).borderTopWidth).not.toBe("0px");
		expect(rect(summary).height).toBeGreaterThanOrEqual(44);
		expect(root.querySelectorAll("details")).toHaveLength(1);
		expect(root.querySelector("details")?.open).toBe(false);
		// Closed: no link is on screen, and the page has the links only once (one list, never a row and a menu).
		expect(visibleLinks(root)).toEqual([]);
		expect(root.querySelectorAll("nav[aria-label^='Switch page'] a")).toHaveLength(2);
		expect(root.querySelector(".site-nav-row")).toBeNull();
	});

	test(`${name} width: pressing Menu opens the list; the current page is bold, underlined and aria-current`, async () => {
		await page.viewport(width, height);
		const root = mount(<SiteNav links={links} />);
		await menuButton().click();
		expect(root.querySelector("details")?.open).toBe(true);
		const open = visibleLinks(root);
		expect(open.map((a) => a.textContent)).toEqual(["Dashboard", "Can I spend this?"]);
		expect(open.map((a) => a.getAttribute("aria-current"))).toEqual(["page", null]);
		const [here, other] = open;
		// Not colour alone: weight and an underline.
		expect(getComputedStyle(here ?? root).fontWeight).toBe("700");
		expect(getComputedStyle(here ?? root).textDecorationLine).toBe("underline");
		expect(getComputedStyle(other ?? root).fontWeight).toBe("400");
		for (const a of open) expect(rect(a).height).toBeGreaterThanOrEqual(44);
		// Inside the viewport, under the button.
		const list = root.querySelector(".site-nav-list");
		expect(rect(list).top).toBeGreaterThanOrEqual(rect(root.querySelector("summary")).bottom);
		expect(rect(list).left).toBeGreaterThanOrEqual(0);
		expect(rect(list).right).toBeLessThanOrEqual(document.documentElement.clientWidth);
	});
}

test("in the header on a phone the open Menu list is a sheet under the whole header, between its gutters, wherever the button sits", async () => {
	for (const size of ["", "310%"]) {
		document.documentElement.style.fontSize = size;
		try {
			const root = await shell("admin", 390, 844);
			await menuButton().click();
			const header = rect(root.querySelector(".site-header"));
			const list = rect(root.querySelector(".site-nav-list"));
			expect(list.left).toBeGreaterThanOrEqual(0);
			expect(list.right).toBeLessThanOrEqual(document.documentElement.clientWidth);
			expect(list.top).toBeGreaterThanOrEqual(header.bottom - 1);
			expect(list.width).toBeGreaterThan(header.width - 48);
		} finally {
			document.documentElement.style.fontSize = "";
			unmountAll();
		}
	}
});

test("from 56rem the navigation is a menu bar: the links are showing, no Menu button, the page you are on bold and underlined", async () => {
	await page.viewport(1280, 900);
	const root = mount(<SiteNav links={links} />);
	await expect.element(page.getByRole("navigation", { name: "Switch page" })).toBeVisible();
	expect(root.querySelector("details")).toBeNull();
	expect(root.querySelector("summary")).toBeNull();
	expect(visibleLinks(root).map((a) => a.textContent)).toEqual(["Dashboard", "Can I spend this?"]);
	expect(root.querySelectorAll("nav[aria-label^='Switch page'] a")).toHaveLength(2);
	const [here, other] = visibleLinks(root);
	expect(here?.getAttribute("aria-current")).toBe("page");
	expect(other?.getAttribute("aria-current")).toBeNull();
	// Not colour alone: weight and a thick underline.
	expect(getComputedStyle(here ?? root).fontWeight).toBe("700");
	expect(getComputedStyle(here ?? root).textDecorationLine).toBe("underline");
	expect(getComputedStyle(other ?? root).fontWeight).toBe("400");
	for (const a of visibleLinks(root)) expect(rect(a).height).toBeGreaterThanOrEqual(44);
	// Side by side, in order.
	expect(rect(here ?? root).right).toBeLessThanOrEqual(rect(other ?? root).left);
	// Narrowed below 56rem it becomes the hamburger again, live.
	await page.viewport(800, 900);
	await expect.poll(() => root.querySelector("details") !== null).toBe(true);
	expect(root.querySelector(".site-menubar")).toBeNull();
});

test("the gallery can draw the hamburger at any width (forceMenu)", async () => {
	await page.viewport(1280, 900);
	const root = mount(<SiteNav links={links} forceMenu />);
	expect(root.querySelector("details")).not.toBeNull();
	expect(root.querySelector(".site-menubar")).toBeNull();
});

test("the list on its own (outside the header): right-aligned under the button on a phone, left-aligned from 40rem", async () => {
	await page.viewport(390, 844);
	const root = mount(
		<div style={{ display: "flex", justifyContent: "flex-end" }}>
			<SiteNav links={links} />
		</div>,
	);
	await menuButton().click();
	const summary = rect(root.querySelector("summary"));
	const list = rect(root.querySelector(".site-nav-list"));
	expect(Math.abs(list.right - summary.right)).toBeLessThanOrEqual(1);
	await page.viewport(900, 900);
	await expect
		.poll(() =>
			Math.abs(rect(root.querySelector(".site-nav-list")).left - rect(root.querySelector("summary")).left),
		)
		.toBeLessThanOrEqual(1);
});

test("the keyboard: Enter opens it, Escape closes it and returns to the button", async () => {
	await page.viewport(390, 844);
	const root = mount(<SiteNav links={links} />);
	const details = root.querySelector("details");
	const summary = root.querySelector("summary");
	summary?.focus();
	await userEvent.keyboard("{Enter}");
	expect(details?.open).toBe(true);
	await userEvent.tab();
	expect(document.activeElement?.textContent).toBe("Dashboard");
	await userEvent.keyboard("{Escape}");
	expect(details?.open).toBe(false);
	expect(document.activeElement).toBe(summary);
	// Space opens it too, and Escape from the button itself closes it.
	await userEvent.keyboard(" ");
	expect(details?.open).toBe(true);
	await userEvent.keyboard("{Escape}");
	expect(details?.open).toBe(false);
	expect(document.activeElement).toBe(summary);
});

test("tabbing out of the menu closes it", async () => {
	const root = mount(
		<>
			<SiteNav links={links} />
			<button type="button">After</button>
		</>,
	);
	const details = root.querySelector("details");
	root.querySelector("summary")?.focus();
	await userEvent.keyboard("{Enter}");
	await userEvent.tab();
	await userEvent.tab();
	await userEvent.tab();
	expect(document.activeElement?.textContent).toBe("After");
	expect(details?.open).toBe(false);
});

test("a press anywhere outside the menu closes it; a press inside it does not", async () => {
	const root = mount(
		<>
			<SiteNav links={links} />
			<p id="elsewhere" style={{ marginTop: "20rem" }}>
				Somewhere else on the page
			</p>
		</>,
	);
	const details = root.querySelector("details");
	await menuButton().click();
	expect(details?.open).toBe(true);
	root.querySelector(".site-nav-list")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
	expect(details?.open).toBe(true);
	await page.getByText("Somewhere else on the page").click();
	expect(details?.open).toBe(false);
});

test("a pointerdown outside closes the menu (iOS fires no click on plain text); one inside does not", async () => {
	const root = mount(
		<>
			<SiteNav links={links} />
			<p id="elsewhere">Somewhere else on the page</p>
		</>,
	);
	const details = root.querySelector("details");
	await menuButton().click();
	expect(details?.open).toBe(true);
	root.querySelector(".site-nav-list")?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
	expect(details?.open).toBe(true);
	root.querySelector("#elsewhere")?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
	expect(details?.open).toBe(false);
});

test("picking a page closes the menu, and goes there without a reload", async () => {
	await page.viewport(390, 844);
	history.replaceState(null, "", "/spend");
	const root = mount(<SiteNav links={links} />);
	const details = root.querySelector("details");
	await menuButton().click();
	await page.getByRole("link", { name: "Can I spend this?" }).click();
	expect(details?.open).toBe(false);
	expect(location.pathname).toBe("/spend");
});

test("a desktop-only page (Reconcile) is left out of the list below 56rem, and in it from 56rem, live as the screen changes", async () => {
	const withReconcile = [
		...links,
		{ path: "/reconcile", label: "Reconcile", current: false, desktopOnly: true },
	];
	await page.viewport(800, 900);
	const root = mount(<SiteNav links={withReconcile} />);
	await menuButton().click();
	expect(visibleLinks(root).map((a) => a.textContent)).toEqual(["Dashboard", "Can I spend this?"]);
	// Still one list, once, at each width.
	expect(root.querySelectorAll("nav[aria-label^='Switch page'] a")).toHaveLength(2);
	await page.viewport(1000, 900);
	await expect
		.poll(() => visibleLinks(root).map((a) => a.textContent))
		.toEqual(["Dashboard", "Can I spend this?", "Reconcile"]);
	expect(root.querySelectorAll("nav[aria-label^='Switch page'] a")).toHaveLength(3);
	await page.viewport(800, 900);
	await expect.poll(() => root.querySelectorAll("nav[aria-label^='Switch page'] a").length).toBe(2);
});

test("a menu with only desktop-only pages on a phone has nothing to offer, so no button", async () => {
	await page.viewport(390, 844);
	const root = mount(
		<SiteNav links={[{ path: "/reconcile", label: "Reconcile", current: false, desktopOnly: true }]} />,
	);
	expect(root.querySelector("nav")).toBeNull();
});

test("no links, no navigation", () => {
	const root = mount(<SiteNav links={[]} />);
	expect(root.querySelector("nav")).toBeNull();
});

test("the phone's hamburger lists the registry's pages and a Manage section, not Reconcile, the gallery, Account or Settings", async () => {
	await page.viewport(390, 844);
	history.replaceState(null, "", "/spend?as=admin");
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByRole("navigation", { name: "Switch page" })).toBeVisible();
	await menuButton().click();
	expect(visibleLinks(root).map((a) => a.textContent)).toEqual([
		"Dashboard",
		"Can I spend this?",
		"The Lynx Ledger",
		"Envelopes",
		"Savings plans",
		"Ask Bob",
		"Aliases",
		"Cards",
		"Recurring",
		"Money movements",
	]);
	expect(visibleLinks(root).map((a) => a.getAttribute("href"))).toEqual([
		"/dashboard?as=admin",
		"/spend?as=admin",
		"/ledger?as=admin",
		"/envelopes?as=admin",
		"/plans?as=admin",
		"/bob?as=admin",
		"/aliases?as=admin",
		"/cards?as=admin",
		"/recurring?as=admin",
		"/money-movements?as=admin",
	]);
	expect(visibleLinks(root).map((a) => a.getAttribute("aria-current"))).toEqual([
		null,
		"page",
		null,
		null,
		null,
		null,
		null,
		null,
		null,
		null,
	]);
});

test("Switch page: a click changes the page without a reload, keeps the query, closes the menu, and focus lands on main", async () => {
	await page.viewport(390, 844);
	history.replaceState(null, "", "/spend");
	navigate("/spend", { replace: true });
	const marker = vi.fn();
	window.addEventListener("beforeunload", marker);
	const root = mount(<App />);
	await menuButton().click();
	await page.getByRole("link", { name: "Dashboard" }).click();
	await expect.poll(() => location.pathname).toBe("/dashboard");
	await expect.poll(() => document.title).toBe("Dashboard – Budget Bob");
	expect(document.activeElement?.id).toBe("main");
	expect(root.querySelector("details")?.open).toBe(false);
	await menuButton().click();
	await expect.element(page.getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
	expect(marker).not.toHaveBeenCalled();
	window.removeEventListener("beforeunload", marker);
});

// ---------------------------------------------------------------------------------------------------------------
// The header grid

/** Opens the shell on the mock as `who` and waits for the demo login button. */
async function shell(who: "admin" | "member", width: number, height = 800): Promise<HTMLElement> {
	await page.viewport(width, height);
	history.replaceState(null, "", `/spend?as=${who}`);
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByRole("button", { name: /^Logged in as / })).toBeVisible();
	return root;
}
const intersects = (a: DOMRect, b: DOMRect): boolean =>
	a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;

test("wide screens (56rem and up): the name and the login and avatar on row one, the menu bar on its own row under them", async () => {
	const root = await shell("admin", 1000, 900);
	const name = rect(root.querySelector(".app-name"));
	const bar = rect(root.querySelector(".site-menubar"));
	const login = rect(root.querySelector(".site-person button"));
	const avatar = rect(root.querySelector(".site-account-summary"));
	expect(bar.top).toBeGreaterThanOrEqual(Math.max(name.bottom, login.bottom, avatar.bottom) - 1);
	expect(login.right).toBeLessThan(avatar.left);
	// The avatar button is at the right edge (the header's own padding is all that is left).
	expect(document.documentElement.clientWidth - avatar.right).toBeLessThanOrEqual(40);
	expect(intersects(login, avatar)).toBe(false);
});

test("very wide screens keep the same two rows: the menu bar under the name, the login and the avatar", async () => {
	const root = await shell("admin", 1600, 900);
	const name = rect(root.querySelector(".app-name"));
	const bar = rect(root.querySelector(".site-menubar"));
	const avatar = rect(root.querySelector(".site-account-summary"));
	expect(bar.top).toBeGreaterThanOrEqual(Math.max(name.bottom, avatar.bottom) - 1);
});

test("the page order follows the picture: on a phone the hamburger, the avatar, then the login; from 40rem the login before the avatar; the menu bar last", async () => {
	const orderAt = async (width: number): Promise<string[]> => {
		const root = await shell("admin", width, 900);
		await expect.poll(() => root.querySelector(".site-account") !== null).toBe(true);
		return [...root.querySelectorAll(".site-header > *")].map((el) => el.className.split(" ")[0] ?? "");
	};
	expect(await orderAt(390)).toEqual(["site-brand", "site-nav", "site-account", "site-person"]);
	unmountAll();
	expect(await orderAt(1280)).toEqual(["site-brand", "site-person", "site-account", "site-nav"]);
});

test("on a phone the avatar button draws the avatar and the name, and its accessible name says what it opens", async () => {
	await shell("member", 390, 844);
	await expect.poll(() => document.querySelector(".site-account-summary") !== null).toBe(true);
	const summary = document.querySelector(".site-account-summary");
	// The name is drawn (hidden from a screen reader so it is not read twice); the button's name is the
	// screen-reader-only text, which holds the drawn words ("label in name").
	const drawn = summary?.querySelector(".site-account-name");
	expect(drawn?.textContent).toBe("Morticia");
	expect(drawn?.getAttribute("aria-hidden")).toBe("true");
	expect(getComputedStyle(drawn ?? document.body).display).not.toBe("none");
	const named = summary?.querySelector(".visually-hidden");
	expect(getComputedStyle(named ?? document.body).display).not.toBe("none");
	expect(named?.textContent).toBe("Morticia, account menu");
	expect(document.body.textContent).not.toContain("Signed in as");
});

test("the avatar menu closes on Escape, tabbing out and a press outside, and only one menu is open at a time", async () => {
	const root = await shell("admin", 390, 844);
	const hamburger = root.querySelector(".site-nav details");
	const account = root.querySelector(".site-account details");
	if (!(hamburger instanceof HTMLDetailsElement) || !(account instanceof HTMLDetailsElement))
		throw new Error("menus missing");
	await expect.poll(() => root.querySelector(".site-account details") !== null).toBe(true);
	await menuButton().click();
	expect(hamburger.open).toBe(true);
	// Opening the avatar menu is a press outside the hamburger: it closes.
	const accountButton = account.querySelector("summary");
	if (!(accountButton instanceof HTMLElement)) throw new Error("no avatar button");
	accountButton.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
	accountButton.click();
	expect(account.open).toBe(true);
	expect(hamburger.open).toBe(false);
	// A press on the page outside the avatar menu closes it; one inside does not.
	account
		.querySelector(".site-account-list")
		?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
	expect(account.open).toBe(true);
	root.querySelector("main")?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
	expect(account.open).toBe(false);
	// Tabbing out of it closes it.
	const summary = account.querySelector("summary");
	if (!(summary instanceof HTMLElement)) throw new Error("no summary");
	summary.focus();
	await userEvent.keyboard("{Enter}");
	expect(account.open).toBe(true);
	await userEvent.tab();
	await userEvent.tab();
	await userEvent.tab();
	expect(account.open).toBe(false);
});

test("at 320px with large text the open avatar panel stays inside the screen", async () => {
	document.documentElement.style.fontSize = "200%";
	try {
		const root = await shell("admin", 320, 800);
		await expect.poll(() => root.querySelector(".site-account details") !== null).toBe(true);
		const button = root.querySelector(".site-account summary");
		if (!(button instanceof HTMLElement)) throw new Error("no avatar button");
		button.click();
		const panel = rect(root.querySelector(".site-account-panel"));
		expect(panel.width).toBeGreaterThan(0);
		expect(panel.left).toBeGreaterThanOrEqual(0);
		expect(panel.right).toBeLessThanOrEqual(document.documentElement.clientWidth);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	} finally {
		document.documentElement.style.fontSize = "";
	}
});

test("40rem to 56rem (a tablet): the name, the Menu button, then the login and the avatar, on one row", async () => {
	const root = await shell("admin", 800, 900);
	const name = rect(root.querySelector(".app-name"));
	const menu = rect(root.querySelector(".site-nav summary"));
	const login = rect(root.querySelector(".site-person button"));
	const avatar = rect(root.querySelector(".site-account-summary"));
	expect(name.right).toBeLessThanOrEqual(menu.left);
	expect(menu.right).toBeLessThan(login.left);
	expect(login.right).toBeLessThan(avatar.left);
	expect(Math.abs(name.top + name.height / 2 - (avatar.top + avatar.height / 2))).toBeLessThan(avatar.height);
});

for (const [label, width, fontSize] of [
	["390px", 390, ""],
	["320px", 320, ""],
	["320px with large text (200%)", 320, "200%"],
] as const) {
	test(`phones, ${label}: row one is the Menu and the avatar button, row two the mark and the name, row three the login`, async () => {
		document.documentElement.style.fontSize = fontSize;
		try {
			const root = await shell("admin", width, 844);
			const header = rect(root.querySelector(".site-header"));
			const mark = rect(root.querySelector(".site-brand-mark"));
			const name = rect(root.querySelector(".app-name"));
			const menu = rect(root.querySelector(".site-nav summary"));
			const avatar = rect(root.querySelector(".site-account-summary"));
			const login = rect(root.querySelector(".site-person button"));
			// Row one: the Menu at the left edge, the avatar at the right, on the same line.
			expect(Math.abs(menu.top - avatar.top)).toBeLessThan(2);
			expect(menu.right).toBeLessThanOrEqual(avatar.left);
			expect(menu.left).toBeLessThan(header.left + 40);
			expect(avatar.right).toBeGreaterThan(header.right - 40);
			expect(avatar.right).toBeLessThanOrEqual(header.right);
			// Row two: the mark and the name, under both buttons.
			expect(mark.top).toBeGreaterThanOrEqual(Math.max(menu.bottom, avatar.bottom) - 1);
			expect(name.top).toBeGreaterThanOrEqual(Math.max(menu.bottom, avatar.bottom) - 1);
			// Row three: the demo's login, full width, under the name.
			expect(login.top).toBeGreaterThanOrEqual(Math.max(mark.bottom, name.bottom) - 1);
			expect(login.width).toBeGreaterThan(header.width - 48);
			// 44px targets.
			for (const target of [menu, avatar, login]) expect(target.height).toBeGreaterThanOrEqual(44 - 0.5);
			expect(avatar.width).toBeGreaterThanOrEqual(44 - 0.5);
			// The avatar button has the name beside the picture, inside its own box, unless there is no room for both
			// (200% text at 320px): then only the avatar is drawn and the button's written name still says who.
			const drawn = rect(root.querySelector(".site-account-name"));
			if (fontSize === "200%") expect(drawn.width).toBe(0);
			else {
				expect(drawn.width).toBeGreaterThan(0);
				expect(drawn.left).toBeGreaterThanOrEqual(avatar.left);
				expect(drawn.right).toBeLessThanOrEqual(avatar.right);
			}
			for (const [i, a] of [mark, name, menu, avatar, login].entries())
				for (const b of [mark, name, menu, avatar, login].slice(i + 1))
					expect(intersects(a, b), `${label}: ${String(i)}`).toBe(false);
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		} finally {
			document.documentElement.style.fontSize = "";
		}
	});
}

for (const width of [320, 360, 390, 430]) {
	test(`at the largest text size (310%) the header never scrolls sideways at ${String(width)}px, and the avatar button wraps to its own row when it cannot share the Menu's`, async () => {
		document.documentElement.style.setProperty("font-size", "310%", "important");
		try {
			const root = await shell("admin", width, 800);
			const menu = rect(root.querySelector(".site-nav summary"));
			const avatar = rect(root.querySelector(".site-account-summary"));
			const clientWidth = document.documentElement.clientWidth;
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(clientWidth);
			expect(avatar.left).toBeGreaterThanOrEqual(0);
			expect(avatar.right).toBeLessThanOrEqual(clientWidth);
			expect(intersects(menu, avatar)).toBe(false);
			// Same row, or the avatar button on the row below: never the other way round.
			expect(avatar.top >= menu.bottom - 1 || Math.abs(avatar.top - menu.top) < 2).toBe(true);
		} finally {
			document.documentElement.style.removeProperty("font-size");
		}
	});
}

test("on a phone Tab goes Menu, avatar, the demo login, then the page, as drawn", async () => {
	await page.viewport(390, 844);
	history.replaceState(null, "", "/spend?as=member");
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect.poll(() => root.querySelector(".site-account-summary") !== null).toBe(true);
	const menu = root.querySelector(".site-nav summary");
	const avatar = root.querySelector(".site-account-summary");
	if (!(menu instanceof HTMLElement) || !(avatar instanceof HTMLElement)) throw new Error("buttons missing");
	menu.focus();
	await userEvent.tab();
	expect(document.activeElement).toBe(avatar);
	await userEvent.tab();
	// Past the header: the demo login (this is the demo build) is next, drawn under the title, then the page.
	expect(document.activeElement?.closest(".site-person")).not.toBeNull();
	await userEvent.tab();
	expect(document.activeElement?.closest(".site-header")).toBeNull();
});

for (const [label, width] of [
	["320px", 320],
	["390px", 390],
	["a tablet", 800],
] as const) {
	test(`nothing in the header overlaps, and the page does not scroll sideways, at ${label}`, async () => {
		const root = await shell("member", width, 800);
		await menuButton().click();
		const parts = [
			root.querySelector(".site-brand-mark"),
			root.querySelector(".app-name"),
			root.querySelector(".site-nav summary"),
			root.querySelector(".site-account-summary"),
			root.querySelector(".site-person button"),
		].map(rect);
		for (const [i, a] of parts.entries())
			for (const b of parts.slice(i + 1)) expect(intersects(a, b), `${label}: ${String(i)}`).toBe(false);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		const list = rect(root.querySelector(".site-nav-list"));
		expect(list.left).toBeGreaterThanOrEqual(0);
		expect(list.right).toBeLessThanOrEqual(document.documentElement.clientWidth);
	});
}

test("at 320px with large text the header still fits: nothing overlaps and nothing scrolls sideways", async () => {
	document.documentElement.style.fontSize = "200%";
	try {
		const root = await shell("admin", 320, 800);
		const mark = rect(root.querySelector(".site-brand-mark"));
		const name = rect(root.querySelector(".app-name"));
		const menu = rect(root.querySelector(".site-nav summary"));
		const avatar = rect(root.querySelector(".site-account-summary"));
		const login = rect(root.querySelector(".site-person button"));
		expect(intersects(mark, name)).toBe(false);
		expect(intersects(mark, menu)).toBe(false);
		expect(intersects(name, menu)).toBe(false);
		expect(intersects(menu, avatar)).toBe(false);
		expect(intersects(name, avatar)).toBe(false);
		expect(intersects(menu, login)).toBe(false);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	} finally {
		document.documentElement.style.fontSize = "";
	}
});

test("at 320px with large text the open Menu list stays inside the screen (its min width never beats the screen)", async () => {
	document.documentElement.style.fontSize = "200%";
	try {
		const root = await shell("admin", 320, 800);
		await menuButton().click();
		const list = rect(root.querySelector(".site-nav-list"));
		expect(list.width).toBeGreaterThan(0);
		expect(list.left).toBeGreaterThanOrEqual(0);
		expect(list.right).toBeLessThanOrEqual(document.documentElement.clientWidth);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	} finally {
		document.documentElement.style.fontSize = "";
	}
});

test("the demo login in the shell flips to the other person without a reload, and back; focus stays on it", async () => {
	history.replaceState(null, "", "/spend?as=member&mock=over");
	navigate("/spend", { replace: true });
	await page.viewport(390, 844);
	const marker = vi.fn();
	window.addEventListener("beforeunload", marker);
	const root = mount(<App />);
	const button = page.getByRole("button", { name: "Logged in as Morticia" });
	await expect.element(button).toBeVisible();
	await expect.element(button).toHaveAccessibleDescription("Press to log in as Gomez instead.");
	await button.click();
	await expect.element(page.getByRole("button", { name: "Logged in as Gomez" })).toBeVisible();
	expect(location.search).toBe("?as=admin&mock=over");
	expect(location.pathname).toBe("/spend");
	expect(document.activeElement?.textContent).toBe("Logged in as Gomez");
	await expect.poll(() => root.querySelector("[role='status']")?.textContent).toBe("Now logged in as Gomez.");
	// The page started over as the admin: there is no in-page link to the dashboard (the menu is the way).
	expect(root.textContent).not.toContain("Open the dashboard");
	await page.getByRole("button", { name: "Logged in as Gomez" }).click();
	await expect.element(page.getByRole("button", { name: "Logged in as Morticia" })).toBeVisible();
	expect(location.search).toBe("?as=member&mock=over");
	await expect
		.poll(() => root.querySelector("[role='status']")?.textContent)
		.toBe("Now logged in as Morticia.");
	expect(root.textContent).not.toContain("Open the dashboard");
	expect(marker).not.toHaveBeenCalled();
	window.removeEventListener("beforeunload", marker);
});

test("after a switch the menu follows the new person: Reconcile and the Manage pages appear for the admin, and go for the member; so does Settings under the avatar", async () => {
	const root = await shell("member", 1280, 900);
	const bar = () => [...root.querySelectorAll("nav[aria-label^='Switch page'] a")].map((a) => a.textContent);
	const account = () =>
		[...root.querySelectorAll("nav[aria-label='Account menu'] a")].map((a) => a.textContent);
	await expect.poll(account).toEqual(["Account"]);
	expect(bar()).toEqual([
		"Dashboard",
		"Can I spend this?",
		"The Lynx Ledger",
		"Envelopes",
		"Savings plans",
		"Ask Bob",
	]);
	await page.getByRole("button", { name: "Logged in as Morticia" }).click();
	await expect.element(page.getByRole("button", { name: "Logged in as Gomez" })).toBeVisible();
	await expect
		.poll(bar)
		.toEqual([
			"Dashboard",
			"Can I spend this?",
			"The Lynx Ledger",
			"Envelopes",
			"Savings plans",
			"Ask Bob",
			"Reconcile",
			"Aliases",
			"Cards",
			"Recurring",
			"Money movements",
		]);
	await expect.poll(account).toEqual(["Account", "Settings"]);
	await page.getByRole("button", { name: "Logged in as Gomez" }).click();
	await expect
		.poll(bar)
		.toEqual(["Dashboard", "Can I spend this?", "The Lynx Ledger", "Envelopes", "Savings plans", "Ask Bob"]);
	await expect.poll(account).toEqual(["Account"]);
});

// ---------------------------------------------------------------------------------------------------------------
// AppLink and LinkButton

test("a link with a modifier key or a middle click is left to the browser (new tab)", () => {
	const root = mount(<AppLink href="/dashboard">Go</AppLink>);
	const a = root.querySelector("a");
	// Records whether the app's handler took the click, then stops the browser from really following the link.
	const handled: boolean[] = [];
	root.addEventListener("click", (event) => {
		handled.push(event.defaultPrevented);
		event.preventDefault();
	});
	for (const init of [
		{ ctrlKey: true },
		{ metaKey: true },
		{ shiftKey: true },
		{ altKey: true },
		{ button: 1 },
	]) {
		a?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
	}
	a?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
	expect(handled).toEqual([false, false, false, false, false, true]);
});

test("an internal LinkButton is a link that looks like a button and navigates in the app", async () => {
	history.replaceState(null, "", "/x?as=admin");
	const root = mount(
		<LinkButton href="/dashboard" internal>
			Go
		</LinkButton>,
	);
	const a = root.querySelector("a");
	expect(a?.classList.contains("hb-link-button")).toBe(true);
	expect(a?.getAttribute("href")).toBe("/dashboard?as=admin");
	await page.getByRole("link", { name: "Go" }).click();
	expect(location.pathname).toBe("/dashboard");
});

test("an ordinary LinkButton stays a plain link", () => {
	const root = mount(<LinkButton href="sms:?&body=Hello">Text</LinkButton>);
	expect(root.querySelector("a")?.getAttribute("href")).toBe("sms:?&body=Hello");
});

test("the lock icon is decorative, like the others", () => {
	const root = mount(<Icon name="lock" />);
	expect(root.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
	expect(root.querySelector("path")?.getAttribute("d")).toContain("M6 11h12");
});

// ---------------------------------------------------------------------------------------------------------------
// The routes

const flaky = (times: number) => {
	const load = vi.fn<() => Promise<DataSource>>();
	for (let i = 0; i < times; i++) load.mockRejectedValueOnce(new Error("chunk failed"));
	load.mockResolvedValue(createMockDataSource({ as: "admin" }));
	return load;
};

test("the dashboard route: if the data source can't load it says so, with Try again, and recovers", async () => {
	const load = flaky(1);
	mount(<DashboardRoute load={load} />);
	await expect.element(page.getByText("Couldn't load the page")).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(page.getByRole("button", { name: "Add charge" })).toBeVisible();
	expect(load).toHaveBeenCalledTimes(2);
});

test("the dashboard route: Try again keeps focus (on the status box) while it loads", async () => {
	const load = flaky(2);
	mount(<DashboardRoute load={load} />);
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
	await expect.poll(() => document.activeElement?.classList.contains("load-status")).toBe(true);
});

test("/reconcile: the admin gets the page in the shell", async () => {
	await page.viewport(1280, 900);
	mount(<ReconcileRoute load={() => Promise.resolve(createMockDataSource({ as: "admin" }))} />);
	await expect.element(page.getByRole("heading", { level: 1, name: "Reconcile" })).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
	expect(document.body.textContent).not.toContain("Back to the dashboard");
});

test("/reconcile: anyone else gets a plain 'This page is for the admin', none of the page's data", async () => {
	const root = mount(<ReconcileRoute load={() => Promise.resolve(createMockDataSource())} />);
	await expect
		.element(page.getByRole("heading", { level: 1, name: "This page is for the admin" }))
		.toBeVisible();
	expect(root.textContent).not.toContain("Last run");
	expect(root.textContent).not.toContain("bank pulls");
});

test("/reconcile: loading and a failed session read say so, with Try again", async () => {
	await page.viewport(1280, 900);
	const load = flaky(1);
	mount(<ReconcileRoute load={load} />);
	await expect.element(page.getByText("Couldn't load the page")).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
});

/** A promise the test settles itself. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
	let resolve: (value: T) => void = () => undefined;
	const promise = new Promise<T>((r) => {
		resolve = r;
	});
	return { promise, resolve };
}

test("/reconcile on a phone: the desktop-only card is there while the role is still being read, never a Loading… line, with no links yet", async () => {
	await page.viewport(390, 844);
	const { promise, resolve: answer } = deferred<DataSource>();
	const source = createMockDataSource({ as: "admin" });
	const read = vi.spyOn(source, "reconcileSnapshot");
	const root = mount(<ReconcileRoute load={() => promise} />);
	await expect
		.element(page.getByRole("heading", { level: 2, name: "This screen is desktop only" }))
		.toBeVisible();
	const shown = (el: Element | null) => el?.checkVisibility({ checkVisibilityCSS: true }) === true;
	expect(root.querySelector(".load-status")).toBeNull();
	expect(root.textContent).not.toContain("Loading");
	expect([...root.querySelectorAll("h1")].filter((h) => shown(h)).map((h) => h.textContent)).toEqual([
		"Reconcile",
	]);
	// The admin's pages are not offered until the role is known (they are the admin's).
	expect(root.querySelectorAll(".desktop-only-card a")).toHaveLength(0);
	expect(root.querySelector(".desktop-only-card")?.textContent).not.toContain("You can use these pages");
	// The admin's session arrives: still the card (it never has links), and the page itself is never built or read.
	answer(source);
	await expect.poll(() => root.querySelector(".desktop-only-card")?.textContent).not.toContain("Try again");
	await expect
		.element(page.getByRole("heading", { level: 2, name: "This screen is desktop only" }))
		.toBeVisible();
	expect(root.querySelector(".rec")).toBeNull();
	expect(root.querySelector(".desktop-only-page")?.childElementCount).toBe(0);
	expect(read).not.toHaveBeenCalled();
});

test("/reconcile on a phone when the role can't be read: the card says so and has its own Try again", async () => {
	await page.viewport(390, 844);
	const load = flaky(1);
	const root = mount(<ReconcileRoute load={load} />);
	await expect.element(page.getByText("Couldn't load the page")).toBeVisible();
	const retry = page.getByRole("button", { name: "Try again" });
	await expect.element(retry).toBeVisible();
	expect(root.querySelector(".desktop-only-card button")).not.toBeNull();
	expect(root.querySelectorAll(".desktop-only-card a")).toHaveLength(0);
	await retry.click();
	// The admin's card: no Try again any more, and no links.
	await expect.poll(() => root.querySelector(".desktop-only-card button")).toBeNull();
	expect(root.querySelectorAll(".desktop-only-card a")).toHaveLength(0);
	expect(root.querySelector(".rec")).toBeNull();
});

test("/reconcile: the page is built when the screen is widened to 56rem, and not before", async () => {
	await page.viewport(800, 900);
	const root = mount(<ReconcileRoute load={() => Promise.resolve(createMockDataSource({ as: "admin" }))} />);
	await expect
		.element(page.getByRole("heading", { level: 2, name: "This screen is desktop only" }))
		.toBeVisible();
	expect(root.querySelector(".rec")).toBeNull();
	await page.viewport(1000, 900);
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
	await page.viewport(800, 900);
	await expect.poll(() => root.querySelector(".rec")).toBeNull();
});

test("/reconcile on a phone, for someone else: the card gives way to 'This page is for the admin', and the page's data is never read", async () => {
	await page.viewport(390, 844);
	const { promise, resolve: answer } = deferred<DataSource>();
	const source = createMockDataSource();
	const read = vi.spyOn(source, "reconcileSnapshot");
	const root = mount(<ReconcileRoute load={() => promise} />);
	await expect
		.element(page.getByRole("heading", { level: 2, name: "This screen is desktop only" }))
		.toBeVisible();
	answer(source);
	await expect
		.element(page.getByRole("heading", { level: 1, name: "This page is for the admin" }))
		.toBeVisible();
	expect(root.textContent).not.toContain("This screen is desktop only");
	expect(read).not.toHaveBeenCalled();
});

test("/reconcile on a wide screen while loading: the page's heading and Loading…, not the card", async () => {
	await page.viewport(1280, 900);
	const root = mount(<ReconcileRoute load={() => new Promise<DataSource>(() => undefined)} />);
	await expect.element(page.getByText("Loading…")).toBeVisible();
	const shown = (el: Element | null) => el?.checkVisibility({ checkVisibilityCSS: true }) === true;
	expect(shown(root.querySelector(".desktop-only-card"))).toBe(false);
	expect([...root.querySelectorAll("h1")].filter((h) => shown(h)).map((h) => h.textContent)).toEqual([
		"Reconcile",
	]);
});

test("the Reconcile page has no links of its own: not for a member, not for the admin (the menu is the way)", async () => {
	history.replaceState(null, "", "/reconcile?as=admin&mock=stale");
	const admin = mount(<ReconcilePage role="admin" source={createMockDataSource({ as: "admin" })} />);
	await expect.element(page.getByRole("heading", { level: 1, name: "Reconcile" })).toBeVisible();
	expect(admin.querySelectorAll("a")).toHaveLength(0);
	history.replaceState(null, "", "/reconcile?mock=stale");
	const member = mount(<ReconcilePage role="member" source={createMockDataSource()} />);
	expect(member.querySelector("h1")?.textContent).toBe("This page is for the admin");
	expect(member.querySelectorAll("a")).toHaveLength(0);
});

test("the Reconcile page component renders per role", () => {
	const admin = mount(<ReconcilePage role="admin" source={createMockDataSource({ as: "admin" })} />);
	expect(admin.querySelector("h1")?.textContent).toBe("Reconcile");
	const member = mount(<ReconcilePage role="member" source={createMockDataSource()} />);
	expect(member.querySelector("h1")?.textContent).toBe("This page is for the admin");
});
