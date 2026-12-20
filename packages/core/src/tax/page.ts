/**
 * The Taxes page (MR-452, MR-453): the year's checklist in words, the reminders, the counts and the entry worksheet. Pure: a plain
 * snapshot comes in, the page's words come out. Both people read everything (a tax form is the household's); only the admin changes
 * anything (`canEdit`). Nothing here works out a tax, and no number from a form is ever put in a reminder or a count.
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
import { TAX_FORM_KINDS, TAX_FORM_WORDS, type TaxFormKind } from "./forms.ts";
import { remindersFor, type TaxReminder } from "./reminders.ts";
import { worksheetFor, type Worksheet } from "./worksheet.ts";

/** The one year the page shows, with the year before it (for "new this year"). */
export interface TaxYearData {
	readonly taxYear: number;
	readonly appointmentDate?: IsoDate | undefined;
	readonly items: readonly TaxItem[];
	/** The prior year's checklist; left out when there is no prior year. */
	readonly priorItems?: readonly TaxItem[] | undefined;
}

export interface TaxesSnapshot {
	/** Every tax year that has been started, in any order. */
	readonly years: readonly number[];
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
	readonly whereItLives: string;
	/** "Kept in: Filen, Taxes folder" or "Where it lives: not noted". */
	readonly whereText: string;
	readonly carriedFrom: boolean;
	readonly newThisYear: boolean;
	readonly forward?: TaxItemMove;
	readonly back?: TaxItemMove;
}

export interface TaxCounts {
	readonly expected: number;
	readonly received: number;
	readonly entered: number;
	readonly total: number;
}

export interface TaxStartYear {
	readonly taxYear: number;
	/** The year its checklist is copied from, when there is one. */
	readonly copyFromYear?: number;
	readonly text: string;
}

export interface TaxesPage {
	readonly empty: boolean;
	readonly canEdit: boolean;
	/** The years that exist, newest first. */
	readonly years: readonly number[];
	readonly taxYear?: number;
	readonly title: string;
	readonly counts: TaxCounts;
	readonly countText: string;
	readonly appointmentText: string;
	readonly reminders: readonly TaxReminder[];
	readonly items: readonly TaxItemRow[];
	readonly emptyText: string;
	/** The worksheet, once a year is on the page. */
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

/** The Taxes page for `snapshot` as of `today`; `viewer` decides who may change anything. */
export function taxesPage(snapshot: TaxesSnapshot, viewer: "admin" | "member", today: IsoDate): TaxesPage {
	const canEdit = viewer === "admin";
	const years = [...snapshot.years].sort((a, b) => b - a);
	const start = canEdit ? startYearFor(years, today) : undefined;
	const year = snapshot.year;
	if (year === undefined) {
		return {
			empty: true,
			canEdit,
			years,
			title: "Taxes",
			counts: { expected: 0, received: 0, entered: 0, total: 0 },
			countText: "No tax year has been started.",
			appointmentText: "",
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
		canEdit,
		years,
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
		reminders: remindersFor(year.taxYear, today, year.items, year.appointmentDate),
		items,
		emptyText: canEdit
			? "Nothing on this year's list yet. Add the forms you expect."
			: "Nothing is on this year's list yet.",
		worksheet: worksheetFor(year.items, snapshot.people),
		...(start === undefined ? {} : { startYear: start }),
	};
}
