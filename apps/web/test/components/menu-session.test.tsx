import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import type { DemoState } from "../../src/components/DemoLogin.tsx";
import type { DataSource } from "../../src/data/data-source.ts";
import { getDataSource } from "../../src/data/index.ts";
import { demoEpoch } from "../../src/demo-switch.ts";
import { navigate } from "../../src/router.ts";
import { mount, unmountAll } from "./render.tsx";

// The whole shell with a data source that can be made to fail, to see the menu when the session can't be read.
const control = vi.hoisted(() => ({ failing: true, calls: 0 }));
vi.mock("../../src/data/index.ts", async () => {
	const { createMockDataSource: make } = await import("../../src/data/mock-data-source.ts");
	let source: DataSource | undefined;
	return {
		MOCK_MODE: true,
		signOutFallback: () => Promise.resolve(undefined),
		getDataSource: (): Promise<DataSource> => {
			control.calls += 1;
			if (control.failing) return Promise.reject(new Error("no connection"));
			source ??= make({ as: "admin" });
			return Promise.resolve(source);
		},
	};
});

// The demo's login button reads the session on its own, and the real read loads the mock module first, so it can land late,
// even after its page is gone, and no test can say when. Here it answers at once from `control.failing`, like the real one
// (nothing while the session can't be read, the two people when it can), so its reads leave no trace in the count below and
// can't arrive in another test. The button itself (and its reload) is tested in DemoLogin.test.tsx.
vi.mock("../../src/data/demo.ts", () => ({
	demoState: () =>
		control.failing
			? Promise.reject(new Error("no connection"))
			: Promise.resolve({
					people: [
						{ id: "gomez", name: "Gomez", avatar: null, as: "admin" },
						{ id: "morticia", name: "Morticia", avatar: null, as: "member" },
					],
					current: "admin",
				} satisfies DemoState),
}));

const rejections: unknown[] = [];
const onRejection = (event: PromiseRejectionEvent): void => {
	rejections.push(event.reason);
};

// The first read builds the mock household and loads its module: do that before any timed wait, so a slow machine
// doesn't spend a test's waiting time on start-up work.
beforeAll(async () => {
	control.failing = false;
	await (await getDataSource()).session();
});

beforeEach(async () => {
	control.failing = true;
	control.calls = 0;
	rejections.length = 0;
	window.addEventListener("unhandledrejection", onRejection);
	await page.viewport(1280, 900);
});
afterEach(() => {
	window.removeEventListener("unhandledrejection", onRejection);
	// Take the page down first: going back to "/" with it still up would start reads of its own.
	unmountAll();
	history.replaceState(null, "", "/");
	navigate("/", { replace: true });
});

/** Every link of the sidebar: the flat page list, then the foot's one Account link. */
const menuTexts = (root: HTMLElement) =>
	[...root.querySelectorAll('nav[aria-label="Switch page"] a, .sidebar-foot a')].map((a) =>
		// The Dashboard link may carry the count of open flags (", 7 flags" for a screen reader, then the digits).
		a.textContent.replace(/, \d+ flags?\d+$/, ""),
	);

const PAGES = [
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
/** What the sidebar says once the session is read: the pages, and the foot naming the person (the role changes the Account page's lists, not the sidebar). */
const ADMIN_MENU = [...PAGES, "Gomez Account and settings"];
/** While it can't be read: the same pages and a plain Account link. */
const UNKNOWN_MENU = [...PAGES, "Account"];

async function openShell(path: string): Promise<HTMLElement> {
	history.replaceState(null, "", path);
	navigate(path, { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByRole("heading", { level: 1 })).toBeVisible();
	return root;
}

test("the session can't be read: the page opens, the foot is a plain Account link, a quiet line says why, nothing is thrown", async () => {
	const root = await openShell("/spend");
	await expect.element(page.getByText("Couldn't load your name. Some links may be missing.")).toBeVisible();
	await expect.poll(() => menuTexts(root).length).toBe(16);
	expect(menuTexts(root)).toEqual(UNKNOWN_MENU);
	expect(root.querySelector(".site-person button")).toBeNull();
	// A rejection nobody caught is reported at the end of the task that made it: one more turn of the event loop is enough.
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(rejections).toEqual([]);
});

test("it asks again after a couple of seconds, and then the name arrives in the foot", async () => {
	const root = await openShell("/spend");
	await expect.element(page.getByText(/^Couldn't load your name/)).toBeVisible();
	control.failing = false;
	// The quiet line goes only when the shell's own retry has worked (the 2 second timer: the wait is for that, not a guess).
	await expect.poll(() => menuTexts(root), { timeout: 6000 }).toEqual(ADMIN_MENU);
	expect(root.querySelector(".site-person-note")).toBeNull();
	// The login button, which read while the session was unreadable, reads again once the shell has its person.
	await expect
		.poll(() => root.querySelector(".site-person button")?.textContent)
		.toContain("Logged in as Gomez");
});

test("it asks again when the person goes to another page, without waiting", async () => {
	const root = await openShell("/spend");
	await expect.element(page.getByText(/^Couldn't load your name/)).toBeVisible();
	control.failing = false;
	navigate("/dashboard");
	// Well before the 2 second timer: only the page change can have asked again.
	await expect.poll(() => menuTexts(root), { timeout: 1500 }).toEqual(ADMIN_MENU);
	expect(root.querySelector(".site-person-note")).toBeNull();
});

test("once it works the session is not read again on every page change", async () => {
	control.failing = false;
	const root = await openShell("/spend");
	// The shell knows its role. Reads so far: the shell's and the page's, both made when they mounted, and the shell's one read of
	// the open flags (for the Dashboard link's count) and one of the reminders (for the Reminders link's count) once it knew the person.
	await expect.poll(() => menuTexts(root)).toEqual(ADMIN_MENU);
	await expect.poll(() => control.calls).toBe(4);
	const before = control.calls;
	navigate("/dashboard");
	await expect.element(page.getByRole("button", { name: "Add charge" })).toBeVisible();
	// Only the dashboard's own read, not another session read or another flags read from the shell.
	expect(control.calls - before).toBe(1);
});

test("after the demo's person switch the old role is not used while the new read runs or fails, and it asks again", async () => {
	control.failing = false;
	const root = await openShell("/spend");
	await expect.poll(() => menuTexts(root)).toEqual(ADMIN_MENU);
	// A switch whose re-read fails: the old admin's name must not stay in the foot.
	control.failing = true;
	demoEpoch.value += 1;
	await expect.element(page.getByText(/^Couldn't load your name/)).toBeVisible();
	expect(menuTexts(root)).toEqual(UNKNOWN_MENU);
	// The retry belongs to the new epoch: it asks again and the role arrives.
	control.failing = false;
	await expect.poll(() => menuTexts(root), { timeout: 6000 }).toEqual(ADMIN_MENU);
	expect(root.querySelector(".site-person-note")).toBeNull();
	// The login button, which read while the session was unreadable, reads again once the shell has its person.
	await expect
		.poll(() => root.querySelector(".site-person button")?.textContent)
		.toContain("Logged in as Gomez");
});
