/**
 * The Debts form as plain text and the check on it. What is typed is read into cents and basis points here (no floats: whole digits
 * only), then core's `debtCheck` decides, so the page and the Worker refuse the same things in the same words. Which fields a kind
 * shows is {@link DEBT_FORM_FIELDS}; a field a kind doesn't show is never sent (the form also clears it when the kind changes).
 */

import {
	aprText,
	centsInputText,
	DEBT_KINDS,
	debtCheck,
	isPlanKind,
	parseAmountText,
	parseRateText,
	type Debt,
	type DebtField,
	type DebtInput,
	type DebtKind,
} from "@home-budget/core";

/** A debt as typed. */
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
	/** This is the family loan (only for money owed to a person): tagged money in and out change its balance. */
	readonly tracksFamilyLoan: boolean;
	/** In the household's debt management plan (a credit card or a loan only): the rate and payment are then the plan's. */
	readonly inPlan: boolean;
	/** The word a Ledger note types after `#` to move this balance (MR-484), as typed; "" for none. */
	readonly tag: string;
}

/** The message under each box of the debt form that has a mistake. */
export type DebtFormErrors = Readonly<Partial<Record<DebtField, string>>>;

/** What a kind shows beyond the name, kind, balance and payment. */
export interface KindFields {
	readonly apr: "required" | "optional" | "none";
	readonly endDate: "required" | "optional" | "none";
	readonly promoDeadline: boolean;
	readonly deferred: boolean;
	/** A payment of more than $0.00 is required (money owed to a person may have none). */
	readonly paymentRequired: boolean;
	/** The "This is the family loan" box (money owed to a person only). */
	readonly familyLoan: boolean;
}

/** The fields each kind's form shows: exactly the ones core's `debtCheck` accepts for that kind (a test checks it). */
export const DEBT_FORM_FIELDS: Readonly<Record<DebtKind, KindFields>> = {
	fixed_term: {
		apr: "optional",
		endDate: "required",
		promoDeadline: false,
		deferred: false,
		paymentRequired: true,
		familyLoan: false,
	},
	installment: {
		apr: "required",
		endDate: "required",
		promoDeadline: false,
		deferred: false,
		paymentRequired: true,
		familyLoan: false,
	},
	revolving: {
		apr: "required",
		endDate: "none",
		promoDeadline: false,
		deferred: false,
		paymentRequired: true,
		familyLoan: false,
	},
	promo_purchase: {
		apr: "required",
		endDate: "none",
		promoDeadline: true,
		deferred: true,
		paymentRequired: true,
		familyLoan: false,
	},
	managed_plan: {
		apr: "optional",
		endDate: "optional",
		promoDeadline: false,
		deferred: false,
		paymentRequired: true,
		familyLoan: false,
	},
	informal: {
		apr: "none",
		endDate: "none",
		promoDeadline: false,
		deferred: false,
		paymentRequired: false,
		familyLoan: true,
	},
};

/** The order of the boxes, which decides where focus lands after a failed save. */
export const DEBT_FORM_ORDER: readonly DebtField[] = [
	"name",
	"kind",
	"plan",
	"balance",
	"apr",
	"minimum",
	"endDate",
	"promoDeadline",
	"deferredInterest",
	"tag",
	"familyLoan",
];

/** The form for adding a debt. */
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
	tracksFamilyLoan: false,
	inPlan: false,
	tag: "",
});

/** The kinds the form offers: all of them, or only a credit card and a loan once the debt is in the plan. */
export const kindsFor = (inPlan: boolean): readonly DebtKind[] =>
	DEBT_KINDS.filter((kind) => !inPlan || isPlanKind(kind));

/** The form for a saved debt (what a person edits starts from what is saved). */
export function debtFormOf(debt: Debt, recurringId: string | null): DebtFormInput {
	return {
		name: debt.name,
		kind: debt.kind,
		balanceText: centsInputText(debt.balanceCents),
		// A rate of 0 in the plan is a rate (the agency waived it), so it reads "0" (a plan debt needs a typed rate). Elsewhere 0% and a blank rate are the same
		// thing ("none", saved as 0), so a 0% debt outside the plan reads blank and saving it again changes nothing.
		aprText:
			debt.kind === "informal"
				? ""
				: debt.aprBp === 0
					? debt.planId === undefined
						? ""
						: "0"
					: aprText(debt.aprBp).replace("%", ""),
		minimumText: debt.minimumCents === 0 ? "" : centsInputText(debt.minimumCents),
		endDate: debt.endDate ?? "",
		promoDeadline: debt.promoDeadline ?? "",
		deferredText: debt.deferredInterestCents === 0 ? "" : centsInputText(debt.deferredInterestCents),
		recurringId: recurringId ?? "",
		tracksFamilyLoan: debt.tracksFamilyLoan === true,
		inPlan: debt.planId !== undefined,
		tag: debt.tag ?? "",
	};
}

/** A debt form that is ready to send, or its mistakes. */
export type DebtFormRead =
	| {
			readonly ok: true;
			/** What is sent as the debt (the plan is sent beside it as `planId`). */
			readonly input: DebtInput;
			readonly inPlan: boolean;
	  }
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
		...(shows.familyLoan && form.tracksFamilyLoan ? { tracksFamilyLoan: true } : {}),
		...(form.tag.trim() === "" ? {} : { tag: form.tag }),
	};
	const inPlan = form.inPlan;
	const checked = debtCheck({ ...input, inPlan });
	// A typed problem is shown, and core's words for the other fields with it.
	const merged: Partial<Record<DebtField, string>> = { ...(checked.ok ? {} : checked.errors), ...errors };
	const first = DEBT_FORM_ORDER.find((field) => Object.hasOwn(merged, field));
	if (first !== undefined) return { ok: false, errors: merged, first };
	return { ok: true, input, inPlan };
}
