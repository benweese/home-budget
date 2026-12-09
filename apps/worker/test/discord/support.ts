import { env } from "cloudflare:workers";
import { z } from "zod";
import type { Bindings } from "../../src/api/env.ts";
import { interactionSchema, respondToInteraction } from "../../src/discord/interactions.ts";
import { localBindings } from "../api/helpers.ts";
import { APP_ID, GUILD_ID, command } from "./helpers.ts";

/** The seeded household's Thursday, 10:00 in its time zone. */
export const NOW = new Date("2026-12-03T15:00:00Z");

export interface Answer {
	readonly type: number;
	readonly content: string;
	/** True for a reply only the asker sees. */
	readonly ephemeral: boolean;
	readonly mentions: unknown;
}

const Response = z.object({
	type: z.number(),
	data: z.object({ content: z.string(), flags: z.number().optional(), allowed_mentions: z.unknown() }),
});

/** Asks the bot one slash command on the seeded database and returns what it says (Bob is never asked here). */
export async function ask(
	name: string,
	options: Record<string, string | number> = {},
	over: Partial<Bindings> = {},
	now: Date = NOW,
	guild: string | null = GUILD_ID,
): Promise<Answer> {
	const base = command(name, undefined, guild);
	const payload = {
		...base,
		data: {
			...base.data,
			options: Object.entries(options).map(([key, value]) => ({ name: key, value })),
		},
	};
	const response = await respondToInteraction(
		{ ...localBindings(), DISCORD_APP_ID: APP_ID, DISCORD_GUILD_ID: GUILD_ID, ...over },
		interactionSchema.parse(payload),
		now,
		() => {
			throw new Error("a read-only command must not defer anything");
		},
		() => Promise.reject(new Error("Bob must not be asked")),
	);
	const parsed = Response.parse(response);
	return {
		type: parsed.type,
		content: parsed.data.content,
		ephemeral: parsed.data.flags === 64,
		mentions: parsed.data.allowed_mentions,
	};
}

/** Bindings whose database throws on any use: proves a command never reached it (or how a command copes when it fails). */
export const brokenDb = (why: string): Partial<Bindings> => ({
	DB: new Proxy(env.DB, {
		get: () => {
			throw new Error(why);
		},
	}),
});
