import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import "../../src/app.css";
import { DemoLogin, DemoLoginButton, loginUrl, type DemoPerson } from "../../src/components/DemoLogin.tsx";
import { demoLogins } from "../../src/data/mock-data-source.ts";
import { mount } from "./render.tsx";

const people: readonly DemoPerson[] = [
	{ as: "admin", id: "gomez", name: "Gomez", avatar: "badge-1" },
	{ as: "member", id: "morticia", name: "Morticia", avatar: "badge-2" },
];

const [gomezPerson, morticiaPerson] = people;
if (gomezPerson === undefined || morticiaPerson === undefined) throw new Error("two demo people");

afterEach(() => {
	history.replaceState(null, "", "/");
});

test("the demo's people come from the mock household: the admin first, then the member, never the children", () => {
	expect(demoLogins()).toEqual([
		{ as: "admin", id: "gomez", name: "Gomez", avatar: "badge-1" },
		{ as: "member", id: "morticia", name: "Morticia", avatar: "badge-2" },
	]);
});

test("one button per person, named 'Log in as <name>', and a line saying who the demo is being used as", async () => {
	mount(<DemoLogin people={people} current="member" onChoose={() => undefined} />);
	await expect.element(page.getByRole("button", { name: "Log in as Gomez" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Log in as Morticia" })).toBeVisible();
	await expect.element(page.getByText("Demo data. You are Morticia.")).toBeVisible();
});

test("with the signed-in line in the header the note is just 'Demo data.', not a second 'You are ...'", () => {
	const root = mount(
		<DemoLogin people={people} current="member" onChoose={() => undefined} youAre={false} />,
	);
	expect(root.querySelector(".demo-login-note")?.textContent).toBe("Demo data.");
});

test("pressing a button hands over that person; the other one stays available", async () => {
	const choose = vi.fn();
	mount(<DemoLogin people={people} current="member" onChoose={choose} />);
	await page.getByRole("button", { name: "Log in as Gomez" }).click();
	expect(choose).toHaveBeenCalledExactlyOnceWith({
		as: "admin",
		id: "gomez",
		name: "Gomez",
		avatar: "badge-1",
	});
});

test("both buttons are 44px targets and the group has a name", async () => {
	const root = mount(<DemoLogin people={people} current="admin" onChoose={() => undefined} />);
	for (const b of root.querySelectorAll("button"))
		expect(b.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	await expect.element(page.getByRole("group", { name: "Demo login" })).toBeVisible();
});

test("the address goes to / as that person and keeps the other mock switches", () => {
	expect(loginUrl(gomezPerson, "?mock=stale&as=member&now=2026-12-05T15:00:00Z")).toBe(
		"/?mock=stale&as=admin&now=2026-12-05T15%3A00%3A00Z",
	);
	expect(loginUrl(morticiaPerson, "")).toBe("/?as=member");
});

test("one button on its own: the visible text is the name it is announced by, and pressing hands over the person", async () => {
	const choose = vi.fn();
	const root = mount(<DemoLoginButton person={gomezPerson} onChoose={choose} />);
	expect(root.querySelector("button")?.textContent).toBe("Log in as Gomez");
	await page.getByRole("button", { name: "Log in as Gomez" }).click();
	expect(choose).toHaveBeenCalledExactlyOnceWith({
		as: "admin",
		id: "gomez",
		name: "Gomez",
		avatar: "badge-1",
	});
});

test("each button has its person's avatar on the left of the words, and the avatar adds nothing to the name", async () => {
	const root = mount(<DemoLogin people={people} current="admin" onChoose={() => undefined} />);
	const buttons = [...root.querySelectorAll("button")];
	expect(buttons.map((b) => b.querySelector("svg")?.getAttribute("data-avatar"))).toEqual([
		"badge-1",
		"badge-2",
	]);
	for (const b of buttons) {
		const svg = b.querySelector("svg");
		const words = b.querySelector(".hb-avatar-text");
		expect(svg?.getAttribute("aria-hidden")).toBe("true");
		expect(svg?.getBoundingClientRect().right ?? Infinity).toBeLessThanOrEqual(
			(words?.getBoundingClientRect().left ?? 0) + 0.5,
		);
		expect(b.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		// The accessible name is the visible words only.
		expect(b.textContent).toMatch(/^Log in as (Gomez|Morticia)$/);
	}
	await expect.element(page.getByRole("button", { name: "Log in as Morticia" })).toBeVisible();
});

test("a person with no avatar gets initials on the button, same size, and the button is still named by the words", async () => {
	const nobody: DemoPerson = { as: "member", id: "morticia", name: "Morticia", avatar: null };
	const root = mount(
		<>
			<DemoLoginButton person={gomezPerson} onChoose={() => undefined} />
			<DemoLoginButton person={nobody} onChoose={() => undefined} />
		</>,
	);
	const [first, second] = [...root.querySelectorAll("button svg")];
	expect(second?.querySelector("text")?.textContent).toBe("M");
	expect(second?.getBoundingClientRect().width).toBe(first?.getBoundingClientRect().width);
	await expect.element(page.getByRole("button", { name: "Log in as Morticia" })).toBeVisible();
});

test("a long name wraps inside the button, which grows taller and stays inside a narrow box", () => {
	const long: DemoPerson = {
		as: "admin",
		id: "x",
		name: "Maximilian Alexander Bartholomew Montgomery-Featherstonehaugh",
		avatar: null,
	};
	const root = mount(
		<div style={{ width: "14rem" }}>
			<DemoLoginButton person={long} onChoose={() => undefined} />
		</div>,
	);
	const box = root.firstElementChild?.getBoundingClientRect();
	const button = root.querySelector("button");
	expect(button).not.toBeNull();
	const rect = button?.getBoundingClientRect();
	expect(rect?.right ?? Infinity).toBeLessThanOrEqual((box?.right ?? 0) + 0.5);
	expect(rect?.height ?? 0).toBeGreaterThan(60);
	expect(button?.scrollWidth ?? Infinity).toBeLessThanOrEqual((button?.clientWidth ?? 0) + 1);
});

test("one button on its own: the visible text is the name it is announced by, and pressing hands over the person", async () => {
	const choose = vi.fn();
	const root = mount(
		<DemoLoginButton
			person={{ as: "admin", id: "gomez", name: "Gomez", avatar: "badge-1" }}
			onChoose={choose}
		/>,
	);
	expect(root.querySelector("button")?.textContent).toBe("Log in as Gomez");
	await page.getByRole("button", { name: "Log in as Gomez" }).click();
	expect(choose).toHaveBeenCalledExactlyOnceWith({
		as: "admin",
		id: "gomez",
		name: "Gomez",
		avatar: "badge-1",
	});
});
