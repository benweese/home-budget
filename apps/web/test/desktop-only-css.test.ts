import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The declarations of the first rule whose selector list is exactly `selector` (outside any @media). */
function body(source: string, selector: string): string {
	for (const m of source.matchAll(/([^{}]+)\{([^{}]*)\}/g))
		if ((m[1] ?? "").split(",").some((s) => s.trim() === selector)) return m[2] ?? "";
	return "";
}

describe("the desktop-only card", () => {
	it("is mobile first: the card shows and the page is display: none until 56rem", () => {
		expect(body(css, ".desktop-only-page")).toContain("display: none");
		expect(body(css, ".desktop-only-phone")).not.toContain("display: none");
		const wide = css.slice(css.indexOf("@media (min-width: 56rem)", css.indexOf(".desktop-only-links")));
		expect(body(wide, ".desktop-only-phone")).toContain("display: none");
		expect(body(wide, ".desktop-only-page")).toContain("display: block");
	});

	it("keeps a visible border in forced colours", () => {
		const forced = css.slice(
			css.indexOf("@media (forced-colors: active)", css.indexOf(".desktop-only-card")),
		);
		expect(body(forced, ".desktop-only-card")).toContain("CanvasText");
	});

	it("has no animation or transition anywhere in the shell's styles", () => {
		expect(css).not.toMatch(/\b(transition|animation|@keyframes)\b/);
	});

	it("the layout link spans the page grid", () => {
		expect(body(css, ".layout-link")).toContain("grid-column: 1 / -1");
	});
});

/** Every rule whose selector list has exactly `selector`, joined (a selector may have a rule more than once). */
function bodies(source: string, selector: string): string {
	return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
		.filter((m) => (m[1] ?? "").split(",").some((sel) => sel.trim() === selector))
		.map((m) => m[2] ?? "")
		.join("\n");
}

describe("the header grid and the Menu", () => {
	it("is a wrapping row under 40rem (Menu and avatar, then the name, then the login) and a one-row grid from 40rem", () => {
		const phone = css.slice(css.indexOf("@media (max-width: 39.99rem)", css.indexOf(".site-header {")));
		expect(body(phone, ".site-header")).toContain("display: flex");
		expect(body(phone, ".site-header")).toContain("flex-wrap: wrap");
		// The picture: Menu, avatar, then the name and mark on a full row, then the login. The page order is unchanged.
		expect(body(phone, ".site-header .site-nav")).toContain("order: 1");
		expect(body(phone, ".site-header .site-account")).toContain("order: 2");
		expect(body(phone, ".site-header .site-brand")).toContain("order: 3");
		expect(body(phone, ".site-header .site-person")).toContain("order: 4");
		expect(body(phone, ".site-header .site-brand")).toContain("flex: 0 0 100%");
		expect(body(phone, ".site-header .site-person")).toContain("flex: 0 0 100%");
		const wide = css.slice(css.indexOf("@media (min-width: 40rem)", css.indexOf(".site-header {")));
		expect(body(wide, ".site-header")).toContain("display: grid");
		expect(body(wide, ".site-header")).toContain('"title menu . person account"');
		expect(body(wide, ".site-header .site-person")).toContain("justify-self: end");
	});

	it("puts the menu bar on its own row under the rest from 56rem", () => {
		const bar = css.slice(css.indexOf("@media (min-width: 56rem)", css.indexOf(".site-header")));
		expect(body(bar, ".site-header")).toContain('"title person account"');
		expect(body(bar, ".site-header")).toContain('"menu menu menu"');
		expect(body(bar, ".site-header .site-nav")).toContain("justify-self: stretch");
	});

	it("asks the avatar only for its own box (the name is a bonus), so the Menu and the avatar share a row at every phone width and wrap only when even that does not fit", () => {
		expect(css).not.toContain("@media (max-width: 21rem)");
		const phone = css.slice(css.indexOf("@media (max-width: 39.99rem)", css.indexOf(".site-header {")));
		const account = body(phone, ".site-header .site-account");
		expect(account).toContain("flex: 1 1 0");
		expect(account).toContain("min-width: calc(2rem + var(--hb-space-1) + var(--hb-space-2) + 4px)");
		expect(body(phone, ".site-header .site-nav")).toContain("flex: none");
	});

	it("keeps every header track shrinkable, so nothing overlaps at 320px or at large text", () => {
		expect(css).toContain("grid-template-columns: auto auto minmax(0, 1fr) auto auto");
		expect(css).toContain("grid-template-columns: minmax(0, 1fr) auto auto");
		expect(body(css, ".site-nav")).toContain("min-width: 0");
	});

	it("has no second copy of the links to hide: the old row and the 56rem switch are gone", () => {
		expect(css).not.toContain(".site-nav-row");
		expect(body(css, ".site-nav-menu")).not.toContain("display: none");
	});

	it("opens the list under the button, right-aligned on a phone and left-aligned from 40rem", () => {
		expect(body(css, ".site-nav-list")).toContain("right: 0");
		const wide = css.slice(css.indexOf("@media (min-width: 40rem)", css.indexOf("\n.site-nav-list {")));
		expect(body(wide, ".site-nav-list")).toContain("left: 0");
	});

	it("opens the avatar menu's panel under its button, right-aligned at every width (the button is at the right edge)", () => {
		const panel = body(css, ".site-account-panel");
		expect(panel).toContain("right: 0");
		expect(panel).toContain("position: absolute");
		expect(panel).toContain("calc(100vw - 2rem)");
	});

	it("draws the avatar button's name at every width, dropping it only when the avatar's own box has no room (a container query, so large text counts); the chevron is from 40rem", () => {
		expect(bodies(css, ".site-account-name")).toContain("display: inline-flex");
		const phone = css.slice(css.indexOf("@media (max-width: 39.99rem)", css.indexOf(".site-header {")));
		expect(body(phone, ".site-header .site-account")).toContain("container-type: inline-size");
		// A container is a stacking context, so it carries the open panel's z-index, or page content paints over the panel.
		expect(body(phone, ".site-header .site-account")).toContain("z-index: 5");
		const room = css.slice(css.indexOf("@container (max-width: 8.99rem)"));
		expect(bodies(room, ".site-account-name")).toContain("display: none");
		// After the rule it overrides, or the name would never drop out.
		expect(css.indexOf("@container (max-width: 8.99rem)")).toBeGreaterThan(
			css.indexOf(".site-account-name {"),
		);
		expect(body(css, ".site-account-chevron")).toContain("display: none");
		const wide = css.slice(css.indexOf("@media (min-width: 40rem)", css.indexOf(".site-account-chevron")));
		expect(body(wide, ".site-account-chevron")).toContain("display: inline-flex");
		expect(body(css, ".site-account-summary")).toContain("min-height: var(--hb-target-min)");
		expect(body(css, ".site-account-summary")).toContain("min-width: var(--hb-target-min)");
	});

	it("opens the phone's Menu list as a sheet under the whole header, between its gutters", () => {
		const phone = css.slice(css.indexOf("@media (max-width: 39.99rem)", css.indexOf(".site-header")));
		expect(body(phone, ".site-header .site-nav")).toContain("position: static");
		expect(body(phone, ".site-header .site-nav-list")).toContain("left: max(var(--hb-gutter)");
		expect(body(phone, ".site-header .site-nav-list")).toContain("right: max(var(--hb-gutter)");
		expect(bodies(css, ".site-header")).toContain("position: relative");
	});

	it("marks the current page in the menu bar with weight and an underline, not colour alone", () => {
		const current = body(css, '.site-menubar-link[aria-current="page"]');
		expect(current).toContain("font-weight: 700");
		expect(current).toContain("underline");
	});

	it("marks the current page with weight and an underline, not colour alone", () => {
		const current = body(css, '.site-nav-link[aria-current="page"]');
		expect(current).toContain("font-weight: 700");
		expect(current).toContain("underline");
	});
});
