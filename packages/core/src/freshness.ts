/**
 * How fresh the numbers are, for Partner's page. Stale (numbers may be out of date) when any of these holds:
 * reconcile is off, the bank needs a re-login, there's been no successful LIVE reconcile in 36 hours (a dry run
 * doesn't count), or checking's bank-updated date is before the previous business day (so a weekend or a bank
 * holiday never raises a false alarm). The "Updated" line always shows the last live run that worked.
 */

import { previousBusinessDay } from "./bank-calendar.ts";
import { daysBetween, momentInZone, type IsoDate, type Weekday, weekday } from "./dates.ts";

/** A live run is stale at this age or older. */
export const STALE_AFTER_HOURS = 36;

export type ReconcileMode = "live" | "dry-run" | "off";

/** What the Worker knows about the last bank pulls. Times are epoch milliseconds, so this is plain JSON. */
export interface FreshnessFacts {
	readonly mode: ReconcileMode;
	/** The last successful LIVE reconcile. Dry runs never set it. */
	readonly lastLiveOkAt?: number;
	/** The last good pull of any kind (used for "As of" when there's never been a live run). */
	readonly lastGoodPullAt?: number;
	/** The bank connection needs a new login. */
	readonly needsReauth: boolean;
	/** The date checking's balance was last updated by the bank. */
	readonly bankDate?: IsoDate;
}

export type StaleReason =
	| "reconcile off"
	| "needs re-login"
	| "no live reconcile yet"
	| "live reconcile too old"
	| "bank date too old";

/** When the last live run worked, as data: the page chooses how to word it ("today 9:02 AM"). */
export interface UpdatedAt {
	readonly date: IsoDate;
	readonly weekday: Weekday;
	/** 24-hour clock in the household time zone. */
	readonly hour: number;
	readonly minute: number;
	/** Whole calendar days before today (0 = today). */
	readonly daysAgo: number;
}

export interface Freshness {
	readonly stale: boolean;
	/** Why, for tests and the admin's side. Partner's page never shows these. */
	readonly reasons: readonly StaleReason[];
	/** The day the numbers are as of: the last live run, else the last good pull. */
	readonly asOf?: IsoDate;
	/** The last live run that worked; left out when there's never been one. */
	readonly updated?: UpdatedAt;
}

/** Judges the facts at `now`. `today` is `now` in the household time zone. */
export function judgeFreshness(
	facts: FreshnessFacts,
	now: Date,
	today: IsoDate,
	timeZone: string,
): Freshness {
	const reasons: StaleReason[] = [];
	if (facts.mode === "off") reasons.push("reconcile off");
	if (facts.needsReauth) reasons.push("needs re-login");
	if (facts.lastLiveOkAt === undefined) reasons.push("no live reconcile yet");
	else if ((now.getTime() - facts.lastLiveOkAt) / 3_600_000 >= STALE_AFTER_HOURS) {
		reasons.push("live reconcile too old");
	}
	if (facts.bankDate !== undefined && daysBetween(previousBusinessDay(today), facts.bankDate) < 0) {
		reasons.push("bank date too old");
	}
	const asOfAt = facts.lastLiveOkAt ?? facts.lastGoodPullAt;
	return {
		stale: reasons.length > 0,
		reasons,
		...(asOfAt === undefined ? {} : { asOf: momentInZone(new Date(asOfAt), timeZone).date }),
		...(facts.lastLiveOkAt === undefined
			? {}
			: { updated: updatedAtOf(facts.lastLiveOkAt, today, timeZone) }),
	};
}

/** An epoch-millisecond moment as the household's clock shows it, counted in days back from `today`. */
export function updatedAtOf(at: number, today: IsoDate, timeZone: string): UpdatedAt {
	const moment = momentInZone(new Date(at), timeZone);
	return {
		date: moment.date,
		weekday: weekday(moment.date),
		hour: moment.hour,
		minute: moment.minute,
		daysAgo: daysBetween(moment.date, today),
	};
}
