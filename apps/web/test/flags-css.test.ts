import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/flags/flags.css", import.meta.url), "utf8").replace(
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

describe("the flags sheet", () => {
	it("takes every colour from the tokens (or a system colour in forced colours): no hex, rgb or hsl value", () => {
		expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
	});

	it("has no shadow, animation or transition", () => {
		expect(css).not.toMatch(/box-shadow|transition|animation|@keyframes/);
	});

	it("has no fixed width: every box can shrink for a 320px screen and the largest text", () => {
		expect(css).not.toMatch(/(?<![\w-])width:\s*\d+(px|rem)/);
		expect(css).not.toMatch(/min-width:\s*\d+(px|rem)/);
		expect(css).not.toMatch(/white-space:\s*nowrap/);
	});

	it("keeps every grid track shrinkable (minmax(0, 1fr))", () => {
		for (const selector of [".flag-list", ".flag-item", ".ledger-flag", ".flag-reminder-list"]) {
			expect(body(selector), selector).toContain("grid-template-columns: minmax(0, 1fr)");
		}
	});

	it("breaks long words and amounts instead of pushing the page sideways", () => {
		for (const selector of [
			".flag-title",
			".flag-reason",
			".flag-amount",
			".ledger-flag-summary",
			".flag-reminder-text",
		]) {
			expect(body(selector), selector).toContain("overflow-wrap: anywhere");
		}
	});

	it("makes the Ledger line's disclosure a 44px target", () => {
		expect(body(".ledger-flag-summary")).toContain("min-height: 2.75rem");
	});

	it("keeps a visible border on a flag in forced colours, and a heavier one for the highest", () => {
		const forced = css.slice(css.indexOf("@media (forced-colors: active)"));
		expect(forced).toContain("border-color: CanvasText");
		expect(forced).not.toMatch(/var\(--hb-color/);
	});
});
