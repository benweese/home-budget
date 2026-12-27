/**
 * What the bot says to one Discord interaction (after the route has checked the signature). Discord sends a PING when
 * the endpoint address is saved and a slash-command interaction each time someone uses a command.
 *
 * Rules every reply follows:
 * - Only the one server named by the `DISCORD_GUILD_ID` secret gets anything. Another server, a direct message, or no
 *   server configured gets one short private line and nothing else.
 * - `allowed_mentions: { parse: [] }` on every reply, so no text can ping anyone.
 * - A command that only reads the numbers answers at once (type 4, after reading D1); it never defers.
 * - A slow command gets Discord's "thinking…" reply now (type 5) and its answer posted afterward (`follow-up.ts`).
 *
 * `DISCORD_GUILD_ID` and `DISCORD_APP_ID` are read here and nowhere else (a source test says so).
 */

import { z } from "zod";
import type { Bindings } from "../api/env.ts";
import { findHandler, type CommandInput } from "./commands.ts";
import { FAILED_TEXT, askBobForDiscordMessage, fitToDiscord } from "./ask-bob.ts";
import { respondToButton } from "./buttons.ts";
import type { DiscordMessage } from "./message.ts";
import { isSnowflake, postFollowUp } from "./follow-up.ts";
import { reportFromDiscord } from "./bug.ts";

const optionValue = z.union([z.string(), z.number(), z.boolean()]);

/** The parts of an interaction the bot reads; the rest of what Discord sends is dropped. */
export const interactionSchema = z.object({
	type: z.number().int(),
	token: z.string().optional(),
	guild_id: z.string().nullish(),
	/** Who pressed or typed: a server member's `user.id` (or `user.id` alone in a direct message). */
	member: z.object({ user: z.object({ id: z.string() }).optional() }).optional(),
	user: z.object({ id: z.string() }).optional(),
	data: z
		.object({
			name: z.string().optional(),
			custom_id: z.string().optional(),
			options: z.array(z.object({ name: z.string(), value: optionValue.optional() })).optional(),
		})
		.optional(),
});

/** A Discord interaction, cut to the fields the bot reads. */
export type Interaction = z.infer<typeof interactionSchema>;

/** Discord's interaction types and reply types (the numbers). */
const PING = 1;
const APPLICATION_COMMAND = 2;
const MESSAGE_COMPONENT = 3;
const PONG = 1;
const MESSAGE = 4;
const DEFERRED_MESSAGE = 5;
const UPDATE_MESSAGE = 7;
/** The message flag that shows a reply only to the person who asked. */
const EPHEMERAL = 64;

/** The reply Discord gets; it never allows a mention. */
export interface InteractionResponse {
	readonly type: number;
	readonly data?: {
		readonly content?: string;
		readonly components?: readonly unknown[];
		readonly flags?: number;
		readonly allowed_mentions: { readonly parse: readonly never[] };
	};
}

const NO_MENTIONS = { parse: [] } as const;

function message(text: string, ephemeral: boolean): InteractionResponse {
	return {
		type: MESSAGE,
		data: {
			content: fitToDiscord(text),
			...(ephemeral ? { flags: EPHEMERAL } : {}),
			allowed_mentions: NO_MENTIONS,
		},
	};
}

/** Said to a command from outside the household's server. */
export const WRONG_SERVER = "This bot only works in the household's server.";
/** Said to a command name the bot doesn't have. */
export const UNKNOWN_COMMAND = "I don't know that command. Try /help.";
/** Said when a slow command can't be answered because the app id or token is missing. */
export const NOT_READY = "The bot isn't fully set up yet, so I can't answer that.";
/** Said to an interaction that isn't a command or a button. */
export const NOT_A_COMMAND = "I only answer slash commands. Try /help.";

/**
 * Does the slow work and posts what it says into the "thinking…" message. Whatever goes wrong (Bob's work rejects, or throws
 * before it returns a promise), the message is replaced with the plain apology instead of being left "thinking…". Never rejects.
 */
async function answerLater(
	work: () => Promise<string | DiscordMessage>,
	appId: string,
	token: string,
): Promise<void> {
	let message: string | DiscordMessage;
	try {
		message = await work();
	} catch {
		message = FAILED_TEXT;
	}
	await postFollowUp(appId, token, message);
}

/**
 * The reply to a signed, parsed interaction. `defer` keeps a promise alive after the reply is sent (the route passes
 * `executionCtx.waitUntil`).
 */
export async function respondToInteraction(
	env: Bindings,
	interaction: Interaction,
	now: Date,
	defer: (work: Promise<void>) => void,
	ask: (
		env: Bindings,
		question: string,
		now: Date,
		userId: string | undefined,
	) => Promise<string | DiscordMessage> = askBobForDiscordMessage,
	report: (
		env: Bindings,
		text: string,
		now: Date,
		userId: string | undefined,
	) => Promise<string> = reportFromDiscord,
): Promise<InteractionResponse> {
	if (interaction.type === PING) return { type: PONG };
	if (interaction.type !== APPLICATION_COMMAND && interaction.type !== MESSAGE_COMPONENT) {
		return message(NOT_A_COMMAND, true);
	}

	const guild = env.DISCORD_GUILD_ID?.trim();
	if (!isSnowflake(guild) || interaction.guild_id !== guild) return message(WRONG_SERVER, true);
	const userId = interaction.member?.user?.id ?? interaction.user?.id;

	// A button under something Bob proposed: confirm or cancel it as the person the pressing user is (`buttons.ts`).
	if (interaction.type === MESSAGE_COMPONENT) {
		const reply = await respondToButton(env, interaction.data?.custom_id, userId, now);
		if (reply.kind === "private") return message(reply.text, true);
		return {
			type: UPDATE_MESSAGE,
			data: { content: reply.text, components: reply.components, allowed_mentions: NO_MENTIONS },
		};
	}

	const name = interaction.data?.name;
	const handler = name === undefined ? undefined : findHandler(name);
	if (handler === undefined) return message(UNKNOWN_COMMAND, true);

	const options: CommandInput["options"] = new Map(
		(interaction.data?.options ?? []).flatMap((option) =>
			option.value === undefined ? [] : [[option.name, option.value] as const],
		),
	);
	const reply = await handler({
		env,
		now,
		options,
		userId,
		ask: (question) => ask(env, question, now, userId),
		report: (text) => report(env, text, now, userId),
	});
	if (reply.kind === "say") return message(reply.text, reply.ephemeral);

	// A slow answer needs the app id and the interaction's token to be posted afterward; without them, say so now.
	const appId = env.DISCORD_APP_ID?.trim();
	const token = interaction.token;
	if (!isSnowflake(appId) || token === undefined) return message(NOT_READY, true);
	defer(answerLater(reply.work, appId, token));
	return { type: DEFERRED_MESSAGE, data: { allowed_mentions: NO_MENTIONS } };
}
