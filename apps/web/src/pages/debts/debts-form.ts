/**
 * The Debts form as plain text and the check on it. What is typed is read into cents and basis points here (no floats: whole digits
 * only), then core's `debtCheck` decides, so the page and the Worker refuse the same things in the same words. Which fields a kind
 * shows is {@link DEBT_FORM_FIELDS}; a field a kind doesn't show is never sent (the form also clears it when the kind changes).
 */

import {
	aprText,
	debtCheck,
	parseAmountText,
	type Debt,
	type DebtField,
	type DebtInput,
	type DebtKind,
} from "@home-budget/core";

export interface DebtFormInput {
	readonly name: string;
	readonly kind: DebtKind;
	/** Dollars, as typed. */
	readonly balanceText: string;
	/** A percent, as typed ("24.99"). */
	readonly aprText: string;
	readonly minimumText: string;
	/** `YYYY-MM-DD` or "". */
	readonly endDate: string;
	readonly promoDeadline: string;
	readonly deferredText: string;
	/** The recurring item that pays it, or "" for none. */
	readonly recurringId: string;
}

export type DebtFormErrors = Readonly<Partial<Record<DebtField, string>>>;

/** What a kind shows beyond the name, kind, balance and payment. */
export interface KindFields {
	readonly apr: "required" | "optional" | "none";
	readonly endDate: "required" | "optional" | "none";
	readonly promoDeadline: boolean;
	readonly deferred: boolean;
	/** A payment of more than $0.00 is required (money owed to a person may have none). */
	readonly paymentRequired: boolean;
}

/** The fields each kind's form shows: exactly the ones core's `debtCheck` accepts for that kind (a test checks it). */
export const DEBT_FORM_FIELDS: Readonly<Record<DebtKind, KindFields>> = {
	fixed_term: {
		apr: "optional",
		endDate: "required",
		promoDeadline: false,
		deferred: false,
		paymentRequired: true,
	},
	installment: {
		apr: "required",
		endDate: "required",
		promoDeadline: false,
		deferred: false,
		paymentRequired: true,
	},
	revolving: {
		apr: "required",
		endDate: "none",
		promoDeadline: false,
		deferred: false,
		paymentRequired: true,
	},
	promo_purchase: {
		apr: "required",
		endDate: "none",
		promoDeadline: true,
		deferred: true,
		paymentRequired: true,
	},
	managed_plan: {
		apr: "optional",
		endDate: "optional",
		promoDeadline: false,
		deferred: false,
		paymentRequired: true,
	},
	informal: { apr: "none", endDate: "none", promoDeadline: false, deferred: false, paymentRequired: false },
};

export const DEBT_FORM_ORDER: readonly DebtField[] = [
	"name",
	"kind",
	"balance",
	"apr",
	"minimum",
	"endDate",
	"promoDeadline",
	"deferredInterest",
];

export const blankDebtForm = (): DebtFormInput => ({
	name: "",
	kind: "revolving",
	balanceText: "",
	aprText: "",
	minimumText: "",
	endDate: "",
	promoDeadline: "",
	deferredText: "",
	recurringId: "",
});

/** Whole cents as typed dollars: 12050 -> "120.50". */
export function centsText(cents: number): string {
	const whole = Math.trunc(cents / 100);
	return `${String(whole)}.${String(cents - whole * 100).padStart(2, "0")}`;
}

/** The form for a saved debt (what a person edits starts from what is saved). */
export function debtFormOf(debt: Debt, recurringId: string | null): DebtFormInput {
	return {
		name: debt.name,
		kind: debt.kind,
		balanceText: centsText(debt.balanceCents),
		aprText: debt.kind === "informal" || debt.aprBp === 0 ? "" : aprText(debt.aprBp).replace("%", ""),
		minimumText: debt.minimumCents === 0 ? "" : centsText(debt.minimumCents),
		endDate: debt.endDate ?? "",
		promoDeadline: debt.promoDeadline ?? "",
		deferredText: debt.deferredInterestCents === 0 ? "" : centsText(debt.deferredInterestCents),
		recurringId: recurringId ?? "",
	};
}

/** A yearly rate as typed ("24.99", "5%", "0"): whole basis points, or a problem. Blank is no rate. */
export function parseRateText(
	text: string,
): { readonly basisPoints: number | undefined } | { readonly problem: string } {
	const clean = text.replace(/[%\s]/g, "");
	if (clean === "") return { basisPoints: undefined };
	// eslint-disable-next-line security/detect-unsafe-regex -- digit runs of at most three and two, anchored at both ends
	const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(clean);
	if (match === null) return { problem: "Enter a yearly rate like 24.99 (0 if there is none)." };
	return { basisPoints: Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0")) };
}

export type DebtFormRead =
	| { readonly ok: true; readonly input: DebtInput }
	| { readonly ok: false; readonly errors: DebtFormErrors; readonly first: DebtField };

/** Reads the form: the typed text into numbers (only the fields the kind shows), then core's check. */
export function debtFormRead(form: DebtFormInput): DebtFormRead {
	const shows = DEBT_FORM_FIELDS[form.kind];
	const errors: Partial<Record<DebtField, string>> = {};

	let balanceCents = 0;
	const balance = parseAmountText(form.balanceText);
	if ("problem" in balance) errors.balance = balance.problem;
	else balanceCents = balance.cents;

	let minimumCents = 0;
	if (form.minimumText.trim() !== "") {
		const minimum = parseAmountText(form.minimumText);
		if ("problem" in minimum) errors.minimum = minimum.problem;
		else minimumCents = minimum.cents;
	}

	let aprBp: number | undefined;
	if (shows.apr !== "none") {
		const rate = parseRateText(form.aprText);
		if ("problem" in rate) errors.apr = rate.problem;
		else aprBp = rate.basisPoints;
	}

	let deferredInterestCents: number | undefined;
	if (shows.deferred && form.deferredText.trim() !== "") {
		const deferred = parseAmountText(form.deferredText);
		if ("problem" in deferred) errors.deferredInterest = deferred.problem;
		else deferredInterestCents = deferred.cents;
	}

	const input: DebtInput = {
		name: form.name,
		kind: form.kind,
		balanceCents,
		minimumCents,
		...(aprBp === undefined ? {} : { aprBp }),
		...(shows.endDate === "none" || form.endDate === "" ? {} : { endDate: form.endDate }),
		...(!shows.promoDeadline || form.promoDeadline === "" ? {} : { promoDeadline: form.promoDeadline }),
		...(deferredInterestCents === undefined ? {} : { deferredInterestCents }),
	};
	const checked = debtCheck(input);
	// A typed problem is shown, and core's words for the other fields with it.
	const merged: Partial<Record<DebtField, string>> = { ...(checked.ok ? {} : checked.errors), ...errors };
	const first = DEBT_FORM_ORDER.find((field) => Object.hasOwn(merged, field));
	if (first !== undefined) return { ok: false, errors: merged, first };
	return { ok: true, input };
}
