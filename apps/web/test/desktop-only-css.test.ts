import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The declarations of the first rule whose selector list is exactly `selector` (outside any @media). */
function body(source: string, selector: string): string {
	for (const m of source.matchAll(/([^{}]+)\{([^{}]*)\}/g))
		if ((m[1] ?? "").split(",").some((s) => s.trim() === selector)) return m[2] ?? "";
	return "";
}

describe("the desktop-only card", () => {
	it("is mobile first: the card shows and the page is display: none until 56rem", () => {
		expect(body(css, ".desktop-only-page")).toContain("display: none");
		expect(body(css, ".desktop-only-phone")).not.toContain("display: none");
		const wide = css.slice(css.indexOf("@media (min-width: 56rem)", css.indexOf(".desktop-only-links")));
		expect(body(wide, ".desktop-only-phone")).toContain("display: none");
		expect(body(wide, ".desktop-only-page")).toContain("display: block");
	});

	it("keeps a visible border in forced colours", () => {
		const forced = css.slice(
			css.indexOf("@media (forced-colors: active)", css.indexOf(".desktop-only-card")),
		);
		expect(body(forced, ".desktop-only-card")).toContain("CanvasText");
	});

	it("has no animation or transition anywhere in the shell's styles", () => {
		expect(css).not.toMatch(/\b(transition|animation|@keyframes)\b/);
	});

	it("the layout link spans the page grid", () => {
		expect(body(css, ".layout-link")).toContain("grid-column: 1 / -1");
	});
});

/** Every rule whose selector list has exactly `selector`, joined (a selector may have a rule more than once). */
function bodies(source: string, selector: string): string {
	return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
		.filter((m) => (m[1] ?? "").split(",").some((sel) => sel.trim() === selector))
		.map((m) => m[2] ?? "")
		.join("\n");
}

describe("the header grid and the Menu", () => {
	it("is a grid with two rows under 40rem (name and Menu, then the login) and one row from 40rem", () => {
		const header = bodies(css, ".site-header");
		expect(header).toContain("display: grid");
		expect(header).toContain('"title menu"');
		expect(header).toContain('"person person"');
		const wide = css.slice(css.indexOf("@media (min-width: 40rem)", css.indexOf(".site-header")));
		expect(body(wide, ".site-header")).toContain('"title menu . person"');
		expect(body(wide, ".site-header .site-person")).toContain("justify-self: end");
	});

	it("keeps every header track shrinkable, so nothing overlaps at 320px or at large text", () => {
		expect(bodies(css, ".site-header")).toContain("minmax(0, 1fr)");
		expect(body(css, ".site-nav")).toContain("min-width: 0");
	});

	it("has no second copy of the links to hide: the old row and the 56rem switch are gone", () => {
		expect(css).not.toContain(".site-nav-row");
		expect(body(css, ".site-nav-menu")).not.toContain("display: none");
	});

	it("opens the list under the button, right-aligned on a phone and left-aligned from 40rem", () => {
		expect(body(css, ".site-nav-list")).toContain("right: 0");
		const wide = css.slice(css.indexOf("@media (min-width: 40rem)", css.indexOf(".site-nav-list")));
		expect(body(wide, ".site-nav-list")).toContain("left: 0");
	});

	it("marks the current page with weight and an underline, not colour alone", () => {
		const current = body(css, '.site-nav-link[aria-current="page"]');
		expect(current).toContain("font-weight: 700");
		expect(current).toContain("underline");
	});
});
