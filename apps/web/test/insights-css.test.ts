import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/dashboard/insights.css", import.meta.url), "utf8").replace(
	/\/\*[\s\S]*?\*\//g,
	"",
);

/** The declarations of the first rule whose selector list holds exactly `selector`. */
function body(selector: string, source = css): string {
	for (const m of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		if ((m[1] ?? "").split(",").some((sel) => sel.trim() === selector)) return m[2] ?? "";
	}
	return "";
}

/** The inside of the first at-rule that starts with `head`. */
function block(head: string): string {
	const at = css.indexOf(head);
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

describe("the Insights widgets' sheet", () => {
	it("draws a bar's length from one custom property, set through the CSSOM (no style attribute is needed or allowed)", () => {
		expect(body(".dash-bar-fill")).toContain("width: var(--dash-bar, 0%)");
		expect(css).not.toMatch(/\bwidth:\s*\d+%/);
	});

	it("has no animation, no transition, no shadow and no canvas", () => {
		expect(css).not.toMatch(/animation|transition|box-shadow|canvas|@keyframes/);
	});

	it("keeps the amount on one line and lets the name wrap, so a big amount never pushes the card sideways", () => {
		expect(body(".dash-bar-amount")).toContain("white-space: nowrap");
		expect(body(".dash-bar-name")).toContain("overflow-wrap: anywhere");
		expect(body(".dash-bar")).toContain("minmax(0, 1fr) auto");
	});

	it("moves a whole word down before it breaks one, so an amount's minus is never left at the end of a line", () => {
		expect(body(".dash-insight p")).toContain("overflow-wrap: break-word");
		expect(body(".dash-trend-head")).toContain("overflow-wrap: break-word");
		// An amount is one word (the minus may break from its figure in the Unicode rules), unless the card is narrower than one.
		expect(body(".dash-insight .hb-money")).toContain("white-space: nowrap");
		expect(body(".dash-insight .hb-money", block("@container (max-width: 16rem)"))).toContain(
			"overflow-wrap: anywhere",
		);
	});

	it("is one column until the card is wide, by a container query on the card (not the page), so text size narrows it too", () => {
		expect(css).not.toMatch(/@media\s*\([^)]*(min|max)-width/);
		const room = block("@container (min-width: 36rem)");
		expect(room).toContain("repeat(2, minmax(0, 1fr))");
		expect(body(".dash-in-columns")).toContain("grid-template-columns: minmax(0, 1fr)");
		expect(room).toContain(".dash-bar-track");
	});

	it("keeps the bar's track outlined and fills it with the text colour in forced colours", () => {
		const forced = block("@media (forced-colors: active)");
		expect(body(".dash-bar-track", forced)).toContain("border-color: CanvasText");
		expect(body(".dash-bar-fill", forced)).toContain("background: CanvasText");
		expect(body(".dash-bar-fill", forced)).toContain("forced-color-adjust: none");
		expect(forced).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(|var\(--hb-color/i);
	});

	it("draws the track with a visible outline, so an empty bar still shows its scale", () => {
		expect(body(".dash-bar-track")).toContain("border: 1px solid var(--hb-color-border)");
	});

	it("uses only tokens that exist (the generated token sheet declares each)", () => {
		const tokens = readFileSync(new URL("../../../packages/ui-tokens/tokens.css", import.meta.url), "utf8");
		for (const m of css.matchAll(/var\((--hb-[a-z0-9-]+)/g)) {
			const name = m[1] ?? "";
			expect(tokens.includes(`${name}:`), name).toBe(true);
		}
	});
});
