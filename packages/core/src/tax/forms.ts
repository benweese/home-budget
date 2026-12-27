/**
 * The tax forms the household mirrors (MR-444, MR-445): what each box holds, and the check that runs before any of it is saved.
 * Pure: no database, no clock. The app keeps the numbers a person copies off a form so they can be typed or photographed into H&R Block
 * later; it never works out a tax, and it has no Social Security number field anywhere.
 *
 * Money is whole cents. A box that is a code or a name is plain text. Every text field refuses anything shaped like a Social
 * Security number (`text.ts`).
 */

import { formatMoney } from "../format.ts";
import { einCheck, taxTextCheck, type TextCheck } from "./text.ts";

/** The forms the app mirrors, in the order the page lists them (MR-444). */
export const TAX_FORM_KINDS = [
	"w2",
	"1098",
	"1099-int",
	"1099-r",
	"5498",
	"childcare",
	"nest-529",
	"ne-vehicle-tax",
] as const;
/** One of the mirrored forms. */
export type TaxFormKind = (typeof TAX_FORM_KINDS)[number];

/** The most one box may hold, in cents ($10,000,000.00). */
export const TAX_MAX_CENTS = 1_000_000_000;
/** The most W-2 box 12 lines one form may carry. */
export const W2_BOX12_MAX = 12;

/** One box 12 line of a W-2. */
export interface W2Box12 {
	/** One or two capital letters, as printed (D, W, DD, AA). */
	readonly code: string;
	readonly cents: number;
}

/** The numbers copied from a W-2. */
export interface W2Values {
	readonly kind: "w2";
	readonly employerName: string;
	/** `12-3456789`, or "" when it was not copied. Not a Social Security number. */
	readonly employerEin: string;
	readonly wagesCents: number;
	readonly federalWithheldCents: number;
	readonly ssWagesCents: number;
	readonly ssWithheldCents: number;
	readonly medicareWagesCents: number;
	readonly medicareWithheldCents: number;
	readonly box12: readonly W2Box12[];
	readonly stateWagesCents: number;
	readonly stateWithheldCents: number;
}

/** The numbers copied from a 1098. */
export interface Form1098Values {
	readonly kind: "1098";
	readonly lenderName: string;
	readonly interestCents: number;
	readonly principalCents: number;
	readonly insurancePremiumsCents: number;
	readonly pointsCents: number;
}

/** The numbers copied from a 1099-INT. */
export interface Form1099IntValues {
	readonly kind: "1099-int";
	readonly payerName: string;
	readonly interestCents: number;
	readonly federalWithheldCents: number;
}

/** The numbers copied from a 1099-R. */
export interface Form1099RValues {
	readonly kind: "1099-r";
	readonly payerName: string;
	readonly grossCents: number;
	readonly taxableCents: number;
	readonly federalWithheldCents: number;
	/** The box 7 distribution code as printed: one or two characters, digits and capital letters ("7", "1B"). */
	readonly distributionCode: string;
}

/** The numbers copied from a 5498. */
export interface Form5498Values {
	readonly kind: "5498";
	readonly trusteeName: string;
	readonly iraContributionsCents: number;
	readonly fairMarketValueCents: number;
}

/** A childcare provider's statement for the year. */
export interface ChildcareValues {
	readonly kind: "childcare";
	readonly providerName: string;
	/** The provider's employer number `12-3456789`, or "". A person's Social Security number is never kept (MR-445). */
	readonly providerTaxId: string;
	readonly amountPaidCents: number;
	/** A label for the child ("Wednesday"), never a birth date or number. */
	readonly childLabel: string;
}

/** NEST 529 contributions for the year. */
export interface Nest529Values {
	readonly kind: "nest-529";
	/** A label for the account owner ("Morticia"). */
	readonly accountOwnerLabel: string;
	readonly amountCents: number;
}

/** The Nebraska motor vehicle tax and the part of it that is tax. */
export interface NeVehicleTaxValues {
	readonly kind: "ne-vehicle-tax";
	/** What was paid in all, from the county notice. */
	readonly totalPaidCents: number;
	/** The part of it the state's split names as the tax (typed from the notice; the app does no splitting). Not above the total. */
	readonly taxPortionCents: number;
}

/** Any form's numbers, told apart by `kind`. */
export type TaxValues =
	| W2Values
	| Form1098Values
	| Form1099IntValues
	| Form1099RValues
	| Form5498Values
	| ChildcareValues
	| Nest529Values
	| NeVehicleTaxValues;

/** A form's name for a field, so an error can sit on the box it is about. */
export type TaxField =
	| "employerName"
	| "employerEin"
	| "box1"
	| "box2"
	| "box3"
	| "box4"
	| "box5"
	| "box6"
	| "box7"
	| "box12"
	| "box16"
	| "box17"
	| "box2a"
	| "name"
	| "providerTaxId"
	| "amountPaid"
	| "childLabel"
	| "accountOwnerLabel"
	| "amount"
	| "totalPaid"
	| "taxPortion";

/** The checked values, or the mistakes and the first to fix. */
export type TaxValuesCheck =
	| { readonly ok: true; readonly values: TaxValues }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<TaxField, string>>>;
			/** The first field to fix, in the order the form shows them. */
			readonly first: TaxField;
	  };

/** What a form is called, in a sentence and as a short label, and the sentence that says where on the paper it comes from. */
export interface TaxFormWords {
	readonly label: string;
	readonly short: string;
	readonly help: string;
}

/** Each form's name and help. */
export const TAX_FORM_WORDS: Readonly<Record<TaxFormKind, TaxFormWords>> = {
	w2: {
		label: "W-2 wages",
		short: "W-2",
		help: "From an employer: what you were paid and what was withheld.",
	},
	"1098": {
		label: "1098 mortgage interest",
		short: "1098",
		help: "From the lender: interest, principal and insurance premiums.",
	},
	"1099-int": { label: "1099-INT interest", short: "1099-INT", help: "From a bank: interest paid to you." },
	"1099-r": {
		label: "1099-R retirement payout",
		short: "1099-R",
		help: "From a retirement account: money paid out.",
	},
	"5498": {
		label: "5498 IRA contributions",
		short: "5498",
		help: "From an IRA trustee: what was put in and what it is worth.",
	},
	childcare: {
		label: "Childcare statement",
		short: "Childcare",
		help: "From the childcare provider: what was paid for the year.",
	},
	"nest-529": {
		label: "NEST 529 contributions",
		short: "NEST 529",
		help: "Nebraska's college savings plan: what was put in.",
	},
	"ne-vehicle-tax": {
		label: "Nebraska motor vehicle tax",
		short: "Vehicle tax",
		help: "From the county notice: what was paid and the part that is tax.",
	},
};

/** One box, as the form and the worksheet name it. */
export interface TaxFieldWords<V> {
	readonly key: Exclude<keyof V, "kind">;
	/** "Box 1", or "" for a name that has no box. */
	readonly box: string;
	/** What the paper form calls it. */
	readonly label: string;
}

/** A W-2's boxes as the entry form and worksheet label them. */
export const W2_FIELDS: readonly TaxFieldWords<W2Values>[] = [
	{ key: "employerName", box: "", label: "Employer name" },
	{ key: "employerEin", box: "", label: "Employer ID number (EIN)" },
	{ key: "wagesCents", box: "Box 1", label: "Wages, tips, other compensation" },
	{ key: "federalWithheldCents", box: "Box 2", label: "Federal income tax withheld" },
	{ key: "ssWagesCents", box: "Box 3", label: "Social security wages" },
	{ key: "ssWithheldCents", box: "Box 4", label: "Social security tax withheld" },
	{ key: "medicareWagesCents", box: "Box 5", label: "Medicare wages and tips" },
	{ key: "medicareWithheldCents", box: "Box 6", label: "Medicare tax withheld" },
	{ key: "box12", box: "Box 12", label: "Codes" },
	{ key: "stateWagesCents", box: "Box 16", label: "State wages, tips, etc." },
	{ key: "stateWithheldCents", box: "Box 17", label: "State income tax" },
];

/** A 1098's fields, labelled. */
export const FORM_1098_FIELDS: readonly TaxFieldWords<Form1098Values>[] = [
	{ key: "lenderName", box: "", label: "Lender name" },
	{ key: "interestCents", box: "Box 1", label: "Mortgage interest received" },
	{ key: "principalCents", box: "Box 2", label: "Outstanding mortgage principal" },
	{ key: "insurancePremiumsCents", box: "Box 5", label: "Mortgage insurance premiums" },
	{ key: "pointsCents", box: "Box 6", label: "Points paid on purchase" },
];

/** A 1099-INT's fields, labelled. */
export const FORM_1099_INT_FIELDS: readonly TaxFieldWords<Form1099IntValues>[] = [
	{ key: "payerName", box: "", label: "Payer name" },
	{ key: "interestCents", box: "Box 1", label: "Interest income" },
	{ key: "federalWithheldCents", box: "Box 4", label: "Federal income tax withheld" },
];

/** A 1099-R's fields, labelled. */
export const FORM_1099_R_FIELDS: readonly TaxFieldWords<Form1099RValues>[] = [
	{ key: "payerName", box: "", label: "Payer name" },
	{ key: "grossCents", box: "Box 1", label: "Gross distribution" },
	{ key: "taxableCents", box: "Box 2a", label: "Taxable amount" },
	{ key: "federalWithheldCents", box: "Box 4", label: "Federal income tax withheld" },
	{ key: "distributionCode", box: "Box 7", label: "Distribution code" },
];

/** A 5498's fields, labelled. */
export const FORM_5498_FIELDS: readonly TaxFieldWords<Form5498Values>[] = [
	{ key: "trusteeName", box: "", label: "Trustee name" },
	{ key: "iraContributionsCents", box: "Box 1", label: "IRA contributions" },
	{ key: "fairMarketValueCents", box: "Box 5", label: "Fair market value of account" },
];

/** The childcare statement's fields, labelled. */
export const CHILDCARE_FIELDS: readonly TaxFieldWords<ChildcareValues>[] = [
	{ key: "providerName", box: "", label: "Provider name" },
	{ key: "providerTaxId", box: "", label: "Provider tax ID" },
	{ key: "amountPaidCents", box: "", label: "Amount paid" },
	{ key: "childLabel", box: "", label: "Child" },
];

/** The NEST 529 fields, labelled. */
export const NEST_529_FIELDS: readonly TaxFieldWords<Nest529Values>[] = [
	{ key: "accountOwnerLabel", box: "", label: "Account owner" },
	{ key: "amountCents", box: "", label: "Contributions" },
];

/** The vehicle tax fields, labelled. */
export const NE_VEHICLE_TAX_FIELDS: readonly TaxFieldWords<NeVehicleTaxValues>[] = [
	{ key: "totalPaidCents", box: "", label: "Total paid" },
	{ key: "taxPortionCents", box: "", label: "Portion that is tax" },
];

// ---------------------------------------------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------------------------------------------

/** What is wrong, one message per field. */
type Errors = Map<TaxField, string>;

const isCents = (n: number): boolean => Number.isSafeInteger(n) && n >= 0 && n <= TAX_MAX_CENTS;
const MONEY_WORDS = `Enter an amount from $0.00 to ${formatMoney(TAX_MAX_CENTS)}.`;

/** Checks one money box; a bad one is noted against `field` and reads as 0 so the rest can still be checked. */
function money(cents: number, field: TaxField, errors: Errors): number {
	if (isCents(cents)) return cents;
	errors.set(field, MONEY_WORDS);
	return 0;
}

function text(typed: string, field: TaxField, blank: string, errors: Errors): string {
	const result = taxTextCheck(typed, blank);
	if (result.ok) return result.text;
	errors.set(field, result.error);
	return "";
}

function ein(typed: string, field: TaxField, errors: Errors): string {
	const result: TextCheck = einCheck(typed);
	if (result.ok) return result.text;
	errors.set(field, result.error);
	return "";
}

/** Tested before the letters are capitalised: some letters capitalise to two (ß to SS). */
const BOX12_CODE = /^[A-Za-z]{1,2}$/u;
const DISTRIBUTION_CODE = /^[0-9A-Za-z]{1,2}$/u;

function box12(lines: readonly W2Box12[], errors: Errors): W2Box12[] {
	if (lines.length > W2_BOX12_MAX) {
		errors.set("box12", `A W-2 has room for ${String(W2_BOX12_MAX)} codes at most.`);
		return [];
	}
	const out: W2Box12[] = [];
	for (const line of lines) {
		const code = line.code.trim().toUpperCase();
		if (!BOX12_CODE.test(line.code.trim())) {
			errors.set("box12", "A code is one or two letters, like D or DD.");
			return [];
		}
		if (!isCents(line.cents)) {
			errors.set("box12", MONEY_WORDS);
			return [];
		}
		if (out.some((seen) => seen.code === code)) {
			errors.set("box12", `The code ${code} is listed twice. Add the amounts and list it once.`);
			return [];
		}
		out.push({ code, cents: line.cents });
	}
	return out;
}

/** Each kind's check, in the order its form shows the fields. A kind with an unknown `kind` never gets here (the type is closed). */
function check(input: TaxValues, errors: Errors): TaxValues {
	switch (input.kind) {
		case "w2":
			return {
				kind: "w2",
				employerName: text(input.employerName, "employerName", "Type the employer's name.", errors),
				employerEin: ein(input.employerEin, "employerEin", errors),
				wagesCents: money(input.wagesCents, "box1", errors),
				federalWithheldCents: money(input.federalWithheldCents, "box2", errors),
				ssWagesCents: money(input.ssWagesCents, "box3", errors),
				ssWithheldCents: money(input.ssWithheldCents, "box4", errors),
				medicareWagesCents: money(input.medicareWagesCents, "box5", errors),
				medicareWithheldCents: money(input.medicareWithheldCents, "box6", errors),
				box12: box12(input.box12, errors),
				stateWagesCents: money(input.stateWagesCents, "box16", errors),
				stateWithheldCents: money(input.stateWithheldCents, "box17", errors),
			};
		case "1098":
			return {
				kind: "1098",
				lenderName: text(input.lenderName, "name", "Type the lender's name.", errors),
				interestCents: money(input.interestCents, "box1", errors),
				principalCents: money(input.principalCents, "box2", errors),
				insurancePremiumsCents: money(input.insurancePremiumsCents, "box5", errors),
				pointsCents: money(input.pointsCents, "box6", errors),
			};
		case "1099-int":
			return {
				kind: "1099-int",
				payerName: text(input.payerName, "name", "Type the payer's name.", errors),
				interestCents: money(input.interestCents, "box1", errors),
				federalWithheldCents: money(input.federalWithheldCents, "box4", errors),
			};
		case "1099-r": {
			const code = input.distributionCode.trim().toUpperCase();
			const payerName = text(input.payerName, "name", "Type the payer's name.", errors);
			const grossCents = money(input.grossCents, "box1", errors);
			const taxableCents = money(input.taxableCents, "box2a", errors);
			const federalWithheldCents = money(input.federalWithheldCents, "box4", errors);
			if (!DISTRIBUTION_CODE.test(input.distributionCode.trim()))
				errors.set("box7", "A distribution code is one or two characters, like 7 or 1B.");
			return {
				kind: "1099-r",
				payerName,
				grossCents,
				taxableCents,
				federalWithheldCents,
				distributionCode: code,
			};
		}
		case "5498":
			return {
				kind: "5498",
				trusteeName: text(input.trusteeName, "name", "Type the trustee's name.", errors),
				iraContributionsCents: money(input.iraContributionsCents, "box1", errors),
				fairMarketValueCents: money(input.fairMarketValueCents, "box5", errors),
			};
		case "childcare": {
			return {
				kind: "childcare",
				providerName: text(input.providerName, "name", "Type the provider's name.", errors),
				providerTaxId: ein(input.providerTaxId, "providerTaxId", errors),
				amountPaidCents: money(input.amountPaidCents, "amountPaid", errors),
				childLabel: text(input.childLabel, "childLabel", "Say which child (a first name is fine).", errors),
			};
		}
		case "nest-529":
			return {
				kind: "nest-529",
				accountOwnerLabel: text(
					input.accountOwnerLabel,
					"accountOwnerLabel",
					"Say whose account it is.",
					errors,
				),
				amountCents: money(input.amountCents, "amount", errors),
			};
		case "ne-vehicle-tax": {
			const totalPaidCents = money(input.totalPaidCents, "totalPaid", errors);
			const taxPortionCents = money(input.taxPortionCents, "taxPortion", errors);
			if (!errors.has("totalPaid") && !errors.has("taxPortion") && taxPortionCents > totalPaidCents) {
				errors.set("taxPortion", "The part that is tax can't be more than the total paid.");
			}
			return { kind: "ne-vehicle-tax", totalPaidCents, taxPortionCents };
		}
	}
}

/**
 * The sentence for a childcare form saved with no provider tax ID (MR-445). It is a warning, not a mistake: the form can still be saved
 * and marked entered. Shown on the entry screen, the checklist row and the worksheet row.
 */
export const CHILDCARE_NO_TAX_ID_WARNING =
	"No provider tax ID is saved. H&R Block will ask for it. If the provider is a person, their number isn't stored here: keep it where it already lives.";

/** What to flag on a form that is fine to save but may need a second look, by field. Empty when there is nothing to say. */
export type TaxValuesWarnings = Readonly<Partial<Record<TaxField, string>>>;

/** The warnings for one form's values (a form with a mistake is refused by {@link taxValuesCheck} instead). */
export function taxValuesWarnings(values: TaxValues): TaxValuesWarnings {
	if (values.kind === "childcare" && values.providerTaxId.trim() === "")
		return { providerTaxId: CHILDCARE_NO_TAX_ID_WARNING };
	return {};
}

/** The one warning sentence for a form, or "" when it has none. */
export function taxValuesWarning(values: TaxValues | undefined): string {
	if (values === undefined) return "";
	return Object.values(taxValuesWarnings(values)).at(0) ?? "";
}

const FIELD_ORDER: readonly TaxField[] = [
	"employerName",
	"employerEin",
	"name",
	"providerTaxId",
	"accountOwnerLabel",
	"box1",
	"box2",
	"box2a",
	"box3",
	"box4",
	"box5",
	"box6",
	"box7",
	"box12",
	"box16",
	"box17",
	"amountPaid",
	"childLabel",
	"amount",
	"totalPaid",
	"taxPortion",
];

/**
 * Checks and tidies the numbers and words copied off one form. Every money box is whole cents from $0.00 to
 * {@link TAX_MAX_CENTS}; every name or label is plain text, 1 to 60 characters, and never shaped like a Social Security number;
 * an employer or provider number is `12-3456789` or blank. Returns the values as they would be saved, or what to fix, with the
 * first field to fix. It does no tax maths.
 */
export function taxValuesCheck(input: TaxValues): TaxValuesCheck {
	const errors: Errors = new Map();
	const values = check(input, errors);
	const first = FIELD_ORDER.find((field) => errors.has(field));
	if (first !== undefined) return { ok: false, errors: Object.fromEntries(errors), first };
	return { ok: true, values };
}
