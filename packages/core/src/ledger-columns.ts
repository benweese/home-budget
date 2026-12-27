/**
 * The Lynx Ledger's day columns as the page shows them (MR-107 to MR-109, MR-111, MR-113): each column's tags, what was
 * folded into it, its end-of-day balance with words and tone, In and Out (never Open), its entries with their marks, the
 * day lock and whether a transaction can be added. `ledger-view.ts` puts them together with the header, the danger list and
 * the navigation.
 *
 * Which days a balance exists for: the forecast's 90 days (from today) have the forecast's end-of-day balance; the days
 * before today (the ledger goes back 28) have the record's balance worked back from the bank's balance today, which has no
 * envelope reserves in it; a day past the forecast has entries but no balance ("Not forecast that far yet").
 */

import { bankHolidayName } from "./bank-calendar.ts";
import { dateInZone, daysBetween, weekday, type IsoDate } from "./dates.ts";
import { envelopeNameFor } from "./envelopes.ts";
import type { PickerTag, TagWord } from "./defined-tags.ts";
import { lineTagChips, type LineTagChip } from "./tag-chips.ts";
import {
	bankBalanceOnDay,
	isLocked,
	isLockedDay,
	isUnlocked,
	recordBalanceOnDay,
	type Entry,
	type EntryStatus,
} from "./entries.ts";
import {
	buildForecast,
	FORECAST_DAYS,
	type Forecast,
	type ForecastEntry,
	type ForecastRecurring,
	type PlannedCostLine,
	type RecurringLine,
} from "./forecast.ts";
import { formatDay, signedMoney } from "./format.ts";
import { HOUSEHOLD } from "./owners.ts";
import { partnerHome, type PartnerHome, type PartnerPerson } from "./partner.ts";
import { needsPaymentNote } from "./payment-notes.ts";
import { MORTGAGE_TRANSFER_ID } from "./mortgage-split.ts";
import { entryKindOf, type EntryKind } from "./entry-kind.ts";
import { clampToRange, columnDatesOf, columnRules, ledgerRange, type LedgerRange } from "./ledger-days.ts";
import { orderWithin } from "./ledger-order.ts";
import {
	factsOf,
	isWithheldFrom,
	PRIVATE_DESCRIPTION,
	type LedgerEntryFacts,
	type LedgerSnapshot,
} from "./ledger.ts";

// ---------------------------------------------------------------------------------------------------------------
// Words

/** "Thu Dec 3": a day as the ledger writes it (the weekday and the date, no comma). */
export const shortDay = (date: IsoDate): string => formatDay(date).replace(",", "");

/** The visible word for each status. */
export const STATUS_WORDS: Readonly<Record<EntryStatus, string>> = {
	planned: "Planned",
	charged: "Charged",
	pending: "Pending",
	posted: "Posted",
};

/** The words for a day that has no entries. */
export const EMPTY_DAY_WORDS = "Nothing on this day.";

// ---------------------------------------------------------------------------------------------------------------
// Balances

/** ok = at or above the cushion; under = below the cushion, not below zero (amber); below = below zero (red). */
export type LedgerTone = "ok" | "under" | "below";

/** An end-of-day balance with its words and tone against the cushion. */
export interface LedgerBalance {
	readonly cents: number;
	/** "$1,018.38", "−$136.32" (MR-160: below zero wears the minus, above has no sign). */
	readonly text: string;
	readonly tone: LedgerTone;
	/** "Above the cushion", "At the cushion", "Under the cushion" or "Below zero": words as well as colour. */
	readonly words: string;
	readonly icon: "check" | "alert";
}

/**
 * A balance with its tone (MR-108). Exactly the cushion is NOT under it; zero is under the cushion but not below zero.
 */
export function ledgerBalance(cents: number, cushionCents: number): LedgerBalance {
	const tone: LedgerTone = cents < 0 ? "below" : cents < cushionCents ? "under" : "ok";
	return {
		cents,
		text: signedMoney(cents).text,
		tone,
		words:
			tone === "below"
				? "Below zero"
				: tone === "under"
					? "Under the cushion"
					: cents === cushionCents
						? "At the cushion"
						: "Above the cushion",
		icon: tone === "ok" ? "check" : "alert",
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Entries

/** One line of a day column, already masked for the viewer (MR-113). */
export interface LedgerEntryView {
	/** The entry's id; a recurring occurrence no entry stands for yet has `recurring:<item>:<day>`. */
	readonly id: string;
	/** Made by the forecast from a recurring item: there is no entry row to edit yet. */
	readonly virtual: boolean;
	/** The day the entry sits on (it can differ from its column's key: a folded day). */
	readonly date: IsoDate;
	/** The weekday ("Sat") when the entry's day was folded into the column; none otherwise. */
	readonly foldedTag?: string;
	/** What it was, or "Private transaction" when the description is withheld from this viewer. */
	readonly name: string;
	/** The description is withheld: the viewer isn't the one who made it Private. */
	readonly withheld: boolean;
	readonly direction: "out" | "in";
	/** "Money out" / "Money in", for screen readers. */
	readonly directionWords: string;
	/** Signed cents as stored. */
	readonly amountCents: number;
	/** "−$58.30" for money out, "$3,100.00" for money in (MR-160). */
	readonly amountText: string;
	readonly status: EntryStatus;
	readonly statusWord: string;
	/** Posted and confirmed by the bank: the lock. */
	readonly lock: boolean;
	/** Pending: the clock. */
	readonly clock: boolean;
	/** What a screen reader hears beside the amount: "Locked." or "Pending."; none otherwise. */
	readonly markWords?: string;
	/** Posted by hand and not yet confirmed by the bank: still editable. */
	readonly awaitingBank: boolean;
	/** An admin unlocked it (MR-140): the bank's line, open to edit until it is locked again. */
	readonly unlocked: boolean;
	readonly fromBank: boolean;
	readonly recurring: boolean;
	/**
	 * A planned date of a recurring item with no entry behind it: the one occurrence Edit this one and Skip this one change (MR-251).
	 * `changed` is true when this date was changed on its own; `changedWords` then says what the rule says instead. None on a real
	 * entry, and on the forecast's own mortgage transfers.
	 */
	readonly occurrence?: {
		readonly itemId: string;
		readonly scheduled: IsoDate;
		readonly changed: boolean;
		readonly changedWords?: string;
		/** Set when the amount is the last charge the bank posted for a variable bill, not the rule's (MR-255). */
		readonly lastChargeWords?: string;
	};
	/** What kind of line it is (Bill, Subscription, Income, Transfer, Other), or none when nothing says (MR-195). */
	readonly kind?: EntryKind;
	/** The Private tag (shown to everyone, whoever can read the description). */
	readonly private: boolean;
	/** The envelope(s) it draws on; another person's private envelope reads "Private". None = no envelope. */
	readonly envelope?: string;
	/** Who it belongs to; none for the household (the tag is hidden). */
	readonly owner?: { readonly id: string; readonly name: string };
	/** Who made it, when known. */
	readonly madeBy?: { readonly id: string; readonly name: string };
	/** "Amount changed to the bank's. Was -$62.00." */
	readonly amountChanged?: { readonly previousCents: number; readonly text: string };
	/** "Posted Wed Dec 9": the bank posted it on a different day from the one it sits on; none otherwise. */
	readonly postedNote?: string;
	readonly needsNote: boolean;
	/** The defined tags the line's note carries, as chips under the line (MR-275); none when the note is withheld or has none. */
	readonly tagChips?: readonly LineTagChip[];
	/** A note a person wrote about the line (MR-270); none when there is none or the description is withheld. */
	readonly userNote?: string;
}

/** What every day column is worked from, built once per view. */
export interface LedgerContext {
	readonly snapshot: LedgerSnapshot;
	readonly today: IsoDate;
	readonly home: PartnerHome;
	readonly forecast: Forecast;
	readonly range: LedgerRange;
	readonly viewerId: string;
	readonly recurringById: ReadonlyMap<string, ForecastRecurring>;
	/** The defined tag list the chips are read with (MR-275); empty = no chips. */
	readonly definedTags: readonly PickerTag[];
	/** The words that already mean something in a note (envelope and fund tags), which a chip never takes over. */
	readonly tagWords: readonly TagWord[];
}

/** Computes the forecast and ranges that the columns share. */
export function ledgerContext(
	snapshot: LedgerSnapshot,
	now: Date,
	definedTags: readonly PickerTag[] = [],
): LedgerContext {
	const home = partnerHome(snapshot, now);
	const today = dateInZone(now, snapshot.timeZone);
	return {
		snapshot,
		today,
		home,
		forecast: buildForecast({ ...snapshot.ledger, today }),
		range: ledgerRange(columnRules(today, snapshot.ledger.entries)),
		viewerId: snapshot.viewerId,
		recurringById: new Map(snapshot.ledger.recurring.map((r) => [r.id, r])),
		definedTags,
		tagWords: snapshot.ledger.envelopes.map((e): TagWord => ({
			tag: e.tag,
			kind: e.kind === "fund" ? "fund" : "envelope",
		})),
	};
}

const personOf = (
	people: readonly PartnerPerson[],
	id: string | undefined,
): { readonly id: string; readonly name: string } | undefined => {
	if (id === undefined || id === HOUSEHOLD) return undefined;
	const found = people.find((p) => p.id === id);
	return found === undefined ? undefined : { id: found.id, name: found.name };
};

function envelopeWords(ctx: LedgerContext, entry: ForecastEntry): string | undefined {
	const names = [
		...new Set(
			entry.parts.map((part) => {
				const envelope = ctx.snapshot.ledger.envelopes.find((e) => e.id === part.envelopeId);
				return envelope === undefined ? "Private" : (envelopeNameFor(envelope, ctx.viewerId) ?? "Private");
			}),
		),
	];
	return names.length === 0 ? undefined : names.join(" + ");
}

const signed = (cents: number): string => signedMoney(cents).text;

/** Words a stored entry as a line of the column `key`, withholding what this viewer may not read. */
export function entryView(
	ctx: LedgerContext,
	entry: ForecastEntry,
	facts: LedgerEntryFacts,
	key: IsoDate,
): LedgerEntryView {
	const { people } = ctx.snapshot;
	const withheld = isWithheldFrom(facts, ctx.viewerId);
	const lock = isLocked(entryOf(entry, facts));
	const unlocked = isUnlocked(entryOf(entry, facts));
	const clock = entry.status === "pending";
	const out = entry.amountCents < 0;
	const owner = personOf(people, facts.ownerId);
	const madeBy = personOf(
		people,
		facts.createdBy ?? ctx.snapshot.added?.find((a) => a.entryId === entry.id)?.addedBy,
	);
	const envelope = envelopeWords(ctx, entry);
	const tagChips = withheld ? [] : lineTagChips(entry.note, ctx.definedTags, ctx.tagWords);
	const kind = entryKindOf({
		recurringKind:
			entry.recurring === undefined ? undefined : ctx.recurringById.get(entry.recurring.itemId)?.kind,
		movement: facts.movement === true,
		amountCents: entry.amountCents,
	});
	return {
		id: entry.id,
		virtual: false,
		date: entry.date,
		...(entry.date === key ? {} : { foldedTag: shortDay(entry.date).slice(0, 3) }),
		name: withheld ? PRIVATE_DESCRIPTION : entry.note,
		withheld,
		direction: out ? "out" : "in",
		directionWords: out ? "Money out" : "Money in",
		amountCents: entry.amountCents,
		amountText: signed(entry.amountCents),
		status: entry.status,
		statusWord: STATUS_WORDS[entry.status],
		lock,
		clock,
		...(lock ? { markWords: "Locked." } : clock ? { markWords: "Pending." } : {}),
		awaitingBank: entry.status === "posted" && !facts.confirmed && !unlocked,
		unlocked,
		fromBank: facts.source === "bank",
		recurring: entry.recurring !== undefined,
		// Another person's Private transaction says nothing about what it is, so no kind either (MR-113).
		...(kind === undefined || withheld ? {} : { kind }),
		private: facts.privateBy !== undefined,
		...(envelope === undefined ? {} : { envelope }),
		...(owner === undefined ? {} : { owner }),
		...(madeBy === undefined ? {} : { madeBy }),
		...(facts.previousAmountCents === undefined
			? {}
			: {
					amountChanged: {
						previousCents: facts.previousAmountCents,
						text: `Amount changed to the bank's. Was ${signedMoney(facts.previousAmountCents).text}.`,
					},
				}),
		...(facts.source !== "bank" ||
		facts.postedOn === undefined ||
		facts.postedOn === entry.date ||
		facts.postedOn === key
			? {}
			: { postedNote: `Posted ${shortDay(facts.postedOn)}` }),
		// A withheld description says nothing, so neither does a "needs a note" born of it.
		needsNote: !withheld && needsPaymentNote(entry.note),
		...(tagChips.length === 0 ? {} : { tagChips }),
		...(withheld || facts.userNote === undefined || facts.userNote === ""
			? {}
			: { userNote: facts.userNote }),
	};
}

/** A forecast line for a recurring occurrence no entry stands for: shown as a Planned entry, with no row behind it. */
function recurringView(
	ctx: LedgerContext,
	line: RecurringLine,
	date: IsoDate,
	key: IsoDate,
): LedgerEntryView {
	const out = line.amountCents < 0;
	// The kind of the item that makes the line; the mortgage transfers the forecast makes have no item of their own, so they read as a transfer.
	const kind = entryKindOf({
		recurringKind: ctx.recurringById.get(line.itemId)?.kind,
		movement: line.itemId === MORTGAGE_TRANSFER_ID,
		amountCents: line.amountCents,
	});
	const owner = personOf(ctx.snapshot.people, line.ownerId);
	return {
		id: `recurring:${line.itemId}:${line.scheduled}`,
		virtual: true,
		date,
		...(date === key ? {} : { foldedTag: shortDay(date).slice(0, 3) }),
		name: line.name,
		withheld: false,
		direction: out ? "out" : "in",
		directionWords: out ? "Money out" : "Money in",
		amountCents: line.amountCents,
		amountText: signed(line.amountCents),
		status: "planned",
		statusWord: STATUS_WORDS.planned,
		lock: false,
		clock: false,
		awaitingBank: false,
		unlocked: false,
		fromBank: false,
		recurring: true,
		...(line.itemId === MORTGAGE_TRANSFER_ID
			? {}
			: {
					occurrence: {
						itemId: line.itemId,
						scheduled: line.scheduled,
						changed: line.rule !== undefined,
						...(line.rule === undefined ? {} : { changedWords: changedWords(line, line.rule, date) }),
						...(line.lastCharge === undefined
							? {}
							: {
									lastChargeWords: `Planned at the last charge. The schedule says ${signed(line.lastCharge.ruleCents)}.`,
								}),
					},
				}),
		...(kind === undefined ? {} : { kind }),
		private: false,
		...(owner === undefined ? {} : { owner }),
		needsNote: false,
	};
}

/** A planned need (MR-430): shown as a Planned money-out line, with no row behind it and nothing to edit here (the Planned costs page changes it). */
function plannedCostView(line: PlannedCostLine, date: IsoDate, key: IsoDate): LedgerEntryView {
	return {
		id: `planned-cost:${line.plannedId}`,
		virtual: true,
		date,
		...(date === key ? {} : { foldedTag: shortDay(date).slice(0, 3) }),
		name: line.name,
		withheld: false,
		direction: "out",
		directionWords: "Money out",
		amountCents: line.amountCents,
		amountText: signed(line.amountCents),
		status: "planned",
		statusWord: STATUS_WORDS.planned,
		lock: false,
		clock: false,
		awaitingBank: false,
		unlocked: false,
		fromBank: false,
		recurring: false,
		private: false,
		needsNote: false,
	};
}

/** What a date changed on its own says it differs by: "Changed for this date only. Usually \u2212$120.00." */
function changedWords(line: RecurringLine, rule: NonNullable<RecurringLine["rule"]>, date: IsoDate): string {
	const parts = [
		...(line.amountCents === rule.amountCents ? [] : [`Usually ${signed(rule.amountCents)}`]),
		...(line.name === rule.name ? [] : [`Usually called ${rule.name}`]),
		...(rule.actual === date ? [] : [`Usually on ${shortDay(rule.actual)}`]),
	];
	return `Changed for this date only.${parts.length === 0 ? "" : ` ${parts.join(". ")}.`}`;
}

/** An entry as the entry rules read it. */
export const entryOf = (entry: ForecastEntry, facts: LedgerEntryFacts): Entry => ({
	date: entry.date,
	amountCents: entry.amountCents,
	status: entry.status,
	source: facts.source,
	confirmed: facts.confirmed,
	...(facts.unlocked === true ? { unlocked: true as const } : {}),
});

// ---------------------------------------------------------------------------------------------------------------
// Day columns

/** The kinds of tag a day column can wear. */
export type LedgerTagKind = "today" | "locked" | "weekend" | "payday" | "holiday";

/** A tag on a day column, in words. */
export interface LedgerTag {
	readonly kind: LedgerTagKind;
	readonly text: string;
}

/** A planned date a person skipped (MR-251): it counts nothing, and can be put back. */
export interface LedgerSkippedView {
	/** `skipped:<item>:<day>`. */
	readonly id: string;
	readonly itemId: string;
	readonly scheduled: IsoDate;
	/** The day it would have fallen on. */
	readonly date: IsoDate;
	readonly name: string;
	/** What it would have been: "\u2212$120.00". */
	readonly amountText: string;
	/** "Skipped for Fri Dec 4 only. The rest of the schedule is unchanged." */
	readonly words: string;
}

/** Everything one day column shows (MR-107 to MR-109, MR-111). */
export interface LedgerDay {
	/** The column's last day: a business day, or a closed day that has a column of its own. */
	readonly key: IsoDate;
	/** Every day the column holds (closed days folded in, then the key). */
	readonly dates: readonly IsoDate[];
	/** "Mon Nov 30": the heading. */
	readonly heading: string;
	readonly weekdayText: string;
	/** "Nov 30". */
	readonly dateText: string;
	readonly isToday: boolean;
	/** Today, Day posted and locked, Weekend folded in, Payday, and the holiday's name, in that order. */
	readonly tags: readonly LedgerTag[];
	/** "Includes Sat Nov 28 and Sun Nov 29. The bank posts these on Mon." None when nothing was folded in. */
	readonly foldNote?: string;
	/** Every entry on the column is Posted and confirmed (and the day has no recurring or reserve lines): see MR-111. */
	readonly locked: boolean;
	/** The end-of-day balance of the column's last day; none past the forecast. */
	readonly end?: LedgerBalance;
	/** What stands in for the balance: "End of day $1,018.38. Above the cushion." or the reason there is none. */
	readonly endWords: string;
	/** The bar on the column: amber for a day under the cushion, red for one below zero (any day the column holds). */
	readonly bar: LedgerTone;
	/** When a folded day dips lower than the end of day: "Sat Dec 12 dips to $120.00 (under the cushion)." */
	readonly dipNote?: string;
	/** In is the money in on the column, Out the money out (positive). Open is never in these. */
	readonly totals: {
		readonly inCents: number;
		readonly inText: string;
		readonly outCents: number;
		readonly outText: string;
	};
	readonly entries: readonly LedgerEntryView[];
	/**
	 * What the envelopes hold back on the column's days (the weekly reserves land on a Friday): money that is in the day's
	 * balance but is no line, so In and Out leave it out. Shown beside them so "start of day, less out, less held" adds up.
	 * Positive; zero when nothing is held.
	 */
	readonly heldCents: number;
	/** Planned dates of recurring items a person skipped on this column (MR-251), none when nothing was. */
	readonly skipped: readonly LedgerSkippedView[];
	/**
	 * The day's own order (MR-155). `ids` are the lines that have a row, in the order they are drawn (the order a reorder
	 * request names as what it was shown); `movable` are the ones a person can pick up (not another person's Private line); `available` is
	 * true when there are two or more of those to put in order; `custom` is true when the household has put the day in an order
	 * ("Back to the usual order" is offered then).
	 */
	readonly order: {
		readonly ids: readonly string[];
		readonly movable: readonly string[];
		readonly available: boolean;
		readonly custom: boolean;
	};
	/** "Nothing on this day." when there are no entries; "" otherwise. */
	readonly emptyText: string;
	readonly add: {
		readonly available: boolean;
		/** "Add a transaction". */
		readonly label: string;
		/** " on Mon Nov 30": for a screen reader, after the label. */
		readonly hiddenSuffix: string;
		/** The day the form opens with: the key (held inside the ledger's days). */
		readonly defaultDate: IsoDate;
		/** Why there is no button: the day is posted and locked, or past the ledger's days. */
		readonly reason?: string;
	};
	/** What the live region says when focus moves here: "Mon Nov 30. End of day $1,018.38. Above the cushion." */
	readonly announcement: string;
}

/**
 * The bank's end-of-day balance a locked day must match (MR-111): today's posted balance (the snapshot's `openingCents`)
 * less the bank's own posted amounts dated after the day, up to today. Bank amounts are the Posted entries the bank brought in
 * or that reconcile confirmed, an unlocked one (MR-140) still among them (the same set the Worker's own day lock uses). A day after today has no bank balance yet, so
 * it has none here and never locks.
 */
function bankBalanceForDayLock(ctx: LedgerContext, day: IsoDate): number | undefined {
	if (daysBetween(ctx.today, day) > 0) return undefined;
	const { openingCents, entries } = ctx.snapshot.ledger;
	const bankItems = entries.filter((e) => {
		const facts = factsOf(ctx.snapshot, e.id);
		return e.status === "posted" && (facts.source === "bank" || facts.confirmed || facts.unlocked === true);
	});
	return bankBalanceOnDay(day, ctx.today, openingCents, bankItems);
}

/** The balance at the end of `date`: the forecast's, the record's before today, none past the forecast. */
export function balanceOn(ctx: LedgerContext, date: IsoDate): number | undefined {
	const i = daysBetween(ctx.today, date);
	if (i >= FORECAST_DAYS) return undefined;
	if (i >= 0) return ctx.forecast.days.at(i)?.endingCents;
	const { openingCents, entries } = ctx.snapshot.ledger;
	return recordBalanceOnDay(date, ctx.today, openingCents, entries);
}

const listDays = (days: readonly IsoDate[]): string => {
	const names = days.map(shortDay);
	return names.length === 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
};

/** Builds the column that `key` closes, folded days included. */
export function ledgerColumn(ctx: LedgerContext, key: IsoDate): LedgerDay {
	const { snapshot, today, forecast, range } = ctx;
	const dates = columnDatesOf(key, range.rules);
	const folded = dates.filter((d) => d !== key);
	const isToday = dates.includes(today);

	const realEntries = snapshot.ledger.entries.filter((e) => dates.includes(e.date));
	const factsFor = (e: ForecastEntry): LedgerEntryFacts => factsOf(snapshot, e.id);
	const days = dates.flatMap((d) => {
		const i = daysBetween(today, d);
		return i >= 0 && i < FORECAST_DAYS ? [forecast.days.at(i)].flatMap((x) => x ?? []) : [];
	});
	const lines = days.flatMap((day) => day.lines.map((line) => ({ day, line })));
	const virtual = lines.flatMap(({ day, line }) =>
		line.kind === "recurring" ? [{ date: day.date, line }] : [],
	);
	const planned = lines.flatMap(({ day, line }) =>
		line.kind === "planned-cost" ? [{ date: day.date, line }] : [],
	);
	const hasReserve = lines.some(({ line }) => line.kind === "reserve");
	const heldCents = lines.reduce(
		(sum, { line }) => (line.kind === "reserve" ? sum - line.amountCents : sum),
		0,
	);
	const skipped = forecast.skipped
		.filter((s) => dates.includes(s.actual))
		.map((s): LedgerSkippedView => ({
			id: `skipped:${s.itemId}:${s.scheduled}`,
			itemId: s.itemId,
			scheduled: s.scheduled,
			date: s.actual,
			name: s.name,
			amountText: signed(s.amountCents),
			words: `Skipped for ${shortDay(s.actual)} only. The rest of the schedule is unchanged.`,
		}));

	// The usual order: the day, money in first, then as stored. The household's own order (MR-155) goes over it.
	const usual = [
		...realEntries.map((e) => entryView(ctx, e, factsFor(e), key)),
		...virtual.map(({ date, line }) => recurringView(ctx, line, date, key)),
		...planned.map(({ date, line }) => plannedCostView(line, date, key)),
	]
		.map((view, order) => ({ view, order }))
		.sort(
			(a, b) =>
				daysBetween(b.view.date, a.view.date) ||
				Number(b.view.amountCents > 0) - Number(a.view.amountCents > 0) ||
				a.order - b.order,
		)
		.map((x) => x.view);
	const placeOf = new Map(realEntries.map((e) => [e.id, factsFor(e).sortOrder]));
	const views = orderWithin(usual, (view) => placeOf.get(view.id));
	const real = views.filter((v) => !v.virtual);
	const movable = real.filter((v) => !v.withheld).map((v) => v.id);

	const inCents = views.reduce((sum, v) => sum + Math.max(v.amountCents, 0), 0);
	const outCents = views.reduce((sum, v) => sum + Math.max(-v.amountCents, 0), 0);

	const endCents = balanceOn(ctx, key);
	const cushion = snapshot.cushionCents;
	const end = endCents === undefined ? undefined : ledgerBalance(endCents, cushion);
	const bankCents = bankBalanceForDayLock(ctx, key);
	const locked =
		endCents !== undefined &&
		bankCents !== undefined &&
		virtual.length === 0 &&
		planned.length === 0 &&
		!hasReserve &&
		isLockedDay(
			realEntries.map((e) => entryOf(e, factsFor(e))),
			endCents,
			bankCents,
		);

	// The worst balance any day of the column ends with: a folded day can dip lower than the end of day.
	const low = dates
		.flatMap((d) => {
			const cents = balanceOn(ctx, d);
			return cents === undefined ? [] : [{ date: d, cents }];
		})
		.reduce<{ date: IsoDate; cents: number } | undefined>(
			(worst, day) => (worst === undefined || day.cents < worst.cents ? day : worst),
			undefined,
		);
	const lowBalance = low === undefined ? undefined : ledgerBalance(low.cents, cushion);
	const bar: LedgerTone = lowBalance?.tone ?? "ok";
	const dip =
		low !== undefined && lowBalance !== undefined && end !== undefined && low.cents < end.cents
			? lowBalance
			: undefined;

	const holidays = [...new Set(folded.flatMap((d) => bankHolidayName(d) ?? []))];
	const payday =
		days.some((d) => d.flags.payday) ||
		realEntries.some((e) => {
			const item = e.recurring === undefined ? undefined : ctx.recurringById.get(e.recurring.itemId);
			return item?.paycheck !== undefined && e.amountCents > 0;
		});
	const tags: LedgerTag[] = [
		...(isToday ? [{ kind: "today" as const, text: "Today" }] : []),
		...(locked ? [{ kind: "locked" as const, text: "Day posted and locked" }] : []),
		...(folded.some((d) => [0, 6].includes(weekday(d)))
			? [{ kind: "weekend" as const, text: "Weekend folded in" }]
			: []),
		...(payday ? [{ kind: "payday" as const, text: "Payday" }] : []),
		...holidays.map((text) => ({ kind: "holiday" as const, text })),
	];

	const heading = shortDay(key);
	const endWords =
		end === undefined ? "Not forecast that far ahead yet." : `End of day ${end.text}. ${end.words}.`;
	const defaultDate = clampToRange(key, range);
	const reason = locked ? `${heading} is posted and locked, so nothing can be added to it.` : undefined;
	return {
		key,
		dates,
		heading,
		weekdayText: heading.slice(0, 3),
		dateText: heading.slice(4),
		isToday,
		tags,
		...(folded.length === 0
			? {}
			: {
					foldNote: `Includes ${listDays(folded)}. The bank posts ${folded.length === 1 ? "it" : "these"} on ${heading.slice(0, 3)}.`,
				}),
		locked,
		...(end === undefined ? {} : { end }),
		endWords,
		bar,
		...(dip === undefined || low === undefined
			? {}
			: { dipNote: `${shortDay(low.date)} dips to ${dip.text} (${dip.words.toLowerCase()}).` }),
		totals: { inCents, inText: signedMoney(inCents).text, outCents, outText: signedMoney(-outCents).text },
		entries: views,
		heldCents,
		skipped,
		order: {
			ids: real.map((v) => v.id),
			movable,
			available: movable.length >= 2,
			custom: real.some((v) => placeOf.get(v.id) !== undefined),
		},
		emptyText: views.length === 0 ? EMPTY_DAY_WORDS : "",
		add: {
			available: !locked,
			label: "Add a transaction",
			hiddenSuffix: ` on ${heading}`,
			defaultDate,
			...(reason === undefined ? {} : { reason }),
		},
		announcement: `${heading}. ${endWords}`,
	};
}
