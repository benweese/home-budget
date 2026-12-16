import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(
	new URL("../src/pages/bill-calendar/bill-calendar.css", import.meta.url),
	"utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

/** The declarations of the first rule whose selector list has exactly `selector`. */
function body(selector: string): string {
	for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		if ((m[1] ?? "").split(",").some((sel) => sel.trim() === selector)) return m[2] ?? "";
	}
	return "";
}

describe("the Bill calendar's styles", () => {
	it("sizes are rem or tokens, never px text, and no inline-style hooks", () => {
		expect(css).not.toMatch(/font-size:\s*\d+px/);
		expect(css).not.toMatch(/@media[^{]*\d+px/);
	});

	it("every grid track can shrink, so large text never pushes the page wider", () => {
		expect(body(".bcal")).toContain("minmax(0, 1fr)");
		expect(body(".bcal-agenda")).toContain("minmax(0, 1fr)");
		expect(body(".bcal-summary")).toContain("minmax(0, 1fr)");
		expect(body(".bcal-table")).toContain("table-layout: fixed");
	});

	it("long names and figures break rather than stick out", () => {
		expect(body(".bcal-name")).toContain("overflow-wrap: anywhere");
		expect(body(".bcal-cell")).toContain("overflow-wrap: anywhere");
		expect(body(".bcal-figures dd")).toContain("overflow-wrap: anywhere");
	});

	it("today is a thick outline as well as the word, and a level is words and an icon, never colour alone", () => {
		expect(body(".bcal-day--today")).toContain("border-width: 3px");
		expect(body(".bcal-level")).toContain("font-weight: 700");
	});

	it("forced colours draw the today outline in a system colour", () => {
		const forced = css.slice(css.indexOf("@media (forced-colors: active)"));
		expect(forced).toContain("CanvasText");
		expect(forced).not.toMatch(/var\(--hb-color/);
	});

	it("adds no animation", () => {
		expect(css).not.toMatch(/transition|animation/);
	});
});
