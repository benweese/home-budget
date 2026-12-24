import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import { AppLink } from "../../src/components/AppLink.tsx";
import { Icon } from "../../src/components/Icon.tsx";
import { LinkButton } from "../../src/components/LinkButton.tsx";
import { ReconcilePage } from "../../src/pages/reconcile/ReconcilePage.tsx";
import { navigate } from "../../src/router.ts";
import { DashboardRoute, ReconcileRoute } from "../../src/routes.tsx";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { DataSource } from "../../src/data/data-source.ts";
import { mount } from "./render.tsx";

afterEach(async () => {
	history.replaceState(null, "", "/");
	navigate("/", { replace: true });
	await page.viewport(414, 800);
});

// ---------------------------------------------------------------------------------------------------------------
// The shell

/** Opens the shell on the mock as `who` and waits for the demo login button. */
async function shell(who: "admin" | "member", width: number, height = 800): Promise<HTMLElement> {
	await page.viewport(width, height);
	history.replaceState(null, "", `/spend?as=${who}`);
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByRole("button", { name: /^Logged in as / })).toBeVisible();
	return root;
}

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

test("after a switch the foot follows the new person, and the Account page's Manage list appears for the admin and goes for the member", async () => {
	const root = await shell("member", 1280, 900);
	const bar = () =>
		[...root.querySelectorAll("nav[aria-label^='Switch page'] a")].map((a) =>
			// The Dashboard link may carry the count of open flags (", 7 flags" for a screen reader, then the digits).
			a.textContent.replace(/, \d+ flags?\d+$/, ""),
		);
	const foot = () => root.querySelector(".sidebar-foot-link")?.textContent;
	const SIX = [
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
	await expect.poll(foot).toBe("Morticia Account and settings");
	expect(bar()).toEqual(SIX);
	await page.getByRole("button", { name: "Logged in as Morticia" }).click();
	await expect.element(page.getByRole("button", { name: "Logged in as Gomez" })).toBeVisible();
	await expect.poll(foot).toBe("Gomez Account and settings");
	// The sidebar's list is the same for both people: the admin's pages are on the Account page.
	expect(bar()).toEqual(SIX);
	await page.getByRole("link", { name: "Gomez Account and settings" }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: "Manage" })).toBeVisible();
	await page.getByRole("button", { name: "Logged in as Gomez" }).click();
	await expect.element(page.getByRole("button", { name: "Logged in as Morticia" })).toBeVisible();
	await expect.poll(foot).toBe("Morticia Account and settings");
	expect(root.querySelector(".acct-links h2")?.textContent).toBe("Settings and help");
	expect(root.querySelector('.acct-links a[href^="/reconcile"]')).toBeNull();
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

test("/reconcile on a phone: the page's heading and Loading… while the role is read, then the page itself with Pull now", async () => {
	await page.viewport(390, 844);
	const { promise, resolve: answer } = deferred<DataSource>();
	const source = createMockDataSource({ as: "admin" });
	const root = mount(<ReconcileRoute load={() => promise} />);
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(root.querySelector(".desktop-only")).toBeNull();
	answer(source);
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Pull now", exact: true })).toBeVisible();
	expect(root.textContent).not.toContain("desktop only");
});

test("/reconcile on a phone when the role can't be read: it says so and has its own Try again", async () => {
	await page.viewport(390, 844);
	const load = flaky(1);
	const root = mount(<ReconcileRoute load={load} />);
	await expect.element(page.getByText("Couldn't load the page")).toBeVisible();
	const retry = page.getByRole("button", { name: "Try again" });
	await expect.element(retry).toBeVisible();
	expect(root.querySelector(".desktop-only")).toBeNull();
	await retry.click();
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
	expect(root.querySelector(".rec")).not.toBeNull();
});

test("/reconcile: the page is there at 800px and at 1000px alike (no 56rem cut-off)", async () => {
	await page.viewport(800, 900);
	const root = mount(<ReconcileRoute load={() => Promise.resolve(createMockDataSource({ as: "admin" }))} />);
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
	await page.viewport(1000, 900);
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
	expect(root.querySelector(".desktop-only")).toBeNull();
});

test("/reconcile on a phone, for someone else: 'This page is for the admin', and the page's data is never read", async () => {
	await page.viewport(390, 844);
	const { promise, resolve: answer } = deferred<DataSource>();
	const source = createMockDataSource();
	const read = vi.spyOn(source, "reconcileSnapshot");
	const root = mount(<ReconcileRoute load={() => promise} />);
	answer(source);
	await expect
		.element(page.getByRole("heading", { level: 1, name: "This page is for the admin" }))
		.toBeVisible();
	expect(root.textContent).not.toContain("Last run");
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
