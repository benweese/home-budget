/**
 * Fund envelopes (MR-135): money someone else gave the household for a purpose (a gift fund, a relative's holiday money). A fund
 * is shown as a tally: **put in, less spent, less given back**. Everyone sees a fund unless it is private. Deposits are typed in
 * by hand (a money-in entry tagged to the fund) and so is a "check back" (money out tagged to the fund and marked as a return);
 * spending is any ordinary charge tagged to it. A reimbursement from savings is a money movement with no envelope, so it is
 * internal and never changes the tally.
 *
 * The numbers themselves come from `envelopeSummary` (`envelopes.ts`). This file words the tally, says when the settlement line
 * shows ("Check back $X." / "Ask for $X more."), and checks the two forms that put money in or give it back. Pure: nothing here
 * reads or writes a database, and the Worker runs the same checks again on its own rows.
 */

import { compareDates, isIsoDate, type IsoDate } from "./dates.ts";
import type { FundFigures } from "./envelopes.ts";
import { formatMoney, parseAmountText } from "./format.ts";

export type { FundFigures } from "./envelopes.ts";

/** The most one deposit or check back may be, in cents (the same ceiling as an envelope's total). */
export const FUND_MAX_CENTS = 100_000_000;
/** The longest note on a deposit or a check back. */
export const FUND_MAX_NOTE = 80;
/** The note a deposit or a check back gets when none is typed. */
export const FUND_DEFAULT_NOTE = { deposit: "Fund deposit", return: "Fund check back" } as const;

export type FundMoneyKind = "deposit" | "return";

/** What a fund's row shows: its three parts and the tally, as cents. */
export interface FundTally extends FundFigures {
	/** Put in, less spent, less given back. Under 0 when more was spent than came in. */
	readonly tally: number;
}

/** The tally of a fund's figures. */
export const fundTally = (figures: FundFigures): FundTally => ({
	...figures,
	tally: figures.putIn - figures.spent - figures.returned,
});

/**
 * The settlement line, once the fund is over (its last day has passed, or it is closed): what is left goes back to the giver
 * ("Check back $X."), or more is needed when the fund was overspent ("Ask for $X more."). Before then, and when the tally is
 * exactly 0, it says nothing is due, or nothing at all while the fund is still running.
 */
export function fundSettlement(
	figures: FundFigures,
	over: boolean,
): { readonly kind: "none" | "check-back" | "ask-more" | "even"; readonly text: string } {
	if (!over) return { kind: "none", text: "" };
	const { tally } = fundTally(figures);
	if (tally > 0) return { kind: "check-back", text: `Check back ${formatMoney(tally)}.` };
	if (tally < 0) return { kind: "ask-more", text: `Ask for ${formatMoney(-tally)} more.` };
	return { kind: "even", text: "Nothing to settle." };
}

/** The tally in a sentence: "$250.00 in, $90.00 spent, $0.00 given back: $160.00 left." */
export function fundSentence(figures: FundFigures): string {
	const { tally } = fundTally(figures);
	const left = tally < 0 ? `${formatMoney(-tally)} over` : `${formatMoney(tally)} left`;
	return `${formatMoney(figures.putIn)} in, ${formatMoney(figures.spent)} spent, ${formatMoney(figures.returned)} given back: ${left}.`;
}

// ---------------------------------------------------------------------------------------------------------------
// The two forms: put money in, give money back
// ---------------------------------------------------------------------------------------------------------------

export type FundMoneyField = "amount" | "day" | "note";

/** What is typed. The day is text from a date field ("" = none yet). */
export interface FundMoneyInput {
	readonly amountText: string;
	readonly day: string;
	readonly note: string;
}

/** The write: the fields as checked. */
export interface FundMoneyRequest {
	readonly kind: FundMoneyKind;
	readonly cents: number;
	readonly day: IsoDate;
	/** What is typed, trimmed ("" when nothing). The entry's own note is {@link fundEntryNote}. */
	readonly note: string;
}

export type FundMoneyCheck =
	| { readonly ok: true; readonly request: FundMoneyRequest }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<FundMoneyField, string>>>;
			/** The first field to fix, in the order the form shows them. */
			readonly first: FundMoneyField;
	  };

/** What the check knows besides the form: the fund's first day and what it holds now. */
export interface FundMoneyFacts {
	readonly today: IsoDate;
	/** The fund's first day: money dated before it is not counted, so it is refused. */
	readonly start: IsoDate;
	/** The tally now: a check back can't be more than this. */
	readonly tallyCents: number;
}

const FIELD_ORDER = ["amount", "day", "note"] as const satisfies readonly FundMoneyField[];

const NOTHING_TO_RETURN = "The fund holds nothing to give back.";

const dayWords = (day: IsoDate): string => {
	const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
	return `${months.at(Number(day.slice(5, 7)) - 1) ?? ""} ${String(Number(day.slice(8, 10)))}, ${day.slice(0, 4)}`;
};

/** Blank starting values: today's date, nothing else. */
export const blankFundMoneyForm = (today: IsoDate): FundMoneyInput => ({
	amountText: "",
	day: today,
	note: "",
});

/**
 * Checks a deposit or a check back before anything is sent: an amount over $0 in whole cents (and for a check back no more
 * than the fund holds), a real day that isn't before the fund's first day, and a short note. Each mistake is on its own field.
 */
export function fundMoneyCheck(
	kind: FundMoneyKind,
	facts: FundMoneyFacts,
	input: FundMoneyInput,
): FundMoneyCheck {
	const errors: Partial<Record<FundMoneyField, string>> = {};
	const amount = parseAmountText(input.amountText);
	let cents = 0;
	if ("problem" in amount) errors.amount = amount.problem;
	else if (amount.cents <= 0) errors.amount = "Enter an amount more than $0.";
	else if (amount.cents > FUND_MAX_CENTS) {
		errors.amount = `Keep it to ${formatMoney(FUND_MAX_CENTS)} or less.`;
	} else if (kind === "return" && facts.tallyCents <= 0) errors.amount = NOTHING_TO_RETURN;
	else if (kind === "return" && amount.cents > facts.tallyCents) {
		errors.amount = `The fund holds only ${formatMoney(facts.tallyCents)}. Give back that much or less.`;
	} else cents = amount.cents;

	const day = isIsoDate(input.day) ? input.day : undefined;
	if (day === undefined) errors.day = input.day === "" ? "Pick a day." : "Pick a real day.";
	else if (compareDates(day, facts.start) < 0) {
		errors.day = `Pick ${dayWords(facts.start)} or later: that is the fund's first day.`;
	}

	const note = input.note.trim();
	if (note.length > FUND_MAX_NOTE)
		errors.note = `Keep the note to ${String(FUND_MAX_NOTE)} characters or fewer.`;

	const first = FIELD_ORDER.find((field) => Object.keys(errors).includes(field));
	if (first !== undefined) return { ok: false, errors, first };
	if (day === undefined) throw new RangeError("a checked form lost its day");
	return { ok: true, request: { kind, cents, day, note } };
}

/**
 * The note a deposit or a check back is written with: what was typed (or the default words), then the fund's tag, so the entry
 * reads like any other tagged to the fund. A private fund's tag is masked in every other person's view, as always.
 */
export function fundEntryNote(request: Pick<FundMoneyRequest, "kind" | "note">, tag: string): string {
	const words = request.note === "" ? FUND_DEFAULT_NOTE[request.kind] : request.note;
	return `${words} #${tag}`;
}

/** What the entry's amount is: a deposit comes in (positive), a check back goes out (negative). */
export const fundEntryAmount = (request: Pick<FundMoneyRequest, "kind" | "cents">): number =>
	request.kind === "deposit" ? request.cents : -request.cents;
