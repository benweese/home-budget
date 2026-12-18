import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/recap/recap.css", import.meta.url), "utf8").replace(
	/\/\*[\s\S]*?\*\//g,
	"",
);

/** The declarations of the first rule whose selector list holds exactly `selector`. */
function body(selector: string, source = css): string {
	for (const m of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		if ((m[1] ?? "").split(",").some((sel) => sel.trim() === selector)) return m[2] ?? "";
	}
	return "";
}
const forced = css.slice(css.indexOf("@media (forced-colors: active)"));

describe("the Monthly recap page's styles", () => {
	it("every grid track can shrink (minmax(0, 1fr)), or large text pushes the page wider than the screen", () => {
		for (const selector of [".rc", ".rc-section"]) {
			expect(body(selector), selector).toContain("minmax(0, 1fr)");
		}
		expect(body(".rc-figures")).toContain("minmax(min(100%, 9rem), 1fr)");
		expect(body(".rc-filters")).toContain("minmax(min(100%, 16rem), 1fr)");
	});

	it("sizes are rem, never px (a media query would count 16px for 200% text)", () => {
		expect(css).not.toMatch(/font-size:\s*[\d.]+px/);
		expect(css).not.toMatch(/@media[^{]*\d+px/);
		expect(css).not.toMatch(/min-width:\s*[\d.]+px/);
	});

	it("long words and amounts wrap instead of pushing the page sideways", () => {
		expect(body(".rc-row-name")).toContain("overflow-wrap: anywhere");
		expect(body(".rc-row-amount")).toContain("overflow-wrap: anywhere");
		expect(body(".rc-row-note")).toContain("overflow-wrap: anywhere");
		expect(body(".rc-row-amount")).not.toContain("nowrap");
		expect(body(".rc-row")).toContain("flex-wrap: wrap");
	});

	it("is never in a fixed position, in an inline style or animated", () => {
		expect(css).not.toMatch(/position:\s*(fixed|sticky)/);
		expect(css).not.toMatch(/animation|transition|@keyframes/);
	});

	it("keeps its row edges in forced colours and under Increase Contrast", () => {
		expect(body(".rc-row", forced)).toContain("CanvasText");
		expect(css).toContain("@media (prefers-contrast: more)");
	});

	it("takes its colours from the tokens", () => {
		expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
	});
});
