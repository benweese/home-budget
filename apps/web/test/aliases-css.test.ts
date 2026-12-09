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

	it("hides the list and the fold under a phone's form without removing them, so a hidden wrapper really is not drawn", () => {
		expect(body(".ali-main")).toContain("display: grid");
		expect(body(".ali-main[hidden]")).toContain("display: none");
	});

	it("draws the phone's cover as rules above and below, not a box, so the largest text keeps a readable column", () => {
		const cover = body(".ali-cover");
		expect(cover).toContain("padding-inline: 0");
		expect(cover).toContain("border-inline: 0");
	});

	it("draws the Try a bank line fold with a 44px summary that keeps the browser's own marker", () => {
		const summary = body(".ali-try-fold > summary");
		expect(summary).toContain("min-height: var(--hb-target-min)");
		expect(summary).toContain("display: list-item");
		expect(summary).not.toMatch(/list-style/);
		expect(css).not.toMatch(/::marker|-webkit-details-marker/);
	});

	it("has no shadow and no animation", () => {
		expect(css).not.toMatch(/box-shadow|transition|animation/);
	});
});
