import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript";
import { afterAll, describe, expect, test } from "vitest";
import {
	MARKER,
	PUBLIC_DEMO_MODE,
	buildConfig,
	buildPublicDemoConfig,
	generate,
	renderPublicDemoConfig,
	validateInputs,
	validatePublicDemo,
	type GenerateIo,
} from "./generate-config-lib.ts";
import { GOLDEN_PUBLIC_DEMO, GOLDEN_PUBLIC_DEMO_DOMAIN } from "./public-demo-config.golden.ts";

/**
 * The public demo (`--mode public-demo`): an assets-only Worker. These tests hold the promise that makes it safe to open
 * to strangers: its config has no code, no database, no bucket, no cron, no variable and no secret, whatever the
 * environment holds, so there is nothing behind the files to reach.
 */

const HOST = "demo.example.com";
const UUID = "00000000-0000-4000-8000-000000000000";
const TEAM = "https://example-team.cloudflareaccess.com";
const AUD = "0123456789abcdef".repeat(4);
const ACCESS_ENV = { D1_DATABASE_ID: UUID, TEAM_DOMAIN: TEAM, POLICY_AUD: AUD };

function parseJsonc(text: string): unknown {
	const result = ts.parseConfigFileTextToJson("file.jsonc", text);
	if (result.error) throw new Error(ts.flattenDiagnosticMessageText(result.error.messageText, "\n"));
	const config: unknown = result.config;
	return config;
}

function fakeIo(existing?: string) {
	const writes: { file: string; text: string }[] = [];
	const io: GenerateIo = {
		defaultOut: "/work/apps/worker/wrangler.generated.jsonc",
		readExisting: () => existing,
		write: (file, text) => void writes.push({ file, text }),
	};
	return { io, writes };
}

describe("validatePublicDemo", () => {
	test("needs no setting at all", () => {
		expect(validatePublicDemo({})).toEqual({ ok: true, value: {} });
	});

	test("takes CUSTOM_DOMAIN, checked by the same rules as the other modes", () => {
		expect(validatePublicDemo({ CUSTOM_DOMAIN: HOST })).toEqual({ ok: true, value: { customDomain: HOST } });
		for (const bad of [
			"",
			"  ",
			"example.com",
			"https://demo.example.com",
			"demo.example.com/x",
			"x.workers.dev",
		]) {
			const result = validatePublicDemo({ CUSTOM_DOMAIN: bad });
			expect(result.ok, JSON.stringify(bad)).toBe(false);
		}
		expect(validateInputs("demo", { ...ACCESS_ENV, CUSTOM_DOMAIN: "x.workers.dev" }).ok).toBe(false);
	});

	test("a refusal never repeats the value", () => {
		const result = validatePublicDemo({ CUSTOM_DOMAIN: "https://secret-host.example.com/path" });
		expect(JSON.stringify(result)).not.toContain("secret-host");
	});

	test("the Access-protected validator still refuses this mode (it is not a third kind of Access deployment)", () => {
		const result = validateInputs(PUBLIC_DEMO_MODE, ACCESS_ENV);
		expect(result.ok).toBe(false);
	});
});

describe("buildPublicDemoConfig", () => {
	test("is the built files and nothing else", () => {
		expect(buildPublicDemoConfig({})).toEqual({
			name: "home-budget-demo",
			compatibility_date: "2026-11-01",
			workers_dev: true,
			preview_urls: false,
			triggers: { crons: [] },
			assets: { directory: "../web/dist", not_found_handling: "single-page-application" },
		});
	});

	test("with a custom domain: one route, and workers.dev goes off so the demo has one address", () => {
		expect(buildPublicDemoConfig({ customDomain: HOST })).toEqual({
			name: "home-budget-demo",
			compatibility_date: "2026-11-01",
			workers_dev: false,
			preview_urls: false,
			routes: [{ pattern: HOST, custom_domain: true }],
			triggers: { crons: [] },
			assets: { directory: "../web/dist", not_found_handling: "single-page-application" },
		});
	});

	test.each([{}, { customDomain: HOST }])(
		"%j: Bob's Workers AI binding is never in the public demo",
		(inputs) => {
			const text = renderPublicDemoConfig(buildPublicDemoConfig(inputs));
			expect(buildPublicDemoConfig(inputs)).not.toHaveProperty("ai");
			expect(text).not.toMatch(/"ai"|"AI"|workers.?ai/i);
		},
	);

	test.each([{}, { customDomain: HOST }])("%j: no code, binding, variable or secret", (inputs) => {
		const config: Record<string, unknown> = { ...buildPublicDemoConfig(inputs) };
		for (const key of [
			"main",
			"vars",
			"d1_databases",
			"r2_buckets",
			"kv_namespaces",
			"durable_objects",
			"services",
			"queues",
			"ai",
			"observability",
			"compatibility_flags",
			"unsafe",
		])
			expect(config, key).not.toHaveProperty(key);
		const text = renderPublicDemoConfig(buildPublicDemoConfig(inputs));
		for (const word of [
			"AUTH_MODE",
			"NOW_OVERRIDE",
			"TEAM_DOMAIN",
			"POLICY_AUD",
			"BACKUP",
			"SETTINGS_KEY",
			"SIMPLEFIN",
			"secret",
			"database",
			"run_worker_first",
		])
			expect(text.toLowerCase(), word).not.toContain(word.toLowerCase());
	});

	test("it removes the Access-protected demo's hourly trigger: an empty list, because an absent one leaves it in place", () => {
		expect(buildPublicDemoConfig({}).triggers).toEqual({ crons: [] });
		expect(buildPublicDemoConfig({ customDomain: HOST }).triggers).toEqual({ crons: [] });
		expect(renderPublicDemoConfig(buildPublicDemoConfig({}))).not.toMatch(/\d+ \* \* \*/);
	});

	test("it takes the same Worker name as the Access-protected demo, so one deploy replaces that one", () => {
		const access = buildConfig({ mode: "demo", databaseId: UUID, teamDomain: TEAM, policyAud: AUD });
		expect(buildPublicDemoConfig({}).name).toBe(access.name);
		expect(buildPublicDemoConfig({}).name).not.toBe(
			buildConfig({ mode: "production", databaseId: UUID, teamDomain: TEAM, policyAud: AUD }).name,
		);
	});

	test("serves the same built folder as every other mode (the folder name is the one fixed part to keep in step)", () => {
		const local = parseJsonc(readFileSync(path.join(import.meta.dirname, "..", "wrangler.jsonc"), "utf8"));
		expect(local).toMatchObject({
			compatibility_date: buildPublicDemoConfig({}).compatibility_date,
			assets: buildPublicDemoConfig({}).assets,
		});
	});

	test("the rendered file starts with the marker and is byte for byte the fixture", () => {
		expect(renderPublicDemoConfig(buildPublicDemoConfig({}))).toBe(GOLDEN_PUBLIC_DEMO);
		expect(renderPublicDemoConfig(buildPublicDemoConfig({ customDomain: HOST }))).toBe(
			GOLDEN_PUBLIC_DEMO_DOMAIN,
		);
		expect(GOLDEN_PUBLIC_DEMO.split("\n")[0]).toBe(MARKER);
		expect(parseJsonc(GOLDEN_PUBLIC_DEMO)).toEqual(buildPublicDemoConfig({}));
	});
});

describe("generate --mode public-demo", () => {
	test("writes the assets-only file and tells the reader what to do next", () => {
		const { io, writes } = fakeIo();
		const result = generate(["--mode", PUBLIC_DEMO_MODE], {}, io);
		expect(result.exitCode).toBe(0);
		expect(writes).toEqual([{ file: io.defaultOut, text: GOLDEN_PUBLIC_DEMO }]);
		const said = result.messages.join("\n");
		expect(said).toContain("no Worker code, database, bucket, cron or secret");
		expect(said).toContain("npm run app:build");
		expect(said).toContain("security:check:public");
		expect(said).not.toMatch(/custom domain/i);
	});

	test("the Access settings are not needed, and when they are set they are said to be ignored (and never printed)", () => {
		const { io, writes } = fakeIo();
		const result = generate(["--mode=public-demo"], { ...ACCESS_ENV, CUSTOM_DOMAIN: HOST }, io);
		expect(result.exitCode).toBe(0);
		expect(writes.at(0)?.text).toBe(GOLDEN_PUBLIC_DEMO_DOMAIN);
		const said = result.messages.join("\n");
		expect(said).toContain("D1_DATABASE_ID, TEAM_DOMAIN, POLICY_AUD are not used");
		expect(said).toContain(HOST);
		expect(said).toMatch(/Access off that host/);
		for (const secret of [UUID, TEAM, AUD]) {
			expect(said).not.toContain(secret);
			expect(writes.at(0)?.text).not.toContain(secret);
		}
	});

	test("one unused setting reads as singular", () => {
		const { io } = fakeIo();
		const said = generate(["--mode", PUBLIC_DEMO_MODE], { POLICY_AUD: AUD }, io).messages.join("\n");
		expect(said).toContain("POLICY_AUD is not used in public-demo mode and was ignored.");
	});

	test("a bad CUSTOM_DOMAIN writes nothing and does not print the value", () => {
		const { io, writes } = fakeIo();
		const result = generate(["--mode", PUBLIC_DEMO_MODE], { CUSTOM_DOMAIN: "https://bad.example.com/x" }, io);
		expect(result.exitCode).toBe(1);
		expect(writes).toEqual([]);
		expect(result.messages.join("\n")).not.toContain("bad.example.com");
		expect(result.messages.at(-1)).toBe("Nothing was written.");
	});

	test("it still never overwrites a file the script didn't write, and replaces one it did", () => {
		const foreign = fakeIo("{ not ours }");
		expect(generate(["--mode", PUBLIC_DEMO_MODE], {}, foreign.io).exitCode).toBe(1);
		expect(foreign.writes).toEqual([]);
		const ours = fakeIo(`${MARKER}\n{}`);
		expect(generate(["--mode", PUBLIC_DEMO_MODE], {}, ours.io).exitCode).toBe(0);
		expect(ours.writes).toHaveLength(1);
	});

	test("the usage line names the third mode, and a wrong mode is still refused", () => {
		const { io, writes } = fakeIo();
		const result = generate(["--mode", "public"], {}, io);
		expect(result.exitCode).toBe(1);
		expect(writes).toEqual([]);
		const usage = generate(["--nope"], {}, io).messages.join("\n");
		expect(usage).toContain("--mode demo|production|public-demo");
	});

	test("the other two modes write what they always did", () => {
		const { io, writes } = fakeIo();
		expect(generate(["--mode", "demo"], ACCESS_ENV, io).exitCode).toBe(0);
		expect(writes.at(0)?.text).toContain('"main": "src/index.ts"');
		expect(writes.at(0)?.text).toContain("TEAM_DOMAIN");
	});
});

describe("the command line", () => {
	const dir = mkdtempSync(path.join(tmpdir(), "public-demo-"));
	afterAll(() => {
		rmSync(dir, { recursive: true, force: true });
	});

	test("writes a private file wrangler can read, and no environment variable of ours is needed", () => {
		const out = path.join(dir, "x.generated.jsonc");
		const run = spawnSync(
			process.execPath,
			[path.join(import.meta.dirname, "generate-config.mjs"), "--mode", PUBLIC_DEMO_MODE, "--out", out],
			{ env: { PATH: process.env["PATH"] ?? "", HOME: dir }, encoding: "utf8" },
		);
		expect(run.status, run.stderr).toBe(0);
		expect(existsSync(out)).toBe(true);
		expect(readFileSync(out, "utf8")).toBe(GOLDEN_PUBLIC_DEMO);
		writeFileSync(path.join(dir, "keep"), "");
	});
});
