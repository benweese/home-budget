/**
 * Reading a receipt with Workers AI (MR-506): a photo goes to the vision model as it is; a PDF is turned into text first
 * (the binding's `toMarkdown`) and the text goes to the model. The same model and the same daily neuron allowance as Bob (`takePlace`), so
 * reading receipts can never add to the bill on its own. Nothing here logs: a log line could hold what was bought.
 */

import {
	RECEIPT_READ_PROMPT,
	parseReceiptReading,
	type ReceiptFileType,
	type ReceiptReading,
} from "@home-budget/core";
import type { Bindings, Clock, Viewer } from "../api/env.ts";
import { BOB_MODEL_ID, aiBinding, type BobAi } from "../bob/ai.ts";
import { takePlace, type RestingWords } from "../bob/ask.ts";
import { neuronsForTokens } from "../bob/neurons.ts";
import type { Db } from "../db/index.ts";

/** The most the model may answer with for one receipt. */
export const RECEIPT_MAX_OUTPUT_TOKENS = 4_000;
/** The most input a read is booked at before the call: a large photo, or a long PDF's text. */
export const RECEIPT_WORST_INPUT_TOKENS = 8_000;
/** Booked before reading a receipt: its worst-case cost. */
export const RECEIPT_RESERVE_NEURONS = neuronsForTokens(
	RECEIPT_WORST_INPUT_TOKENS,
	RECEIPT_MAX_OUTPUT_TOKENS,
);
/** How long a receipt read waits for the model. */
export const RECEIPT_TIMEOUT_MS = 60_000;
/** The most of a PDF's text that is sent. */
const PDF_TEXT_MAX = 12_000;

/** What a person is told when a file can't be read. */
export const RECEIPT_READER_WORDS = {
	off: "Reading photos isn't switched on here. Type the receipt in.",
	failed: "I couldn't read that one. Type it in, or try again with a flatter, brighter photo.",
	noText: "That PDF has no text I can read (it may be a scan). Type it in, or send a photo of it.",
} as const;

/** What a person is told when the model's daily allowance or their own share is used up. */
export const RECEIPT_RESTING: RestingWords = {
	cap: (startsOver) =>
		`I'm resting for now: the model shares a daily allowance, and today's is used up. It starts over at ${startsOver}. You can type the receipt in.`,
	asker:
		"You've used the model a lot today, so I'm resting for you until midnight. You can type the receipt in.",
};

type ContentPart =
	| { readonly type: "text"; readonly text: string }
	| { readonly type: "image_url"; readonly image_url: { readonly url: string } };

/** The parts of the `AI` binding reading uses (a real `Ai` has both). */
export interface ReceiptAi {
	readonly run: (
		model: string,
		inputs: {
			readonly messages: readonly {
				readonly role: "system" | "user";
				readonly content: string | readonly ContentPart[];
			}[];
			readonly max_tokens: number;
			readonly reasoning_effort: "low";
			readonly temperature: number;
		},
		options?: { readonly signal?: AbortSignal },
	) => Promise<unknown>;
	readonly toMarkdown: (file: { readonly name: string; readonly blob: Blob }) => Promise<unknown>;
}

const readsReceipts = (ai: BobAi): ai is BobAi & ReceiptAi => "toMarkdown" in ai;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** The model's words and what the call cost, from either reply shape. */
function replyOf(reply: unknown): { readonly text: string; readonly neurons: number | undefined } {
	if (!isRecord(reply)) return { text: "", neurons: undefined };
	const choices: unknown = reply["choices"];
	const choice: unknown = Array.isArray(choices) ? choices.at(0) : undefined;
	const message = isRecord(choice) ? choice["message"] : undefined;
	const content = isRecord(message) ? message["content"] : reply["response"];
	const usage = reply["usage"];
	const neurons = isRecord(usage) ? usage["neurons"] : undefined;
	return {
		text: typeof content === "string" ? content : "",
		neurons:
			typeof neurons === "number" && Number.isFinite(neurons) && neurons >= 0
				? Math.ceil(neurons)
				: undefined,
	};
}

/** Bytes as base64, in chunks so a large photo doesn't overflow the call stack. */
export const base64Of = (bytes: Uint8Array): string => {
	let binary = "";
	for (let i = 0; i < bytes.length; i += 0x8000)
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(binary);
};

async function pdfText(ai: ReceiptAi, bytes: Uint8Array): Promise<string> {
	const result = await ai.toMarkdown({
		name: "receipt.pdf",
		blob: new Blob([new Uint8Array(bytes)], { type: "application/pdf" }),
	});
	const data = isRecord(result) && result["format"] !== "error" ? result["data"] : undefined;
	return typeof data === "string" ? data.slice(0, PDF_TEXT_MAX) : "";
}

/** What reading a file gave: the receipt, or why not. */
export type ReadOutcome =
	| { readonly kind: "read"; readonly reading: ReceiptReading }
	| { readonly kind: "unread" | "resting"; readonly message: string };

/** Never throws for a model problem: the receipt stays to be typed in. */
export async function readReceiptFile(
	env: Bindings,
	who: { readonly db: Db; readonly clock: Clock; readonly viewer: Viewer },
	file: { readonly type: ReceiptFileType; readonly bytes: Uint8Array },
	timeoutMs: number = RECEIPT_TIMEOUT_MS,
): Promise<ReadOutcome> {
	const ai = aiBinding(env);
	if (ai === undefined || !readsReceipts(ai)) return { kind: "unread", message: RECEIPT_READER_WORDS.off };

	let content: string | readonly ContentPart[];
	if (file.type === "application/pdf") {
		// Turning a PDF into text is free, so it is done before a place is taken.
		let text: string;
		try {
			text = await pdfText(ai, file.bytes);
		} catch {
			return { kind: "unread", message: RECEIPT_READER_WORDS.failed };
		}
		if (text.trim() === "") return { kind: "unread", message: RECEIPT_READER_WORDS.noText };
		content = `The receipt's text:\n${text}`;
	} else {
		content = [
			{ type: "text", text: "Read this receipt." },
			{ type: "image_url", image_url: { url: `data:${file.type};base64,${base64Of(file.bytes)}` } },
		];
	}

	const { db, clock, viewer } = who;
	const taken = await takePlace(env, db, clock, clock.now, {
		personKey: viewer.id,
		channel: "app",
		reserve: RECEIPT_RESERVE_NEURONS,
		words: RECEIPT_RESTING,
	});
	if (taken.kind === "resting") return { kind: "resting", message: taken.text };

	const controller = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<never>((_, reject) => {
		timer = setTimeout(() => {
			controller.abort();
			reject(new Error("timeout"));
		}, timeoutMs);
	});
	let reply: ReturnType<typeof replyOf>;
	try {
		reply = replyOf(
			await Promise.race([
				ai.run(
					BOB_MODEL_ID,
					{
						messages: [
							{ role: "system", content: RECEIPT_READ_PROMPT },
							{ role: "user", content },
						],
						max_tokens: RECEIPT_MAX_OUTPUT_TOKENS,
						reasoning_effort: "low",
						temperature: 0,
					},
					{ signal: controller.signal },
				),
				timeout,
			]),
		);
	} catch {
		// It may still have been billed: the worst case stays booked.
		await taken.settle(RECEIPT_RESERVE_NEURONS, 1);
		return { kind: "unread", message: RECEIPT_READER_WORDS.failed };
	} finally {
		clearTimeout(timer);
	}
	await taken.settle(reply.neurons ?? RECEIPT_RESERVE_NEURONS, 1);
	const reading = parseReceiptReading(reply.text);
	return reading === undefined
		? { kind: "unread", message: RECEIPT_READER_WORDS.failed }
		: { kind: "read", reading };
}
