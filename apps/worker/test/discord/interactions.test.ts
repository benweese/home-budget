import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import type { Bindings } from "../../src/api/env.ts";
import { FAILED_TEXT } from "../../src/discord/ask-bob.ts";
import { EMPTY_QUESTION, LONG_QUESTION, handledNames } from "../../src/discord/commands.ts";
import { COMMAND_DEFINITIONS, COMMAND_ENTRIES } from "../../src/discord/definitions.ts";
import {
	NOT_A_COMMAND,
	NOT_READY,
	UNKNOWN_COMMAND,
	WRONG_SERVER,
	interactionSchema,
	respondToInteraction,
} from "../../src/discord/interactions.ts";
import { localBindings } from "../api/helpers.ts";
import { APP_ID, GUILD_ID, INTERACTION_TOKEN, OTHER_GUILD_ID, command, sentBody } from "./helpers.ts";

const Reply = z.object({ content: z.string() });
type Ask = (env: Bindings, question: string, now: Date, userId?: string) => Promise<string>;
const NOW = new Date("2026-12-03T15:00:00Z");
const env = (over: Partial<Bindings> = {}): Bindings => ({
	...localBindings(),
	DISCORD_APP_ID: APP_ID,
	DISCORD_GUILD_ID: GUILD_ID,
	...over,
});

/** Runs one interaction with a fake Bob; returns the reply and what was kept alive for afterward. */
async function run(
	payload: unknown,
	over: Partial<Bindings> = {},
	ask = vi.fn<Ask>(() => Promise.resolve("An answer.")),
) {
	const kept: Promise<void>[] = [];
	const parsed = interactionSchema.parse(payload);
	const response = await respondToInteraction(
		env(over),
		parsed,
		NOW,
		(work) => {
			kept.push(work);
		},
		ask,
	);
	return {
		response,
		ask,
		settle: async (): Promise<void> => {
			await Promise.all(kept);
		},
	};
}

const patches = () =>
	vi
		.spyOn(globalThis, "fetch")
		.mockImplementation(() => Promise.resolve(new Response("{}", { status: 200 })));
const contentOfPatch = (spy: ReturnType<typeof patches>): unknown => sentBody(spy);

describe("the commands and their definitions match one to one", () => {
	test("every definition has a handler and every handler a definition", () => {
		expect(handledNames()).toEqual(COMMAND_DEFINITIONS.map((d) => d.name).sort());
	});

	test("Discord's naming rules hold, and every command has a help line", () => {
		for (const entry of COMMAND_ENTRIES) {
			const { definition } = entry;
			expect(definition.name).toMatch(/^[a-z0-9_-]{1,32}$/);
			expect(definition.description.length).toBeGreaterThanOrEqual(1);
			expect(definition.description.length).toBeLessThanOrEqual(100);
			expect(entry.help).toContain(`/${definition.name}`);
			for (const option of definition.options ?? []) {
				expect(option.name).toMatch(/^[a-z0-9_-]{1,32}$/);
				expect(option.description.length).toBeLessThanOrEqual(100);
			}
		}
		expect(new Set(COMMAND_DEFINITIONS.map((d) => d.name)).size).toBe(COMMAND_DEFINITIONS.length);
	});

	test("/bob takes one required text option of 1 to 500 characters", () => {
		const bob = COMMAND_DEFINITIONS.find((d) => d.name === "bob");
		expect(bob?.options).toHaveLength(1);
		expect(bob?.options?.at(0)).toMatchObject({
			type: 3,
			name: "question",
			required: true,
			min_length: 1,
			max_length: 500,
		});
	});
});

describe("respondToInteraction", () => {
	test("a PING is a PONG, before any server check", async () => {
		expect((await run({ type: 1 }, { DISCORD_GUILD_ID: undefined })).response).toEqual({ type: 1 });
	});

	test("anything that isn't a slash command is turned away privately", async () => {
		for (const type of [4, 5]) {
			expect((await run({ type, guild_id: GUILD_ID })).response).toEqual({
				type: 4,
				data: { content: NOT_A_COMMAND, flags: 64, allowed_mentions: { parse: [] } },
			});
		}
	});

	test.each([
		["another server", command("bob", { question: "hi" }, OTHER_GUILD_ID), {}],
		["a direct message", command("bob", { question: "hi" }, null), {}],
		["no server configured", command("bob", { question: "hi" }), { DISCORD_GUILD_ID: undefined }],
		["a blank server configured", command("bob", { question: "hi" }), { DISCORD_GUILD_ID: " " }],
		[
			"a direct message with no server configured",
			command("bob", { question: "hi" }, null),
			{ DISCORD_GUILD_ID: undefined },
		],
		[
			"a configured server that isn't an id, matched by the same words",
			command("bob", { question: "hi" }, "household"),
			{ DISCORD_GUILD_ID: "household" },
		],
	])("%s: the one private line, and Bob is never asked", async (_name, payload, over) => {
		const { response, ask, settle } = await run(payload, over);
		expect(response).toEqual({
			type: 4,
			data: { content: WRONG_SERVER, flags: 64, allowed_mentions: { parse: [] } },
		});
		expect(ask).not.toHaveBeenCalled();
		return settle();
	});

	test("the same server id with a different value is another server", async () => {
		const other = `${GUILD_ID.slice(0, -1)}9`;
		expect((await run(command("help", undefined, other))).response.data?.content).toBe(WRONG_SERVER);
	});

	test("an unknown or missing command name", async () => {
		for (const payload of [command("nope"), command(""), { type: 2, guild_id: GUILD_ID }]) {
			expect((await run(payload)).response.data).toEqual({
				content: UNKNOWN_COMMAND,
				flags: 64,
				allowed_mentions: { parse: [] },
			});
		}
	});

	test("/help answers now, publicly, with no pings", async () => {
		const { response } = await run(command("help"));
		expect(response.type).toBe(4);
		expect(response.data?.content).toContain("/bob");
		expect(response.data?.flags).toBeUndefined();
		expect(response.data?.allowed_mentions).toEqual({ parse: [] });
	});

	test("/bob defers, asks with the trimmed question and the real moment, and posts the answer", async () => {
		const spy = patches();
		const { response, ask, settle } = await run(command("bob", { question: "  Can we afford pizza?  " }));
		expect(response).toEqual({ type: 5, data: { allowed_mentions: { parse: [] } } });
		await settle();
		expect(ask).toHaveBeenCalledTimes(1);
		expect(ask).toHaveBeenCalledWith(
			expect.objectContaining({ DISCORD_GUILD_ID: GUILD_ID }),
			"Can we afford pizza?",
			NOW,
			undefined,
		);
		expect(spy.mock.calls[0]?.[0]).toBe(
			`https://discord.com/api/v10/webhooks/${APP_ID}/${INTERACTION_TOKEN}/messages/@original`,
		);
		expect(contentOfPatch(spy)).toEqual({ content: "An answer.", allowed_mentions: { parse: [] } });
	});

	test("the answer cannot ping anyone and is cut at 2000 characters", async () => {
		const spy = patches();
		const { settle } = await run(
			command("bob", { question: "hi" }),
			{},
			vi.fn<Ask>(() => Promise.resolve(`@everyone ${"a".repeat(3000)}`)),
		);
		await settle();
		expect(contentOfPatch(spy)).toMatchObject({ allowed_mentions: { parse: [] } });
		const content = Reply.parse(contentOfPatch(spy)).content;
		expect(content).toHaveLength(2000);
		expect(content.startsWith("@everyone a")).toBe(true);
		expect(content.endsWith("…")).toBe(true);
	});

	test("a failed follow-up (rejected, or a 500 twice) is quiet", async () => {
		const down = vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("network"));
		await expect((await run(command("bob", { question: "hi" }))).settle()).resolves.toBeUndefined();
		expect(down).toHaveBeenCalledTimes(1);
		down.mockReset().mockResolvedValue(new Response("no", { status: 500 }));
		await expect((await run(command("bob", { question: "hi" }))).settle()).resolves.toBeUndefined();
		expect(down).toHaveBeenCalledTimes(2);
	});

	test("a 500 from Discord on the follow-up is retried once, and the retry lands", async () => {
		const spy = vi
			.spyOn(globalThis, "fetch")
			.mockReset()
			.mockResolvedValueOnce(new Response("no", { status: 500 }))
			.mockResolvedValueOnce(new Response("{}", { status: 200 }));
		await (await run(command("bob", { question: "hi" }))).settle();
		expect(spy).toHaveBeenCalledTimes(2);
		expect(sentBody(spy, 1)).toEqual({ content: "An answer.", allowed_mentions: { parse: [] } });
	});

	test.each([
		["rejects", () => Promise.reject(new Error("boom"))],
		[
			"throws before it returns anything",
			() => {
				throw new Error("boom");
			},
		],
	])("a Bob that %s: the 'thinking…' message is replaced with a plain apology", async (_how, fail) => {
		const spy = patches();
		const { response, settle } = await run(command("bob", { question: "hi" }), {}, vi.fn<Ask>(fail));
		expect(response.type).toBe(5);
		await expect(settle()).resolves.toBeUndefined();
		expect(spy).toHaveBeenCalledTimes(1);
		expect(spy.mock.calls[0]?.[0]).toBe(
			`https://discord.com/api/v10/webhooks/${APP_ID}/${INTERACTION_TOKEN}/messages/@original`,
		);
		expect(contentOfPatch(spy)).toEqual({ content: FAILED_TEXT, allowed_mentions: { parse: [] } });
	});

	test("a Bob that fails and a follow-up that fails too is still quiet", async () => {
		vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network"));
		const { settle } = await run(
			command("bob", { question: "hi" }),
			{},
			vi.fn<Ask>(() => Promise.reject(new Error("boom"))),
		);
		await expect(settle()).resolves.toBeUndefined();
	});

	test("the secrets are trimmed where they are read (a pasted trailing newline or space)", async () => {
		const spy = patches();
		const { response, settle } = await run(command("bob", { question: "hi" }), {
			DISCORD_GUILD_ID: `${GUILD_ID}\n`,
			DISCORD_APP_ID: ` ${APP_ID}\r\n`,
		});
		expect(response.type).toBe(5);
		await settle();
		expect(spy.mock.calls[0]?.[0]).toContain(`/webhooks/${APP_ID}/`);
	});

	test("a guild id that is only spaces or a newline is no guild at all", async () => {
		for (const blank of ["", " ", "\n"]) {
			expect((await run(command("help"), { DISCORD_GUILD_ID: blank })).response.data?.content).toBe(
				WRONG_SERVER,
			);
		}
	});

	test("question limits: empty, blank, 501 characters and not-text are private lines; 500 is fine", async () => {
		const spy = patches();
		const cases: [unknown, string | undefined][] = [
			[command("bob", { question: "" }), EMPTY_QUESTION],
			[command("bob", { question: "  \n " }), EMPTY_QUESTION],
			[command("bob"), EMPTY_QUESTION],
			[command("bob", { question: "q".repeat(501) }), LONG_QUESTION],
			[
				{ ...command("bob"), data: { name: "bob", options: [{ name: "question", value: 42 }] } },
				EMPTY_QUESTION,
			],
			[
				{ ...command("bob"), data: { name: "bob", options: [{ name: "other", value: "hi" }] } },
				EMPTY_QUESTION,
			],
			[{ ...command("bob"), data: { name: "bob", options: [{ name: "question" }] } }, EMPTY_QUESTION],
			[command("bob", { question: "q".repeat(500) }), undefined],
		];
		for (const [payload, text] of cases) {
			const { response, settle } = await run(payload);
			await settle();
			if (text === undefined) expect(response.type).toBe(5);
			else
				expect(response).toEqual({
					type: 4,
					data: { content: text, flags: 64, allowed_mentions: { parse: [] } },
				});
		}
		expect(spy).toHaveBeenCalledTimes(1);
	});

	test.each([
		["no app id", { DISCORD_APP_ID: undefined }],
		["an app id that isn't an id", { DISCORD_APP_ID: "bob" }],
	])("with %s: private 'not set up', and Bob is never asked", async (_name, over) => {
		const spy = patches();
		const { response, ask, settle } = await run(command("bob", { question: "hi" }), over);
		await settle();
		expect(response.data?.content).toBe(NOT_READY);
		expect(response.data?.flags).toBe(64);
		expect(ask).not.toHaveBeenCalled();
		expect(spy).not.toHaveBeenCalled();
	});

	test("with no interaction token there is nowhere to post, so it is said privately", async () => {
		const withToken = command("bob", { question: "hi" });
		const noToken = Object.fromEntries(Object.entries(withToken).filter(([key]) => key !== "token"));
		expect((await run(noToken)).response.data?.content).toBe(NOT_READY);
	});

	test.each(["../../x?y=", "short", "has space in it and is long enough", "a".repeat(501)])(
		"an interaction token of the wrong shape (%j) is never put in a web address",
		async (token) => {
			const spy = patches();
			const { settle } = await run({ ...command("bob", { question: "hi" }), token });
			await settle();
			expect(spy).not.toHaveBeenCalled();
		},
	);
});
