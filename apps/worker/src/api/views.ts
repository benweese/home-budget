/**
 * The shapes the read routes answer with, and the pure functions that build them from the household and the
 * request's clock and viewer. Everything here is plain JSON: integer cents, `YYYY-MM-DD` days, ISO moments, `null`
 * for "none". Who may see what is decided here (a private envelope's name, the trust balance) and by the route
 * guards (Admin-only routes); locks are computed from core, never stored.
 */

import {
	compareDates,
	envelopeNameFor,
	envelopeReserve,
	envelopeSummary,
	isLocked,
	isArchived,
	isOpenOn,
	lockWindow,
	mortgagePot,
	needsNoteRows,
	needsPaymentNote,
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
import { checkingOpeningCents, lockedDays, mortgagePaydays, owedToFamilyCents } from "./model.ts";
import { hiddenNameOf, isHiddenClosedPlan, privacyFor, type Privacy } from "./privacy.ts";

// ---------------------------------------------------------------------------------------------------------------
// Entries

/** One envelope's share of an entry, masked for the viewer. */
export interface EntryPartView {
	readonly envelopeId: string;
	/** `Private` when the envelope is private and the viewer didn't create it; null when the envelope is archived. */
	readonly envelopeName: string | null;
	readonly cents: number;
}

/** An entry as the read routes answer it: masked for the viewer, with its lock state worked out. */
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
	/**
	 * The day the bank posted it, null until it did (or for an entry written before this was kept). An entry can sit on
	 * another day than this one (a weekend spread, an older record), so this is how a page says when the bank posted it.
	 * A date only: it is sent even when the note is Private.
	 */
	readonly postedOn: IsoDate | null;
	/** Who added it through the app (a person id), or null for entries from the bank or the forecast. */
	readonly createdBy: string | null;
	/** When it was added and when it last changed (ISO moments); equal means untouched since (see Undo). */
	readonly createdAt: string;
	readonly updatedAt: string;
	readonly parts: EntryPartView[];
}

/** What `/api/entries` narrows by; `from` and `to` are inclusive days. */
export interface EntryFilters {
	readonly from: IsoDate;
	readonly to: IsoDate;
	readonly status?: readonly StoredEntry["status"][] | undefined;
	readonly source?: StoredEntry["source"] | undefined;
	readonly needsNote?: boolean | undefined;
	readonly owner?: string | undefined;
}

const envelopeIndex = (household: Household): Map<string, Envelope> =>
	new Map(household.envelopes.map((e) => [e.id, e]));

/** The envelope's name, or the hidden wording when it is someone else's private one. */
export function envelopeNameForViewer(envelope: Envelope, viewer: Viewer): string {
	return envelopeNameFor(envelope, viewer.id) ?? hiddenNameOf(envelope);
}

/** Entries as the viewer may see them. Lock state is computed here from the whole household, never stored. */
export function entryViews(
	household: Household,
	clock: Clock,
	viewer: Viewer,
	entries: readonly StoredEntry[],
): EntryView[] {
	const envelopes = envelopeIndex(household);
	const privacy = privacyFor(household, viewer);
	const checking = household.accounts.find((a) => a.role === "checking");
	const locked =
		checking?.balanceCents == null
			? new Set<IsoDate>()
			: lockedDays(
					entries.map((e) => e.date),
					household.entries,
					clock.today,
					checkingOpeningCents(household, clock.today, clock.timeZone),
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
		note: privacy.entryNote(entry.id, entry.note),
		needsNote: needsPaymentNote(entry.note),
		owner: entry.owner,
		// A bank entry's merchant says what it was just as its note does: another person's Private one has none.
		merchant: privacy.entryHidden(entry.id) ? null : (entry.merchant ?? null),
		movementKind: entry.movementKind ?? null,
		recurringId: entry.recurringId ?? null,
		scheduledDate: entry.scheduledDate ?? null,
		postedOn: entry.postedOn ?? null,
		createdBy: entry.createdBy ?? null,
		createdAt: entry.createdAt,
		updatedAt: entry.updatedAt,
		parts: entry.parts.map((part) => {
			const envelope = envelopes.get(part.envelopeId);
			return {
				envelopeId: privacy.id(part.envelopeId),
				envelopeName: privacy.hides(part.envelopeId)
					? hiddenNameOf(envelope)
					: envelope === undefined
						? null
						: envelopeNameForViewer(envelope, viewer),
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
			(filters.needsNote === undefined || needsPaymentNote(e.note) === filters.needsNote) &&
			(filters.owner === undefined || e.owner === filters.owner),
	);
}

/** Entries that need a note (core's rule: a Venmo payment with no real words), last 45 days, oldest first. */
export function needsNoteEntries(household: Household, today: IsoDate): StoredEntry[] {
	const byId = new Map(household.entries.map((e) => [e.id, e]));
	return needsNoteRows(household.entries, today).flatMap((row) => byId.get(row.entryId) ?? []);
}

// ---------------------------------------------------------------------------------------------------------------
// Envelopes

/** An envelope and its period on one day, masked for the viewer. */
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
	/** Set only when a weekly envelope is closed for the period that holds today (MR-184): `reserveCents` is then 0. */
	readonly closedThisWeek?: true;
}

/** A move of money between envelopes within a period. */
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

/** The answer of `GET /api/envelopes`. */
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
	privacy: Privacy,
): EnvelopeView {
	const hidden = privacy.hides(envelope.id);
	return {
		id: privacy.id(envelope.id),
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
		...(summary.closed === true && summary.period.start <= today && today <= summary.period.end
			? { closedThisWeek: true as const }
			: {}),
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
	const privacy = privacyFor(household, viewer);
	for (const envelope of household.envelopes) {
		// An archived envelope (closed, and its closing week has passed: MR-136) is in no list; its entries still name it. Looking
		// back at a day before it was archived is history, so it shows there.
		if (isArchived(envelope, compareDates(date, today) < 0 ? date : today)) continue;
		if (!includeClosed && !isOpenOn(envelope, date)) continue;
		// Another person's closed private plan holds nothing and is nobody else's to know about (MR-225).
		if (isHiddenClosedPlan(privacy, envelope)) continue;
		const summary = envelopeSummary(
			envelope,
			date,
			today,
			household.entries,
			household.moves.map((m) => m.move),
			household.envelopes,
		);
		if (summary !== undefined) envelopes.push(envelopeView(envelope, summary, viewer, today, privacy));
	}
	const starts = new Set(envelopes.map((e) => e.period.start));
	const byId = envelopeIndex(household);
	const nameOf = (id: string): string => {
		const envelope = byId.get(id);
		if (privacy.hides(id)) return hiddenNameOf(envelope);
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
				fromEnvelopeId: privacy.id(move.from),
				fromName: nameOf(move.from),
				toEnvelopeId: privacy.id(move.to),
				toName: nameOf(move.to),
				cents: move.cents,
				by: move.by,
				madeOn: move.madeOn,
			})),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Balances, mortgage, forecast

/** One account's balance as the bank last reported it. */
export interface AccountBalanceView {
	readonly role: AccountRole;
	readonly balanceCents: number | null;
	readonly availableCents: number | null;
	/** When the bank reported them (ISO moment). */
	readonly asOf: string | null;
}

/** The answer of `GET /api/balances`. */
export interface BalancesResponse {
	readonly today: IsoDate;
	/** Checking and savings for everyone; the trust only for an Admin (a Member sees it as the mortgage pot). */
	readonly accounts: AccountBalanceView[];
	readonly owedToFamilyCents: number;
}

/** Balances for the viewer; the trust account is left out for a Member. */
export function balancesResponse(household: Household, clock: Clock, viewer: Viewer): BalancesResponse {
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
		owedToFamilyCents: owedToFamilyCents(household, clock.today),
	};
}

/** The answer of `GET /api/mortgage`: the mortgage pot, its target and the current or next lock window. */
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

/** Works out the mortgage pot and lock window from the forecast's mortgage entries and paydays. */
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

/** One thing that moves the balance on a forecast day. */
export interface ForecastLineView {
	readonly kind: "entry" | "recurring" | "planned-cost" | "reserve";
	/** The entry's id, the recurring item's id, the planned cost's id or the envelope's id. */
	readonly refId: string;
	/** An entry's note or a recurring item's name; null for a reserve. */
	readonly label: string | null;
	readonly amountCents: number;
	readonly status: StoredEntry["status"] | null;
	readonly pastDue: boolean;
	readonly paycheck: "paycheck" | "mortgage paycheck" | null;
}

/** One day of the forecast: where the balance ends and why. */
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

/** The answer of `GET /api/forecast`. */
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

/** The first `days` days of the forecast, with labels masked for the viewer. */
export function forecastResponse(
	forecast: Forecast,
	settings: HouseholdSettings,
	days: number,
	privacy: Privacy,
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
						label: privacy.entryNote(line.entryId, line.note),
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
				if (line.kind === "planned-cost") {
					return {
						kind: "planned-cost",
						refId: line.plannedId,
						label: line.name,
						amountCents: line.amountCents,
						status: null,
						pastDue: line.pastDue,
						paycheck: null,
					};
				}
				return {
					kind: "reserve",
					refId: privacy.id(line.envelopeId),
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
