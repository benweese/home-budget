/**
 * What the bot's commands are called and what they take: the one list `npm run discord:register` sends to Discord and
 * `commands.ts` attaches a handler to (a test checks every name here has exactly one handler). Plain data with no
 * Worker imports (only core's plain table of tax places), so the registration script can read it in plain Node without pulling in the Worker.
 *
 * Only guild commands are ever registered (one server, never global). Discord's rules: a name is 1 to 32 lowercase
 * letters, digits, `-` or `_`; a description is 1 to 100 characters.
 */

import { BUG_REPORT_LIMITS, TAX_PLACES } from "@home-budget/core";

/** Discord's number for "slash command" and for a text option. */
export const CHAT_INPUT = 1;
/** Discord's number for a text option. */
export const STRING_OPTION = 3;
/** Discord's "number" option: a decimal (it arrives as a JSON number, such as 12.5). */
export const NUMBER_OPTION = 10;

/** Discord ids ("snowflakes") are 17 to 20 digits; a little room either side. */
export const SNOWFLAKE = /^\d{15,25}$/;

/** The longest question `/bob` takes. Discord enforces it on the option and the handler checks it again. */
export const MAX_QUESTION_CHARS = 500;

/**
 * The most `/spend` takes, in whole dollars: the Worker's own request ceiling (core's `MAX_REQUEST_CENTS`, a test checks the two
 * agree). This file has no imports, so the number is written out here.
 */
export const MAX_SPEND_DOLLARS = 10_000_000;

/** The two choices of `/spend`'s `tax` option: add the household's sales tax (the default), or none (groceries, for example). */
export const SPEND_TAX_APPLY = "apply";
/** The value of `/spend`'s "no sales tax" choice. */
export const SPEND_TAX_NONE = "none";

/** Discord takes at most 25 choices for one option; the table of tax places is far shorter, and a test holds it there. */
export const MAX_OPTION_CHOICES = 25;

/** The longest bill name `/bill` takes (the Recurring page's own longest name). */
export const MAX_BILL_NAME_CHARS = 80;

/** The longest envelope name or tag `/spend` takes (the Envelopes page's own longest name). */
export const MAX_ENVELOPE_WORDS = 60;

/** The longest month or person `/recap` takes. */
export const MAX_RECAP_WORDS = 40;

/** One option. A text option has the length limits; a number option has the value limits (Discord checks both before sending). */
export interface CommandOptionDefinition {
	readonly type: number;
	readonly name: string;
	readonly description: string;
	readonly required: boolean;
	readonly min_length?: number;
	readonly max_length?: number;
	readonly min_value?: number;
	readonly max_value?: number;
	/** A fixed list the person picks from (Discord shows it as a menu); the value is what the handler receives. */
	readonly choices?: readonly { readonly name: string; readonly value: string }[];
}

/** A slash command as Discord's registration API takes it. */
export interface CommandDefinition {
	readonly name: string;
	readonly type: number;
	readonly description: string;
	readonly options?: readonly CommandOptionDefinition[];
}

/** A command and its `/help` line. */
export interface CommandEntry {
	readonly definition: CommandDefinition;
	/** What `/help` says this command does, in one plain line. */
	readonly help: string;
}

/** Every command the bot has; `npm run discord:register` sends these to Discord. */
export const COMMAND_ENTRIES: readonly CommandEntry[] = [
	{
		definition: {
			name: "bob",
			type: CHAT_INPUT,
			description: "Ask Budget Bob a question about the household budget",
			options: [
				{
					type: STRING_OPTION,
					name: "question",
					description: "What do you want to know?",
					required: true,
					min_length: 1,
					max_length: MAX_QUESTION_CHARS,
				},
			],
		},
		help: "/bob question: ask Bob anything about the budget, in plain words. He can also suggest a charge or a savings plan (nothing is saved until you press Confirm).",
	},
	{
		definition: {
			name: "balance",
			type: CHAT_INPUT,
			description: "Checking today, when the bank last updated, and the next payday",
		},
		help: "/balance: checking today, when the bank last updated, and the next payday.",
	},
	{
		definition: {
			name: "spend",
			type: CHAT_INPUT,
			description: "Can we spend this? The same answer as the Can I spend this? page",
			options: [
				{
					type: NUMBER_OPTION,
					name: "amount",
					description: "Dollars, like 12.50",
					required: true,
					min_value: 0.01,
					max_value: MAX_SPEND_DOLLARS,
				},
				{
					type: STRING_OPTION,
					name: "envelope",
					description: "An envelope's name or #tag (optional)",
					required: false,
					min_length: 1,
					max_length: MAX_ENVELOPE_WORDS,
				},
				{
					type: STRING_OPTION,
					name: "tax",
					description: "Add the household's sales tax? The usual is yes; pick no for groceries",
					required: false,
					choices: [
						{ name: "Add sales tax (the usual)", value: SPEND_TAX_APPLY },
						{ name: "No sales tax on this", value: SPEND_TAX_NONE },
					],
				},
				{
					type: STRING_OPTION,
					name: "place",
					description: "Where it is bought, for its sales tax (the usual place if left out)",
					required: false,
					choices: TAX_PLACES.slice(0, MAX_OPTION_CHOICES).map((place) => ({
						name: place.label,
						value: place.id,
					})),
				},
			],
		},
		help: "/spend amount [envelope] [tax] [place]: can we spend this? Yes, No or Ask, with the reason. The sales tax of the usual place (or the place you pick) is added unless you pick no tax. It only checks; it never adds anything.",
	},
	{
		definition: {
			name: "bill",
			type: CHAT_INPUT,
			description: "Set what a bill will be this time (only the next planned date)",
			options: [
				{
					type: STRING_OPTION,
					name: "name",
					description: "The bill, as the Lynx Ledger names it",
					required: true,
					min_length: 1,
					max_length: MAX_BILL_NAME_CHARS,
				},
				{
					type: NUMBER_OPTION,
					name: "amount",
					description: "Dollars, like 84.50",
					required: true,
					min_value: 0.01,
					max_value: MAX_SPEND_DOLLARS,
				},
			],
		},
		help: "/bill name amount: set what a bill will be this time. It changes only the bill's next planned date, never the recurring amount, and the Lynx Ledger's Put it back undoes it.",
	},
	{
		definition: {
			name: "envelopes",
			type: CHAT_INPUT,
			description: "What is left in each open envelope",
		},
		help: "/envelopes: what is left in each open envelope.",
	},
	{
		definition: { name: "funds", type: CHAT_INPUT, description: "What is in each fund, and what is owed" },
		help: "/funds: what is in each fund and what savings owes checking.",
	},
	{
		definition: {
			name: "recap",
			type: CHAT_INPUT,
			description: "Last month against the six before it, and who spent it",
			options: [
				{
					type: STRING_OPTION,
					name: "month",
					description: "A month's name or 2026-11 (last month if left out)",
					required: false,
					min_length: 1,
					max_length: MAX_RECAP_WORDS,
				},
				{
					type: STRING_OPTION,
					name: "who",
					description: "A person's name, household, or everyone (the usual)",
					required: false,
					min_length: 1,
					max_length: MAX_RECAP_WORDS,
				},
			],
		},
		help: "/recap [month] [who]: last month's spending against the average of the six months before it (by envelope, store and Flex), and who spent it. Pick a month by name or 2026-11, and one person or the household.",
	},
	{
		definition: {
			name: "bug",
			type: CHAT_INPUT,
			description: "Report a problem with the app",
			options: [
				{
					type: STRING_OPTION,
					name: "text",
					description: "What went wrong? Don't type account numbers or amounts",
					required: true,
					min_length: 1,
					max_length: BUG_REPORT_LIMITS.maxChars,
				},
			],
		},
		help: "/bug text: report a problem with the app. It is logged so it can be fixed. Don't type account numbers or amounts.",
	},
	{
		definition: { name: "help", type: CHAT_INPUT, description: "See what Budget Bob can do here" },
		help: "/help: this list.",
	},
];

/** The definitions as Discord's bulk-overwrite endpoint takes them. */
export const COMMAND_DEFINITIONS: readonly CommandDefinition[] = COMMAND_ENTRIES.map(
	(entry) => entry.definition,
);
