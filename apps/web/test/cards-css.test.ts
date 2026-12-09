import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/cards/cards.css", import.meta.url), "utf8").replace(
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

describe("the Cards page sheet", () => {
	it("leaves the toolbar, the table and the compact rows to the shared list kit", () => {
		for (const selector of [".crd-toolbar", ".crd-list", ".crd-row", ".crd-row-title", ".crd-count"]) {
			expect(body(selector), selector).toBe("");
		}
	});

	it("keeps the form, and End and Remove under it, in one column, in the page and in the panel", () => {
		expect(body(".crd-editor")).toContain("grid-template-columns: minmax(0, 1fr)");
		expect(body(".crd-more")).toContain("grid-template-columns: minmax(0, 1fr)");
		expect(css).not.toMatch(/@media[^{]*\{\s*\.crd-(editor|more)/);
	});

	it("keeps the 'Saved now' fold's summary a 44px target", () => {
		expect(body(".crd-saved summary")).toContain("min-height: var(--hb-target-min)");
	});

	it("draws End and Remove as their own section under the form, with a rule above it", () => {
		expect(body(".crd-more")).toContain("border-top: 2px solid var(--hb-color-border)");
	});

	it("hides the list and the look-up under a phone's form without removing them, so a hidden wrapper really is not drawn", () => {
		expect(body(".crd-main")).toContain("display: grid");
		expect(body(".crd-main[hidden]")).toContain("display: none");
	});

	it("draws the phone's cover as rules above and below, not a box, so the largest text keeps a readable column", () => {
		const cover = body(".crd-cover");
		expect(cover).toContain("padding-inline: 0");
		expect(cover).toContain("border-inline: 0");
	});

	it("lets the page hold the table's width, as Aliases does", () => {
		expect(body(".crd-body")).toContain("max-width: 80rem");
		expect(body(".crd-body")).toContain("width: 100%");
	});

	it("draws a question and an End box with a rule above, never a bar beside the words", () => {
		for (const selector of [".crd-confirm", ".crd-end"]) {
			expect(body(selector), selector).toContain("border-top: 4px solid var(--hb-color-tight)");
			expect(body(selector), selector).not.toContain("border-left");
			expect(body(selector), selector).not.toContain("border-inline-start");
		}
	});

	it("keeps the status box in the page while it is empty, so what arrives in it is announced", () => {
		const empty = body(".crd-notice-box:empty");
		expect(empty).toContain("height: 0");
		expect(empty).not.toContain("display: none");
	});

	it("has no shadow and no animation", () => {
		expect(css).not.toMatch(/box-shadow|transition|animation/);
	});
});
