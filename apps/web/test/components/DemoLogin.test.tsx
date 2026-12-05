import { render } from "preact";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../src/app.css";
import { DemoLogin, DemoLoginBar, type DemoPerson } from "../../src/components/DemoLogin.tsx";
import { demoLogins } from "../../src/data/mock-data-source.ts";
import { addressAs, demoEpoch, switchDemoTo } from "../../src/demo-switch.ts";
import { mount } from "./render.tsx";

const people: readonly DemoPerson[] = [
	{ as: "admin", id: "gomez", name: "Gomez", avatar: "badge-1" },
	{ as: "member", id: "morticia", name: "Morticia", avatar: "badge-2" },
];

const [gomezPerson, morticiaPerson] = people;
if (gomezPerson === undefined || morticiaPerson === undefined) throw new Error("two demo people");

afterEach(async () => {
	history.replaceState(null, "", "/");
	await page.viewport(414, 800);
});

test("the demo's people come from the mock household: the admin first, then the member, never the children", () => {
	expect(demoLogins()).toEqual([
		{ as: "admin", id: "gomez", name: "Gomez", avatar: "badge-1" },
		{ as: "member", id: "morticia", name: "Morticia", avatar: "badge-2" },
	]);
});

test("ONE button, 'Logged in as <name>' for whoever the demo is, never the other person in the same view", async () => {
	const root = mount(<DemoLogin people={people} current="admin" onChoose={() => undefined} />);
	expect(root.querySelectorAll("button")).toHaveLength(1);
	await expect.element(page.getByRole("button", { name: "Logged in as Gomez" })).toBeVisible();
	// Only the screen-reader hint names the other person.
	expect(root.querySelector("button")?.textContent).not.toContain("Morticia");
	expect(root.querySelector(".visually-hidden")?.textContent).toContain("Morticia");
	const member = mount(<DemoLogin people={people} current="member" onChoose={() => undefined} />);
	expect(member.querySelector("button")?.textContent).toBe("Logged in as Morticia");
});

test("the avatar comes AFTER the name, is decoration, and adds nothing to the button's name", async () => {
	const root = mount(<DemoLogin people={people} current="admin" onChoose={() => undefined} />);
	const button = root.querySelector("button");
	const svg = button?.querySelector("svg");
	const words = button?.querySelector(".hb-avatar-text");
	expect(svg?.getAttribute("data-avatar")).toBe("badge-1");
	expect(svg?.getAttribute("aria-hidden")).toBe("true");
	// In the page's order the written name is first, and on screen the badge sits to its right.
	expect(((words?.compareDocumentPosition(svg ?? root) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(
		true,
	);
	expect(svg?.getBoundingClientRect().left ?? 0).toBeGreaterThanOrEqual(
		(words?.getBoundingClientRect().right ?? Infinity) - 0.5,
	);
	expect(button?.textContent).toBe("Logged in as Gomez");
	expect(button?.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	await expect.element(page.getByRole("button", { name: "Logged in as Gomez" })).toBeVisible();
});

test("a screen-reader hint says who a press switches to, linked to the button", async () => {
	const root = mount(<DemoLogin people={people} current="admin" onChoose={() => undefined} />);
	const button = root.querySelector("button");
	const hint = root.ownerDocument.getElementById(button?.getAttribute("aria-describedby") ?? "");
	expect(hint?.textContent).toBe("Press to log in as Morticia instead.");
	expect(hint?.classList.contains("visually-hidden")).toBe(true);
	await expect
		.element(page.getByRole("button", { name: "Logged in as Gomez" }))
		.toHaveAccessibleDescription("Press to log in as Morticia instead.");
});

test("pressing hands over the OTHER person, and focus stays on the button", async () => {
	const choose = vi.fn();
	const root = mount(<DemoLogin people={people} current="admin" onChoose={choose} />);
	await page.getByRole("button", { name: "Logged in as Gomez" }).click();
	expect(choose).toHaveBeenCalledExactlyOnceWith({
		as: "member",
		id: "morticia",
		name: "Morticia",
		avatar: "badge-2",
	});
	expect(document.activeElement).toBe(root.querySelector("button"));
});

test("it flips back and forth: the words follow `current`, the hint names the other one each time, and the change is announced", async () => {
	const root = mount(<DemoLogin people={people} current="admin" onChoose={() => undefined} />);
	const status = () => root.querySelector("[role='status']")?.textContent;
	expect(status()).toBe("");
	// The parent flips `current` after the press, as the header does.
	const { render } = await import("preact");
	const press = async (current: "admin" | "member") => {
		await userEvent.click(root.querySelector("button") ?? root);
		render(<DemoLogin people={people} current={current} onChoose={() => undefined} />, root);
	};
	await press("member");
	await expect.poll(status).toBe("Now logged in as Morticia.");
	expect(root.querySelector("button")?.textContent).toBe("Logged in as Morticia");
	expect(
		root.ownerDocument.getElementById(root.querySelector("button")?.getAttribute("aria-describedby") ?? "")
			?.textContent,
	).toBe("Press to log in as Gomez instead.");
	await press("admin");
	await expect.poll(status).toBe("Now logged in as Gomez.");
	expect(root.querySelector("button")?.textContent).toBe("Logged in as Gomez");
});

test("nothing is announced until a press (the first render and a change from elsewhere stay quiet)", () => {
	const root = mount(<DemoLogin people={people} current="member" onChoose={() => undefined} />);
	expect(root.querySelector("[role='status']")?.textContent).toBe("");
});

test("a person with no avatar gets initials on the button, still named by the words", async () => {
	const nobody: DemoPerson = { as: "member", id: "morticia", name: "Morticia", avatar: null };
	const root = mount(
		<DemoLogin people={[gomezPerson, nobody]} current="member" onChoose={() => undefined} />,
	);
	expect(root.querySelector("button svg text")?.textContent).toBe("M");
	await expect.element(page.getByRole("button", { name: "Logged in as Morticia" })).toBeVisible();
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
			<DemoLogin people={[long, morticiaPerson]} current="admin" onChoose={() => undefined} />
		</div>,
	);
	const box = root.firstElementChild?.getBoundingClientRect();
	const button = root.querySelector("button");
	const rect = button?.getBoundingClientRect();
	expect(rect?.right ?? Infinity).toBeLessThanOrEqual((box?.right ?? 0) + 0.5);
	expect(rect?.height ?? 0).toBeGreaterThan(60);
	expect(button?.scrollWidth ?? Infinity).toBeLessThanOrEqual((button?.clientWidth ?? 0) + 1);
});

test("with only one person there is nothing to flip to: the words, no button", () => {
	const root = mount(<DemoLogin people={[gomezPerson]} current="admin" onChoose={() => undefined} />);
	expect(root.querySelector("button")).toBeNull();
	expect(root.textContent).toContain("Logged in as Gomez");
});

test("the address keeps the page and every other mock switch, and only swaps who the demo is", () => {
	expect(addressAs("admin", "/dashboard", "?mock=stale&as=member&now=2026-12-05T15:00:00Z")).toBe(
		"/dashboard?mock=stale&as=admin&now=2026-12-05T15%3A00%3A00Z",
	);
	expect(addressAs("member", "/spend", "")).toBe("/spend?as=member");
});

test("switching rewrites the address in place, with no new history entry and no reload, and bumps the epoch", () => {
	history.replaceState(null, "", "/spend?mock=over&as=member");
	const length = history.length;
	const before = demoEpoch.value;
	switchDemoTo("admin");
	expect(location.pathname + location.search).toBe("/spend?mock=over&as=admin");
	expect(history.length).toBe(length);
	expect(demoEpoch.value).toBe(before + 1);
});

test("the header's bar shows nothing until the people are known, then the button; a failed read shows nothing", async () => {
	const root = mount(<DemoLoginBar load={() => Promise.reject(new Error("no"))} />);
	await new Promise((resolve) => setTimeout(resolve, 50));
	expect(root.querySelector("button")).toBeNull();
	const ok = mount(<DemoLoginBar load={() => Promise.resolve({ people, current: "member" })} />);
	await expect.element(page.getByRole("button", { name: "Logged in as Morticia" })).toBeVisible();
	expect(ok.querySelectorAll("button")).toHaveLength(1);
});

test("the bar reads again after a switch and keeps the same button (so focus stays), now naming the other person", async () => {
	let current: "admin" | "member" = "admin";
	const load = vi.fn(() => Promise.resolve({ people, current }));
	const root = mount(<DemoLoginBar load={load} />);
	await expect.element(page.getByRole("button", { name: "Logged in as Gomez" })).toBeVisible();
	const button = root.querySelector("button");
	button?.focus();
	current = "member";
	switchDemoTo("member");
	await expect.element(page.getByRole("button", { name: "Logged in as Morticia" })).toBeVisible();
	expect(root.querySelector("button")).toBe(button);
	expect(document.activeElement).toBe(button);
	expect(load).toHaveBeenCalledTimes(2);
});

test("the bar reads again when the shell's own read of the session works (its reload key changes), so a first failed read heals", async () => {
	let works = false;
	const load = vi.fn(() =>
		works ? Promise.resolve({ people, current: "admin" as const }) : Promise.reject(new Error("no")),
	);
	const root = mount(<DemoLoginBar load={load} reloadKey={undefined} />);
	await expect.poll(() => load.mock.calls.length).toBe(1);
	expect(root.querySelector("button")).toBeNull();
	// The shell has its person now: the same bar is told so, and asks again.
	works = true;
	render(<DemoLoginBar load={load} reloadKey="gomez" />, root);
	await expect.element(page.getByRole("button", { name: "Logged in as Gomez" })).toBeVisible();
	expect(load).toHaveBeenCalledTimes(2);
});
