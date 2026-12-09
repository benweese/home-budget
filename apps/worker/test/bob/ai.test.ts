import { describe, expect, test } from "vitest";
import { BOB_MODEL_ID, modelFrom, workersAiModel, type BobAi } from "../../src/bob/ai.ts";
import { BOB_MAX_OUTPUT_TOKENS } from "../../src/bob/neurons.ts";
import { bindings } from "./support.ts";

const messages = [
	{ role: "system", content: "rules" },
	{ role: "user", content: "question" },
] as const;

const replying = (reply: unknown): BobAi & { readonly calls: unknown[][] } => {
	const calls: unknown[][] = [];
	return {
		calls,
		run: (...args) => {
			calls.push(args);
			return Promise.resolve(reply);
		},
	};
};

describe("the Workers AI adapter", () => {
	test("sends the one model, low reasoning effort and a reply cap, and reads the text and token counts", async () => {
		const ai = replying({
			choices: [{ message: { content: "Hello there." } }],
			usage: { prompt_tokens: 123, completion_tokens: 45, total_tokens: 168 },
		});
		const reply = await workersAiModel(ai).complete(messages);
		expect(reply).toEqual({ text: "Hello there.", usage: { inputTokens: 123, outputTokens: 45 } });
		expect(ai.calls).toHaveLength(1);
		const [model, inputs, options] = ai.calls.at(0) ?? [];
		expect(model).toBe("@cf/qwen/qwen3.8-27b");
		expect(BOB_MODEL_ID).toBe("@cf/qwen/qwen3.8-27b");
		expect(inputs).toEqual({
			messages,
			max_tokens: BOB_MAX_OUTPUT_TOKENS,
			reasoning_effort: "low",
			temperature: 0.2,
		});
		expect(options instanceof Object && "signal" in options && options.signal instanceof AbortSignal).toBe(
			true,
		);
	});

	test("a reply with no token count has no usage (the run is then booked at its worst case)", async () => {
		const reply = await workersAiModel(replying({ choices: [{ message: { content: "Hi" } }] })).complete(
			messages,
		);
		expect(reply).toEqual({ text: "Hi" });
	});

	test("reads the older { response } shape too", async () => {
		const reply = await workersAiModel(replying({ response: "Older words." })).complete(messages);
		expect(reply).toEqual({ text: "Older words." });
	});

	test.each([
		["no text (thinking used every token)", { choices: [{ message: { content: null } }] }],
		["blank text", { choices: [{ message: { content: "  " } }] }],
		["no choices", { choices: [] }],
		["a shape nobody knows", { result: "x" }],
		["nothing", undefined],
		["a blank legacy reply", { response: "" }],
	])("%s is an error, so core falls back to the facts", async (_name, reply) => {
		await expect(workersAiModel(replying(reply)).complete(messages)).rejects.toThrow();
	});

	test("a binding that throws is an error", async () => {
		const ai: BobAi = { run: () => Promise.reject(new Error("5028")) };
		await expect(workersAiModel(ai).complete(messages)).rejects.toThrow("5028");
	});

	test("a call that takes too long is aborted and is an error", async () => {
		let signal: AbortSignal | undefined;
		const ai: BobAi = {
			run: (_model, _inputs, options) => {
				signal = options?.signal;
				return new Promise<never>(() => undefined);
			},
		};
		await expect(workersAiModel(ai, 20).complete(messages)).rejects.toThrow("timeout");
		expect(signal?.aborted).toBe(true);
	});

	test("a call that finishes in time is not aborted", async () => {
		let signal: AbortSignal | undefined;
		const ai: BobAi = {
			run: (_model, _inputs, options) => {
				signal = options?.signal;
				return Promise.resolve({ choices: [{ message: { content: "ok" } }] });
			},
		};
		await workersAiModel(ai, 50).complete(messages);
		await new Promise((resolve) => setTimeout(resolve, 80));
		expect(signal?.aborted).toBe(false);
	});
});

describe("modelFrom", () => {
	test("is nothing when Workers AI isn't bound (the app still answers the suggested questions)", () => {
		expect(modelFrom(bindings())).toBeUndefined();
	});

	test("wraps the binding when there is one", () => {
		expect(modelFrom(bindings({ AI: replying({}) }))).toBeDefined();
	});
});
