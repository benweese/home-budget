/**
 * The bot's commands: a handler for each name in `definitions.ts` (a test checks they match one to one). A handler gets
 * the question's options and says what to do: answer now (`say`), or answer later (`later`, for anything slow such as
 * asking Bob: Discord wants a first reply within 3 seconds, so the answer is posted into the same message afterward).
 *
 * Everything the bot answers is the Member's view and read-only: no command here changes anything.
 */

import type { Bindings } from "../api/env.ts";
import { COMMAND_ENTRIES, MAX_QUESTION_CHARS } from "./definitions.ts";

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

type Handler = (input: CommandInput) => CommandReply;

const say = (text: string, ephemeral = false): CommandReply => ({ kind: "say", text, ephemeral });

export const HELP_INTRO = "I'm Budget Bob. Here's what I can do in this server:";

const help: Handler = () =>
	say(
		[
			HELP_INTRO,
			...COMMAND_ENTRIES.map((entry) => `• ${entry.help}`),
			"Everything I show is the shared household view.",
		].join("\n"),
	);

export const EMPTY_QUESTION = "What would you like to ask? Try /bob and type your question.";
export const LONG_QUESTION = `That question is a bit long. Keep it under ${String(MAX_QUESTION_CHARS)} characters.`;

const bob: Handler = ({ ask, options }) => {
	const raw = options.get("question");
	const question = typeof raw === "string" ? raw.trim() : "";
	if (question === "") return say(EMPTY_QUESTION, true);
	if (question.length > MAX_QUESTION_CHARS) return say(LONG_QUESTION, true);
	return { kind: "later", work: () => ask(question) };
};

const HANDLERS: ReadonlyMap<string, Handler> = new Map([
	["bob", bob],
	["help", help],
]);

/** The handler for a command name, or undefined for a name the bot doesn't have. */
export const findHandler = (name: string): Handler | undefined => HANDLERS.get(name);

/** Every handled name, for the test that matches them to the definitions. */
export const handledNames = (): string[] => [...HANDLERS.keys()].sort();
