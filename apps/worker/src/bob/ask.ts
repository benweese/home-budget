/**
 * A stand-in for Bob's brain until the real one lands: it answers that Bob isn't switched on. It has the real
 * module's signature, so the Discord bot (`src/discord/ask-bob.ts`) is written against the final shape. When the
 * "Build Bob in the app" PR merges it replaces this whole file (whichever PR merges second takes the other's version).
 */

import type { Bindings } from "../api/env.ts";

export type BobAnswer =
	| { readonly kind: "answer"; readonly text: string }
	| { readonly kind: "resting"; readonly text: string; readonly resetsAt: string }
	| { readonly kind: "refused"; readonly text: string }
	| { readonly kind: "unavailable"; readonly text: string };

export interface BobQuestion {
	readonly asker: { readonly id: string; readonly name: string; readonly role: "admin" | "member" };
	readonly question: string;
	readonly channel: "app" | "discord";
}

export const askBob: (env: Bindings, input: BobQuestion, now: Date) => Promise<BobAnswer> = () =>
	Promise.resolve({ kind: "unavailable", text: "Bob isn't switched on yet." });
