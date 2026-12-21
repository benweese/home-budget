import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/taxes/taxes.css", import.meta.url), "utf8").replace(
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

describe("the Taxes page's styles", () => {
	it("every grid track can shrink, so large text never pushes the page sideways", () => {
		expect(css).not.toMatch(/grid-template-columns:\s*1fr/);
		expect(body(css, ".taxes-list")).toContain("minmax(0, 1fr)");
		expect(body(css, ".taxes-card")).toContain("min-width: 0");
		expect(body(css, ".taxes-ws-section")).toContain("minmax(0, 1fr)");
		expect(body(css, ".taxes-box12")).toContain("min-width: 0");
	});

	it("long names, notes and figures wrap instead of widening a card", () => {
		expect(body(css, ".taxes-name")).toContain("overflow-wrap: anywhere");
		expect(body(css, ".taxes-ws-row dt")).toContain("overflow-wrap: anywhere");
		expect(body(css, ".taxes-ws-row dd")).toContain("overflow-wrap: anywhere");
		expect(body(css, ".taxes-headline")).toContain("overflow-wrap: anywhere");
		expect(body(css, ".taxes-result")).toContain("overflow-wrap: anywhere");
		expect(body(css, ".taxes-ws-warning")).toContain("overflow-wrap: anywhere");
		expect(body(css, ".taxes-ws-warning")).toContain("min-width: 0");
	});

	it("breakpoints are in rem, never px", () => {
		const queries = [...css.matchAll(/@media\s*\(([^)]*)\)/g)];
		expect(queries.length).toBeGreaterThan(0);
		for (const m of queries) expect(m[1]).not.toMatch(/px/);
	});

	it("a reminder's state is a border and words, never colour alone, and nothing animates or sits fixed", () => {
		expect(body(css, '.taxes-reminder[data-state="overdue"]')).toContain("border-top: 4px solid");
		expect(body(css, '.taxes-reminder[data-state="due"]')).toContain("border-top: 4px solid");
		expect(css).not.toMatch(/animation|transition|position:\s*(fixed|sticky)/);
		expect(css).not.toContain("style=");
	});

	it("the status box keeps its place while empty so what arrives in it is announced", () => {
		expect(body(css, ".taxes-notice-box:empty")).toContain("height: 0");
		expect(body(css, ".taxes-notice-box:focus")).toContain("outline");
	});

	it("a card's name keeps a visible focus ring, since the page moves focus to it", () => {
		expect(body(css, ".taxes-name:focus")).toContain("outline");
	});

	it("a worksheet value can be selected in one go", () => {
		expect(body(css, ".taxes-ws-value")).toContain("user-select: all");
	});
});
