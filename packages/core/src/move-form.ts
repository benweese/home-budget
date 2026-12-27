/**
 * The "Move money" form's checks (MR-051), done before anything is sent so each mistake sits on its own field:
 * nothing picked, the same envelope twice, an amount that can't be read or isn't more than $0, more than From has
 * left, and stale numbers. `partnerMove` runs the same rules again on the server's numbers; this is the early,
 * friendlier copy, and a request it passes is one `partnerMove` writes (the tests hold the two together).
 */

import { formatMoney, parseAmountText } from "./format.ts";
import { MOVE_STALE, type MoveOption, type MoveRequest, type PartnerHome } from "./partner.ts";

/** A field of the Move money form. */
export type MoveFormField = "from" | "to" | "amount";

/** What the person picked and typed. A blank id is "not picked yet". */
export interface MoveFormInput {
	readonly fromId: string;
	readonly toId: string;
	readonly amountText: string;
}

/** A move ready to send, or what to fix (MR-051). */
export type MoveFormCheck =
	| { readonly ok: true; readonly request: MoveRequest }
	| {
			readonly ok: false;
			/** A plain-words problem for each field that has one. */
			readonly errors: Readonly<Partial<Record<MoveFormField, string>>>;
			/** A problem with the form as a whole (stale numbers). */
			readonly notice?: string;
			/** The first field to fix, in the order the form shows them; none when only the notice is left. */
			readonly first?: MoveFormField;
	  };

const enoughLeft = (from: MoveOption, cents: number): string | undefined => {
	if (from.leftCents === undefined) return `${from.label} has no amount set for this week.`;
	if (cents <= from.leftCents) return undefined;
	return from.leftCents === 0
		? `${from.label} has nothing left this week.`
		: `${from.label} only has ${formatMoney(from.leftCents)} left.`;
};

/** Checks the form against the page's data; a good one comes back as the request to send. */
export function moveFormCheck(home: PartnerHome, input: MoveFormInput): MoveFormCheck {
	const { options } = home.moveForm;
	const from = options.find((o) => o.value === input.fromId);
	const to = options.find((o) => o.value === input.toId);
	const errors: Partial<Record<MoveFormField, string>> = {};
	if (from === undefined) errors.from = "Pick the envelope to take it from.";
	if (to === undefined) errors.to = "Pick the envelope to put it in.";
	else if (from !== undefined && from.value === to.value)
		errors.to = "Pick a different envelope to put it in.";

	const amount = parseAmountText(input.amountText);
	let cents = 0;
	if ("problem" in amount) errors.amount = amount.problem;
	else if (amount.cents <= 0) errors.amount = "Enter an amount more than $0.";
	else {
		cents = amount.cents;
		// Only worth saying once From is a real choice.
		const short = from === undefined ? undefined : enoughLeft(from, cents);
		if (short !== undefined) errors.amount = short;
	}

	// The first to fix, in the order the form shows them.
	const first: MoveFormField | undefined =
		errors.from !== undefined
			? "from"
			: errors.to !== undefined
				? "to"
				: errors.amount !== undefined
					? "amount"
					: undefined;
	if (first !== undefined || home.freshness.stale) {
		return {
			ok: false,
			errors,
			...(home.freshness.stale ? { notice: MOVE_STALE } : {}),
			...(first === undefined ? {} : { first }),
		};
	}
	// Both picks are real here (a missing one is an error above).
	return { ok: true, request: { fromEnvelopeId: input.fromId, toEnvelopeId: input.toId, cents } };
}
