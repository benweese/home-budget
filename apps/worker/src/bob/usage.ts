/**
 * Bob's usage log (`bob_asks`, migration 0019): what the cap and the per-asker limit read, and where a model-backed
 * question is booked. Counts only: never the question, the answer or any text. Rows are only ever inserted.
 *
 * A question is booked in two lines, because the table is append-only and two questions can arrive at once:
 *
 *   1. `reserveAsk`, BEFORE the model is called: one `INSERT ... SELECT ... WHERE` statement that checks the cap and the
 *      asker's limit and inserts the question's worst-case cost in the same breath. SQLite runs a statement as one step, so
 *      two questions at once can't both pass a check that only one has room for: the day's reserved total can pass the
 *      cap by less than one reserve, and one asker can never hold more than the limit. No row inserted = Bob is resting.
 *   2. `settleAsk`, after the answer: a second `adjust` line with the real cost minus the reserve (zero or negative when it
 *      cost less; positive when it cost more) and the number of calls made, so the two lines add up to the real cost. If
 *      that write fails the worst case simply stays booked: the log errs on the side of resting, never of overspending.
 *
 * Two different days are in play and they are not the same day for a zone away from UTC: Workers AI's free allowance
 * starts over at 00:00 UTC, so the neuron cap sums over the UTC day of the moment asked (`asked_at`); the per-asker limit
 * and "resting until midnight" use the household's day (`asked_on`).
 */

import { sql } from "drizzle-orm";
import type { BobChannel } from "@home-budget/core";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";

/** The largest neuron count the table accepts on one line (`bob_asks_neurons`). */
export const MAX_LINE_NEURONS = 1_000_000;

/** The next 00:00 UTC after a moment (a moment exactly at 00:00 UTC waits a whole day): when Workers AI's free allowance starts over. */
export const nextUtcMidnight = (now: Date): Date =>
	new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));

/** The UTC day of a moment as the strings it sorts between: stored moments start with `YYYY-MM-DDT`, so these bound it with or without milliseconds. */
export function utcDayBounds(now: Date): { readonly start: string; readonly end: string } {
	const day = now.toISOString().slice(0, 10);
	return { start: `${day}T00:00:00`, end: `${nextUtcMidnight(now).toISOString().slice(0, 10)}T00:00:00` };
}

/** What is already spent, read to say why Bob is resting. */
export interface TodayUsage {
	/** Neurons booked by everyone on the UTC day of the moment asked (what Workers AI's allowance sees). */
	readonly neurons: number;
	/** Model-backed questions this asker has made on the household day. */
	readonly asks: number;
}

/** What has been spent on the UTC day, and how many questions one asker made on a household day. */
export async function usageOn(
	db: Db,
	query: { readonly day: string; readonly now: Date; readonly personKey: string },
): Promise<TodayUsage> {
	const { start, end } = utcDayBounds(query.now);
	const rows = await db.all<{ neurons: number; asks: number }>(sql`
		SELECT
			coalesce((SELECT sum(neurons) FROM bob_asks WHERE asked_at >= ${start} AND asked_at < ${end}), 0) AS neurons,
			${askCount(query.day, query.personKey)} AS asks`);
	const row = rows.at(0);
	return { neurons: row?.neurons ?? 0, asks: row?.asks ?? 0 };
}

/** A person's questions on a household day: each `ask` counts one, and an `adjust` that made no model call gives its place back. */
const askCount = (day: string, personKey: string) => sql`coalesce((
	SELECT sum(CASE WHEN kind = 'ask' THEN 1 WHEN model_calls = 0 THEN -1 ELSE 0 END)
	FROM bob_asks WHERE asked_on = ${day} AND person_id = ${personKey}), 0)`;

/** One model-backed question to book before the model is called. */
export interface AskPlace {
	/** The household day (`asked_on`): the per-asker limit's day. */
	readonly day: string;
	readonly at: Date;
	/** Who the question is booked and counted under: a person's id, or the one guest key for everyone else. */
	readonly personKey: string;
	readonly channel: BobChannel;
	/** The question's worst case, reserved up front. */
	readonly reserve: number;
	/** The day's neuron cap: a place is given only while the UTC day's total is under it. */
	readonly cap: number;
	/** The asker's questions a household day: a place is given only while they have asked fewer. */
	readonly limit: number;
}

/**
 * A plain "Can I spend $12.50?" is answered from the facts with no model (`answerSpendQuestion` in core), so it costs no neurons and
 * never takes one of the asker's typed-question places. It still leaves one line, so a loop of them can't run a person's day of
 * database writes up: the asker's own count of these a household day is capped at this. Generous on purpose: a person asks a few a day.
 */
export const DIRECT_ASKS_PER_DAY = 300;

/**
 * The key a no-model question is booked under: the asker's key with a prefix. No migration is needed for this (the table's `kind`
 * list is fixed), and the lines can't be mistaken for a typed question: they have another person key, so the typed-question count
 * and the neuron sums (these lines hold 0) never see them.
 */
const DIRECT_PREFIX = "direct:";
/**
 * The separate key a person's no-model questions (Can I spend, what-if) are counted under, apart from their
 * typed-question limit.
 */
export const directKeyOf = (personKey: string): string => `${DIRECT_PREFIX}${personKey}`.slice(0, 64);

/** One no-model question (Can I spend, what-if) to count; it costs no neurons. */
export interface DirectPlace {
	readonly day: string;
	readonly at: Date;
	readonly personKey: string;
	readonly channel: BobChannel;
	readonly limit: number;
}

/** Books one no-model question for the asker if they have made fewer than the limit on the household day. True when it did. One statement, as `reserveAsk`. */
export async function reserveDirectAsk(db: Db, place: DirectPlace): Promise<boolean> {
	const key = directKeyOf(place.personKey);
	const result = await db.run(sql`
		INSERT INTO bob_asks (id, asked_on, asked_at, person_id, channel, kind, neurons, model_calls)
		SELECT ${crypto.randomUUID()}, ${place.day}, ${place.at.toISOString()}, ${key}, ${place.channel}, 'ask', 0, 0
		WHERE (SELECT count(*) FROM bob_asks WHERE asked_on = ${place.day} AND person_id = ${key}) < ${place.limit}`);
	return result.meta.changes > 0;
}

/** Takes a place for a question: books its worst case if, and only if, the cap and the asker's limit both have room. True when it did. */
export async function reserveAsk(db: Db, place: AskPlace): Promise<boolean> {
	const { start, end } = utcDayBounds(place.at);
	const result = await db.run(sql`
		INSERT INTO bob_asks (id, asked_on, asked_at, person_id, channel, kind, neurons, model_calls)
		SELECT ${crypto.randomUUID()}, ${place.day}, ${place.at.toISOString()}, ${place.personKey}, ${place.channel}, 'ask', ${place.reserve}, 0
		WHERE (SELECT coalesce(sum(neurons), 0) FROM bob_asks WHERE asked_at >= ${start} AND asked_at < ${end}) < ${place.cap}
			AND ${askCount(place.day, place.personKey)} < ${place.limit}`);
	return result.meta.changes > 0;
}

/** A question's real cost, booked against what {@link reserveAsk} reserved. */
export interface Settlement {
	readonly day: string;
	readonly at: Date;
	readonly personKey: string;
	readonly channel: BobChannel;
	/** What `reserveAsk` booked. */
	readonly reserved: number;
	/** What the question really cost. */
	readonly actual: number;
	/** Model calls made (0 gives the question's place back). */
	readonly modelCalls: number;
}

/** Books what a question really cost against its reserve: a second line that makes the two add up. */
export async function settleAsk(db: Db, settlement: Settlement): Promise<void> {
	await db.insert(t.bobAsks).values({
		id: crypto.randomUUID(),
		askedOn: settlement.day,
		askedAt: settlement.at.toISOString(),
		personId: settlement.personKey,
		channel: settlement.channel,
		kind: "adjust",
		neurons: Math.min(settlement.actual, MAX_LINE_NEURONS) - settlement.reserved,
		modelCalls: Math.min(settlement.modelCalls, 20),
	});
}
