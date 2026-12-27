import { describe, expect, it } from "vitest";
import { build } from "vite";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { demoUrl } from "../vite.config.ts";
import { read, root } from "./support.ts";

describe("wrangler.jsonc: files only", () => {
	const parsed: unknown = JSON.parse(
		read("wrangler.jsonc")
			.split("\n")
			.filter((line) => !line.trimStart().startsWith("//"))
			.join("\n")
			.replace(/,(\s*[}\]])/g, "$1"), // Prettier adds trailing commas to .jsonc
	);
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
		throw new Error("wrangler.jsonc is not an object");
	const config: Record<string, unknown> = Object.fromEntries(Object.entries(parsed));

	it("holds a name, a date, the assets and nothing else", () => {
		expect(Object.keys(config).sort()).toEqual([
			"assets",
			"compatibility_date",
			"name",
			"preview_urls",
			"workers_dev",
		]);
		expect(config["assets"]).toEqual({ directory: "./dist", not_found_handling: "404-page" });
	});

	it("has no Worker code, binding, variable, route, trigger or secret", () => {
		for (const key of [
			"main",
			"d1_databases",
			"r2_buckets",
			"kv_namespaces",
			"vars",
			"routes",
			"route",
			"triggers",
			"services",
			"ai",
			"durable_objects",
			"account_id",
			"secrets",
		])
			expect(config, key).not.toHaveProperty(key);
	});

	it("keeps preview addresses off", () => {
		expect(config["preview_urls"]).toBe(false);
	});
});

describe("public/_headers: the page's own security headers", () => {
	const headers = read("public/_headers");
	const csp = /Content-Security-Policy: (.+)/.exec(headers)?.[1] ?? "";

	it("allows this origin's styles, images and font, and one outside script: Cloudflare's analytics beacon", () => {
		// The whole policy, so nothing else can slip in. No 'self' or inline script: the page has none of its own, and
		// Cloudflare's inline bot check stays blocked. The beacon reports to this site's own /cdn-cgi/rum.
		expect(csp.split("; ")).toEqual([
			"default-src 'none'",
			"script-src https://static.cloudflareinsights.com",
			"connect-src 'self'",
			"style-src 'self'",
			"img-src 'self'",
			"font-src 'self'",
			"base-uri 'none'",
			"form-action 'none'",
			"frame-ancestors 'none'",
			"object-src 'none'",
		]);
	});

	it("sends HSTS, no-sniff, no framing and a referrer policy", () => {
		expect(headers).toMatch(/Strict-Transport-Security: max-age=\d{8,}/);
		expect(headers).toContain("X-Content-Type-Options: nosniff");
		expect(headers).toContain("X-Frame-Options: DENY");
		expect(headers).toMatch(/Referrer-Policy: no-referrer/);
	});
});

describe("the demo's address", () => {
	it("is a placeholder host in an ordinary build, never a real one", () => {
		expect(demoUrl("production", {})).toBe("https://demo.example.com/");
		expect(demoUrl("production", { VITE_DEMO_URL: "  " })).toBe("https://demo.example.com/");
	});

	it("is required for a deploy build", () => {
		expect(() => demoUrl("deploy", {})).toThrow(/VITE_DEMO_URL/);
		expect(demoUrl("deploy", { VITE_DEMO_URL: "https://demo.example.org" })).toBe(
			"https://demo.example.org/",
		);
	});

	it("accepts a plain https host only", () => {
		expect(demoUrl("production", { VITE_DEMO_URL: "https://demo.example.org/" })).toBe(
			"https://demo.example.org/",
		);
		for (const bad of [
			"http://demo.example.org/",
			"https://demo.example.org/path",
			"https://demo.example.org/?q=1",
			"https://user@demo.example.org/",
			"demo.example.org",
			"https://DEMO.example.org/",
			"https://./",
			"https://--/",
			"https://localhost/",
			"https://demo..example.org/",
			"https://demo.example.123/",
			"javascript:alert(1)",
		])
			expect(() => demoUrl("production", { VITE_DEMO_URL: bad }), bad).toThrow(/VITE_DEMO_URL/);
	});
});

describe("the build", () => {
	async function built(mode: string, demo: string | undefined): Promise<string> {
		const out = mkdtempSync(join(tmpdir(), "landing-"));
		const before = process.env["VITE_DEMO_URL"];
		if (demo === undefined) delete process.env["VITE_DEMO_URL"];
		else process.env["VITE_DEMO_URL"] = demo;
		try {
			await build({ root, mode, logLevel: "silent", build: { outDir: out, emptyOutDir: true } });
		} finally {
			if (before === undefined) delete process.env["VITE_DEMO_URL"];
			else process.env["VITE_DEMO_URL"] = before;
		}
		return out;
	}

	it("writes both pages with the demo's address filled in, external CSS and no script", async () => {
		const out = await built("production", undefined);
		for (const file of ["index.html", "404.html"]) {
			const html = readFileSync(join(out, file), "utf8");
			expect(html, file).not.toContain("%DEMO_URL%");
			expect(html, file).toContain('href="https://demo.example.com/"');
			expect(html, file).toMatch(/<link rel="stylesheet"[^>]*href="\/assets\/[^"]+\.css"/);
			expect(html, file).not.toMatch(/<script|<style|\sstyle=/i);
		}
		expect(existsSync(join(out, "_headers"))).toBe(true);
		expect(readdirSync(join(out, "assets")).filter((f) => f.endsWith(".woff2"))).toHaveLength(1);
	}, 60_000);

	it("fills in a deploy build's own address", async () => {
		const out = await built("deploy", "https://demo.example.net");
		expect(readFileSync(join(out, "index.html"), "utf8")).toContain('href="https://demo.example.net/"');
	}, 60_000);

	it("refuses a deploy build without the address", async () => {
		await expect(built("deploy", undefined)).rejects.toThrow(/VITE_DEMO_URL/);
	}, 60_000);
});

describe("the deploy shortcut", () => {
	it("runs the worker workspace's Wrangler against the landing config", () => {
		// Wrangler is installed in apps/worker only, so `npx wrangler` from apps/landing finds nothing.
		const pkg: unknown = JSON.parse(readFileSync(join(root, "..", "..", "package.json"), "utf8"));
		const scripts = typeof pkg === "object" && pkg !== null && "scripts" in pkg ? pkg.scripts : undefined;
		const deploy =
			typeof scripts === "object" && scripts !== null && "landing:deploy" in scripts
				? scripts["landing:deploy"]
				: "";
		expect(deploy).toContain("-w @home-budget/worker");
		expect(deploy).toContain("-c ../landing/wrangler.jsonc");
	});
});
