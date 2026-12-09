import { z } from "zod";
import { describe, expect, test, vi } from "vitest";
import type { Fetch } from "../../src/simplefin/client.ts";
import {
	MAX_NOTICE_CHARS,
	createThrottle,
	noticeText,
	parseWebhook,
	sendNotice,
	sendText,
} from "../../src/notify/discord.ts";

// A made-up webhook: the id and the token are built from parts, nothing here is a real address.
const HOOK_ID = "1".repeat(18);
const HOOK_TOKEN = "t".repeat(40);
const HOOK = `https://discord.com/api/webhooks/${HOOK_ID}/${HOOK_TOKEN}`;

describe("parseWebhook", () => {
	test("accepts a Discord webhook address (discord.com or discordapp.com), trimming what pasting adds", () => {
		expect(parseWebhook(HOOK)).toBe(HOOK);
		expect(parseWebhook(`  ${HOOK}\n`)).toBe(HOOK);
		const old = `https://discordapp.com/api/webhooks/${HOOK_ID}/${HOOK_TOKEN}`;
		expect(parseWebhook(old)).toBe(old);
	});

	test.each([
		["nothing", undefined],
		["blank", "   "],
		["http, not https", HOOK.replace("https", "http")],
		["another host", HOOK.replace("discord.com", "example.com")],
		["a look-alike host", HOOK.replace("discord.com", "discord.com.example.com")],
		["a user in the address", HOOK.replace("https://", "https://user:pw@")],
		["a port", HOOK.replace("discord.com", "discord.com:8443")],
		["a query", `${HOOK}?wait=true`],
		["an extra path", `${HOOK}/slack`],
		["a short id", `https://discord.com/api/webhooks/123/${HOOK_TOKEN}`],
		["a short token", `https://discord.com/api/webhooks/${HOOK_ID}/abc`],
		["a token with odd characters", `https://discord.com/api/webhooks/${HOOK_ID}/${"t".repeat(19)}!`],
		["something that isn't an address", "not a url"],
	])("refuses %s", (_name, value) => {
		expect(parseWebhook(value)).toBeUndefined();
	});
});

describe("noticeText", () => {
	test("puts a mark for the level in front", () => {
		expect(noticeText({ level: "ok", text: "fine" })).toBe("✅ fine");
		expect(noticeText({ level: "info", text: "fyi" })).toBe("ℹ️ fyi");
		expect(noticeText({ level: "warn", text: "hmm" })).toBe("⚠️ hmm");
		expect(noticeText({ level: "error", text: "bad" })).toBe("🚨 bad");
	});

	test("cuts a long message so Discord never refuses it, and keeps a short one whole", () => {
		const long = noticeText({ level: "info", text: "x".repeat(5000) });
		expect(long).toBe(`ℹ️ ${"x".repeat(MAX_NOTICE_CHARS - 1)}…`);
		const exact = "y".repeat(MAX_NOTICE_CHARS);
		expect(noticeText({ level: "info", text: exact })).toBe(`ℹ️ ${exact}`);
	});
});

describe("sendNotice", () => {
	const ok = () => Promise.resolve(new Response(null, { status: 204 }));

	test("posts one JSON message to the webhook, as Budget Bob, mentioning nobody", async () => {
		const send = vi.fn<Fetch>(ok);
		expect(await sendNotice(HOOK, { level: "warn", text: "@everyone look" }, send)).toBe("sent");
		expect(send).toHaveBeenCalledTimes(1);
		const [url, init] = send.mock.calls[0] ?? [];
		expect(url).toBe(HOOK);
		expect(init?.method).toBe("POST");
		expect(init?.redirect).toBe("error");
		expect(JSON.parse(typeof init?.body === "string" ? init.body : "null")).toEqual({
			username: "Budget Bob",
			content: "⚠️ @everyone look",
			allowed_mentions: { parse: [] },
		});
	});

	test("with no webhook it does nothing at all", async () => {
		const send = vi.fn<Fetch>(ok);
		expect(await sendNotice(undefined, { level: "ok", text: "x" }, send)).toBe("off");
		expect(await sendNotice("", { level: "ok", text: "x" }, send)).toBe("off");
		expect(await sendNotice("  ", { level: "ok", text: "x" }, send)).toBe("off");
		expect(send).not.toHaveBeenCalled();
	});

	test("a secret that isn't a Discord webhook is never posted to", async () => {
		const send = vi.fn<Fetch>(ok);
		expect(await sendNotice("https://example.com/hook", { level: "ok", text: "x" }, send)).toBe("bad-url");
		expect(send).not.toHaveBeenCalled();
	});

	test("Discord saying no (a rate limit, a deleted webhook) or the network failing is 'failed', never a throw, and is not retried", async () => {
		for (const status of [400, 401, 404, 429, 500]) {
			const send = vi.fn<Fetch>(() => Promise.resolve(new Response("{}", { status })));
			expect(await sendNotice(HOOK, { level: "ok", text: "x" }, send)).toBe("failed");
			expect(send).toHaveBeenCalledTimes(1);
		}
		const down = vi.fn<Fetch>(() => Promise.reject(new TypeError("network down")));
		expect(await sendNotice(HOOK, { level: "ok", text: "x" }, down)).toBe("failed");
		expect(down).toHaveBeenCalledTimes(1);
	});

	test("it writes nothing to the logs, even when the post fails", async () => {
		const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) =>
			vi.spyOn(console, name).mockImplementation(() => undefined),
		);
		await sendNotice(HOOK, { level: "ok", text: "x" }, () => Promise.reject(new Error(HOOK)));
		await sendNotice(HOOK, { level: "ok", text: "x" }, () =>
			Promise.resolve(new Response("", { status: 500 })),
		);
		for (const spy of spies) expect(spy).not.toHaveBeenCalled();
		vi.restoreAllMocks();
	});
});

describe("sendText", () => {
	const ok = () => Promise.resolve(new Response(null, { status: 204 }));

	test("posts the words as they are (no mark), as Budget Bob, mentioning nobody", async () => {
		const send = vi.fn<Fetch>(ok);
		expect(await sendText(HOOK, "  Good morning @everyone  ", send)).toBe("sent");
		const [url, init] = send.mock.calls[0] ?? [];
		expect(url).toBe(HOOK);
		expect(JSON.parse(typeof init?.body === "string" ? init.body : "null")).toEqual({
			username: "Budget Bob",
			content: "Good morning @everyone",
			allowed_mentions: { parse: [] },
		});
	});

	test("cuts at the same limit as a notice, keeps one at the limit whole", async () => {
		const sent = async (text: string): Promise<string> => {
			const send = vi.fn<Fetch>(ok);
			await sendText(HOOK, text, send);
			const body = send.mock.calls[0]?.[1]?.body;
			return z.object({ content: z.string() }).parse(JSON.parse(typeof body === "string" ? body : "{}"))
				.content;
		};
		const exact = "a".repeat(MAX_NOTICE_CHARS);
		expect(await sent(exact)).toBe(exact);
		expect(await sent(`${exact}b`)).toBe(`${"a".repeat(MAX_NOTICE_CHARS - 1)}…`);
	});

	test("no webhook, a bad one, Discord saying no or the network failing: answered, never thrown, never posted wrongly", async () => {
		const send = vi.fn<Fetch>(ok);
		expect(await sendText(undefined, "x", send)).toBe("off");
		expect(await sendText("https://example.com/hook", "x", send)).toBe("bad-url");
		expect(send).not.toHaveBeenCalled();
		expect(await sendText(HOOK, "x", () => Promise.resolve(new Response("{}", { status: 429 })))).toBe(
			"failed",
		);
		expect(await sendText(HOOK, "x", () => Promise.reject(new TypeError("down")))).toBe("failed");
	});
});

describe("createThrottle", () => {
	test("lets one through, holds the rest for the window, then lets the next one through", () => {
		const due = createThrottle(1000);
		expect(due(5000)).toBe(true);
		expect(due(5000)).toBe(false);
		expect(due(5999)).toBe(false);
		expect(due(6000)).toBe(true);
		expect(due(6001)).toBe(false);
	});
});
