/**
 * The Retirement page's view (MR-540 to MR-548): every figure and sentence, worked out from the snapshot, the viewer's role and the
 * ages on the sliders. The page calls it again as a slider moves, so nothing is saved and nothing asks the server. What can't be
 * worked out is left out and said in words; it is never a zero.
 *
 * Every amount is in today's dollars (growth is after inflation).
 */

import { daysBetween, type IsoDate } from "../dates.ts";
import { aprText } from "../debts-page.ts";
import {
	depositsText,
	listedLineViews,
	type DepositFallback,
	type ListedDepositLineView,
} from "../deposits.ts";
import { formatDay, formatMoney } from "../format.ts";
import { contributionLimitCents, contributionLimitsFor } from "./limits.ts";
import {
	ageAtEndOfYear,
	growthCents,
	monthYearText,
	monthsUntilRetirement,
	projectBalanceCents,
	retirementMonth,
	scenarioRatesBp,
	SS_EARLIEST_AGE,
	socialSecurityClaimAge,
	ageInMonth,
	socialSecurityMonthlyCents,
	socialSecurityRange,
} from "./math.ts";
import { namesText, retirementReminder, type RetirementReminder } from "./reminder.ts";
import {
	RETIREMENT_AGE_MAX,
	RETIREMENT_AGE_MIN,
	RETIREMENT_STALE_DAYS,
	type RetirementAccount,
	type RetirementAccountKind,
	type RetirementEstimate,
	type RetirementMissingPay,
	type RetirementPay,
	type RetirementPerson,
	type RetirementSnapshot,
} from "./types.ts";

/** What each account kind is called. */
export const RETIREMENT_KIND_LABELS: Readonly<Record<RetirementAccountKind, string>> = {
	workplace: "401(k) or 403(b)",
	ira: "IRA",
};

const LIMIT_WORDS: Readonly<Record<RetirementAccountKind, string>> = {
	workplace: "401(k) and 403(b)",
	ira: "IRA",
};

/** A low and high case. */
export interface CentsRange {
	readonly lowCents: number;
	readonly highCents: number;
}

/** Savings at retirement in the low, middle and high growth cases. */
export interface SavingsRange extends CentsRange {
	readonly middleCents: number;
}

/** One account on the page. */
export interface RetirementAccountView {
	readonly id: string;
	readonly name: string;
	readonly kind: RetirementAccountKind;
	readonly kindLabel: string;
	readonly balanceCents?: number;
	/** "As of Tue, Dec 1, 2026, typed in." or "No balance entered yet." */
	readonly asOfText: string;
	/** The ask for a new balance, or "" while the last one is fresh. */
	readonly staleText: string;
	readonly ownMonthlyCents: number;
	readonly employerMonthlyCents: number;
	/** What the monthly money still needs, and the sentence saying so; not there when the bank gives the figure. */
	readonly missingPay?: RetirementMissingPay;
	readonly payNote: string;
	readonly linkText: string;
	readonly last4?: string;
	/** What goes in a month by the bank's own lines; when there, it stands in for the other figures (MR-592). */
	readonly bankMonthlyCents?: number;
	/** Where the figure in use comes from, or "" when no bank lines have been read. */
	readonly depositsText: string;
	/** The Admin's only (MR-593). */
	readonly pay?: RetirementPay;
	/** The newest bank lines: the Admin's only. */
	readonly bankLines: readonly RetirementBankLineView[];
}

/** One bank line as listed on an account. */
export type RetirementBankLineView = ListedDepositLineView;

/** One person's card; a figure that can't be worked out is absent and its note says why. */
export interface RetirementPersonView {
	readonly id: string;
	readonly name: string;
	readonly birthText: string;
	/** The saved target age. */
	readonly targetAge: number;
	/** The age the figures use: the slider's, else the target. */
	readonly age: number;
	/** "Retiring at 65, in April 2045". */
	readonly whenText: string;
	/** What the slider's value says to a screen reader. */
	readonly ageValueText: string;
	readonly alreadyRetired: boolean;
	readonly accounts: readonly RetirementAccountView[];
	readonly savings?: SavingsRange;
	readonly savingsNote: string;
	readonly fromSavings?: CentsRange;
	readonly socialSecurity?: CentsRange & { readonly claimAge: number };
	readonly socialSecurityNote: string;
	readonly estimate?: RetirementEstimate;
	readonly estimateText: string;
	readonly income?: CentsRange;
	readonly incomeNote: string;
	/** Contributions over a limit, or why they can't be checked. */
	readonly warnings: readonly string[];
}

/** The household total over the people who could be estimated (MR-545). */
export interface RetirementHouseholdView {
	readonly income?: CentsRange;
	readonly savings?: SavingsRange;
	readonly notes: readonly string[];
}

/** The Retirement page's view model. */
export interface RetirementPage {
	readonly canEdit: boolean;
	/** Nothing has been entered for anyone. */
	readonly empty: boolean;
	readonly people: readonly RetirementPersonView[];
	readonly household: RetirementHouseholdView;
	readonly withdrawalText: string;
	readonly assumptionLines: readonly string[];
	/** Which year's contribution limits the warnings use. */
	readonly limitsNote: string;
	/** The admin's only. */
	readonly reminder?: RetirementReminder;
}

const dayWithYear = (day: IsoDate): string => `${formatDay(day)}, ${day.slice(0, 4)}`;

/** What each missing piece of pay is called, for the note on the account. */
const PAY_NOTES: Readonly<Record<RetirementMissingPay, string>> = {
	percent: "What goes in each month isn't counted yet: no percent of pay is entered.",
	salary: "What goes in each month isn't counted yet: the salary isn't entered.",
};

/** What the account still needs, unless the bank's lines already say what goes in. */
const missingPayOf = (account: RetirementAccount): RetirementMissingPay | undefined =>
	account.deposits?.monthly === undefined ? account.missingPay : undefined;

const fallbackOf = (account: RetirementAccount): DepositFallback => {
	if (account.kind === "ira") return "typed";
	return account.missingPay === undefined ? "pay" : "none";
};

/** MR-592: what goes in a month: the bank's lines' figure when there is one, else the pay's or the typed one. */
const monthlyOf = (account: RetirementAccount): number =>
	account.deposits?.monthly?.cents ?? account.ownMonthlyCents + account.employerMonthlyCents;

/**
 * MR-592: the person's own money a month, for the contribution limits. An IRA holds only their own. A workplace plan's lines must say
 * whose each deposit is; when they don't, the figure from pay is used.
 */
const ownMonthlyOf = (account: RetirementAccount): number => {
	const monthly = account.deposits?.monthly;
	if (monthly === undefined) return account.ownMonthlyCents;
	return account.kind === "ira" ? monthly.cents : (monthly.ownCents ?? account.ownMonthlyCents);
};

function accountView(account: RetirementAccount, today: IsoDate): RetirementAccountView {
	const { balance } = account;
	const missingPay = missingPayOf(account);
	const age = balance === undefined ? 0 : daysBetween(balance.asOf, today);
	return {
		id: account.id,
		name: account.name,
		kind: account.kind,
		kindLabel: RETIREMENT_KIND_LABELS[account.kind],
		...(balance === undefined ? {} : { balanceCents: balance.cents }),
		asOfText:
			balance === undefined
				? "No balance entered yet."
				: `As of ${dayWithYear(balance.asOf)}, ${balance.source === "bank" ? "from the bank" : "typed in"}.`,
		staleText:
			age > RETIREMENT_STALE_DAYS
				? `Update this month's balance: the last one is ${String(age)} days old.`
				: "",
		ownMonthlyCents: account.ownMonthlyCents,
		employerMonthlyCents: account.employerMonthlyCents,
		...(missingPay === undefined ? {} : { missingPay }),
		// eslint-disable-next-line security/detect-object-injection -- missingPay is one of the two known words
		payNote: missingPay === undefined ? "" : PAY_NOTES[missingPay],
		linkText: account.linked
			? "The bank pull fills the balance."
			: account.last4 === undefined
				? ""
				: `The bank pull looks for the account ending ${account.last4}.`,
		...(account.last4 === undefined ? {} : { last4: account.last4 }),
		...(account.deposits?.monthly === undefined ? {} : { bankMonthlyCents: account.deposits.monthly.cents }),
		depositsText: depositsText(account.deposits, fallbackOf(account)),
		...(account.pay === undefined ? {} : { pay: account.pay }),
		bankLines: listedLineViews(account.bankLines),
	};
}

/** Own money a year, by kind, against this year's limit at the age on December 31 (MR-547). */
function limitWarnings(
	person: RetirementPerson,
	accounts: readonly RetirementAccount[],
	today: IsoDate,
): string[] {
	const yearly = (kind: RetirementAccountKind): number =>
		accounts.filter((a) => a.kind === kind).reduce((sum, a) => sum + ownMonthlyOf(a) * 12, 0);
	const kinds = (["workplace", "ira"] as const).filter((kind) => yearly(kind) > 0);
	const { birthMonth } = person;
	if (birthMonth === undefined)
		return kinds.length === 0 ? [] : ["Add a birth month to check the contribution limits."];
	const year = Number(today.slice(0, 4));
	const limits = contributionLimitsFor(year);
	return kinds.flatMap((kind) => {
		const own = yearly(kind);
		const limit = contributionLimitCents(kind, ageAtEndOfYear(birthMonth, year), limits);
		return own > limit
			? [
					// eslint-disable-next-line security/detect-object-injection -- kind is one of the two account kinds
					`${person.name}'s own ${LIMIT_WORDS[kind]} money comes to ${formatMoney(own)} a year, ${formatMoney(own - limit)} over the ${String(limits.year)} limit of ${formatMoney(limit)}.`,
				]
			: [];
	});
}

function personView(snapshot: RetirementSnapshot, person: RetirementPerson, slider: number | undefined) {
	const { today, assumptions } = snapshot;
	const age = Math.min(RETIREMENT_AGE_MAX, Math.max(RETIREMENT_AGE_MIN, slider ?? person.targetAge));
	const accounts = snapshot.accounts.filter((a) => a.personId === person.id);
	const counted = accounts.filter((a) => a.balance !== undefined);
	const uncounted = accounts.filter((a) => a.balance === undefined).map((a) => a.name);
	const estimate = snapshot.estimates.find((e) => e.personId === person.id);
	const { birthMonth } = person;

	const months = birthMonth === undefined ? undefined : monthsUntilRetirement(birthMonth, age, today);
	const month = birthMonth === undefined ? undefined : retirementMonth(birthMonth, age);
	const alreadyRetired = months === 0;

	let savings: SavingsRange | undefined;
	let savingsNote: string;
	if (accounts.length === 0) savingsNote = "No retirement accounts yet.";
	else if (counted.length === 0) savingsNote = "No balance entered yet.";
	else if (months === undefined) savingsNote = "Add a birth month to see the savings at retirement.";
	else {
		const balance = counted.reduce((sum, a) => sum + (a.balance?.cents ?? 0), 0);
		const monthly = counted.reduce((sum, a) => sum + monthlyOf(a), 0);
		const rates = scenarioRatesBp(assumptions.growthBp, assumptions.spreadBp);
		savings = {
			lowCents: projectBalanceCents(balance, monthly, rates.low, months),
			middleCents: projectBalanceCents(balance, monthly, rates.middle, months),
			highCents: projectBalanceCents(balance, monthly, rates.high, months),
		};
		const notes: string[] = [];
		if (uncounted.length > 0)
			notes.push(
				`Not counting ${namesText(uncounted)}: ${uncounted.length === 1 ? "it has" : "they have"} no balance yet.`,
			);
		const unpaid = counted.filter((a) => missingPayOf(a) !== undefined).map((a) => a.name);
		if (unpaid.length > 0) notes.push(`Not counting money still going into ${namesText(unpaid)}.`);
		savingsNote = notes.join(" ");
	}
	const fromSavings =
		savings === undefined
			? undefined
			: {
					lowCents: growthCents(savings.lowCents, assumptions.withdrawalBp),
					highCents: growthCents(savings.highCents, assumptions.withdrawalBp),
				};

	// Retiring at an age already past means claiming now, not back then.
	const ageNow = birthMonth === undefined ? age : Math.max(age, ageInMonth(birthMonth, today));
	const claimAge = socialSecurityClaimAge(ageNow);
	const socialSecurity =
		estimate === undefined
			? undefined
			: {
					claimAge,
					...socialSecurityRange(socialSecurityMonthlyCents(estimate, claimAge), assumptions.ssLowPercent),
				};
	const socialSecurityNote =
		estimate === undefined
			? "No estimate entered yet, so Social Security isn't counted."
			: age < SS_EARLIEST_AGE
				? "Retiring before 62, Social Security starts at 62."
				: "";

	let income: CentsRange | undefined;
	let incomeNote = "";
	if (months === undefined) incomeNote = "Add a birth month to see a monthly income estimate.";
	else if (fromSavings === undefined && socialSecurity === undefined)
		incomeNote = "Add a balance or a Social Security estimate to see a monthly income estimate.";
	else {
		income = {
			lowCents: (fromSavings?.lowCents ?? 0) + (socialSecurity?.lowCents ?? 0),
			highCents: (fromSavings?.highCents ?? 0) + (socialSecurity?.highCents ?? 0),
		};
		if (socialSecurity === undefined)
			incomeNote = "Savings only: no Social Security estimate is entered, so it isn't counted.";
		else if (fromSavings === undefined) incomeNote = "Social Security only: no savings balance is counted.";
	}

	const when = month === undefined ? "" : monthYearText(month);
	const view: RetirementPersonView = {
		id: person.id,
		name: person.name,
		birthText: birthMonth === undefined ? "Not entered" : monthYearText(birthMonth),
		targetAge: person.targetAge,
		age,
		whenText:
			month === undefined
				? `Retiring at ${String(age)}`
				: alreadyRetired
					? `Age ${String(age)} came in ${when}. Figures use today's balances with no more contributions.`
					: `Retiring at ${String(age)}, in ${when}`,
		ageValueText: month === undefined ? `${String(age)} years old` : `${String(age)} years old, ${when}`,
		alreadyRetired,
		accounts: accounts.map((a) => accountView(a, today)),
		...(savings === undefined ? {} : { savings }),
		savingsNote,
		...(fromSavings === undefined ? {} : { fromSavings }),
		...(socialSecurity === undefined ? {} : { socialSecurity }),
		socialSecurityNote,
		...(estimate === undefined ? {} : { estimate }),
		estimateText:
			estimate === undefined
				? "No estimate entered yet."
				: estimate.enteredYear === Number(today.slice(0, 4))
					? `Entered in ${String(estimate.enteredYear)}.`
					: `Entered in ${String(estimate.enteredYear)}. This year's isn't in yet.`,
		...(income === undefined ? {} : { income }),
		incomeNote,
		warnings: limitWarnings(person, accounts, today),
	};
	return view;
}

const addRanges = (ranges: readonly CentsRange[]): CentsRange => ({
	lowCents: ranges.reduce((sum, r) => sum + r.lowCents, 0),
	highCents: ranges.reduce((sum, r) => sum + r.highCents, 0),
});

/** The household's total: only what could be worked out, with what it leaves out said in words (MR-545). */
function householdView(people: readonly RetirementPersonView[]): RetirementHouseholdView {
	const incomes = people.flatMap((p) => (p.income === undefined ? [] : [p.income]));
	if (incomes.length === 0) return { notes: ["Nothing to total yet."] };
	const savings = people.flatMap((p) => (p.savings === undefined ? [] : [p.savings]));
	const left = people.filter((p) => p.income === undefined).map((p) => p.name);
	const notes = [
		`Assumes ${people.length === 2 ? "both have" : "everyone listed has"} retired, each at the age on their own slider.`,
		...(left.length === 0 ? [] : [`Not counted: ${namesText(left)}, with nothing to estimate from yet.`]),
		...people.flatMap((p) =>
			p.income === undefined || (p.fromSavings !== undefined && p.socialSecurity !== undefined)
				? []
				: [`${p.name}'s figure is ${p.fromSavings === undefined ? "Social Security" : "savings"} only.`],
		),
		...people.flatMap((p) =>
			p.savings !== undefined &&
			p.accounts.some((a) => a.missingPay !== undefined && a.balanceCents !== undefined)
				? [`${p.name}'s savings leave out some money still going in.`]
				: [],
		),
	];
	return {
		income: addRanges(incomes),
		...(savings.length === 0
			? {}
			: {
					savings: {
						...addRanges(savings),
						middleCents: savings.reduce((sum, s) => sum + s.middleCents, 0),
					},
				}),
		notes,
	};
}

/** Builds the page for a viewer; `ages` are the sliders' values by person id. */
export function retirementPage(
	snapshot: RetirementSnapshot,
	role: "admin" | "member",
	ages: Readonly<Record<string, number>> = {},
): RetirementPage {
	const people = snapshot.people.map((person) => personView(snapshot, person, ages[person.id]));
	const { growthBp, spreadBp, withdrawalBp, ssLowPercent } = snapshot.assumptions;
	const rates = scenarioRatesBp(growthBp, spreadBp);
	const year = Number(snapshot.today.slice(0, 4));
	const limits = contributionLimitsFor(year);
	const reminder = role === "admin" ? retirementReminder(snapshot) : undefined;
	return {
		canEdit: role === "admin",
		empty:
			snapshot.accounts.length === 0 &&
			snapshot.estimates.length === 0 &&
			snapshot.people.every((p) => p.birthMonth === undefined),
		people,
		household: householdView(people),
		withdrawalText: aprText(withdrawalBp),
		assumptionLines: [
			`Growth after inflation: ${aprText(rates.middle)} a year (low ${aprText(rates.low)}, high ${aprText(rates.high)}).`,
			`Savings taken each year: ${aprText(withdrawalBp)}.`,
			`Social Security, low case: ${String(ssLowPercent)}% of the estimate.`,
		],
		limitsNote:
			limits.year === year
				? `Contribution limits are the ${String(year)} ones.`
				: `No limits are listed for ${String(year)} yet, so the ${String(limits.year)} limits are used.`,
		...(reminder === undefined ? {} : { reminder }),
	};
}
