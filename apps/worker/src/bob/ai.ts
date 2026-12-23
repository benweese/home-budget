/**
 * The one place that touches Workers AI (`env.AI`). It turns the binding into core's `BobModel`: messages in, text and token
 * counts out. Everything else about Bob (which tool, what the facts are, whether the words pass) is core's, and everything
 * about cost is `neurons.ts`. No call here logs: a log line could hold a question or an answer.
 *
 * Request and reply shape (Workers AI chat completions, `@cf/qwen/qwen3.8-27b`; the reply shape confirmed by a live call):
 * `{ messages, max_tokens, reasoning_effort }` in; `{ choices: [{ message: { content, reasoning } }], usage: { prompt_tokens,
 * completion_tokens, total_tokens, neurons } }` out. `usage.neurons` is what the call cost: it is the number the cap books. The model's default reasoning
 * effort is `xhigh`, which spends far more output tokens: Bob always asks for `low`.
 */

import { bobStripThinking, type BobMessage, type BobModel } from "@home-budget/core";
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

// A reply is read, not trusted: only the text, the two token counts and the neuron count are taken, from whichever of the known
// shapes is there, and anything odd is "no text", "no usage" or "no neuron count".
const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** The `content` of a chat reply: a string, or a list of `{ text }` parts. Anything else is no text. */
function contentText(content: unknown): string | undefined {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return undefined;
	const parts = content.flatMap((part: unknown) =>
		isRecord(part) && typeof part["text"] === "string" ? [part["text"]] : [],
	);
	return parts.length === 0 ? undefined : parts.join("");
}

/** The model's words without any thinking block; undefined when nothing is left. Only `content` is ever used, never a reasoning field. */
function answerText(raw: unknown): string | undefined {
	const text = contentText(raw);
	if (text === undefined) return undefined;
	const words = bobStripThinking(text);
	return words === "" ? undefined : words;
}

const count = (value: unknown): number | undefined =>
	typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

/** Token counts under either naming (`prompt_tokens` / `completion_tokens` or `input_tokens` / `output_tokens`); both or nothing. */
function tokenUsage(usage: unknown): { inputTokens: number; outputTokens: number } | undefined {
	if (!isRecord(usage)) return undefined;
	const inputTokens = count(usage["prompt_tokens"]) ?? count(usage["input_tokens"]);
	const outputTokens = count(usage["completion_tokens"]) ?? count(usage["output_tokens"]);
	return inputTokens === undefined || outputTokens === undefined ? undefined : { inputTokens, outputTokens };
}

/** The neurons the service says the call cost (`usage.neurons`): a plain non-negative number, or none. */
function reportedNeurons(usage: unknown): number | undefined {
	if (!isRecord(usage)) return undefined;
	const neurons = usage["neurons"];
	return typeof neurons === "number" && Number.isFinite(neurons) && neurons >= 0 ? neurons : undefined;
}

/** What came back, or undefined when there is no usable text (an empty reply, a reply that is all thinking, a shape nobody knows). */
function readReply(
	reply: unknown,
): { text: string; usage?: { inputTokens: number; outputTokens: number }; neurons?: number } | undefined {
	if (!isRecord(reply)) return undefined;
	const choices: unknown = reply["choices"];
	const choice: unknown = Array.isArray(choices) ? choices.at(0) : undefined;
	const message = isRecord(choice) ? choice["message"] : undefined;
	// The chat shape first; the older `{ response }` shape when there are no choices.
	const text = answerText(isRecord(message) ? message["content"] : reply["response"]);
	if (text === undefined) return undefined;
	const usage = tokenUsage(reply["usage"]);
	const neurons = reportedNeurons(reply["usage"]);
	return { text, ...(usage === undefined ? {} : { usage }), ...(neurons === undefined ? {} : { neurons }) };
}

/** Wraps the binding as core's model. A slow call is aborted after `timeoutMs`; a reply with no text is an error (core falls back). */
export function workersAiModel(
	ai: BobAi,
	timeoutMs: number = MODEL_TIMEOUT_MS,
	maxTokens: number = BOB_MAX_OUTPUT_TOKENS,
): BobModel {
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
						{ messages, max_tokens: maxTokens, reasoning_effort: "low", temperature: 0.2 },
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

/** The binding itself, for the receipt reader (which also turns PDFs into text). Read here so no other file touches it. */
export const aiBinding = (env: Bindings): BobAi | undefined => env.AI;

/** The model for this deployment, or undefined when Workers AI isn't bound (Bob then answers only the suggested questions). */
export const modelFrom = (
	env: Bindings,
	timeoutMs: number = MODEL_TIMEOUT_MS,
	maxTokens: number = BOB_MAX_OUTPUT_TOKENS,
): BobModel | undefined => (env.AI === undefined ? undefined : workersAiModel(env.AI, timeoutMs, maxTokens));
