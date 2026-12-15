import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(
	new URL("../src/pages/year-review/year-review.css", import.meta.url),
	"utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

/** The declarations of the first rule whose selector list holds exactly `selector`. */
function body(selector: string, source = css): string {
	for (const m of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		if ((m[1] ?? "").split(",").some((sel) => sel.trim() === selector)) return m[2] ?? "";
	}
	return "";
}
const forced = css.slice(css.indexOf("@media (forced-colors: active)"));

describe("the Year in review page's styles", () => {
	it("every grid track can shrink (minmax(0, 1fr)), or large text pushes the page wider than the screen", () => {
		for (const selector of [".yr", ".yr-section", ".yr-cards"]) {
			expect(body(selector), selector).toMatch(/minmax\(0, 1fr\)|minmax\(min\(100%, 22rem\), 1fr\)/);
		}
		expect(body(".yr-figures")).toContain("minmax(min(100%, 9rem), 1fr)");
	});

	it("sizes are rem, never px (a media query would count 16px for 200% text)", () => {
		expect(css).not.toMatch(/font-size:\s*[\d.]+px/);
		expect(css).not.toMatch(/@media[^{]*\d+px/);
		expect(css).not.toMatch(/min-width:\s*[\d.]+px/);
	});

	it("long words and amounts wrap instead of pushing the page sideways", () => {
		expect(body(".yr-row-name")).toContain("overflow-wrap: anywhere");
		expect(body(".yr-row-amount")).toContain("overflow-wrap: anywhere");
		expect(body(".yr-row-amount")).not.toContain("nowrap");
		expect(body(".yr-row")).toContain("flex-wrap: wrap");
	});

	it("is never in a fixed position, in an inline style or animated", () => {
		expect(css).not.toMatch(/position:\s*(fixed|sticky)/);
		expect(css).not.toContain("style=");
		expect(css).not.toMatch(/animation|transition/);
	});

	it("keeps the edge of a row in forced colours and under Increase Contrast", () => {
		expect(forced).toContain(".yr-row");
		expect(body(".yr-row", forced)).toContain("CanvasText");
		expect(css).toContain("@media (prefers-contrast: more)");
		expect(css).toMatch(/prefers-contrast: more\)[\s\S]*border-color: var\(--hb-color-text\)/);
	});

	it("colours nothing by itself: an amount's colour is the money rule's", () => {
		expect(css).not.toMatch(/color:\s*var\(--hb-color-(bad|good)\)/);
	});
});
