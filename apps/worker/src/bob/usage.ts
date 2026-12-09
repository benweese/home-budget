/**
 * Bob's usage log (`bob_asks`, migration 0019): what the cap and the per-asker limit read, and where a model-backed
 * question is booked. Counts only: never the question, the answer or any text. Rows are only ever inserted.
 */

import { eq, sql } from "drizzle-orm";
import type { BobChannel } from "@home-budget/core";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";

export interface TodayUsage {
	/** Neurons spent by everyone on this household day. */
	readonly neurons: number;
	/** Model-backed questions this asker has made on this household day. */
	readonly asks: number;
}

/** What has been spent on a household day, and how many questions one asker made. */
export async function usageOn(db: Db, day: string, personId: string): Promise<TodayUsage> {
	const rows = await db
		.select({
			neurons: sql<number>`coalesce(sum(${t.bobAsks.neurons}), 0)`,
			asks: sql<number>`coalesce(sum(case when ${t.bobAsks.personId} = ${personId} then 1 else 0 end), 0)`,
		})
		.from(t.bobAsks)
		.where(eq(t.bobAsks.askedOn, day));
	const row = rows.at(0);
	return { neurons: row?.neurons ?? 0, asks: row?.asks ?? 0 };
}

export interface AskRecord {
	readonly day: string;
	readonly at: Date;
	readonly personId: string;
	readonly channel: BobChannel;
	readonly neurons: number;
	readonly modelCalls: number;
}

/** Books one model-backed question: a new row, never a change to an old one. */
export async function recordAsk(db: Db, record: AskRecord): Promise<void> {
	await db.insert(t.bobAsks).values({
		id: crypto.randomUUID(),
		askedOn: record.day,
		askedAt: record.at.toISOString(),
		personId: record.personId,
		channel: record.channel,
		neurons: record.neurons,
		modelCalls: record.modelCalls,
	});
}
