import { describe, expect, test } from "vitest";

// Rules about where a secret may be touched, checked on the Worker's own source (like test/db/no-upserts.test.ts).
const sources = import.meta.glob("../../src/**/*.ts", { query: "?raw", import: "default", eager: true });
const files = Object.entries(sources).flatMap(([file, text]) =>
	typeof text === "string" ? [[file.replace("../../src/", ""), text] as const] : [],
);
const filesWith = (pattern: RegExp): string[] =>
	files
		.filter(([, text]) => pattern.test(text))
		.map(([file]) => file)
		.sort();

describe("where the SimpleFIN secret is touched", () => {
	test("reads the source", () => {
		expect(files.length).toBeGreaterThan(20);
	});

	test("only the schema and the SimpleFIN store name the sealed column; every other read of Settings leaves it out", () => {
		expect(filesWith(/sealedValue|sealed_value/)).toEqual(["db/schema.ts", "simplefin/store.ts"]);
		// No read selects every column of Settings (that would include the sealed one): they pass `settingColumns`.
		expect(filesWith(/\.select\(\)\s*\.from\(\s*(?:t\.)?settings\s*\)/)).toEqual([]);
	});

	test("the SETTINGS_KEY secret is a binding read in two places (the SimpleFIN routes and the pull job's body), never a literal", () => {
		expect(filesWith(/\.SETTINGS_KEY\b/)).toEqual(["api/routes/admin.ts", "jobs/bodies.ts"]);
		expect(filesWith(/SETTINGS_KEY\s*[:=]\s*["'`]/)).toEqual([]);
	});

	test("nothing in the SimpleFIN code logs", () => {
		for (const [file, text] of files.filter(([file]) => file.startsWith("simplefin/"))) {
			expect(text, file).not.toMatch(/\bconsole\s*\./);
		}
		// And the SimpleFIN routes in admin.ts log nothing either (the only console use there is none).
		expect(files.find(([file]) => file === "api/routes/admin.ts")?.[1]).not.toMatch(/\bconsole\s*\./);
	});
});

describe("where the Discord webhook secret is touched", () => {
	test("DISCORD_WEBHOOK_URL is a binding read in four places (the hourly trigger, the crash alert, the problem report's logged line and the forwarded-bill email handler), never a literal", () => {
		expect(filesWith(/\.DISCORD_WEBHOOK_URL\b/)).toEqual([
			"api/errors.ts",
			"bug-report/file.ts",
			"email/handler.ts",
			"jobs/scheduled.ts",
		]);
		expect(filesWith(/DISCORD_WEBHOOK_URL\??:\s*string/)).toEqual(["api/env.ts"]);
		expect(filesWith(/discord(?:app)?\.com\/api\/webhooks\/\d/)).toEqual([]);
	});

	test("nothing under notify/ logs, and nothing but notify/ and the two callers posts to it", () => {
		for (const [file, text] of files.filter(([file]) => file.startsWith("notify/"))) {
			expect(text, file).not.toMatch(/\bconsole\s*\./);
		}
		expect(filesWith(/sendNotice\(/)).toEqual([
			"api/errors.ts",
			"bug-report/file.ts",
			"jobs/scheduled.ts",
			"notify/discord.ts",
		]);
	});
});
