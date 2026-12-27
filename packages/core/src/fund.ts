/**
 * Fund envelopes (MR-135): money held in savings for a purpose (a gift fund, a relative's holiday money, a baby fund). A fund starts
 * with an amount that lives in savings, so it is on the envelope and never in the Ledger's account. Charges tagged to the fund
 * are paid from checking: each comes off what the fund has left and adds to what savings owes checking. Money in tagged to the
 * fund is that debt being paid back from savings: it brings the owed amount down and never raises the fund. A "check back" is money
 * out marked as a return, so it also comes off the fund. Everyone sees a fund unless it is private.
 *
 * The numbers themselves come from `envelopeSummary` (`envelopes.ts`). This file words them, says when the settlement line shows
 * ("Move $X from savings to checking."), and checks the two forms that pay checking back or give money back. Pure: nothing here
 * reads or writes a database, and the Worker runs the same checks again on its own rows.
 */

import { compareDates, isIsoDate, type IsoDate } from "./dates.ts";
import type { FundFigures } from "./envelopes.ts";
import { formatMoney, MINUS, parseAmountText } from "./format.ts";

export type { FundFigures } from "./envelopes.ts";

/** The most one deposit or check back may be, in cents (the same ceiling as an envelope's total). */
export const FUND_MAX_CENTS = 100_000_000;
/** The longest note on a deposit or a check back. */
export const FUND_MAX_NOTE = 80;
/** The note a deposit or a check back gets when none is typed. */
export const FUND_DEFAULT_NOTE = { deposit: "Back from savings", return: "Fund check back" } as const;

/** Paying checking back from savings, or giving fund money back (MR-135). */
export type FundMoneyKind = "deposit" | "return";

/** What a fund's row shows: its four parts, what is left and what savings owes checking, as cents. */
export interface FundTally extends FundFigures {
	/** Start, less spent, less given back. Under 0 when more was spent than the fund started with. */
	readonly tally: number;
	/**
	 * What savings owes checking: spent and given back (paid from checking), less what has come back. Under 0 when more came back
	 * than was paid out (checking is ahead).
	 */
	readonly owed: number;
}

/** The tally of a fund's figures. A correction (MR-138) comes off what is left and adds to what is owed, like spending. */
export const fundTally = (figures: FundFigures): FundTally => {
	const adjusted = figures.adjusted ?? 0;
	return {
		...figures,
		tally: figures.start - figures.spent - figures.returned - adjusted,
		owed: figures.spent + figures.returned + adjusted - figures.paidBack,
	};
};

/** What savings owes checking, in words: "Owed to checking: $150.00.", "Checking is $50.00 ahead." or "Nothing owed to checking." */
export function fundOwedWords(figures: FundFigures): string {
	const { owed } = fundTally(figures);
	if (owed > 0) return `Owed to checking: ${formatMoney(owed)}.`;
	if (owed < 0) return `Checking is ${formatMoney(-owed)} ahead.`;
	return "Nothing owed to checking.";
}

/**
 * The settlement line, once the fund is over (its last day has passed, or it is closed): the money to move so checking and
 * savings are even again. Before then it says nothing.
 */
export function fundSettlement(
	figures: FundFigures,
	over: boolean,
): { readonly kind: "none" | "to-checking" | "to-savings" | "even"; readonly text: string } {
	if (!over) return { kind: "none", text: "" };
	const { owed } = fundTally(figures);
	if (owed > 0) return { kind: "to-checking", text: `Move ${formatMoney(owed)} from savings to checking.` };
	if (owed < 0) return { kind: "to-savings", text: `Move ${formatMoney(-owed)} from checking to savings.` };
	return { kind: "even", text: "Nothing to settle." };
}

/** The tally in a sentence: "$1,000.00 to start, $300.00 spent, $0.00 given back: $700.00 left. Owed to checking: $150.00." */
export function fundSentence(figures: FundFigures): string {
	const { tally } = fundTally(figures);
	const left = tally < 0 ? `${formatMoney(-tally)} over` : `${formatMoney(tally)} left`;
	const corrected =
		figures.adjusted === undefined ? "" : `, ${fundCorrectionAmount(figures.adjusted)} by corrections`;
	return `${formatMoney(figures.start)} to start, ${formatMoney(figures.spent)} spent, ${formatMoney(figures.returned)} given back${corrected}: ${left}. ${fundOwedWords(figures)}`;
}

/** A correction's amount as money: taken off what is left reads "−$50.00" (money out), put back reads "$50.00". */
export const fundCorrectionAmount = (cents: number): string =>
	cents > 0 ? `${MINUS}${formatMoney(cents)}` : formatMoney(-cents);

// ---------------------------------------------------------------------------------------------------------------
// The two forms: put money in, give money back
// ---------------------------------------------------------------------------------------------------------------

/** A field of the two fund money forms. */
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

/** A fund money form ready to send, or what to fix. */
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

// ---------------------------------------------------------------------------------------------------------------
// The correction form: type what the fund should have left (MR-138)
// ---------------------------------------------------------------------------------------------------------------

/** A field of the fund correction form (MR-138). */
export type FundCorrectionField = "left" | "day" | "note";

/** What is typed: what the fund should have left, the day the correction counts from ("" = none yet), and an optional note. */
export interface FundCorrectionInput {
	readonly leftText: string;
	readonly day: string;
	readonly note: string;
}

/** What the check knows besides the form. */
export interface FundCorrectionFacts {
	readonly today: IsoDate;
	/** The fund's first day: a correction dated before it would not count, so it is refused. */
	readonly start: IsoDate;
	/** What the fund started with: it can't be corrected to have more left than that (change its starting amount instead). */
	readonly startCents: number;
	/** What the fund shows as left now (negative when it is over). */
	readonly leftCents: number;
}

/** The write: what Left should be, and the difference that makes it so. */
export interface FundCorrectionRequest {
	/** What the fund should have left, in cents (negative when it is over). */
	readonly leftCents: number;
	/** What is taken off what is left: positive when Left goes down, negative when it goes up. Never 0. */
	readonly deltaCents: number;
	readonly day: IsoDate;
	/** What is typed, trimmed ("" when nothing). */
	readonly note: string;
}

/** A correction ready to send, or what to fix. */
export type FundCorrectionCheck =
	| { readonly ok: true; readonly request: FundCorrectionRequest }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<FundCorrectionField, string>>>;
			/** The first field to fix, in the order the form shows them. */
			readonly first: FundCorrectionField;
	  };

const CORRECTION_ORDER = ["left", "day", "note"] as const satisfies readonly FundCorrectionField[];

/** The longest a corrected "left" may be, either way, in cents (the same ceiling as an envelope's total). */
export const FUND_CORRECTION_MAX_CENTS = FUND_MAX_CENTS;

/** A fund's left as the form's own text ("700.00", "-35.00"): what the field starts with. */
export const fundLeftText = (cents: number): string => {
	const whole = String(Math.trunc(Math.abs(cents) / 100));
	const fraction = String(Math.abs(cents) % 100).padStart(2, "0");
	return `${cents < 0 ? "-" : ""}${whole}.${fraction}`;
};

/** Blank starting values: what the fund shows now, today, no note. */
export const blankFundCorrectionForm = (today: IsoDate, leftCents: number): FundCorrectionInput => ({
	leftText: fundLeftText(leftCents),
	day: today,
	note: "",
});

/** What "left" reads as, in words: "$700.00 left" or "$35.00 over". */
export const fundLeftWords = (cents: number): string =>
	cents < 0 ? `${formatMoney(-cents)} over` : `${formatMoney(cents)} left`;

/**
 * Checks a correction before anything is sent. The amount is what the fund should have LEFT, in dollars and cents ("700", "$700.00",
 * "-35.00" when it should be over): more than the fund started with is refused (that is its starting amount's to change), and so is
 * what it already shows (nothing would change). The day is a real day from the fund's first day up to today. Each mistake is on its
 * own field.
 */
export function fundCorrectionCheck(
	facts: FundCorrectionFacts,
	input: FundCorrectionInput,
): FundCorrectionCheck {
	const errors: Partial<Record<FundCorrectionField, string>> = {};
	const typed = input.leftText.trim();
	const negative = typed.startsWith("-") || typed.startsWith(MINUS);
	const amount = parseAmountText(negative ? typed.slice(1) : typed);
	let leftCents = 0;
	if ("problem" in amount) errors.left = amount.problem;
	else if (amount.cents > FUND_CORRECTION_MAX_CENTS) {
		errors.left = `Keep it to ${formatMoney(FUND_CORRECTION_MAX_CENTS)} or less.`;
	} else {
		leftCents = negative ? -amount.cents : amount.cents;
		if (leftCents > facts.startCents) {
			errors.left = `The fund started with ${formatMoney(facts.startCents)}, so it can't have more than that left. Change its starting amount instead.`;
		} else if (leftCents === facts.leftCents) {
			errors.left = `It already shows ${fundLeftWords(facts.leftCents)}. Type what it should be.`;
		}
	}

	const day = isIsoDate(input.day) ? input.day : undefined;
	if (day === undefined) errors.day = input.day === "" ? "Pick a day." : "Pick a real day.";
	else if (compareDates(day, facts.start) < 0) {
		errors.day = `Pick ${dayWords(facts.start)} or later: that is the fund's first day.`;
	} else if (compareDates(day, facts.today) > 0) errors.day = "Pick today or an earlier day.";

	const note = input.note.trim();
	if (note.length > FUND_MAX_NOTE)
		errors.note = `Keep the note to ${String(FUND_MAX_NOTE)} characters or fewer.`;

	const first = CORRECTION_ORDER.find((field) => Object.keys(errors).includes(field));
	if (first !== undefined) return { ok: false, errors, first };
	if (day === undefined) throw new RangeError("a checked form lost its day");
	return { ok: true, request: { leftCents, deltaCents: facts.leftCents - leftCents, day, note } };
}

/** What a saved correction says it did: "The fund now has $650.00 left. Owed to checking went up by $50.00." */
export function fundCorrectionDone(request: FundCorrectionRequest): string {
	const owed = request.deltaCents > 0 ? "went up" : "went down";
	const now =
		request.leftCents < 0
			? `The fund is now ${formatMoney(-request.leftCents)} over.`
			: `The fund now has ${formatMoney(request.leftCents)} left.`;
	return `${now} Owed to checking ${owed} by ${formatMoney(Math.abs(request.deltaCents))}.`;
}

/** The name a correction goes by in a fund's history: "Correction" or "Correction: <note>". */
export const fundCorrectionName = (note: string): string =>
	note === "" ? "Correction" : `Correction: ${note}`;
