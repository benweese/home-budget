/**
 * The Taxes page (MR-452, MR-453, MR-454): the year's checklist in words, the reminders, the counts, the year's result and the entry
 * worksheet. Pure: a plain snapshot comes in, the page's words come out. Both people read the checklist (forms, status, where it
 * lives, reminders) and the result; only the admin sees the numbers copied off the forms (the worksheet) and changes anything
 * (`canEdit`). Nothing here works out a tax, and no number from a form is ever put in a reminder, a count or a row.
 */

import type { IsoDate } from "../dates.ts";
import { formatDay } from "../format.ts";
import {
	holderText,
	isNewThisYear,
	moveTaxStatus,
	statusCounts,
	TAX_STATUS_WORDS,
	type TaxItem,
	type TaxItemStatus,
	type TaxPerson,
} from "./checklist.ts";
import { TAX_FORM_KINDS, TAX_FORM_WORDS, taxValuesWarning, type TaxFormKind } from "./forms.ts";
import { taxResultView, type TaxResult, type TaxResultView } from "./result.ts";
import { remindersFor, type TaxReminder } from "./reminders.ts";
import { worksheetFor, type Worksheet } from "./worksheet.ts";
import { taxYearActionsFor, type TaxYearActions } from "./year-actions.ts";

/** The one year the page shows, with the year before it (for "new this year"). */
export interface TaxYearData {
	readonly taxYear: number;
	readonly appointmentDate?: IsoDate | undefined;
	readonly items: readonly TaxItem[];
	/** True when the year is set aside (read-only, off the year list). */
	readonly archived?: boolean | undefined;
	/** What the return came to, typed by the admin; left out until it is typed. Everyone reads it. */
	readonly result?: TaxResult | undefined;
	/** The prior year's checklist; left out when there is no prior year. */
	readonly priorItems?: readonly TaxItem[] | undefined;
}

/** What the Taxes page is built from; a member's holds no box values (MR-453). */
export interface TaxesSnapshot {
	/** Every tax year that has been started, in any order. */
	readonly years: readonly number[];
	/** The years that are set aside, in any order; left out when none are. They are not in `years`. */
	readonly archivedYears?: readonly number[] | undefined;
	/** The year shown; left out when no year has been started. */
	readonly year?: TaxYearData | undefined;
	readonly people: readonly TaxPerson[];
}

/** A button that moves an item one step; `blockedText` says why not (empty when it can). */
export interface TaxItemMove {
	readonly to: TaxItemStatus;
	readonly label: string;
	readonly blockedText: string;
}

/** One form on the checklist. */
export interface TaxItemRow {
	readonly id: string;
	readonly formKind: TaxFormKind;
	readonly formLabel: string;
	readonly label: string;
	readonly holder: string;
	readonly holderText: string;
	readonly status: TaxItemStatus;
	readonly statusText: string;
	/** The numbers are saved (so the form can be marked entered). Never the numbers themselves. */
	readonly hasValues: boolean;
	/** A sentence to read about the saved numbers (a childcare form with no provider tax ID), or "". Never a number. */
	readonly warning: string;
	readonly whereItLives: string;
	/** "Kept in: Filen, Taxes folder" or "Where it lives: not noted". */
	readonly whereText: string;
	readonly carriedFrom: boolean;
	readonly newThisYear: boolean;
	readonly forward?: TaxItemMove;
	readonly back?: TaxItemMove;
}

/** How many forms stand at each status. */
export interface TaxCounts {
	readonly expected: number;
	readonly received: number;
	readonly entered: number;
	readonly total: number;
}

/** The offer to start the next tax year (MR-448). */
export interface TaxStartYear {
	readonly taxYear: number;
	/** The year its checklist is copied from, when there is one. */
	readonly copyFromYear?: number;
	readonly text: string;
}

/** The Taxes page's view model (MR-452). */
export interface TaxesPage {
	readonly empty: boolean;
	readonly canEdit: boolean;
	/** The years on the list, newest first (a year that is set aside is not here). */
	readonly years: readonly number[];
	/** The years set aside, newest first: the "Set aside" group. */
	readonly archivedYears: readonly number[];
	/** The shown year is set aside: read-only, nothing can be changed until it is brought back. */
	readonly archived: boolean;
	/** Set aside / bring back / delete for the shown year; admin only, left out for a member or when no year is shown. */
	readonly yearActions?: TaxYearActions;
	readonly taxYear?: number;
	readonly title: string;
	readonly counts: TaxCounts;
	readonly countText: string;
	readonly appointmentText: string;
	/** The year's result, for the header; null until the admin types it. */
	readonly result: TaxResultView | null;
	/** "Result of the return: not typed yet." (or the year's own words when it is typed: see `result.text`). */
	readonly resultText: string;
	readonly reminders: readonly TaxReminder[];
	readonly items: readonly TaxItemRow[];
	readonly emptyText: string;
	/** The worksheet, once a year is on the page. **Admin only**: a member's page carries no box values, so this is null for them. */
	readonly worksheet: Worksheet | null;
	/** What the admin may start next; left out for a member or when there is nothing to start. */
	readonly startYear?: TaxStartYear;
}

const dayWords = (date: IsoDate): string => `${formatDay(date)}, ${date.slice(0, 4)}`;

function statusText(item: TaxItem): string {
	if (item.status === "received" && item.values !== undefined) return "Received, numbers saved";
	return TAX_STATUS_WORDS[item.status];
}

function rowOf(
	item: TaxItem,
	people: readonly TaxPerson[],
	priorItems: readonly TaxItem[] | undefined,
): TaxItemRow {
	const words = TAX_FORM_WORDS[item.formKind];
	const row: TaxItemRow = {
		id: item.id,
		formKind: item.formKind,
		formLabel: words.label,
		label: item.label,
		holder: item.holder,
		holderText: holderText(item.holder, people),
		status: item.status,
		statusText: statusText(item),
		hasValues: item.values !== undefined,
		warning: taxValuesWarning(item.values),
		whereItLives: item.whereItLives,
		whereText: item.whereItLives === "" ? "Where it lives: not noted" : `Kept in: ${item.whereItLives}`,
		carriedFrom: item.carriedFrom,
		newThisYear: isNewThisYear(item, priorItems),
	};
	let withMoves = row;
	if (item.status === "expected" || item.status === "received") {
		const to = item.status === "expected" ? "received" : "entered";
		const move = moveTaxStatus(item, to);
		withMoves = {
			...withMoves,
			forward: {
				to,
				label: to === "received" ? "Mark received" : "Mark entered",
				blockedText: move.ok ? "" : move.message,
			},
		};
	}
	if (item.status === "received" || item.status === "entered") {
		const to = item.status === "received" ? "expected" : "received";
		withMoves = {
			...withMoves,
			back: { to, label: to === "expected" ? "Back to expected" : "Back to received", blockedText: "" },
		};
	}
	return withMoves;
}

const kindRank = (kind: TaxFormKind): number => TAX_FORM_KINDS.indexOf(kind);

/** Which year the admin may start next: the one after the newest (not past the year of `today`), or last year's when none exists. */
function startYearFor(years: readonly number[], today: IsoDate): TaxStartYear | undefined {
	const thisYear = Number(today.slice(0, 4));
	const newest = years.length === 0 ? undefined : Math.max(...years);
	const taxYear = newest === undefined ? thisYear - 1 : newest + 1;
	if (taxYear > thisYear) return undefined;
	return {
		taxYear,
		...(newest === undefined ? {} : { copyFromYear: newest }),
		text:
			newest === undefined
				? `Start tax year ${String(taxYear)}.`
				: `Start tax year ${String(taxYear)} with last year's forms carried forward.`,
	};
}

/**
 * A snapshot as `viewer` may hold it: an admin gets it whole; a member gets no box values anywhere (not on the year's items and not
 * on the prior year's). The checklist, the labels, the holders, the notes and the year's result stay.
 */
export function taxesSnapshotFor(snapshot: TaxesSnapshot, viewer: "admin" | "member"): TaxesSnapshot {
	if (viewer === "admin") return snapshot;
	const bare = (items: readonly TaxItem[]): TaxItem[] =>
		items.map((item) => ({
			id: item.id,
			formKind: item.formKind,
			label: item.label,
			holder: item.holder,
			status: item.status,
			whereItLives: item.whereItLives,
			carriedFrom: item.carriedFrom,
		}));
	const year = snapshot.year;
	if (year === undefined) return snapshot;
	const { priorItems, ...rest } = year;
	return {
		...snapshot,
		year: {
			...rest,
			items: bare(year.items),
			...(priorItems === undefined ? {} : { priorItems: bare(priorItems) }),
		},
	};
}

/**
 * The Taxes page for `snapshot` as of `today`; `viewer` decides who sees the numbers (the worksheet, admin only) and who may change
 * anything. Pass the **whole** snapshot: the page itself holds no box value, and a member's warnings and "numbers saved" words
 * need to know a form has numbers. Mask the snapshot with {@link taxesSnapshotFor} before it crosses the wire.
 */
export function taxesPage(snapshot: TaxesSnapshot, viewer: "admin" | "member", today: IsoDate): TaxesPage {
	const canEdit = viewer === "admin";
	const years = [...snapshot.years].sort((a, b) => b - a);
	const archivedYears = [...(snapshot.archivedYears ?? [])].sort((a, b) => b - a);
	const year = snapshot.year;
	const archived = year?.archived === true;
	const start = canEdit && !archived ? startYearFor([...years, ...archivedYears], today) : undefined;
	if (year === undefined) {
		return {
			empty: true,
			canEdit,
			years,
			archivedYears,
			archived: false,
			title: "Taxes",
			counts: { expected: 0, received: 0, entered: 0, total: 0 },
			countText: "No tax year has been started.",
			appointmentText: "",
			result: null,
			resultText: "",
			reminders: [],
			items: [],
			emptyText: canEdit
				? "No tax year yet. Start one to list the forms you expect."
				: "No tax year has been started yet.",
			worksheet: null,
			...(start === undefined ? {} : { startYear: start }),
		};
	}
	const counts = { ...statusCounts(year.items), total: year.items.length };
	const items = [...year.items]
		.sort(
			(a, b) =>
				kindRank(a.formKind) - kindRank(b.formKind) ||
				a.label.localeCompare(b.label) ||
				a.id.localeCompare(b.id),
		)
		.map((item) => rowOf(item, snapshot.people, year.priorItems));
	return {
		empty: year.items.length === 0,
		// A year that is set aside is read-only for everyone, the admin too, until it is brought back.
		canEdit: canEdit && !archived,
		years,
		archivedYears,
		archived,
		...(canEdit ? { yearActions: taxYearActionsFor(year.taxYear, archived, today) } : {}),
		taxYear: year.taxYear,
		title: `Taxes ${String(year.taxYear)}`,
		counts,
		countText:
			counts.total === 0
				? "No forms on this year's list yet."
				: `${String(counts.total)} ${counts.total === 1 ? "form" : "forms"}: ${String(counts.expected)} expected, ${String(counts.received)} received, ${String(counts.entered)} entered.`,
		appointmentText:
			year.appointmentDate === undefined
				? "No appointment set."
				: `Appointment: ${dayWords(year.appointmentDate)}.`,
		result: year.result === undefined ? null : taxResultView(year.result),
		resultText:
			year.result === undefined
				? canEdit
					? "Result of the return: not typed yet."
					: "Result of the return: not known yet."
				: taxResultView(year.result).text,
		// A year that is set aside is closed: no reminder is worked out for it.
		reminders: archived ? [] : remindersFor(year.taxYear, today, year.items, year.appointmentDate),
		items,
		emptyText: canEdit
			? "Nothing on this year's list yet. Add the forms you expect."
			: "Nothing is on this year's list yet.",
		worksheet: canEdit ? worksheetFor(year.items, snapshot.people) : null,
		...(start === undefined ? {} : { startYear: start }),
	};
}
