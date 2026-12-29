import { describe, expect, test } from "vitest";

// Rules about where the bot's secrets are touched, checked on the Worker's own source (like test/simplefin/source-rules.test.ts).
const sources = import.meta.glob("../../src/**/*.ts", { query: "?raw", import: "default", eager: true });
const files = Object.entries(sources).flatMap(([file, text]) =>
	typeof text === "string" ? [[file.replace("../../src/", ""), text] as const] : [],
);
const filesWith = (pattern: RegExp): string[] =>
	files
		.filter(([, text]) => pattern.test(text))
		.map(([file]) => file)
		.sort();

/** The source with `/* … *\/` and `// …` comments taken out, so a rule is about code, not about what a comment says. */
const withoutComments = (text: string): string =>
	text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
const codeFilesWith = (pattern: RegExp): string[] =>
	files
		.filter(([, text]) => pattern.test(withoutComments(text)))
		.map(([file]) => file)
		.sort();

describe("where the Discord bot's secrets are touched", () => {
	test("reads the source", () => {
		expect(files.length).toBeGreaterThan(20);
	});

	test("DISCORD_PUBLIC_KEY is read by the route alone; DISCORD_APP_ID and DISCORD_GUILD_ID by interactions.ts alone; none is ever a literal", () => {
		expect(filesWith(/\.DISCORD_PUBLIC_KEY\b/)).toEqual(["api/routes/discord.ts"]);
		expect(filesWith(/\.DISCORD_APP_ID\b/)).toEqual(["discord/interactions.ts"]);
		expect(filesWith(/\.DISCORD_GUILD_ID\b/)).toEqual(["discord/interactions.ts"]);
		expect(filesWith(/DISCORD_(?:PUBLIC_KEY|APP_ID|GUILD_ID)\??:\s*string/)).toEqual(["api/env.ts"]);
		expect(filesWith(/DISCORD_(?:PUBLIC_KEY|APP_ID|GUILD_ID)\s*[:=]\s*["'`]/)).toEqual([]);
	});

	test("no other way of reaching a secret: no destructuring, no brackets, no bare name outside the files that own it", () => {
		// Any mention at all of a secret's name in code (not comments): `env.X`, `const { X } = env`, `env["X"]`, `X`.
		expect(codeFilesWith(/DISCORD_PUBLIC_KEY/)).toEqual(["api/env.ts", "api/routes/discord.ts"]);
		expect(codeFilesWith(/DISCORD_APP_ID/)).toEqual(["api/env.ts", "discord/interactions.ts"]);
		expect(codeFilesWith(/DISCORD_GUILD_ID/)).toEqual(["api/env.ts", "discord/interactions.ts"]);
		// A name built from pieces, or the whole env handed around by key, would dodge the lines above.
		expect(codeFilesWith(/["'`]DISCORD_["'`]|["'`]DISCORD_\$\{/)).toEqual([]);
		expect(codeFilesWith(/(?:Object\.(?:keys|values|entries)|\.\.\.)\s*\(?\s*(?:c\.)?env\b/)).toEqual([]);
	});

	test("the webhook secret stays with the four files that read it; the brief is handed the address and only it posts, through sendText", () => {
		expect(codeFilesWith(/DISCORD_WEBHOOK_URL/)).toEqual([
			"api/env.ts",
			"api/errors.ts",
			"bug-report/file.ts",
			"email/handler.ts",
			"jobs/scheduled.ts",
		]);
		expect(codeFilesWith(/\.DISCORD_WEBHOOK_URL\b/)).toEqual([
			"api/errors.ts",
			"bug-report/file.ts",
			"email/handler.ts",
			"jobs/scheduled.ts",
		]);
		// The brief is built in discord/brief.ts (no network at all) and sent from jobs/brief.ts; the low-balance alert is worded in
		// discord/low-balance.ts (no network either) and sent from jobs/low-balance.ts; the monthly recap is worded in discord/recap.ts and sent from
		// jobs/recap.ts; the reminders' ping is sent from jobs/reminders.ts (its words are core's `reminderPingText`) and the missed debt payment's from jobs/debt-alerts.ts. Those five jobs are the only callers of sendText.
		expect(codeFilesWith(/\bsendText\(/)).toEqual([
			"jobs/brief.ts",
			"jobs/debt-alerts.ts",
			"jobs/low-balance.ts",
			"jobs/recap.ts",
			"jobs/reminders.ts",
			"notify/discord.ts",
		]);
		// The bill email handler is the one caller of sendTextWhy (the same post, with the reason it failed).
		expect(codeFilesWith(/\bsendTextWhy\(/)).toEqual(["email/handler.ts", "notify/discord.ts"]);
		expect(
			codeFilesWith(/\bfetch\b/).filter(
				(file) =>
					file.startsWith("discord/brief") ||
					file === "jobs/brief.ts" ||
					file === "discord/low-balance.ts" ||
					file === "jobs/low-balance.ts" ||
					file === "discord/recap.ts" ||
					file === "jobs/recap.ts" ||
					file === "jobs/reminders.ts",
			),
		).toEqual([]);
		for (const file of [
			"discord/brief.ts",
			"jobs/brief.ts",
			"discord/low-balance.ts",
			"jobs/low-balance.ts",
			"discord/recap.ts",
			"jobs/recap.ts",
			"jobs/reminders.ts",
		]) {
			const text = files.find(([name]) => name === file)?.[1] ?? "";
			expect(text, file).not.toMatch(/\bconsole\s*\./);
			expect(text, file).not.toMatch(/Authorization|DISCORD_BOT_TOKEN/i);
		}
	});

	test("the comment stripper keeps code and drops comments", () => {
		expect(withoutComments("a // DISCORD_APP_ID\nb")).toBe("a \nb");
		expect(withoutComments("a /* DISCORD_APP_ID */ b")).toBe("a  b");
		expect(withoutComments('fetch("https://x/y") // z')).toContain("https://x/y");
		expect(withoutComments("const { DISCORD_APP_ID } = env;")).toContain("DISCORD_APP_ID");
	});

	test("the bot never uses a bot token", () => {
		const mine = files.filter(([file]) => file.startsWith("discord/") || file === "api/routes/discord.ts");
		expect(mine.length).toBeGreaterThan(5);
		for (const [file, text] of mine) expect(text, file).not.toMatch(/DISCORD_BOT_TOKEN|Authorization/i);
	});

	test("nothing under discord/ logs, and only discord/follow-up.ts talks to Discord's API", () => {
		for (const [file, text] of files.filter(([file]) => file.startsWith("discord/"))) {
			expect(text, file).not.toMatch(/\bconsole\s*\./);
		}
		expect(filesWith(/discord\.com\/api/)).toEqual(["discord/follow-up.ts"]);
	});

	test("only the route uses the signature check, and it comes before the body is parsed", () => {
		expect(filesWith(/verifyDiscordSignature\(/)).toEqual(["api/routes/discord.ts", "discord/verify.ts"]);
		const route = files.find(([file]) => file === "api/routes/discord.ts")?.[1] ?? "";
		expect(route.indexOf("verifyDiscordSignature(")).toBeGreaterThan(-1);
		expect(route.indexOf("verifyDiscordSignature(")).toBeLessThan(route.indexOf("JSON.parse"));
	});
});

describe("where the problem-report secrets are touched", () => {
	test("BUG_REPORT_TOKEN and BUG_REPORT_REPO are read by bug-report/file.ts alone, never a literal, never in a config", () => {
		expect(codeFilesWith(/\.BUG_REPORT_TOKEN\b/)).toEqual(["bug-report/file.ts"]);
		expect(codeFilesWith(/\.BUG_REPORT_REPO\b/)).toEqual(["bug-report/file.ts"]);
		expect(codeFilesWith(/["'`]BUG_REPORT_/)).toEqual([]);
		// The code that files a report never logs, and only it talks to GitHub.
		for (const [file, text] of files.filter(([file]) => file.startsWith("bug-report/"))) {
			expect(text, file).not.toMatch(/\bconsole\s*\./);
		}
		expect(codeFilesWith(/api\.github\.com/)).toEqual(["bug-report/file.ts"]);
	});

	test("the report's words reach the audit log nowhere: file.ts never puts the text or the page into an insert", () => {
		const file = files.find(([name]) => name === "bug-report/file.ts")?.[1] ?? "";
		const insertText =
			withoutComments(file)
				.match(/sql`[\s\S]*?`/g)
				?.join("\n") ?? "";
		expect(insertText).not.toMatch(/checked\.text|input\.text|checked\.page|issue\.body/);
	});
});
