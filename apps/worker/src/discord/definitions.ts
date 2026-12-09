/**
 * What the bot's commands are called and what they take: the one list `npm run discord:register` sends to Discord and
 * `commands.ts` attaches a handler to (a test checks every name here has exactly one handler). Plain data with no
 * imports, so the registration script can read it in plain Node without pulling in the Worker.
 *
 * Only guild commands are ever registered (one server, never global). Discord's rules: a name is 1 to 32 lowercase
 * letters, digits, `-` or `_`; a description is 1 to 100 characters.
 */

/** Discord's number for "slash command" and for a text option. */
export const CHAT_INPUT = 1;
export const STRING_OPTION = 3;

/** Discord ids ("snowflakes") are 17 to 20 digits; a little room either side. */
export const SNOWFLAKE = /^\d{15,25}$/;

/** The longest question `/bob` takes. Discord enforces it on the option and the handler checks it again. */
export const MAX_QUESTION_CHARS = 500;

export interface CommandOptionDefinition {
	readonly type: number;
	readonly name: string;
	readonly description: string;
	readonly required: boolean;
	readonly min_length: number;
	readonly max_length: number;
}

export interface CommandDefinition {
	readonly name: string;
	readonly type: number;
	readonly description: string;
	readonly options?: readonly CommandOptionDefinition[];
}

export interface CommandEntry {
	readonly definition: CommandDefinition;
	/** What `/help` says this command does, in one plain line. */
	readonly help: string;
}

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
		help: "/bob question: ask Bob anything about the budget, in plain words. He only reads the numbers; he never changes anything.",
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
