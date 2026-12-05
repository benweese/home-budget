import { existsSync, readFileSync } from "node:fs";
import { color } from "@home-budget/ui-tokens";
import { expect, test } from "vitest";
import { decodePng, isPng, pixelAt, pngDimensions } from "./support/png.ts";

const dir = new URL("../public/brand/cloudflare-access/", import.meta.url);
const read = (name: string): Uint8Array => readFileSync(new URL(name, dir));

const LOGOS = [
	["access-logo-512.png", 512, 512],
	["access-logo-256.png", 256, 256],
	["access-logo-wide.png", 640, 160],
] as const;

test.each(LOGOS)("%s exists, is a PNG and is %ix%i", (name, width, height) => {
	expect(existsSync(new URL(name, dir)), name).toBe(true);
	const bytes = read(name);
	expect(isPng(bytes)).toBe(true);
	expect(pngDimensions(bytes)).toEqual({ width, height });
});

test("the 512 logo is the brand's 512 icon, byte for byte", () => {
	const icon = readFileSync(new URL("../public/icons/budget-bob-icon-512.png", import.meta.url));
	expect(Buffer.from(read("access-logo-512.png")).equals(icon)).toBe(true);
});

test("the wide logo sits on the charcoal background (its corners match the suggested page colour)", () => {
	const png = decodePng(read("access-logo-wide.png"));
	const hex = color.bg;
	const want = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
	for (const [x, y] of [
		[0, 0],
		[png.width - 1, 0],
		[0, png.height - 1],
		[png.width - 1, png.height - 1],
	] as const) {
		const [r, g, b] = pixelAt(png, x, y);
		expect(
			Math.abs(r - (want[0] ?? 0)) + Math.abs(g - (want[1] ?? 0)) + Math.abs(b - (want[2] ?? 0)),
		).toBeLessThanOrEqual(6);
	}
});

test("the README names the files and the page colour, and carries no email or web address", () => {
	const readme = readFileSync(new URL("README.md", dir), "utf8");
	for (const [name] of LOGOS) expect(readme).toContain(name);
	expect(readme).toContain(color.bg);
	expect(readme).toContain("Budget Bob");
	expect(readme).not.toMatch(/@|https?:\/\//);
});
