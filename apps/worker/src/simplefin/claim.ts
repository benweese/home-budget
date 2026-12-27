/**
 * Claiming a SimpleFIN setup token (protocol section 3, `POST /claim/:token`): one POST to the claim URL answers the
 * access URL, in the body, as text. A 403 means the token was already used (or never existed).
 *
 * Safe by construction: the address is checked first (`parseSetupToken`, https only, nothing private), redirects are
 * never followed (a 3xx is a refusal), the wait is short, the answer is read up to a small size, and the access URL
 * is checked again. Failures come back as a reason (the words are `SIMPLEFIN_REFUSAL_WORDS`); this file logs nothing, and
 * what a failure carries never includes the token, the claim URL, the answer or the thrown error.
 */

import type { SimplefinRefusalReason } from "@home-budget/core/wire";
import { parseSetupToken, splitAccessUrl } from "./setup-token.ts";

/** The access URL a setup token bought, or why the claim failed. */
export type ClaimOutcome =
	| { readonly ok: true; readonly accessUrl: string }
	| {
			readonly ok: false;
			readonly reason: Exclude<
				SimplefinRefusalReason,
				"key-missing" | "key-invalid" | "already-connected" | "not-saved"
			>;
	  };

/** The network call, so tests can pass a fake. */
export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

/** The longest answer read: an access URL is about 80 characters. */
const MAX_ANSWER_BYTES = 2048;
const TIMEOUT_MS = 10_000;

/** The body as text, or undefined when it is longer than the limit (reading stops there). */
async function boundedText(response: Response): Promise<string | undefined> {
	if (response.body === null) return "";
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const next = await reader.read();
		if (next.done) break;
		const value: unknown = next.value;
		if (!(value instanceof Uint8Array)) {
			await reader.cancel();
			return undefined;
		}
		size += value.byteLength;
		if (size > MAX_ANSWER_BYTES) {
			await reader.cancel();
			return undefined;
		}
		chunks.push(value);
	}
	const all = new Uint8Array(size);
	let at = 0;
	for (const chunk of chunks) {
		all.set(chunk, at);
		at += chunk.byteLength;
	}
	return new TextDecoder("utf-8", { fatal: false, ignoreBOM: false }).decode(all);
}

const realFetch: Fetch = (input, init) => fetch(input, init);

/** Trades a pasted setup token for the access URL. A token works once. */
export async function claimSetupToken(rawToken: string, send: Fetch = realFetch): Promise<ClaimOutcome> {
	const token = parseSetupToken(rawToken);
	if (!token.ok) return { ok: false, reason: token.reason };
	let response: Response;
	try {
		response = await send(token.claimUrl, {
			method: "POST",
			redirect: "manual",
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
	} catch {
		return { ok: false, reason: "unreachable" };
	}
	if (response.status === 403) return { ok: false, reason: "already-used" };
	if (response.status >= 300 && response.status < 400) return { ok: false, reason: "redirected" };
	if (response.status !== 200) return { ok: false, reason: "bridge-error" };
	let answer: string | undefined;
	try {
		answer = await boundedText(response);
	} catch {
		return { ok: false, reason: "unreachable" };
	}
	const accessUrl = answer?.trim();
	if (accessUrl === undefined || splitAccessUrl(accessUrl) === undefined) {
		return { ok: false, reason: "bad-answer" };
	}
	return { ok: true, accessUrl };
}
