import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string): string =>
	readFileSync(new URL(file, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const app = read("../src/app.css");
const kit = read("../src/components/components.css");

/** Every rule (outside or inside @media blocks, flattened) whose selector list holds exactly `selector`. */
function rules(source: string, selector: string): string[] {
	return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
		.filter((m) => (m[1] ?? "").split(",").some((s) => s.trim() === selector))
		.map((m) => m[2] ?? "");
}
const body = (source: string, selector: string): string => rules(source, selector).join("\n");

describe("cards", () => {
	it("are a surface with a 1px outline in the border token (not a borderless fill)", () => {
		const card = body(app, ".card");
		expect(card).toContain("background: var(--hb-color-surface-raised)");
		expect(card).toContain("border: 1px solid var(--hb-color-border)");
		expect(card).toContain("border-radius: var(--hb-radius-card)");
		// The outline takes 1px of width, so the padding gives 1px back (the largest-text column check).
		expect(card).toContain("padding: calc(var(--hb-gutter) - 1px)");
	});

	it("a form card stops at 40rem", () => {
		expect(body(app, ".card--form")).toContain("max-width: 40rem");
		// The whole box, outline and padding included, not just its content.
		expect(body(app, ".card--form")).toContain("box-sizing: border-box");
	});
});

describe("page titles", () => {
	it("are 1.5rem, and 2rem from 60rem (rem, so large text counts as a narrower screen)", () => {
		const [small = "", wide = ""] = rules(app, ".page-title").slice(-2);
		expect(small).toContain("font-size: var(--hb-text-xl)");
		expect(wide).toContain("font-size: var(--hb-text-2xl)");
		expect(app).toMatch(/@media \(min-width: 60rem\)\s*\{[^@]*\.page-title/);
	});

	it("have a muted updated line under them", () => {
		const updated = body(app, ".page-updated");
		expect(updated).toContain("color: var(--hb-color-text-muted)");
		expect(updated).toContain("margin: 0");
	});
});

describe("fields", () => {
	it("keep one rhythm: no gap rows (an empty error line adds nothing), the hint and the error carry their own space", () => {
		expect(body(kit, ".hb-field")).toContain("gap: 0");
		expect(body(kit, ".hb-field > .hb-hint")).toContain("margin: var(--hb-space-1) 0 0");
		expect(body(kit, ".hb-error:not(:empty)")).toContain("margin-top: var(--hb-space-1)");
	});

	it("the hint is small muted text", () => {
		expect(body(kit, ".hb-hint")).toContain("color: var(--hb-color-text-muted)");
		expect(body(kit, ".hb-field > .hb-hint")).toContain("font-size: var(--hb-text-sm)");
	});

	it("other muted lines that share .hb-hint (a warning, a message) keep their size and spacing", () => {
		const shared = body(kit, ".hb-hint");
		expect(shared).not.toContain("font-size");
		expect(shared).toContain("margin: 0");
	});

	it("a date input is allowed to shrink to its box", () => {
		const date = body(kit, ".hb-date");
		expect(date).toContain("min-width: 0");
		expect(date).toContain("max-width: 100%");
		expect(date).toContain("appearance: none");
	});

	it("the field's grid track can shrink (minmax(0, 1fr))", () => {
		expect(body(kit, ".hb-field")).toContain("grid-template-columns: minmax(0, 1fr)");
	});
});

describe("choice pills", () => {
	it("are 44px, outlined 2px in the border token, the control radius, with bold words", () => {
		const pill = body(kit, ".hb-choice");
		expect(pill).toContain("min-height: var(--hb-target-min)");
		expect(pill).toContain("border: 2px solid var(--hb-color-border)");
		expect(pill).toContain("border-radius: var(--hb-radius-control)");
		expect(pill).toContain("font-weight: 700");
	});

	it("the chosen one has a brand outline and a brand-coloured dot, and no padding change", () => {
		const chosen = body(kit, ".hb-choice:has(input:checked)");
		expect(chosen).toContain("border-color: var(--hb-color-brand)");
		expect(chosen).not.toContain("padding");
		expect(body(kit, ".hb-choice:has(input:checked) .hb-choice-mark")).toContain("var(--hb-color-brand)");
	});
});

describe("the header's app name", () => {
	it("wraps whole words, never breaking a word, and moves under the mark when its longest word doesn't fit beside it", () => {
		const name = body(app, ".site-header .app-name");
		expect(name).toContain("min-width: min-content");
		expect(name).toContain("overflow-wrap: break-word");
		expect(name).not.toContain("anywhere");
		expect(body(app, ".site-header .site-brand")).toContain("flex-wrap: wrap");
	});
});
