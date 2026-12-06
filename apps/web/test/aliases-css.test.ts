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

describe("the Find field and the Add button share one row", () => {
	it("has two columns by default, and stacks only under 19rem (a phone at 320px is 20rem)", () => {
		expect(body(".ali-toolbar")).toContain("grid-template-columns: minmax(0, 1fr) auto");
		const toolbarMedia = [...css.matchAll(/@media\s*\(([^)]*)\)\s*\{\s*\.ali-toolbar \{/g)].map((m) => m[1]);
		expect(toolbarMedia).toEqual(["max-width: 19rem"]);
	});

	it("puts the input and the button on the same grid row, the same height", () => {
		const input = body(".ali-toolbar .hb-input");
		const add = body(".ali-add");
		expect(input).toContain("grid-column: 1");
		expect(input).toContain("grid-row: 2");
		expect(add).toContain("grid-column: 2");
		expect(add).toContain("grid-row: 2");
		expect(add).toContain("align-self: stretch");
	});

	it("keeps the label above the input and the hint under it, across both columns", () => {
		expect(body(".ali-toolbar .hb-label")).toContain("grid-row: 1");
		expect(body(".ali-toolbar .hb-field > .hb-hint")).toContain("grid-row: 3");
		expect(body(".ali-toolbar .hb-error")).toContain("grid-row: 4");
	});

	it("lets the field's own box dissolve into the grid", () => {
		expect(body(".ali-toolbar > .hb-field")).toContain("display: contents");
	});
});
