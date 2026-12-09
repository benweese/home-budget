import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { SectionIndex } from "../../src/components/SectionIndex.tsx";
import { mount } from "./render.tsx";

const ITEMS = [
	{ id: "s-short", label: "Go" },
	{ id: "s-one", label: "One" },
	{ id: "s-two", label: "Two" },
	{ id: "s-three", label: "Three" },
];

test("a native nav named by its visible words, with one real link per section pointing at its id", async () => {
	await page.viewport(390, 800);
	const root = mount(<SectionIndex heading="Jump to" items={ITEMS} onPick={() => {}} />);
	const nav = root.querySelector("nav");
	expect(nav?.getAttribute("aria-labelledby")).toBeTruthy();
	expect(nav?.textContent).toContain("Jump to");
	expect([...root.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual([
		"#s-short",
		"#s-one",
		"#s-two",
		"#s-three",
	]);
	await expect.element(page.getByRole("navigation", { name: "Jump to" })).toBeVisible();
});

test("pressing a link hands its section to the page and does not follow the hash", async () => {
	const picked = vi.fn();
	await page.viewport(390, 800);
	const root = mount(<SectionIndex heading="Jump to" items={ITEMS} onPick={picked} />);
	const before = location.hash;
	await page.getByRole("link", { name: "Two" }).click();
	expect(picked).toHaveBeenCalledExactlyOnceWith("s-two");
	expect(location.hash).toBe(before);
	expect(root.querySelectorAll("li")).toHaveLength(4);
});

test("a phone shows the links in a wrapping row, a wide screen as a column; each link is a 44px target", async () => {
	for (const [width, column] of [
		[390, false],
		[1280, true],
	] as const) {
		await page.viewport(width, 800);
		const root = mount(<SectionIndex heading="Jump to" items={ITEMS} onPick={() => {}} />);
		const boxes = [...root.querySelectorAll("a")].map((a) => a.getBoundingClientRect());
		for (const box of boxes) {
			expect(box.height).toBeGreaterThanOrEqual(44);
			expect(box.width).toBeGreaterThanOrEqual(44);
		}
		const first = boxes[1];
		const second = boxes[2];
		if (first === undefined || second === undefined) throw new Error("no links");
		if (column) expect(second.top).toBeGreaterThanOrEqual(first.bottom - 1);
		else expect(Math.abs(second.top - first.top)).toBeLessThan(2);
		root.remove();
	}
});

test("no animation or transition, and nothing but the outline for depth", async () => {
	await page.viewport(1280, 800);
	const root = mount(<SectionIndex heading="Jump to" items={ITEMS} onPick={() => {}} />);
	for (const el of root.querySelectorAll("*")) {
		const style = getComputedStyle(el);
		expect(style.animationName).toBe("none");
		expect(parseFloat(style.transitionDuration)).toBe(0);
		expect(style.boxShadow).toBe("none");
	}
});

test("row: the links stay a wrapping row on a wide screen too (a page with one narrow column)", async () => {
	await page.viewport(1280, 800);
	const root = mount(<SectionIndex heading="Jump to" items={ITEMS} onPick={() => {}} row />);
	const boxes = [...root.querySelectorAll("a")].map((a) => a.getBoundingClientRect());
	const first = boxes[0];
	const second = boxes[1];
	if (first === undefined || second === undefined) throw new Error("no links");
	expect(Math.abs(second.top - first.top)).toBeLessThan(2);
	expect(getComputedStyle(root.querySelector("ul") ?? root).borderInlineStartWidth).toBe("0px");
});
