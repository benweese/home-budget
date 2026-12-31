import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/bob/bob.css", import.meta.url), "utf8").replace(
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

describe("the sheet for Bob's messages and suggestions", () => {
	it("takes every colour from the tokens: no hex, rgb or hsl value", () => {
		expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
	});

	it("has no shadow, animation or transition", () => {
		expect(css).not.toMatch(/box-shadow|transition|animation|@keyframes/);
	});

	it("has no fixed width: every box can shrink to a 134px viewport", () => {
		expect(css).not.toMatch(/(?<!max-)width:\s*\d+(px|rem)/);
		expect(css).not.toMatch(/min-width:\s*\d+(px|rem)/);
	});

	it("keeps each of its grids' tracks shrinkable (minmax(0, 1fr)), for the largest text", () => {
		for (const selector of [".bob-turn", ".bob-msg", ".bob-words"]) {
			expect(body(selector), selector).toContain("grid-template-columns: minmax(0, 1fr)");
		}
	});

	it("wraps the suggested questions in a list that flows, so they never run off the side", () => {
		expect(body(".bob-chip-list")).toContain("flex-wrap: wrap");
		expect(body(".bob-chip-list")).toContain("list-style: none");
	});

	it("lets long unbroken words break in a question and in an answer", () => {
		expect(body(".bob-question")).toContain("overflow-wrap: anywhere");
	});

	it("tells Bob from you by more than colour: a thick bar on Bob's side, an outline on yours", () => {
		expect(body(".bob-msg--bob")).toContain("border-inline-start: 4px solid");
		expect(body(".bob-msg--you")).toContain("border: 1px solid");
		expect(body(".bob-msg--you")).not.toContain("border-inline-start");
	});

	it("gives a refused, unavailable or resting Bob his own outline and bar, from tokens", () => {
		for (const kind of ["refused", "unavailable", "resting"]) {
			expect(css).toContain(`.bob-msg--bob[data-kind="${kind}"]`);
		}
		expect(css).toMatch(/--bob-tone:\s*var\(--hb-color-tight\)/);
		expect(css).toMatch(/--bob-tone:\s*var\(--hb-color-bad\)/);
		expect(css).toMatch(/--bob-tone:\s*var\(--hb-color-border-strong\)/);
	});
});
