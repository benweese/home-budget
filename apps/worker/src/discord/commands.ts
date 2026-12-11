/**
 * The bot's commands: a handler for each name in `definitions.ts` (a test checks they match one to one). A handler gets
 * the question's options and says what to do: answer now (`say`), or answer later (`later`, for anything slow such as
 * asking Bob: Discord wants a first reply within 3 seconds, so the answer is posted into the same message afterward).
 *
 * Everything the bot answers is the Member's view. No command here changes anything: `/bob` can only suggest, and a Confirm button
 * (`buttons.ts`) is what saves, through the app's own writer.
 */

import { COMMAND_ENTRIES, MAX_QUESTION_CHARS } from "./definitions.ts";
import { balance, envelopes, funds, spend } from "./read-commands.ts";
import { say, type CommandInput, type CommandReply, type Handler } from "./reply.ts";

export type { CommandInput, CommandReply };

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
	["balance", balance],
	["bob", bob],
	["envelopes", envelopes],
	["funds", funds],
	["help", help],
	["spend", spend],
]);

/** The handler for a command name, or undefined for a name the bot doesn't have. */
export const findHandler = (name: string): Handler | undefined => HANDLERS.get(name);

/** Every handled name, for the test that matches them to the definitions. */
export const handledNames = (): string[] => [...HANDLERS.keys()].sort();
