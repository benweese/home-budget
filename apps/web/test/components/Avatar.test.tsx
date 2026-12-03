import { AVATAR_KEYS } from "@home-budget/core";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import "../../src/app.css";
import { Avatar, AvatarName } from "../../src/components/Avatar.tsx";
import { SignedIn } from "../../src/components/SignedIn.tsx";
import type { AvatarPerson } from "../../src/avatar-model.ts";
import { mount } from "./render.tsx";

const gomez: AvatarPerson = { id: "gomez", name: "Gomez", avatar: "badge-1" };
const wednesday: AvatarPerson = { id: "wednesday", name: "Wednesday Addams", avatar: null };

const svgOf = (root: HTMLElement): SVGSVGElement => {
	const svg = root.querySelector("svg");
	if (svg === null) throw new Error("no svg");
	return svg;
};

test("with an avatar: a round badge drawn inline, hidden from screen readers, name written beside it", async () => {
	const root = mount(<AvatarName person={gomez} />);
	const svg = svgOf(root);
	expect(svg.getAttribute("aria-hidden")).toBe("true");
	expect(svg.getAttribute("focusable")).toBe("false");
	expect(svg.getAttribute("data-avatar")).toBe("badge-1");
	expect(svg.querySelector("text")).toBeNull();
	expect(svg.querySelector("circle")).not.toBeNull();
	expect(root.querySelector("img")).toBeNull();
	// The badge has no accessible name of its own (decoration): the only name is the written one.
	expect(svg.getAttribute("aria-label")).toBeNull();
	expect(svg.querySelector("title")).toBeNull();
	await expect.element(page.getByText("Gomez")).toBeVisible();
});

test("initials only: the person's initials on a badge of the same size and a colour picked from their id", () => {
	const withKey = mount(<Avatar person={gomez} />);
	const initials = mount(<Avatar person={wednesday} />);
	const a = svgOf(withKey).getBoundingClientRect();
	const b = svgOf(initials).getBoundingClientRect();
	expect(b.width).toBe(a.width);
	expect(b.height).toBe(a.height);
	expect(a.width).toBe(32);
	expect(svgOf(initials).getAttribute("aria-hidden")).toBe("true");
	expect(svgOf(initials).getAttribute("data-avatar")).toBe("initials");
	expect(svgOf(initials).querySelector("text")?.textContent).toBe("WA");
	expect(svgOf(initials).getAttribute("class")).toMatch(/hb-avatar--tone-[1-6]/);
});

test("every built-in avatar draws something, in its own badge colour, at the same size", () => {
	const seen = new Set<string>();
	for (const [index, key] of AVATAR_KEYS.entries()) {
		const root = mount(<Avatar person={{ id: "x", name: "X", avatar: key }} />);
		const svg = svgOf(root);
		expect(svg.querySelectorAll("path").length).toBeGreaterThan(0);
		expect(svg.getBoundingClientRect().width).toBe(32);
		expect(svg.getAttribute("class")).toContain(`hb-avatar--tone-${String(index + 1)}`);
		seen.add(svg.innerHTML);
	}
	// Six different drawings.
	expect(seen.size).toBe(AVATAR_KEYS.length);
});

test("the badge colour is the token for that tone, and the glyph is the dark 'on brand' colour", () => {
	const root = mount(<Avatar person={{ id: "x", name: "X", avatar: "badge-2" }} />);
	const disc = getComputedStyle(root.querySelector(".hb-avatar-disc") ?? root);
	expect(disc.fill).toBe("rgb(92, 196, 196)");
	const glyph = getComputedStyle(root.querySelector(".hb-avatar-glyph") ?? root);
	expect(glyph.fill).toBe("rgb(22, 24, 29)");
});

test("a long name wraps beside the badge instead of being cut off, and nothing spills out of a narrow box", async () => {
	const long = {
		id: "x",
		name: "Maximilian Alexander Bartholomew Montgomery-Featherstonehaugh",
		avatar: null,
	};
	const root = mount(
		<div style={{ width: "12rem" }}>
			<AvatarName person={long} />
		</div>,
	);
	const box = root.firstElementChild?.getBoundingClientRect();
	const name = root.querySelector(".hb-avatar-name")?.getBoundingClientRect();
	const text = root.querySelector(".hb-avatar-text");
	expect(box).toBeDefined();
	expect(name).toBeDefined();
	if (box === undefined || name === undefined || text === null) return;
	expect(name.right).toBeLessThanOrEqual(box.right + 0.5);
	expect(text.scrollWidth).toBeLessThanOrEqual(text.clientWidth);
	// More than one line: it wrapped. The badge is still 32px.
	expect(text.getBoundingClientRect().height).toBeGreaterThan(30);
	expect(svgOf(root).getBoundingClientRect().width).toBe(32);
	await expect.element(page.getByText(long.name)).toBeVisible();
});

test("the badge grows with the text size (rem), so it stays in step with the words", () => {
	document.documentElement.style.fontSize = "200%";
	try {
		const root = mount(<Avatar person={gomez} />);
		expect(svgOf(root).getBoundingClientRect().width).toBe(64);
	} finally {
		document.documentElement.style.fontSize = "";
	}
});

test("no animation or transition on the badge", () => {
	const root = mount(<Avatar person={gomez} />);
	for (const el of root.querySelectorAll("svg, svg *")) {
		const style = getComputedStyle(el);
		expect(style.animationName).toBe("none");
		expect(parseFloat(style.transitionDuration)).toBe(0);
	}
});

test("the signed-in line writes the name after 'Signed in as', with the avatar or initials beside it", () => {
	const withKey = mount(<SignedIn person={gomez} />);
	expect(withKey.textContent).toBe("Signed in as Gomez");
	expect(withKey.querySelector("svg")?.getAttribute("data-avatar")).toBe("badge-1");
	const initials = mount(<SignedIn person={wednesday} />);
	// (the initials inside the hidden badge are part of the text content, not of what is read out)
	expect(initials.textContent).toBe("Signed in as WAWednesday Addams");
	expect(initials.querySelector(".hb-avatar-text")?.textContent).toBe("Wednesday Addams");
	expect(initials.querySelector("svg text")?.textContent).toBe("WA");
});

test("with `after` the written name comes first in the page's order and the avatar sits to its right", () => {
	const root = mount(
		<AvatarName person={gomez} after>
			{"Logged in as Gomez"}
		</AvatarName>,
	);
	const [first, second] = [...(root.querySelector(".hb-avatar-name")?.children ?? [])];
	expect(first?.className).toBe("hb-avatar-text");
	expect(second?.tagName.toLowerCase()).toBe("svg");
	expect(
		(second?.getBoundingClientRect().left ?? 0) >= (first?.getBoundingClientRect().right ?? Infinity) - 0.5,
	).toBe(true);
	// And by default the avatar comes first.
	const plain = mount(<AvatarName person={gomez} />);
	expect(plain.querySelector(".hb-avatar-name")?.firstElementChild?.tagName.toLowerCase()).toBe("svg");
});
