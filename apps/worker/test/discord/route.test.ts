import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { BOB_NO_NUMBERS_WORDS } from "@home-budget/core";
import { z } from "zod";
import { UNKNOWN_COMMAND, WRONG_SERVER } from "../../src/discord/interactions.ts";
import { COMMAND_ENTRIES } from "../../src/discord/definitions.ts";
import { call } from "../api/helpers.ts";
import {
	APP_ID,
	GUILD_ID,
	INTERACTION_TOKEN,
	OTHER_GUILD_ID,
	PATH,
	botBindings,
	command,
	send,
	sentBody,
} from "./helpers.ts";
import { makeKeys, type TestKeys, stampNow } from "./keys.ts";

let keys: TestKeys;
let intruder: TestKeys;
beforeAll(async () => {
	keys = await makeKeys();
	intruder = await makeKeys();
});

const Reply = z.object({
	type: z.number(),
	data: z
		.object({ content: z.string().optional(), flags: z.number().optional(), allowed_mentions: z.unknown() })
		.optional(),
});
const reply = async (res: Response) => Reply.parse(await res.json());
const Patched = z.object({ content: z.string(), allowed_mentions: z.unknown() });

const discordCalls = () =>
	vi
		.spyOn(globalThis, "fetch")
		.mockImplementation(() => Promise.resolve(new Response("{}", { status: 200 })));

afterEach(() => {
	vi.restoreAllMocks();
});

describe("the endpoint is off without a public key", () => {
	test.each([undefined, "", "   "])(
		"DISCORD_PUBLIC_KEY %j: a plain 404, even for a good signature",
		async (value) => {
			const { res } = await send(keys, { type: 1 }, { bindings: { DISCORD_PUBLIC_KEY: value } });
			expect(res.status).toBe(404);
			expect(await res.json()).toEqual({
				error: { code: "not_found", message: "There is nothing at that address." },
			});
		},
	);
});

describe("the signature is checked first, and says nothing about why it failed", () => {
	const refused = async (sent: Promise<{ res: Response }>) => {
		const { res } = await sent;
		expect(res.status).toBe(401);
		expect(await res.json()).toEqual({ error: { code: "unauthorized", message: "Not allowed." } });
	};

	test("a missing signature", async () => {
		await refused(send(keys, { type: 1 }, { signature: null }));
	});

	test("a signature from another key", async () => {
		await refused(send(keys, { type: 1 }, { keys: intruder }));
	});

	test("a body changed after signing", async () => {
		const timestamp = stampNow();
		const signature = await keys.sign(timestamp, JSON.stringify({ type: 1 }));
		await refused(send(keys, command("help"), { timestamp, signature }));
	});

	test("a request from six minutes ago, correctly signed", async () => {
		await refused(send(keys, { type: 1 }, { timestamp: stampNow(-360) }));
	});

	test("an unsigned body that isn't even JSON is a 401, not a 400 (nothing is parsed before the check)", async () => {
		await refused(send(keys, null, { raw: "not json", signature: "00".repeat(64) }));
	});

	test("a bad key in the secret never lets anything through", async () => {
		await refused(send(keys, { type: 1 }, { bindings: { DISCORD_PUBLIC_KEY: "nothex" } }));
	});

	test("no Discord call happens for a refused request", async () => {
		const spy = discordCalls();
		const { res, settle } = await send(keys, command("bob", { question: "hi" }), { keys: intruder });
		await settle();
		expect(res.status).toBe(401);
		expect(spy).not.toHaveBeenCalled();
	});

	test("it needs no login and no X-Now header", async () => {
		const { res } = await send(keys, { type: 1 });
		expect(res.status).toBe(200);
	});

	test("only POST is public: a GET falls through to the login like any other address", async () => {
		const res = await call(PATH, { method: "GET", bindings: botBindings(keys) });
		expect(res.status).toBe(401);
	});

	test("a body over 64 KB is refused before it is read (413)", async () => {
		const { res } = await send(keys, null, { raw: "x".repeat(64 * 1024 + 1) });
		expect(res.status).toBe(413);
	});
});

describe("the headers are checked before the body is read", () => {
	const hex128 = "ab".repeat(64);
	const readsOfBody = () => vi.spyOn(Request.prototype, "arrayBuffer");

	test.each([
		["no signature header", { signature: null }],
		["a signature that isn't hex", { signature: "zz".repeat(64) }],
		["a signature one character short", { signature: hex128.slice(1) }],
		["a signature one character long", { signature: `${hex128}0` }],
		["an empty signature", { signature: "" }],
		["no timestamp header", { timestamp: "" }],
	])("%s is a 401 and the body is never read", async (_name, over) => {
		const reads = readsOfBody();
		const { res } = await send(keys, { type: 1 }, over);
		expect(res.status).toBe(401);
		expect(await res.json()).toEqual({ error: { code: "unauthorized", message: "Not allowed." } });
		expect(reads).not.toHaveBeenCalled();
	});

	test("the check comes before the size limit: bad headers with a huge body is a 401, not a 413", async () => {
		const { res } = await send(keys, null, { raw: "x".repeat(64 * 1024 + 1), signature: null });
		expect(res.status).toBe(401);
	});

	test("a well-formed signature header is enough to get as far as reading the body", async () => {
		const reads = readsOfBody();
		const { res } = await send(keys, { type: 1 }, { signature: hex128 });
		expect(res.status).toBe(401);
		expect(reads).toHaveBeenCalledTimes(1);
	});

	test("capital letters in the signature header are fine", async () => {
		const timestamp = stampNow();
		const body = JSON.stringify({ type: 1 });
		const signature = (await keys.sign(timestamp, body)).toUpperCase();
		const { res } = await send(keys, null, { raw: body, timestamp, signature });
		expect(res.status).toBe(200);
	});

	test("the bot being off still comes first: a 404 even with no headers at all", async () => {
		const { res } = await send(
			keys,
			{ type: 1 },
			{ signature: null, bindings: { DISCORD_PUBLIC_KEY: undefined } },
		);
		expect(res.status).toBe(404);
	});
});

describe("the public key secret is trimmed where it is read", () => {
	test.each([
		["a trailing newline", "\n"],
		["spaces around it", " "],
	])("%s still verifies", async (_name, pad) => {
		const { res } = await send(
			keys,
			{ type: 1 },
			{ bindings: { DISCORD_PUBLIC_KEY: `${pad}${keys.publicKeyHex}${pad}` } },
		);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ type: 1 });
	});
});

describe("PING", () => {
	test("is answered with a PONG, and nothing else", async () => {
		const { res } = await send(keys, { type: 1 });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ type: 1 });
	});

	test("needs no server: Discord's endpoint check carries none", async () => {
		const { res } = await send(keys, { type: 1 }, { bindings: { DISCORD_GUILD_ID: undefined } });
		expect(await res.json()).toEqual({ type: 1 });
	});
});

describe("signed but unreadable", () => {
	test.each([["not json"], ['{"type":"two"}'], ["[]"], ["null"]])(
		"%s is a 400 with no detail",
		async (raw) => {
			const { res } = await send(keys, null, { raw });
			expect(res.status).toBe(400);
			expect(await res.json()).toEqual({
				error: { code: "invalid_request", message: "The request couldn't be read." },
			});
		},
	);

	test("a component or modal interaction gets a private line, nothing else", async () => {
		const out = await reply((await send(keys, { type: 3, guild_id: GUILD_ID })).res);
		expect(out).toMatchObject({ type: 4, data: { flags: 64, allowed_mentions: { parse: [] } } });
	});
});

describe("odd shapes that are signed", () => {
	const invalid = { error: { code: "invalid_request", message: "The request couldn't be read." } };

	test.each([[Number.MAX_SAFE_INTEGER], [18], [true], [{}]])(
		"a guild_id that isn't text (%j) is a 400, never compared",
		async (guild) => {
			const { res } = await send(keys, { ...command("help"), guild_id: guild });
			expect(res.status).toBe(400);
			expect(await res.json()).toEqual(invalid);
		},
	);

	test("a Content-Length far past the real body is refused by size (413) without trusting the body", async () => {
		const { res } = await send(keys, { type: 1 }, { headers: { "Content-Length": String(64 * 1024 + 1) } });
		expect(res.status).toBe(413);
	});

	test("a Content-Length a little larger than the real body is never a server error", async () => {
		const { res } = await send(keys, { type: 1 }, { headers: { "Content-Length": "5000" } });
		expect(res.status).toBeLessThan(500);
	});

	test("a Content-Length smaller than the real body is never a server error", async () => {
		const { res } = await send(keys, { type: 1 }, { headers: { "Content-Length": "3" } });
		expect(res.status).toBeLessThan(500);
	});
});

describe("only the household's server is answered", () => {
	test.each([
		["another server", command("help", undefined, OTHER_GUILD_ID), {}],
		["a direct message (no server)", command("help", undefined, null), {}],
		["a server id of null", { ...command("help"), guild_id: null }, {}],
		["no server configured", command("help"), { DISCORD_GUILD_ID: undefined }],
		["a configured id that isn't an id", command("help"), { DISCORD_GUILD_ID: "household" }],
		["the right id with one digit more", command("help", undefined, `${GUILD_ID}0`), {}],
	])("%s: one private line and nothing else", async (_name, payload, bindings) => {
		const spy = discordCalls();
		const { res, settle } = await send(keys, payload, { bindings });
		await settle();
		expect(res.status).toBe(200);
		expect(await reply(res)).toEqual({
			type: 4,
			data: { content: WRONG_SERVER, flags: 64, allowed_mentions: { parse: [] } },
		});
		expect(spy).not.toHaveBeenCalled();
	});

	test("/bob from another server never reaches Bob", async () => {
		const { res, settle } = await send(keys, command("bob", { question: "what is left?" }, OTHER_GUILD_ID));
		await settle();
		expect((await reply(res)).data?.content).toBe(WRONG_SERVER);
	});
});

describe("/help", () => {
	test("lists every command that exists, in plain words, for everyone to see", async () => {
		const out = await reply((await send(keys, command("help"))).res);
		expect(out.type).toBe(4);
		expect(out.data?.flags).toBeUndefined();
		expect(out.data?.allowed_mentions).toEqual({ parse: [] });
		for (const entry of COMMAND_ENTRIES) expect(out.data?.content).toContain(entry.help);
		expect(out.data?.content).toContain("/bob");
		expect(out.data?.content).toContain("/help");
	});

	test("lists only the commands that exist (nothing about commands that aren't built)", async () => {
		const content = (await reply((await send(keys, command("help"))).res)).data?.content ?? "";
		const named = content.match(/\/[a-z]+/g) ?? [];
		expect(new Set(named)).toEqual(new Set(COMMAND_ENTRIES.map((e) => `/${e.definition.name}`)));
	});
});

describe("an unknown command", () => {
	test.each(["add", "", "BOB"])("%j gets a private line", async (name) => {
		const out = await reply((await send(keys, command(name))).res);
		expect(out).toMatchObject({ type: 4, data: { content: UNKNOWN_COMMAND, flags: 64 } });
	});

	test("an interaction with no command data gets the same", async () => {
		const out = await reply((await send(keys, { type: 2, guild_id: GUILD_ID })).res);
		expect(out.data?.content).toBe(UNKNOWN_COMMAND);
	});
});

describe("secrets stay secret", () => {
	test("no answer holds the key, the app id or the server id", async () => {
		discordCalls();
		const texts: string[] = [];
		for (const payload of [
			{ type: 1 },
			command("help"),
			command("bob", { question: "hi" }),
			command("help", undefined, OTHER_GUILD_ID),
		]) {
			const sent = await send(keys, payload);
			texts.push(await sent.res.text());
			await sent.settle();
		}
		const refused = await send(keys, { type: 1 }, { signature: null });
		texts.push(await refused.res.text());
		for (const text of texts) {
			expect(text).not.toContain(keys.publicKeyHex);
			expect(text).not.toContain(APP_ID);
			expect(text).not.toContain(GUILD_ID);
		}
	});

	test("answers are never stored or shared by a cache", async () => {
		const { res } = await send(keys, { type: 1 });
		expect(res.headers.get("Cache-Control")).toBe("no-store");
	});
});

describe("/bob through the route (no AI binding in the test, so Bob says he cannot read the numbers)", () => {
	test("answers at once with the loading state, then posts into that same message", async () => {
		const spy = discordCalls();
		const { res, settle } = await send(keys, command("bob", { question: "Can we afford pizza?" }));
		expect(await reply(res)).toEqual({ type: 5, data: { allowed_mentions: { parse: [] } } });
		await settle();
		expect(spy).toHaveBeenCalledTimes(1);
		const [url, init] = spy.mock.calls[0] ?? [];
		expect(url).toBe(
			`https://discord.com/api/v10/webhooks/${APP_ID}/${INTERACTION_TOKEN}/messages/@original`,
		);
		expect(init?.method).toBe("PATCH");
		expect(init?.redirect).toBe("error");
		expect(init?.signal).toBeInstanceOf(AbortSignal);
		expect(new Headers(init?.headers).has("authorization")).toBe(false);
		expect(Patched.parse(sentBody(spy))).toEqual({
			content: BOB_NO_NUMBERS_WORDS,
			allowed_mentions: { parse: [] },
		});
	});

	test("an empty question is turned away privately before anything is deferred", async () => {
		const spy = discordCalls();
		const { res, settle } = await send(keys, command("bob", { question: " " }));
		await settle();
		expect(await reply(res)).toMatchObject({ type: 4, data: { flags: 64 } });
		expect(spy).not.toHaveBeenCalled();
	});

	test("from another server it says the one private line and posts nothing", async () => {
		const spy = discordCalls();
		const { res, settle } = await send(keys, command("bob", { question: "hi" }, OTHER_GUILD_ID));
		await settle();
		expect((await reply(res)).data?.content).toBe(WRONG_SERVER);
		expect(spy).not.toHaveBeenCalled();
	});
});

describe("/help and unknown commands through the route", () => {
	test("/help lists every command that exists, publicly, with no pings", async () => {
		const out = await reply((await send(keys, command("help"))).res);
		expect(out.type).toBe(4);
		expect(out.data?.flags).toBeUndefined();
		expect(out.data?.allowed_mentions).toEqual({ parse: [] });
		for (const entry of COMMAND_ENTRIES) expect(out.data?.content).toContain(entry.help);
	});

	test("an unknown command gets one private line", async () => {
		const out = await reply((await send(keys, command("add"))).res);
		expect(out).toMatchObject({ type: 4, data: { content: UNKNOWN_COMMAND, flags: 64 } });
	});
});
