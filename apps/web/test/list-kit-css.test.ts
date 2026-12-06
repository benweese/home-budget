import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/components/list-kit.css", import.meta.url), "utf8").replace(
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

/** The declarations of `selector` inside any `@media (<query>)` block. */
function inMedia(query: string, selector: string): string {
	let from = 0;
	for (;;) {
		const open = css.indexOf(`@media (${query})`, from);
		if (open < 0) return "";
		const start = css.indexOf("{", open);
		let depth = 0;
		let end = start;
		for (let i = start; i < css.length; i++) {
			if (css[i] === "{") depth++;
			if (css[i] === "}" && --depth === 0) {
				end = i;
				break;
			}
		}
		for (const m of css.slice(start + 1, end).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
			if ((m[1] ?? "").trim() === selector) return m[2] ?? "";
		}
		from = end;
	}
}

describe("the shared list kit's sheet", () => {
	it("stacks the toolbar on a phone and puts Find, Show and Add in one row from 56rem, in DOM order", () => {
		expect(body(".hb-toolbar")).toContain("grid-template-columns: minmax(0, 1fr)");
		expect(inMedia("min-width: 56rem", ".hb-toolbar")).toContain("minmax(0, 1fr) auto auto");
		// Nothing is reordered: no `order`, no explicit grid rows, so Tab goes the way the eye does.
		expect(css).not.toMatch(/\border:\s*-?\d/);
		expect(css).not.toMatch(/grid-row\s*:/);
		// The Add button lines up with the bottom of the others by `align-self`, not by a measured margin.
		expect(inMedia("min-width: 56rem", ".hb-toolbar-add")).toContain("align-self: end");
		expect(css).not.toMatch(/calc\(var\(--hb-line-height\)/);
	});

	it("puts the editor beside the list from 56rem, and only when one is open", () => {
		expect(body(".hb-split")).toContain("grid-template-columns: minmax(0, 1fr)");
		// Beside the list only from 70rem: below it a six-column table keeps the width and the editor sits under it.
		expect(inMedia("min-width: 70rem", ".hb-split--open")).toContain("minmax(0, 1fr) minmax(18rem, 22rem)");
		expect(inMedia("min-width: 56rem", ".hb-split--open")).toBe("");
	});

	it("draws depth with a surface step and an outline, never a shadow", () => {
		expect(css).not.toMatch(/box-shadow|text-shadow|drop-shadow/);
		const panel = body(".hb-panel");
		expect(panel).toContain("background: var(--hb-color-surface-inner)");
		expect(panel).toContain("border: 1px solid var(--hb-color-border)");
		expect(body(".hb-row")).toContain("border: 1px solid var(--hb-color-border)");
	});

	it("has no animation and no fixed pixel sizes for text", () => {
		expect(css).not.toMatch(/transition|animation|@keyframes/);
		expect(css).not.toMatch(/font-size:\s*\d+px/);
	});

	it("keeps the table's cells top-aligned and its text wrapping, so a long Match never widens the page", () => {
		const cell = body(".hb-table th");
		expect(cell).toContain("vertical-align: top");
		expect(cell).toContain("overflow-wrap: break-word");
	});

	it("lets a table wider than its card scroll in its own wrapper, never the page", () => {
		const wrap = body(".hb-table-wrap");
		expect(wrap).toContain("overflow-x: auto");
		expect(wrap).toContain("max-width: 100%");
	});
});
