/**
 * Canary tokens: made-up strings planted somewhere they should never be read from (a note, a name, a file). If one ever shows
 * up in what Bob is about to send to the model, something is leaking, and the call must not be made. These are the pure helpers;
 * the Worker holds the secret list (`CANARY_TOKENS`), wraps the model and records the hit (`apps/worker/src/bob/canary.ts`).
 * A token's value is never written anywhere by these: not to a log, not to the audit log, not to a flag (`canaryPrefix` is
 * the most that is ever kept).
 */

/** A token shorter than this is ignored: a short one would match ordinary words and stop real questions. */
export const CANARY_MIN_LENGTH = 8;

/** How much of a token may be written down when it is caught: enough to tell which one, too little to use it. */
export const CANARY_PREFIX_LENGTH = 3;

/**
 * The tokens in a comma-separated secret: each trimmed, the empty and too-short ones dropped, each kept once.
 * A missing or empty secret is no tokens, and with no tokens the guard does nothing.
 */
export function parseCanaries(raw: string | undefined): string[] {
	if (raw === undefined) return [];
	const found = raw
		.split(",")
		.map((token) => token.trim())
		.filter((token) => token.length >= CANARY_MIN_LENGTH);
	return [...new Set(found)];
}

/**
 * The first token that appears anywhere in `text`, whatever its letter case (a model or a person may change the case of what
 * they copy), or undefined. Plain matching, no pattern syntax.
 */
export function findCanary(text: string, canaries: readonly string[]): string | undefined {
	const haystack = text.toLowerCase();
	return canaries.find((token) => token !== "" && haystack.includes(token.toLowerCase()));
}

/** The first few characters of a token: the only part of it that is ever recorded. */
export const canaryPrefix = (token: string): string => token.slice(0, CANARY_PREFIX_LENGTH);
