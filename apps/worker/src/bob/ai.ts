/**
 * The one place that touches Workers AI (`env.AI`). It turns the binding into core's `BobModel`: messages in, text and token
 * counts out. Everything else about Bob (which tool, what the facts are, whether the words pass) is core's, and everything
 * about cost is `neurons.ts`. No call here logs: a log line could hold a question or an answer.
 *
 * Request and reply shape (Workers AI chat completions, `@cf/qwen/qwen3.8-27b`): `{ messages, max_tokens, reasoning_effort }`
 * in; `{ choices: [{ message: { content } }], usage: { prompt_tokens, completion_tokens } }` out. The model's default reasoning
 * effort is `xhigh`, which spends far more output tokens: Bob always asks for `low`.
 */

import type { BobMessage, BobModel } from "@home-budget/core";
import { z } from "zod";
import type { Bindings } from "../api/env.ts";
import { BOB_MAX_OUTPUT_TOKENS } from "./neurons.ts";

/** The model, as the docs name it. One model, no switching. */
export const BOB_MODEL_ID = "@cf/qwen/qwen3.8-27b";

/** How long one model call may take before Bob gives up on it. */
export const MODEL_TIMEOUT_MS = 20_000;

/** The part of the `AI` binding Bob uses (a real `Ai` fits; tests give a scripted one). */
export interface BobAi {
	readonly run: (
		model: string,
		inputs: {
			readonly messages: readonly BobMessage[];
			readonly max_tokens: number;
			readonly reasoning_effort: "low";
			readonly temperature: number;
		},
		options?: { readonly signal?: AbortSignal },
	) => Promise<unknown>;
}

// A reply is read, not trusted: only the text and the two token counts are taken.
const completion = z.object({
	choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
	usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).optional(),
});
// The older shape some models still answer with.
const legacy = z.object({ response: z.string() });

/** What came back, or undefined when it is neither shape. */
function readReply(
	reply: unknown,
): { text: string; usage?: { inputTokens: number; outputTokens: number } } | undefined {
	const chat = completion.safeParse(reply);
	if (chat.success) {
		const text = chat.data.choices.at(0)?.message.content;
		if (text === null || text === undefined || text.trim() === "") return undefined;
		const usage = chat.data.usage;
		return {
			text,
			...(usage === undefined
				? {}
				: { usage: { inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens } }),
		};
	}
	const old = legacy.safeParse(reply);
	return old.success && old.data.response.trim() !== "" ? { text: old.data.response } : undefined;
}

/** Wraps the binding as core's model. A slow call is aborted after `timeoutMs`; a reply with no text is an error (core falls back). */
export function workersAiModel(ai: BobAi, timeoutMs: number = MODEL_TIMEOUT_MS): BobModel {
	return {
		complete: async (messages) => {
			const controller = new AbortController();
			let timer: ReturnType<typeof setTimeout> | undefined;
			const timeout = new Promise<never>((_, reject) => {
				timer = setTimeout(() => {
					controller.abort();
					reject(new Error("timeout"));
				}, timeoutMs);
			});
			try {
				const reply = await Promise.race([
					ai.run(
						BOB_MODEL_ID,
						{ messages, max_tokens: BOB_MAX_OUTPUT_TOKENS, reasoning_effort: "low", temperature: 0.2 },
						{ signal: controller.signal },
					),
					timeout,
				]);
				const read = readReply(reply);
				if (read === undefined) throw new Error("no text");
				return read;
			} finally {
				clearTimeout(timer);
			}
		},
	};
}

/** The model for this deployment, or undefined when Workers AI isn't bound (Bob then answers only the suggested questions). */
export const modelFrom = (env: Bindings, timeoutMs: number = MODEL_TIMEOUT_MS): BobModel | undefined =>
	env.AI === undefined ? undefined : workersAiModel(env.AI, timeoutMs);
