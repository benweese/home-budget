import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { build, type Rollup } from "vite";

/**
 * Builds the app the way each script does and reads every file that comes out. The local stub login (`local-login.ts`)
 * must exist in a `--mode localdev` build and in no other: not as a token, a login name or the code that makes one.
 */
const root = path.resolve(import.meta.dirname, "..");

async function bundleFiles(mode: string): Promise<(Rollup.OutputChunk | Rollup.OutputAsset)[]> {
	const output = await build({
		root,
		mode,
		logLevel: "silent",
		build: { write: false, outDir: path.join(root, "dist-test-never-written"), emptyOutDir: false },
	});
	const results: Rollup.RolldownOutput[] = (Array.isArray(output) ? output : [output]).flatMap((o) =>
		"output" in o ? [o] : [],
	);
	return results.flatMap((o) => o.output);
}

async function bundleText(mode: string): Promise<string> {
	return (
		(await bundleFiles(mode))
			// The source maps carry the whole source text, comments included; what ships is the code.
			.filter((file) => !file.fileName.endsWith(".map"))
			.map((file) => (file.type === "chunk" ? file.code : typeof file.source === "string" ? file.source : ""))
			.join("\n")
	);
}

/** What only the local login contains. */
const LOGIN_MARKERS = ["dev-gomez", "dev-morticia", "local-login", "unsigned", "stub"];

const savedEnv = {
	source: process.env.VITE_DATA_SOURCE,
	login: process.env.VITE_LOCAL_LOGIN,
	follow: process.env.VITE_FOLLOW_TODAY,
};
afterEach(() => {
	if (savedEnv.source === undefined) delete process.env.VITE_DATA_SOURCE;
	else process.env.VITE_DATA_SOURCE = savedEnv.source;
	if (savedEnv.login === undefined) delete process.env.VITE_LOCAL_LOGIN;
	else process.env.VITE_LOCAL_LOGIN = savedEnv.login;
	if (savedEnv.follow === undefined) delete process.env.VITE_FOLLOW_TODAY;
	else process.env.VITE_FOLLOW_TODAY = savedEnv.follow;
});

describe("the local login is in the local build and in no other", () => {
	it("a --mode localdev build has the API source and the login", async () => {
		const text = await bundleText("localdev");
		for (const marker of ["dev-gomez", "dev-morticia"]) expect(text.includes(marker), marker).toBe(true);
		expect(text.includes("Cf-Access-Jwt-Assertion"), "Cf-Access-Jwt-Assertion").toBe(true);
		// The API source replaces the mock: the Addams household isn't downloaded.
		expect(text.includes("Graveside"), "Graveside").toBe(false);
	}, 120_000);

	it("a production build of the API source has no login, token or stub code", async () => {
		process.env.VITE_DATA_SOURCE = "api";
		const text = await bundleText("production");
		for (const marker of LOGIN_MARKERS) expect(text.includes(marker), marker).toBe(false);
		expect(text.includes("Graveside"), "Graveside").toBe(false);
		// It still talks to the API: the typed client and the schemas are in.
		expect(text.includes("X-Server-Now"), "X-Server-Now").toBe(true);
		// Ask Bob's two routes are in it: the browser asks the Worker.
		expect(text.includes("/api/bob"), "/api/bob").toBe(true);
	}, 120_000);

	it("setting VITE_LOCAL_LOGIN in the shell can't switch the login on in a production build", async () => {
		process.env.VITE_DATA_SOURCE = "api";
		process.env.VITE_LOCAL_LOGIN = "1";
		const text = await bundleText("production");
		for (const marker of LOGIN_MARKERS) expect(text.includes(marker), marker).toBe(false);
	}, 120_000);

	it("the default (mock) build has none of it either, and no API client", async () => {
		delete process.env.VITE_DATA_SOURCE;
		process.env.VITE_LOCAL_LOGIN = "1";
		const text = await bundleText("production");
		for (const marker of LOGIN_MARKERS) expect(text.includes(marker), marker).toBe(false);
		expect(text.includes("X-Server-Now"), "X-Server-Now").toBe(false);
		// The demo never asks a server for Bob's answers.
		expect(text.includes("/api/bob"), "/api/bob").toBe(false);
	}, 120_000);
});

/**
 * The default (mock) build is the PUBLIC demo: `config:generate --mode public-demo` serves it to strangers with no Worker
 * behind it. So it must hold the made-up household and nothing that points at a real person or a login. The deployed
 * site is checked the same way from outside (`npm run security:check:public`, scripts/public-demo-check-lib.ts).
 */
describe.each(["production", "publicdemo"])("the %s build is safe to show to anyone", (mode) => {
	it("has no email address, no Cloudflare Access address, cookie or token header, and the demo's own words", async () => {
		delete process.env.VITE_DATA_SOURCE;
		delete process.env.VITE_LOCAL_LOGIN;
		const text = await bundleText(mode);
		expect(text.match(/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}\.[A-Za-z]{2,24}/)?.at(0)).toBeUndefined();
		for (const word of ["cloudflareaccess", "CF_Authorization", "Cf-Access-Jwt-Assertion", "cdn-cgi/access"])
			expect(text.toLowerCase().includes(word.toLowerCase()), word).toBe(false);
		expect(text.includes("Demo data"), "Demo data").toBe(true);
		// It never reads household data from a server: the one address it asks about is the health line in the footer.
		expect(text.replaceAll("/api/health", "").includes("/api/"), "/api/").toBe(false);
		for (const marker of LOGIN_MARKERS) expect(text.includes(marker), marker).toBe(false);
	}, 120_000);
});

/**
 * The demo household follows today's date in the `--mode publicdemo` build alone. Every other build keeps the fixtures' own
 * Thursday, so the tests, the accessibility check and the browser tests never read a different week on a different day.
 * (`followToday:new Date` is where the build hands the real moment to the mock; a build that turns the switch off drops it.)
 */
describe("only the public demo build follows today", () => {
	const HANDS_OVER = "followToday:new Date";

	it("the public demo build hands the real moment to the mock", async () => {
		delete process.env.VITE_DATA_SOURCE;
		delete process.env.VITE_FOLLOW_TODAY;
		expect((await bundleText("publicdemo")).includes(HANDS_OVER)).toBe(true);
	}, 120_000);

	it("the default build doesn't, even with the switch set in the shell", async () => {
		delete process.env.VITE_DATA_SOURCE;
		process.env.VITE_FOLLOW_TODAY = "1";
		expect((await bundleText("production")).includes(HANDS_OVER)).toBe(false);
	}, 120_000);

	it("the local build doesn't either", async () => {
		process.env.VITE_FOLLOW_TODAY = "1";
		expect((await bundleText("localdev")).includes(HANDS_OVER)).toBe(false);
	}, 120_000);
});

/**
 * The first script is what every visit waits for. The gallery and the pages a person doesn't see first are fetched
 * after it (`lazy-page.tsx`), so one stray `import` of either into the shell would quietly put it all back.
 */
describe("the first script", () => {
	it("holds Can I spend this?, and neither the gallery nor the other pages", async () => {
		delete process.env.VITE_DATA_SOURCE;
		const chunks = (await bundleFiles("production")).filter((file) => file.type === "chunk");
		const entry = chunks.find((chunk) => chunk.isEntry);
		expect(entry?.imports, "scripts fetched with it").toEqual([]);
		const has = (name: string): boolean => entry?.moduleIds.some((id) => id.endsWith(`/${name}`)) ?? false;
		expect(has("SpendPage.tsx"), "SpendPage").toBe(true);
		for (const name of ["Gallery.tsx", "LedgerPage.tsx", "RetirementPage.tsx", "other-pages.ts"])
			expect(has(name), name).toBe(false);
	}, 120_000);
});

/**
 * Cloudflare's proxy adds its Web Analytics beacon to the pages it serves. Only the public demo lets it load: the real app
 * ships `public/_headers` exactly as written, so its policy refuses the beacon like any other outside script.
 */
describe("the analytics beacon is allowed in the public demo build and in no other", () => {
	const ANALYTICS = "https://static.cloudflareinsights.com";
	const source = readFileSync(path.join(root, "public", "_headers"), "utf8");

	async function builtHeaders(mode: string): Promise<string> {
		delete process.env.VITE_DATA_SOURCE;
		const out = mkdtempSync(path.join(tmpdir(), "web-"));
		try {
			await build({ root, mode, logLevel: "silent", build: { outDir: out, emptyOutDir: true } });
			return readFileSync(path.join(out, "_headers"), "utf8");
		} finally {
			rmSync(out, { recursive: true, force: true });
		}
	}

	it("the real app's own policy names no outside origin", () => {
		expect(source).toContain("script-src 'self';");
		expect(source).toContain("connect-src 'self';");
		expect(source).not.toMatch(/cloudflareinsights|https?:/);
	});

	it.each(["production", "localdev"])(
		"a --mode %s build ships that file unchanged",
		async (mode) => {
			expect(await builtHeaders(mode)).toBe(source);
		},
		120_000,
	);

	it("the public demo adds the beacon's host to script-src and changes nothing else", async () => {
		const headers = await builtHeaders("publicdemo");
		expect(headers).toBe(source.replace("script-src 'self';", `script-src 'self' ${ANALYTICS};`));
		expect(headers).not.toBe(source);
	}, 120_000);
});
