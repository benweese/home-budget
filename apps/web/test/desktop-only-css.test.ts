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
