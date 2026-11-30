/**
 * The shapes the read routes answer with, and the pure functions that build them from the household and the
 * request's clock and viewer. Everything here is plain JSON: integer cents, `YYYY-MM-DD` days, ISO moments, `null`
 * for "none". Who may see what is decided here (a private envelope's name, the trust balance) and by the route
 * guards (Admin-only routes); locks are computed from core, never stored.
 */

import {
	envelopeNameFor,
	envelopeReserve,
	envelopeSummary,
	isLocked,
	isOpenOn,
	lockWindow,
	mortgagePot,
	nextPayday,
	scariestDay,
	type AccountRole,
	type Envelope,
	type EnvelopeSummary,
	type Forecast,
	type IsoDate,
} from "@home-budget/core";
import type { StoredEntry } from "../db/map.ts";
import { householdSettings, type HouseholdSettings } from "../db/settings.ts";
import type { Clock, Viewer } from "./env.ts";
import type { Household } from "./load.ts";
import { lockedDays, mortgagePaydays } from "./model.ts";
import { inNeedsNoteWindow, needsNote } from "./needs-note.ts";

/** What a private envelope's name reads as to everyone but its creator. */
export const PRIVATE_NAME = "Private";

// ---------------------------------------------------------------------------------------------------------------
// Entries

export interface EntryPartView {
	readonly envelopeId: string;
	/** `Private` when the envelope is private and the viewer didn't create it; null when the envelope is archived. */
	readonly envelopeName: string | null;
	readonly cents: number;
}

export interface EntryView {
	readonly id: string;
	readonly date: IsoDate;
	/** Integer cents, negative = money out. */
	readonly amountCents: number;
	/** Amount changed: what it was before the bank's amount. */
	readonly previousAmountCents: number | null;
	readonly amountChanged: boolean;
	readonly expectedFinalCents: number | null;
	readonly status: StoredEntry["status"];
	readonly source: StoredEntry["source"];
	/** Reconcile matched this Posted entry. */
	readonly confirmed: boolean;
	/** Computed: Posted and confirmed. Never stored. */
	readonly locked: boolean;
	/** Computed: the whole day is locked (every entry locked and the day's balance matches the bank's). */
	readonly dayLocked: boolean;
	readonly note: string;
	readonly needsNote: boolean;
	/** A person id or `household`. */
	readonly owner: string;
	readonly merchant: string | null;
	readonly movementKind: string | null;
	readonly recurringId: string | null;
	readonly scheduledDate: IsoDate | null;
	readonly createdBy: string | null;
	readonly parts: EntryPartView[];
}

export interface EntryFilters {
	readonly from: IsoDate;
	readonly to: IsoDate;
	readonly status?: readonly StoredEntry["status"][] | undefined;
	readonly source?: StoredEntry["source"] | undefined;
	readonly needsNote?: boolean | undefined;
	readonly owner?: string | undefined;
}

// The same tag shape as core's note tags: `#name`, optionally `:amount`, not inside a word.
// eslint-disable-next-line security/detect-unsafe-regex -- no nested repetition; runs on one short note
const NOTE_TAG = /(^|[^\w#])#([a-z][a-z_-]*)(:[^\s#]*)?(?!\w)/gi;
const normalizeTag = (name: string): string => name.toLowerCase().replace(/[_-]/g, "");

/** What a hidden envelope's tag reads as in a note. */
export const PRIVATE_TAG = "#private";

/**
 * A note as the viewer may read it: a private envelope's `#tag` (which spells its name) becomes `#private` for
 * everyone but its creator, with any `:amount` kept. Other tags and words are left alone.
 */
export function noteMasker(household: Household, viewer: Viewer): (note: string) => string {
	const hidden = new Set(
		household.envelopes
			.filter((e) => envelopeNameFor(e, viewer.id) === undefined)
			.map((e) => normalizeTag(e.tag)),
	);
	if (hidden.size === 0) return (note) => note;
	return (note) =>
		note.replace(NOTE_TAG, (whole, before: string, name: string, amount: string | undefined) =>
			hidden.has(normalizeTag(name)) ? `${before}${PRIVATE_TAG}${amount ?? ""}` : whole,
		);
}

const envelopeIndex = (household: Household): Map<string, Envelope> =>
	new Map(household.envelopes.map((e) => [e.id, e]));

export function envelopeNameForViewer(envelope: Envelope, viewer: Viewer): string {
	return envelopeNameFor(envelope, viewer.id) ?? PRIVATE_NAME;
}

export function entryViews(
	household: Household,
	clock: Clock,
	viewer: Viewer,
	entries: readonly StoredEntry[],
): EntryView[] {
	const envelopes = envelopeIndex(household);
	const mask = noteMasker(household, viewer);
	const checking = household.accounts.find((a) => a.role === "checking");
	const locked =
		checking?.balanceCents == null
			? new Set<IsoDate>()
			: lockedDays(
					entries.map((e) => e.date),
					household.entries,
					clock.today,
					checking.balanceCents,
				);
	return entries.map((entry) => ({
		id: entry.id,
		date: entry.date,
		amountCents: entry.amountCents,
		previousAmountCents: entry.previousAmountCents ?? null,
		amountChanged: entry.previousAmountCents !== undefined,
		expectedFinalCents: entry.expectedFinalCents ?? null,
		status: entry.status,
		source: entry.source,
		confirmed: entry.confirmed,
		locked: isLocked(entry),
		dayLocked: locked.has(entry.date),
		note: mask(entry.note),
		needsNote: needsNote(entry.note),
		owner: entry.owner,
		merchant: entry.merchant ?? null,
		movementKind: entry.movementKind ?? null,
		recurringId: entry.recurringId ?? null,
		scheduledDate: entry.scheduledDate ?? null,
		createdBy: entry.createdBy ?? null,
		parts: entry.parts.map((part) => {
			const envelope = envelopes.get(part.envelopeId);
			return {
				envelopeId: part.envelopeId,
				envelopeName: envelope === undefined ? null : envelopeNameForViewer(envelope, viewer),
				cents: part.cents,
			};
		}),
	}));
}

/** The entries in a date range that pass the filters, in date order. */
export function filterEntries(household: Household, filters: EntryFilters): StoredEntry[] {
	return household.entries.filter(
		(e) =>
			e.date >= filters.from &&
			e.date <= filters.to &&
			(filters.status === undefined || filters.status.includes(e.status)) &&
			(filters.source === undefined || e.source === filters.source) &&
			(filters.needsNote === undefined || needsNote(e.note) === filters.needsNote) &&
			(filters.owner === undefined || e.owner === filters.owner),
	);
}

/** Entries that need a note: Venmo / Zelle with nothing else, in the last 45 days. */
export function needsNoteEntries(household: Household, today: IsoDate): StoredEntry[] {
	return household.entries.filter((e) => needsNote(e.note) && inNeedsNoteWindow(e.date, today));
}

// ---------------------------------------------------------------------------------------------------------------
// Envelopes

export interface EnvelopeView {
	readonly id: string;
	/** `Private` for someone else's private envelope. */
	readonly name: string;
	/** The tag that assigns an entry; hidden (null) with a private envelope's name. */
	readonly tag: string | null;
	readonly kind: Envelope["kind"];
	readonly cadence: "weekly" | "custom";
	readonly private: boolean;
	/** The viewer created it. */
	readonly mine: boolean;
	readonly builtIn: boolean;
	readonly closedOn: IsoDate | null;
	readonly period: { readonly start: IsoDate; readonly end: IsoDate };
	/** What's in force for the period; null when nothing is. */
	readonly budgetCents: number | null;
	readonly spentCents: number;
	readonly movedCents: number;
	readonly leftCents: number | null;
	readonly over: boolean;
	/** What the forecast holds back for the period, computed. */
	readonly reserveCents: number;
}

export interface MoveView {
	readonly id: string;
	readonly periodStart: IsoDate;
	readonly fromEnvelopeId: string;
	readonly fromName: string;
	readonly toEnvelopeId: string;
	readonly toName: string;
	readonly cents: number;
	readonly by: string;
	readonly madeOn: IsoDate;
}

export interface EnvelopesResponse {
	/** The day the periods are for. */
	readonly date: IsoDate;
	readonly today: IsoDate;
	readonly envelopes: EnvelopeView[];
	readonly moves: MoveView[];
}

function envelopeView(
	envelope: Envelope,
	summary: EnvelopeSummary,
	viewer: Viewer,
	today: IsoDate,
): EnvelopeView {
	const hidden = envelopeNameFor(envelope, viewer.id) === undefined;
	return {
		id: envelope.id,
		name: envelopeNameForViewer(envelope, viewer),
		tag: hidden ? null : envelope.tag,
		kind: envelope.kind,
		cadence: envelope.cadence.kind,
		private: envelope.private,
		mine: envelope.createdBy === viewer.id,
		builtIn: envelope.builtIn,
		closedOn: envelope.closedOn ?? null,
		period: summary.period,
		budgetCents: summary.budget ?? null,
		spentCents: summary.spent,
		movedCents: summary.moved,
		leftCents: summary.left ?? null,
		over: summary.over,
		reserveCents: envelopeReserve(envelope, summary, today),
	};
}

/** Every envelope with a period holding `date` (closed ones only when asked), with the period's moves. */
export function envelopesResponse(
	household: Household,
	clock: Clock,
	viewer: Viewer,
	date: IsoDate,
	includeClosed: boolean,
): EnvelopesResponse {
	const { today } = clock;
	const envelopes: EnvelopeView[] = [];
	for (const envelope of household.envelopes) {
		if (!includeClosed && !isOpenOn(envelope, date)) continue;
		const summary = envelopeSummary(
			envelope,
			date,
			today,
			household.entries,
			household.moves.map((m) => m.move),
			household.envelopes,
		);
		if (summary !== undefined) envelopes.push(envelopeView(envelope, summary, viewer, today));
	}
	const starts = new Set(envelopes.map((e) => e.period.start));
	const byId = envelopeIndex(household);
	const nameOf = (id: string): string => {
		const envelope = byId.get(id);
		return envelope === undefined ? id : envelopeNameForViewer(envelope, viewer);
	};
	return {
		date,
		today,
		envelopes,
		moves: household.moves
			.filter(({ move }) => starts.has(move.periodStart) && move.madeOn <= today)
			.map(({ id, move }) => ({
				id,
				periodStart: move.periodStart,
				fromEnvelopeId: move.from,
				fromName: nameOf(move.from),
				toEnvelopeId: move.to,
				toName: nameOf(move.to),
				cents: move.cents,
				by: move.by,
				madeOn: move.madeOn,
			})),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Balances, mortgage, forecast

export interface AccountBalanceView {
	readonly role: AccountRole;
	readonly balanceCents: number | null;
	readonly availableCents: number | null;
	/** When the bank reported them (ISO moment). */
	readonly asOf: string | null;
}

export interface BalancesResponse {
	readonly today: IsoDate;
	/** Checking and savings for everyone; the trust only for an Admin (a Member sees it as the mortgage pot). */
	readonly accounts: AccountBalanceView[];
	readonly owedToFamilyCents: number;
}

export function balancesResponse(
	household: Household,
	clock: Clock,
	viewer: Viewer,
	settings: HouseholdSettings,
): BalancesResponse {
	return {
		today: clock.today,
		accounts: household.accounts
			.filter((a) => a.role !== "trust" || viewer.role === "admin")
			.map((a) => ({
				role: a.role,
				balanceCents: a.balanceCents,
				availableCents: a.availableCents,
				asOf: a.asOf,
			})),
		owedToFamilyCents: settings.familyLoanOwedCents,
	};
}

export interface MortgageResponse {
	readonly today: IsoDate;
	/** Set-asides − borrows + paybacks this calendar month: never the trust balance. */
	readonly potCents: number;
	/** The pot's target (the `escrow` setting). */
	readonly escrowCents: number;
	readonly lock: {
		readonly locked: boolean;
		readonly from: IsoDate | null;
		readonly to: IsoDate | null;
	};
}

export function mortgageResponse(
	household: Household,
	clock: Clock,
	forecast: Forecast,
	settings: HouseholdSettings,
): MortgageResponse {
	const window = lockWindow(clock.today, mortgagePaydays(household, clock.today));
	return {
		today: clock.today,
		potCents: mortgagePot(forecast.mortgage.entries, clock.today, forecast.mortgage.shifts),
		escrowCents: settings.escrowCents,
		lock: { locked: window.locked, from: window.from ?? null, to: window.to ?? null },
	};
}

export interface ForecastLineView {
	readonly kind: "entry" | "recurring" | "reserve";
	/** The entry's id, the recurring item's id or the envelope's id. */
	readonly refId: string;
	/** An entry's note or a recurring item's name; null for a reserve. */
	readonly label: string | null;
	readonly amountCents: number;
	readonly status: StoredEntry["status"] | null;
	readonly pastDue: boolean;
	readonly paycheck: "paycheck" | "mortgage paycheck" | null;
}

export interface ForecastDayView {
	readonly date: IsoDate;
	readonly endingCents: number;
	readonly changeCents: number;
	readonly flags: {
		readonly today: boolean;
		readonly payday: boolean;
		readonly mortgagePayday: boolean;
		readonly weekend: boolean;
		readonly holiday: string | null;
	};
	readonly lines: ForecastLineView[];
}

export interface ForecastResponse {
	readonly today: IsoDate;
	readonly last: IsoDate;
	readonly openingCents: number;
	readonly cushionCents: number;
	readonly days: ForecastDayView[];
	readonly scariestDay: { readonly date: IsoDate; readonly cents: number };
	/** The first payday after today and what the day's paychecks add up to; null when none is coming. */
	readonly nextPayday: { readonly date: IsoDate; readonly cents: number } | null;
}

export function forecastResponse(
	forecast: Forecast,
	settings: HouseholdSettings,
	days: number,
	mask: (note: string) => string,
): ForecastResponse {
	const lowest = scariestDay(forecast);
	const next = nextPayday(forecast);
	return {
		today: forecast.today,
		last: forecast.last,
		openingCents: forecast.openingCents,
		cushionCents: settings.cushionCents,
		days: forecast.days.slice(0, days).map((day) => ({
			date: day.date,
			endingCents: day.endingCents,
			changeCents: day.changeCents,
			flags: {
				today: day.flags.today,
				payday: day.flags.payday,
				mortgagePayday: day.flags.mortgagePayday,
				weekend: day.flags.weekend,
				holiday: day.flags.holiday ?? null,
			},
			lines: day.lines.map((line) => {
				if (line.kind === "entry") {
					return {
						kind: "entry",
						refId: line.entryId,
						label: mask(line.note),
						amountCents: line.amountCents,
						status: line.status,
						pastDue: line.pastDue,
						paycheck: line.paycheck ?? null,
					};
				}
				if (line.kind === "recurring") {
					return {
						kind: "recurring",
						refId: line.itemId,
						label: line.name,
						amountCents: line.amountCents,
						status: null,
						pastDue: false,
						paycheck: line.paycheck ?? null,
					};
				}
				return {
					kind: "reserve",
					refId: line.envelopeId,
					label: null,
					amountCents: line.amountCents,
					status: null,
					pastDue: false,
					paycheck: null,
				};
			}),
		})),
		scariestDay: { date: lowest.date, cents: lowest.cents },
		nextPayday: next === undefined ? null : { date: next.date, cents: next.cents },
	};
}

/** The household's settings as of the request's day. */
export const settingsOn = (household: Household, clock: Clock): HouseholdSettings =>
	householdSettings(household.settingRows, clock.today);
