/**
 * The yearly checklist (MR-446 to MR-449): one tax year, the forms the household expects for it, where each stands (expected,
 * received, entered), and where the paper or file lives. Pure: the Worker stores what these functions return; nothing here reads
 * a database or a clock. No Social Security number is ever kept: every word is checked by `text.ts`.
 */

import { isIsoDate, type IsoDate } from "../dates.ts";
import { TAX_FORM_KINDS, taxValuesCheck, type TaxFormKind, type TaxValues } from "./forms.ts";
import { taxTextCheck, whereItLivesCheck } from "./text.ts";

/** A form's steps in order; a status moves one step at a time (MR-447). */
export const TAX_ITEM_STATUSES = ["expected", "received", "entered"] as const;
/** Where a form stands. */
export type TaxItemStatus = (typeof TAX_ITEM_STATUSES)[number];

/** The holder of a form that belongs to the household, not to one person. */
export const TAX_HOUSEHOLD = "household";

/** The oldest and newest tax year the app accepts. */
export const TAX_YEAR_MIN = 2000;
/** The newest tax year accepted (a year after today's is refused anyway). */
export const TAX_YEAR_MAX = 2100;
/** A year holds at most this many items. */
export const TAX_ITEMS_MAX = 60;

/** One expected form of a tax year, as saved. Archived items are never passed to core. */
export interface TaxItem {
	readonly id: string;
	readonly formKind: TaxFormKind;
	/** What the person calls it ("Example Works W-2"). Plain text, never a number that identifies a person. */
	readonly label: string;
	/** A person's id, or {@link TAX_HOUSEHOLD}. */
	readonly holder: string;
	readonly status: TaxItemStatus;
	/** Where the paper or file is kept; "" when not noted. */
	readonly whereItLives: string;
	/** True when this item was copied from last year's checklist. */
	readonly carriedFrom: boolean;
	/** The numbers copied off the form; present once saved. `status` can be "entered" only when this is. */
	readonly values?: TaxValues | undefined;
}

/** A person's id and name: how a holder is worded. */
export interface TaxPerson {
	readonly id: string;
	readonly name: string;
}

// ---------------------------------------------------------------------------------------------------------------
// A tax year
// ---------------------------------------------------------------------------------------------------------------

/** A field of the start-a-year form. */
export type TaxYearField = "taxYear" | "appointmentDate";

/** A tax year to start, as typed. */
export interface TaxYearInput {
	readonly taxYear: number;
	/** The day of the appointment with the tax preparer or the day the household files; "" or left out for none. */
	readonly appointmentDate?: string | undefined;
}

/** The checked year, or the mistakes (MR-446). */
export type TaxYearCheck =
	| { readonly ok: true; readonly taxYear: number; readonly appointmentDate?: IsoDate }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<TaxYearField, string>>>;
			readonly first: TaxYearField;
	  };

/** The calendar year a tax year is filed in: tax year 2025 is filed in 2026. */
export const filingYear = (taxYear: number): number => taxYear + 1;

/**
 * Checks a tax year before it is started or its appointment changed. The year is a whole number from 2000 to 2100, not after the
 * year of `today` (a year can't be started before it has happened), and not one that is already there (`existingYears`; leave it
 * empty when changing an appointment). The appointment is optional and must be a real day in the year the return is filed
 * (tax year 2025: any day of 2026).
 */
export function taxYearCheck(
	input: TaxYearInput,
	existingYears: readonly number[],
	today: IsoDate,
): TaxYearCheck {
	const errors: Partial<Record<TaxYearField, string>> = {};
	if (!Number.isSafeInteger(input.taxYear) || input.taxYear < TAX_YEAR_MIN || input.taxYear > TAX_YEAR_MAX) {
		errors.taxYear = `Pick a tax year from ${String(TAX_YEAR_MIN)} to ${String(TAX_YEAR_MAX)}.`;
	} else if (input.taxYear > Number(today.slice(0, 4))) {
		errors.taxYear = "That tax year hasn't started yet.";
	} else if (existingYears.includes(input.taxYear)) {
		errors.taxYear = `Tax year ${String(input.taxYear)} is already on the list.`;
	}
	let appointmentDate: IsoDate | undefined;
	const typed = input.appointmentDate ?? "";
	if (typed !== "") {
		if (!isIsoDate(typed)) errors.appointmentDate = "Pick a real day.";
		else if (Number(typed.slice(0, 4)) !== filingYear(input.taxYear)) {
			errors.appointmentDate = `Pick a day in ${String(filingYear(input.taxYear))}, the year the return is filed.`;
		} else appointmentDate = typed;
	}
	const first = (["taxYear", "appointmentDate"] as const).find((field) => Object.hasOwn(errors, field));
	if (first !== undefined) return { ok: false, errors, first };
	return { ok: true, taxYear: input.taxYear, ...(appointmentDate === undefined ? {} : { appointmentDate }) };
}

// ---------------------------------------------------------------------------------------------------------------
// One item
// ---------------------------------------------------------------------------------------------------------------

/** A field of the add and edit forms for an item. */
export type TaxItemField = "formKind" | "label" | "holder" | "whereItLives";

/** What the add and edit forms send. */
export interface TaxItemInput {
	readonly formKind: TaxFormKind;
	readonly label: string;
	readonly holder: string;
	readonly whereItLives: string;
}

/** An item as it would be saved (before it has an id, a status or values). */
export interface TaxItemDraft {
	readonly formKind: TaxFormKind;
	readonly label: string;
	readonly holder: string;
	readonly whereItLives: string;
}

/** The item to save, or the mistakes. */
export type TaxItemCheck =
	| { readonly ok: true; readonly item: TaxItemDraft }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<TaxItemField, string>>>;
			readonly first: TaxItemField;
	  };

/** Whose a form is, in words: "Household", the person's name, or a plain line when that person is no longer listed. */
export function holderText(holder: string, people: readonly TaxPerson[]): string {
	if (holder === TAX_HOUSEHOLD) return "Household";
	return people.find((person) => person.id === holder)?.name ?? "Someone no longer listed";
}

/** How two labels are compared: spaces and capitals do not matter. */
export const taxLabelKey = (label: string): string =>
	label.normalize("NFKC").replace(/\s+/gu, " ").trim().toLocaleLowerCase("en-US");

/** What makes an item "the same one" from one year to the next: its form and its label. */
export const itemKey = (formKind: TaxFormKind, label: string): string => `${formKind}|${taxLabelKey(label)}`;

/** What an item is checked against. */
export interface TaxItemContext {
	/** Every person's id the household has. */
	readonly peopleIds: readonly string[];
	/** The items already on this year's list. */
	readonly existing: readonly TaxItem[];
	/** The item being edited, so it is not its own duplicate. */
	readonly exceptId?: string | undefined;
}

/**
 * Checks an item before it is added or edited: a known form, a label (1 to 60 plain characters, not already used for the same form
 * this year), a holder that is the household or one of `peopleIds`, and a "where it lives" note (empty is fine; see
 * `whereItLivesCheck`). A year holds at most {@link TAX_ITEMS_MAX} items (an add past that is refused; an edit is not).
 */
export function taxItemCheck(input: TaxItemInput, context: TaxItemContext): TaxItemCheck {
	const errors: Partial<Record<TaxItemField, string>> = {};
	if (!TAX_FORM_KINDS.includes(input.formKind)) errors.formKind = "Pick which form this is.";
	let label = "";
	const labelResult = taxTextCheck(input.label, "Type a name for this form, like the employer's name.");
	if (!labelResult.ok) errors.label = labelResult.error;
	else {
		label = labelResult.text;
		const key = itemKey(input.formKind, label);
		if (
			context.existing.some(
				(other) => other.id !== context.exceptId && itemKey(other.formKind, other.label) === key,
			)
		) {
			errors.label = "This year already has that form with that name.";
		}
	}
	if (input.holder !== TAX_HOUSEHOLD && !context.peopleIds.includes(input.holder)) {
		errors.holder = "Pick whose form this is, or the household.";
	}
	const whereResult = whereItLivesCheck(input.whereItLives);
	if (!whereResult.ok) errors.whereItLives = whereResult.error;
	if (
		context.exceptId === undefined &&
		context.existing.length >= TAX_ITEMS_MAX &&
		errors.formKind === undefined
	) {
		errors.formKind = `A year holds at most ${String(TAX_ITEMS_MAX)} forms.`;
	}
	const first = (["formKind", "label", "holder", "whereItLives"] as const).find((field) =>
		Object.hasOwn(errors, field),
	);
	if (first !== undefined) return { ok: false, errors, first };
	return {
		ok: true,
		item: {
			formKind: input.formKind,
			label,
			holder: input.holder,
			whereItLives: whereResult.ok ? whereResult.text : "",
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------------------------------------------

/** The plain words for a status. */
export const TAX_STATUS_WORDS: Readonly<Record<TaxItemStatus, string>> = {
	expected: "Expected",
	received: "Received",
	entered: "Entered",
};

/** The new status, or why the move isn't allowed. */
export type TaxStatusMove =
	{ readonly ok: true; readonly status: TaxItemStatus } | { readonly ok: false; readonly message: string };

const stepOf = (status: TaxItemStatus): number => TAX_ITEM_STATUSES.indexOf(status);

/**
 * Moves an item's status by one step in either direction (expected, received, entered). A jump of two steps, a move to the status it
 * already has and an unknown status are refused. Entering needs the numbers: `item.values` must be saved, belong to this item's form
 * and pass `taxValuesCheck`. Going back from entered keeps the values.
 */
export function moveTaxStatus(item: TaxItem, to: TaxItemStatus): TaxStatusMove {
	if (!TAX_ITEM_STATUSES.includes(to)) return { ok: false, message: "That isn't a status." };
	if (to === item.status) return { ok: false, message: `This form is already ${to}.` };
	if (Math.abs(stepOf(to) - stepOf(item.status)) !== 1) {
		return { ok: false, message: "Move a form one step at a time: expected, received, entered." };
	}
	if (to === "entered") {
		if (item.values === undefined)
			return { ok: false, message: "Save the numbers from the form before marking it entered." };
		if (item.values.kind !== item.formKind || !taxValuesCheck(item.values).ok) {
			return { ok: false, message: "The saved numbers need a look before this form can be marked entered." };
		}
	}
	return { ok: true, status: to };
}

/** Whether saved numbers fit this item's form: the one check run before they are stored. */
export function valuesFitItem(item: Pick<TaxItem, "formKind">, values: TaxValues): boolean {
	return values.kind === item.formKind;
}

// ---------------------------------------------------------------------------------------------------------------
// A new year from the last one
// ---------------------------------------------------------------------------------------------------------------

/** What a new year's item starts as: copied forward, not yet here. */
export interface TaxItemCarried extends TaxItemDraft {
	readonly status: "expected";
	readonly carriedFrom: true;
}

/**
 * The checklist a new tax year starts with: each of last year's items carried forward with its form, label, holder and "where it
 * lives" note, as **expected** and marked carried. The numbers, the status and the id never come along. Last year's order is kept.
 */
export function buildChecklist(lastYearItems: readonly TaxItem[]): TaxItemCarried[] {
	return lastYearItems.map((item) => ({
		formKind: item.formKind,
		label: item.label,
		holder: item.holder,
		whereItLives: item.whereItLives,
		status: "expected",
		carriedFrom: true,
	}));
}

/**
 * Whether an item is new this year: it is not in the prior year's checklist (same form and label, capitals and spaces ignored). With
 * no prior year (`priorItems` undefined, the first year) nothing is new. An item copied from last year is never new.
 */
export function isNewThisYear(
	item: Pick<TaxItem, "formKind" | "label" | "carriedFrom">,
	priorItems: readonly Pick<TaxItem, "formKind" | "label">[] | undefined,
): boolean {
	if (priorItems === undefined || item.carriedFrom) return false;
	const key = itemKey(item.formKind, item.label);
	return !priorItems.some((prior) => itemKey(prior.formKind, prior.label) === key);
}

/** Counts by status. */
export function statusCounts(items: readonly Pick<TaxItem, "status">[]): Record<TaxItemStatus, number> {
	const count = (status: TaxItemStatus): number => items.filter((item) => item.status === status).length;
	return { expected: count("expected"), received: count("received"), entered: count("entered") };
}
