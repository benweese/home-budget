/**
 * The FreeTaxUSA entry worksheet (MR-451): the numbers copied off each entered form, laid out in the order the tax program asks for
 * them, so a person can type them in screen by screen. It copies; it never works out a tax. The only sum it makes is the total of
 * one box across several forms of the same kind ("total of 2 forms"), because the program asks for that total on one line.
 *
 * The order of the sections is a best guess at the program's screens and has not been checked against it (`WORKSHEET_ORDER_NOTE`).
 */

import { centsInputText, formatMoney } from "../format.ts";
import { holderText, type TaxItem, type TaxPerson } from "./checklist.ts";
import {
	CHILDCARE_FIELDS,
	FORM_1098_FIELDS,
	FORM_1099_INT_FIELDS,
	FORM_1099_R_FIELDS,
	FORM_5498_FIELDS,
	NE_VEHICLE_TAX_FIELDS,
	NEST_529_FIELDS,
	TAX_FORM_WORDS,
	taxValuesWarning,
	taxValuesWarnings,
	W2_FIELDS,
	type TaxFieldWords,
	type TaxFormKind,
	type TaxValues,
	type W2Box12,
	type W2Values,
} from "./forms.ts";

export const WORKSHEET_ORDER_NOTE =
	"The order of these sections is our best guess at the tax program's screens. It hasn't been checked against the program yet.";

export const NOT_ENTERED_WORDS = "not entered yet";

/** One line to type in: the program's own label, and the value as printed on the form. */
export interface WorksheetRow {
	/** "Box 1", or "" for a field that has no box. */
	readonly box: string;
	readonly label: string;
	/** As read on the page: "$1,200.00", or the words as printed. */
	readonly valueText: string;
	/** As it is typed into the program: "1200.00" (no dollar sign or comma), or the words. */
	readonly copyText: string;
	/** Money fields only. */
	readonly cents?: number;
	/** A sentence to read before typing this row (a childcare form with no provider tax ID); left out when there is none. */
	readonly warning?: string;
}

/** One entered form. */
export interface WorksheetForm {
	readonly itemId: string;
	readonly kind: TaxFormKind;
	/** "W-2: Example Works (Gomez)". */
	readonly title: string;
	readonly rows: readonly WorksheetRow[];
	/** The form's warning, or "" (the same sentence as on the row it is about). */
	readonly warning: string;
}

/** A form on the checklist whose numbers are not entered. */
export interface WorksheetMissing {
	readonly itemId: string;
	readonly kind: TaxFormKind;
	readonly title: string;
	/** "W-2: Example Works (Gomez): not entered yet". */
	readonly text: string;
}

/** The same box added up over two or more entered forms of one kind. */
export interface WorksheetTotal {
	readonly kind: TaxFormKind;
	readonly box: string;
	readonly label: string;
	readonly cents: number;
	readonly formCount: number;
	/** "Box 1 Wages, tips, other compensation: $91,000.00 (total of 2 forms)". */
	readonly text: string;
	readonly copyText: string;
}

export interface WorksheetSection {
	readonly id: string;
	readonly title: string;
	readonly forms: readonly WorksheetForm[];
	readonly missing: readonly WorksheetMissing[];
	readonly totals: readonly WorksheetTotal[];
	/** Said when the checklist has no form for this section; "" otherwise. */
	readonly emptyText: string;
}

export interface Worksheet {
	readonly note: string;
	readonly enteredCount: number;
	readonly missingCount: number;
	readonly summary: string;
	readonly sections: readonly WorksheetSection[];
}

interface SectionPlan {
	readonly id: string;
	readonly title: string;
	readonly kinds: readonly TaxFormKind[];
	readonly empty: string;
}

/** The sections in the tax program's best-guess order. */
export const WORKSHEET_SECTIONS: readonly SectionPlan[] = [
	{ id: "wages", title: "Wages (W-2)", kinds: ["w2"], empty: "No W-2 on the checklist." },
	{
		id: "interest",
		title: "Interest (1099-INT)",
		kinds: ["1099-int"],
		empty: "No 1099-INT on the checklist.",
	},
	{
		id: "retirement",
		title: "Retirement distributions (1099-R) and IRA contributions (5498)",
		kinds: ["1099-r", "5498"],
		empty: "No 1099-R or 5498 on the checklist.",
	},
	{ id: "mortgage", title: "Mortgage interest (1098)", kinds: ["1098"], empty: "No 1098 on the checklist." },
	{
		id: "childcare",
		title: "Childcare",
		kinds: ["childcare"],
		empty: "No childcare statement on the checklist.",
	},
	{
		id: "nebraska",
		title: "Nebraska: 529 (NEST) and motor vehicle tax",
		kinds: ["nest-529", "ne-vehicle-tax"],
		empty: "No NEST 529 or motor vehicle tax form on the checklist.",
	},
];

const moneyRow = (box: string, label: string, cents: number): WorksheetRow => ({
	box,
	label,
	valueText: formatMoney(cents),
	copyText: centsInputText(cents),
	cents,
});

const textRow = (box: string, label: string, text: string): WorksheetRow => ({
	box,
	label,
	valueText: text === "" ? "Left blank" : text,
	copyText: text,
});

/** One field of a form as a row: money as money, words as words. */
function rowOf<V>(field: TaxFieldWords<V>, values: V): WorksheetRow {
	const value = values[field.key];
	return typeof value === "number"
		? moneyRow(field.box, field.label, value)
		: textRow(field.box, field.label, String(value));
}

/** The W-2's box 12 lines as "D $1.00; DD $2.00" (and "D 1.00; DD 2.00" to type). */
function box12Row(field: TaxFieldWords<W2Values>, lines: readonly W2Box12[]): WorksheetRow {
	return {
		box: field.box,
		label: field.label,
		valueText:
			lines.length === 0 ? "None" : lines.map((line) => `${line.code} ${formatMoney(line.cents)}`).join("; "),
		copyText: lines.map((line) => `${line.code} ${centsInputText(line.cents)}`).join("; "),
	};
}

/** A form's rows in the order the form lists its fields; a childcare form with no provider tax ID carries its warning on that row. */
export function worksheetRows(values: TaxValues): WorksheetRow[] {
	const taxIdWarning = taxValuesWarnings(values).providerTaxId;
	return plainRows(values).map((row, index) =>
		taxIdWarning !== undefined && CHILDCARE_FIELDS.at(index)?.key === "providerTaxId"
			? { ...row, warning: taxIdWarning }
			: row,
	);
}

function plainRows(values: TaxValues): WorksheetRow[] {
	switch (values.kind) {
		case "w2":
			return W2_FIELDS.map((field) =>
				field.key === "box12" ? box12Row(field, values.box12) : rowOf(field, values),
			);
		case "1098":
			return FORM_1098_FIELDS.map((field) => rowOf(field, values));
		case "1099-int":
			return FORM_1099_INT_FIELDS.map((field) => rowOf(field, values));
		case "1099-r":
			return FORM_1099_R_FIELDS.map((field) => rowOf(field, values));
		case "5498":
			return FORM_5498_FIELDS.map((field) => rowOf(field, values));
		case "childcare":
			return CHILDCARE_FIELDS.map((field) => rowOf(field, values));
		case "nest-529":
			return NEST_529_FIELDS.map((field) => rowOf(field, values));
		case "ne-vehicle-tax":
			return NE_VEHICLE_TAX_FIELDS.map((field) => rowOf(field, values));
	}
}

const titleOf = (item: TaxItem, people: readonly TaxPerson[]): string =>
	`${TAX_FORM_WORDS[item.formKind].short}: ${item.label} (${holderText(item.holder, people)})`;

/** The money rows of several forms of one kind, added box by box. Two or more forms only. */
function totalsOf(
	kind: TaxFormKind,
	forms: readonly { readonly rows: readonly WorksheetRow[] }[],
): WorksheetTotal[] {
	if (forms.length < 2) return [];
	const first = forms.at(0);
	if (first === undefined) return [];
	const out: WorksheetTotal[] = [];
	first.rows.forEach((row, index) => {
		if (row.cents === undefined) return;
		let cents = 0;
		for (const form of forms) cents += form.rows.at(index)?.cents ?? 0;
		const label = `${row.box === "" ? "" : `${row.box} `}${row.label}`;
		out.push({
			kind,
			box: row.box,
			label: row.label,
			cents,
			formCount: forms.length,
			text: `${label}: ${formatMoney(cents)} (total of ${String(forms.length)} forms)`,
			copyText: centsInputText(cents),
		});
	});
	return out;
}

/**
 * The worksheet for a year's items: six sections in the program's order. In each, the **entered** forms (their numbers, as the form
 * prints them), a **missing** line for every form on the checklist that is not entered yet, and a total for each money box that
 * two or more forms of the same kind share. Forms in a section sit in the section's form order, then by label.
 */
export function worksheetFor(items: readonly TaxItem[], people: readonly TaxPerson[]): Worksheet {
	let enteredCount = 0;
	let missingCount = 0;
	const sections = WORKSHEET_SECTIONS.map((plan): WorksheetSection => {
		const forms: WorksheetForm[] = [];
		const missing: WorksheetMissing[] = [];
		const totals: WorksheetTotal[] = [];
		let any = false;
		for (const kind of plan.kinds) {
			const ofKind = items
				.filter((item) => item.formKind === kind)
				.sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
			const entered: WorksheetForm[] = [];
			for (const item of ofKind) {
				any = true;
				const title = titleOf(item, people);
				if (item.status === "entered" && item.values !== undefined && item.values.kind === kind) {
					entered.push({
						itemId: item.id,
						kind,
						title,
						rows: worksheetRows(item.values),
						warning: taxValuesWarning(item.values),
					});
				} else {
					missing.push({ itemId: item.id, kind, title, text: `${title}: ${NOT_ENTERED_WORDS}` });
				}
			}
			forms.push(...entered);
			totals.push(...totalsOf(kind, entered));
		}
		enteredCount += forms.length;
		missingCount += missing.length;
		return { id: plan.id, title: plan.title, forms, missing, totals, emptyText: any ? "" : plan.empty };
	});
	const total = enteredCount + missingCount;
	return {
		note: WORKSHEET_ORDER_NOTE,
		enteredCount,
		missingCount,
		summary:
			total === 0
				? "No forms on the checklist yet."
				: missingCount === 0
					? `All ${String(total)} ${total === 1 ? "form is" : "forms are"} entered.`
					: `${String(enteredCount)} of ${String(total)} ${total === 1 ? "form is" : "forms are"} entered; ${String(missingCount)} ${NOT_ENTERED_WORDS}.`,
		sections,
	};
}
