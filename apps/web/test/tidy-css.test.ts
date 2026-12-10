import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/aliases/tidy.css", import.meta.url), "utf8").replace(
	/\/\*[\s\S]*?\*\//g,
	"",
);

/** The declarations of the first rule whose selector list holds exactly `selector`. */
function body(selector: string): string {
	for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		if ((m[1] ?? "").split(",").some((sel) => sel.trim() === selector)) return m[2] ?? "";
	}
	return "";
}

describe("the Tidy up with Bob sheet", () => {
	it("has no shadow, no animation and no inline-style tricks", () => {
		expect(css).not.toMatch(/box-shadow|transition|animation|!important/);
	});

	it("is one shrinkable column at every width, with no media query to widen it", () => {
		for (const selector of [".tidy", ".tidy-cards", ".tidy-card", ".tidy-block"]) {
			expect(body(selector), selector).toContain("grid-template-columns: minmax(0, 1fr)");
		}
		expect(css).not.toMatch(/@media/);
	});

	it("draws a group as an outlined box, never a table", () => {
		expect(body(".tidy-card")).toMatch(/border: 2px solid var\(--hb-color-border\)/);
		expect(css).not.toMatch(/display:\s*(table|inline-table)/);
	});

	it("breaks long names rather than scrolling, and keeps the focus ring on what script focuses", () => {
		expect(body(".tidy-members ul")).toContain("overflow-wrap: anywhere");
		expect(css).toMatch(/\.tidy-status:focus[^{]*\{[^}]*outline: var\(--hb-focus-width\)/);
	});

	it("pads a group's box by the page's gutter (never more than 3% of the width), so words keep their column at 300% text", () => {
		expect(body(".tidy-card")).toContain("padding: var(--hb-gutter-s, var(--hb-space-3))");
	});

	it("takes its colours and sizes from the tokens only", () => {
		expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(/);
	});
});
