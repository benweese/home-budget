import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import type { DataSource } from "../../src/data/data-source.ts";
import { demoEpoch } from "../../src/demo-switch.ts";
import { navigate } from "../../src/router.ts";
import { mount } from "./render.tsx";

// The whole shell with a data source that can be made to fail, to see the menu when the session can't be read.
const control = vi.hoisted(() => ({ failing: true, calls: 0 }));
vi.mock("../../src/data/index.ts", async () => {
	const { createMockDataSource: make } = await import("../../src/data/mock-data-source.ts");
	let source: DataSource | undefined;
	return {
		MOCK_MODE: true,
		getDataSource: (): Promise<DataSource> => {
			control.calls += 1;
			if (control.failing) return Promise.reject(new Error("no connection"));
			source ??= make({ as: "admin" });
			return Promise.resolve(source);
		},
	};
});

const rejections: unknown[] = [];
const onRejection = (event: PromiseRejectionEvent): void => {
	rejections.push(event.reason);
};

beforeEach(async () => {
	control.failing = true;
	control.calls = 0;
	rejections.length = 0;
	window.addEventListener("unhandledrejection", onRejection);
	await page.viewport(1280, 900);
});
afterEach(() => {
	window.removeEventListener("unhandledrejection", onRejection);
	history.replaceState(null, "", "/");
	navigate("/", { replace: true });
});

const menuTexts = (root: HTMLElement) =>
	[...root.querySelectorAll('nav[aria-label="Switch page"] .site-nav-list a')].map((a) => a.textContent);

async function openShell(path: string): Promise<HTMLElement> {
	history.replaceState(null, "", path);
	navigate(path, { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByRole("heading", { level: 1 })).toBeVisible();
	return root;
}

test("the session can't be read: the page opens, the menu has no Reconcile, a quiet line says why, nothing is thrown", async () => {
	const root = await openShell("/spend");
	await expect.element(page.getByText("Couldn't load your name. Some links may be missing.")).toBeVisible();
	await page.getByText("Menu", { exact: true }).click();
	expect(menuTexts(root)).toEqual(["Dashboard", "Can I spend this?", "The Lynx Ledger"]);
	expect(root.querySelector(".site-person button")).toBeNull();
	await new Promise((resolve) => setTimeout(resolve, 100));
	expect(rejections).toEqual([]);
});

test("it asks again after a couple of seconds, and then the name, the role and Reconcile arrive", async () => {
	const root = await openShell("/spend");
	await expect.element(page.getByText(/^Couldn't load your name/)).toBeVisible();
	control.failing = false;
	// The demo's login button can show its name a moment before the shell's own retry lands, so wait for the quiet
	// line to go as well: it clears when the session read arrives, which is what the menu below depends on.
	await expect
		.poll(
			() => [root.querySelector(".site-person button")?.textContent, root.querySelector(".site-person-note")],
			{ timeout: 6000 },
		)
		.toEqual(["Logged in as Gomez", null]);
	await page.getByText("Menu", { exact: true }).click();
	expect(menuTexts(root)).toEqual([
		"Dashboard",
		"Can I spend this?",
		"The Lynx Ledger",
		"Reconcile",
		"Aliases",
		"Settings",
	]);
});

test("it asks again when the person goes to another page, without waiting", async () => {
	const root = await openShell("/spend");
	await expect.element(page.getByText(/^Couldn't load your name/)).toBeVisible();
	control.failing = false;
	navigate("/dashboard");
	await expect
		.poll(() => root.querySelector(".site-person button")?.textContent, { timeout: 1500 })
		.toBe("Logged in as Gomez");
});

test("once it works the session is not read again on every page change", async () => {
	control.failing = false;
	const root = await openShell("/spend");
	await expect.poll(() => root.querySelector(".site-person button") !== null).toBe(true);
	const before = control.calls;
	navigate("/dashboard");
	await expect.element(page.getByRole("button", { name: "Add charge" })).toBeVisible();
	// Only the dashboard's own read, not another session read from the shell.
	expect(control.calls - before).toBe(1);
});

test("after the demo's person switch the old role is not used while the new read runs or fails, and it asks again", async () => {
	control.failing = false;
	const root = await openShell("/spend");
	await expect.poll(() => root.querySelector(".site-person button")?.textContent).toBe("Logged in as Gomez");
	await expect
		.poll(() => menuTexts(root))
		.toEqual(["Dashboard", "Can I spend this?", "The Lynx Ledger", "Reconcile", "Aliases", "Settings"]);
	// A switch whose re-read fails: the old admin must not keep the admin's menu.
	control.failing = true;
	demoEpoch.value += 1;
	await expect.element(page.getByText(/^Couldn't load your name/)).toBeVisible();
	expect(menuTexts(root)).toEqual(["Dashboard", "Can I spend this?", "The Lynx Ledger"]);
	// The retry belongs to the new epoch: it asks again and the role arrives.
	control.failing = false;
	await expect
		.poll(() => root.querySelector(".site-person button")?.textContent, { timeout: 6000 })
		.toBe("Logged in as Gomez");
	await expect
		.poll(() => menuTexts(root), { timeout: 6000 })
		.toEqual(["Dashboard", "Can I spend this?", "The Lynx Ledger", "Reconcile", "Aliases", "Settings"]);
});
