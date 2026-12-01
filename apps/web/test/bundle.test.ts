import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { build, type Rollup } from "vite";

/**
 * Builds the app the way each script does and reads every file that comes out. The local stub login (`local-login.ts`)
 * must exist in a `--mode localdev` build and in no other: not as a token, a login name or the code that makes one.
 */
const root = path.resolve(import.meta.dirname, "..");

async function bundleText(mode: string): Promise<string> {
	const output = await build({
		root,
		mode,
		logLevel: "silent",
		build: { write: false, outDir: path.join(root, "dist-test-never-written"), emptyOutDir: false },
	});
	const results: Rollup.RolldownOutput[] = (Array.isArray(output) ? output : [output]).flatMap((o) =>
		"output" in o ? [o] : [],
	);
	return (
		results
			// The source maps carry the whole source text, comments included; what ships is the code.
			.flatMap((o) => o.output.filter((file) => !file.fileName.endsWith(".map")))
			.map((file) => (file.type === "chunk" ? file.code : typeof file.source === "string" ? file.source : ""))
			.join("\n")
	);
}

/** What only the local login contains. */
const LOGIN_MARKERS = ["dev-gomez", "dev-morticia", "local-login", "unsigned", "stub"];

const savedEnv = { source: process.env.VITE_DATA_SOURCE, login: process.env.VITE_LOCAL_LOGIN };
afterEach(() => {
	if (savedEnv.source === undefined) delete process.env.VITE_DATA_SOURCE;
	else process.env.VITE_DATA_SOURCE = savedEnv.source;
	if (savedEnv.login === undefined) delete process.env.VITE_LOCAL_LOGIN;
	else process.env.VITE_LOCAL_LOGIN = savedEnv.login;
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
	}, 120_000);
});
