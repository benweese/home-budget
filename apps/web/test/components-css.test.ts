import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/components/components.css", import.meta.url), "utf8").replace(
	/\/\*[\s\S]*?\*\//g,
	"",
);

/** The declarations of the first rule whose selector list holds exactly `selector` (nothing nested, no at-rules). */
function body(selector: string): string {
	for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		if ((m[1] ?? "").split(",").some((sel) => sel.trim() === selector)) return m[2] ?? "";
	}
	return "";
}

describe("a field's mistake at the largest text", () => {
	it("flows round its icon, so a long word gets a whole line rather than what is left beside the icon", () => {
		expect(body(".hb-error-text")).toContain("display: block");
		expect(body(".hb-error-text")).not.toContain("flex");
		expect(body(".hb-error-text .hb-icon")).toContain("margin-inline-end: var(--hb-space-2)");
	});

	it("breaks a word wider than the whole field instead of pushing the page sideways", () => {
		expect(body(".hb-error-text")).toContain("overflow-wrap: anywhere");
	});
});

describe("a file picker at the largest text", () => {
	it("wraps its button's words instead of cutting them off and pushing the page sideways", () => {
		const button = body('.hb-input[type="file"]::file-selector-button');
		expect(button).toContain("max-width: 100%");
		expect(button).toContain("white-space: normal");
	});
});
