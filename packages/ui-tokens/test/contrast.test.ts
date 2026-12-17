import { describe, expect, test } from "vitest";
import { contrastRatio, MIN_DANGER_BUTTON, MIN_ENHANCED, MIN_TEXT, MIN_UI } from "../src/contrast.ts";
import { pairs } from "../src/pairs.ts";
import { AVATAR_TONES, color, colorMoreContrast } from "../src/tokens.ts";

describe("contrastRatio", () => {
	test("matches the WCAG reference values", () => {
		expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
		expect(contrastRatio("#777777", "#777777")).toBe(1);
		expect(contrastRatio("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
	});

	test("rejects colours that aren't #rrggbb", () => {
		expect(() => contrastRatio("red", "#ffffff")).toThrow(/Not a #rrggbb/);
	});

	test("a pair too close in lightness fails the text threshold (the check can fail)", () => {
		expect(contrastRatio("#777777", "#888888")).toBeLessThan(MIN_TEXT);
	});
});

describe.each([
	["default", color],
	["Increase Contrast", colorMoreContrast],
])("every pairing in use meets its minimum (%s)", (_mode, palette) => {
	test.each(pairs.map((p) => [p.use, p] as const))("%s", (_use, p) => {
		expect(contrastRatio(palette[p.fg], palette[p.bg])).toBeGreaterThanOrEqual(p.min);
	});
});

describe("explicit checks", () => {
	test.each([
		["border", "bg"],
		["border", "surfaceRaised"],
		["focus", "bg"],
		["focus", "surfaceRaised"],
	] as const)("%s clears 3:1 on %s", (fg, bg) => {
		expect(contrastRatio(color[fg], color[bg])).toBeGreaterThanOrEqual(MIN_UI);
	});

	test("Increase Contrast only makes things stronger", () => {
		expect(colorMoreContrast.textMuted).toBe(color.text);
		expect(contrastRatio(colorMoreContrast.border, color.surfaceRaised)).toBeGreaterThan(
			contrastRatio(color.border, color.surfaceRaised),
		);
	});
});

describe("Increase Contrast reaches the enhanced level (WCAG 1.4.6, 7:1)", () => {
	const text = ["text", "textMuted", "brand", "good", "tight", "bad"] as const;
	const surfaces = ["bg", "surfaceRaised", "surfaceInner"] as const;

	test.each(text.flatMap((fg) => surfaces.map((bg) => [fg, bg] as const)))("%s text on %s", (fg, bg) => {
		expect(contrastRatio(colorMoreContrast[fg], colorMoreContrast[bg])).toBeGreaterThanOrEqual(MIN_ENHANCED);
	});

	test("dark button text on the periwinkle fill", () => {
		expect(contrastRatio(colorMoreContrast.onBrand, colorMoreContrast.brand)).toBeGreaterThanOrEqual(
			MIN_ENHANCED,
		);
	});

	test("the paler colours keep their hue family (blue stays blue, red red, green green)", () => {
		const channels = (hex: string): [number, number, number] => [
			parseInt(hex.slice(1, 3), 16),
			parseInt(hex.slice(3, 5), 16),
			parseInt(hex.slice(5, 7), 16),
		];
		const [br, , bb] = channels(colorMoreContrast.brand);
		expect(bb).toBeGreaterThan(br);
		const [rr, rg, rb] = channels(colorMoreContrast.bad);
		expect(rr).toBeGreaterThan(rg);
		expect(rr).toBeGreaterThan(rb);
		const [gr, gg, gb] = channels(colorMoreContrast.good);
		expect(gg).toBeGreaterThan(gr);
		expect(gg).toBeGreaterThan(gb);
	});

	test("the focus ring is the same colour as the links", () => {
		expect(colorMoreContrast.focus).toBe(colorMoreContrast.brand);
	});
});

describe("avatar badge colours", () => {
	test("there are eight, all different, so two people rarely share a badge colour", () => {
		const hexes = AVATAR_TONES.map((t) => color[t]);
		expect(hexes).toHaveLength(8);
		expect(new Set(hexes).size).toBe(8);
	});

	test("every colour clears WCAG AA with the glyph or initials drawn on it (4.5:1) and as a shape on every surface (3:1), in both palettes", () => {
		for (const palette of [color, colorMoreContrast]) {
			for (const tone of AVATAR_TONES) {
				expect(contrastRatio(palette.onBrand, palette[tone])).toBeGreaterThanOrEqual(MIN_TEXT);
				for (const surface of ["bg", "surfaceRaised", "surfaceInner"] as const) {
					expect(contrastRatio(palette[tone], palette[surface])).toBeGreaterThanOrEqual(MIN_UI);
				}
			}
		}
	});

	test("each tone is in the pair list against both surfaces and with the glyph colour, so the contrast test above covers it", () => {
		for (const tone of AVATAR_TONES) {
			expect(pairs.some((p) => p.fg === tone && p.bg === "bg")).toBe(true);
			expect(pairs.some((p) => p.fg === tone && p.bg === "surfaceRaised")).toBe(true);
			expect(pairs.some((p) => p.fg === "onBrand" && p.bg === tone && p.min === MIN_TEXT)).toBe(true);
		}
	});
});

describe("the Lynx Ledger's Danger zone button", () => {
	test("dark text on the yellow and on the red fill is 6:1 or better, in both palettes", () => {
		expect(MIN_DANGER_BUTTON).toBe(6);
		for (const palette of [color, colorMoreContrast]) {
			for (const fill of ["tight", "bad"] as const) {
				expect(contrastRatio(palette.onBrand, palette[fill])).toBeGreaterThanOrEqual(MIN_DANGER_BUTTON);
			}
		}
	});

	test("both pairs are in the pair list at 6:1, so the contrast test above keeps them there", () => {
		for (const fill of ["tight", "bad"] as const) {
			expect(pairs.some((p) => p.fg === "onBrand" && p.bg === fill && p.min === MIN_DANGER_BUTTON)).toBe(
				true,
			);
		}
	});

	test("the money colours (red out, green in) are text pairs on both surfaces", () => {
		for (const bg of ["bg", "surfaceRaised"] as const) {
			for (const fg of ["good", "bad"] as const) {
				expect(pairs.some((p) => p.fg === fg && p.bg === bg && p.min >= MIN_TEXT)).toBe(true);
			}
		}
	});
});

describe("money (MR-160): red for out, green for in, on every surface an amount sits on", () => {
	const surfaces = ["bg", "surfaceRaised", "surfaceInner"] as const;
	for (const fg of ["bad", "good"] as const) {
		for (const bg of surfaces) {
			test(`${fg} text on ${bg} is 4.5:1 or better, in the default and the Increase Contrast palettes`, () => {
				expect(pairs.some((p) => p.fg === fg && p.bg === bg && p.min >= MIN_TEXT)).toBe(true);
				expect(contrastRatio(color[fg], color[bg])).toBeGreaterThanOrEqual(MIN_TEXT);
				expect(contrastRatio(colorMoreContrast[fg], colorMoreContrast[bg])).toBeGreaterThanOrEqual(MIN_TEXT);
			});
		}
	}
});
