import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SIDEBAR_FROM_REM } from "../src/use-match-media.ts";

const raw = readFileSync(new URL("../src/app.css", import.meta.url), "utf8");
const css = raw.replace(/\/\*[\s\S]*?\*\//g, "");
const listKit = readFileSync(new URL("../src/components/list-kit.css", import.meta.url), "utf8");
const reconcile = readFileSync(new URL("../src/pages/reconcile/reconcile.css", import.meta.url), "utf8");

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

describe("the sidebar's width", () => {
	it("is 15rem, a fixed width in rem, and the column uses it", () => {
		expect(bodies(css, "body")).toContain("--hb-sidebar-width: 15rem");
		const column = block(css, "@container shell");
		expect(bodies(column, ".site-chrome")).toContain("width: var(--hb-sidebar-width)");
		expect(bodies(column, ".site-chrome")).toContain("position: sticky");
		expect(bodies(column, ".site-chrome")).toContain("height: 100dvh");
		expect(bodies(column, ".site-chrome")).toContain("overflow-y: auto");
	});

	it("is a column from the same width the script switches at, counted in the page's own rem (a container query, not a media query)", () => {
		expect(SIDEBAR_FROM_REM).toBe(74);
		expect(css).toContain(`@container shell (min-width: ${String(SIDEBAR_FROM_REM)}rem)`);
		expect(bodies(css, ".shell")).toContain("container: shell / inline-size");
		// No media query decides it: a media query counts the browser's rem, so larger text would not move it.
		expect(css).not.toMatch(/@media[^{]*min-width:\s*74rem/);
	});

	it("leaves the page 59rem, the width its own wide layouts (56rem tables, 60rem Ledger days) were drawn for, less one rem", () => {
		expect(SIDEBAR_FROM_REM - 15).toBeGreaterThanOrEqual(59);
	});

	it("moves the page's 64rem and 70rem layouts out by the sidebar's 15rem, so they get the width they were made for", () => {
		const threeColumns = "@media (min-width: 64rem) and (max-width: 73.99rem), (min-width: 79rem)";
		expect(css).toContain(threeColumns);
		expect(reconcile).toContain(threeColumns);
		expect(listKit).toContain("@media (min-width: 70rem) and (max-width: 73.99rem), (min-width: 85rem)");
		// The stop just under the sidebar is the same number everywhere.
		expect(css).toContain("max-width: 73.99rem");
	});

	it("never lets the page or the column scroll sideways: every track shrinks", () => {
		expect(bodies(css, ".shell-page")).toContain("min-width: 0");
		expect(bodies(css, ".shell-body")).toContain("min-width: 0");
		expect(bodies(css, ".site-chrome")).toContain("min-width: 0");
	});
});

describe("the phone's panel", () => {
	it("is a modal dialog at the left edge, the full height, with at least 44px of the page left to press on", () => {
		const open = bodies(css, "dialog.site-panel[open]");
		expect(open).toContain("position: fixed");
		expect(open).toContain("inset: 0 auto 0 0");
		expect(open).toContain("height: 100dvh");
		expect(open).toContain("width: min(20rem, calc(100% - 44px))");
		expect(open).toContain("overflow-y: auto");
		expect(open).toContain("overscroll-behavior: contain");
		// Its own box has no padding, so a press that lands on the dialog is a press on the page behind it.
		expect(bodies(css, "dialog.site-panel")).toContain("padding: 0");
	});

	it("locks the page's scroll while a modal panel is open, and only then", () => {
		expect(bodies(css, "html:has(dialog.site-panel:modal)")).toContain("overflow: hidden");
	});

	it("keeps the scrollbar's room while the page's scroll is locked, so the width the script measures does not jump past 74rem and shut the panel it just opened", () => {
		expect(bodies(css, "html:has(dialog.site-panel:modal)")).toContain("scrollbar-gutter: stable");
	});

	it("has no animation, transition or keyframes anywhere", () => {
		expect(css).not.toMatch(/\b(transition|animation|@keyframes)\b/);
	});

	it("paints in tokens only: no colour literal", () => {
		expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
		expect(css).not.toMatch(/\brgba?\(/);
	});
});

describe("the sidebar's rows", () => {
	it("are 44px targets: links, the Menu and Close buttons and the foot's Account link", () => {
		for (const selector of [".sidebar-link", ".site-menu-button", ".site-panel-close", ".sidebar-foot-link"])
			expect(bodies(css, selector), selector).toContain("min-height: var(--hb-target-min)");
	});

	it("mark the current page with a bar (a border that is clear on the other rows, so nothing moves), bold, and a background", () => {
		expect(bodies(css, ".sidebar-link")).toContain("border-inline-start: 4px solid transparent");
		const current = bodies(css, '.sidebar-link[aria-current="page"]');
		expect(current).toContain("font-weight: 700");
		expect(current).toContain("border-inline-start-color: var(--hb-color-brand)");
		expect(current).toContain("background: var(--hb-color-surface-inner)");
	});

	it("keep the bar, bold words and an outline in forced colours, with system colours", () => {
		const forced = block(css, "@media (forced-colors: active) {\n\t.sidebar-link {");
		expect(bodies(forced, '.sidebar-link[aria-current="page"]')).toContain(
			"border-inline-start-color: LinkText",
		);
		expect(bodies(forced, '.sidebar-link[aria-current="page"]')).toContain("outline: 2px solid LinkText");
		expect(bodies(forced, ".sidebar-badge")).toContain("border-color: CanvasText");
		// Forced colours draw a clear border in a system colour: the other rows' bar is painted as the background so only one shows.
		expect(bodies(forced, ".sidebar-link")).toContain("border-inline-start-color: Canvas");
	});

	it("let the gallery's rem-wide sidebar states shrink to a small screen at large text (a minmax(0, 1fr) column), never the page scrolling", () => {
		const rule =
			/\.gallery-state:has\(> \.gallery-sidebar, > \.gallery-panel, > \.gallery-phone-header\) \{([^}]*)\}/.exec(
				css,
			);
		expect(rule?.[1]).toContain("grid-template-columns: minmax(0, 1fr)");
	});

	it("have no groups: no summary rows or chevrons are styled any more", () => {
		expect(css).not.toContain("sidebar-group");
		expect(css).not.toContain("site-account");
	});

	it("draw the badge as a bordered pill with a written number, in tokens", () => {
		const badge = bodies(css, ".sidebar-badge");
		expect(badge).toContain("border: 2px solid var(--hb-color-brand)");
		expect(badge).toContain("background: var(--hb-color-brand)");
		expect(badge).toContain("color: var(--hb-color-on-brand)");
		expect(badge).toContain("font-weight: 700");
	});

	it("use the sidebar's padding that never takes more than 3% of the width, so large text on a 320px phone keeps its room", () => {
		for (const selector of [".sidebar-link", ".site-panel-body"])
			expect(bodies(css, selector), selector).toContain("var(--hb-gutter-s)");
	});
});

describe("the foot's Account link", () => {
	it("is pinned to the bottom of the column, inside the sidebar's width, with no pop-up panel", () => {
		expect(bodies(css, ".sidebar-foot")).toContain("margin-top: auto");
		expect(css).not.toContain("bottom: calc(100% + var(--hb-space-1))");
	});

	it("is the width of the sidebar, a 44px link whose name and second line wrap", () => {
		const link = bodies(css, ".sidebar-foot-link");
		expect(link).toContain("width: 100%");
		expect(link).toContain("min-height: var(--hb-target-min)");
		expect(bodies(css, ".sidebar-foot-text")).toContain("overflow-wrap: anywhere");
	});

	it("marks the Account page and the pages it leads to with a bar and bold words, never colour alone", () => {
		const here = bodies(css, ".sidebar-foot-link--section");
		expect(here).toContain("border-inline-start-color: var(--hb-color-brand)");
		expect(here).toContain("background: var(--hb-color-surface-inner)");
		expect(bodies(css, ".sidebar-foot-link--section .sidebar-foot-name")).toContain("font-weight: 700");
		expect(bodies(css, '.sidebar-foot-link[aria-current="page"] .sidebar-foot-name')).toContain(
			"font-weight: 700",
		);
	});
});

describe("the header", () => {
	it("is a wrapping row (Menu, brand, then the login on a row of its own), so nothing overlaps at 320px or 310% text", () => {
		const header = bodies(css, ".site-header");
		expect(header).toContain("display: flex");
		expect(header).toContain("flex-wrap: wrap");
		expect(bodies(css, ".site-header .site-person")).toContain("flex: 0 0 100%");
		expect(bodies(css, ".site-header .site-brand")).toContain("flex-wrap: wrap");
		expect(bodies(css, ".site-header .site-brand")).toContain("min-width: 0");
	});

	it("is the top of the column from 74rem, with the login under the brand", () => {
		const column = block(css, "@container shell");
		expect(bodies(column, ".site-header")).toContain("flex-direction: column");
		expect(bodies(column, ".site-header .site-person")).toContain("flex: none");
	});
});

describe("print", () => {
	it("leaves out the sidebar, the panel and the Menu button", () => {
		expect(block(css, "@media print {\n\t.site-chrome")).toContain("display: none");
	});
});
