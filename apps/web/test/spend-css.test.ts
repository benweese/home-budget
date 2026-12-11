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

/** The text of the first `@media <query>` block that holds `needle` (the sheet has several for the same width). */
function mediaHolding(query: string, needle: string): string {
	for (let at = css.indexOf(`@media ${query}`); at !== -1; at = css.indexOf(`@media ${query}`, at + 1)) {
		const open = css.indexOf("{", at);
		let depth = 1;
		let i = open + 1;
		while (depth > 0 && i < css.length) {
			if (css[i] === "{") depth++;
			if (css[i] === "}") depth--;
			i++;
		}
		const block = css.slice(open + 1, i - 1);
		if (block.includes(needle)) return block;
	}
	return "";
}
/** The sheet with every @media block taken out: what applies at any width, a phone included. */
function withoutMedia(source: string): string {
	let out = source;
	for (let at = out.indexOf("@media"); at !== -1; at = out.indexOf("@media")) {
		const open = out.indexOf("{", at);
		let depth = 1;
		let i = open + 1;
		while (depth > 0 && i < out.length) {
			if (out[i] === "{") depth++;
			if (out[i] === "}") depth--;
			i++;
		}
		out = out.slice(0, at) + out.slice(i);
	}
	return out;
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

	it("from 60rem Next payday is a slim strip: a wrapping flex row, the heading and the day on one baseline, a token gap between", () => {
		const wide = mediaHolding("(min-width: 60rem)", ".spend-payday {");
		const strip = [...wide.matchAll(/\.spend-payday\s*\{([^}]*)\}/g)].map((m) => m[1]).join("\n");
		expect(strip).toContain("display: flex");
		expect(strip).toContain("flex-wrap: wrap");
		expect(strip).toContain("align-items: baseline");
		expect(strip).toContain("column-gap: var(--hb-space-4)");
		// The heading is not a stack's first line: no space under it.
		expect(wide).toMatch(/\.spend-payday h2\s*\{[^}]*margin-bottom: 0/);
	});

	it("Checking today sits under the payday line on a phone and on the strip's line from 60rem; its minus stays with its figure", () => {
		const wide = mediaHolding("(min-width: 60rem)", ".spend-checking {");
		expect(wide).toMatch(/\.spend-checking\s*\{[^}]*margin: 0/);
		expect(rules(withoutMedia(css), ".spend-checking").join("\n")).toContain("margin: var(--hb-space-1) 0 0");
		expect(rules(withoutMedia(css), ".spend-checking .hb-money").join("\n")).toContain("white-space: nowrap");
	});

	it("on a phone Next payday is not a strip (the heading, then the day under it)", () => {
		const phone = withoutMedia(css);
		expect(rules(phone, ".spend-payday").join("\n")).not.toContain("display: flex");
		expect(rules(phone, ".spend-payday h2").join("\n")).not.toContain("margin-bottom: 0");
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

describe("the price lines of a taxed answer (MR-182)", () => {
	it("wrap and shrink instead of scrolling sideways: flex rows that wrap, no fixed widths", () => {
		expect(body(".spend-price")).toContain("minmax(0, 1fr)");
		expect(body(".spend-price > div")).toContain("flex-wrap: wrap");
		expect(body(".spend-price > div")).toContain("min-width: 0");
		expect(body(".spend-price dd")).toContain("overflow-wrap: anywhere");
		expect(body(".spend-price")).not.toMatch(/(?<![-\w])width:\s*\d/);
		expect(body(".spend-price > div")).not.toMatch(/(?<![-\w])width:\s*\d/);
	});

	it("the total is set off with a rule and bold, in the theme's border colour", () => {
		const total = body(".spend-price-total");
		expect(total).toContain("border-top: 1px solid var(--hb-color-border)");
		expect(total).toContain("font-weight: 700");
	});
});

describe("no animation", () => {
	it("the page sheet has no transition or animation", () => {
		expect(css).not.toMatch(/\b(transition|animation|@keyframes)\b/);
	});
});
