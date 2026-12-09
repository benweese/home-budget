import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(
	new URL("../src/pages/money-movements/money-movements.css", import.meta.url),
	"utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

/** The declarations of the first rule whose selector list is exactly `selector` (nothing nested, no at-rules). */
function body(selector: string): string {
	for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		if ((m[1] ?? "").split(",").some((sel) => sel.trim() === selector)) return m[2] ?? "";
	}
	return "";
}

describe("the Money movements page sheet", () => {
	it("leaves the toolbar, the table and the compact rows to the shared list kit", () => {
		for (const selector of [".mov-toolbar", ".mov-list", ".mov-row", ".mov-facts"]) {
			expect(body(selector), selector).toBe("");
		}
	});

	it("keeps the form and what it would catch in one column, in the page and in the panel", () => {
		expect(body(".mov-editor")).toContain("grid-template-columns: minmax(0, 1fr)");
		expect(css).not.toMatch(/@media[^{]*\{\s*\.mov-editor/);
	});

	it("keeps the 'Saved now' fold's summary a 44px target", () => {
		expect(body(".mov-saved summary")).toContain("min-height: var(--hb-target-min)");
	});

	it("sets Remove under the form with a rule above it, and the question has its own rule above, not a bar beside", () => {
		expect(body(".mov-remove")).toContain("border-top: 1px solid var(--hb-color-divider)");
		expect(body(".mov-confirm")).toContain("border-top: 4px solid var(--hb-color-tight)");
		expect(body(".mov-confirm")).not.toMatch(/border-left|border-inline-start/);
	});

	it("has no shadow and no animation", () => {
		expect(css).not.toMatch(/box-shadow|transition|animation/);
	});
});
