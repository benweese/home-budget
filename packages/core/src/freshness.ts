/**
 * How fresh the numbers are, for Partner's page. Stale (numbers may be out of date) when any of these holds:
 * reconcile is off, the bank needs a re-login, there's been no successful LIVE reconcile in 36 hours (a dry run
 * doesn't count), or checking's bank-updated date is before the previous business day (so a weekend or a bank
 * holiday never raises a false alarm). The "Updated" line always shows the last live run that worked.
 *
 * A Member's snapshot carries less (`MemberFreshnessFacts`): the last live run's time and one `trouble` flag the
 * server worked out from everything else, so the mode, the login state, the bank's day and the last good pull of any
 * kind stay on the server. Age is still judged on the page from the kept time, so an open page ages correctly.
 */

import { previousBusinessDay } from "./bank-calendar.ts";
import { daysBetween, momentInZone, type IsoDate, type Weekday, weekday } from "./dates.ts";

/** A live run is stale at this age or older. */
export const STALE_AFTER_HOURS = 36;

/** The `reconcile_mode` Setting: write for real, only report, or don't run. */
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

/**
 * What a Member's snapshot knows about the bank pulls: when the last live run worked, and whether the server saw trouble
 * beyond age (reconcile off, the bank needs a login, or the bank's day is too old). No mode, errors or counts.
 */
export interface MemberFreshnessFacts {
	readonly trouble: boolean;
	/** The last successful LIVE reconcile (epoch milliseconds); left out when there's never been one. */
	readonly lastLiveOkAt?: number;
}

/** The facts a snapshot carries: everything for the Admin, the small shape for a Member. */
export type FreshnessInput = FreshnessFacts | MemberFreshnessFacts;

/** Whether a snapshot's freshness is the Member's small shape. */
export function isMemberFreshness(facts: FreshnessInput): facts is MemberFreshnessFacts {
	return "trouble" in facts;
}

/** The Member's small shape from the full facts: all the reasons but age fold into `trouble`. */
export function memberFreshness(
	facts: FreshnessFacts,
	now: Date,
	today: IsoDate,
	timeZone: string,
): MemberFreshnessFacts {
	const trouble = judgeFreshness(facts, now, today, timeZone).reasons.some(
		(reason) => reason === "reconcile off" || reason === "needs re-login" || reason === "bank date too old",
	);
	return { trouble, ...(facts.lastLiveOkAt === undefined ? {} : { lastLiveOkAt: facts.lastLiveOkAt }) };
}

/** One reason the numbers count as out of date. */
export type StaleReason =
	| "bank trouble"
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

/** Whether the numbers can be trusted right now, and as of when. */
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
	facts: FreshnessInput,
	now: Date,
	today: IsoDate,
	timeZone: string,
): Freshness {
	const reasons: StaleReason[] = [];
	if (isMemberFreshness(facts)) {
		if (facts.trouble) reasons.push("bank trouble");
	} else {
		if (facts.mode === "off") reasons.push("reconcile off");
		if (facts.needsReauth) reasons.push("needs re-login");
	}
	if (facts.lastLiveOkAt === undefined) reasons.push("no live reconcile yet");
	else if ((now.getTime() - facts.lastLiveOkAt) / 3_600_000 >= STALE_AFTER_HOURS) {
		reasons.push("live reconcile too old");
	}
	if (!isMemberFreshness(facts) && facts.bankDate !== undefined) {
		if (daysBetween(previousBusinessDay(today), facts.bankDate) < 0) reasons.push("bank date too old");
	}
	const asOfAt = facts.lastLiveOkAt ?? (isMemberFreshness(facts) ? undefined : facts.lastGoodPullAt);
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
