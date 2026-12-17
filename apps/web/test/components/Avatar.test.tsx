import { AVATAR_COLOURS, AVATAR_KEYS } from "@home-budget/core";
import { PICTURE_PNG } from "@home-budget/mocks";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import "../../src/app.css";
import { Avatar, AvatarName } from "../../src/components/Avatar.tsx";
import { AvatarLooksContext } from "../../src/avatar-looks.ts";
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

test("every built-in icon draws something, in the colour of the person, at the same size, and each looks different", () => {
	const seen = new Set<string>();
	for (const key of AVATAR_KEYS) {
		const root = mount(<Avatar person={{ id: "x", name: "X", avatar: key, colour: "teal" }} />);
		const svg = svgOf(root);
		expect(svg.querySelectorAll("path, ellipse, circle").length).toBeGreaterThan(1);
		expect(svg.getBoundingClientRect().width).toBe(32);
		expect(svg.getAttribute("class")).toContain("hb-avatar--tone-2");
		seen.add(svg.innerHTML);
	}
	expect(seen.size).toBe(AVATAR_KEYS.length);
});

test("an original icon keeps its own colour when none is picked, and a picked colour wins", () => {
	const original = svgOf(mount(<Avatar person={{ id: "x", name: "X", avatar: "badge-4" }} />));
	expect(original.getAttribute("class")).toContain("hb-avatar--tone-4");
	const picked = svgOf(
		mount(<Avatar person={{ id: "x", name: "X", avatar: "badge-4", colour: "silver" }} />),
	);
	expect(picked.getAttribute("class")).toContain("hb-avatar--tone-8");
});

test("every palette colour puts the dark glyph on a colour that is 4.5:1 or better, so the icon is always readable", () => {
	for (const [index, colour] of AVATAR_COLOURS.entries()) {
		const root = mount(<Avatar person={{ id: "x", name: "Xavier", avatar: null, colour }} />);
		const disc = getComputedStyle(root.querySelector(".hb-avatar-disc") ?? root).fill;
		const text = getComputedStyle(root.querySelector(".hb-avatar-initials") ?? root).fill;
		expect(svgOf(root).getAttribute("class")).toContain(`hb-avatar--tone-${String(index + 1)}`);
		expect(contrast(text, disc), colour).toBeGreaterThanOrEqual(4.5);
	}
});

/** WCAG contrast of two `rgb(r, g, b)` strings. */
function contrast(a: string, b: string): number {
	const light = (rgb: string): number => {
		const [r = 0, g = 0, bl = 0] = (rgb.match(/\d+/g) ?? []).map((n) => {
			const v = Number(n) / 255;
			return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
	};
	const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
	return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

test("an uploaded picture is a round image with no alt text (decoration), the same size as the badge", () => {
	const root = mount(<AvatarName person={{ ...gomez, picture: PICTURE_PNG }} />);
	const img = root.querySelector("img");
	expect(img?.getAttribute("alt")).toBe("");
	expect(img?.getAttribute("src")).toBe(PICTURE_PNG);
	expect(img?.getAttribute("data-avatar")).toBe("picture");
	expect(root.querySelector("svg")).toBeNull();
	const box = img?.getBoundingClientRect();
	expect(box?.width).toBe(32);
	expect(box?.height).toBe(32);
	expect(getComputedStyle(img ?? root).borderRadius).toBe("50%");
	expect(root.textContent).toContain("Gomez");
});

test("the household's looks fill in the colour and picture of a person who doesn't carry them, and the person's own say wins", () => {
	const looks = {
		gomez: { colour: "green", picture: null },
		wednesday: { colour: null, picture: PICTURE_PNG },
	} as const;
	const inLooks = (person: AvatarPerson) =>
		mount(
			<AvatarLooksContext.Provider value={looks}>
				<Avatar person={person} />
			</AvatarLooksContext.Provider>,
		);
	expect(svgOf(inLooks(gomez)).getAttribute("class")).toContain("hb-avatar--tone-7");
	expect(inLooks(wednesday).querySelector("img")?.getAttribute("src")).toBe(PICTURE_PNG);
	// A person who says (even `null`) is not looked up: a preview of one choice shows exactly that choice.
	expect(svgOf(inLooks({ ...gomez, colour: "pink" })).getAttribute("class")).toContain("hb-avatar--tone-3");
	expect(inLooks({ ...wednesday, picture: null }).querySelector("img")).toBeNull();
	expect(svgOf(inLooks({ ...gomez, colour: null })).getAttribute("class")).toContain("hb-avatar--tone-1");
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
