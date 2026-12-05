/**
 * The one-pull-at-a-time rule between the "Pull now" button and the schedule, kept apart so both can use it without
 * importing each other. A button press claims a `manual_pull` line in the audit log (`now.ts`); the scheduled pull looks
 * for one before it starts and steps aside if a press is that fresh (its slot is spent, and the press just pulled).
 */

import { and, eq, gt } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";

/** The `table_name` of a manual pull's claim line. */
export const MANUAL_PULL_TABLE = "manual_pull";

/**
 * A pull claimed this recently (by hand or by the schedule) blocks another. Longer than a pull can take (the bridge's wait is
 * under a minute per window), so a second one never starts while the first is still running.
 */
export const PULL_NOW_COOLDOWN_SECONDS = 120;

/** When the cooldown that ends at `now` began (ISO). */
export const cooldownStart = (now: Date): string =>
	new Date(now.getTime() - PULL_NOW_COOLDOWN_SECONDS * 1000).toISOString();

/** Whether someone pressed Pull now within the cooldown before `now`. */
export async function manualPullRecently(db: Db, now: Date): Promise<boolean> {
	const found = await db
		.select({ id: t.auditLog.id })
		.from(t.auditLog)
		.where(and(eq(t.auditLog.tableName, MANUAL_PULL_TABLE), gt(t.auditLog.at, cooldownStart(now))))
		.limit(1);
	return found.length > 0;
}
