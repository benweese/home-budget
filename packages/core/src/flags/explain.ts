/**
 * "Why is there a flag?" (MR-261): the plain-words reasoning behind one flag, built from the numbers the rule itself kept in the
 * flag's `facts` and from `FLAG_LIMITS`, and from nothing else. It says which money rule raised it, what the rule compared, why it
 * is rated as it is, and what would make it go away. Every figure is one of the rule's own, written with the same money and day
 * functions the flag's reason uses; the only arithmetic is the handful of sums the rule itself makes (a gap in days, a day a
 * window ends, the budget an envelope would need). No model reads or words any of it.
 *
 * It takes a {@link Flag} (what a person is sent), so a name that is private to someone else is already gone: `name` is absent and
 * the sentences say "this store". A caller that cleans names (Bob does) passes the clean one in.
 */

import { addDays, daysBetween, type IsoDate } from "../dates.ts";
import {
	NEW_CHARGE_DAYS,
	PAYMENT_EARLY_DAYS,
	PAYMENT_GRACE_DAYS,
	PAYMENT_SHORT_CENTS,
} from "../debt-bank.ts";
import { formatDay } from "../format.ts";
import { BILL_EARLY_DAYS } from "./missing-bill.ts";
import { CADENCE_GAPS, QUIET_AFTER, WEEKLY_MIN_TIMES } from "./new-subscription.ts";
import { money, plural, timesText } from "./shared.ts";
import {
	FLAG_LIMITS,
	FLAG_SEVERITY_WORDS,
	type Flag,
	type FlagCadence,
	type FlagFacts,
	type FlagLimits,
	type FlagRule,
	type FlagSeverity,
} from "./types.ts";

/** How long a caught canary token stays raised, in days (the Worker's `CANARY_FLAG_DAYS`; a Worker test checks they agree). */
export const CANARY_RAISED_DAYS = 30;

/** The money rule each flag comes from (`docs/money-rules.md`). */
export const FLAG_RULE_IDS: Readonly<Record<FlagRule, string>> = {
	"big-charge": "MR-240",
	"double-charge": "MR-241",
	"new-subscription": "MR-242",
	"missing-bill": "MR-243",
	"envelope-pace": "MR-244",
	"canary-hit": "MR-246",
	"look-later": "MR-249",
	"price-up": "MR-280",
	"large-deposit": "MR-401",
	"big-bill": "MR-380",
	"probably-ended": "MR-390",
	"bank-account": "MR-601",
	"debt-payment": "MR-624",
	"closed-card-charge": "MR-624",
};

/** One flag, explained. Every field is whole sentences with the figures already written. */
export interface FlagExplanation {
	readonly flagId: string;
	readonly rule: FlagRule;
	/** "MR-240". */
	readonly ruleId: string;
	/** "Bigger than usual". */
	readonly title: string;
	readonly severity: FlagSeverity;
	/** "Check soon". */
	readonly severityWords: string;
	/** The day the flag is about. */
	readonly day: IsoDate;
	/** The numbers the rule compared, one sentence each. */
	readonly compared: readonly string[];
	/** Why it is rated as it is. */
	readonly rated: string;
	/** What would make it go away, one sentence each. */
	readonly clears: readonly string[];
}

/** The smallest budget (in cents) that keeps a pace of `expectedCents` inside the margin: any less and the flag is raised. */
export const paceClearsAtBudget = (expectedCents: number, limits: FlagLimits = FLAG_LIMITS): number =>
	Math.ceil((expectedCents * 100) / (100 + limits.envelopePace.marginPercent));

const rated = (flag: Pick<Flag, "severity">, ladder: string): string =>
	`It is rated "${FLAG_SEVERITY_WORDS[flag.severity]}". ${ladder}`;

const everyWord: Readonly<Record<FlagCadence, string>> = { week: "weekly", month: "monthly", year: "yearly" };

/** What a rule's pieces say, before they are wrapped as an explanation. */
interface Pieces {
	readonly compared: readonly string[];
	readonly rated: string;
	readonly clears: readonly string[];
}

function bigCharge(
	facts: Extract<FlagFacts, { rule: "big-charge" }>,
	flag: Flag,
	name: string | undefined,
	limits: FlagLimits,
): Pieces {
	const rule = limits.bigCharge;
	const store = name || "this store";
	return {
		compared: [
			`The charge is ${money(facts.chargeCents)} on ${formatDay(flag.date)}.`,
			`The usual at ${store} is ${money(facts.usualCents)}, the middle of its ${plural(facts.priorCount, "earlier charge")} in the last ${String(rule.lookbackDays)} days.`,
			`That makes this one ${timesText(facts.timesTenths)} the usual. The rule flags a charge that is ${timesText(rule.timesTenths)} the usual or more, and at least ${money(rule.minCents)}, from the last ${String(limits.recentDays)} days.`,
		],
		rated: rated(
			flag,
			`${timesText(rule.highTenths)} the usual or more is "${FLAG_SEVERITY_WORDS.high}", ${timesText(rule.mediumTenths)} or more is "${FLAG_SEVERITY_WORDS.medium}", and anything under that is "${FLAG_SEVERITY_WORDS.low}".`,
		),
		clears: [
			`A charge is only checked for ${String(limits.recentDays)} days, so this flag stops being raised after ${formatDay(addDays(flag.date, limits.recentDays))}.`,
			`It also goes if the charge is changed or removed so that it is no longer ${timesText(rule.timesTenths)} the usual.`,
		],
	};
}

function doubleCharge(
	facts: Extract<FlagFacts, { rule: "double-charge" }>,
	name: string | undefined,
	limits: FlagLimits,
): Pieces {
	const rule = limits.doubleCharge;
	const store = name || "this store";
	const gap = daysBetween(facts.firstDate, facts.secondDate);
	const within = rule.withinDays === 0 ? "on the same day" : `within ${plural(rule.withinDays, "day")}`;
	return {
		compared: [
			gap === 0
				? `${store} charged ${money(facts.chargeCents)} twice on ${formatDay(facts.firstDate)}.`
				: `${store} charged ${money(facts.chargeCents)} on ${formatDay(facts.firstDate)} and again on ${formatDay(facts.secondDate)}, ${plural(gap, "day")} apart.`,
			`The rule flags the same amount at the same store ${within}, on charges of ${money(rule.minCents)} or more, when the second one is from the last ${String(limits.recentDays)} days. It leaves out a purchase split across envelopes and a bill posting on its own schedule.`,
		],
		rated: rated(
			{ severity: facts.chargeCents >= rule.highCents ? "high" : "medium" },
			`A charge of ${money(rule.highCents)} or more is "${FLAG_SEVERITY_WORDS.high}", and anything under that is "${FLAG_SEVERITY_WORDS.medium}".`,
		),
		clears: [
			`The second charge is only checked for ${String(limits.recentDays)} days, so this flag stops being raised after ${formatDay(addDays(facts.secondDate, limits.recentDays))}.`,
			"It also goes if either charge is changed or removed, or the purchase is split across envelopes.",
		],
	};
}

function newSubscription(
	facts: Extract<FlagFacts, { rule: "new-subscription" }>,
	flag: Flag,
	name: string | undefined,
	limits: FlagLimits,
): Pieces {
	const rule = limits.newSubscription;
	const store = name || "This store";
	// Every cadence has one row in `CADENCE_GAPS`: how far apart its charges may be, in days.
	const gapWords = CADENCE_GAPS.filter(([every]) => every === facts.every)
		.map(([, low, high]) => `${String(low)} to ${String(high)}`)
		.join("");
	const needed = facts.every === "week" ? WEEKLY_MIN_TIMES : 2;
	return {
		compared: [
			`${store} has charged ${money(facts.chargeCents)} ${facts.times === 2 ? "twice" : `${String(facts.times)} times`}, about ${everyWord[facts.every]}, from ${formatDay(facts.firstDate)} to ${formatDay(facts.lastDate)}.`,
			`For a ${everyWord[facts.every]} run the rule wants ${String(needed)} charges of the same amount, ${gapWords} days apart.`,
			`It calls a run new when the store's first charge is from the last ${String(rule.firstSeenDays)} days, the record reaches back ${String(rule.knownHistoryDays)} days before it and the store is not on the Recurring list. Charges under ${money(rule.minCents)} are left out.`,
		],
		rated: rated(
			flag,
			`A charge of ${money(rule.mediumCents)} or more is "${FLAG_SEVERITY_WORDS.medium}", and anything under that is "${FLAG_SEVERITY_WORDS.low}".`,
		),
		clears: [
			`Putting ${name || "the store"} on the Recurring list clears it.`,
			`It stops being raised after ${formatDay(addDays(facts.lastDate, QUIET_AFTER[facts.every]))} if no new charge comes (a ${everyWord[facts.every]} run goes quiet after ${String(QUIET_AFTER[facts.every])} days), and once the store's first charge is more than ${String(rule.firstSeenDays)} days old.`,
		],
	};
}

function missingBill(
	facts: Extract<FlagFacts, { rule: "missing-bill" }>,
	name: string | undefined,
	limits: FlagLimits,
): Pieces {
	const rule = limits.missingBill;
	const bill = name || "A bill";
	const tolerance = `${String(rule.amountToleranceTenthsPercent / 10)}%`;
	return {
		compared: [
			`${bill} (about ${money(facts.amountCents)}) should have landed ${formatDay(facts.dueDate)}, and it is ${plural(facts.daysLate, "day")} late.`,
			`The rule waits ${plural(rule.graceDays, "day")} for the bank. Then it looks for a charge since ${plural(BILL_EARLY_DAYS, "day")} before the due day that names the bill, is at a store with its name, or is within ${tolerance} of ${money(facts.amountCents)}. It found none.`,
		],
		rated: rated(
			{ severity: facts.amountCents >= rule.highCents ? "high" : "medium" },
			`A bill of ${money(rule.highCents)} or more is "${FLAG_SEVERITY_WORDS.high}", and anything under that is "${FLAG_SEVERITY_WORDS.medium}".`,
		),
		clears: [
			`A charge that names it, comes from a store with its name or is within ${tolerance} of ${money(facts.amountCents)} clears it.`,
			`It stops being raised after ${formatDay(addDays(facts.dueDate, rule.graceDays + rule.lookbackDays))}, ${plural(rule.graceDays + rule.lookbackDays, "day")} after the due day, and it goes if the item is ended on the Recurring page.`,
		],
	};
}

function envelopePace(
	facts: Extract<FlagFacts, { rule: "envelope-pace" }>,
	flag: Flag,
	name: string | undefined,
	limits: FlagLimits,
): Pieces {
	const rule = limits.envelopePace;
	const envelope = name || "This envelope";
	const over = money(-flag.amountCents);
	if (facts.basis === "planned") {
		return {
			compared: [
				`${envelope} has ${money(facts.leftCents)} left, and ${money(facts.expectedCents)} is already planned against it before the period ends.`,
				`The planned charges are more than what is left, by ${over}.`,
				`The rule flags an envelope when the charges already planned against it are more than what is left, on an envelope of at least ${money(rule.minBudgetCents)}.`,
			],
			rated: rated(flag, `A flag of this kind is always "${FLAG_SEVERITY_WORDS.medium}".`),
			clears: [
				`It clears if ${over} more is moved into the envelope, or if planned charges are moved, changed or removed so that they fit in what is left.`,
			],
		};
	}
	return {
		compared: [
			`${envelope} holds ${money(facts.budgetCents)} for this period and has used ${money(facts.spentCents)} in ${String(facts.elapsedDays)} of ${String(facts.totalDays)} days.`,
			`Carried on at that pace it ends near ${money(facts.expectedCents)}, which is ${over} over what it holds.`,
			`The rule flags a pace more than ${String(rule.marginPercent)}% over, after at least ${plural(rule.minElapsedDays, "day")} of the period, on an envelope of at least ${money(rule.minBudgetCents)}.`,
		],
		rated: rated(
			flag,
			`A pace ${String(rule.highPercent)}% or more over is "${FLAG_SEVERITY_WORDS.high}", and one more than ${String(rule.marginPercent)}% over is "${FLAG_SEVERITY_WORDS.medium}".`,
		),
		clears: [
			`It clears if the envelope held at least ${money(paceClearsAtBudget(facts.expectedCents, limits))} for this period (it holds ${money(facts.budgetCents)}), for example when money is moved in.`,
			`It is checked again each time the flags are read, so it goes by itself when the pace falls inside the margin, or when the period ends, ${plural(facts.totalDays - facts.elapsedDays, "day")} from now.`,
		],
	};
}

function canaryHit(facts: Extract<FlagFacts, { rule: "canary-hit" }>, flag: Flag): Pieces {
	return {
		compared: [
			`Bob stopped ${plural(facts.count, "model call")} on ${formatDay(flag.date)} because ${facts.count === 1 ? "it held" : "they held"} a canary token. Nothing was sent to the model.`,
			"A canary token is a made-up string planted where nothing should ever read it, so finding one on its way to the model means something leaked.",
		],
		rated: rated(flag, `This kind of flag is always "${FLAG_SEVERITY_WORDS.high}".`),
		clears: [
			`It stays raised for ${String(CANARY_RAISED_DAYS)} days, until ${formatDay(addDays(flag.date, CANARY_RAISED_DAYS))}, unless someone answers it. Another catch on the same day is a new flag.`,
		],
	};
}

function lookLater(facts: Extract<FlagFacts, { rule: "look-later" }>, flag: Flag): Pieces {
	return {
		compared: [
			`This flag was set by hand: a person marked this line to look at later on ${formatDay(facts.markedOn)}. The line is from ${formatDay(flag.date)}.`,
			"No rule compared any numbers. A mark never changes the line, its money, its envelope or its lock.",
		],
		rated: rated(
			flag,
			`A mark is always "${FLAG_SEVERITY_WORDS.medium}": a person chose to look again, it is not a warning about money.`,
		),
		clears: [
			'Taking the mark off the line clears it. Answering "It\'s fine" hides it for good, and "Remind me in a week" hides it until it comes back.',
			"Marking the line again after taking the mark off is a new flag, raised even if the first was answered.",
		],
	};
}

function priceUp(
	facts: Extract<FlagFacts, { rule: "price-up" }>,
	flag: Flag,
	name: string | undefined,
	limits: FlagLimits,
): Pieces {
	const rule = limits.priceUp;
	const item = name || "This item";
	return {
		compared: [
			`${item} charged ${money(facts.chargeCents)} on ${formatDay(flag.date)}, and ${money(facts.oldCents)} on ${formatDay(facts.previousDate)}, the posted charge before it.`,
			`That is ${money(facts.riseCents)} more, up ${String(facts.risePercent)}%.`,
			`The rule flags a Recurring subscription or fixed bill whose newest posted charge is at least ${money(rule.minRiseCents)} and at least ${String(rule.minRisePercent)}% above the one before, from the last ${String(limits.recentDays)} days.`,
		],
		rated: rated(
			flag,
			`A rise of ${money(rule.mediumRiseCents)} or more, or of ${String(rule.mediumRisePercent)}% or more, is "${FLAG_SEVERITY_WORDS.medium}", and anything under that is "${FLAG_SEVERITY_WORDS.low}".`,
		),
		clears: [
			`A charge is only checked for ${String(limits.recentDays)} days, so this flag stops being raised after ${formatDay(addDays(flag.date, limits.recentDays))}.`,
			"The next charge at the same price is no rise against the one before it, so the flag stops by itself then. It also goes if the item is marked as varying or the charge is changed or removed.",
		],
	};
}

function largeDeposit(
	facts: Extract<FlagFacts, { rule: "large-deposit" }>,
	flag: Flag,
	name: string | undefined,
	limits: FlagLimits,
): Pieces {
	const rule = limits.largeDeposit;
	return {
		compared: [
			`${name ? `${name} put` : "A source put"} ${money(facts.depositCents)} into checking on ${formatDay(flag.date)}.`,
			`The rule flags money in of ${money(rule.minCents)} or more from the last ${String(limits.recentDays)} days that is not a paycheck or other Recurring item, a money movement or a fund's money, and that the same source has not matched with at least ${String(rule.usualPercent)}% as much in the last ${String(rule.lookbackDays)} days.`,
			`Only the admin is sent it, and the app never moves money: it only suggests moving some to savings for the backup fund.`,
		],
		rated: rated(
			flag,
			`${money(rule.mediumCents)} or more is "${FLAG_SEVERITY_WORDS.medium}", and anything under that is "${FLAG_SEVERITY_WORDS.low}".`,
		),
		clears: [
			`It clears by itself once transfers to savings dated on or after the deposit add up to ${String(rule.handledPercent)}% of it or more (${money(facts.movedCents)} so far).`,
			`"It's fine" hides it for both people. It also stops being raised after ${formatDay(addDays(flag.date, limits.recentDays))}.`,
		],
	};
}

function bigBill(
	facts: Extract<FlagFacts, { rule: "big-bill" }>,
	flag: Flag,
	name: string | undefined,
	limits: FlagLimits,
): Pieces {
	const rule = limits.bigBill;
	const item = name || "This bill";
	const amount = facts.estimate
		? `about ${money(facts.amountCents)}, an estimate (what the bank last posted for it, or its own amount)`
		: money(facts.amountCents);
	return {
		compared: [
			`${item} comes once a year or less often, costs ${amount} and is due ${formatDay(facts.dueDate)}, ${plural(facts.daysAway, "day")} from the day this flag was worked out.`,
			facts.paychecksLeft === 0
				? "No paycheck lands before the bill's day, so the whole amount is the figure to set aside."
				: `${plural(facts.paychecksLeft, "paycheck")} land before it, so ${money(facts.amountCents)} over ${String(facts.paychecksLeft)}, rounded up to the cent, is ${money(facts.perPaycheckCents)} each.`,
			`The rule reads a Recurring item that takes money out yearly or every 12 months or more, of at least ${money(rule.minCents)}.`,
		],
		rated: rated(
			flag,
			`From ${String(rule.farDays)} days before the bill it is "${FLAG_SEVERITY_WORDS.low}", and from ${String(rule.nearDays)} days before it is "${FLAG_SEVERITY_WORDS.medium}". It is never higher: it gives notice, it does not judge.`,
		),
		clears: [
			'A charge that posts for that time of the bill clears it. Answering "It\'s fine" hides this warning only; the one at 30 days is its own flag.',
			"It also goes if the item is ended, changed to a smaller amount than the rule's size, or moved out of the next 90 days.",
		],
	};
}

function probablyEnded(
	facts: Extract<FlagFacts, { rule: "probably-ended" }>,
	flag: Flag,
	name: string | undefined,
	limits: FlagLimits,
): Pieces {
	const item = name || "This bill";
	const grace = limits.missingBill.graceDays;
	return {
		compared: [
			`${item} (about ${money(facts.amountCents)}) should have landed ${String(facts.cycles)} times in a row, from ${formatDay(facts.firstDueDate)} to ${formatDay(facts.lastDueDate)}, and no charge stands for any of them.`,
			`A charge stands for a day when it names the bill and that day, or sits at a store with the bill's name, or is within the bill's own amount, from ${String(BILL_EARLY_DAYS)} days before the day (the same test as "A bill hasn't shown up").`,
			`The rule counts the last ${String(facts.cycles)} days the bill should have landed that are more than ${String(grace)} days past and inside the last ${String(limits.probablyEnded.lookbackDays)} days.`,
		],
		rated: rated(
			flag,
			`It is always "${FLAG_SEVERITY_WORDS.low}": it is a question about the bill, not a warning about money. It takes the place of "A bill hasn't shown up" for the same bill.`,
		),
		clears: [
			'"Yes, it ended" gives the bill a last day (the day before the first one missed) and the flag goes. "No, it\'s still going" hides it for good.',
			"A charge that stands for any of the last days it should have landed clears it, and so does giving the bill a last day or marking it as varying.",
		],
	};
}

function bankAccount(
	facts: Extract<FlagFacts, { rule: "bank-account" }>,
	flag: Flag,
	name: string | undefined,
): Pieces {
	const who = name || "This account";
	const kept = "Until then the app shows the last balance it read, with its date.";
	if (facts.state === "needs-login") {
		return {
			compared: [`${who} asked for a new login on ${formatDay(facts.since)}.`, kept],
			rated: rated(flag, "A login doesn't fix itself: someone has to sign in again."),
			clears: [
				"Sign in to this bank again in SimpleFIN Bridge. The flag goes by itself at the next pull after that.",
			],
		};
	}
	if (facts.state === "error") {
		return {
			compared: [
				`The bank has reported a problem with ${who} since ${formatDay(facts.since)}.`,
				"New balances still come, so what the app shows may be current.",
			],
			rated: rated(flag, "It may sort itself out, so it is a step below a login that is needed."),
			clears: [
				"It goes by itself at the first pull where the bank reports no problem with it.",
				"If it stays, check the account in SimpleFIN Bridge.",
			],
		};
	}
	return {
		compared: [`${who} hasn't had a newer balance since ${formatDay(facts.since)}.`, kept],
		rated: rated(flag, "It may sort itself out, so it is a step below a login that is needed."),
		clears: [
			"It goes by itself at the next pull that brings a newer balance.",
			"If it stays, check the account in SimpleFIN Bridge. An account removed there is forgotten by the app, at once or within about a month.",
		],
	};
}

function debtPayment(
	facts: Extract<FlagFacts, { rule: "debt-payment" }>,
	flag: Flag,
	name: string | undefined,
): Pieces {
	const debt = name || "this debt";
	return {
		compared: [
			`${money(facts.monthlyCents)} to ${debt} was due ${formatDay(facts.dueDate)}, ${plural(facts.daysLate, "day")} before this flag was worked out.`,
			`No payment of that size (up to ${money(PAYMENT_SHORT_CENTS)} short) posted on the debt's own account from ${String(PAYMENT_EARLY_DAYS)} days before the pay day on.`,
			`The rule waits until the pay day is more than ${String(PAYMENT_GRACE_DAYS)} days past and the bank's data reaches that far.`,
		],
		rated: rated(
			flag,
			`It is always "${FLAG_SEVERITY_WORDS.high}": a missed payment can cost a fee or the plan's rate.`,
		),
		clears: [
			"It clears by itself when the payment posts on the account.",
			'"It\'s fine" hides it for both people.',
		],
	};
}

function closedCardCharge(
	facts: Extract<FlagFacts, { rule: "closed-card-charge" }>,
	flag: Flag,
	name: string | undefined,
): Pieces {
	const debt = name || "A card";
	return {
		compared: [
			`${debt} is in the debt management plan, so it should be closed, and ${money(facts.chargeCents)} was charged to it on ${formatDay(flag.date)}.`,
			"Interest, fees and payments are not purchases and are left out.",
		],
		rated: rated(
			flag,
			`It is always "${FLAG_SEVERITY_WORDS.high}": a charge on a closed card is a mistake or someone else's.`,
		),
		clears: [
			'"It\'s fine" hides it for both people.',
			`It stops being raised ${String(NEW_CHARGE_DAYS)} days after ${formatDay(flag.date)}.`,
		],
	};
}

function piecesOf(flag: Flag, name: string | undefined, limits: FlagLimits): Pieces {
	const facts = flag.facts;
	switch (facts.rule) {
		case "big-charge":
			return bigCharge(facts, flag, name, limits);
		case "double-charge":
			return doubleCharge(facts, name, limits);
		case "new-subscription":
			return newSubscription(facts, flag, name, limits);
		case "missing-bill":
			return missingBill(facts, name, limits);
		case "envelope-pace":
			return envelopePace(facts, flag, name, limits);
		case "canary-hit":
			return canaryHit(facts, flag);
		case "look-later":
			return lookLater(facts, flag);
		case "price-up":
			return priceUp(facts, flag, name, limits);
		case "large-deposit":
			return largeDeposit(facts, flag, name, limits);
		case "big-bill":
			return bigBill(facts, flag, name, limits);
		case "probably-ended":
			return probablyEnded(facts, flag, name, limits);
		case "bank-account":
			return bankAccount(facts, flag, name);
		case "debt-payment":
			return debtPayment(facts, flag, name);
		case "closed-card-charge":
			return closedCardCharge(facts, flag, name);
	}
}

/**
 * The reasoning behind one flag. `name` is the store, bill or envelope as the caller may say it: left out it is the flag's own
 * name (absent when the flag is private to someone else, and the sentences then say "this store"). Nothing depends on today's
 * date: every day named is the flag's own plus a rule's window. `limits` is for tests.
 */
export function explainFlag(
	flag: Flag,
	name: string | undefined = flag.name,
	limits: FlagLimits = FLAG_LIMITS,
): FlagExplanation {
	const pieces = piecesOf(flag, name, limits);
	return {
		flagId: flag.id,
		rule: flag.rule,
		ruleId: FLAG_RULE_IDS[flag.rule],
		title: flag.title,
		severity: flag.severity,
		severityWords: FLAG_SEVERITY_WORDS[flag.severity],
		day: flag.date,
		compared: pieces.compared,
		rated: pieces.rated,
		clears: pieces.clears,
	};
}
