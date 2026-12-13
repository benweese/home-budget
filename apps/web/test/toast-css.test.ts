import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/toast/toast.css", import.meta.url), "utf8").replace(
	/\/\*[\s\S]*?\*\//g,
	"",
);

/** The text of the first block that starts with `opener` (balanced braces). */
function block(source: string, opener: string): string {
	const start = source.indexOf(opener);
	if (start < 0) return "";
	const open = source.indexOf("{", start);
	let depth = 0;
	for (let i = open; i < source.length; i++) {
		if (source[i] === "{") depth += 1;
		if (source[i] === "}") {
			depth -= 1;
			if (depth === 0) return source.slice(open + 1, i);
		}
	}
	return "";
}

describe("the change notice's styles", () => {
	it("Increase Contrast gives the box a heavier border in the text colour", () => {
		const more = block(css, "@media (prefers-contrast: more)");
		expect(more).toMatch(/\.toast\s*\{[^}]*border-width:\s*3px/);
		expect(more).toMatch(/border-color:\s*var\(--hb-color-text\)/);
	});

	it("forced colours keep a system-colour border", () => {
		expect(block(css, "@media (forced-colors: active)")).toContain("CanvasText");
	});

	it("has no animation, transition or colour literal", () => {
		expect(css).not.toMatch(/transition|animation|#[0-9a-fA-F]{3,8}\b|rgba?\(/);
	});
});
