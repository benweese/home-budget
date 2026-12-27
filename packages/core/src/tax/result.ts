/**
 * The year's result (MR-454): what the finished return says, typed by the admin and read by both people. A year has at most one:
 * a **refund** (money coming in) or **owed** (money going out, MR-160), and an amount in whole cents. It is typed from the return;
 * the app never works it out. Pure: no database, no clock.
 */

import { formatMoney } from "../format.ts";
import { TAX_MAX_CENTS } from "./forms.ts";

/** A year ends in money back or money due (MR-454). */
export const TAX_RESULT_KINDS = ["refund", "owed"] as const;
/** Refund or owed. */
export type TaxResultKind = (typeof TAX_RESULT_KINDS)[number];

/** The finished return's result, typed by the admin. */
export interface TaxResult {
	readonly kind: TaxResultKind;
	/** Whole cents, $0.00 up to {@link TAX_MAX_CENTS}. */
	readonly cents: number;
}

/** A field of the result form. */
export type TaxResultField = "resultKind" | "resultAmount";

/** The checked result, or the mistakes. */
export type TaxResultCheck =
	| { readonly ok: true; readonly result: TaxResult }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<TaxResultField, string>>>;
			readonly first: TaxResultField;
	  };

/** The result as a page shows it: the words, and the parts the page draws as money. */
export interface TaxResultView {
	readonly kind: TaxResultKind;
	readonly cents: number;
	/** What the page's money figure is given: refund in (positive), owed out (negative, MR-160); never -0. */
	readonly signedCents: number;
	/** "Refund" or "Owed". */
	readonly label: string;
	/** "Refund: $1,200.00" or "Owed: $300.00"; draw `signedCents` as the figure: owed is money out, MR-160. */
	readonly text: string;
}

/** The word shown for each kind. */
export const TAX_RESULT_LABELS: Readonly<Record<TaxResultKind, string>> = { refund: "Refund", owed: "Owed" };

const KIND_WORDS = "Say whether it is a refund or an amount owed.";
const AMOUNT_WORDS = `Enter an amount from $0.00 to ${formatMoney(TAX_MAX_CENTS)}.`;

/** Checks a typed result: a kind of `refund` or `owed`, and whole cents from $0.00 to {@link TAX_MAX_CENTS}. */
export function taxResultCheck(input: { readonly kind: string; readonly cents: number }): TaxResultCheck {
	const errors: Partial<Record<TaxResultField, string>> = {};
	const kind = TAX_RESULT_KINDS.find((candidate) => candidate === input.kind);
	if (kind === undefined) errors.resultKind = KIND_WORDS;
	if (!Number.isSafeInteger(input.cents) || input.cents < 0 || input.cents > TAX_MAX_CENTS)
		errors.resultAmount = AMOUNT_WORDS;
	if (kind === undefined || errors.resultAmount !== undefined) {
		return { ok: false, errors, first: errors.resultKind === undefined ? "resultAmount" : "resultKind" };
	}
	return { ok: true, result: { kind, cents: input.cents } };
}

/** The result in words, with the signed amount to draw as money. */
export function taxResultView(result: TaxResult): TaxResultView {
	const label = TAX_RESULT_LABELS[result.kind];
	const signedCents = result.kind === "owed" && result.cents !== 0 ? -result.cents : result.cents;
	return {
		kind: result.kind,
		cents: result.cents,
		signedCents,
		label,
		text: `${label}: ${formatMoney(result.cents)}`,
	};
}
