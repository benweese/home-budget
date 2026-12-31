/**
 * The plan form's two pulls from checking (MR-508) as plain text, and the check on what is typed. A slot picks nothing, an existing bill
 * on the Recurring items list, or "Add it for me" with an amount and a day. The Worker checks the same again (core's `newPlanPullsCheck`).
 */

import { parseAmountText, type NewPlanPull, type PlanPullField } from "@home-budget/core";

/** The select's value for "Add it for me". A bill's id never starts with a plus. */
export const ADD_PULL = "+new";

/** One pull as picked and typed. */
export interface PullForm {
	/** "" for none, {@link ADD_PULL}, or a bill's id. */
	readonly choice: string;
	readonly amountText: string;
	readonly dayText: string;
}

/** A slot holding `recurringId` (or nothing). */
export const pullOf = (recurringId: string | null): PullForm => ({
	choice: recurringId ?? "",
	amountText: "",
	dayText: "",
});

/** What one slot sends: a bill's id (or null for none), or a bill to add. */
export type PullSent = { readonly recurringId: string | null } | { readonly add: NewPlanPull };

/** The two slots ready to send, or what to fix. */
export type PlanPullsRead =
	| { readonly ok: true; readonly pulls: readonly [PullSent, PullSent] }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<PlanPullField | "recurring2", string>>>;
			readonly first: PlanPullField | "recurring2";
	  };

const FIELDS = [
	["pullAmount1", "pullDay1"],
	["pullAmount2", "pullDay2"],
] as const;

/** Reads the two slots: the typed amount into cents and the day into a number, and one bill can't be picked twice. */
export function planPullsRead(pulls: readonly [PullForm, PullForm]): PlanPullsRead {
	const errors: Partial<Record<PlanPullField | "recurring2", string>> = {};
	const read = (form: PullForm, slot: 0 | 1): PullSent => {
		if (form.choice !== ADD_PULL) return { recurringId: form.choice === "" ? null : form.choice };
		const [amountField, dayField] = FIELDS[slot];
		const amount = parseAmountText(form.amountText);
		let amountCents = 0;
		if ("problem" in amount) errors[amountField] = amount.problem;
		else if (amount.cents === 0) errors[amountField] = "Enter an amount more than $0.00.";
		else amountCents = amount.cents;
		const text = form.dayText.trim();
		const day = /^[0-9]{1,2}$/.test(text) ? Number(text) : 0;
		if (day < 1 || day > 31) errors[dayField] = "Enter a day from 1 to 31.";
		return { add: { amountCents, day } };
	};
	const sent = [read(pulls[0], 0), read(pulls[1], 1)] as const;
	const [one, two] = pulls;
	if (two.choice !== "" && two.choice !== ADD_PULL && two.choice === one.choice)
		errors.recurring2 = "That is the same bill twice. Pick a different one for the second pull.";
	const order = ["pullAmount1", "pullDay1", "recurring2", "pullAmount2", "pullDay2"] as const;
	const first = order.find((field) => errors[field] !== undefined);
	return first === undefined ? { ok: true, pulls: sent } : { ok: false, errors, first };
}
