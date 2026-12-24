import { spawnSync } from "node:child_process";
import {
	existsSync,
	copyFileSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript";
import { afterAll, describe, expect, test } from "vitest";
import { parseTeamDomain } from "../src/api/access-jwt.ts";
import {
	MARKER,
	buildConfig,
	generate,
	parseArgs,
	plainFileError,
	renderConfig,
	validateInputs,
	type GenerateIo,
	type Inputs,
} from "./generate-config-lib.ts";
import { GOLDEN_DEMO, GOLDEN_PRODUCTION } from "./generate-config.golden.ts";

const UUID = "00000000-0000-4000-8000-000000000000";
const TEAM = "https://example-team.cloudflareaccess.com";
const AUD = "0123456789abcdef".repeat(4);
const GOOD = { D1_DATABASE_ID: UUID, TEAM_DOMAIN: TEAM, POLICY_AUD: AUD };

const demo: Inputs = { mode: "demo", databaseId: UUID, teamDomain: TEAM, policyAud: AUD };
const production: Inputs = { ...demo, mode: "production" };

/** Parses the generated text the way wrangler does (JSON with comments). */
function parseJsonc(text: string): unknown {
	const result = ts.parseConfigFileTextToJson("file.jsonc", text);
	if (result.error) throw new Error(ts.flattenDiagnosticMessageText(result.error.messageText, "\n"));
	const config: unknown = result.config;
	return config;
}

function errorsOf(mode: string | undefined, env: Record<string, string | undefined>): string[] {
	const result = validateInputs(mode, env);
	if (result.ok) throw new Error("expected a refusal");
	return result.errors;
}

describe("validateInputs", () => {
	test("accepts good demo and production inputs", () => {
		expect(validateInputs("demo", GOOD)).toEqual({ ok: true, value: demo });
		expect(validateInputs("production", GOOD)).toEqual({ ok: true, value: production });
	});

	test.each([undefined, "", "staging", "Demo", "DEMO", "prod", " demo"])("refuses the mode %j", (mode) => {
		expect(errorsOf(mode, GOOD).join(" ")).toMatch(/--mode/);
	});

	test.each(["D1_DATABASE_ID", "TEAM_DOMAIN", "POLICY_AUD"])("refuses a missing or empty %s", (name) => {
		for (const value of [undefined, "", "   "]) {
			const errors = errorsOf("demo", { ...GOOD, [name]: value });
			expect(errors, `${name}=${JSON.stringify(value)}`).toHaveLength(1);
			expect(errors.join(" ")).toContain(name);
			expect(errors.join(" ")).toMatch(/missing or empty/);
		}
	});

	test.each([
		"not-a-uuid",
		"00000000000040008000000000000000",
		"00000000-0000-4000-8000-00000000000",
		"00000000-0000-4000-8000-0000000000000",
		"0000000G-0000-4000-8000-000000000000",
		"ABCDEF00-0000-4000-8000-000000000000",
		` ${UUID}`,
		`${UUID}\n`,
		`${UUID}-`,
		`x${UUID}`,
		"home-budget-demo",
	])("refuses the D1 database id %j", (value) => {
		const errors = errorsOf("demo", { ...GOOD, D1_DATABASE_ID: value });
		expect(errors).toHaveLength(1);
		expect(errors.join(" ")).toMatch(/D1_DATABASE_ID.*UUID/);
	});

	test.each([
		"http://example-team.cloudflareaccess.com",
		`${TEAM}//`,
		`${TEAM}/cdn-cgi/access/certs`,
		`${TEAM}:443`,
		`${TEAM}?x=1`,
		`${TEAM}#x`,
		"https://Example-Team.cloudflareaccess.com",
		"example-team.cloudflareaccess.com",
		"https://example-team.cloudflareaccess.com.evil.example",
		"https://evil.example/.cloudflareaccess.com",
		"https://evil.example#.cloudflareaccess.com",
		"https://user@example-team.cloudflareaccess.com",
		"https://a.b.cloudflareaccess.com",
		"https://.cloudflareaccess.com",
		"https://-team.cloudflareaccess.com",
		"https://team-.cloudflareaccess.com",
		`https://${"a".repeat(64)}.cloudflareaccess.com`,
		"https://example-team.cloudflareaccess.org",
		"https://example_team.cloudflareaccess.com",
		` ${TEAM}`,
		`${TEAM} `,
		`${TEAM}\n`,
		"example-team",
	])("refuses the team domain %j", (value) => {
		const errors = errorsOf("demo", { ...GOOD, TEAM_DOMAIN: value });
		expect(errors).toHaveLength(1);
		expect(errors.join(" ")).toMatch(/TEAM_DOMAIN.*https:\/\/<team>\.cloudflareaccess\.com/);
	});

	test.each([
		TEAM,
		"https://a.cloudflareaccess.com",
		`https://${"a".repeat(63)}.cloudflareaccess.com`,
		"https://a-b.cloudflareaccess.com",
	])("accepts the team domain %j, and the Worker accepts it too", (value) => {
		expect(validateInputs("demo", { ...GOOD, TEAM_DOMAIN: value }).ok).toBe(true);
		expect(parseTeamDomain(value)).toBe(value);
	});

	test("a trailing slash is taken off, so the deployed setting never has one", () => {
		const result = validateInputs("production", { ...GOOD, TEAM_DOMAIN: `${TEAM}/` });
		expect(result).toMatchObject({ ok: true, value: { teamDomain: TEAM } });
		expect(parseTeamDomain(`${TEAM}/`)).toBe(TEAM);
	});

	test("the generator and the Worker agree on every team domain tried above", () => {
		const samples = [
			"https://-team.cloudflareaccess.com",
			"https://team-.cloudflareaccess.com",
			`https://${"a".repeat(64)}.cloudflareaccess.com`,
			`${TEAM}/`,
			`${TEAM}//`,
			`${TEAM}:443`,
			"https://Example-Team.cloudflareaccess.com",
			"https://a.b.cloudflareaccess.com",
		];
		for (const value of samples) {
			expect(validateInputs("demo", { ...GOOD, TEAM_DOMAIN: value }).ok, value).toBe(
				parseTeamDomain(value) !== undefined,
			);
		}
	});

	test.each([
		"a".repeat(63),
		"a".repeat(65),
		"A".repeat(64),
		"g".repeat(64),
		`${"a".repeat(63)}-`,
		` ${"a".repeat(64)}`,
		`${"a".repeat(64)}\n`,
		"example-policy-aud-tag",
		"Pending",
		"PENDING",
		" pending",
		"pending ",
		"pending-",
	])("refuses the audience tag %j", (value) => {
		for (const mode of ["demo", "production"]) {
			const errors = errorsOf(mode, { ...GOOD, POLICY_AUD: value });
			expect(errors, mode).toHaveLength(1);
			expect(errors.join(" ")).toMatch(/POLICY_AUD.*64/);
		}
	});

	test("accepts the audience tag as 64 lowercase hex characters, in both modes", () => {
		for (const aud of ["a".repeat(64), "0".repeat(64), "9f".repeat(32)]) {
			expect(validateInputs("demo", { ...GOOD, POLICY_AUD: aud }).ok).toBe(true);
			expect(validateInputs("production", { ...GOOD, POLICY_AUD: aud }).ok).toBe(true);
		}
	});

	test("the placeholder `pending` is allowed in demo only", () => {
		expect(validateInputs("demo", { ...GOOD, POLICY_AUD: "pending" })).toEqual({
			ok: true,
			value: { ...demo, policyAud: "pending" },
		});
		const errors = errorsOf("production", { ...GOOD, POLICY_AUD: "pending" });
		expect(errors).toHaveLength(1);
		expect(errors.join(" ")).toMatch(/POLICY_AUD.*pending.*demo/);
	});

	test("reports every problem at once, and never repeats a value back", () => {
		const errors = errorsOf("nope", {
			D1_DATABASE_ID: "secret-looking-value",
			TEAM_DOMAIN: "",
			POLICY_AUD: "xyz",
		});
		expect(errors).toHaveLength(4);
		expect(errors.join("\n")).not.toContain("secret-looking-value");
		expect(errors.join("\n")).not.toContain("xyz");
	});
});

describe("buildConfig", () => {
	test("a demo config: workers.dev on (Access protects it), its own name, the three inputs", () => {
		expect(buildConfig(demo)).toEqual({
			name: "home-budget-demo",
			main: "src/index.ts",
			compatibility_date: "2026-11-01",
			compatibility_flags: ["nodejs_compat"],
			workers_dev: true,
			preview_urls: false,
			upload_source_maps: false,
			observability: { enabled: true, issues: { enabled: true } },
			assets: {
				directory: "../web/dist",
				not_found_handling: "single-page-application",
				run_worker_first: ["/api/*"],
			},
			vars: { TEAM_DOMAIN: TEAM, POLICY_AUD: AUD },
			d1_databases: [{ binding: "DB", database_id: UUID, migrations_dir: "migrations" }],
			r2_buckets: [{ binding: "BACKUPS", bucket_name: "home-budget-demo-backups" }],
			ai: { binding: "AI" },
			triggers: { crons: ["0 * * * *"] },
		});
	});

	test("a production config: workers.dev and preview URLs off, its own name", () => {
		expect(buildConfig(production)).toEqual({
			...buildConfig(demo),
			name: "home-budget",
			workers_dev: false,
			preview_urls: false,
			r2_buckets: [{ binding: "BACKUPS", bucket_name: "home-budget-backups" }],
		});
	});

	test("the two modes never share a Worker name", () => {
		expect(buildConfig(demo).name).not.toBe(buildConfig(production).name);
	});

	test.each([demo, production])(
		"$mode: vars are TEAM_DOMAIN and POLICY_AUD only, never AUTH_MODE or NOW_OVERRIDE",
		(inputs) => {
			const config = buildConfig(inputs);
			expect(Object.keys(config.vars).sort()).toEqual(["POLICY_AUD", "TEAM_DOMAIN"]);
			const text = renderConfig(config);
			expect(text).not.toContain("AUTH_MODE");
			expect(text).not.toContain("NOW_OVERRIDE");
			expect(text).not.toContain("stub");
			expect(text).not.toContain("allowed");
		},
	);

	test.each([demo, production])(
		"$mode: observability on (with Issues, so a failed backup raises an alert), no source map upload, preview URLs off",
		(inputs) => {
			const config = buildConfig(inputs);
			expect(config.observability).toEqual({ enabled: true, issues: { enabled: true } });
			expect(config.upload_source_maps).toBe(false);
			expect(config.preview_urls).toBe(false);
		},
	);

	test.each([demo, production])(
		"$mode: the D1 binding is DB with the real id and the migrations folder",
		(inputs) => {
			expect(
				buildConfig({ ...inputs, databaseId: "11111111-2222-4333-8444-555555555555" }).d1_databases,
			).toEqual([
				{ binding: "DB", database_id: "11111111-2222-4333-8444-555555555555", migrations_dir: "migrations" },
			]);
		},
	);

	test.each([
		[demo, "home-budget-demo-backups"],
		[production, "home-budget-backups"],
	])(
		"$mode: the backup bucket is bound as BACKUPS, with its own name per mode, never a secret",
		(inputs, bucket) => {
			const config = buildConfig(inputs);
			expect(config.r2_buckets).toEqual([{ binding: "BACKUPS", bucket_name: bucket }]);
			// The encryption key is a Worker secret (wrangler secret put), so it is in no config file.
			expect(renderConfig(config)).not.toMatch(/BACKUP_KEY|secret/i);
		},
	);

	test.each([demo, production])(
		"$mode: one hourly Cron Trigger (the dispatcher decides what is due), in both modes so the demo can run the restore drill",
		(inputs) => {
			expect(buildConfig(inputs).triggers).toEqual({ crons: ["0 * * * *"] });
		},
	);

	test.each([demo, production])(
		"$mode: Workers AI is bound as AI for Bob, with no variable or secret beside it",
		(inputs) => {
			const config = buildConfig(inputs);
			expect(config.ai).toEqual({ binding: "AI" });
			expect(Object.keys(config.vars).sort()).toEqual(["POLICY_AUD", "TEAM_DOMAIN"]);
			expect(renderConfig(config)).not.toMatch(/BOB_DAILY_NEURON_CAP/);
		},
	);

	test("the two modes never share a backup bucket", () => {
		expect(buildConfig(demo).r2_buckets).not.toEqual(buildConfig(production).r2_buckets);
	});

	test("carries no value except the three inputs and fixed structure", () => {
		const inputs: Inputs = {
			mode: "production",
			databaseId: "11111111-2222-4333-8444-555555555555",
			teamDomain: "https://other-team.cloudflareaccess.com",
			policyAud: "f".repeat(64),
		};
		const leaves: unknown[] = [];
		const walk = (value: unknown): void => {
			if (Array.isArray(value)) value.forEach(walk);
			else if (typeof value === "object" && value !== null) Object.values(value).forEach(walk);
			else leaves.push(value);
		};
		walk(buildConfig(inputs));
		const fixed = leaves.filter(
			(leaf) => ![inputs.databaseId, inputs.teamDomain, inputs.policyAud].includes(String(leaf)),
		);
		expect(fixed).toEqual([
			"home-budget",
			"src/index.ts",
			"2026-11-01",
			"nodejs_compat",
			false,
			false,
			false,
			true,
			true,
			"../web/dist",
			"single-page-application",
			"/api/*",
			"DB",
			"migrations",
			"BACKUPS",
			"home-budget-backups",
			"AI",
			"0 * * * *",
		]);
		// And each input appears exactly once.
		const text = JSON.stringify(buildConfig(inputs));
		for (const value of [inputs.databaseId, inputs.teamDomain, inputs.policyAud]) {
			expect(text.split(value)).toHaveLength(2);
		}
	});

	test("the rendered file starts with the marker line and parses as JSON with comments", () => {
		const text = renderConfig(buildConfig(demo));
		expect(text.split("\n")[0]).toBe(MARKER);
		expect(MARKER.startsWith("//")).toBe(true);
		expect(parseJsonc(text)).toEqual(buildConfig(demo));
		expect(text.endsWith("}\n")).toBe(true);
	});
});

describe("the fixed parts stay in step with the local wrangler.jsonc", () => {
	const local = parseJsonc(readFileSync(path.join(import.meta.dirname, "..", "wrangler.jsonc"), "utf8"));

	test.each([demo, production])("$mode", (inputs) => {
		const config = buildConfig(inputs);
		expect(local).toMatchObject({
			main: config.main,
			compatibility_date: config.compatibility_date,
			compatibility_flags: config.compatibility_flags,
			assets: config.assets,
			d1_databases: [{ binding: "DB", migrations_dir: "migrations" }],
			r2_buckets: [{ binding: "BACKUPS" }],
		});
	});

	test("the Cron Trigger is deployed wiring only: the local file has none (wrangler dev --test-scheduled fires it by hand)", () => {
		expect(local).not.toHaveProperty("triggers");
	});

	test("the local file is the one with the dev switches, the generated one never has them", () => {
		expect(local).toMatchObject({ vars: { AUTH_MODE: "stub", NOW_OVERRIDE: "allowed" } });
	});
});

describe("parseArgs", () => {
	test("reads --mode and --out, as two words or with =", () => {
		expect(parseArgs(["--mode", "demo"])).toEqual({ mode: "demo" });
		expect(parseArgs(["--mode=production"])).toEqual({ mode: "production" });
		expect(parseArgs(["--mode", "demo", "--out", "x.generated.jsonc"])).toEqual({
			mode: "demo",
			out: "x.generated.jsonc",
		});
		expect(parseArgs(["--out=a=b.generated.jsonc"])).toEqual({ out: "a=b.generated.jsonc" });
		expect(parseArgs(["--out=y.generated.jsonc", "--mode=demo"])).toEqual({
			mode: "demo",
			out: "y.generated.jsonc",
		});
	});

	test("no arguments is fine here (validateInputs refuses the missing mode)", () => {
		expect(parseArgs([])).toEqual({});
	});

	test.each([
		[["--mode"]],
		[["--mode", "--out", "x"]],
		[["--out", "--mode"]],
		[["--mode="]],
		[["--mode", "demo", "--mode", "production"]],
		[["--out", "a", "--out", "b"]],
		[["--mod", "demo"]],
		[["demo"]],
		[["--mode", "demo", "extra"]],
		[["--force"]],
	])("refuses %j", (argv) => {
		const parsed = parseArgs(argv);
		expect(parsed).toHaveProperty("error");
		expect(Object.keys(parsed)).toEqual(["error"]);
	});
});

describe("generate (the refusals write nothing)", () => {
	const OUT = "/work/apps/worker/wrangler.generated.jsonc";

	function io(existing?: string): GenerateIo & { writes: { file: string; text: string }[]; reads: string[] } {
		const writes: { file: string; text: string }[] = [];
		const reads: string[] = [];
		return {
			defaultOut: OUT,
			readExisting: (file) => {
				reads.push(file);
				return existing;
			},
			write: (file, text) => {
				writes.push({ file, text });
			},
			writes,
			reads,
		};
	}

	test("writes the file when everything is good", () => {
		const fake = io();
		const result = generate(["--mode", "demo"], GOOD, fake);
		expect(result.exitCode).toBe(0);
		expect(fake.writes).toEqual([{ file: OUT, text: renderConfig(buildConfig(demo)) }]);
		expect(result.messages.join(" ")).toContain("wrangler.generated.jsonc");
	});

	test("production mode writes the production config", () => {
		const fake = io();
		expect(generate(["--mode=production"], GOOD, fake).exitCode).toBe(0);
		expect(fake.writes.at(0)?.text).toBe(renderConfig(buildConfig(production)));
	});

	test("a demo run with the placeholder says what it means", () => {
		const fake = io();
		const result = generate(["--mode", "demo"], { ...GOOD, POLICY_AUD: "pending" }, fake);
		expect(result.exitCode).toBe(0);
		expect(result.messages.join(" ")).toMatch(/pending.*rejects every (login|sign-in)/i);
		expect(fake.writes.at(0)?.text).toContain('"POLICY_AUD": "pending"');
		const quiet = generate(["--mode", "demo"], GOOD, io());
		expect(quiet.messages.join(" ")).not.toMatch(/rejects every/);
	});

	test.each([
		["no mode", [], GOOD],
		["a bad mode", ["--mode", "staging"], GOOD],
		["a bad argument", ["--mode", "demo", "--force"], GOOD],
		["a missing id", ["--mode", "demo"], { ...GOOD, D1_DATABASE_ID: undefined }],
		["an empty team domain", ["--mode", "demo"], { ...GOOD, TEAM_DOMAIN: "" }],
		["a bad audience tag", ["--mode", "demo"], { ...GOOD, POLICY_AUD: "nope" }],
		["pending in production", ["--mode", "production"], { ...GOOD, POLICY_AUD: "pending" }],
	])("refuses %s: exit 1, a message, no file", (_name, argv, env) => {
		const fake = io();
		const result = generate(argv, env, fake);
		expect(result.exitCode).toBe(1);
		expect(result.messages.length).toBeGreaterThan(0);
		expect(fake.writes).toEqual([]);
	});

	test.each([
		"wrangler.jsonc",
		"/work/apps/worker/wrangler.jsonc",
		"out.jsonc",
		"x.generated.json",
		"generated.jsonc",
		"x.generated.jsonc.bak",
		"x.generated.jsonc/",
		".generated.jsonc",
		"/work/.generated.jsonc",
	])("refuses the output path %j (it must end in .generated.jsonc)", (out) => {
		const fake = io();
		const result = generate(["--mode", "demo", "--out", out], GOOD, fake);
		expect(result.exitCode).toBe(1);
		expect(result.messages.join(" ")).toContain(".generated.jsonc");
		expect(fake.writes).toEqual([]);
	});

	test("a custom .generated.jsonc output path is used", () => {
		const fake = io();
		expect(
			generate(["--mode", "demo", "--out", "/elsewhere/mine.generated.jsonc"], GOOD, fake).exitCode,
		).toBe(0);
		expect(fake.writes.at(0)?.file).toBe("/elsewhere/mine.generated.jsonc");
		expect(fake.reads).toEqual(["/elsewhere/mine.generated.jsonc"]);
	});

	test("never overwrites a file this script didn't write", () => {
		for (const existing of [
			'{\n\t"name": "home-budget"\n}\n',
			"",
			"\n" + MARKER + "\n{}",
			`// not the marker\n${MARKER}\n{}`,
			`${MARKER} extra\n{}`,
			MARKER.slice(0, -1) + "\n{}",
			`/* ${MARKER} */\n{}`,
			` ${MARKER}\n{}`,
		]) {
			const fake = io(existing);
			const result = generate(["--mode", "demo"], GOOD, fake);
			expect(result.exitCode, JSON.stringify(existing)).toBe(1);
			expect(result.messages.join(" ")).toMatch(/already exists/);
			expect(fake.writes).toEqual([]);
		}
	});

	test("replaces a file this script wrote (marker on the first line), with LF or CRLF", () => {
		for (const existing of [`${MARKER}\n{}\n`, `${MARKER}\r\n{}\r\n`, MARKER]) {
			const fake = io(existing);
			expect(generate(["--mode", "demo"], GOOD, fake).exitCode, JSON.stringify(existing)).toBe(0);
			expect(fake.writes).toHaveLength(1);
		}
	});

	test("the guard reads the file at the path it will write", () => {
		const fake = io();
		generate(["--mode", "demo"], GOOD, fake);
		expect(fake.reads).toEqual([OUT]);
	});
});

describe("the command line (real files, in a temporary folder)", () => {
	const dir = mkdtempSync(path.join(tmpdir(), "generate-config-"));
	afterAll(() => {
		rmSync(dir, { recursive: true, force: true });
	});
	const script = path.join(import.meta.dirname, "generate-config.mjs");
	const run = (args: string[], env: Record<string, string>) =>
		spawnSync(process.execPath, [script, ...args], {
			env: { PATH: process.env["PATH"] ?? "", ...env },
			encoding: "utf8",
		});

	test("writes a private file that wrangler can read, then replaces it on a second run", () => {
		const out = path.join(dir, "ok.generated.jsonc");
		const first = run(["--mode", "demo", "--out", out], GOOD);
		expect(first.status, first.stderr).toBe(0);
		expect(statSync(out).mode & 0o777).toBe(0o600);
		expect(parseJsonc(readFileSync(out, "utf8"))).toEqual(buildConfig(demo));
		const second = run(["--mode", "production", "--out", out], GOOD);
		expect(second.status, second.stderr).toBe(0);
		expect(statSync(out).mode & 0o777).toBe(0o600);
		expect(parseJsonc(readFileSync(out, "utf8"))).toEqual(buildConfig(production));
	});

	test("refuses with a plain message and exit 1, and writes no file", () => {
		const out = path.join(dir, "refused.generated.jsonc");
		const result = run(["--mode", "demo", "--out", out], {
			...GOOD,
			TEAM_DOMAIN: "https://example-team.cloudflareaccess.com/cdn-cgi",
		});
		expect(result.status).toBe(1);
		expect(result.stderr).toContain("TEAM_DOMAIN");
		expect(existsSync(out)).toBe(false);
	});

	test("never clobbers a file it didn't write", () => {
		const out = path.join(dir, "mine.generated.jsonc");
		writeFileSync(out, '{ "name": "keep me" }\n');
		const result = run(["--mode", "demo", "--out", out], GOOD);
		expect(result.status).toBe(1);
		expect(readFileSync(out, "utf8")).toBe('{ "name": "keep me" }\n');
	});

	test("tightens a looser file mode when it replaces its own file", () => {
		const out = path.join(dir, "loose.generated.jsonc");
		writeFileSync(out, `${MARKER}\n{}\n`, { mode: 0o644 });
		expect(run(["--mode", "demo", "--out", out], GOOD).status).toBe(0);
		expect(statSync(out).mode & 0o777).toBe(0o600);
	});
});

describe("parseArgs never echoes a value", () => {
	const SECRET = "feedface".repeat(8);

	test.each([
		[[`POLICY_AUD=${SECRET}`]],
		[["--bogus=" + SECRET]],
		[[SECRET]],
		[["--mode", "demo", SECRET]],
		[["--mode=demo", `--force=${SECRET}`]],
	])("an unknown argument %j is refused without its value", (argv) => {
		const parsed = parseArgs(argv);
		expect(parsed).toHaveProperty("error");
		expect(JSON.stringify(parsed)).not.toContain(SECRET);
	});

	test("it still names an unknown option, without the part after the =", () => {
		const parsed = parseArgs(["--bogus=1"]);
		expect(parsed).toHaveProperty("error", expect.stringContaining("--bogus"));
		expect(JSON.stringify(parseArgs(["--bogus=1"]))).not.toContain("=1");
	});

	test("a settings assignment is explained: settings go in the environment", () => {
		expect(JSON.stringify(parseArgs([`POLICY_AUD=${SECRET}`]))).toMatch(/environment/);
	});

	test("the other argument errors don't repeat the value either", () => {
		for (const argv of [
			["--mode", `--${SECRET}`],
			[`--mode=${SECRET}`, "--mode", SECRET],
			["--out", `--${SECRET}`],
		]) {
			expect(JSON.stringify(parseArgs(argv)), JSON.stringify(argv)).not.toContain(SECRET);
		}
	});
});

describe("plainFileError", () => {
	const file = "/work/x.generated.jsonc";
	const err = (code: string) => Object.assign(new Error("RAW-DETAIL"), { code });

	test.each([
		["EISDIR", "read", /folder/],
		["EISDIR", "write", /folder/],
		["ENOENT", "write", /folder .* doesn't exist/],
		["ENOTDIR", "write", /isn't a folder/],
		["EACCES", "write", /permission to write/],
		["EPERM", "write", /permission|read-only/],
		["EROFS", "write", /permission|read-only/],
		["EACCES", "read", /permission to read/],
		["SYMLINK", "read", /symbolic link/],
	])("%s on %s says so in plain words", (code, action, pattern) => {
		const message = plainFileError(err(code), action === "read" ? "read" : "write", file);
		expect(message).toMatch(pattern);
		expect(message).toContain(file);
		expect(message).not.toContain("RAW-DETAIL");
		expect(message).toMatch(/Nothing was written|Nothing else was changed/);
	});

	test("an unknown error still gives one plain line, with the code but not the raw text", () => {
		const message = plainFileError(err("EWEIRD"), "write", file);
		expect(message).toContain("EWEIRD");
		expect(message).not.toContain("RAW-DETAIL");
		expect(message).not.toContain("\n");
		expect(plainFileError("not an error", "read", file)).toMatch(/Couldn't read/);
		expect(plainFileError(undefined, "write", file)).toMatch(/Couldn't write/);
	});
});

describe("generate with files that can't be read or written", () => {
	const OUT = "/work/apps/worker/wrangler.generated.jsonc";
	const fake = (over: Partial<GenerateIo>): GenerateIo => ({
		defaultOut: OUT,
		readExisting: () => undefined,
		write: () => undefined,
		...over,
	});

	test("a read that throws is a refusal with one plain line, and nothing is written", () => {
		const writes: string[] = [];
		const result = generate(
			["--mode", "demo"],
			GOOD,
			fake({
				readExisting: () => {
					throw Object.assign(new Error("RAW-DETAIL"), { code: "EISDIR" });
				},
				write: (file) => {
					writes.push(file);
				},
			}),
		);
		expect(result.exitCode).toBe(1);
		expect(result.messages.join(" ")).toMatch(/folder/);
		expect(result.messages.join(" ")).not.toContain("RAW-DETAIL");
		expect(writes).toEqual([]);
	});

	test("the action named is the one that failed", () => {
		const boom = () => {
			throw Object.assign(new Error("x"), { code: "EWEIRD" });
		};
		expect(generate(["--mode", "demo"], GOOD, fake({ write: boom })).messages.join(" ")).toMatch(
			/Couldn't write/,
		);
		expect(generate(["--mode", "demo"], GOOD, fake({ readExisting: boom })).messages.join(" ")).toMatch(
			/Couldn't read/,
		);
	});

	test("a write that throws is a refusal with one plain line", () => {
		const result = generate(
			["--mode", "demo"],
			GOOD,
			fake({
				write: () => {
					throw Object.assign(new Error("RAW-DETAIL"), { code: "ENOENT" });
				},
			}),
		);
		expect(result.exitCode).toBe(1);
		expect(result.messages.join(" ")).toMatch(/doesn't exist/);
		expect(result.messages.join(" ")).not.toContain("RAW-DETAIL");
		expect(result.messages.join(" ")).not.toMatch(/Wrote/);
	});

	test.each([
		"a\\b.generated.jsonc",
		"dir\\x.generated.jsonc",
		"..\\wrangler.generated.jsonc",
		"\\.generated.jsonc",
	])("an output name with a backslash (%j) is refused", (out) => {
		const writes: string[] = [];
		const result = generate(
			["--mode", "demo", "--out", out],
			GOOD,
			fake({
				write: (file) => {
					writes.push(file);
				},
			}),
		);
		expect(result.exitCode).toBe(1);
		expect(result.messages.join(" ")).toMatch(/backslash/);
		expect(writes).toEqual([]);
	});
});

describe("the command line, the awkward cases", () => {
	const dir = mkdtempSync(path.join(tmpdir(), "generate-config-more-"));
	afterAll(() => {
		rmSync(dir, { recursive: true, force: true });
	});
	const run = (script: string, args: string[], env: Record<string, string> = GOOD) =>
		spawnSync(process.execPath, [script, ...args], {
			env: { PATH: process.env["PATH"] ?? "", ...env },
			encoding: "utf8",
		});
	const script = path.join(import.meta.dirname, "generate-config.mjs");

	test("with no --out the file goes next to wrangler.jsonc, even in a folder with a space and non-ASCII letters", () => {
		const scripts = path.join(dir, "my project é", "apps", "worker", "scripts");
		mkdirSync(scripts, { recursive: true });
		for (const name of ["generate-config.mjs", "generate-config-lib.ts"])
			copyFileSync(path.join(import.meta.dirname, name), path.join(scripts, name));
		const result = run(path.join(scripts, "generate-config.mjs"), ["--mode", "demo"]);
		expect(result.status, result.stderr).toBe(0);
		const out = path.join(dir, "my project é", "apps", "worker", "wrangler.generated.jsonc");
		expect(parseJsonc(readFileSync(out, "utf8"))).toEqual(buildConfig(demo));
		expect(statSync(out).mode & 0o777).toBe(0o600);
	});

	test("an output path that is a folder: one plain line, exit 1", () => {
		const out = path.join(dir, "folder.generated.jsonc");
		mkdirSync(out);
		const result = run(script, ["--mode", "demo", "--out", out]);
		expect(result.status).toBe(1);
		expect(result.stderr).toMatch(/folder/);
		expect(result.stderr).not.toMatch(/at .*\.(mjs|ts)|node:internal/);
		expect(statSync(out).isDirectory()).toBe(true);
	});

	test("an output folder that doesn't exist: one plain line, exit 1", () => {
		const out = path.join(dir, "no-such-folder", "x.generated.jsonc");
		const result = run(script, ["--mode", "demo", "--out", out]);
		expect(result.status).toBe(1);
		expect(result.stderr).toMatch(/doesn't exist/);
		expect(result.stderr).not.toMatch(/node:internal/);
		expect(existsSync(path.dirname(out))).toBe(false);
	});

	test("an output folder that is really a file: one plain line, exit 1", () => {
		const blocker = path.join(dir, "a-file");
		writeFileSync(blocker, "x");
		const result = run(script, ["--mode", "demo", "--out", path.join(blocker, "x.generated.jsonc")]);
		expect(result.status).toBe(1);
		expect(result.stderr).toMatch(/isn't a folder/);
		expect(result.stderr).not.toMatch(/node:internal/);
	});

	test("never writes through a dangling symbolic link", () => {
		const target = path.join(dir, "target-of-link.txt");
		const link = path.join(dir, "dangling.generated.jsonc");
		symlinkSync(target, link);
		const result = run(script, ["--mode", "demo", "--out", link]);
		expect(result.status).toBe(1);
		expect(result.stderr).toMatch(/symbolic link/);
		expect(existsSync(target)).toBe(false);
		expect(lstatSync(link).isSymbolicLink()).toBe(true);
	});

	test("nor through a link to a file the script wrote", () => {
		const real = path.join(dir, "real.generated.jsonc");
		expect(run(script, ["--mode", "demo", "--out", real]).status).toBe(0);
		const before = readFileSync(real, "utf8");
		const link = path.join(dir, "link-to-real.generated.jsonc");
		symlinkSync(real, link);
		const result = run(script, ["--mode", "production", "--out", link]);
		expect(result.status).toBe(1);
		expect(result.stderr).toMatch(/symbolic link/);
		expect(readFileSync(real, "utf8")).toBe(before);
	});

	test("a mistyped setting as an argument is refused without printing its value", () => {
		const secret = "feedface".repeat(8);
		const result = run(script, ["--mode", "demo", `POLICY_AUD=${secret}`]);
		expect(result.status).toBe(1);
		expect(result.stderr).not.toContain(secret);
		expect(result.stdout).not.toContain(secret);
	});
});

describe("SETTINGS_KEY is a Worker secret: never in a config file, never printed", () => {
	// A made-up 32-byte key, built here (base64 of 32 bytes), not written out as a literal.
	const KEY = btoa("settings-key-test-value-32-bytes");
	const dir = mkdtempSync(path.join(tmpdir(), "generate-config-key-"));
	afterAll(() => {
		rmSync(dir, { recursive: true, force: true });
	});
	const script = path.join(import.meta.dirname, "generate-config.mjs");
	const run = (args: string[], env: Record<string, string>) =>
		spawnSync(process.execPath, [script, ...args], {
			env: { PATH: process.env["PATH"] ?? "", ...env },
			encoding: "utf8",
		});

	test("with it in the environment, the generated file and every message hold neither its value nor its name", () => {
		for (const mode of ["demo", "production"] as const) {
			const out = path.join(dir, `${mode}.generated.jsonc`);
			const result = run(["--mode", mode, "--out", out], { ...GOOD, SETTINGS_KEY: KEY });
			expect(result.status, result.stderr).toBe(0);
			const text = readFileSync(out, "utf8");
			expect(text).not.toContain(KEY);
			expect(text).not.toContain("SETTINGS_KEY");
			expect(parseJsonc(text)).toEqual(buildConfig(mode === "demo" ? demo : production));
			expect(result.stdout + result.stderr).not.toContain(KEY);
		}
	});

	test("a refusal never prints it either", () => {
		const result = run(["--mode", "demo"], { SETTINGS_KEY: KEY });
		expect(result.status).toBe(1);
		expect(result.stdout + result.stderr).not.toContain(KEY);
		const asArgument = run(["--mode", "demo", `SETTINGS_KEY=${KEY}`], GOOD);
		expect(asArgument.status).toBe(1);
		expect(asArgument.stdout + asArgument.stderr).not.toContain(KEY);
	});

	test("the config's own vars are the two Access settings and nothing else, whatever the environment has", () => {
		const fake: string[] = [];
		const result = generate(
			["--mode", "production"],
			{ ...GOOD, SETTINGS_KEY: KEY },
			{
				defaultOut: "/x/wrangler.generated.jsonc",
				readExisting: () => undefined,
				write: (_file, text) => {
					fake.push(text);
				},
			},
		);
		expect(result.exitCode).toBe(0);
		expect(Object.keys(buildConfig(production).vars).sort()).toEqual(["POLICY_AUD", "TEAM_DOMAIN"]);
		expect(fake.join("")).not.toContain(KEY);
	});

	test("the local wrangler.jsonc doesn't carry it either (it is set with `wrangler secret put`, or in a git-ignored .dev.vars locally)", () => {
		const localText = readFileSync(path.join(import.meta.dirname, "..", "wrangler.jsonc"), "utf8");
		expect(localText).not.toMatch(/SETTINGS_KEY\s*"?\s*:/);
		const ignored = readFileSync(path.join(import.meta.dirname, "..", "..", "..", ".gitignore"), "utf8");
		expect(ignored).toMatch(/\.dev\.vars/);
	});
});

describe("CUSTOM_DOMAIN", () => {
	const HOST = "app.example.com";
	const withHost = (value: string | undefined) => ({ ...GOOD, CUSTOM_DOMAIN: value });
	const errorsFor = (value: string) => errorsOf("demo", withHost(value));

	test("unset: the value has no customDomain, and the output is byte for byte what it was before", () => {
		expect(validateInputs("demo", GOOD)).toEqual({ ok: true, value: demo });
		expect(validateInputs("demo", GOOD)).not.toHaveProperty("value.customDomain");
		expect(renderConfig(buildConfig(demo))).toBe(GOLDEN_DEMO);
		expect(renderConfig(buildConfig(production))).toBe(GOLDEN_PRODUCTION);
		expect(GOLDEN_DEMO).not.toContain("routes");
		const written: string[] = [];
		const result = generate(["--mode", "demo"], GOOD, {
			defaultOut: "/work/x.generated.jsonc",
			readExisting: () => undefined,
			write: (_file, text) => void written.push(text),
		});
		expect(result.exitCode).toBe(0);
		expect(written).toEqual([GOLDEN_DEMO]);
		expect(result.messages.join(" ")).not.toMatch(/custom domain/i);
	});

	test.each([
		HOST,
		"demo.example.com",
		"a.b.example.com",
		"1app.example.com",
		"a-b.example.co.uk",
		"xn--bcher-kva.example.com",
		"app.notworkers.dev",
		"workers.dev.example.com",
		`${"a".repeat(63)}.example.com`,
		`${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(55)}.com`,
	])("accepts %j", (value) => {
		expect(value.length).toBeLessThanOrEqual(253);
		for (const mode of ["demo", "production"]) {
			expect(validateInputs(mode, withHost(value))).toEqual({
				ok: true,
				value: { ...(mode === "demo" ? demo : production), customDomain: value },
			});
		}
	});

	test("the longest allowed host is 253 characters, and one more is refused", () => {
		const host = `${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(57)}.com`;
		expect(host).toHaveLength(253);
		expect(validateInputs("demo", withHost(host)).ok).toBe(true);
		const tooLong = `${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(58)}.com`;
		expect(tooLong).toHaveLength(254);
		expect(errorsFor(tooLong)).toHaveLength(1);
	});

	test.each([
		"example.com",
		"com",
		"https://app.example.com",
		"http://app.example.com",
		"//app.example.com",
		"app.example.com/",
		"app.example.com/path",
		"app.example.com:8443",
		"user@app.example.com",
		"app.example.com?x=1",
		"app.example.com#x",
		"*.example.com",
		"app.*.example.com",
		"App.Example.com",
		"APP.EXAMPLE.COM",
		"app_x.example.com",
		"app.example.com.",
		".app.example.com",
		"app..example.com",
		"-app.example.com",
		"app-.example.com",
		"app.-example.com",
		"app.example-.com",
		`${"a".repeat(64)}.example.com`,
		"app example.com",
		" app.example.com",
		"app.example.com ",
		"app.example.com\n",
		"\tapp.example.com",
		"app.example.com\0",
		"1.2.3.4",
		"127.0.0.1",
		"app.example.123",
		"[::1]",
		"::1",
		"a.b.c.1",
		"\u00fcn\u00ef.example.com",
		"app.\u0435xample.com",
		"app,example.com",
		"app.example.com,other.example.com",
		"workers.dev",
	])("refuses %j", (value) => {
		const errors = errorsFor(value);
		expect(errors).toHaveLength(1);
		expect(errors.join(" ")).toMatch(/^CUSTOM_DOMAIN must be a bare, lowercase hostname/);
		expect(errors.join(" ")).not.toMatch(/workers\.dev/);
	});

	test.each(["app.workers.dev", "x.y.workers.dev", "my-worker.my-team.workers.dev"])(
		"refuses the workers.dev address %j: that is not a custom domain",
		(value) => {
			const errors = errorsFor(value);
			expect(errors).toHaveLength(1);
			expect(errors.join(" ")).toMatch(/CUSTOM_DOMAIN.*workers\.dev.*not a custom domain/);
		},
	);

	test.each(["", " ", "   ", "\n"])("refuses a set-but-empty value %j", (value) => {
		const errors = errorsFor(value);
		expect(errors).toHaveLength(1);
		expect(errors.join(" ")).toMatch(/CUSTOM_DOMAIN is set but empty/);
	});

	test("a refusal never repeats the value, and it joins the other problems", () => {
		const odd = "Secret_Host.Example.COM";
		const errors = errorsOf("nope", { ...GOOD, D1_DATABASE_ID: "", CUSTOM_DOMAIN: odd });
		expect(errors).toHaveLength(3);
		expect(errors.join("\n")).not.toContain(odd);
		expect(errors.join("\n")).not.toContain("Secret");
	});

	test.each([demo, production])(
		"$mode: routes is exactly one custom domain, and nothing else changes",
		(inputs) => {
			const config = buildConfig({ ...inputs, customDomain: HOST });
			expect(config.routes).toEqual([{ pattern: HOST, custom_domain: true }]);
			expect(config).toEqual({ ...buildConfig(inputs), routes: [{ pattern: HOST, custom_domain: true }] });
			expect(config.workers_dev).toBe(inputs.mode === "demo");
			expect(config.preview_urls).toBe(false);
		},
	);

	test.each([demo, production])(
		"$mode: still no AUTH_MODE or NOW_OVERRIDE, and only the two vars",
		(inputs) => {
			const config = buildConfig({ ...inputs, customDomain: HOST });
			expect(Object.keys(config.vars).sort()).toEqual(["POLICY_AUD", "TEAM_DOMAIN"]);
			const text = renderConfig(config);
			for (const forbidden of ["AUTH_MODE", "NOW_OVERRIDE", "stub", "allowed"])
				expect(text).not.toContain(forbidden);
			expect(parseJsonc(text)).toEqual(config);
			expect(text.split(HOST)).toHaveLength(2);
		},
	);

	test("the only new values in the file are the host and the custom_domain flag", () => {
		const leaves = (value: unknown): unknown[] =>
			Array.isArray(value)
				? value.flatMap(leaves)
				: typeof value === "object" && value !== null
					? Object.values(value).flatMap(leaves)
					: [value];
		const before = leaves(buildConfig(production));
		const after = leaves(buildConfig({ ...production, customDomain: HOST }));
		expect(after.filter((leaf) => typeof leaf === "string" && !before.includes(leaf))).toEqual([HOST]);
		const trues = (list: unknown[]) => list.filter((leaf) => leaf === true).length;
		expect(trues(after)).toBe(trues(before) + 1);
		expect(after).toHaveLength(before.length + 2);
	});

	test("generate writes it, says so, and reminds the reader about Access", () => {
		const written: string[] = [];
		const result = generate(["--mode", "demo"], withHost(HOST), {
			defaultOut: "/work/x.generated.jsonc",
			readExisting: () => undefined,
			write: (_file, text) => void written.push(text),
		});
		expect(result.exitCode).toBe(0);
		expect(parseJsonc(written.join(""))).toEqual(buildConfig({ ...demo, customDomain: HOST }));
		const said = result.messages.join(" ");
		expect(said).toContain(HOST);
		expect(said).toMatch(/Access/);
		expect(said).toMatch(/before you deploy/i);
	});

	test("a bad value writes nothing", () => {
		const written: string[] = [];
		const result = generate(["--mode", "demo"], withHost("https://app.example.com"), {
			defaultOut: "/work/x.generated.jsonc",
			readExisting: () => undefined,
			write: (_file, text) => void written.push(text),
		});
		expect(result.exitCode).toBe(1);
		expect(written).toEqual([]);
		expect(result.messages.join(" ")).toContain("CUSTOM_DOMAIN");
	});

	describe("on the command line", () => {
		const dir = mkdtempSync(path.join(tmpdir(), "generate-config-domain-"));
		afterAll(() => {
			rmSync(dir, { recursive: true, force: true });
		});
		const script = path.join(import.meta.dirname, "generate-config.mjs");
		const run = (args: string[], env: Record<string, string>) =>
			spawnSync(process.execPath, [script, ...args], {
				env: { PATH: process.env["PATH"] ?? "", ...env },
				encoding: "utf8",
			});

		test("writes the route", () => {
			const out = path.join(dir, "ok.generated.jsonc");
			const result = run(["--mode", "demo", "--out", out], { ...GOOD, CUSTOM_DOMAIN: HOST });
			expect(result.status, result.stderr).toBe(0);
			expect(parseJsonc(readFileSync(out, "utf8"))).toEqual(buildConfig({ ...demo, customDomain: HOST }));
			expect(result.stdout).toContain(HOST);
		});

		test("refuses a bad value, exit 1, no file, and never prints it", () => {
			const out = path.join(dir, "bad.generated.jsonc");
			const result = run(["--mode", "demo", "--out", out], {
				...GOOD,
				CUSTOM_DOMAIN: "Secret_Host.Example.COM",
			});
			expect(result.status).toBe(1);
			expect(result.stderr).toContain("CUSTOM_DOMAIN");
			expect(result.stderr + result.stdout).not.toContain("Secret");
			expect(existsSync(out)).toBe(false);
		});

		test("an empty value is refused too", () => {
			const out = path.join(dir, "empty.generated.jsonc");
			const result = run(["--mode", "demo", "--out", out], { ...GOOD, CUSTOM_DOMAIN: "" });
			expect(result.status).toBe(1);
			expect(existsSync(out)).toBe(false);
		});
	});
});
