/**
 * The Debts page (MR-423): what is owed, sorted by what needs a look first, the totals, the next promo deadline, the payoff summary
 * and the reminders. Pure: a plain snapshot comes in, the page's words come out. The payoff maths is `simulatePayoff` and the
 * reminders are `promoReminders`; nothing is decided here.
 *
 * Who may do what (MR-424): both people see every debt; only the admin adds, changes or marks one paid off (`canEdit`).
 */

import {
	isPayoffTarget,
	PROMO_FIRST_REMINDER_DAYS,
	promoReminders,
	type Debt,
	type DebtKind,
	type PromoReminder,
} from "./debts.ts";
import { monthsText, simulatePayoff, type PayoffPlan } from "./debts-payoff.ts";
import { daysBetween, type IsoDate } from "./dates.ts";
import { formatMoney } from "./format.ts";

export interface DebtsSnapshot {
	readonly today: IsoDate;
	readonly debts: readonly Debt[];
	/** Money set aside each month on top of the minimums, for the payoff plan. */
	readonly extraCents: number;
	/** Paydays on or before each promo deadline, by debt id (the caller counts them from the schedule). */
	readonly paychecksLeft: Readonly<Record<string, number>>;
}

export interface DebtKindWords {
	readonly label: string;
	readonly help: string;
}

/** The plain name of each kind and one line on how it is paid. */
export const DEBT_KIND_WORDS: Readonly<Record<DebtKind, DebtKindWords>> = {
	fixed_term: {
		label: "Fixed payments",
		help: "Paid in equal payments until an end day, usually with no interest.",
	},
	installment: {
		label: "Loan with an end day",
		help: "A loan with a rate and a day the last payment falls.",
	},
	revolving: {
		label: "Credit card",
		help: "A balance with a rate and no end day. Only the payments and extra money pay it down.",
	},
	promo_purchase: {
		label: "Store deal",
		help: "No interest if it is paid in full by the deadline. If not, the interest is charged back.",
	},
	managed_plan: {
		label: "Payment plan",
		help: "A plan arranged with the lender. It is paid its payment and no extra.",
	},
	informal: { label: "Owed to a person", help: "No rate and no end day. Paid when you can." },
};

/** Which fact a line is, so a page never matches on the words. */
export type DebtFactId = "owed" | "payment" | "rate" | "last_payment" | "deadline" | "deferred_interest";

export interface DebtFact {
	readonly id: DebtFactId;
	readonly term: string;
	readonly text: string;
}

export interface DebtRow {
	readonly id: string;
	readonly name: string;
	readonly kind: DebtKind;
	readonly kindLabel: string;
	readonly kindHelp: string;
	readonly status: "active" | "paid_off";
	/** What is owed, as plain money ("$1,200.00"). */
	readonly balanceText: string;
	/** "Balance as of Dec 1, 2026": the day the balance was last typed in. Empty for a paid-off debt. */
	readonly asOfText: string;
	/** "24.99% a year", "No interest" or "". */
	readonly rateText: string;
	/** "$25.00 a month" or "No set payment". */
	readonly paymentText: string;
	/** The line under the name: the deadline or end day, or when it was paid off. */
	readonly summary: string;
	readonly facts: readonly DebtFact[];
	/** "Not paid in full by the deadline, interest is charged back" style note for a promo; empty otherwise. */
	readonly promoText: string;
	readonly daysToDeadline?: number;
	/** An active store deal whose deadline is within the first reminder (60 days) or already past. */
	readonly promoNear: boolean;
	/** This is the family loan: tagged money in and out change its balance (MR-137). */
	readonly tracksFamilyLoan: boolean;
}

export interface DebtTotals {
	readonly balanceCents: number;
	readonly minimumCents: number;
	readonly text: string;
}

export interface NextPromo {
	readonly debtId: string;
	readonly name: string;
	readonly deadline: IsoDate;
	readonly daysLeft: number;
	readonly text: string;
}

export interface PayoffSummary {
	readonly state: "paid_off" | "never" | "none";
	readonly headline: string;
	readonly lines: readonly string[];
	readonly warnings: readonly string[];
	readonly plan: PayoffPlan;
	readonly snowball: PayoffPlan;
}

export interface DebtsPage {
	readonly empty: boolean;
	readonly canEdit: boolean;
	readonly countText: string;
	readonly emptyText: string;
	readonly active: readonly DebtRow[];
	readonly paidOff: readonly DebtRow[];
	readonly totals: DebtTotals;
	readonly nextPromo?: NextPromo;
	readonly reminders: readonly PromoReminder[];
	readonly payoff: PayoffSummary | null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** '2026-12-15' -> "Dec 15, 2026". */
const dayWords = (date: IsoDate): string =>
	`${MONTHS.at(Number(date.slice(5, 7)) - 1) ?? ""} ${String(Number(date.slice(8, 10)))}, ${date.slice(0, 4)}`;

/** 2499 -> "24.99%"; 1200 -> "12%"; 1250 -> "12.5%". */
export function aprText(aprBp: number): string {
	const whole = Math.trunc(aprBp / 100);
	const frac = String(aprBp % 100)
		.padStart(2, "0")
		.replace(/0$/, "");
	return frac === "0" ? `${String(whole)}%` : `${String(whole)}.${frac}%`;
}

const rateOf = (debt: Debt): string => {
	if (debt.kind === "informal") return "";
	return debt.aprBp === 0 ? "No interest" : `${aprText(debt.aprBp)} a year`;
};

const daysWord = (n: number): string => `${String(n)} ${n === 1 ? "day" : "days"}`;

function rowOf(debt: Debt, today: IsoDate): DebtRow {
	const words = DEBT_KIND_WORDS[debt.kind];
	const paidOff = debt.status === "paid_off";
	const facts: DebtFact[] = [
		{ id: "owed", term: "Owed", text: formatMoney(debt.balanceCents) },
		{
			id: "payment",
			term: "Payment",
			text: debt.minimumCents > 0 ? `${formatMoney(debt.minimumCents)} a month` : "No set payment",
		},
	];
	const rate = rateOf(debt);
	if (rate !== "")
		facts.push({
			id: "rate",
			term: debt.kind === "promo_purchase" ? "Rate if the deadline is missed" : "Rate",
			text: rate,
		});
	if (debt.endDate !== undefined)
		facts.push({ id: "last_payment", term: "Last payment", text: dayWords(debt.endDate) });
	let daysToDeadline: number | undefined;
	let promoText = "";
	let summary = debt.tracksFamilyLoan === true ? `${words.label}, the family loan` : words.label;
	if (debt.promoDeadline !== undefined) {
		daysToDeadline = daysBetween(today, debt.promoDeadline);
		facts.push({ id: "deadline", term: "Deadline", text: dayWords(debt.promoDeadline) });
		if (debt.deferredInterestCents > 0) {
			facts.push({
				id: "deferred_interest",
				term: "Interest held back so far",
				text: formatMoney(debt.deferredInterestCents),
			});
		}
		if (!paidOff) {
			promoText =
				daysToDeadline < 0
					? `The deal ended ${daysWord(-daysToDeadline)} ago.`
					: daysToDeadline === 0
						? "The deal ends today."
						: `The deal ends in ${daysWord(daysToDeadline)}.`;
			summary = `${words.label}, deadline ${dayWords(debt.promoDeadline)}`;
		}
	} else if (debt.endDate !== undefined) summary = `${words.label}, last payment ${dayWords(debt.endDate)}`;
	if (paidOff) summary = debt.endedAt === undefined ? "Paid off" : `Paid off on ${dayWords(debt.endedAt)}`;
	return {
		id: debt.id,
		name: debt.name,
		kind: debt.kind,
		kindLabel: words.label,
		kindHelp: words.help,
		status: debt.status,
		balanceText: formatMoney(debt.balanceCents),
		asOfText: paidOff ? "" : `Balance as of ${dayWords(debt.balanceAsOf)}`,
		rateText: rate,
		paymentText: debt.minimumCents > 0 ? `${formatMoney(debt.minimumCents)} a month` : "No set payment",
		summary,
		facts,
		promoText,
		...(daysToDeadline === undefined ? {} : { daysToDeadline }),
		promoNear: !paidOff && daysToDeadline !== undefined && daysToDeadline <= PROMO_FIRST_REMINDER_DAYS,
		tracksFamilyLoan: !paidOff && debt.tracksFamilyLoan === true,
	};
}

/** What needs a look first: a store deal by its deadline, then the highest rate, then the biggest balance, then the name. */
function compareDebts(a: Debt, b: Debt): number {
	const aPromo = a.kind === "promo_purchase" && a.promoDeadline !== undefined;
	const bPromo = b.kind === "promo_purchase" && b.promoDeadline !== undefined;
	if (aPromo !== bPromo) return aPromo ? -1 : 1;
	if (a.promoDeadline !== undefined && b.promoDeadline !== undefined && a.promoDeadline !== b.promoDeadline) {
		return a.promoDeadline < b.promoDeadline ? -1 : 1;
	}
	return (
		b.aprBp - a.aprBp ||
		b.balanceCents - a.balanceCents ||
		a.name.localeCompare(b.name) ||
		a.id.localeCompare(b.id)
	);
}

function summaryOf(snapshot: DebtsSnapshot, active: readonly Debt[]): PayoffSummary | null {
	if (active.length === 0) return null;
	const result = simulatePayoff({ today: snapshot.today, debts: active, extraCents: snapshot.extraCents });
	const { plan, snowball } = result;
	const warnings = plan.warnings.map((w) => w.text);
	if (plan.status === "none") {
		return {
			state: "none",
			headline: "No monthly payment is set, so there is no payoff date yet.",
			lines: [],
			warnings,
			plan,
			snowball,
		};
	}
	const extra =
		snapshot.extraCents > 0
			? ` with ${formatMoney(snapshot.extraCents)} extra a month`
			: " paying only the minimums";
	if (plan.status === "never") {
		return {
			state: "never",
			headline: `At these payments${extra}, not everything is paid off in ${String(Math.floor(plan.months / 12))} years.`,
			lines: [],
			warnings,
			plan,
			snowball,
		};
	}
	const lines: string[] = [];
	const free = plan.debtFreeDate;
	lines.push(
		`You pay ${formatMoney(plan.totalInterestCents)} in interest${plan.deferredChargedCents > 0 ? `, ${formatMoney(plan.deferredChargedCents)} of it deferred interest` : ""}.`,
	);
	if (plan.order.length > 1)
		lines.push(`Paid off in this order: ${plan.order.map((c) => c.name).join(", ")}.`);
	const saved = result.savedInterestCents;
	if (saved !== undefined && active.filter((d) => isPayoffTarget(d.kind)).length > 1) {
		lines.push(
			saved > 0
				? `Highest rate first saves ${formatMoney(saved)} in interest over paying the smallest balance first.`
				: saved === 0
					? "Paying the smallest balance first costs the same in interest."
					: `Paying the smallest balance first would save ${formatMoney(-saved)} in interest.`,
		);
	}
	return {
		state: "paid_off",
		headline: `${plan.warnings.some((w) => w.kind === "no_payment") ? "All debts with a set payment are paid off" : "Debt-free"} in ${monthsText(plan.months)}${free === undefined ? "" : `, by ${dayWords(free)}`},${extra}.`,
		lines,
		warnings,
		plan,
		snowball,
	};
}

/** The Debts page for `snapshot`; `role` decides who may change anything. */
export function debtsPage(snapshot: DebtsSnapshot, role: "admin" | "member"): DebtsPage {
	const active = snapshot.debts.filter((d) => d.status === "active");
	const paidOff = snapshot.debts.filter((d) => d.status === "paid_off");
	const sorted = [...active].sort(compareDebts);
	const balanceCents = active.reduce((sum, d) => sum + d.balanceCents, 0);
	const minimumCents = active.reduce((sum, d) => sum + d.minimumCents, 0);
	const reminders = promoReminders(active, snapshot.today, snapshot.paychecksLeft);
	const next = sorted.find(
		(d) => d.kind === "promo_purchase" && d.promoDeadline !== undefined && d.balanceCents > 0,
	);
	let nextPromo: NextPromo | undefined;
	if (next?.promoDeadline !== undefined) {
		const daysLeft = daysBetween(snapshot.today, next.promoDeadline);
		nextPromo = {
			debtId: next.id,
			name: next.name,
			deadline: next.promoDeadline,
			daysLeft,
			text:
				daysLeft < 0
					? `${next.name}: the deal ended ${daysWord(-daysLeft)} ago.`
					: daysLeft === 0
						? `${next.name}: the deal ends today.`
						: `${next.name}: the deal ends ${dayWords(next.promoDeadline)}, in ${daysWord(daysLeft)}.`,
		};
	}
	return {
		empty: active.length === 0 && paidOff.length === 0,
		canEdit: role === "admin",
		countText:
			active.length === 0
				? "No debts right now."
				: `${String(active.length)} ${active.length === 1 ? "debt" : "debts"}.`,
		emptyText:
			role === "admin"
				? "No debts yet. Add a card, a loan or a store deal to see when each is paid off."
				: "No debts have been added yet.",
		active: sorted.map((d) => rowOf(d, snapshot.today)),
		paidOff: [...paidOff]
			.sort((a, b) => (b.endedAt ?? "").localeCompare(a.endedAt ?? "") || a.name.localeCompare(b.name))
			.map((d) => rowOf(d, snapshot.today)),
		totals: {
			balanceCents,
			minimumCents,
			text: `You owe ${formatMoney(balanceCents)} and the payments are ${formatMoney(minimumCents)} a month.`,
		},
		...(nextPromo === undefined ? {} : { nextPromo }),
		reminders,
		payoff: summaryOf(snapshot, active),
	};
}
