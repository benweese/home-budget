import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/spend/spend.css", import.meta.url), "utf8").replace(
	/\/\*[\s\S]*?\*\//g,
	"",
);

/** The declarations of every rule (flattened out of @media blocks) whose selector list holds exactly `selector`. */
function rules(source: string, selector: string): string[] {
	return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
		.filter((m) => (m[1] ?? "").split(",").some((s) => s.trim() === selector))
		.map((m) => m[2] ?? "");
}
const body = (selector: string): string => rules(css, selector).join("\n");

/** The text inside the first `@media <query> { ... }` block (nested braces counted). */
function media(query: string): string {
	const at = css.indexOf(`@media ${query}`);
	if (at === -1) return "";
	const open = css.indexOf("{", at);
	let depth = 1;
	let i = open + 1;
	while (depth > 0 && i < css.length) {
		if (css[i] === "{") depth++;
		if (css[i] === "}") depth--;
		i++;
	}
	return css.slice(open + 1, i - 1);
}

describe("Partner's page layout", () => {
	it("is one column until 60rem, in the DOM's reading order", () => {
		expect(body(".spend")).toContain("grid-template-columns: minmax(0, 1fr)");
		expect(css).not.toContain("min-width: 56rem");
	});

	it("from 60rem the page is two equal columns, stopped at 90rem", () => {
		const wide = media("(min-width: 60rem)");
		const page = [...wide.matchAll(/\.spend\s*\{([^}]*)\}/g)].map((m) => m[1]).join("\n");
		expect(page).toContain("grid-template-columns: minmax(0, 1fr) minmax(0, 1fr)");
		expect(page).toContain("max-width: 90rem");
	});

	it("from 60rem the top row is two full-width cards, one under the other (a slim payday strip, then the envelopes)", () => {
		const wide = media("(min-width: 60rem)");
		const top = [...wide.matchAll(/\.spend-top\s*\{([^}]*)\}/g)].map((m) => m[1]).join("\n");
		expect(top).toContain("grid-template-columns: minmax(0, 1fr)");
		expect(top).not.toContain("subgrid");
	});

	it("from 60rem the form cards fill their column (the 40rem stop is lifted)", () => {
		const wide = media("(min-width: 60rem)");
		expect(wide).toMatch(/\.spend \.card--form\s*\{[^}]*max-width: none/);
	});

	it("never reorders the page for sighted layout (no order, no row or column placement on the cards)", () => {
		expect(css).not.toMatch(/\border\s*:/);
		expect(css).not.toMatch(/grid-(row|column)-start|grid-area/);
	});
});

describe("envelope cards", () => {
	it("stack one per row on a phone, and sit in a row only from 40rem", () => {
		const [phone = ""] = rules(css, ".spend-envelopes");
		expect(phone).toContain("grid-template-columns: minmax(0, 1fr)");
		expect(phone).not.toContain("auto-fit");
		const row = media("(min-width: 40rem)");
		expect(row).toMatch(/\.spend-envelopes\s*\{[^}]*repeat\(auto-fit, minmax\(min\(100%, 6rem\), 1fr\)\)/);
	});

	it("are dark inner cards (the page colour) with a 1px outline in the border token", () => {
		const card = body(".spend-envelope");
		expect(card).toContain("background: var(--hb-color-bg)");
		expect(card).toContain("border: 1px solid var(--hb-color-border)");
		expect(card).toContain("border-radius: var(--hb-radius-control)");
	});

	it("an over-spent amount is red, and stays red when the cards are dimmed", () => {
		expect(body(".spend-over")).toContain("color: var(--hb-color-bad)");
		expect(body(".spend-envelope--dimmed.spend-envelope--over .spend-over")).toContain(
			"color: var(--hb-color-bad)",
		);
	});
});

describe("Recently added", () => {
	it("rows are told apart by a divider line, not a box round each", () => {
		const row = body(".spend-recent-row");
		expect(row).toContain("border-top: 1px solid var(--hb-color-divider)");
		expect(row).not.toMatch(/\bborder:/);
		expect(body(".spend-recent-row:first-child")).toContain("border-top: 0");
	});

	it("the name sits left and the amount at the right edge, wrapping under on a narrow card", () => {
		const main = body(".spend-recent-main");
		expect(main).toContain("justify-content: space-between");
		expect(main).toContain("flex-wrap: wrap");
		expect(main).toContain("width: 100%");
	});

	it("the meta lines are muted", () => {
		expect(body(".spend-recent-meta")).toContain("color: var(--hb-color-text-muted)");
	});
});

describe("answer cards on Partner's page", () => {
	it("keep their words close under the heading: a small gap, no stray paragraph margins", () => {
		expect(body(".spend-result .hb-answer-body")).toContain("gap: var(--hb-space-2)");
		expect(body(".spend-result .hb-answer-body > *")).toContain("margin: 0");
	});
});

describe("no animation", () => {
	it("the page sheet has no transition or animation", () => {
		expect(css).not.toMatch(/\b(transition|animation|@keyframes)\b/);
	});
});
