/**
 * The household's rows turned into what core's money rules read: the forecast's input, the mortgage pot's entries
 * and paydays, locked days. Pure (rows in, values out); the money rules themselves stay in `packages/core`.
 */

import {
	bankBalanceOnDay,
	dateInZone,
	postedBalanceToday,
	buildForecast,
	entryMovement,
	familyLoanEntryMove,
	familyLoanDebtOwed,
	debtTagMoves,
	HOUSEHOLD,
	withTagAliases,
	isLockedDay,
	mortgageNoteKind,
	recordBalanceOnDay,
	scheduledDates,
	aliasOwnerOf,
	addDays,
	compareDates,
	OCCURRENCE_MOVE_DAYS,
	lastPostedCents,
	plannedNeedsOf,
	type FlagEntry,
	type Entry,
	type Forecast,
	type ForecastEntry,
	type ForecastInput,
	type DebtTagMove,
	type FamilyLoanMove,
	type TagVocabulary,
	type ForecastRecurring,
	type IsoDate,
	type MortgageKind,
	type MovementRow,
} from "@home-budget/core";
import { coreEntry, type StoredEntry } from "../db/map.ts";
import {
	SETTING_KEYS,
	everyTagAlias,
	householdSettings,
	settingCentsHistory,
	type HouseholdSettings,
} from "../db/settings.ts";
import { ApiError } from "./errors.ts";
import type { Household } from "./load.ts";

/** What an entry is to the mortgage pot: its saved movement kind, else what its note says. */
export function entryMortgageKind(
	entry: Pick<StoredEntry, "note" | "amountCents" | "movementKind">,
	movements: readonly MovementRow[],
	mortgageWords: readonly string[],
): MortgageKind | undefined {
	const movement = entryMovement(entry, movements);
	if (movement === "mortgage borrow") return "borrow";
	if (movement === "mortgage payback") return "payback";
	if (movement !== undefined) return undefined;
	return mortgageNoteKind(entry.note, entry.amountCents, movements, mortgageWords);
}

/** What each entry does to what the household owes the family: the loan's tag, else the money movement rows (MR-137). */
export function familyLoanMovesOf(household: Household): FamilyLoanMove[] {
	const loan = household.familyLoanDebt;
	const tagged =
		loan?.tag === undefined ? undefined : { debtId: loan.id, vocabulary: debtVocabularyOf(household) };
	return household.entries.flatMap((entry) => {
		const move = familyLoanEntryMove(entry, household.movementRows, tagged);
		return move === undefined ? [] : [move];
	});
}

/** Every tag the household has (private and closed envelopes and the other spellings too), with the debts' own. */
function debtVocabularyOf(household: Household): TagVocabulary {
	return withTagAliases(
		{
			envelopes: household.everyEnvelope.map((e) => ({ tag: e.tag, envelopeId: e.id })),
			owners: [
				...household.people.map((p) => ({ tag: p.tag, ownerId: p.id })),
				{ tag: HOUSEHOLD, ownerId: HOUSEHOLD },
			],
			debts: household.debtTags,
		},
		everyTagAlias(household.settingRows),
	).vocabulary;
}

/**
 * What each entry does to the debts that have a tag (MR-485, MR-486). The note is read with every tag the household has (private
 * envelopes and closed ones too, and the other spellings), because a bare tag takes what the other parts leave. Only the line's own
 * note counts, never a person's note on it. Only numbers leave this function: no note, tag or envelope name.
 */
export function debtTagMovesOf(household: Household): DebtTagMove[] {
	if (household.debtTags.length === 0) return [];
	const vocabulary = debtVocabularyOf(household);
	return household.entries.flatMap((entry) => debtTagMoves(entry, vocabulary));
}

/** What is owed to the family on `today`: the family loan debt's balance, then the family loan entries after its day (MR-137); 0 when there is none. */
export function owedToFamilyCents(household: Household, today: IsoDate): number {
	return familyLoanDebtOwed(household.familyLoanDebt, familyLoanMovesOf(household), today) ?? 0;
}

/** The bank's posted checking balance, or a 409 when it hasn't been reported yet. */
export function checkingBalanceCents(household: Household): number {
	const checking = household.accounts.find((a) => a.role === "checking");
	if (checking === undefined || checking.balanceCents === null) {
		throw new ApiError(409, "balance_unknown", "The checking balance hasn't been reported by the bank yet.");
	}
	return checking.balanceCents;
}

/**
 * The bank's posted checking balance at the end of `today`: the stored balance, brought forward from the day the bank
 * reported it (its "as of" day on the household's clock) by the Posted entries dated after it. A fresh balance comes back
 * as it is. A 409 when the bank hasn't reported one yet.
 */
export function checkingOpeningCents(household: Household, today: IsoDate, timeZone: string): number {
	const balance = checkingBalanceCents(household);
	const asOf = household.accounts.find((a) => a.role === "checking")?.asOf;
	const asOfAt = asOf === null || asOf === undefined ? undefined : new Date(asOf);
	// A missing or unreadable moment reads as a fresh balance, never as an error that takes every page down.
	const asOfDay =
		asOfAt === undefined || Number.isNaN(asOfAt.getTime()) ? undefined : dateInZone(asOfAt, timeZone);
	return postedBalanceToday(balance, asOfDay, today, household.entries);
}

/** One stored entry as the forecast and the Insights page read it: the mortgage pot kind, the spend day and a fund's return included. */
export function forecastEntryOf(
	entry: StoredEntry,
	movementRows: readonly MovementRow[],
	mortgageWords: readonly string[],
): ForecastEntry {
	const mortgage = entryMortgageKind(entry, movementRows, mortgageWords);
	return {
		id: entry.id,
		date: entry.date,
		amountCents: entry.amountCents,
		status: entry.status,
		note: entry.note,
		parts: entry.parts,
		...(entry.fundReturn === true ? { fundReturn: true as const } : {}),
		// An entry that names its recurring item but not the schedule's day stands for its own day.
		...(entry.recurringId === undefined
			? {}
			: { recurring: { itemId: entry.recurringId, scheduled: entry.scheduledDate ?? entry.date } }),
		...(mortgage === undefined ? {} : { mortgage }),
		// Where an unposted charge that rolled forward was first spent: it counts in that day's envelope week.
		...(entry.spentOn === undefined ? {} : { spentOn: entry.spentOn }),
	};
}

/** The forecast's entries from the stored household. */
export function forecastEntriesOf(household: Household, settings: HouseholdSettings): ForecastEntry[] {
	return household.entries.map((entry) =>
		forecastEntryOf(entry, household.movementRows, settings.mortgageWords),
	);
}

/** The forecast's recurring items from the stored household. */
export function forecastRecurringOf(
	household: Household,
	settings: HouseholdSettings,
	today?: IsoDate,
): ForecastRecurring[] {
	// What the bank last posted for each variable bill (MR-255): only read for a forecast, which knows today.
	const posted =
		today === undefined || !household.recurring.some((item) => item.kind === "variable bill")
			? []
			: forecastEntriesOf(household, settings).flatMap((entry, i): FlagEntry[] => {
					const row = household.entries.at(i);
					return entry.status === "posted" && entry.amountCents < 0
						? [
								{
									...entry,
									...(row?.merchant === undefined ? {} : { merchant: row.merchant }),
									...(row?.movementKind === undefined ? {} : { movement: true as const }),
								},
							]
						: [];
				});
	return household.recurring.map((item): ForecastRecurring => {
		const lastActual =
			today === undefined || item.kind !== "variable bill"
				? undefined
				: lastPostedCents(item, posted, today, household.recurring);
		// A recurring item has no owner of its own: the alias its name fits gives its usual owner (MR-186).
		const ownerId = aliasOwnerOf(
			item.name,
			item.amountCents,
			household.aliases,
			household.movementRows,
			settings.bankLineWords,
		);
		return {
			id: item.id,
			name: item.name,
			amountCents: item.amountCents,
			schedule: item.schedule,
			...(item.paycheck === undefined ? {} : { paycheck: item.paycheck }),
			...(ownerId === undefined ? {} : { ownerId }),
			kind: item.kind,
			...(lastActual === undefined ? {} : { lastActualCents: lastActual }),
			...(mortgageNoteKind(item.name, item.amountCents, household.movementRows, settings.mortgageWords) ===
			"set-aside"
				? { setAside: true }
				: {}),
		};
	});
}

/** A weekend or holiday shift never moves a date further than this (core's schedule maths), so an override's scheduled day can lie this far before the forecast's look-back. */
const SHIFT_DAYS = 7;

/** The forecast's input from the stored household, as of `today`. */
export function forecastInput(
	household: Household,
	today: IsoDate,
	settings: HouseholdSettings = householdSettings(household.settingRows, today),
): ForecastInput {
	const plannedCosts = plannedNeedsOf(household.plannedCosts);
	return {
		today,
		openingCents: checkingOpeningCents(household, today, settings.timeZone),
		entries: forecastEntriesOf(household, settings),
		recurring: forecastRecurringOf(household, settings, today),
		envelopes: household.envelopes,
		moves: household.moves.map((m) => m.move),
		// The Escrow is the mortgage for one month: the forecast splits it across the paychecks (MR-181).
		mortgageMonthly: settingCentsHistory(household.settingRows, SETTING_KEYS.escrow),
		// A planned date a person changed or skipped on its own (MR-251); only those the forecast can still reach.
		overrides: household.occurrenceOverrides.filter(
			(o) => compareDates(o.scheduled, addDays(today, -(OCCURRENCE_MOVE_DAYS + SHIFT_DAYS))) >= 0,
		),
		// Planned needs with a day (MR-430): money out on their day, like any planned item.
		...(plannedCosts.length === 0 ? {} : { plannedCosts }),
	};
}

/** The cash-flow forecast from the household's rows, as of `today`. */
export function householdForecast(household: Household, today: IsoDate): Forecast {
	return buildForecast(forecastInput(household, today));
}

/** The actual dates mortgage paychecks land on, from two months before `today` to three months after. */
export function mortgagePaydays(household: Household, today: IsoDate): IsoDate[] {
	const dates = new Set<IsoDate>();
	for (const item of household.recurring) {
		if (item.paycheck !== "mortgage paycheck") continue;
		for (const { actual } of scheduledDates(item.schedule, addDays(today, -62), addDays(today, 93))) {
			dates.add(actual);
		}
	}
	return [...dates].sort();
}

/**
 * The days (of those given) that are locked: every entry on the day is locked, and the record's ending balance for
 * the day matches the bank's (today's posted balance, less the bank's posted amounts after the day). Days after today
 * and days with no entries never lock. Bank amounts are the Posted entries the bank brought in or reconcile confirmed, an unlocked one (MR-140) still among them:
 * it is the bank's amount, only open to edit.
 */
export function lockedDays(
	days: readonly IsoDate[],
	entries: readonly StoredEntry[],
	today: IsoDate,
	postedBalanceCents: number,
): Set<IsoDate> {
	const locked = new Set<IsoDate>();
	const bankItems = entries
		.filter((e) => e.status === "posted" && (e.source === "bank" || e.confirmed || e.unlocked === true))
		.map((e) => ({ date: e.date, amountCents: e.amountCents }));
	for (const day of new Set(days)) {
		if (day > today) continue;
		const onDay: Entry[] = entries.filter((e) => e.date === day).map(coreEntry);
		const ending = recordBalanceOnDay(day, today, postedBalanceCents, entries);
		const bank = bankBalanceOnDay(day, today, postedBalanceCents, bankItems);
		if (isLockedDay(onDay, ending, bank)) locked.add(day);
	}
	return locked;
}
