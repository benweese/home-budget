/**
 * Asks Bob a question from Discord and turns his answer into one plain message.
 *
 * Discord has no logins, so every question is asked as the household itself: a made-up member (`discord-household`).
 * Bob therefore sees the Member's view only: private envelopes masked, nothing admin-only. The server is private (only
 * the two of us), which is why one shared viewer is enough.
 *
 * This file never throws: a Bob that fails is a short apology, not a crash. The `askBob` module is "Build Bob in the
 * app"'s; this adapter is the only thing here that knows its shape.
 */

import { clockAt } from "../api/clock.ts";
import type { BobAsker } from "@home-budget/core";
import type { Bindings, Clock } from "../api/env.ts";
import { createDb, settingColumns, settings, type Db } from "../db/index.ts";
import { SETTING_KEYS } from "../db/settings.ts";
import { eq } from "drizzle-orm";
import { discordPerson } from "./people.ts";
import { proposalButtons, proposalText, type DiscordMessage } from "./message.ts";
import { askBob } from "../bob/ask.ts";

/** Discord refuses a message over 2000 characters. */
export const MAX_REPLY_CHARS = 2000;

/** Who Discord questions are asked as. Never an admin, never a real person. */
export const HOUSEHOLD_ASKER = { id: "discord-household", name: "Household", role: "member" } as const;

/** The household's day for `now` (the same clock every request uses). */
async function clockForDiscord(db: Db, now: Date): Promise<Clock> {
	const rows = await db.select(settingColumns).from(settings).where(eq(settings.key, SETTING_KEYS.timeZone));
	return clockAt(now, false, rows);
}

/** The person a Discord user is, or none (also none when the lookup itself fails: then nothing can be proposed, but questions still work). */
async function personOf(env: Bindings, now: Date, userId: string | undefined): Promise<BobAsker | undefined> {
	try {
		const db = createDb(env.DB);
		return await discordPerson(db, await clockForDiscord(db, now), userId);
	} catch {
		return undefined;
	}
}

/** What is said when Bob can't be reached or answers with nothing. */
export const FAILED_TEXT = "Bob couldn't answer just now. Try again in a bit.";

/** The text cut to fit one Discord message (never splitting a character in two). */
export function fitToDiscord(text: string, max: number = MAX_REPLY_CHARS): string {
	if (text.length <= max) return text;
	const cut = text.slice(0, max - 1);
	const last = cut.charCodeAt(cut.length - 1);
	// A lone high surrogate is half a character.
	const whole = last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
	return `${whole}…`;
}

/** "in about 20 minutes" for a moment still ahead of `now`; undefined when it can't be read. */
export function inWords(resetsAt: string, now: Date): string | undefined {
	const at = Date.parse(resetsAt);
	if (Number.isNaN(at)) return undefined;
	const minutes = Math.ceil((at - now.getTime()) / 60_000);
	if (minutes <= 1) return "in a minute or so";
	if (minutes < 60) return `in about ${String(minutes)} minutes`;
	const hours = Math.round(minutes / 60);
	if (hours < 24) return hours === 1 ? "in about an hour" : `in about ${String(hours)} hours`;
	const days = Math.round(hours / 24);
	return days === 1 ? "in about a day" : `in about ${String(days)} days`;
}

type Answer = Awaited<ReturnType<typeof askBob>>;

/**
 * The link line under an answer that has a link: `Open in What if: \`/what-if?raise=5\``. The app has no setting for its public address
 * (and none is written here), so it is the path inside the app, not a full address: Discord shows it as plain text. The text is cut
 * to leave room for the line, so the link is never the part that is cut off.
 */
export function withLink(text: string, answer: Answer): string {
	if (answer.kind !== "answer" || answer.link === undefined) return fitToDiscord(text);
	// In backticks, so the underscores in a path (`raise_cents`) are not read as italics.
	const tail = `\n${answer.link.label}: \`${answer.link.path}\``;
	// A link line that alone fills the message is dropped: the answer's text matters more than a path that long.
	if (tail.length >= MAX_REPLY_CHARS) return fitToDiscord(text);
	return `${fitToDiscord(text, Math.max(1, MAX_REPLY_CHARS - tail.length))}${tail}`;
}

function textFor(answer: Exclude<Answer, { kind: "proposal" }>, now: Date): string {
	switch (answer.kind) {
		case "answer":
		case "refused":
		case "unavailable":
			return answer.text;
		case "resting": {
			const when = inWords(answer.resetsAt, now);
			return when === undefined ? answer.text : `${answer.text}\nBob should be back ${when}.`;
		}
	}
}

/**
 * Bob's answer to `question`, as the message to post: its text (at most 2000 characters) and, when Bob proposed something, a
 * Confirm button and a Cancel button (or a button per choice). `userId` is the Discord user asking: it is mapped to a person
 * (`people.ts`) so a request that writes can be proposed for them; with none, nothing can be proposed.
 */
export async function askBobForDiscordMessage(
	env: Bindings,
	question: string,
	now: Date,
	userId: string | undefined,
	ask: typeof askBob = askBob,
): Promise<DiscordMessage> {
	try {
		const person = await personOf(env, now, userId);
		const answer = await ask(
			env,
			{
				asker: HOUSEHOLD_ASKER,
				question,
				channel: "discord",
				...(person === undefined ? {} : { proposeAs: person }),
			},
			now,
		);
		if (answer.kind === "proposal") {
			return {
				content: fitToDiscord(proposalText(answer.text, answer.choices)),
				components: proposalButtons(answer.choices),
			};
		}
		const text = textFor(answer, now).trim();
		return { content: text === "" ? FAILED_TEXT : withLink(text, answer) };
	} catch {
		return { content: FAILED_TEXT };
	}
}

/** Bob's answer to `question` as plain text only (a proposal has no buttons here: it is turned into its words). */
export async function askBobForDiscord(
	env: Bindings,
	question: string,
	now: Date,
	ask: typeof askBob = askBob,
): Promise<string> {
	try {
		const answer = await ask(env, { asker: HOUSEHOLD_ASKER, question, channel: "discord" }, now);
		const text = (answer.kind === "proposal" ? answer.text : textFor(answer, now)).trim();
		return text === ""
			? FAILED_TEXT
			: answer.kind === "proposal"
				? fitToDiscord(text)
				: withLink(text, answer);
	} catch {
		return FAILED_TEXT;
	}
}
