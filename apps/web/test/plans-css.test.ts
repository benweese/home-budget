import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/plans/plans.css", import.meta.url), "utf8").replace(
	/\/\*[\s\S]*?\*\//g,
	"",
);
const forcedStart = css.indexOf("@media (forced-colors: active)");
const forced = css.slice(forcedStart);

/** The declarations of the first rule whose selector list has exactly `selector`. */
function body(source: string, selector: string): string {
	for (const m of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		const selectors = (m[1] ?? "").split(",").map((sel) => sel.trim());
		if (selectors.includes(selector)) return m[2] ?? "";
	}
	return "";
}

describe("the Savings plans page's styles", () => {
	it("a way to save is one 44px target: the invisible radio covers the whole option", () => {
		const input = body(css, ".plans-option input");
		expect(input).toContain("position: absolute");
		expect(input).toContain("opacity: 0");
		expect(input).toContain("calc(100% + 4px)");
		expect(body(css, ".plans-option")).toContain("position: relative");
		expect(body(css, ".plans-option")).toContain("var(--hb-target-min)");
	});

	it("an option can shrink inside a narrow screen", () => {
		expect(body(css, ".plans-option")).toContain("min-width: 0");
		expect(body(css, ".plans-option-line")).toContain("overflow-wrap: anywhere");
	});

	it("the chosen option has its own mark and border, not a colour alone", () => {
		expect(body(css, ".plans-option:has(input:checked)")).toContain("border-color");
		expect(body(css, ".plans-option:has(input:checked) .plans-option-mark")).toContain("radial-gradient");
	});

	it("the progress fill keeps its colour in forced colours and is outlined", () => {
		expect(forcedStart).toBeGreaterThan(css.indexOf(".plans-bar-fill"));
		expect(body(forced, ".plans-bar")).toContain("CanvasText");
		expect(body(forced, ".plans-bar-fill")).toContain("forced-color-adjust: none");
		expect(body(forced, ".plans-bar-fill")).toContain("Highlight");
	});

	it("the chosen option is drawn in system colours in forced colours", () => {
		expect(body(forced, ".plans-option:has(input:checked)")).toContain("Highlight");
		expect(body(forced, ".plans-option:has(input:checked) .plans-option-mark")).toContain("Highlight");
	});

	it("sets no inline-style dependency: the bar width is set by script, never a style attribute", () => {
		expect(css).not.toContain("style=");
	});
});
