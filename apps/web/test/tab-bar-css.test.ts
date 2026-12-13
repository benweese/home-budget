import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const srcDir = new URL("../src/", import.meta.url).pathname;
const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, "");
const css = strip(readFileSync(new URL("../src/app.css", import.meta.url), "utf8"));
const components = strip(readFileSync(new URL("../src/components/components.css", import.meta.url), "utf8"));

/** Every rule whose selector list has exactly `selector`, joined. */
function bodies(source: string, selector: string): string {
	return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
		.filter((m) => (m[1] ?? "").split(",").some((sel) => sel.trim() === selector))
		.map((m) => m[2] ?? "")
		.join("\n");
}
/** The text of the first block that starts with `opener` (balanced braces). */
function block(source: string, opener: string): string {
	const start = source.indexOf(opener);
	if (start < 0) return "";
	let depth = 0;
	for (let i = source.indexOf("{", start); i < source.length; i++) {
		if (source[i] === "{") depth += 1;
		if (source[i] === "}") {
			depth -= 1;
			if (depth === 0) return source.slice(source.indexOf("{", start) + 1, i);
		}
	}
	return "";
}
function cssFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const full = path.join(dir, name);
		if (statSync(full).isDirectory()) return cssFiles(full);
		return name.endsWith(".css") ? [full] : [];
	});
}

describe("the phone's tab bar", () => {
	it("is fixed to the bottom edge, full width, with the home indicator's safe area padded", () => {
		const bar = bodies(css, ".tab-bar");
		expect(bar).toContain("position: fixed");
		expect(bar).toContain("inset-inline: 0");
		expect(bar).toContain("inset-block-end: 0");
		expect(bar).toContain("padding-block-end: env(safe-area-inset-bottom)");
		expect(bar).toContain("padding-inline: env(safe-area-inset-left) env(safe-area-inset-right)");
		expect(bar).toContain("container-type: inline-size");
	});

	it("is five equal columns that may shrink (minmax(0, 1fr)), so 320px and large text never push the page sideways", () => {
		const list = bodies(css, ".tab-bar-list");
		expect(list).toContain("display: grid");
		expect(list).toContain("grid-auto-flow: column");
		expect(list).toContain("grid-auto-columns: minmax(0, 1fr)");
		expect(bodies(css, ".tab-bar-item")).toContain("min-width: 0");
	});

	it("makes every tab a target at least 56px tall, the full width of its column (a fifth of 320px is 64px)", () => {
		const tab = bodies(css, ".tab-bar-tab");
		expect(tab).toContain("min-height: 56px");
		expect(tab).toContain("height: 100%");
		expect(tab).toContain("width: 100%");
		expect(tab).toContain("min-width: 0");
	});

	it("sizes the icon in em (so it grows with the text) and stops it at half a column", () => {
		const icon = bodies(css, ".tab-bar-tab .hb-icon");
		expect(icon).toContain("width: min(1.75em, 10cqw)");
		expect(icon).toContain("height: min(1.75em, 10cqw)");
	});

	it("marks the current tab with a bar on top, a background and bold, for the page and for a section alike", () => {
		expect(bodies(css, ".tab-bar-tab")).toContain("border-block-start: 4px solid transparent");
		const here = bodies(css, ".tab-bar-tab[aria-current]");
		expect(here).toContain("border-block-start-color: var(--hb-color-brand)");
		expect(here).toContain("background: var(--hb-color-surface-inner)");
		expect(here).toContain("font-weight: 700");
	});

	it("keeps the focus ring inside the tab, where the screen's edge and the bar's cannot cut it off", () => {
		expect(bodies(css, ".tab-bar-tab:focus-visible")).toContain("outline-offset: -4px");
	});

	it("keeps the bar, an outline and system colours in forced colours, and paints the other tabs' bar as the background", () => {
		const forced = block(css, "@media (forced-colors: active) {\n\t.tab-bar {");
		expect(bodies(forced, ".tab-bar-tab")).toContain("border-block-start-color: Canvas");
		const here = bodies(forced, ".tab-bar-tab[aria-current]");
		expect(here).toContain("border-block-start-color: LinkText");
		expect(here).toContain("outline: 2px solid LinkText");
	});

	it("draws the optional words small enough to share a column and wrapping inside it", () => {
		const word = bodies(css, ".tab-bar-word");
		expect(word).toContain("font-size: 0.875em");
		expect(word).toContain("overflow-wrap: anywhere");
	});

	it("paints the hover tint only where a pointer can really hover (iOS leaves :hover stuck after a press)", () => {
		// Outside the media block no rule may style :hover, so a tab never looks current just because it was pressed.
		const outside = css.replace(block(css, "@media (hover: hover)"), "");
		expect(outside).not.toContain(".tab-bar-tab:hover");
		expect(bodies(block(css, "@media (hover: hover)"), ".tab-bar-tab:hover")).toContain(
			"background: var(--hb-color-surface-inner)",
		);
	});

	it("never hides the bar while a field has focus (a hardware keyboard, VoiceOver or Switch Control still need it)", () => {
		expect(css).not.toMatch(/:focus[^{]*\.tab-bar|\.tab-bar[^{]*:focus\b(?!-visible)/);
		expect(bodies(css, ".tab-bar")).not.toContain("visibility");
		expect(css).not.toContain("pointer: coarse");
	});

	it("drops the bold icon's soft fill in forced colours, where it would be a solid block (stroke and outline still mark the tab)", () => {
		const forced = block(components, "@media (forced-colors: active) {\n\t.hb-icon--bold");
		expect(bodies(forced, ".hb-icon--bold")).toContain("fill: none");
	});

	it("is left off paper", () => {
		expect(block(css, "@media print {\n\t.site-chrome")).toContain(".tab-bar");
	});

	it("gives the page room for the bar: bottom padding and scroll padding of the bar's measured height, none where there is no bar", () => {
		expect(bodies(css, ".shell-page")).toContain(
			"padding-block-end: calc(var(--hb-tabbar-h, 0px) + var(--hb-toast-h, 0px))",
		);
		expect(bodies(css, "html")).toContain(
			"scroll-padding-block-end: calc(var(--hb-tabbar-h, 0px) + var(--hb-toast-h, 0px))",
		);
	});

	it("has no animation or transition and no colour literal", () => {
		const rules = [".tab-bar", ".tab-bar-tab", ".tab-bar-tab[aria-current]", ".tab-bar-word"]
			.map((selector) => bodies(css, selector))
			.join("\n");
		expect(rules).not.toMatch(/transition|animation|#[0-9a-fA-F]{3,8}\b|rgba?\(/);
	});
});

describe("anything else fixed to the screen", () => {
	// The tab bar covers the bottom of the screen on a phone. A second fixed or sticky box at the bottom would sit under it, so the
	// only fixed boxes are the bar, the change notices' host (which sits above the bar by the bar's height) and the modal panel (top layer), and the dashboard's edit bar is sticky at the TOP. A new one
	// at the bottom must sit above the bar by `var(--hb-tabbar-h, 0px)`, and be named here.
	it("is only the tab bar and the panel; no other rule pins a box to the bottom edge", () => {
		const offenders: string[] = [];
		for (const file of cssFiles(srcDir)) {
			const source = strip(readFileSync(file, "utf8"));
			for (const m of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
				const selector = (m[1] ?? "")
					.trim()
					.split(/\s*\n\s*/)
					.join(" ");
				const body = m[2] ?? "";
				if (!/position:\s*(fixed|sticky)/.test(body)) continue;
				const label = `${path.basename(file)}: ${selector}`;
				const pinsBottom = /(inset-block-end|bottom)\s*:/.test(body) || /inset:\s*0\s+0\s+0/.test(body);
				if (pinsBottom && !/\.tab-bar$|dialog\.site-panel\[open\]/.test(selector)) {
					const aboveBar = /\.toast-host$/.test(selector) && body.includes("var(--hb-tabbar-h, 0px)");
					if (!aboveBar) offenders.push(label);
				}
			}
		}
		expect(offenders).toEqual([]);
	});
});
