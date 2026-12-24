import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/retirement/retirement.css", import.meta.url), "utf8").replace(
	/\/\*[\s\S]*?\*\//g,
	"",
);

/** The declarations of every rule whose selector list has exactly `selector`. */
function body(source: string, selector: string): string {
	return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
		.filter((m) => (m[1] ?? "").split(",").some((sel) => sel.trim() === selector))
		.map((m) => m[2] ?? "")
		.join("\n");
}

describe("the Retirement page's styles", () => {
	it("every grid track can shrink, so large text never pushes the page sideways", () => {
		expect(css).not.toMatch(/grid-template-columns:\s*1fr/);
		for (const selector of [".retirement", ".retirement-list", ".retirement-form", ".retirement-slider"]) {
			expect(body(css, selector)).toContain("minmax(0, 1fr)");
		}
		expect(body(css, ".retirement-account")).toContain("min-width: 0");
	});

	it("long names and figures wrap instead of widening a card", () => {
		expect(body(css, ".retirement-name")).toContain("overflow-wrap: anywhere");
		expect(body(css, ".retirement-figures > *")).toContain("overflow-wrap: anywhere");
		expect(body(css, ".retirement-warning .hb-chip")).toContain("white-space: normal");
		for (const level of ["h2", "h3", "h4"]) {
			expect(body(css, `.retirement ${level}`)).toContain("overflow-wrap: anywhere");
		}
	});

	it("the slider is a full-width, 44px target with a focus ring", () => {
		expect(body(css, '.retirement-slider input[type="range"]')).toContain("min-height: 2.75rem");
		expect(body(css, '.retirement-slider input[type="range"]')).toContain("width: 100%");
		expect(body(css, '.retirement-slider input[type="range"]:focus-visible')).toContain("outline");
	});

	it("breakpoints are in rem, never px", () => {
		for (const m of css.matchAll(/@media\s*\(([^)]*)\)/g)) expect(m[1]).not.toMatch(/px/);
	});

	it("nothing animates or sits fixed, and no style is inline", () => {
		expect(css).not.toMatch(/animation|transition|position:\s*(fixed|sticky)/);
		expect(css).not.toContain("style=");
	});

	it("the status box keeps its place while empty so what arrives in it is announced", () => {
		expect(body(css, ".retirement-notice-box:empty")).toContain("height: 0");
		expect(body(css, ".retirement-notice-box:focus")).toContain("outline");
	});
});
