/**
 * Warning flags (MR-240 to MR-250): the types. A flag is a plain-words heads-up the app works out by fixed rules from the
 * household's own entries, recurring items and envelopes. No model, no guessing: every flag carries the numbers that raised it,
 * and its reason is a sentence built from them. Nothing here writes or notifies; a caller shows flags and a dismissal (kept by
 * the Worker) hides one.
 *
 * Two shapes: {@link RawFlag} is what the rules make (it knows the names, and who a private thing belongs to), {@link Flag} is
 * what a person is sent (`flagsFor` has hidden the names of what is private to someone else, and dropped the dismissed).
 */

import type { IsoDate } from "../dates.ts";
import type { Envelope, EnvelopeMove } from "../envelopes.ts";
import type { ForecastEntry, ForecastRecurring } from "../forecast.ts";

/** The rules, each its own pure function in this folder (the seventh is a person's own mark, not a comparison). */
export const FLAG_RULES = [
	"big-charge",
	"double-charge",
	"new-subscription",
	"missing-bill",
	"envelope-pace",
	"canary-hit",
	"look-later",
	"price-up",
	"large-deposit",
	"big-bill",
	"probably-ended",
	"bank-account",
	"debt-payment",
	"closed-card-charge",
] as const;
/** Which rule raised a flag. */
export type FlagRule = (typeof FLAG_RULES)[number];

/** How much a flag matters. Words and an icon carry it, never colour alone. No push logic lives in core. */
export const FLAG_SEVERITIES = ["low", "medium", "high"] as const;
/** How much a flag wants attention. */
export type FlagSeverity = (typeof FLAG_SEVERITIES)[number];

/** How a severity reads on screen: words, never a colour alone. */
export const FLAG_SEVERITY_WORDS: Readonly<Record<FlagSeverity, string>> = {
	high: "Check soon",
	medium: "Worth a look",
	low: "Just so you know",
};

/** The cadence a new subscription seems to have. */
export type FlagCadence = "week" | "month" | "year";

/**
 * The numbers behind a flag, typed per rule. Every amount is positive whole cents (a size, not a direction; the flag's own
 * `amountCents` is the signed one). No name is in here: the store, bill or envelope is the flag's own `name`.
 */
export type FlagFacts =
	| {
			readonly rule: "big-charge";
			readonly chargeCents: number;
			/** The median of that store's earlier charges in the last 90 days. */
			readonly usualCents: number;
			/** The charge over the usual, in tenths (31 = 3.1 times). */
			readonly timesTenths: number;
			readonly priorCount: number;
	  }
	| {
			readonly rule: "double-charge";
			readonly chargeCents: number;
			readonly firstDate: IsoDate;
			readonly secondDate: IsoDate;
	  }
	| {
			readonly rule: "new-subscription";
			readonly chargeCents: number;
			readonly every: FlagCadence;
			/** How many charges in the run (2 or more). */
			readonly times: number;
			readonly firstDate: IsoDate;
			readonly lastDate: IsoDate;
	  }
	| {
			readonly rule: "missing-bill";
			readonly recurringId: string;
			readonly amountCents: number;
			/** The day the bank should have seen it. */
			readonly dueDate: IsoDate;
			readonly daysLate: number;
	  }
	| {
			readonly rule: "envelope-pace";
			readonly basis: "pace" | "planned";
			readonly spentCents: number;
			/** What the period holds, moves included. */
			readonly budgetCents: number;
			readonly leftCents: number;
			/** Where the spending is heading (`pace`) or what is planned for the rest of the period (`planned`). */
			readonly expectedCents: number;
			readonly elapsedDays: number;
			readonly totalDays: number;
	  }
	| {
			readonly rule: "canary-hit";
			/** How many model calls were stopped that day. */
			readonly count: number;
			/** The first 3 characters of each different token caught, never more. */
			readonly prefixes: readonly string[];
	  }
	| {
			readonly rule: "look-later";
			/** The household's day the mark was made. No name and no id: who marked it is in the reason, and ids never hold names. */
			readonly markedOn: IsoDate;
	  }
	| {
			readonly rule: "price-up";
			/** The Recurring item whose charge went up. */
			readonly recurringId: string;
			/** The newer charge and the posted one before it. */
			readonly chargeCents: number;
			readonly oldCents: number;
			readonly riseCents: number;
			/** The rise as a share of the old charge, whole percent, rounded down. */
			readonly risePercent: number;
			/** The day the earlier charge posted. */
			readonly previousDate: IsoDate;
	  }
	| {
			readonly rule: "large-deposit";
			readonly depositCents: number;
			/** What was moved to savings on or after the deposit's day (less than half of it, or the flag would be gone). */
			readonly movedCents: number;
	  }
	| {
			readonly rule: "big-bill";
			readonly recurringId: string;
			/** What the bill is expected to cost (an estimate when `estimate`). */
			readonly amountCents: number;
			/** The day the bank should see it. */
			readonly dueDate: IsoDate;
			readonly daysAway: number;
			/** Which warning: 90 (31 to 90 days out) or 30 (30 days or less). */
			readonly stage: 30 | 90;
			readonly estimate: boolean;
			/** Paychecks landing before the bill's day. */
			readonly paychecksLeft: number;
			/** What to set aside from each, rounded up; the whole amount when no paycheck is left. */
			readonly perPaycheckCents: number;
	  }
	| {
			readonly rule: "probably-ended";
			readonly recurringId: string;
			/** What the item takes each time (positive cents). */
			readonly amountCents: number;
			/** How many days in a row it should have landed with no charge (the rule's own count). */
			readonly cycles: number;
			/** The first and the last of those days (as the bank would see them). */
			readonly firstDueDate: IsoDate;
			/** The first one's scheduled day (before any shift to a business day): the day an end day must come before. */
			readonly firstScheduledDate: IsoDate;
			readonly lastDueDate: IsoDate;
			readonly daysSinceLast: number;
	  }
	| {
			readonly rule: "bank-account";
			/** `error`: the bank reports a problem with it, though new balances still come. */
			readonly state: "needs-login" | "stuck" | "error";
			/** The household's day it first asked for a login, stopped updating, or had the error. */
			readonly since: IsoDate;
			/** How many accounts the flag is about. */
			readonly accounts: number;
	  }
	| {
			readonly rule: "debt-payment";
			readonly debtId: string;
			/** The pay day that has nothing to show for it. */
			readonly dueDate: IsoDate;
			readonly monthlyCents: number;
			readonly daysLate: number;
	  }
	| {
			readonly rule: "closed-card-charge";
			readonly debtId: string;
			/** What was charged (positive cents). */
			readonly chargeCents: number;
	  };

/** What a flag is about, so a page can find it: the entries on the Ledger, the recurring item, the envelope. */
export interface FlagSubject {
	readonly entryIds: readonly string[];
	readonly recurringId?: string;
	/** Left out when the envelope is private to someone else (its id is withheld with its name). */
	readonly envelopeId?: string;
}

/**
 * A Member's request that the admin update the recurring amount behind a price that went up (MR-282). The name is the person's
 * own, as the people table has it; `byYou` is true for the person it is sent to, so their page says "You asked" and the admin's
 * says "Morticia asked you".
 */
export interface FlagAsk {
	readonly byName: string;
	readonly byYou: boolean;
}

/** A flag as a person is sent it. */
export interface Flag {
	/**
	 * Stable: a hash of the rule, what it is about and the period, so a dismissal sticks and a condition that goes on does not
	 * raise a second flag. Safe to show; a caller can only dismiss an id the rules currently raise.
	 */
	readonly id: string;
	readonly rule: FlagRule;
	readonly severity: FlagSeverity;
	/** "Bigger than usual". */
	readonly title: string;
	/** The Ledger chip's words: "Flag: bigger than usual". */
	readonly chip: string;
	/** One plain sentence built from the numbers: "This is 3x the usual at Graveside Grocer: $87.40 against $29.00." */
	readonly reason: string;
	/** The signed amount it is about (money out is negative), for the Money component. */
	readonly amountCents: number;
	/** The day it is about: the charge, the due day, today for an envelope. Newest first within a severity. */
	readonly date: IsoDate;
	readonly subject: FlagSubject;
	readonly facts: FlagFacts;
	/** The store, bill or envelope it is about. Absent when it is private to someone else (see `hidden`). */
	readonly name?: string;
	/** True when the name is withheld because it is private to someone else: the amount and the reason stay. */
	readonly hidden: boolean;
	/** Set when a Member asked the admin to update the recurring amount (price went up only); absent until someone asks. */
	readonly asked?: FlagAsk;
}

/** What the rules make: a {@link Flag} with its names, who they are private to, and how it reads with the names withheld. */
export interface RawFlag extends Omit<Flag, "hidden"> {
	/** The people a private part of it belongs to (an envelope's maker, whoever ticked an entry Private); empty = nothing private. */
	readonly privateOwners: readonly string[];
	/** The same flag with every name taken out. */
	readonly masked: Pick<Flag, "reason" | "subject">;
}

/** An entry as the rules read it: the forecast's entry, plus who named it and whether it is money moving rather than spending. */
export interface FlagEntry extends ForecastEntry {
	/** The canonical merchant the aliases read (`canonicalizeAll`); none = the rules read the note's own name. */
	readonly merchant?: string;
	/** A transfer, savings or trust move, mortgage set-aside or other money movement: no rule reads it as spending. */
	readonly movement?: true;
	/** The person who ticked it Private: only they see the name. */
	readonly privateBy?: string;
	/** Money out the Money movements table reads as savings out (a transfer to savings): the large-deposit rule reads it as "handled". */
	readonly savingsOut?: true;
}

/** A recurring item as the rules read it. */
export interface FlagRecurring extends ForecastRecurring {
	/** The Recurring page's kind. Income and transfers are never "a bill that is missing". */
	readonly kind?: "fixed" | "variable bill" | "flex" | "subscription" | "transfer" | "income" | "other";
	/** The household said this one's amount or timing varies, so a missing one is not news. */
	readonly varies?: true;
}

/** One canary token caught on its way to the model (MR-246): what the Worker's audit line says, and nothing of the token but its start. */
export interface FlagCanaryHit {
	/** The audit line's id: only to tell two catches apart. */
	readonly id: string;
	/** The household's day it happened. */
	readonly date: IsoDate;
	/** The token's first characters (3 at most are used). */
	readonly prefix: string;
}

/**
 * A "look at this later" mark that is ON (MR-248): a person pressed "Mark to look at later" on a Ledger line and nobody has taken
 * it off since. The Worker keeps marks as an append-only log and hands in the newest row of each entry when it says marked.
 */
export interface FlagMark {
	/** The mark's own id (the log row that turned it on). A new mark after one was taken off has a new id, so it is a new flag. */
	readonly id: string;
	readonly entryId: string;
	/** The person who marked it (an id, never shown). */
	readonly markedBy: string;
	/** That person's name as the app shows it (the people table's): it goes in the reason, never in an id. */
	readonly markedByName: string;
	/** The household's day it was marked. */
	readonly markedOn: IsoDate;
}

/** A connected account that needs a new login or has stopped updating (MR-601), from how the accounts stand now. */
export interface FlagBankTrouble {
	/** The app's own id for the account. */
	readonly accountId: string;
	/** Absent when the bank sent no accounts, only that it needs a login. */
	readonly name?: string | undefined;
	readonly institution: string | null;
	readonly state: "needs-login" | "stuck" | "error";
	/** The household's day it started. */
	readonly since: IsoDate;
}

/** A debt payment that has not shown up on the debt's account (MR-620), already decided by `paymentCheck`. */
export interface FlagMissedPayment {
	readonly debtId: string;
	readonly debtName: string;
	readonly dueDate: IsoDate;
	readonly monthlyCents: number;
}

/** A purchase on a card that should be closed (MR-622), already picked by `closedCardCharges`. */
export interface FlagClosedCardCharge {
	readonly debtId: string;
	readonly debtName: string;
	readonly lineId: string;
	readonly day: IsoDate;
	/** Negative, as the account reports it. */
	readonly amountCents: number;
	readonly description: string;
}

/** What the rules read. `entries` need only reach back 120 days (and any planned ahead); older ones change nothing. */
export interface FlagsInput {
	/** The household's day. */
	readonly today: IsoDate;
	readonly entries: readonly FlagEntry[];
	/**
	 * The first day `entries` reaches back to, when it is a window and not the whole record. A custom envelope that began before it
	 * has spending the rules cannot see, so none is judged. Left out = the entries are the whole record.
	 */
	readonly entriesFrom?: IsoDate;
	readonly recurring: readonly FlagRecurring[];
	readonly envelopes: readonly Envelope[];
	readonly moves: readonly EnvelopeMove[];
	/** Canary tokens caught lately (MR-246). Left out = none. */
	readonly canaryHits?: readonly FlagCanaryHit[];
	/** The "look at this later" marks that are on (MR-248 to MR-250). Left out = none. */
	readonly marks?: readonly FlagMark[];
	/**
	 * The marked entries that are older than the window `entries` covers, so a mark on an old line still shows. Only the mark rule
	 * reads these: no other rule sees an entry outside its window.
	 */
	readonly markedEntries?: readonly FlagEntry[];
	/** Connected accounts in trouble (MR-601). Left out = none. */
	readonly bankTroubles?: readonly FlagBankTrouble[];
	/** Debt payments that have not shown up (MR-624). Left out = none. */
	readonly missedPayments?: readonly FlagMissedPayment[];
	/** New purchases on cards that should be closed (MR-624). Left out = none. */
	readonly closedCardCharges?: readonly FlagClosedCardCharge[];
}

/** Every number a rule judges by, in one place. Tests and the docs read this table. */
export interface FlagLimits {
	/** Only a charge from the last this-many days can raise a charge flag. */
	readonly recentDays: number;
	readonly bigCharge: {
		/** The store needs at least this many earlier charges in the look-back. */
		readonly minPrior: number;
		readonly lookbackDays: number;
		/** A charge this many tenths of the usual (25 = 2.5 times) or more. */
		readonly timesTenths: number;
		/** And at least this much. */
		readonly minCents: number;
		/** From this many tenths up it is high / medium. */
		readonly highTenths: number;
		readonly mediumTenths: number;
	};
	readonly doubleCharge: {
		/** The same store and amount within this many days (0 = the same day). */
		readonly withinDays: number;
		readonly minCents: number;
		/** At or above this it is high. */
		readonly highCents: number;
	};
	readonly newSubscription: {
		/** The first charge in the last this-many days. */
		readonly firstSeenDays: number;
		/** The record must reach back this far before the first charge, or "new" means nothing. */
		readonly knownHistoryDays: number;
		readonly minCents: number;
		readonly mediumCents: number;
	};
	readonly missingBill: {
		/** Days after the day it should have landed before it is news (the bank may be slow). */
		readonly graceDays: number;
		/** And it stops being news this many days after. */
		readonly lookbackDays: number;
		/** An entry this close to the bill's amount counts as the bill (a variable bill). */
		readonly amountToleranceTenthsPercent: number;
		readonly highCents: number;
	};
	readonly envelopePace: {
		/** No judgement before this many days of the period are gone. */
		readonly minElapsedDays: number;
		/** Only envelopes with at least this much. */
		readonly minBudgetCents: number;
		/** Projected spending must pass the amount by this many percent. */
		readonly marginPercent: number;
		/** Over by this many percent (or more) is high. */
		readonly highPercent: number;
	};
	/** At most this many flags are returned: the highest first. */
	readonly maxFlags: number;
	/** A bill that comes once a year or less often (MR-380). */
	readonly bigBill: {
		/** Only a bill of at least this much. */
		readonly minCents: number;
		/** The first warning, this many days before the bill (low). */
		readonly farDays: number;
		/** The second warning, this many days before (medium). */
		readonly nearDays: number;
	};
	/** A Recurring Subscription or fixed bill whose newest posted charge rose against the one before it (MR-280). */
	readonly priceUp: {
		/** The rise must be at least this much AND at least `minRisePercent` of the earlier charge. */
		readonly minRiseCents: number;
		readonly minRisePercent: number;
		/** Medium from a rise of this much, or of this percent of the earlier charge. */
		readonly mediumRiseCents: number;
		readonly mediumRisePercent: number;
	};
	/** A large unusual deposit into checking (MR-401). */
	readonly largeDeposit: {
		/** A deposit of at least this much. */
		readonly minCents: number;
		/** Medium from this much. */
		readonly mediumCents: number;
		/** An earlier deposit from the same source this many days back (or fewer) makes it usual. */
		readonly lookbackDays: number;
		/** ...when it is at least this percent of the new deposit. */
		readonly usualPercent: number;
		/** Savings-out money on or after the deposit adding up to this percent of it means it was handled. */
		readonly handledPercent: number;
	};
	/** A bill unpaid this many times running is "probably ended" (MR-390). */
	readonly probablyEnded: {
		/** How many times in a row it should have landed with nothing standing for it. */
		readonly cycles: number;
		/** All of them must fall within this many days before today (the entries reach back about 120). */
		readonly lookbackDays: number;
		/**
		 * A charge this close to the bill's amount (tenths of a percent: 20 = 2%) stands for it when no name or link does. Much
		 * tighter than "A bill hasn't shown up" (15%): over three months a wide net would catch some other charge every time.
		 */
		readonly amountToleranceTenthsPercent: number;
	};
}

/** The numbers the rules use (MR-240 to MR-244). */
export const FLAG_LIMITS: FlagLimits = {
	recentDays: 14,
	bigCharge: {
		minPrior: 3,
		lookbackDays: 90,
		timesTenths: 25,
		minCents: 2_000,
		highTenths: 50,
		mediumTenths: 35,
	},
	doubleCharge: { withinDays: 3, minCents: 1_000, highCents: 10_000 },
	newSubscription: { firstSeenDays: 60, knownHistoryDays: 30, minCents: 300, mediumCents: 5_000 },
	missingBill: { graceDays: 5, lookbackDays: 21, amountToleranceTenthsPercent: 150, highCents: 30_000 },
	envelopePace: { minElapsedDays: 3, minBudgetCents: 2_000, marginPercent: 10, highPercent: 25 },
	maxFlags: 25,
	bigBill: { minCents: 15_000, farDays: 90, nearDays: 30 },
	priceUp: { minRiseCents: 100, minRisePercent: 5, mediumRiseCents: 500, mediumRisePercent: 20 },
	largeDeposit: {
		minCents: 100_000,
		mediumCents: 500_000,
		lookbackDays: 120,
		usualPercent: 50,
		handledPercent: 50,
	},
	probablyEnded: { cycles: 3, lookbackDays: 110, amountToleranceTenthsPercent: 20 },
};

/** What a caller may change: any number in the table. */
export type FlagOptions = { readonly limits?: FlagLimits };
