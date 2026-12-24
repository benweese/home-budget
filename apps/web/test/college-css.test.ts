import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/college/college.css", import.meta.url), "utf8").replace(
	/\/\*[\s\S]*?\*\//g,
	"",
);

/** The declarations of the first rule whose selector list has exactly `selector`. */
function body(source: string, selector: string): string {
	for (const m of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		const selectors = (m[1] ?? "").split(",").map((sel) => sel.trim());
		if (selectors.includes(selector)) return m[2] ?? "";
	}
	return "";
}

describe("the College page's styles", () => {
	it("every grid track can shrink, so large text never pushes the page sideways", () => {
		expect(css).not.toMatch(/grid-template-columns:\s*1fr/);
		for (const selector of [".college", ".college-list", ".college-card", ".college-form", ".college-fields"])
			expect(body(css, selector), selector).toContain("minmax(0, 1fr)");
		expect(body(css, ".college-card")).toContain("min-width: 0");
	});

	it("long names and figures wrap instead of widening a card", () => {
		expect(body(css, ".college-name")).toContain("overflow-wrap: anywhere");
		expect(body(css, ".college-headline")).toContain("overflow-wrap: anywhere");
	});

	it("breakpoints are in rem, never px", () => {
		for (const m of css.matchAll(/@media\s*\(([^)]*)\)/g)) expect(m[1]).not.toMatch(/px/);
	});

	it("nothing animates or sits fixed", () => {
		expect(css).not.toMatch(/animation|transition|position:\s*(fixed|sticky)/);
	});
});
