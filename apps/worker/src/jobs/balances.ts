/**
 * Records what each account, debt and college fund holds, once a household day (MR-642), so net worth has a past. It runs on the
 * hourly tick from 22:00, after the day's last pull; a later tick rewrites that day's figure. Before anything was ever recorded it
 * runs at once, so the trend starts on the day the app is deployed. Retirement balances keep their own history and are not copied.
 */

import { momentInZone } from "@home-budget/core";
import { and, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { clockAt } from "../api/clock.ts";
import { loadNetWorthItems } from "../api/net-worth-data.ts";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { BALANCE_HISTORY_KINDS } from "../db/enums.ts";

/** The local hour from which the day's balances are recorded. */
export const BALANCE_RECORD_HOUR = 22;

/** Records today's balances if it is time to. */
export async function recordBalances(db: Db, now: Date): Promise<void> {
	const clock = clockAt(now, false, await db.select(t.settingColumns).from(t.settings));
	if (momentInZone(now, clock.timeZone).hour < BALANCE_RECORD_HOUR) {
		const any = await db.select({ day: t.balanceHistory.day }).from(t.balanceHistory).limit(1).get();
		if (any !== undefined) return;
	}
	const [items, todays] = await Promise.all([
		loadNetWorthItems(db, clock),
		db.select().from(t.balanceHistory).where(eq(t.balanceHistory.day, clock.today)),
	]);
	const saved = new Map(todays.map((row) => [`${row.kind}:${row.itemId}`, row]));
	const updatedAt = now.toISOString();
	const statements: BatchItem<"sqlite">[] = [];
	for (const item of items) {
		const [prefix = "", ...rest] = item.key.split(":");
		// Retirement keys match no kind: that history is its own table's.
		const kind = BALANCE_HISTORY_KINDS.find((k) => k === prefix);
		if (kind === undefined || item.now === undefined || item.ended !== undefined) continue;
		const itemId = rest.join(":");
		const figure = { cents: item.now.cents, asOf: item.now.asOf, updatedAt };
		const row = saved.get(item.key);
		if (row === undefined) {
			statements.push(db.insert(t.balanceHistory).values({ kind, itemId, day: clock.today, ...figure }));
		} else if (row.cents !== figure.cents || row.asOf !== figure.asOf) {
			statements.push(
				db
					.update(t.balanceHistory)
					.set(figure)
					.where(
						and(
							eq(t.balanceHistory.kind, kind),
							eq(t.balanceHistory.itemId, itemId),
							eq(t.balanceHistory.day, clock.today),
						),
					),
			);
		}
	}
	const [first, ...others] = statements;
	if (first !== undefined) await db.batch([first, ...others]);
}
