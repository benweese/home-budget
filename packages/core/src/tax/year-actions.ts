/**
 * Setting a tax year aside, bringing it back, and deleting it (MR-455, MR-456). Pure: the Worker runs these again on its own rows
 * and the page words the buttons from the same answers. A year set aside is read-only and leaves the year list; it is never lost.
 * Only a year that is set aside **and** more than {@link TAX_DELETE_AFTER_YEARS} tax years old may be deleted, and the clock comes in
 * as `today`, never read here.
 */

import type { IsoDate } from "../dates.ts";

/** A year can be deleted only when (this year - its tax year) is more than this. */
export const TAX_DELETE_AFTER_YEARS = 4;

/** Said when a change is aimed at a year that is set aside. */
export const TAX_YEAR_ASIDE_WORDS = "This tax year is set aside. Bring it back to change it.";

/** What can be done to a whole tax year (MR-455, MR-456). */
export type TaxYearActionKind = "set-aside" | "bring-back" | "delete";

/** Whether a year action is allowed, and why not. */
export type TaxYearActionCheck = { readonly ok: true } | { readonly ok: false; readonly message: string };

/** The first calendar year (of today) in which `taxYear` may be deleted. */
export const taxYearDeletableFrom = (taxYear: number): number => taxYear + TAX_DELETE_AFTER_YEARS + 1;

/** Setting aside needs a year that is not set aside; bringing back needs one that is. */
export function taxYearAsideCheck(kind: "set-aside" | "bring-back", archived: boolean): TaxYearActionCheck {
	if (kind === "set-aside" && archived) return { ok: false, message: "That tax year is already set aside." };
	if (kind === "bring-back" && !archived) return { ok: false, message: "That tax year isn't set aside." };
	return { ok: true };
}

/**
 * Deleting needs a year that is set aside and **more than 4 tax years old**: allowed when the year of `today` minus the tax year is
 * 5 or more (tax year 2020 in 2025), refused at exactly 4.
 */
export function taxYearDeleteCheck(taxYear: number, archived: boolean, today: IsoDate): TaxYearActionCheck {
	if (!archived) {
		return {
			ok: false,
			message: `Set tax year ${String(taxYear)} aside first. Only a year that is set aside can be deleted.`,
		};
	}
	if (Number(today.slice(0, 4)) - taxYear <= TAX_DELETE_AFTER_YEARS) {
		return {
			ok: false,
			message: `A tax year is kept until it is more than ${String(TAX_DELETE_AFTER_YEARS)} tax years old. Tax year ${String(taxYear)} can be deleted from ${String(taxYearDeletableFrom(taxYear))} on.`,
		};
	}
	return { ok: true };
}

/** One button on a year: its words, and why it can't be pressed ("" when it can). */
export interface TaxYearAction {
	readonly label: string;
	readonly text: string;
	readonly blockedText: string;
}

/** The year buttons the admin sees: set aside (a live year), or bring back and delete (a year that is set aside). */
export interface TaxYearActions {
	readonly setAside?: TaxYearAction;
	readonly bringBack?: TaxYearAction;
	readonly delete?: TaxYearAction & { readonly confirmText: string };
}

/** The buttons for a year: set aside, or bring back and delete. */
export function taxYearActionsFor(taxYear: number, archived: boolean, today: IsoDate): TaxYearActions {
	if (!archived) {
		return {
			setAside: {
				label: "Set this year aside",
				text: "It leaves the year list and can only be read. Nothing is deleted, and you can bring it back.",
				blockedText: "",
			},
		};
	}
	const check = taxYearDeleteCheck(taxYear, true, today);
	return {
		bringBack: {
			label: "Bring it back",
			text: "It goes back on the year list and can be changed again.",
			blockedText: "",
		},
		delete: {
			label: "Delete this year for good",
			text: "Removes the year, its forms and their numbers. Only that it was deleted, who did it and when is kept.",
			blockedText: check.ok ? "" : check.message,
			confirmText: `Delete tax year ${String(taxYear)} for good? Its forms, notes and numbers are removed and can't be brought back. Only the year, who deleted it and when is kept.`,
		},
	};
}
