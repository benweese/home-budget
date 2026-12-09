import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/settings/values.css", import.meta.url), "utf8").replace(
	/\/\*[\s\S]*?\*\//g,
	"",
);

/** The declarations of the first rule whose selector list is exactly `selector` (nothing nested, no at-rules), outside the wide block. */
function body(selector: string): string {
	for (const m of css.replace(wide(), "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		if ((m[1] ?? "").split(",").some((sel) => sel.trim() === selector)) return m[2] ?? "";
	}
	return "";
}

/** The rules inside the first `@media (min-width: 56rem)` block. */
function wide(): string {
	const start = css.indexOf("@media (min-width: 56rem)");
	if (start === -1) return "";
	let depth = 0;
	for (let i = css.indexOf("{", start); i < css.length; i += 1) {
		if (css[i] === "{") depth += 1;
		if (css[i] === "}") {
			depth -= 1;
			if (depth === 0) return css.slice(css.indexOf("{", start) + 1, i);
		}
	}
	return "";
}

describe("the Settings editor sheet", () => {
	it("is one column until 56rem, the same width the app's own layouts switch at", () => {
		expect(body(".sv-layout")).toContain("grid-template-columns: minmax(0, 1fr)");
		expect(wide()).toMatch(
			/\.sv-layout\s*\{[^}]*grid-template-columns:\s*minmax\(14rem, 20rem\) minmax\(0, 1fr\)/,
		);
	});

	it("draws the open section on the inner surface with an outline only from 56rem (a phone has no box to spare at 300% zoom)", () => {
		expect(wide()).toMatch(/\.sv-pane\s*\{[^}]*surface-inner[^}]*border: 1px solid/);
		expect(body(".sv-pane")).not.toMatch(/border|padding|background/);
	});

	it("lets a row's Change button wrap under its words, so nothing scrolls sideways at large text", () => {
		expect(body(".sv-row-head")).toContain("flex-wrap: wrap");
		expect(body(".sv-row-text")).toContain("min-width: 0");
		expect(body(".sv-row-change")).toContain("flex: 0 0 auto");
	});

	it("makes each section's button at least 44px tall and lets its words wrap", () => {
		expect(body(".sv-section-btn")).toContain("min-height: var(--hb-target-min)");
		expect(body(".sv-section-btn > *")).toContain("overflow-wrap: anywhere");
	});

	it("marks the section beside the list with an outline, not colour alone", () => {
		expect(body('.sv-section-btn[aria-current="true"]')).toMatch(/outline: 2px solid/);
	});

	it("keeps the focus ring visible on the open section's button (the brand outline is more specific than the global ring)", () => {
		expect(body('.sv-section-btn[aria-current="true"]:focus-visible')).toContain("var(--hb-color-focus)");
	});

	it("has no shadow and no animation", () => {
		expect(css).not.toMatch(/box-shadow|transition|animation/);
	});
});
