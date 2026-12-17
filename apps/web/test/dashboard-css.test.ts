import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/dashboard/dashboard.css", import.meta.url), "utf8").replace(
	/\/\*[\s\S]*?\*\//g,
	"",
);
const forcedStart = css.indexOf("@media (forced-colors: active)");
const forced = css.slice(forcedStart);

interface Rule {
	readonly selectors: readonly string[];
	readonly body: string;
	/** Where in the source it starts, to compare the order of two rules. */
	readonly at: number;
}

/** Every `selectors { declarations }` rule in a piece of CSS (nested at-rules are looked through). */
function rules(source: string): Rule[] {
	return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
		selectors: (m[1] ?? "").split(",").map((sel) => sel.trim()),
		body: m[2] ?? "",
		at: m.index,
	}));
}

/** The first rule whose selector list has exactly `selector`. */
const rule = (source: string, selector: string): Rule | undefined =>
	rules(source).find((r) => r.selectors.includes(selector));
const body = (source: string, selector: string): string => rule(source, selector)?.body ?? "";
const indexOfRule = (source: string, selector: string): number => rule(source, selector)?.at ?? -1;

describe("the chart's forced-colours rules", () => {
	it("exist after the ordinary rules", () => {
		expect(forcedStart).toBeGreaterThan(css.indexOf(".dash-text--axis"));
		expect(forcedStart).toBeGreaterThan(-1);
	});

	it("axis labels get no outline: the rule that removes it comes after the one that sets it (same weight)", () => {
		expect(body(forced, ".dash-text")).toContain("stroke: Canvas");
		expect(body(forced, ".dash-text--axis")).toContain("stroke: none");
		expect(indexOfRule(forced, ".dash-text--axis")).toBeGreaterThan(indexOfRule(forced, ".dash-text"));
	});

	it("every outlined text paints its outline first, so it can never cover the letters", () => {
		expect(body(css, ".dash-text")).toContain("paint-order: stroke");
	});

	it("the hatch's ground and the label plate are Canvas, not a card colour that forced colours would hide", () => {
		expect(body(forced, ".dash-hatch-bg")).toContain("fill: Canvas");
		expect(body(forced, ".dash-label-plate")).toContain("fill: Canvas");
	});

	it("the weekend and holiday shading is an outline, not a solid fill that would hide the line", () => {
		const band = body(forced, ".dash-band-fill");
		expect(band).toContain("fill: none");
		expect(band).toContain("stroke: GrayText");
		expect(body(forced, ".dash-band-flag")).toContain("fill: CanvasText");
	});

	it("the balance line is Highlight and the below-zero stretch CanvasText", () => {
		expect(body(forced, ".dash-line")).toContain("stroke: Highlight");
		expect(body(forced, ".dash-line--below")).toContain("stroke: CanvasText");
	});
});

describe("the chart's marks under the shading", () => {
	it("weekend and holiday marks differ in colour and in height, so the two read apart without the fill", () => {
		expect(body(css, ".dash-band-flag--weekend")).toContain("text-muted");
		expect(body(css, ".dash-band-flag--holiday")).toContain("--hb-color-text)");
	});
});

describe("the dashboard's layout rules (the Lynx Ledger look)", () => {
	const wide = css.slice(css.indexOf("@media (min-width: 56rem)"), css.indexOf("/* The verdict sits"));

	it("from 56rem the grid is three columns, and a card sits at the column, row, width and height its layout entry says", () => {
		expect(body(wide, ".dash-grid-widgets")).toContain("grid-template-columns: repeat(3, minmax(0, 1fr))");
		const card = body(wide, ".dash-grid-widgets > .dash-w[data-dash-id]");
		expect(card).toContain("grid-column: var(--dash-col) / span var(--dash-span)");
		expect(card).toContain("grid-row: var(--dash-row) / span var(--dash-rows)");
		// Below 56rem there is one column and no place rule outside the media query.
		expect(css.slice(0, css.indexOf("@media (min-width: 56rem)"))).not.toContain("--dash-col");
		expect(body(css, ".dash-grid-widgets")).toContain("grid-template-columns: minmax(0, 1fr)");
	});

	it("five columns come only from the page's own say-so (data-columns), inside the 56rem rule, never from a media query of its own", () => {
		expect(body(wide, '.dash-grid-widgets[data-columns="5"]')).toContain(
			"grid-template-columns: repeat(5, minmax(0, 1fr))",
		);
		// One column below 56rem: the five-column rule is not outside the wide rules.
		expect(css.slice(0, css.indexOf("@media (min-width: 56rem)"))).not.toContain("data-columns");
		expect(css).not.toContain("min-width: 90rem");
	});

	it("a card is a size container, so what it holds follows its own width", () => {
		expect(body(css, ".dash-w")).toContain("container-type: inline-size");
	});

	it("the needs-a-note line has no box of its own: the bank-status card holds it", () => {
		expect(rule(css, ".dash-w--needs-note")).toBeUndefined();
		expect(body(css, ".dash-status")).toContain("display: grid");
	});

	it("the tiles are raised fills on the inner surface, as many across as the card has room for", () => {
		expect(body(css, ".dash-tile")).toContain("background: var(--hb-color-surface-inner)");
		expect(body(css, ".dash-tiles")).toContain(
			"grid-template-columns: repeat(auto-fit, minmax(min(100%, 7.5rem), 1fr))",
		);
		// Nothing forces four across any more: a third of the page holds two, a full row four.
		expect(rules(css).filter((r) => r.selectors.includes(".dash-tiles"))).toHaveLength(1);
	});

	it("the verdict sits on the inner surface, and cards on one row keep their own height", () => {
		expect(body(css, ".dash-w--verdict .hb-answer")).toContain("background: var(--hb-color-surface-inner)");
		expect(body(css, ".dash-grid-widgets")).toContain("align-items: start");
	});

	it("the phone title cap (14vw) stays on the dashboard alone", () => {
		expect(body(css, ".dash > .page-title")).toContain("font-size: min(var(--hb-text-xl), 14vw)");
	});

	it("tiles keep their outline in forced colours", () => {
		expect(body(forced, ".dash-tile")).toContain("border: 1px solid CanvasText");
	});
});
