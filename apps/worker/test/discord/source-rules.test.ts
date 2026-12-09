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
