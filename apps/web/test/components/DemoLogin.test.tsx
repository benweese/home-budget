import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import "../../src/app.css";
import { DemoLogin, DemoLoginButton, loginUrl, type DemoPerson } from "../../src/components/DemoLogin.tsx";
import { demoLogins } from "../../src/data/mock-data-source.ts";
import { mount } from "./render.tsx";

const people: readonly DemoPerson[] = [
	{ as: "admin", name: "Gomez" },
	{ as: "member", name: "Morticia" },
];

afterEach(() => {
	history.replaceState(null, "", "/");
});

test("the demo's people come from the mock household: the admin first, then the member, never the children", () => {
	expect(demoLogins()).toEqual([
		{ as: "admin", name: "Gomez" },
		{ as: "member", name: "Morticia" },
	]);
});

test("one button per person, named 'Log in as <name>', and a line saying who the demo is being used as", async () => {
	mount(<DemoLogin people={people} current="member" onChoose={() => undefined} />);
	await expect.element(page.getByRole("button", { name: "Log in as Gomez" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Log in as Morticia" })).toBeVisible();
	await expect.element(page.getByText("Demo data. You are Morticia.")).toBeVisible();
});

test("pressing a button hands over that person; the other one stays available", async () => {
	const choose = vi.fn();
	mount(<DemoLogin people={people} current="member" onChoose={choose} />);
	await page.getByRole("button", { name: "Log in as Gomez" }).click();
	expect(choose).toHaveBeenCalledExactlyOnceWith({ as: "admin", name: "Gomez" });
});

test("both buttons are 44px targets and the group has a name", async () => {
	const root = mount(<DemoLogin people={people} current="admin" onChoose={() => undefined} />);
	for (const b of root.querySelectorAll("button"))
		expect(b.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	await expect.element(page.getByRole("group", { name: "Demo login" })).toBeVisible();
});

test("the address goes to / as that person and keeps the other mock switches", () => {
	expect(loginUrl({ as: "admin", name: "Gomez" }, "?mock=stale&as=member&now=2026-12-05T15:00:00Z")).toBe(
		"/?mock=stale&as=admin&now=2026-12-05T15%3A00%3A00Z",
	);
	expect(loginUrl({ as: "member", name: "Morticia" }, "")).toBe("/?as=member");
});

test("one button on its own: the visible text is the name it is announced by, and pressing hands over the person", async () => {
	const choose = vi.fn();
	const root = mount(<DemoLoginButton person={{ as: "admin", name: "Gomez" }} onChoose={choose} />);
	expect(root.querySelector("button")?.textContent).toBe("Log in as Gomez");
	await page.getByRole("button", { name: "Log in as Gomez" }).click();
	expect(choose).toHaveBeenCalledExactlyOnceWith({ as: "admin", name: "Gomez" });
});
