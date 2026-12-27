/**
 * The SimpleFIN connection on the wire: what Settings asks the Worker (paste a setup token, disconnect), what the
 * Worker answers, and the plain words for every refusal. The words live here so the Worker and the app's mock say
 * exactly the same thing (like `UNDONE_MESSAGES`). Nothing here ever holds the access URL: the Worker never sends it,
 * so there is no field to put it in.
 */

import { z } from "zod";

// Zod must be jitless before any schema is built (the app's CSP forbids `eval`). wire.ts sets the same flag, but this file
// is evaluated before wire.ts's own body (it is re-exported from there), so it sets it first, here. Setting it twice is harmless.
z.config({ jitless: true });

/** Why a connect attempt was refused, in the order the Worker checks things. */
export const SIMPLEFIN_REFUSAL_REASONS = [
	"key-missing",
	"key-invalid",
	"already-connected",
	"bad-token",
	"bad-host",
	"already-used",
	"unreachable",
	"bridge-error",
	"redirected",
	"bad-answer",
	"not-saved",
] as const;
/** Why a connect was refused. */
export type SimplefinRefusalReason = (typeof SIMPLEFIN_REFUSAL_REASONS)[number];

/** The plain words for each refusal. Each says what happened to the token and what to do next. */
export const SIMPLEFIN_REFUSAL_WORDS: Readonly<Record<SimplefinRefusalReason, string>> = {
	"key-missing":
		"This app can't keep the SimpleFIN connection safe yet, because its encryption key (SETTINGS_KEY) isn't set up. Nothing was saved and the token was not used. Add the key as the deploy guide says, then try again.",
	"key-invalid":
		"The app's encryption key (SETTINGS_KEY) isn't a usable key, so nothing was saved and the token was not used. It must be 32 random bytes written in base64. Make a new one as the deploy guide says, then try again.",
	"already-connected":
		"A SimpleFIN connection is already saved, so nothing was changed and this token was not used. Disconnect first, then paste the new token.",
	"bad-token":
		"That doesn't look like a SimpleFIN setup token. Copy the whole token from SimpleFIN Bridge and paste it again.",
	"bad-host":
		"That token points to an address this app won't connect to, so it was not used. Make a new setup token in SimpleFIN Bridge and paste that one.",
	"already-used":
		"SimpleFIN says this token was already used, or it doesn't exist. If you didn't use it yourself, someone else may have it. Disable that token in SimpleFIN Bridge, make a new one and paste it here.",
	unreachable:
		"Couldn't reach SimpleFIN, so nothing was saved. Check the connection and try again. If it keeps failing, disable the token in SimpleFIN Bridge and make a new one.",
	"bridge-error":
		"SimpleFIN answered with an error, so nothing was saved. Try again in a little while. If it keeps failing, disable the token in SimpleFIN Bridge and make a new one.",
	redirected:
		"SimpleFIN tried to send this app to another address, and this app never follows that. Nothing was saved. Disable the token in SimpleFIN Bridge and make a new one.",
	"bad-answer":
		"SimpleFIN's answer wasn't a connection this app can use, so nothing was saved. The token may now be used up. Disable it in SimpleFIN Bridge and make a new one.",
	"not-saved":
		"SimpleFIN accepted the token, but saving the connection failed, so it was lost. Disable that token in SimpleFIN Bridge, make a new one and try again.",
};

/** Whether the encryption key (the `SETTINGS_KEY` secret) is there and usable. */
export type SimplefinKeyState = "ready" | "missing" | "invalid";

/**
 * What Settings shows. `connected` means a connection is stored and can be read with the current key; `unreadable` means
 * one is stored but can't be (the key is missing or was changed), so it has to be replaced. Never the value itself.
 */
export interface SimplefinStatus {
	readonly connected: boolean;
	readonly key: SimplefinKeyState;
	readonly unreadable: boolean;
	readonly lastTestAt: string | null;
	readonly needsRelogin: boolean;
}

/** Checks the answer of `GET /api/simplefin` (admin only). */
export const simplefinStatusSchema: z.ZodType<SimplefinStatus> = z.object({
	connected: z.boolean(),
	key: z.enum(["ready", "missing", "invalid"]),
	unreadable: z.boolean(),
	lastTestAt: z.string().nullable(),
	needsRelogin: z.boolean(),
});

/** The request: one setup token, as pasted. */
export interface SimplefinTokenRequest {
	readonly token: string;
}

/** Longest setup token the Worker reads (a real one is about 100 characters). */
export const SIMPLEFIN_TOKEN_MAX = 2048;

/** Checks the body of `POST /api/simplefin/token`. */
export const simplefinTokenRequestSchema: z.ZodType<SimplefinTokenRequest> = z
	.object({ token: z.string().max(SIMPLEFIN_TOKEN_MAX) })
	.strict();

/** A refusal is an answer, not an error: it carries the words and writes nothing. */
export type SimplefinConnectResult =
	| { readonly kind: "connected" }
	| { readonly kind: "refused"; readonly reason: SimplefinRefusalReason; readonly message: string };

/** Checks a {@link SimplefinConnectResult}. */
export const simplefinConnectResultSchema: z.ZodType<SimplefinConnectResult> = z.union([
	z.object({ kind: z.literal("connected") }),
	z.object({
		kind: z.literal("refused"),
		reason: z.enum(SIMPLEFIN_REFUSAL_REASONS),
		message: z.string(),
	}),
]);

/** What `DELETE /api/simplefin` answers. */
export interface SimplefinDisconnectResult {
	readonly kind: "disconnected";
}

/** Checks a {@link SimplefinDisconnectResult}. */
export const simplefinDisconnectResultSchema: z.ZodType<SimplefinDisconnectResult> = z.object({
	kind: z.literal("disconnected"),
});

const WORDS = new Map<string, string>(Object.entries(SIMPLEFIN_REFUSAL_WORDS));

/** A refusal as the Worker and the mock answer it. */
export const simplefinRefusal = (reason: SimplefinRefusalReason): SimplefinConnectResult => ({
	kind: "refused",
	reason,
	message: WORDS.get(reason) ?? SIMPLEFIN_REFUSAL_WORDS["bad-answer"],
});
