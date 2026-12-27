/**
 * Is a bank pull overdue? (MR-170.) The hourly dispatcher records a failed pull and says so, but a pull that never ran at
 * all (a missed trigger, a dispatcher that stopped, a pull that was killed half way) leaves nothing to report. This looks
 * at the clock instead: from the household's pull hours, it lists the pull slots that have come and gone since the last
 * pull that worked, and says which ones are late by more than a grace period.
 *
 * Pure: no clock, no database, no network. The caller passes the moment, the time zone, the mode, the pull hours (from
 * Settings) and the last good pull. The Worker decides what to do with the answer (post it once, show it on the health route).
 *
 * - A **slot** is one pull hour on one local day (`'2026-03-08T09'`, like the dispatcher's); its moment is that hour on the
 *   household's clock, from `instantInZone` (the repeated hour of a clock change counts once, at its first pass; a skipped
 *   hour counts at the moment after the change, where the dispatcher runs it).
 * - A slot is **missed** when its moment is after the last good pull, and `now` is more than {@link PULL_GRACE_MINUTES} past it.
 *   A pull that worked at the slot's own moment (the dispatcher stamps a pull with its tick's time) is not a miss.
 * - **Not overdue:** mode `off` (no pulls are expected), no good pull ever (a household that never connected the bank has
 *   nothing to be late), a last good pull in the future of `now`.
 * - Only the last {@link OVERDUE_LOOKBACK_DAYS} days are looked at, so a stale or unreadable timestamp can't make the
 *   check slow or the count huge.
 */

import { addDays, instantInZone, momentInZone, type IsoDate } from "./dates.ts";
import type { ReconcileMode } from "./freshness.ts";
import { DEFAULT_JOB_SCHEDULE, jobScheduleProblems, slotKey } from "./job-dispatch.ts";

/**
 * How long past its hour a pull may be before it counts as missed: the next hourly tick (60 minutes, which catches a missed
 * tick up) plus 30 minutes for the pull itself and the trigger's own delay.
 */
export const PULL_GRACE_MINUTES = 90;

/** How many days back the check looks for missed slots (at most four pulls a day, so at most 60 slots). */
export const OVERDUE_LOOKBACK_DAYS = 14;

const MINUTE_MS = 60_000;

/** One pull slot that has come and gone without a pull that worked. */
export interface MissedPull {
	/** `'2026-03-08T09'`. */
	readonly slot: string;
	readonly slotDate: IsoDate;
	readonly slotHour: number;
	/** The moment the slot was due. */
	readonly dueAt: Date;
}

/** What is needed to tell whether a pull is late (MR-170). */
export interface PullOverdueInput {
	readonly now: Date;
	/** The household time zone (IANA name, from Settings). */
	readonly timeZone: string;
	/** `reconcile_mode`: `off` means no pulls are expected. */
	readonly mode: ReconcileMode;
	/** The household's pull hours (1 to 4 different local hours). */
	readonly pullHours: readonly number[];
	/** When the last pull that worked ran; none = never. An invalid date counts as very old. */
	readonly lastGoodPullAt: Date | undefined;
	/** Override for {@link PULL_GRACE_MINUTES} (tests). */
	readonly graceMinutes?: number;
}

/** On time, or the pull slots missed. */
export type PullOverdue =
	| { readonly overdue: false }
	| {
			readonly overdue: true;
			/** Every missed slot, oldest first (at least one). */
			readonly missed: readonly MissedPull[];
			/** The newest missed slot: the one an alert is about. */
			readonly latest: MissedPull;
	  };

const NOT_OVERDUE: PullOverdue = { overdue: false };

/**
 * The pull slots that are overdue, or `{ overdue: false }`. Throws a RangeError for a bad pull-hour list, a bad moment or
 * an unknown time zone (the same refusals as `dueJobs`).
 */
export function pullOverdue(input: PullOverdueInput): PullOverdue {
	const { now, timeZone, mode, pullHours, lastGoodPullAt } = input;
	const problems = jobScheduleProblems({ ...DEFAULT_JOB_SCHEDULE, pullHours });
	if (problems.length > 0) throw new RangeError(`Bad pull hours: ${problems.join(" ")}`);
	const today = momentInZone(now, timeZone).date;
	if (mode === "off" || lastGoodPullAt === undefined) return NOT_OVERDUE;
	// An invalid date is NaN, and no comparison with NaN holds, so every slot in the look-back counts as missed.
	const since = lastGoodPullAt.getTime();
	const graceMs = (input.graceMinutes ?? PULL_GRACE_MINUTES) * MINUTE_MS;
	const hours = [...pullHours].sort((a, b) => a - b);
	const missed: MissedPull[] = [];
	for (let back = OVERDUE_LOOKBACK_DAYS; back >= 0; back--) {
		const slotDate = addDays(today, -back);
		for (const slotHour of hours) {
			const dueAt = instantInZone(slotDate, slotHour, 0, timeZone);
			if (dueAt.getTime() <= since) continue;
			if (now.getTime() - dueAt.getTime() <= graceMs) continue;
			// A skipped hour (clocks forward) lands on the same moment as the next slot when that is a slot too: the dispatcher
			// runs the later one, so it is the one that counts.
			if (missed.at(-1)?.dueAt.getTime() === dueAt.getTime()) missed.pop();
			missed.push({ slot: slotKey(slotDate, slotHour), slotDate, slotHour, dueAt });
		}
	}
	const latest = missed.at(-1);
	return latest === undefined ? NOT_OVERDUE : { overdue: true, missed, latest };
}
