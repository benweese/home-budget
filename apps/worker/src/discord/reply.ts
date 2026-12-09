/** What a command is given and what it may answer with (see `commands.ts`). Types and one tiny helper, so command files can share them. */

import type { Bindings } from "../api/env.ts";

/** What a command is given. */
export interface CommandInput {
	readonly env: Bindings;
	readonly now: Date;
	/** The options the person filled in, by name. */
	readonly options: ReadonlyMap<string, string | number | boolean>;
	/** Asks Bob (as the household, in the Member's view) and returns the message to post. Never throws. */
	readonly ask: (question: string) => Promise<string>;
}

export type CommandReply =
	/** Reply now. Only for errors and refusals is `ephemeral` true (shown to the one person who asked). */
	| { readonly kind: "say"; readonly text: string; readonly ephemeral: boolean }
	/** Reply "thinking…" now and post the text `work` returns into that message afterward. `work` never throws. */
	| { readonly kind: "later"; readonly work: () => Promise<string> };

/** A handler answers at once, or after reading the household's numbers (a promise). */
export type Handler = (input: CommandInput) => CommandReply | Promise<CommandReply>;

export const say = (text: string, ephemeral = false): CommandReply => ({ kind: "say", text, ephemeral });
