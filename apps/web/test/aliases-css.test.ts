import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/aliases/aliases.css", import.meta.url), "utf8").replace(
	/\/\*[\s\S]*?\*\//g,
	"",
);

/** The declarations of the first rule whose selector list is exactly `selector` (nothing nested, no at-rules). */
function body(selector: string): string {
	for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		if ((m[1] ?? "").split(",").some((sel) => sel.trim() === selector)) return m[2] ?? "";
	}
	return "";
}

describe("the Aliases page sheet", () => {
	it("leaves the toolbar, the table and the compact rows to the shared list kit", () => {
		for (const selector of [".ali-toolbar", ".ali-list", ".ali-row", ".ali-facts"]) {
			expect(body(selector), selector).toBe("");
		}
	});

	it("keeps the form and what it would catch in one column, in the page and in the panel", () => {
		expect(body(".ali-editor")).toContain("grid-template-columns: minmax(0, 1fr)");
		expect(css).not.toMatch(/@media[^{]*\{\s*\.ali-editor/);
	});

	it("has no shadow and no animation", () => {
		expect(css).not.toMatch(/box-shadow|transition|animation/);
	});
});
