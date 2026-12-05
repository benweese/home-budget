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
	const fullRow = (id: string): boolean =>
		(rule(wide, `.dash-w--${id}`)?.body ?? "").includes("grid-column: 1 / -1");

	it("each big card takes a full row from 56rem; Savings and Owed to family share one", () => {
		for (const id of ["verdict", "job-health", "tiles", "chart", "envelopes", "add-charge"])
			expect(fullRow(id), id).toBe(true);
		for (const id of ["savings", "owed-to-family"]) expect(fullRow(id), id).toBe(false);
	});

	it("the needs-a-note line has no box of its own: the bank-status card holds it", () => {
		expect(rule(css, ".dash-w--needs-note")).toBeUndefined();
		expect(body(css, ".dash-status")).toContain("display: grid");
	});

	it("the tiles are raised fills on the inner surface, four across from 56rem, two on a phone", () => {
		expect(body(css, ".dash-tile")).toContain("background: var(--hb-color-surface-inner)");
		expect(body(css, ".dash-tiles")).toContain(
			"grid-template-columns: repeat(auto-fit, minmax(min(100%, 7.5rem), 1fr))",
		);
		// The second `.dash-tiles` rule is the one inside the 56rem media query.
		const all = rules(css).filter((r) => r.selectors.includes(".dash-tiles"));
		expect(all.at(-1)?.body).toContain("repeat(4, minmax(0, 1fr))");
		expect(css).toMatch(/@media \(min-width: 56rem\)\s*\{\s*\.dash-tiles/);
	});

	it("the verdict sits on the inner surface and Savings / Owed match heights", () => {
		expect(body(css, ".dash-w--verdict .hb-answer")).toContain("background: var(--hb-color-surface-inner)");
		expect(body(css, ".dash-w--savings > .card")).toContain("height: 100%");
	});

	it("the phone title cap (14vw) stays on the dashboard alone", () => {
		expect(body(css, ".dash > .page-title")).toContain("font-size: min(var(--hb-text-xl), 14vw)");
	});

	it("tiles keep their outline in forced colours", () => {
		expect(body(forced, ".dash-tile")).toContain("border: 1px solid CanvasText");
	});
});
