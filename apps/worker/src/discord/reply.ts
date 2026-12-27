/** What a command is given and what it may answer with (see `commands.ts`). Types and one tiny helper, so command files can share them. */

import type { Bindings } from "../api/env.ts";
import type { DiscordMessage } from "./message.ts";

/** What a command is given. */
export interface CommandInput {
	readonly env: Bindings;
	readonly now: Date;
	/** The options the person filled in, by name. */
	readonly options: ReadonlyMap<string, string | number | boolean>;
	/** The Discord user who typed the command, when Discord said who (a write is made as the person this maps to). */
	readonly userId?: string | undefined;
	/** Asks Bob (as the household, in the Member's view; a request that writes is proposed for the person the Discord user maps to) and returns the message to post, with its buttons when Bob proposed something. Never throws. */
	readonly ask: (question: string) => Promise<string | DiscordMessage>;
	/** Files a problem report (`/bug`) as the Discord user who typed it and returns the line to post. Never throws. */
	readonly report: (text: string) => Promise<string>;
}

/** A handler's answer: say it now, or show "thinking…" and post the result of `work`. */
export type CommandReply =
	/** Reply now. Only for errors and refusals is `ephemeral` true (shown to the one person who asked). */
	| { readonly kind: "say"; readonly text: string; readonly ephemeral: boolean }
	/** Reply "thinking…" now and post the text `work` returns into that message afterward. `work` never throws. */
	| { readonly kind: "later"; readonly work: () => Promise<string | DiscordMessage> };

/** A handler answers at once, or after reading the household's numbers (a promise). */
export type Handler = (input: CommandInput) => CommandReply | Promise<CommandReply>;

/** An answer to post now; `ephemeral` shows it to the asker only. */
export const say = (text: string, ephemeral = false): CommandReply => ({ kind: "say", text, ephemeral });
