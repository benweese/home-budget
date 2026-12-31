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
import { PLAN_ROLLOVER_WORDS, planSummary, type DebtPlan, type PlanPull } from "./debt-plans.ts";
import {
	monthsText,
	PAYOFF_MAX_MONTHS,
	simulatePayoff,
	type PayoffPlan,
	type PlanRolloverOrder,
} from "./debts-payoff.ts";
import { daysBetween, type IsoDate } from "./dates.ts";
import { debtWatchRow, type DebtBankWatches, type DebtWatchRow } from "./debt-watch.ts";
import { formatMoney } from "./format.ts";
import { ordinal } from "./recurring-page.ts";

/** The rows the Debts page is worked out from (MR-423). */
export interface DebtsSnapshot {
	readonly today: IsoDate;
	readonly debts: readonly Debt[];
	/** Money set aside each month on top of the minimums, for the payoff plan. */
	readonly extraCents: number;
	/** Paydays on or before each promo deadline, by debt id (the caller counts them from the schedule). */
	readonly paychecksLeft: Readonly<Record<string, number>>;
	/** The household's debt management plan, when it has one (MR-480). Only an active plan is shown. */
	readonly plan?: DebtPlan | undefined;
	/** What has been read from the debts' bank accounts (MR-620), by debt id. */
	readonly bank?: DebtBankWatches | undefined;
}

/** The plain name of a debt kind and a line on how it is paid. */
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

/** One labelled fact about a debt. */
export interface DebtFact {
	readonly id: DebtFactId;
	readonly term: string;
	readonly text: string;
}

/** One debt as the page lists it. */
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
	/** "In the Example plan" for an active debt enrolled in the active plan; empty otherwise. */
	readonly planText: string;
	/** "#examplecard" for an active debt with a tag (MR-484); empty otherwise. */
	readonly tagText: string;
	/** One line on what the tag does (MR-485); empty with no tag. */
	readonly tagHelp: string;
	/** What the agency says about an active debt in the plan (MR-509): its payment day and payoff date; empty when it says neither. */
	readonly agencyText: string;
	/** What the bank account and the agency's estimate say (MR-620 to MR-623). */
	readonly watch: DebtWatchRow;
}

/** One debt inside the plan: its rate in the plan, its monthly amount and when it is paid off. */
export interface PlanDebtRow {
	readonly debtId: string;
	readonly name: string;
	readonly status: "paid_off" | "never";
	/** "No interest" or "6.5% a year". */
	readonly rateText: string;
	readonly aprBp: number;
	readonly monthlyCents: number;
	/** "$200.00 a month". */
	readonly monthlyText: string;
	/** "Paid off by Feb 3, 2027" or "Does not pay off at this amount". */
	readonly payoffText: string;
	/** "The 12th of each month", or empty (MR-509). */
	readonly agencyDayText: string;
	/** "Mar 5, 2029", or empty (MR-509). */
	readonly agencyPayoffText: string;
}

/** One bill that takes money from checking for the plan (MR-508). */
export interface PlanPullRow {
	readonly cents: number;
	/** "On the 5th of every month", plus when it starts or ended. */
	readonly text: string;
}

/** The debt management plan on the page (MR-482): one monthly payment, the debts it covers and when it is paid off. */
export interface DebtPlanSection {
	readonly id: string;
	readonly name: string;
	readonly state: "paid_off" | "never" | "none";
	readonly billLinked: boolean;
	readonly billText: string;
	/** What each linked bill takes from checking (MR-508). */
	readonly pulls: readonly PlanPullRow[];
	/** Who gets the money a debt in the plan frees (MR-488), and it in words. */
	readonly rolloverOrder: PlanRolloverOrder;
	readonly rolloverText: string;
	/** The one monthly payment: the sum of the enrolled debts' amounts. */
	readonly paymentCents: number;
	readonly paymentText: string;
	readonly headline: string;
	readonly months: number;
	readonly debtFreeDate?: IsoDate;
	readonly totalInterestCents: number;
	readonly totalPaidCents: number;
	/** The interest inside the plan in words (empty when the plan never pays off or has no debt). */
	readonly interestText: string;
	readonly debts: readonly PlanDebtRow[];
	/** A fixed line: debts outside the plan are listed separately and still get the extra money. */
	readonly outsideNote: string;
	/** The admin may end the plan: every debt enrolled in it is paid off (or none is). */
	readonly canEnd: boolean;
	/** Why it can't be ended yet; empty when it can. */
	readonly endHint: string;
}

/** What all the active debts add up to. */
export interface DebtTotals {
	readonly balanceCents: number;
	readonly minimumCents: number;
	readonly text: string;
}

/** The promo deadline that comes first, so it isn't missed. */
export interface NextPromo {
	readonly debtId: string;
	readonly name: string;
	readonly deadline: IsoDate;
	readonly daysLeft: number;
	readonly text: string;
}

/** The payoff plan in words, with the snowball plan beside the highest-rate-first one (MR-421). */
export interface PayoffSummary {
	readonly state: "paid_off" | "never" | "none";
	readonly headline: string;
	readonly lines: readonly string[];
	readonly warnings: readonly string[];
	readonly plan: PayoffPlan;
	readonly snowball: PayoffPlan;
}

/** Everything the Debts page draws; both people see it and only the admin edits (MR-424). */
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
	/** The debt management plan, or null when the household has none (MR-482). */
	readonly plan: DebtPlanSection | null;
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

/** Added to "Balance as of ..." on a tagged debt: the number on the card is the typed balance plus the Ledger lines since. */
export const TAGGED_BALANCE_WORDS = " plus tagged Ledger lines";
/** Added to "Balance as of ..." when the bank pull filled the balance (MR-551). */
export const BANK_BALANCE_WORDS = ", from the bank";
/** What a tag does on a debt the bank fills: it files the payment and moves nothing. */
export const DEBT_TAG_HELP_FROM_BANK =
	"The bank fills this balance, so tagged Ledger lines don't move it. The tag still keeps the payment out of the envelopes.";
/** What a tag does, in one line (MR-485). */
export const DEBT_TAG_HELP =
	"A Ledger note with this tag lowers the balance when money goes out and raises it when money comes in. Lines dated the day shown or later count.";
/** The same for the family loan, which the Money movements words move too (MR-137). */
export const DEBT_TAG_HELP_FAMILY_LOAN = `${DEBT_TAG_HELP} A line Money movements already reads as the family loan counts from the day after, and never twice.`;
/** The same for a debt in the debt management plan: the accounts are closed, so only a payment moves it. */
export const DEBT_TAG_HELP_IN_PLAN =
	"A Ledger note with this tag lowers the balance when money goes out. Money coming in is ignored, because the accounts in the plan are closed. Lines dated the day shown or later count.";

const daysWord = (n: number): string => `${String(n)} ${n === 1 ? "day" : "days"}`;

/** A schedule's words as they read after a comma: "on the 5th of every month". Only the first letter changes. */
export const midSentence = (words: string): string => `${words.charAt(0).toLowerCase()}${words.slice(1)}`;

const agencyDayWords = (day: number | undefined): string =>
	day === undefined ? "" : `The ${ordinal(day)} of each month`;

/** What the agency says about a debt, in one line (MR-509). */
function agencyWords(debt: Debt): string {
	const pays =
		debt.agencyDay === undefined
			? ""
			: `The agency pays this on the ${ordinal(debt.agencyDay)} of each month.`;
	const off =
		debt.agencyPayoffDate === undefined
			? ""
			: `Its estimated payoff date is ${dayWords(debt.agencyPayoffDate)}.`;
	return [pays, off].filter((part) => part !== "").join(" ");
}

const pullRow = (pull: PlanPull): PlanPullRow => ({
	cents: pull.cents,
	text: `${midSentence(pull.when)}${pull.from === undefined ? "" : `, from ${dayWords(pull.from)}`}${pull.until === undefined ? "" : `, until ${dayWords(pull.until)}`}${pull.ended === undefined ? "" : `, ended ${dayWords(pull.ended)}`}`,
});

/** The line about the plan's bills, by how many it links and how many are still on the list. */
function billWords(plan: DebtPlan, pulls: number): string {
	if (!plan.billLinked) return "No bill is linked to this plan yet.";
	if (pulls === 0) return "A linked bill is no longer on the Recurring items list.";
	return pulls === 1
		? "One bill on the Recurring items list takes this plan's money from checking."
		: "Two bills on the Recurring items list take this plan's money from checking.";
}

function rowOf(debt: Debt, snapshot: DebtsSnapshot, cleared: ReadonlyMap<string, IsoDate>): DebtRow {
	const { today, plan } = snapshot;
	const words = DEBT_KIND_WORDS[debt.kind];
	const paidOff = debt.status === "paid_off";
	// An active debt enrolled in the active plan: its rate and amount are the plan's.
	const inPlan = !paidOff && plan !== undefined && debt.planId === plan.id;
	// An active debt with a tag: its balance is live (MR-485). A paid-off debt's tag stays its own but moves nothing.
	const tagged = !paidOff && debt.tag !== undefined;
	const fromBank = !paidOff && debt.balanceFromBank === true;
	const facts: DebtFact[] = [
		{ id: "owed", term: "Owed", text: formatMoney(debt.balanceCents) },
		{
			id: "payment",
			term: inPlan ? "Monthly amount in the plan" : "Payment",
			text: debt.minimumCents > 0 ? `${formatMoney(debt.minimumCents)} a month` : "No set payment",
		},
	];
	const rate = rateOf(debt);
	if (rate !== "")
		facts.push({
			id: "rate",
			term: inPlan
				? "Rate in the plan"
				: debt.kind === "promo_purchase"
					? "Rate if the deadline is missed"
					: "Rate",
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
		asOfText: paidOff
			? ""
			: `Balance as of ${dayWords(debt.balanceAsOf)}${fromBank ? BANK_BALANCE_WORDS : tagged ? TAGGED_BALANCE_WORDS : ""}`,
		rateText: rate,
		paymentText: debt.minimumCents > 0 ? `${formatMoney(debt.minimumCents)} a month` : "No set payment",
		summary,
		facts,
		promoText,
		...(daysToDeadline === undefined ? {} : { daysToDeadline }),
		promoNear: !paidOff && daysToDeadline !== undefined && daysToDeadline <= PROMO_FIRST_REMINDER_DAYS,
		tracksFamilyLoan: !paidOff && debt.tracksFamilyLoan === true,
		planText: inPlan ? `In the ${plan.name} plan` : "",
		watch: debtWatchRow(debt, snapshot.bank?.[debt.id], today, cleared.get(debt.id)),
		agencyText: inPlan ? agencyWords(debt) : "",
		tagText: tagged ? `#${debt.tag ?? ""}` : "",
		tagHelp: tagged
			? fromBank
				? DEBT_TAG_HELP_FROM_BANK
				: inPlan
					? DEBT_TAG_HELP_IN_PLAN
					: debt.tracksFamilyLoan === true
						? DEBT_TAG_HELP_FAMILY_LOAN
						: DEBT_TAG_HELP
			: "",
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

/** The plan's rollover order; smallest balance first when the plan has none set. */
const rolloverOf = (plan: DebtPlan | undefined): PlanRolloverOrder =>
	plan?.rolloverOrder ?? "smallest_balance";

function summaryOf(snapshot: DebtsSnapshot, active: readonly Debt[]): PayoffSummary | null {
	if (active.length === 0) return null;
	const result = simulatePayoff({
		today: snapshot.today,
		debts: active,
		extraCents: snapshot.extraCents,
		planRollover: rolloverOf(snapshot.plan),
	});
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
	// Debts in a debt management plan take no extra money, so they are not part of the comparison.
	if (
		saved !== undefined &&
		active.filter((d) => d.planId === undefined && isPayoffTarget(d.kind)).length > 1
	) {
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

const OUTSIDE_NOTE = "Debts outside the plan are listed separately and still get the extra money.";

/** The plan's section: what `planSummary` says about the enrolled debts, in words. `null` unless the plan is active. */
function planSectionOf(snapshot: DebtsSnapshot, payoff: PayoffSummary | null): DebtPlanSection | null {
	const plan = snapshot.plan;
	if (plan === undefined || plan.status !== "active") return null;
	const active = snapshot.debts.filter((d) => d.status === "active");
	const enrolled = active.filter((d) => d.planId === plan.id);
	// The plan's debts are paid the same whatever the extra money is, so the main plan (or a run on the plan's debts alone when nothing
	// else is open) gives its timeline.
	const run = payoff?.plan ?? simulatePayoff({ today: snapshot.today, debts: [], extraCents: 0 }).plan;
	const summary = planSummary({ planId: plan.id, debts: active, plan: run });
	const state = summary.status;
	const free = summary.debtFreeDate;
	const headline =
		state === "none"
			? "No debt is in this plan yet."
			: state === "never"
				? `At these monthly amounts, the plan is not paid off in ${String(Math.floor(PAYOFF_MAX_MONTHS / 12))} years.`
				: `The plan is paid off in ${monthsText(summary.months)}${free === undefined ? "" : `, by ${dayWords(free)}`}.`;
	const canEnd = enrolled.length === 0;
	return {
		id: plan.id,
		name: plan.name,
		state,
		billLinked: plan.billLinked,
		rolloverOrder: rolloverOf(plan),
		rolloverText: PLAN_ROLLOVER_WORDS[rolloverOf(plan)].text,
		billText: billWords(plan, plan.pulls?.length ?? 0),
		pulls: (plan.pulls ?? []).map(pullRow),
		paymentCents: summary.monthlyPaymentCents,
		paymentText: `${formatMoney(summary.monthlyPaymentCents)} a month`,
		headline,
		months: summary.months,
		...(free === undefined ? {} : { debtFreeDate: free }),
		totalInterestCents: summary.totalInterestCents,
		totalPaidCents: summary.totalPaidCents,
		interestText:
			state === "paid_off"
				? `About ${formatMoney(summary.totalInterestCents)} of interest inside the plan, at the rates typed.`
				: "",
		debts: summary.debts.map((line) => {
			const debt = enrolled.find((d) => d.id === line.debtId);
			const off = debt?.agencyPayoffDate;
			return {
				agencyDayText: agencyDayWords(debt?.agencyDay),
				agencyPayoffText: off === undefined ? "" : dayWords(off),
				debtId: line.debtId,
				name: line.name,
				status: line.status,
				rateText: line.aprBp === 0 ? "No interest" : `${aprText(line.aprBp)} a year`,
				aprBp: line.aprBp,
				monthlyCents: line.monthlyCents,
				monthlyText: `${formatMoney(line.monthlyCents)} a month`,
				payoffText:
					line.date === undefined ? "Does not pay off at this amount" : `Paid off by ${dayWords(line.date)}`,
			};
		}),
		outsideNote: OUTSIDE_NOTE,
		canEnd,
		endHint: canEnd ? "" : "To end the plan, mark every debt in it paid off first.",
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
	const payoff = summaryOf(snapshot, active);
	const cleared = new Map((payoff?.plan.order ?? []).map((c) => [c.debtId, c.date]));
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
		active: sorted.map((d) => rowOf(d, snapshot, cleared)),
		paidOff: [...paidOff]
			.sort((a, b) => (b.endedAt ?? "").localeCompare(a.endedAt ?? "") || a.name.localeCompare(b.name))
			.map((d) => rowOf(d, snapshot, cleared)),
		totals: {
			balanceCents,
			minimumCents,
			text: `You owe ${formatMoney(balanceCents)} and the payments are ${formatMoney(minimumCents)} a month.`,
		},
		...(nextPromo === undefined ? {} : { nextPromo }),
		reminders,
		payoff,
		plan: planSectionOf(snapshot, payoff),
	};
}
