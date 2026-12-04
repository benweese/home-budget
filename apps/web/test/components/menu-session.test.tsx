import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import type { DataSource } from "../../src/data/data-source.ts";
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
	await page.getByText("Switch page", { exact: true }).click();
	expect(menuTexts(root)).toEqual(["Dashboard", "Can I spend this?", "The Lynx Ledger"]);
	expect(root.querySelector(".signed-in")).toBeNull();
	await new Promise((resolve) => setTimeout(resolve, 100));
	expect(rejections).toEqual([]);
});

test("it asks again after a couple of seconds, and then the name, the role and Reconcile arrive", async () => {
	const root = await openShell("/spend");
	await expect.element(page.getByText(/^Couldn't load your name/)).toBeVisible();
	control.failing = false;
	await expect
		.poll(() => root.querySelector(".signed-in")?.textContent, { timeout: 6000 })
		.toBe("Signed in as Gomez");
	expect(root.querySelector(".site-person-note")).toBeNull();
	await page.getByText("Switch page", { exact: true }).click();
	expect(menuTexts(root)).toEqual([
		"Dashboard",
		"Can I spend this?",
		"The Lynx Ledger",
		"Reconcile",
		"Settings",
	]);
});

test("it asks again when the person goes to another page, without waiting", async () => {
	const root = await openShell("/spend");
	await expect.element(page.getByText(/^Couldn't load your name/)).toBeVisible();
	control.failing = false;
	navigate("/dashboard");
	await expect
		.poll(() => root.querySelector(".signed-in")?.textContent, { timeout: 1500 })
		.toBe("Signed in as Gomez");
});

test("once it works the session is not read again on every page change", async () => {
	control.failing = false;
	const root = await openShell("/spend");
	await expect.poll(() => root.querySelector(".signed-in") !== null).toBe(true);
	const before = control.calls;
	navigate("/dashboard");
	await expect.element(page.getByRole("button", { name: "Add charge" })).toBeVisible();
	// Only the dashboard's own read, not another session read from the shell.
	expect(control.calls - before).toBe(1);
});
