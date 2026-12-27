/**
 * What the backup job calls its objects, and which of them it may delete. Pure (no bucket, no clock): the bucket
 * listing goes in, the keys to delete come out, so the rules are tested without R2.
 *
 * - `backups/daily/<day>.hbb`: one per household day, the encrypted dump (`<day>` is `YYYY-MM-DD`).
 * - `backups/weekly/<day>.hbb`: a second copy of the first backup of each Monday-to-Sunday week.
 * - Retention counts copies, not age: the newest {@link KEEP_DAILY} daily and {@link KEEP_WEEKLY} weekly copies stay.
 *   Counting by copies means a stretch of missed nights never empties the bucket.
 * - **Only names this scheme wrote can be deleted.** A key that doesn't match exactly (another folder, a stray file, a
 *   backup of something else, a suffix) is never returned, however old. A copy dated after today is not counted and not
 *   deleted either, so a clock slip can't push real copies out.
 */

import { addDays, isIsoDate, weekday, type IsoDate } from "@home-budget/core";

/** Whether a stored copy is the day's own or the week's extra one. */
export type BackupKind = "daily" | "weekly";

/** Where the daily copies live in the bucket. */
export const DAILY_PREFIX = "backups/daily/";
/** Where the weekly copies live in the bucket. */
export const WEEKLY_PREFIX = "backups/weekly/";
const EXTENSION = ".hbb";

/** Daily copies kept. */
export const KEEP_DAILY = 14;
/** Weekly copies kept (eight weeks). */
export const KEEP_WEEKLY = 8;

const prefixOf = (kind: BackupKind): string => (kind === "daily" ? DAILY_PREFIX : WEEKLY_PREFIX);

/** The object name of one day's copy. */
export function backupKey(kind: BackupKind, day: IsoDate): string {
	return `${prefixOf(kind)}${day}${EXTENSION}`;
}

/** The kind and day a key names, or undefined when it is not exactly a name `backupKey` makes. */
export function parseBackupKey(
	key: string,
): { readonly kind: BackupKind; readonly day: IsoDate } | undefined {
	for (const kind of ["daily", "weekly"] as const) {
		const prefix = prefixOf(kind);
		if (!key.startsWith(prefix) || !key.endsWith(EXTENSION)) continue;
		const day = key.slice(prefix.length, key.length - EXTENSION.length);
		if (isIsoDate(day)) return { kind, day };
	}
	return undefined;
}

/** True when `day`'s week (Monday to Sunday, up to `day`) has no weekly copy yet. */
export function weeklyDue(day: IsoDate, weeklyDays: readonly IsoDate[]): boolean {
	const sinceMonday = (weekday(day) + 6) % 7;
	const monday = addDays(day, -sinceMonday);
	return !weeklyDays.some((other) => other >= monday && other <= day);
}

/**
 * The keys to delete from `keys` (a listing of the bucket's backup folders) on `today`: its own daily and weekly names
 * beyond the newest {@link KEEP_DAILY} / {@link KEEP_WEEKLY}, oldest first. Nothing else is ever returned.
 */
export function selectDeletions(keys: readonly string[], today: IsoDate): string[] {
	const doomed: string[] = [];
	for (const [kind, keep] of [
		["daily", KEEP_DAILY],
		["weekly", KEEP_WEEKLY],
	] as const) {
		const days = keys
			.flatMap((key) => {
				const name = parseBackupKey(key);
				return name?.kind === kind && name.day <= today ? [name.day] : [];
			})
			.sort()
			.reverse();
		for (const day of days.slice(keep).reverse()) doomed.push(backupKey(kind, day));
	}
	return doomed;
}
