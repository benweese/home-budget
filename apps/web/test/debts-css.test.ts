import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/debts/debts.css", import.meta.url), "utf8").replace(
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

describe("the Debts page's styles", () => {
	it("every grid track can shrink, so large text never pushes the page sideways", () => {
		expect(css).not.toMatch(/grid-template-columns:\s*1fr/);
		expect(body(css, ".debts-list")).toContain("minmax(0, 1fr)");
		expect(body(css, ".debts-compare-grid")).toContain("minmax(0, 1fr)");
		expect(body(css, ".debts-card")).toContain("min-width: 0");
	});

	it("long names and figures wrap instead of widening a card", () => {
		expect(body(css, ".debts-name")).toContain("overflow-wrap: anywhere");
		expect(body(css, ".debts-fact dd")).toContain("overflow-wrap: anywhere");
		expect(body(css, ".debts-headline")).toContain("overflow-wrap: anywhere");
	});

	it("breakpoints are in rem, never px", () => {
		for (const m of css.matchAll(/@media\s*\(([^)]*)\)/g)) expect(m[1]).not.toMatch(/px/);
	});

	it("a reminder's stage is a border and words, never colour alone, and nothing animates or sits fixed", () => {
		expect(body(css, '.debts-reminder[data-stage="past_due"]')).toContain("border-top: 4px solid");
		expect(css).not.toMatch(/animation|transition|position:\s*(fixed|sticky)/);
		expect(css).not.toContain("style=");
	});

	it("the status box keeps its place while empty so what arrives in it is announced", () => {
		expect(body(css, ".debts-notice-box:empty")).toContain("height: 0");
		expect(body(css, ".debts-notice-box:focus")).toContain("outline");
	});
});
