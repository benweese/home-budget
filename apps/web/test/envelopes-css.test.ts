import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/envelopes/envelopes.css", import.meta.url), "utf8").replace(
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

describe("the Envelopes page sheet", () => {
	it("draws a row's three figures as whole items that wrap: Left, Spent and the total never break in the middle", () => {
		expect(body(".env-figures")).toContain("display: flex");
		expect(body(".env-figures")).toContain("flex-wrap: wrap");
		// A figure may break only when it alone is wider than the line (320px at the largest text), never sideways.
		expect(body(".env-figure")).toContain("overflow-wrap: anywhere");
		expect(body(".env-figure")).not.toMatch(/white-space:\s*nowrap/);
		// No fixed column rule behind a width query: a query in rem does not follow the reader's text size.
		expect(css).not.toMatch(/@media[^{]*\{\s*\.env-figures/);
	});

	it("draws a row's words (where it stands, a fund's settlement) as blocks that break anywhere", () => {
		expect(body(".env-note")).toContain("display: block");
		expect(body(".env-note")).toContain("overflow-wrap: anywhere");
	});

	it("keeps the Details fold's summary a 44px target that reads as a control", () => {
		const summary = body(".env-fold > summary");
		expect(summary).toContain("min-height: var(--hb-target-min)");
		expect(summary).toContain("text-decoration: underline");
	});

	it('puts "See the charges" and the Details fold on one line, and gives an open fold the whole line', () => {
		expect(body(".env-row-links")).toContain("flex-wrap: wrap");
		expect(body(".env-fold[open]")).toContain("flex-basis: 100%");
	});

	it("lays a fact's term and value side by side, wrapping, from the top of its cell", () => {
		expect(body(".env-details > div")).toContain("flex-wrap: wrap");
		expect(body(".env-details")).toContain("grid-template-columns: minmax(0, 1fr)");
	});

	it("hides the lists, not removes them, while a phone's form covers them, and draws that form without a box", () => {
		expect(body(".env-main[hidden]")).toContain("display: none");
		expect(body(".env-cover")).toContain("border-inline: 0");
	});

	it("draws the form inside the panel, with no rule or box of its own, and what changes the envelope under it with a rule above", () => {
		expect(body(".env-form")).not.toMatch(/border/);
		expect(body(".env-more")).toContain("border-top: 2px solid var(--hb-color-border)");
	});

	it("gives the page room for a table and the panel beside it", () => {
		expect(body(".env-body")).toContain("max-width: 80rem");
	});

	it("keeps a reason in the table's status column readable at the largest text", () => {
		expect(body(".hb-table td > .env-muted")).toContain("min-width: 8em");
	});

	it("has no shadow and no animation", () => {
		expect(css).not.toMatch(/box-shadow|transition|animation/);
	});
});
