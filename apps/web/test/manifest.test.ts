import { existsSync, readFileSync } from "node:fs";
import { color } from "@home-budget/ui-tokens";
import { expect, test } from "vitest";
import { APP_NAME } from "../src/app-name.ts";
import html from "../index.html?raw";
import manifestText from "../public/manifest.webmanifest?raw";
import { decodePng, pixelAt } from "./support/png.ts";

interface ManifestIcon {
	src: string;
	sizes: string;
	type: string;
	purpose: string;
}

function isIcon(x: unknown): x is ManifestIcon {
	return (
		typeof x === "object" &&
		x !== null &&
		["src", "sizes", "type", "purpose"].every((k) => typeof Reflect.get(x, k) === "string")
	);
}

const manifest: unknown = JSON.parse(manifestText);
const field = (key: string): unknown =>
	typeof manifest === "object" && manifest !== null ? Reflect.get(manifest, key) : undefined;
const rawIcons = field("icons");
const icons: ManifestIcon[] = Array.isArray(rawIcons) ? rawIcons.filter(isIcon) : [];

// Every icon in public/icons as a base64 data URL (Vite inlines them), so no Node file APIs are needed.
const iconFiles = import.meta.glob<string>("../public/icons/*", {
	query: "?inline",
	import: "default",
	eager: true,
});
const iconBytes = (src: string): Uint8Array => readFileSync(new URL(`../public${src}`, import.meta.url));
const hexToRgb = (hex: string): [number, number, number] => [
	parseInt(hex.slice(1, 3), 16),
	parseInt(hex.slice(3, 5), 16),
	parseInt(hex.slice(5, 7), 16),
];
const iconData = (src: string): string | undefined => iconFiles[`../public${src}`];

/** Width × height from a PNG's IHDR chunk (bytes 16–23). */
function pngSize(src: string): string {
	const data = iconData(src) ?? "";
	const bytes = Uint8Array.from(atob(data.slice(data.indexOf(",") + 1, data.indexOf(",") + 1 + 44)), (c) =>
		c.charCodeAt(0),
	);
	const view = new DataView(bytes.buffer);
	return `${String(view.getUint32(16))}x${String(view.getUint32(20))}`;
}

test("the manifest's icons all parse", () => {
	expect(Array.isArray(rawIcons) && icons.length === rawIcons.length).toBe(true);
});

test("names, start, scope and display", () => {
	expect(field("name")).toBe(APP_NAME);
	expect(field("short_name")).toBe(APP_NAME);
	expect(APP_NAME.length).toBeLessThanOrEqual(12);
	expect(field("id")).toBe("/");
	expect(field("start_url")).toBe("/");
	expect(field("scope")).toBe("/");
	expect(field("display")).toBe("standalone");
});

test("no orientation lock (the app turns with the phone)", () => {
	expect(field("orientation")).toBeUndefined();
});

test("colours come from the tokens", () => {
	expect(field("background_color")).toBe(color.bg);
	expect(field("theme_color")).toBe(color.bg);
	expect(html).toContain(`<meta name="theme-color" content="${color.bg}" />`);
});

test("every icon file exists, and each PNG's real size matches its declared size", () => {
	for (const icon of icons) {
		expect(iconData(icon.src), icon.src).toBeDefined();
		if (icon.type === "image/png") expect(pngSize(icon.src), icon.src).toBe(icon.sizes);
	}
});

test("purposes: 192 and 512 as 'any', the maskable 512 on its own, never 'any maskable' on one icon", () => {
	for (const icon of icons) expect(["any", "maskable"]).toContain(icon.purpose);
	expect(icons.filter((i) => i.purpose === "any").map((i) => i.sizes)).toEqual(
		expect.arrayContaining(["192x192", "512x512"]),
	);
	expect(icons.filter((i) => i.purpose === "maskable").map((i) => i.sizes)).toEqual(["512x512"]);
});

test("index.html links the manifest, the icons and the iOS title", () => {
	expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
	expect(html).toContain('<link rel="apple-touch-icon" href="/icons/budget-bob-icon-180.png" />');
	expect(pngSize("/icons/budget-bob-icon-180.png")).toBe("180x180");
	expect(html).toContain(`<meta name="apple-mobile-web-app-title" content="${APP_NAME}" />`);
});

test("the description is the same in the manifest and index.html", () => {
	// Prettier may wrap the tag over several lines, so match the attribute, not the exact line.
	const inHtml = /<meta\s+name="description"\s+content="([^"]*)"/.exec(html)?.[1];
	expect(inHtml, "index.html has no description meta").toBeDefined();
	expect(inHtml).toBe(field("description"));
});

test("the maskable icon's art stays inside the 80% safe circle: everything outside it is the background colour", () => {
	// The brand's maskable art is scaled to 72% on the charcoal background; launchers crop to a circle of 80%.
	const png = decodePng(iconBytes("/icons/budget-bob-icon-maskable-512.png"));
	const bg = hexToRgb(color.bg);
	const centre = png.width / 2;
	const safeRadius = 0.4 * png.width;
	let outside = 0;
	let artInside = 0;
	for (let y = 0; y < png.height; y++) {
		for (let x = 0; x < png.width; x++) {
			const [r, g, b] = pixelAt(png, x, y);
			const isBackground = Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(b - bg[2]) <= 12;
			if (Math.hypot(x + 0.5 - centre, y + 0.5 - centre) > safeRadius) {
				outside++;
				expect(isBackground, `pixel ${String(x)},${String(y)} is art outside the safe zone`).toBe(true);
			} else if (!isBackground) {
				artInside++;
			}
		}
	}
	expect(outside).toBeGreaterThan(0);
	expect(artInside, "the maskable icon has no art at all").toBeGreaterThan(1000);
});

test("every icon's corners are the background colour (a full-bleed square, no rounded corners of its own)", () => {
	const bg = hexToRgb(color.bg);
	for (const name of ["512", "192", "180", "maskable-512", "1024"]) {
		const png = decodePng(iconBytes(`/icons/budget-bob-icon-${name}.png`));
		for (const [x, y] of [
			[0, 0],
			[png.width - 1, 0],
			[0, png.height - 1],
			[png.width - 1, png.height - 1],
		] as const) {
			const [r, g, b] = pixelAt(png, x, y);
			expect(
				Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(b - bg[2]),
				`${name} corner ${String(x)},${String(y)}`,
			).toBeLessThanOrEqual(12);
		}
	}
});

test("index.html's favicons exist: a 32 and a 48 PNG, and favicon.ico", () => {
	for (const size of [32, 48]) {
		expect(html).toContain(
			`href="/icons/favicon-${String(size)}.png" sizes="${String(size)}x${String(size)}"`,
		);
		expect(pngSize(`/icons/favicon-${String(size)}.png`)).toBe(`${String(size)}x${String(size)}`);
	}
	expect(html).toContain('<link rel="icon" href="/favicon.ico"');
	expect(existsSync(new URL("../public/favicon.ico", import.meta.url))).toBe(true);
	expect(html).not.toContain("image/svg+xml");
});

test("the docs site's favicons and mark are byte-for-byte the app's", () => {
	const pairs = [
		["icons/favicon-32.png", "favicon-32.png"],
		["icons/favicon-48.png", "favicon-48.png"],
		["icons/budget-bob-icon-192.png", "budget-bob-icon-192.png"],
		["favicon.ico", "favicon.ico"],
	] as const;
	for (const [app, docs] of pairs) {
		const fromApp = readFileSync(new URL(`../public/${app}`, import.meta.url));
		const fromDocs = readFileSync(new URL(`../../../docs/public/${docs}`, import.meta.url));
		expect(fromDocs.equals(fromApp), docs).toBe(true);
	}
});
