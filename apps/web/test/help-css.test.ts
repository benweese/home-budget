import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/help/help.css", import.meta.url), "utf8").replace(
	/\/\*[\s\S]*?\*\//g,
	"",
);

/** The declarations of every rule whose selector list holds exactly `selector`. */
function rules(selector: string): string {
	return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
		.filter((m) => (m[1] ?? "").split(",").some((s) => s.trim() === selector))
		.map((m) => m[2] ?? "")
		.join("\n");
}

// The footer links' words line up with the page's left edge (the real measurements are in `components/HelpEdge.test.tsx`).
// The pull-back and the links' own side padding must be ONE value: this fails if someone changes one and not the other.
describe("the Help and Emergency footer links", () => {
	it("the side padding is one custom property, defined on both footers", () => {
		expect(rules(".help-links")).toMatch(/--help-link-pad:\s*var\(--hb-space-2\)/);
		expect(rules(".help-more")).toMatch(/--help-link-pad:\s*var\(--hb-space-2\)/);
	});

	it("each link has that padding, and each footer is pulled back by exactly it", () => {
		expect(rules(".help-links .hb-footer-link")).toMatch(/padding-inline:\s*var\(--help-link-pad\)/);
		expect(rules(".help-more .hb-footer-link")).toMatch(/padding-inline:\s*var\(--help-link-pad\)/);
		expect(rules(".help-links ul")).toMatch(/margin:\s*0 0 0 calc\(-1 \* var\(--help-link-pad\)\)/);
		expect(rules(".help-more")).toMatch(/margin-left:\s*calc\(-1 \* var\(--help-link-pad\)\)/);
	});

	it("a short word is a 44px target but sits at the left of it, not centred (centred, 'Help' would start inside the page's edge)", () => {
		for (const selector of [".help-links .hb-footer-link", ".help-more .hb-footer-link"]) {
			expect(rules(selector)).toContain("min-width: var(--hb-target-min)");
			expect(rules(selector)).toContain("justify-content: flex-start");
			expect(rules(selector)).not.toContain("justify-content: center");
		}
	});
});
