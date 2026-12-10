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

	test("a longer reply cap may be asked for (tidying the aliases), and Bob's own stays 1,000 without it", async () => {
		const ai = replying({ choices: [{ message: { content: "ok" } }] });
		await workersAiModel(ai, 1_000, 2_000).complete(messages);
		await modelFrom(bindings({ AI: ai }), 1_000, 1_500)?.complete(messages);
		await modelFrom(bindings({ AI: ai }))?.complete(messages);
		expect(ai.calls.map(([, inputs]) => (inputs as { max_tokens: number }).max_tokens)).toEqual([
			2_000,
			1_500,
			BOB_MAX_OUTPUT_TOKENS,
		]);
		expect(BOB_MAX_OUTPUT_TOKENS).toBe(1_000);
	});

	test("a reply with no token count has no usage (the run is then booked at its worst case)", async () => {
		const reply = await workersAiModel(replying({ choices: [{ message: { content: "Hi" } }] })).complete(
			messages,
		);
		expect(reply).toEqual({ text: "Hi" });
	});

	test("the real reply shape (confirmed by a live call): content, a separate reasoning field, tokens and neurons", async () => {
		const reply = await workersAiModel(
			replying({
				id: "chatcmpl-x",
				object: "chat.completion",
				model: "@cf/qwen/qwen3.8-27b",
				choices: [
					{
						index: 0,
						message: {
							role: "assistant",
							content: "Hello there.",
							reasoning: "thinking out loud",
							refusal: null,
						},
						finish_reason: "stop",
					},
				],
				usage: {
					prompt_tokens: 49,
					completion_tokens: 40,
					total_tokens: 89,
					prompt_tokens_details: { cached_tokens: 0 },
					neurons: 12.5,
				},
			}),
		).complete(messages);
		expect(reply).toEqual({
			text: "Hello there.",
			usage: { inputTokens: 49, outputTokens: 40 },
			neurons: 12.5,
		});
	});

	test("takes usage.neurons even when the token counts are missing", async () => {
		const reply = await workersAiModel(
			replying({ choices: [{ message: { content: "Hi" } }], usage: { neurons: 3 } }),
		).complete(messages);
		expect(reply).toEqual({ text: "Hi", neurons: 3 });
	});

	test("a neuron count of zero is a real count", async () => {
		const reply = await workersAiModel(
			replying({ choices: [{ message: { content: "Hi" } }], usage: { neurons: 0 } }),
		).complete(messages);
		expect(reply).toEqual({ text: "Hi", neurons: 0 });
	});

	test.each([
		["a string", "12"],
		["negative", -1],
		["slightly negative", -0.5],
		["not finite", Number.POSITIVE_INFINITY],
		["null", null],
	])("a neuron count that is %s is no count", async (_name, neurons) => {
		const reply = await workersAiModel(
			replying({
				choices: [{ message: { content: "Hi" } }],
				usage: { prompt_tokens: 1, completion_tokens: 2, neurons },
			}),
		).complete(messages);
		expect(reply).toEqual({ text: "Hi", usage: { inputTokens: 1, outputTokens: 2 } });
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

	describe("a reply shape nobody has seen from the live service yet", () => {
		const read = (reply: unknown) => workersAiModel(replying(reply)).complete(messages);

		test("takes the text from content only: a thinking block in it is dropped", async () => {
			const reply = await read({
				choices: [{ message: { content: "<think>Let me work it out. 40 plus 2.</think>\n\nThe answer." } }],
			});
			expect(reply).toEqual({ text: "The answer." });
		});

		test("never uses a reasoning field as the answer, even when content is empty or absent", async () => {
			for (const message of [
				{ content: null, reasoning_content: "I would say this." },
				{ reasoning: "I would say this." },
				{ content: "", reasoning: "I would say this." },
				{ content: "   ", reasoning_content: "I would say this." },
			]) {
				await expect(read({ choices: [{ message }] }), JSON.stringify(message)).rejects.toThrow();
			}
		});

		test("content that is only a thinking block (or an unfinished one) is a failure", async () => {
			await expect(read({ choices: [{ message: { content: "<think>hmm</think>" } }] })).rejects.toThrow();
			await expect(
				read({ choices: [{ message: { content: "<think>still thinking when tokens ran out" } }] }),
			).rejects.toThrow();
		});

		test("a legacy reply's thinking block is dropped too", async () => {
			expect(await read({ response: "<think>x</think>Older words." })).toEqual({ text: "Older words." });
			await expect(read({ response: "<think>x</think>" })).rejects.toThrow();
		});

		test("content in parts (a list of text parts) is joined", async () => {
			const reply = await read({
				choices: [
					{
						message: {
							content: [
								{ type: "text", text: "One." },
								{ type: "text", text: "Two." },
							],
						},
					},
				],
			});
			expect(reply).toEqual({ text: "One.Two." });
		});

		test("the first choice with text is not required: only the first choice is read", async () => {
			await expect(
				read({ choices: [{ message: { content: null } }, { message: { content: "Second." } }] }),
			).rejects.toThrow();
		});

		test.each([
			["prompt_tokens / completion_tokens", { prompt_tokens: 11, completion_tokens: 7 }],
			["input_tokens / output_tokens", { input_tokens: 11, output_tokens: 7 }],
		])("takes the token counts named %s", async (_name, usage) => {
			const reply = await read({ choices: [{ message: { content: "Hi" } }], usage });
			expect(reply).toEqual({ text: "Hi", usage: { inputTokens: 11, outputTokens: 7 } });
		});

		test("a count of zero is a count", async () => {
			const reply = await read({
				choices: [{ message: { content: "Hi" } }],
				usage: { prompt_tokens: 0, completion_tokens: 0 },
			});
			expect(reply).toEqual({ text: "Hi", usage: { inputTokens: 0, outputTokens: 0 } });
		});

		test("takes the counts from a legacy reply too", async () => {
			expect(await read({ response: "Hi", usage: { prompt_tokens: 3, completion_tokens: 2 } })).toEqual({
				text: "Hi",
				usage: { inputTokens: 3, outputTokens: 2 },
			});
		});

		test.each([
			["absent", undefined],
			["null", null],
			["an empty object", {}],
			["only one count", { prompt_tokens: 5 }],
			["counts that are text", { prompt_tokens: "5", completion_tokens: "2" }],
			["a negative count", { prompt_tokens: -5, completion_tokens: 2 }],
			["a fractional count", { prompt_tokens: 5.5, completion_tokens: 2 }],
			["a count that is not finite", { prompt_tokens: Number.POSITIVE_INFINITY, completion_tokens: 2 }],
			["only totals", { total_tokens: 99 }],
		])("usage that is %s means no usage (the run is booked at its worst case)", async (_name, usage) => {
			const reply = await read({ choices: [{ message: { content: "Hi" } }], usage });
			expect(reply).toEqual({ text: "Hi" });
		});

		test("a count with a missing message or content key is a failure, not a crash", async () => {
			await expect(read({ choices: [{}] })).rejects.toThrow();
			await expect(read({ choices: [null] })).rejects.toThrow();
			await expect(read({ choices: [{ message: null }] })).rejects.toThrow();
			await expect(read({ choices: [{ message: {} }] })).rejects.toThrow();
			await expect(read({ choices: [{ message: { content: 5 } }] })).rejects.toThrow();
			await expect(read({ choices: "no" })).rejects.toThrow();
		});

		test("the text of an error says nothing about the reply (it could hold a question or an answer)", async () => {
			await expect(
				read({ choices: [{ message: { content: null, reasoning: "SECRET-WORDS" } }] }),
			).rejects.toThrow(/^(?:(?!SECRET-WORDS)[\s\S])*$/);
		});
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
