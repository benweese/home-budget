/**
 * Warning flags, put together: `computeFlags` runs every rule over one input and sorts what they raise; `flagsFor` turns that
 * into what one person is sent (the dismissed ones taken out, the names of what is private to someone else withheld, the
 * highest ones kept). The Worker and the demo both call these two and nothing else: there is no flag logic outside this folder.
 */

import { dateInZone, type IsoDate } from "../dates.ts";
import { formatMoment } from "../format.ts";
import { updatedAtOf } from "../freshness.ts";
import { bankAccountFlags } from "./bank-account.ts";
import { bigBillFlags } from "./big-bill.ts";
import { bigChargeFlags } from "./big-charge.ts";
import { canaryHitFlags } from "./canary-hit.ts";
import { closedCardChargeFlags, debtPaymentFlags } from "./debt-alerts.ts";
import { doubleChargeFlags } from "./double-charge.ts";
import { largeDepositFlags } from "./large-deposit.ts";
import { lookLaterFlags } from "./look-later.ts";
import { envelopePaceFlags } from "./envelope-pace.ts";
import { missingBillFlags } from "./missing-bill.ts";
import { newSubscriptionFlags } from "./new-subscription.ts";
import { priceUpFlags } from "./price-up.ts";
import { probablyEndedFlags } from "./probably-ended.ts";
import { compareFlags } from "./shared.ts";
import {
	FLAG_LIMITS,
	type Flag,
	type FlagAsk,
	type FlagOptions,
	type FlagRule,
	type FlagsInput,
	type RawFlag,
} from "./types.ts";

/**
 * Every flag the rules raise for this input, highest severity first, then newest day, then id. Not capped and not
 * filtered: a dismissal is the caller's (the Worker keeps them), and `flagsFor` caps what is shown. Pure: the same input gives the
 * same flags with the same ids, in the same order.
 */
export function computeFlags(input: FlagsInput, options: FlagOptions = {}): RawFlag[] {
	const limits = options.limits ?? FLAG_LIMITS;
	return [
		...bigChargeFlags(input, limits),
		...doubleChargeFlags(input, limits),
		...newSubscriptionFlags(input, limits),
		...missingBillFlags(input, limits),
		...envelopePaceFlags(input, limits),
		...canaryHitFlags(input),
		...lookLaterFlags(input),
		...priceUpFlags(input, limits),
		...largeDepositFlags(input, limits),
		...bigBillFlags(input, limits),
		...probablyEndedFlags(input, limits),
		...bankAccountFlags(input),
		...debtPaymentFlags(input),
		...closedCardChargeFlags(input),
	].sort(compareFlags);
}

/** A flag as one person may see it: the name and the private envelope's id are withheld when it is private to someone else. */
export function flagForViewer(raw: RawFlag, viewerId: string, asked?: FlagAskedBy): Flag {
	const ask: { asked?: FlagAsk } =
		asked === undefined ? {} : { asked: { byName: asked.byName, byYou: asked.byId === viewerId } };
	const hidden = raw.privateOwners.some((owner) => owner !== viewerId);
	const base = {
		id: raw.id,
		rule: raw.rule,
		severity: raw.severity,
		title: raw.title,
		chip: raw.chip,
		amountCents: raw.amountCents,
		date: raw.date,
		facts: raw.facts,
	};
	if (hidden)
		return { ...base, ...ask, reason: raw.masked.reason, subject: raw.masked.subject, hidden: true };
	return {
		...base,
		...ask,
		reason: raw.reason,
		subject: raw.subject,
		...(raw.name === undefined ? {} : { name: raw.name }),
		hidden: false,
	};
}

/** Who asked the admin to update a flag's recurring amount: the person's id (to tell "you" from someone else) and name. */
export interface FlagAskedBy {
	readonly byId: string;
	readonly byName: string;
}

/** What `flagsFor` takes besides the flags. */
export interface FlagsForOptions {
	readonly viewerId: string;
	/** Whether the viewer is the admin: a flag about savings (the large-deposit rule) is sent to the admin only (MR-401). */
	readonly viewerIsAdmin: boolean;
	/** Ids that are dismissed (and not snoozed away or undone): the Worker reads them. */
	readonly dismissed: ReadonlySet<string>;
	/** Flag ids a Member asked the admin to update (MR-282), with who asked. Left out = none. */
	readonly asked?: ReadonlyMap<string, FlagAskedBy>;
	readonly now: Date;
	readonly timeZone: string;
	readonly maxFlags?: number;
}

/** What the Flags widget, the Ledger and the inbox read. Plain JSON: the API returns exactly this. */
export interface FlagsView {
	/** The household's day the flags were worked out for. */
	readonly today: IsoDate;
	/** Shown flags: not dismissed, highest first, at most `maxFlags`. */
	readonly flags: readonly Flag[];
	/** Raised and not dismissed, but past the cap. */
	readonly moreCount: number;
	/** Raised but dismissed. */
	readonly dismissedCount: number;
	/**
	 * The Ledger lines that carry a "look at this later" mark right now, answered or not and past the cap or not: what the Edit form's
	 * button needs to say "Take the mark off". An answer ("It's fine") hides the flag, never the mark. Ids only, no names.
	 */
	readonly markedEntryIds: readonly string[];
	/** "Checked today, 3:00 PM." */
	readonly checkedText: string;
	/** The words for no flags: "Nothing looks off." */
	readonly emptyText: string;
}

/** What is said when no flag is raised. */
export const FLAGS_EMPTY_TEXT = "Nothing looks off.";

/** The rules whose flags only the admin is sent: they speak of savings, or of the bank connections. */
export const ADMIN_ONLY_RULES: ReadonlySet<FlagRule> = new Set<FlagRule>(["large-deposit", "bank-account"]);

/** The flags one person is sent. */
export function flagsFor(raw: readonly RawFlag[], options: FlagsForOptions): FlagsView {
	const max = options.maxFlags ?? FLAG_LIMITS.maxFlags;
	const today = dateInZone(options.now, options.timeZone);
	const seen = raw.filter((flag) => options.viewerIsAdmin || !ADMIN_ONLY_RULES.has(flag.rule));
	// A bill with an open "Probably ended?" question has no "hasn't shown up" flag too (MR-391). Answering the question ("No, it's still
	// going") brings the late-bill flag back, so a bill that goes on being unpaid is never left with no flag at all.
	const askedItems = new Set(
		seen.flatMap((flag) =>
			flag.rule === "probably-ended" &&
			!options.dismissed.has(flag.id) &&
			flag.subject.recurringId !== undefined
				? [flag.subject.recurringId]
				: [],
		),
	);
	const shadowed = (flag: RawFlag): boolean =>
		flag.rule === "missing-bill" &&
		flag.subject.recurringId !== undefined &&
		askedItems.has(flag.subject.recurringId);
	const considered = seen.filter((flag) => !shadowed(flag));
	const open = considered.filter((flag) => !options.dismissed.has(flag.id));
	return {
		today,
		flags: open
			.slice(0, max)
			.map((flag) => flagForViewer(flag, options.viewerId, options.asked?.get(flag.id))),
		moreCount: Math.max(0, open.length - max),
		dismissedCount: considered.length - open.length,
		markedEntryIds: seen
			.filter((flag) => flag.rule === "look-later")
			.flatMap((flag) => flag.subject.entryIds),
		checkedText: `Checked ${formatMoment(updatedAtOf(options.now.getTime(), today, options.timeZone))}.`,
		emptyText: FLAGS_EMPTY_TEXT,
	};
}
