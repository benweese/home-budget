import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const css = readFileSync(new URL("../base.css", import.meta.url), "utf8");
const htmlRule = /\nhtml \{([^}]*)\}/.exec(css)?.[1] ?? "";

test("the root font is declared in the safe order: 100%, then -apple-system-body, then family + line height", () => {
	const order = ["font-size: 100%", "font: -apple-system-body", "font-family:", "line-height:"].map((d) =>
		htmlRule.indexOf(d),
	);
	expect(order.every((i) => i >= 0)).toBe(true);
	expect([...order].sort((a, b) => a - b)).toEqual(order);
});

test("the font is self-hosted from the npm package, Latin only, never a remote URL", () => {
	expect(css).toContain(
		"@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2",
	);
	expect(css).not.toMatch(/url\(["']?https?:/);
});

test("amounts use tabular numerals and Smart Invert has no special rules", () => {
	expect(css).toMatch(/\.hb-amount \{\s*font-variant-numeric: tabular-nums;/);
	expect(css).not.toMatch(/@media[^{]*inverted-colors/);
});

test("forced colours don't restyle every svg (outline icons would fill solid)", () => {
	expect(css).not.toMatch(/@media \(forced-colors: active\)[^@]*\bsvg\s*\{/);
});

test("money out is the bad colour and money in the good one; forced colours hand both to the system (the sign still says which)", () => {
	expect(css).toMatch(/\.hb-money--out \{\s*color: var\(--hb-color-bad\);/);
	expect(css).toMatch(/\.hb-money--in \{\s*color: var\(--hb-color-good\);/);
	expect(css).not.toMatch(/\.hb-money--zero/);
	expect(css).toMatch(
		/@media \(forced-colors: active\) \{[^@]*\.hb-money--out,\s*\.hb-money--in \{\s*color: inherit;/,
	);
});
