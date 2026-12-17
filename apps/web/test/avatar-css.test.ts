import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/components/components.css", import.meta.url), "utf8");
const forced = css.slice(css.indexOf("@media (forced-colors: active) {\n\t.hb-avatar {"));

describe("avatar styles", () => {
	it("forced colours: the badge turns off the forced-colour fill so its own system colours apply, with a visible ring", () => {
		expect(forced).toContain("forced-color-adjust: none");
		expect(forced).toMatch(/\.hb-avatar-disc \{\s*fill: Canvas;\s*stroke: CanvasText;/);
		expect(forced).toMatch(/\.hb-avatar-glyph,\s*\.hb-avatar-initials \{\s*fill: CanvasText;/);
		expect(forced).toMatch(/\.hb-avatar-cut,\s*\.hb-avatar-ring \{\s*stroke: Canvas;/);
	});

	it("forced colours: a badge inside a button uses the button's own system colours", () => {
		expect(forced).toMatch(/\.hb-button \.hb-avatar-disc \{\s*fill: ButtonFace;\s*stroke: ButtonText;/);
		expect(forced).toMatch(
			/\.hb-button \.hb-avatar-glyph,\s*\.hb-button \.hb-avatar-initials \{\s*fill: ButtonText;/,
		);
		expect(forced).toMatch(/\.hb-button \.hb-avatar-line \{\s*stroke: ButtonText;/);
		expect(forced).toMatch(
			/\.hb-button \.hb-avatar-cut,\s*\.hb-button \.hb-avatar-ring \{\s*stroke: ButtonFace;/,
		);
		expect(forced).toMatch(/\.hb-button \.hb-avatar-picture \{\s*border-color: ButtonText;/);
	});

	it("the badge can't be selected, so a drag over a name doesn't pick up the initials", () => {
		expect(css).toMatch(/\.hb-avatar \{[^}]*-webkit-user-select: none;\s*user-select: none;/);
	});

	it("a picture keeps a visible ring in forced colours, and is round and cropped to fill", () => {
		expect(forced).toMatch(/\.hb-avatar-picture \{\s*border-color: CanvasText;/);
		expect(css).toMatch(/\.hb-avatar-picture \{[^}]*border-radius: 50%;[^}]*object-fit: cover;/);
	});

	it("the eight badge colours are the tokens, and nothing in the avatar rules is a literal colour", () => {
		for (let n = 1; n <= 8; n++)
			expect(css).toContain(`--hb-avatar-tone: var(--hb-color-avatar${String(n)});`);
		const rules = css.slice(
			css.indexOf(".hb-avatar {"),
			css.indexOf("@media (forced-colors: active) {\n\t.hb-avatar {"),
		);
		expect(rules).not.toMatch(/#[0-9a-f]{3,8}\b/i);
		expect(rules).not.toMatch(/animation|transition/);
	});
});
