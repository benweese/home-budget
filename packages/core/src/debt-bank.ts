/**
 * What a debt's own bank account says (MR-620 to MR-623): whether the monthly payment landed, what was charged in interest and
 * fees, what was bought on a card that should be closed, and how the real balance compares with the agency's estimate. Pure: the
 * bank lines come in already read, and none of them is a Ledger line: they never move checking (the money leaves checking once,
 * in the payment to the agency).
 *
 * Amounts are the account's own: money paid to the debt is positive, a charge is negative.
 */

import { addDays, compareDates, parseIsoDate, type IsoDate } from "./dates.ts";
import { formatDay, formatMoney } from "./format.ts";

/** One posted line of a debt's bank account. */
export interface DebtBankLine {
	readonly id: string;
	/** The day the bank posted it. */
	readonly day: IsoDate;
	/** Positive is money paid to the debt; negative is a charge. */
	readonly amountCents: number;
	readonly description: string;
}

/** A payment is warned about only once its pay day is more than this many days past. */
export const PAYMENT_GRACE_DAYS = 5;
/** A payment this many days before a pay day, or fewer, is that pay day's. */
export const PAYMENT_EARLY_DAYS = 10;
/** How far short of the listed amount a payment may be. */
export const PAYMENT_SHORT_CENTS = 100;
/** The most missed pay days listed. */
const MISSED_SHOWN = 3;
/** How far back missed pay days are looked for, in months. */
const MONTHS_BACK = 12;
/** A charge on a closed card is new this long. */
export const NEW_CHARGE_DAYS = 30;
/** Within this many months of the estimate is on track. */
const ON_TRACK_MONTHS = 1;

/** The pay day in one month (1 to 12): the day itself, or the month's last day when it has no such day. */
export function dueDateIn(year: number, month: number, payDay: number): IsoDate {
	const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
	const day = Math.min(payDay, last);
	return parseIsoDate(
		`${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
	);
}

/** The pay day `back` months before the month of `date` (negative for after). */
function dueDateNear(date: IsoDate, back: number, payDay: number): IsoDate {
	const total = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 - back;
	const year = Math.floor(total / 12);
	return dueDateIn(year, total - year * 12 + 1, payDay);
}

/** What a line on a debt's account is. `returned` is a payment that bounced; `credit` is money back that is not a payment. */
export type CardLineKind = "interest" | "fee" | "charge" | "payment" | "returned" | "credit";

const PAYMENT_WORD = /\bpayment\b/i;
const BOUNCED_WORDS = /\b(return(ed)?|reversal|reversed|nsf|declined|rejected)\b/i;
const CREDIT_WORDS =
	/\b(refund(ed)?|return(ed)?|reversal|reversed|rebate|waived|cash ?back|reward|adjustment)\b/i;
const INTEREST_WORDS = /\b(interest|finance charge)\b/i;
const FEE_WORDS = /\b(fees?|late charge|penalty|over[- ]?limit)\b/i;

/**
 * Interest and fees by the bank's words (a reversal is one too, so it nets off). Money in that says refund or return is a credit, not
 * a payment; money in that says payment is one even beside "interest" (a loan's interest part). Money out that says a payment was
 * returned takes that payment back. Otherwise the sign decides.
 */
export function cardLineKind(line: DebtBankLine): CardLineKind {
	const text = line.description;
	const cost = INTEREST_WORDS.test(text) ? "interest" : FEE_WORDS.test(text) ? "fee" : undefined;
	if (line.amountCents > 0) {
		if (CREDIT_WORDS.test(text)) return cost ?? "credit";
		return PAYMENT_WORD.test(text) ? "payment" : (cost ?? "payment");
	}
	if (cost !== undefined) return cost;
	return PAYMENT_WORD.test(text) && BOUNCED_WORDS.test(text) ? "returned" : "charge";
}

/** The payments that stayed paid: each returned one takes away the latest payment of the same amount posted by then. */
function keptPayments(lines: readonly DebtBankLine[]): DebtBankLine[] {
	const sorted = [...lines].sort((a, b) => compareDates(a.day, b.day));
	const payments = sorted.filter((l) => cardLineKind(l) === "payment");
	for (const bounced of sorted.filter((l) => cardLineKind(l) === "returned")) {
		const at = payments.findLastIndex(
			(p) => p.amountCents === -bounced.amountCents && compareDates(p.day, bounced.day) <= 0,
		);
		if (at >= 0) payments.splice(at, 1);
	}
	return payments;
}

/** Where a debt's payment stands for one pay day. */
export type PaymentState = "upcoming" | "due" | "paid" | "missing" | "unknown";

export interface PaymentCheckInput {
	/** The day of the month the agency (or the household) pays it, 1 to 31. */
	readonly payDay: number;
	/** The amount paid each month. */
	readonly monthlyCents: number;
	/** The debt's own bank lines, in any order. */
	readonly lines: readonly DebtBankLine[];
	/** The day the app started watching this debt's account: no earlier pay day is warned about. */
	readonly watchedSince: IsoDate;
	/** The day the bank's data for this account is current to. */
	readonly through: IsoDate;
	readonly today: IsoDate;
}

export interface PaymentCheck {
	/** The pay day being looked at: the latest one whose window has opened. */
	readonly dueDate: IsoDate;
	readonly state: PaymentState;
	/** When it landed and what landed (only when paid). */
	readonly paidOn?: IsoDate;
	readonly paidCents?: number;
	/** Pay days that have gone by with nothing to show for them, newest first. */
	readonly missed: readonly IsoDate[];
	readonly text: string;
}

/**
 * MR-620. A pay day's window runs from {@link PAYMENT_EARLY_DAYS} days before it to the day before the next one's window opens.
 * It is paid when the payments posted in the window add up to the monthly amount (up to {@link PAYMENT_SHORT_CENTS} short).
 * It is missing only once the pay day is more than {@link PAYMENT_GRACE_DAYS} days past AND the bank's data reaches that far.
 * A later window that got more than its month covers an earlier miss, so a late payment clears it once the next one is in.
 */
export function paymentCheck(input: PaymentCheckInput): PaymentCheck {
	const { payDay, monthlyCents, today, watchedSince, through } = input;
	const payments = keptPayments(input.lines);
	const opens = (due: IsoDate): IsoDate => addDays(due, -PAYMENT_EARLY_DAYS);

	/** The payment for the pay day `back` months before today's month: what landed and when it was enough. */
	const landed = (back: number): { due: IsoDate; on?: IsoDate; cents: number } => {
		const due = dueDateNear(today, back, payDay);
		const from = opens(due);
		const to = opens(dueDateNear(today, back - 1, payDay));
		let cents = 0;
		let on: IsoDate | undefined;
		for (const line of payments) {
			if (compareDates(line.day, from) < 0 || compareDates(line.day, to) >= 0) continue;
			cents += line.amountCents;
			if (on === undefined && cents >= monthlyCents - PAYMENT_SHORT_CENTS) on = line.day;
		}
		return { due, cents, ...(on === undefined ? {} : { on }) };
	};

	// The latest window that has opened: next month's, this month's or last month's.
	let current = -1;
	while (compareDates(opens(dueDateNear(today, current, payDay)), today) > 0) current++;

	const lateDay = (due: IsoDate): IsoDate => addDays(due, PAYMENT_GRACE_DAYS + 1);
	// The bank's data can't be newer than today.
	const seen = compareDates(through, today) < 0 ? through : today;
	const warns = (due: IsoDate): boolean =>
		compareDates(due, watchedSince) >= 0 && compareDates(seen, lateDay(due)) >= 0;

	// Newest first: what a month got beyond its amount pays for an earlier one that had too little.
	const missed: IsoDate[] = [];
	let spare = 0;
	for (let back = current; back < current + MONTHS_BACK && missed.length < MISSED_SHOWN; back++) {
		const cycle = landed(back);
		if (compareDates(cycle.due, watchedSince) < 0) break;
		if (cycle.on !== undefined) {
			spare += Math.max(0, cycle.cents - monthlyCents);
			continue;
		}
		const short = monthlyCents - PAYMENT_SHORT_CENTS - cycle.cents;
		if (spare >= short) spare -= monthlyCents - cycle.cents;
		else if (warns(cycle.due)) missed.push(cycle.due);
	}

	const now = landed(current);
	const dueDate = now.due;
	const amount = formatMoney(monthlyCents);
	const day = formatDay(dueDate);
	const answer = (state: PaymentState, text: string): PaymentCheck => ({ dueDate, state, missed, text });
	if (now.on !== undefined) {
		return {
			...answer("paid", `Paid: ${formatMoney(now.cents)} landed ${formatDay(now.on)}.`),
			paidOn: now.on,
			paidCents: now.cents,
		};
	}
	if (compareDates(today, dueDate) < 0) return answer("upcoming", `Next payment of ${amount} is due ${day}.`);
	if (compareDates(today, lateDay(dueDate)) < 0) {
		return answer("due", `${amount} was due ${day}. Waiting for the bank to show it.`);
	}
	if (compareDates(dueDate, watchedSince) < 0) {
		return answer("unknown", "Payments are checked from the next pay day on.");
	}
	if (!warns(dueDate)) {
		return answer(
			"unknown",
			`Can't check the ${day} payment yet: the bank's data for this card stops at ${formatDay(through)}.`,
		);
	}
	return answer("missing", `${amount} due ${day} has not shown up.`);
}

/** Interest and fees charged, as positive cents (a reversal takes away). */
export interface ChargeTotals {
	readonly interestCents: number;
	readonly feeCents: number;
}

/** MR-621. The interest and fees of a debt's lines, this month and this year. */
export function cardTotals(
	lines: readonly DebtBankLine[],
	today: IsoDate,
): { readonly month: ChargeTotals; readonly year: ChargeTotals } {
	const total = (prefix: string): ChargeTotals => {
		let interestCents = 0;
		let feeCents = 0;
		for (const line of lines) {
			if (!line.day.startsWith(prefix)) continue;
			const kind = cardLineKind(line);
			if (kind === "interest") interestCents -= line.amountCents;
			else if (kind === "fee") feeCents -= line.amountCents;
		}
		return { interestCents, feeCents };
	};
	return { month: total(today.slice(0, 7)), year: total(today.slice(0, 4)) };
}

/** MR-622. Purchases on a card that should be closed, from the last {@link NEW_CHARGE_DAYS} days, newest first. */
export function closedCardCharges(
	lines: readonly DebtBankLine[],
	range: { readonly since: IsoDate; readonly today: IsoDate },
): DebtBankLine[] {
	const oldest = addDays(range.today, -NEW_CHARGE_DAYS);
	return lines
		.filter(
			(l) =>
				cardLineKind(l) === "charge" &&
				l.amountCents < 0 &&
				compareDates(l.day, range.since) >= 0 &&
				compareDates(l.day, oldest) >= 0 &&
				compareDates(l.day, range.today) <= 0,
		)
		.sort((a, b) => compareDates(b.day, a.day) || a.id.localeCompare(b.id));
}

export interface PayoffProgress {
	readonly state: "ahead" | "on_track" | "behind" | "never" | "paid";
	/** Whole months ahead or behind (0 otherwise). */
	readonly months: number;
	readonly text: string;
}

const MONTH_NAMES = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
] as const;
const monthWords = (date: IsoDate): string =>
	`${MONTH_NAMES.at(Number(date.slice(5, 7)) - 1) ?? ""} ${date.slice(0, 4)}`;
const monthNumber = (date: IsoDate): number => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));

/**
 * MR-623. The payoff plan's date for this debt, run on its real balance, against the agency's estimate. Within one month is on
 * track. `projected` is left out when the plan never pays it off.
 */
export function payoffProgress(input: {
	readonly balanceCents: number;
	readonly projected?: IsoDate;
	readonly estimated: IsoDate;
}): PayoffProgress {
	const estimate = monthWords(input.estimated);
	if (input.balanceCents <= 0) return { state: "paid", months: 0, text: "Paid off." };
	if (input.projected === undefined) {
		return {
			state: "never",
			months: 0,
			text: `At this payment it isn't paid off, so it won't make the estimate of ${estimate}.`,
		};
	}
	const late = monthNumber(input.projected) - monthNumber(input.estimated);
	if (Math.abs(late) <= ON_TRACK_MONTHS) {
		return { state: "on_track", months: 0, text: `On track for the estimate of ${estimate}.` };
	}
	const months = Math.abs(late);
	const state = late < 0 ? "ahead" : "behind";
	return {
		state,
		months,
		text: `${String(months)} months ${state === "ahead" ? "ahead of" : "behind"} the estimate: paid off around ${monthWords(input.projected)}, not ${estimate}.`,
	};
}
