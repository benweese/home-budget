/**
 * The bot's commands: a handler for each name in `definitions.ts` (a test checks they match one to one). A handler gets
 * the question's options and says what to do: answer now (`say`), or answer later (`later`, for anything slow such as
 * asking Bob: Discord wants a first reply within 3 seconds, so the answer is posted into the same message afterward).
 *
 * Everything the bot answers is the Member's view. Only two things change anything: a Confirm button (`buttons.ts`) saves what `/bob`
 * suggested, and `/bill` sets one planned date's amount (`bill-command.ts`), both through the app's own writers.
 */

import { BUG_REPORT_LIMITS, BUG_REPORT_PRIVACY_NOTE } from "@home-budget/core";
import { COMMAND_ENTRIES, MAX_QUESTION_CHARS } from "./definitions.ts";
import { bill } from "./bill-command.ts";
import { balance, envelopes, funds, spend } from "./read-commands.ts";
import { recap } from "./recap-command.ts";
import { say, type CommandInput, type CommandReply, type Handler } from "./reply.ts";

export type { CommandInput, CommandReply };

/** The first line of `/help`. */
export const HELP_INTRO = "I'm Budget Bob. Here's what I can do in this server:";

const help: Handler = () =>
	say(
		[
			HELP_INTRO,
			...COMMAND_ENTRIES.map((entry) => `• ${entry.help}`),
			"Everything I show is the shared household view.",
		].join("\n"),
	);

/** Said to a `/bob` with no question. */
export const EMPTY_QUESTION = "What would you like to ask? Try /bob and type your question.";
/** Said to a `/bob` question over the length limit. */
export const LONG_QUESTION = `That question is a bit long. Keep it under ${String(MAX_QUESTION_CHARS)} characters.`;

const bob: Handler = ({ ask, options }) => {
	const raw = options.get("question");
	const question = typeof raw === "string" ? raw.trim() : "";
	if (question === "") return say(EMPTY_QUESTION, true);
	if (question.length > MAX_QUESTION_CHARS) return say(LONG_QUESTION, true);
	return { kind: "later", work: () => ask(question) };
};

/** Said to a `/bug` with no words. */
export const EMPTY_REPORT = `What went wrong? Try /bug and type it. ${BUG_REPORT_PRIVACY_NOTE}`;
/** Said to a `/bug` over the length limit. */
export const LONG_REPORT = `That report is a bit long. Keep it under ${String(BUG_REPORT_LIMITS.maxChars)} characters.`;

const bug: Handler = ({ report, options }) => {
	const raw = options.get("text");
	const text = typeof raw === "string" ? raw.trim() : "";
	if (text === "") return say(EMPTY_REPORT, true);
	if (text.length > BUG_REPORT_LIMITS.maxChars) return say(LONG_REPORT, true);
	return { kind: "later", work: () => report(text) };
};

const HANDLERS: ReadonlyMap<string, Handler> = new Map([
	["balance", balance],
	["bill", bill],
	["bob", bob],
	["bug", bug],
	["envelopes", envelopes],
	["funds", funds],
	["help", help],
	["recap", recap],
	["spend", spend],
]);

/** The handler for a command name, or undefined for a name the bot doesn't have. */
export const findHandler = (name: string): Handler | undefined => HANDLERS.get(name);

/** Every handled name, for the test that matches them to the definitions. */
export const handledNames = (): string[] => [...HANDLERS.keys()].sort();
