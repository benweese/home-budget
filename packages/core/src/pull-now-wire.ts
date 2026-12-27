/**
 * "Pull now" on the wire: the Reconcile page's button that runs the bank pull and reconcile on demand, in whatever mode
 * Settings say (`reconcile_mode`). What the Worker answers, and the plain words for the button and for every refusal. The
 * words live here so the Worker and the app's mock say exactly the same thing. Nothing here holds bank text or the
 * connection: the Worker only ever sends counts and fixed sentences.
 */

import { z } from "zod";
import type { ReconcileMode } from "./freshness.ts";

// Zod must be jitless before any schema is built (the app's CSP forbids `eval`); see simplefin-wire.ts.
z.config({ jitless: true });

/** Why a press didn't start a pull. */
export const PULL_NOW_REFUSALS = ["off", "busy", "not-connected"] as const;
/** Why a "Pull now" press was turned down. */
export type PullNowRefusal = (typeof PULL_NOW_REFUSALS)[number];

/** The plain words for each refusal: what happened and what to do. Nothing was changed in any of them. */
export const PULL_NOW_REFUSAL_WORDS: Readonly<Record<PullNowRefusal, string>> = {
	off: "Bank pulls are turned off in Settings, so nothing was pulled. Set the mode to dry-run or live to pull.",
	busy: "A pull started in the last couple of minutes, so this one didn't start. Wait a little, then read the page again.",
	"not-connected":
		"SimpleFIN isn't connected yet, so there was nothing to pull. Paste a setup token in Settings first.",
};

/** What a press answers. `failed` is a pull that ran and didn't work: it is saved as a failed run, and says why in words. */
export type PullNowResult =
	| { readonly kind: "done"; readonly mode: "live" | "dry-run"; readonly message: string }
	| { readonly kind: "refused"; readonly reason: PullNowRefusal; readonly message: string }
	| { readonly kind: "failed"; readonly message: string };

const text = z.string().min(1).max(500);

/** What a "Pull now" press answers. */
export const pullNowResultSchema: z.ZodType<PullNowResult> = z.union([
	z.object({ kind: z.literal("done"), mode: z.enum(["live", "dry-run"]), message: text }),
	z.object({ kind: z.literal("refused"), reason: z.enum(PULL_NOW_REFUSALS), message: text }),
	z.object({ kind: z.literal("failed"), message: text }),
]);

const REFUSAL_WORDS = new Map<string, string>(Object.entries(PULL_NOW_REFUSAL_WORDS));

/** A refusal as an answer: its reason and its words. */
export const pullNowRefusal = (reason: PullNowRefusal): PullNowResult => ({
	kind: "refused",
	reason,
	message: REFUSAL_WORDS.get(reason) ?? PULL_NOW_REFUSAL_WORDS.busy,
});

/** The button: its words, and why it can't be pressed (only when pulls are off). */
export interface PullNowButton {
	readonly label: string;
	readonly unavailableReason?: string;
}

/** The button's label for the mode, and why it can't be pressed when pulls are off. */
export function pullNowButton(mode: ReconcileMode): PullNowButton {
	switch (mode) {
		case "live":
			return { label: "Pull now" };
		case "dry-run":
			return { label: "Pull now (dry run)" };
		case "off":
			return { label: "Pull now", unavailableReason: "Pulls are off in Settings." };
	}
}

/** What a finished pull says: the mode first, so a dry run is never mistaken for a live one. */
export function pullNowDoneWords(mode: "live" | "dry-run", line: string): string {
	return mode === "live"
		? `Pulled and saved. ${line}`
		: `Dry run done: nothing was added to your entries. ${line}`;
}
