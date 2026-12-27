import { describe, expect, it } from "vitest";
import { PAGES, between, read, readHtml } from "./support.ts";

// What the landing page promises, checked on the source: always dark, no script and no inline style (its CSP forbids
// both), one h1, in-order headings, every image and icon accounted for, only the links it should have.

const ALLOWED_HOSTS = new Set(["code.benweese.com", "github.com"]);

describe.each(PAGES)("%s", (file) => {
	const html = readHtml(file);

	it("is a dark page: no theme switch, no light colours", () => {
		expect(html).toMatch(/<meta name="color-scheme" content="dark"\/?>/);
		expect(html).not.toMatch(/<select|data-theme|prefers-color-scheme\s*:\s*light|color-scheme\s*:\s*light/i);
		expect(read("src/landing.css")).not.toMatch(/prefers-color-scheme|color-scheme\s*:\s*light|data-theme/i);
	});

	it("has no script and no inline style", () => {
		expect(html).not.toMatch(/<script/i);
		expect(html).not.toMatch(/<style/i);
		expect(html).not.toMatch(/\sstyle\s*=/i);
		expect(html).not.toMatch(/\son[a-z]+\s*=/i);
		expect(html).not.toMatch(/javascript:/i);
	});

	it("says visits are counted, and never claims there is no tracking or outside script", () => {
		const text = html.replace(/\s+/g, " ");
		expect(text).toContain("Cloudflare Web Analytics");
		expect(text).toContain("no cookies");
		expect(text).not.toMatch(
			/no tracking|no script|collects nothing|sends nothing|nothing from other sites/i,
		);
	});

	it("is one English page with one main landmark, one h1 and a skip link before the header", () => {
		expect(html).toMatch(/<html lang="en">/);
		expect(html.match(/<main\b/g)).toHaveLength(1);
		expect(html.match(/<h1\b/g)).toHaveLength(1);
		expect(html.match(/<header\b/g)).toHaveLength(1);
		expect(html.match(/<footer\b/g)).toHaveLength(1);
		expect(html.indexOf('<a class="skip" href="#main">')).toBeGreaterThan(-1);
		expect(html.indexOf('<a class="skip"')).toBeLessThan(html.indexOf("<header"));
		expect(html).toContain('<main id="main"');
		expect(html).toMatch(/<title>[^<]{10,}<\/title>/);
	});

	it("never skips a heading level", () => {
		const levels = [...html.matchAll(/<h([1-6])\b/g)].map((m) => Number(m[1]));
		expect(levels[0]).toBe(1);
		for (let i = 1; i < levels.length; i++) expect(levels[i]).toBeLessThanOrEqual((levels[i - 1] ?? 0) + 1);
	});

	it("gives every image an alt attribute and a size", () => {
		const imgs = [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
		expect(imgs.length).toBeGreaterThan(0);
		for (const img of imgs) {
			expect(img).toMatch(/\salt="/);
			expect(img).toMatch(/\swidth="\d+"/);
			expect(img).toMatch(/\sheight="\d+"/);
		}
	});

	it("has unique ids, and every label, anchor and icon points at something", () => {
		const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1] ?? "");
		expect(new Set(ids).size).toBe(ids.length);
		for (const m of html.matchAll(/aria-labelledby="([^"]+)"/g))
			for (const id of (m[1] ?? "").split(" ")) expect(ids, `aria-labelledby ${id}`).toContain(id);
		for (const m of html.matchAll(/href="#([^"]+)"/g)) expect(ids, `anchor #${m[1] ?? ""}`).toContain(m[1]);
		for (const m of html.matchAll(/<use href="#([^"]+)"/g))
			expect(ids, `icon #${m[1] ?? ""}`).toContain(m[1]);
		for (const m of html.matchAll(/<svg class="icon"[^>]*>/g)) expect(m[0]).toMatch(/aria-hidden="true"/);
	});

	it("links only to this site, the demo, the docs site and the source", () => {
		const urls = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1] ?? "");
		for (const url of urls) {
			if (url.startsWith("#") || url.startsWith("/") || url === "%DEMO_URL%") continue;
			const host = /^https:\/\/([^/]+)/.exec(url)?.[1];
			expect(host && ALLOWED_HOSTS.has(host), `unexpected link ${url}`).toBe(true);
		}
		expect(html).not.toMatch(/http:\/\//);
		expect(html).toContain("%DEMO_URL%");
	});
});

describe("index.html", () => {
	const html = readHtml("index.html");

	it("answers yes, ask and no each with an icon and words", () => {
		for (const [id, icon, words] of [
			["v-yes", "i-yes", "Yes, there’s room"],
			["v-ask", "i-ask", "Ask Gomez first"],
			["v-no", "i-no", "No, not right now"],
		] as const) {
			const h3 = between(html, `<h3 id="${id}">`, "</h3>");
			expect(h3, id).toContain(`#${icon}`);
			expect(h3, id).toContain(words);
		}
	});

	it("marks every transaction state with an icon and a word", () => {
		for (const [word, icon] of [
			["Posted", "i-posted"],
			["Pending", "i-pending"],
			["Planned", "i-planned"],
		] as const)
			expect(html).toContain(`<use href="#${icon}"/></svg>${word}</span>`);
	});

	it("says it is early and not open to sign-ups, and never claims full accessibility", () => {
		expect(html).toMatch(/isn’t taking sign-ups/);
		// (The page may name the claim it refuses to make, in curly quotes.)
		expect(html).not.toMatch(/(?<!“)\bfully accessible|WCAG[^.]*compliant|\bis accessible\b/i);
		expect(html).toMatch(/aims to meet WCAG 2\.2 AA/);
	});

	it("uses the made-up Addams household only", () => {
		for (const name of ["Gomez", "Morticia", "Pugsley"]) expect(html).toContain(name);
		expect(html).toMatch(/made-up Addams household/);
	});
});

describe("privacy: public code, no personal data", () => {
	const files = [
		"index.html",
		"404.html",
		"src/landing.css",
		"package.json",
		"wrangler.jsonc",
		"public/_headers",
		"vite.config.ts",
	];
	it.each(files)("%s holds no real name, domain, id, address or long number", (file) => {
		const text = read(file);
		expect(text).not.toMatch(/\bBen\b/);
		// Built from parts so this file doesn't hold the words it forbids.
		for (const word of ["nobs" + "budget", "budget" + "bob"]) expect(text.toLowerCase()).not.toContain(word);
		expect(text).not.toMatch(/\bPAR-\d/);
		expect(text).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/);
		expect(text).not.toMatch(/\d{9,}/);
	});
});
