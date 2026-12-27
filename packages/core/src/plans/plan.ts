/**
 * Working out a savings plan (MR-220 to MR-223): "I want something that costs this much: how long, and what do I set aside?" The app
 * does all the arithmetic, in whole cents; the words come from here so Bob and the page say the same thing.
 *
 * What is left to save is the cost less what is saved. A set-aside lands on each payday (or each envelope week). Every option is a
 * count of set-asides n: the amount is the cost left divided by n, ROUNDED UP to the cent, so n of them always cover it; the real
 * count is then the fewest that do, and the last one is what remains (never more than the others). The three standard options use
 * 100%, 50% and 25% of what is free for new plans (the headroom less what the household's other plans already take, rounded down);
 * each is pushed to at least one set-aside more than the faster one. A date adds "By your date": the set-asides that fall on or
 * before it. A plan fits comfortably when its amount is at most 50% of what is free, is tight up to all of it, and does not fit
 * beyond it. Nothing here moves money.
 */

import { compareDates, type IsoDate } from "../dates.ts";
import { formatDay, formatMoney } from "../format.ts";
import { payGapDays, futureSlots, setAsideDays } from "./slots.ts";
import { PLAN_MAX_DAYS, savedOf, type Plan, type PlanPeriod, type PlanningFacts } from "./types.ts";

/** An option fits comfortably when it takes at most this share of what is free. */
export const COMFORT_PERCENT = 50;
/** The shares of what is free the standard options aim at: faster, steady, gentler. */
export const OPTION_PERCENTS = [100, COMFORT_PERCENT, 25] as const;

/** Whether an option's set-aside fits in what is free (MR-223). */
export type PlanFit = "comfortable" | "tight" | "none";
/** Which option this is: by the target date, or one of the paces. */
export type PlanOptionKey = "date" | "faster" | "steady" | "gentler" | "gentlest";

/** Whole cents divided and rounded up (both positive). */
export const ceilDiv = (a: number, b: number): number => Math.floor((a + b - 1) / b);

/** "Tue, Dec 15, 2026". */
export const longDay = (day: IsoDate): string => `${formatDay(day)}, ${day.slice(0, 4)}`;

const labelOf = (key: PlanOptionKey): string => {
	switch (key) {
		case "date":
			return "By your date";
		case "faster":
			return "Faster";
		case "steady":
			return "Steady";
		case "gentler":
			return "Gentler";
		case "gentlest":
			return "Gentlest";
	}
};

const unitOf = (period: PlanPeriod): string => (period === "week" ? "week" : "paycheck");
const plural = (n: number, one: string): string => `${String(n)} ${n === 1 ? one : `${one}s`}`;

/** What plans take from the headroom, per paycheck and per week. */
export interface Committed {
	readonly paycheckCents: number;
	readonly weekCents: number;
}

/** What one plan takes: its planned amount each period, in both units, until it is saved up or closed. */
export function commitmentOf(
	plan: Pick<Plan, "planCents" | "period" | "costCents" | "openingCents" | "deposits" | "closedOn">,
	gapDays: number,
): Committed {
	if (plan.closedOn !== null || savedOf(plan) >= plan.costCents) return { paycheckCents: 0, weekCents: 0 };
	return plan.period === "paycheck"
		? { paycheckCents: plan.planCents, weekCents: ceilDiv(plan.planCents * 7, gapDays) }
		: { paycheckCents: ceilDiv(plan.planCents * gapDays, 7), weekCents: plan.planCents };
}

/** Everything the household's plans take, the other people's private ones (amounts only) included; `exceptId` leaves one out. */
export function committedBy(
	plans: readonly Plan[],
	planning: Pick<PlanningFacts, "paydays" | "hiddenCommitted">,
	exceptId?: string,
): Committed {
	const gap = payGapDays(planning.paydays);
	let paycheckCents = planning.hiddenCommitted.paycheckCents;
	let weekCents = planning.hiddenCommitted.weekCents;
	for (const plan of plans) {
		if (plan.id === exceptId) continue;
		const own = commitmentOf(plan, gap);
		paycheckCents += own.paycheckCents;
		weekCents += own.weekCents;
	}
	return { paycheckCents, weekCents };
}

/** What a new plan may set aside each period: the headroom less what the other plans take (never below 0). */
export function availableFor(planning: PlanningFacts, committed: Committed, period: PlanPeriod): number {
	return period === "week"
		? Math.max(0, planning.headroom.weekCents - committed.weekCents)
		: Math.max(0, planning.headroom.paycheckCents - committed.paycheckCents);
}

/** How an amount sits against what is free each period. */
export function fitOf(amountCents: number, availableCents: number): PlanFit {
	if (amountCents * 100 <= availableCents * COMFORT_PERCENT) return "comfortable";
	return amountCents <= availableCents ? "tight" : "none";
}

/** The fit in a sentence, with the number that explains it. */
export function fitWords(
	fit: PlanFit,
	amountCents: number,
	availableCents: number,
	period: PlanPeriod,
): string {
	const unit = unitOf(period);
	if (fit === "none") {
		return availableCents <= 0
			? `Does not fit. Nothing is free each ${unit} for a new plan.`
			: `Does not fit. It needs ${formatMoney(amountCents - availableCents)} more free each ${unit} than there is.`;
	}
	const left = formatMoney(availableCents - amountCents);
	return fit === "comfortable"
		? `Fits comfortably. You would still have ${left} free each ${unit}.`
		: `Tight. It takes most of what is free, ${left} would be left each ${unit}.`;
}

/** One way to save for the item: how much, how often and when it is done. */
export interface PlanOption {
	readonly key: PlanOptionKey;
	readonly label: string;
	readonly period: PlanPeriod;
	/** What to set aside each period (the first count less one are this much; the last is {@link lastCents}). */
	readonly amountCents: number;
	readonly perPaycheckCents: number;
	readonly perWeekCents: number;
	/** How many set-asides, of the plan's own kind. */
	readonly count: number;
	readonly paychecks: number;
	readonly weeks: number;
	readonly firstOn: IsoDate;
	/** The day of the last set-aside: when the item is paid for. */
	readonly finishOn: IsoDate;
	readonly lastCents: number;
	readonly totalCents: number;
	/** What is free each period once this is taken (below 0 when it does not fit). */
	readonly headroomLeftCents: number;
	readonly fit: PlanFit;
	readonly fitWords: string;
	/** The whole option in one sentence. */
	readonly words: string;
	/** With a date: whether this finishes on or before it. */
	readonly meetsDate?: boolean;
}

/** Already saved, options to pick, nothing fits, or no paydays to save on. */
export type PlanChoicesState = "done" | "options" | "nothing-fits" | "no-slots";

/** The answer to "how do I save for this?" (MR-222). */
export interface PlanChoices {
	readonly state: PlanChoicesState;
	readonly period: PlanPeriod;
	/** What is still to save. */
	readonly remainingCents: number;
	/** The headroom before any plan. */
	readonly headroomCents: number;
	/** What the household's other plans take. */
	readonly committedCents: number;
	/** What is free each period for this plan. */
	readonly availableCents: number;
	readonly options: readonly PlanOption[];
	/** The one-line answer. */
	readonly words: string;
	/** With a date: whether it can be met and what is in the way, in words. */
	readonly dateWords?: string;
	/** When nothing fits: how much more would have to be free each period for the gentlest plan. */
	readonly needMoreCents?: number;
}

/** What the options are worked from. */
export interface PlanSavingsInput {
	readonly today: IsoDate;
	readonly costCents: number;
	readonly savedCents: number;
	readonly targetDate?: IsoDate | null | undefined;
	readonly period: PlanPeriod;
	readonly planning: PlanningFacts;
	/** The household's plans as they stand (the plan being worked on is named by `exceptPlanId` and left out of what is taken). */
	readonly plans?: readonly Plan[];
	readonly exceptPlanId?: string | undefined;
}

function assertCents(cents: number, what: string): void {
	if (!Number.isSafeInteger(cents) || cents < 0)
		throw new RangeError(`${what} must be whole cents: ${String(cents)}`);
}

interface Shape {
	readonly slots: readonly IsoDate[];
	readonly remaining: number;
	readonly available: number;
	readonly period: PlanPeriod;
	readonly gap: number;
	readonly today: IsoDate;
	readonly target: IsoDate | null;
}

/** An option made from a wanted count of set-asides (the real count is the fewest that cover the cost). */
function optionOf(key: PlanOptionKey, wanted: number, shape: Shape): PlanOption {
	const { slots, remaining, available, period, gap } = shape;
	const amount = ceilDiv(remaining, wanted);
	const count = ceilDiv(remaining, amount);
	const firstOn = slots.at(0) ?? shape.today;
	const finishOn = slots.at(count - 1) ?? firstOn;
	const fit = fitOf(amount, available);
	const perPaycheck = period === "paycheck" ? amount : ceilDiv(amount * gap, 7);
	const perWeek = period === "week" ? amount : ceilDiv(amount * 7, gap);
	const paychecks = period === "paycheck" ? count : 0;
	const weeks = period === "week" ? count : 0;
	const last = remaining - amount * (count - 1);
	const unit = unitOf(period);
	const lastWords = last === amount ? "" : ` (the last one is ${formatMoney(last)})`;
	const words =
		count === 1
			? `Set aside ${formatMoney(amount)} once, on ${longDay(finishOn)}.`
			: `Set aside ${formatMoney(amount)} each ${unit} for ${plural(count, unit)}${lastWords}. Paid for by ${longDay(finishOn)}.`;
	return {
		key,
		label: labelOf(key),
		period,
		amountCents: amount,
		perPaycheckCents: perPaycheck,
		perWeekCents: perWeek,
		count,
		paychecks,
		weeks,
		firstOn,
		finishOn,
		lastCents: last,
		totalCents: remaining,
		headroomLeftCents: available - amount,
		fit,
		fitWords: fitWords(fit, amount, available, period),
		words,
		...(shape.target === null ? {} : { meetsDate: compareDates(finishOn, shape.target) <= 0 }),
	};
}

/** Fills the other unit's count: paychecks or weeks that fall on or before the finish day. */
function withBothCounts(option: PlanOption, planning: PlanningFacts, today: IsoDate): PlanOption {
	const other = option.period === "paycheck" ? "week" : "paycheck";
	const n = setAsideDays(other, planning, today, option.finishOn).length;
	return option.period === "paycheck" ? { ...option, weeks: Math.max(1, n) } : { ...option, paychecks: n };
}

/**
 * The options for one item (MR-222). Up to three: "By your date" (when a date is given), then Faster, Steady and Gentler, in the
 * order they finish. When nothing fits, the one option is the gentlest the next two years allow, with how much more would have to
 * be free each period. Throws on amounts that are not whole cents.
 */
export function planSavings(input: PlanSavingsInput): PlanChoices {
	const { today, costCents, savedCents, period, planning } = input;
	assertCents(costCents, "costCents");
	assertCents(savedCents, "savedCents");
	const remaining = Math.max(0, costCents - savedCents);
	const gap = payGapDays(planning.paydays);
	const committed = committedBy(input.plans ?? [], planning, input.exceptPlanId);
	const headroom = period === "week" ? planning.headroom.weekCents : planning.headroom.paycheckCents;
	const committedCents = period === "week" ? committed.weekCents : committed.paycheckCents;
	const available = availableFor(planning, committed, period);
	const base = {
		period,
		remainingCents: remaining,
		headroomCents: headroom,
		committedCents,
		availableCents: available,
	};
	if (remaining === 0) {
		return {
			...base,
			state: "done",
			options: [],
			words: "It is already saved: there is nothing left to set aside.",
		};
	}
	const slots = futureSlots(period, planning, today);
	const unit = unitOf(period);
	if (slots.length === 0) {
		return {
			...base,
			state: "no-slots",
			options: [],
			words:
				"No paycheck is set up yet, so there is nothing to plan around. Ask the admin to add the paychecks.",
		};
	}
	const target = input.targetDate ?? null;
	const shape: Shape = { slots, remaining, available, period, gap, today, target };

	// The standard options, each at least one set-aside longer than the one before.
	const standard: PlanOption[] = [];
	if (available > 0) {
		let floor = 0;
		for (const [i, key] of (["faster", "steady", "gentler"] as const).entries()) {
			const load = Math.floor((available * (OPTION_PERCENTS.at(i) ?? 100)) / 100);
			if (load < 1) break;
			const wanted = Math.max(ceilDiv(remaining, load), floor + 1);
			if (wanted > slots.length) break;
			const option = optionOf(key, wanted, shape);
			standard.push(option);
			floor = option.count;
		}
	}

	let chosen = standard;
	let dateOption: PlanOption | undefined;
	let dateWords: string | undefined;
	if (target !== null) {
		const before = slots.filter((d) => compareDates(d, target) <= 0).length;
		if (before === 0) {
			dateOption = optionOf("date", 1, shape);
			dateWords = `No ${unit} comes before ${longDay(target)}. The soonest it can be paid for is ${longDay(dateOption.finishOn)}, with all ${formatMoney(remaining)} set aside at once.`;
		} else {
			dateOption = optionOf("date", before, shape);
			dateWords =
				dateOption.fit === "none"
					? `To be paid for by ${longDay(target)} you would set aside ${formatMoney(dateOption.amountCents)} each ${unit}, which does not fit.`
					: `To be paid for by ${longDay(target)}, set aside ${formatMoney(dateOption.amountCents)} each ${unit}.`;
		}
		const others = ["steady", "gentler", "faster"]
			.flatMap((key) => standard.filter((o) => o.key === key))
			.filter((o) => o.amountCents !== dateOption?.amountCents || o.count !== dateOption.count)
			.slice(0, 2);
		chosen = [dateOption, ...others];
	}
	chosen = chosen.toSorted((a, b) => compareDates(a.finishOn, b.finishOn));

	if (!chosen.some((o) => o.fit !== "none")) {
		// Nothing fits: the longest plan the next two years allow, and how much more room it needs.
		const gentlest = optionOf("gentlest", slots.length, shape);
		const need = Math.max(0, gentlest.amountCents - available);
		const listed = chosen.filter((o) => o.key === "date");
		const options = [...listed, gentlest].map((o) => withBothCounts(o, planning, today));
		return {
			...base,
			state: "nothing-fits",
			options,
			needMoreCents: need,
			words: `This does not fit yet. Even spread over the next ${String(Math.round(PLAN_MAX_DAYS / 365))} years it takes ${formatMoney(gentlest.amountCents)} each ${unit}, and ${available <= 0 ? "nothing" : formatMoney(available)} is free. About ${formatMoney(need)} more would have to be free each ${unit}.`,
			...(dateWords === undefined ? {} : { dateWords }),
		};
	}
	const options = chosen.map((o) => withBothCounts(o, planning, today));
	return {
		...base,
		state: "options",
		options,
		words: `${formatMoney(remaining)} is left to save. ${formatMoney(available)} is free each ${unit} for a new plan.`,
		...(dateWords === undefined ? {} : { dateWords }),
	};
}
