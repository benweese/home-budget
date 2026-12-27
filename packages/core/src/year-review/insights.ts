/**
 * The seven insights of the year in review (MR-294 to MR-300). Each is built from the same
 * spending lines as Insights (MR-230) and says in a plain sentence what its figures say: facts only, no cause claimed, and
 * "not enough history" (never a made-up figure) when the history can't carry it.
 */

import { addDays, compareDates, daysBetween, type IsoDate } from "../dates.ts";
import { envelopeAmount, isWeekClosed, type Envelope } from "../envelopes.ts";
import { formatMoney } from "../format.ts";
import { entryMovement } from "../matching.ts";
import { UNNAMED_STORE_KEY } from "../insights/lines.ts";
import { addMonths, monthOf, monthStart, type MonthKey } from "../insights/months.ts";
import { NO_ENVELOPE_ROW_ID, PRIVATE_ENVELOPE_NAME } from "../insights/types.ts";
import { compareText } from "../insights/words.ts";
import { stripNoteTags } from "../tags.ts";
import { scheduleProblems } from "../schedule.ts";
import { yearlyCentsOf } from "../recurring-summary.ts";
import { medianCents } from "../varying-spend.ts";
import { envelopeWeek, type EnvelopeWeek } from "../weeks.ts";
import { distinctEntries, inRange, roundDiv, sumCents, type YearContext } from "./context.ts";
import { groupBy } from "./sections.ts";
import { runwayTenthsAtPace } from "./runway.ts";
import {
	DRIFT_MIN_RAISE_PERCENT,
	HONESTY_MIN_MONTHS,
	HONESTY_MIN_PERCENT,
	HOURLY_TOP_ENVELOPES,
	HOURS_PER_WEEK_MAX,
	HOURS_PER_WEEK_MIN,
	LEAK_MAX_CENTS,
	LEAK_MIN_COUNT,
	LEAK_PACE_MIN_DAYS,
	LEAK_ROWS,
	RUNWAY_DAYS,
	RUNWAY_MIN_DAYS,
	TAKE_HOME_MIN_CENTS,
	WEEK_GROUP,
	type DriftInsight,
	type HonestyInsight,
	type HonestyRow,
	type HourlyEnvelope,
	type LeakInsight,
	type LeakStore,
	type RunwayInsight,
	type SubscriptionInsight,
	type SubscriptionItem,
	type TrueHourlyInsight,
	type WeekGroup,
	type WeeksInsight,
	type YearInsight,
} from "./types.ts";
import { hoursText, listWords, plural, signedPercent, weeksText } from "./words.ts";

const money = formatMoney;

/** What a hidden envelope is called in a sentence. */
const who = (name: string, hidden: boolean): string => (hidden ? "A private envelope" : name);

function notEnough(ctx: YearContext, what: string): string {
	return ctx.history.state === "empty"
		? "There is no history in this period yet, so there is nothing to say here."
		: what;
}

// ---------------------------------------------------------------------------------------------------------------
// Paychecks and months, shared by the hourly cost and the drift
// ---------------------------------------------------------------------------------------------------------------

/**
 * Take-home pay inside the period and the history (MR-291): money in that is a paycheck. That is a line made from a recurring
 * item flagged as a paycheck, and also a deposit no recurring item made (a bank line the import or the pull brought in) of at
 * least {@link TAKE_HOME_MIN_CENTS}, so an unlinked paycheck is not skipped. A money movement (savings in, a loan, a borrow, a
 * mortgage pot entry), a line made from an item that is not a paycheck, money in tagged to an envelope, and anything not yet happened never count.
 */
function paychecks(ctx: YearContext): { readonly date: IsoDate; readonly cents: number }[] {
	const flagged = new Set(ctx.input.recurring.filter((r) => r.paycheck !== undefined).map((r) => r.id));
	const facts = new Map(ctx.input.entryFacts.map((f) => [f.entryId, f]));
	return ctx.input.entries
		.filter((entry) => {
			if (entry.amountCents <= 0 || entry.status === "planned" || entry.mortgage !== undefined) return false;
			if (!inRange(entry.date, ctx.from, ctx.to)) return false;
			if (entry.recurring !== undefined) return flagged.has(entry.recurring.itemId);
			// Money in tagged to an envelope (a fund paid back, a reimbursement) is not pay.
			if (entry.amountCents < TAKE_HOME_MIN_CENTS || entry.parts.length > 0) return false;
			if (facts.get(entry.id)?.movement === true) return false;
			return (
				entryMovement(
					{ note: stripNoteTags(entry.note), amountCents: entry.amountCents },
					ctx.input.movements,
				) === undefined
			);
		})
		.map((entry) => ({ date: entry.date, cents: entry.amountCents }));
}

/** The calendar months wholly inside the history and the period, oldest first. */
function wholeMonths(ctx: YearContext): MonthKey[] {
	const { from, to } = ctx;
	if (from === undefined) return [];
	const months: MonthKey[] = [];
	for (let m = monthOf(from); compareDates(monthStart(m), to) <= 0; m = addMonths(m, 1)) {
		const last = addDays(monthStart(addMonths(m, 1)), -1);
		if (compareDates(monthStart(m), from) >= 0 && compareDates(last, to) <= 0) months.push(m);
	}
	return months;
}

// ---------------------------------------------------------------------------------------------------------------
// 1. True hourly cost
// ---------------------------------------------------------------------------------------------------------------

/** Spending in hours of work, from take-home pay and the hours-a-week setting (MR-294). */
export function trueHourlyCost(ctx: YearContext): TrueHourlyInsight {
	const id = "true-hourly-cost";
	const hours = ctx.input.hoursPerWeek;
	if (
		hours === undefined ||
		!Number.isInteger(hours) ||
		hours < HOURS_PER_WEEK_MIN ||
		hours > HOURS_PER_WEEK_MAX
	) {
		return {
			id,
			state: "needs-setting",
			sentence: `Set how many hours a week the household works (a whole number from ${String(HOURS_PER_WEEK_MIN)} to ${String(HOURS_PER_WEEK_MAX)}) in Settings, and this shows what spending cost in hours of work.`,
		};
	}
	const pays = paychecks(ctx);
	const takeHome = pays.reduce((t, p) => t + p.cents, 0);
	if (ctx.history.state === "empty" || takeHome <= 0) {
		return {
			id,
			state: "not-enough-history",
			sentence: notEnough(
				ctx,
				`No paycheck money came in ${ctx.history.coverText}, so there is no hourly pay to measure spending against.`,
			),
		};
	}
	const days = ctx.history.daysCovered;
	const perHour = roundDiv(takeHome * 7, hours * days);
	// Hours of work a sum of money cost, in tenths: cents / (take-home / (hours * days / 7)), rounded half up.
	const tenths = (cents: number): number => roundDiv(cents * hours * days * 10, takeHome * 7);
	const spend = sumCents(ctx.lines);
	const top: HourlyEnvelope[] = [...groupBy(ctx.lines, (l) => l.envelopeId).entries()]
		.filter(([envelopeId]) => envelopeId !== NO_ENVELOPE_ROW_ID)
		.map(([envelopeId, mine]) => {
			const label = ctx.all.envelopes.get(envelopeId);
			const cents = sumCents(mine);
			return {
				id: envelopeId,
				name: label?.name ?? envelopeId,
				hidden: label?.hidden ?? false,
				cents,
				hoursTenths: tenths(cents),
			};
		})
		.sort((a, b) => b.cents - a.cents || compareText(a.name, b.name))
		.slice(0, HOURLY_TOP_ENVELOPES);
	const named = top
		.map((e) => `${who(e.name, e.hidden)} cost ${hoursText(e.hoursTenths)} of work.`)
		.join(" ");
	const sentence =
		`Take-home pay was ${money(takeHome)} from ${plural(pays.length, "paycheck", "paychecks")} over ${weeksText(roundDiv(days * 10, 7))} ${ctx.history.coverText}. At ${String(hours)} household hours a week that is ${money(perHour)} an hour, so ${money(spend)} of spending cost ${hoursText(tenths(spend))} of work.` +
		(named === "" ? "" : ` ${named}`);
	return {
		id,
		state: "figures",
		sentence,
		figures: {
			hoursPerWeek: hours,
			daysCovered: days,
			takeHomeCents: takeHome,
			paycheckCount: pays.length,
			perHourCents: perHour,
			spendCents: spend,
			spendHoursTenths: tenths(spend),
			envelopes: top,
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------
// 2. Leak finder
// ---------------------------------------------------------------------------------------------------------------

/** Stores with several small purchases that add up (MR-295). */
export function leakFinder(ctx: YearContext): LeakInsight {
	const id = "leak-finder";
	if (ctx.history.state === "empty") {
		return { id, state: "not-enough-history", sentence: notEnough(ctx, "") };
	}
	const small = ctx.lines.filter((line) => (ctx.entryCents.get(line.entryId) ?? 0) < LEAK_MAX_CENTS);
	const hiddenLines = small.filter((l) => ctx.all.stores.get(l.storeKey)?.hidden === true);
	const named = small.filter(
		(l) => ctx.all.stores.get(l.storeKey)?.hidden !== true && l.storeKey !== UNNAMED_STORE_KEY,
	);
	const stores: LeakStore[] = [...groupBy(named, (l) => l.storeKey).entries()]
		.map(([key, mine]) => ({
			key,
			name: ctx.all.stores.get(key)?.name ?? key,
			cents: sumCents(mine),
			count: distinctEntries(mine),
		}))
		.filter((s) => s.count >= LEAK_MIN_COUNT)
		.sort((a, b) => b.cents - a.cents || compareText(a.name, b.name));
	const days = ctx.history.daysCovered;
	const totalCents = stores.reduce((t, s) => t + s.cents, 0);
	const count = stores.reduce((t, s) => t + s.count, 0);
	const perYear = days >= LEAK_PACE_MIN_DAYS ? Math.floor((totalCents * 365) / days) : undefined;
	const privateCents = sumCents(hiddenLines);
	const privateCount = distinctEntries(hiddenLines);
	const under = `under ${money(LEAK_MAX_CENTS)}`;
	let sentence: string;
	if (stores.length === 0) {
		sentence = `No store had ${String(LEAK_MIN_COUNT)} or more purchases ${under} ${ctx.history.coverText}.`;
	} else {
		const biggest = stores
			.slice(0, 3)
			.map((s) => `${s.name} (${money(s.cents)} in ${plural(s.count, "purchase", "purchases")})`);
		sentence =
			`Purchases ${under} at stores you went to ${String(LEAK_MIN_COUNT)} or more times added up to ${money(totalCents)} in ${plural(count, "purchase", "purchases")} at ${plural(stores.length, "store", "stores")} ${ctx.history.coverText}. ` +
			`Most: ${listWords(biggest)}.` +
			(perYear === undefined ? "" : ` At this pace that is ${money(perYear)} a year.`);
	}
	if (privateCount > 0) {
		sentence += ` ${money(privateCents)} more went on ${plural(privateCount, "small private purchase", "small private purchases")}, which are not named.`;
	}
	return {
		id,
		state: "figures",
		sentence,
		figures: {
			maxCents: LEAK_MAX_CENTS,
			minCount: LEAK_MIN_COUNT,
			daysCovered: days,
			stores: stores.slice(0, LEAK_ROWS),
			storeCount: stores.length,
			totalCents,
			count,
			privateCents,
			privateCount,
			...(perYear === undefined ? {} : { perYearCents: perYear }),
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------
// 3. Annualized subscriptions
// ---------------------------------------------------------------------------------------------------------------

/** What each running subscription costs in a year (MR-296). */
export function annualizedSubscriptions(ctx: YearContext): SubscriptionInsight {
	const id = "annualized-subscriptions";
	const items: SubscriptionItem[] = ctx.input.recurring
		.filter(
			(item) =>
				item.kind === "subscription" &&
				compareDates(item.schedule.start, ctx.today) <= 0 &&
				(item.schedule.end === undefined || compareDates(item.schedule.end, ctx.today) >= 0) &&
				scheduleProblems(item.schedule).length === 0,
		)
		.map((item) => ({ id: item.id, name: item.name, yearCents: -yearlyCentsOf(item) }))
		.filter((item) => item.yearCents > 0)
		.sort((a, b) => b.yearCents - a.yearCents || compareText(a.name, b.name));
	const total = items.reduce((t, i) => t + i.yearCents, 0);
	const sentence =
		items.length === 0
			? "No running subscription is on the Recurring page."
			: `${plural(items.length, "running subscription costs", "running subscriptions cost")} ${money(total)} a year. The biggest is ${items[0]?.name ?? ""} at ${money(items[0]?.yearCents ?? 0)} a year. This is what they cost, not how much they are used.`;
	return { id, state: "figures", sentence, figures: { items, totalYearCents: total } };
}

// ---------------------------------------------------------------------------------------------------------------
// 4. Runway
// ---------------------------------------------------------------------------------------------------------------

/** How long the spendable money lasts if income stopped (MR-297). */
export function runway(ctx: YearContext): RunwayInsight {
	const id = "runway";
	const balances = ctx.input.balances;
	const first = ctx.history.firstDay;
	if (balances === undefined) {
		return {
			id,
			state: "not-enough-history",
			sentence: "The balances are not known yet, so the runway can't be worked out.",
		};
	}
	if (first === undefined) {
		return {
			id,
			state: "not-enough-history",
			sentence: "There is no history yet, so there is no weekly spending to run at.",
		};
	}
	const back = addDays(ctx.today, -(RUNWAY_DAYS - 1));
	const windowStart = compareDates(first, back) > 0 ? first : back;
	const days = daysBetween(windowStart, ctx.today) + 1;
	if (days < RUNWAY_MIN_DAYS) {
		return {
			id,
			state: "not-enough-history",
			sentence: `Only ${plural(Math.max(days, 0), "day", "days")} of history so far: a week of spending is needed before the runway can say anything.`,
		};
	}
	const spent = sumCents(ctx.all.lines.filter((l) => inRange(l.day, windowStart, ctx.today)));
	const weekly = roundDiv(spent * 7, days);
	const spendable = Math.max(0, balances.checkingCents - balances.heldBackCents);
	const tenths = runwayTenthsAtPace(spendable, weekly);
	if (tenths === undefined) {
		return {
			id,
			state: "not-enough-history",
			sentence:
				spent <= 0
					? `Nothing was spent in the last ${plural(days, "day", "days")}, so there is no weekly pace to run at.`
					: `Almost nothing was spent in the last ${plural(days, "day", "days")}, too little to work out a weekly pace.`,
		};
	}
	const coverage =
		days < RUNWAY_DAYS
			? ` This uses the ${plural(days, "day", "days")} of history there are, not the full 13 weeks.`
			: "";
	return {
		id,
		state: "figures",
		sentence: `If income stopped today, the ${money(spendable)} you can spend would last about ${weeksText(tenths)} at the average of ${money(weekly)} a week.${coverage}`,
		figures: { spendableCents: spendable, weeklySpendCents: weekly, daysCovered: days, weeksTenths: tenths },
	};
}

// ---------------------------------------------------------------------------------------------------------------
// 5. Paycheck drift
// ---------------------------------------------------------------------------------------------------------------

/** "40% went to savings", or what it means when the share is over 100 or under 0. */
function shareWords(label: string, percent: number): string {
	if (percent < 0)
		return `${label} moved the other way, by an amount equal to ${String(-percent)}% of the raise`;
	if (percent > 100) return `${label} took ${String(percent)}% of it, more than the whole raise`;
	return `${String(percent)}% went to ${label}`;
}

/** Where a raise went, comparing the first whole months with the last (MR-298). */
export function paycheckDrift(ctx: YearContext): DriftInsight {
	const id = "paycheck-drift";
	const months = wholeMonths(ctx);
	const half = Math.floor(months.length / 2);
	if (half < 2) {
		return {
			id,
			state: "not-enough-history",
			sentence: notEnough(
				ctx,
				`Four whole months are needed to compare the first half with the last, and there are ${String(months.length)} ${ctx.history.coverText}.`,
			),
		};
	}
	const first = months.slice(0, half);
	const second = months.slice(months.length - half);
	const sumIn = (
		set: readonly MonthKey[],
		rows: readonly { readonly month: MonthKey; readonly cents: number }[],
	): number => rows.filter((r) => set.includes(r.month)).reduce((t, r) => t + r.cents, 0);
	const avg = (
		set: readonly MonthKey[],
		rows: readonly { readonly month: MonthKey; readonly cents: number }[],
	): number => roundDiv(sumIn(set, rows), set.length);
	const income = paychecks(ctx).map((p) => ({ month: monthOf(p.date), cents: p.cents }));
	const firstAvg = avg(first, income);
	const secondAvg = avg(second, income);
	if (firstAvg <= 0) {
		return {
			id,
			state: "not-enough-history",
			sentence: `No paycheck money came in during the first ${plural(half, "month", "months")}, so there is nothing to compare the last ${plural(half, "month", "months")} with.`,
		};
	}
	const raise = secondAvg - firstAvg;
	const raisePercent = signedPercent(raise, firstAvg);
	const span = `the first ${plural(half, "whole month", "whole months")} against the last ${String(half)}`;
	const base = {
		firstMonths: first,
		secondMonths: second,
		firstAvgCents: firstAvg,
		secondAvgCents: secondAvg,
		raiseCents: raise,
		raisePercent,
	};
	if (raise * 100 < DRIFT_MIN_RAISE_PERCENT * firstAvg) {
		return {
			id,
			state: "figures",
			sentence: `Paycheck money did not rise by ${String(DRIFT_MIN_RAISE_PERCENT)}% or more (${span}): an average month went from ${money(firstAvg)} to ${money(secondAvg)}.`,
			figures: { outcome: "no-raise", ...base },
		};
	}
	const savings = ctx.input.entries
		.filter(
			(e) =>
				e.amountCents < 0 &&
				inRange(e.date, ctx.from, ctx.to) &&
				entryMovement({ note: e.note, amountCents: e.amountCents }, ctx.input.movements) === "savings out",
		)
		.map((e) => ({ month: monthOf(e.date), cents: -e.amountCents }));
	for (const envelope of ctx.input.envelopes) {
		if (
			envelope.kind === "fund" &&
			envelope.cadence.kind === "custom" &&
			inRange(envelope.cadence.start, ctx.from, ctx.to)
		) {
			savings.push({ month: monthOf(envelope.cadence.start), cents: envelope.cadence.cents });
		}
	}
	const spending = ctx.lines.map((l) => ({ month: l.month, cents: l.cents }));
	const savingsRise = avg(second, savings) - avg(first, savings);
	const spendRise = avg(second, spending) - avg(first, spending);
	const savingsShare = signedPercent(savingsRise, raise);
	const spendShare = signedPercent(spendRise, raise);
	return {
		id,
		state: "figures",
		sentence:
			`Paycheck money rose ${money(raise)} a month (${String(raisePercent)}%), from ${money(firstAvg)} to ${money(secondAvg)} (${span}). ` +
			`Of that raise, ${shareWords("savings", savingsShare)}, and ${shareWords("spending", spendShare)}.`,
		figures: {
			outcome: "raise",
			...base,
			savingsRiseCents: savingsRise,
			spendRiseCents: spendRise,
			savingsSharePercent: savingsShare,
			spendSharePercent: spendShare,
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Envelope weeks (MR-054), shared by the honesty check and the best and worst weeks
// ---------------------------------------------------------------------------------------------------------------

interface PeriodWeek extends EnvelopeWeek {
	/** The week lies wholly inside the period and the history. */
	readonly whole: boolean;
	/** The month the week starts in: a week belongs to the month of its first day. */
	readonly month: MonthKey;
}

/** The envelope weeks from the one holding the first covered day to the one holding the last; a week is whole when it lies inside both. */
function periodWeeks(ctx: YearContext): PeriodWeek[] {
	const { from, to } = ctx;
	if (from === undefined) return [];
	const weeks: PeriodWeek[] = [];
	for (let w = envelopeWeek(from); compareDates(w.start, to) <= 0; w = envelopeWeek(addDays(w.end, 1))) {
		const month = monthOf(w.start);
		weeks.push({ ...w, month, whole: compareDates(w.start, from) >= 0 && compareDates(w.end, to) <= 0 });
	}
	return weeks;
}

/** Spending by week start, then by envelope. */
function weekSpend(ctx: YearContext, weeks: readonly PeriodWeek[]): Map<IsoDate, Map<string, number>> {
	const starts = new Set(weeks.map((w) => w.start));
	const spend = new Map<IsoDate, Map<string, number>>();
	for (const line of ctx.lines) {
		const start = envelopeWeek(line.day).start;
		if (!starts.has(start)) continue;
		const week = spend.get(start) ?? new Map<string, number>();
		week.set(line.envelopeId, (week.get(line.envelopeId) ?? 0) + line.cents);
		spend.set(start, week);
	}
	return spend;
}

// ---------------------------------------------------------------------------------------------------------------
// 6. Envelope honesty
// ---------------------------------------------------------------------------------------------------------------

interface MonthTally {
	readonly budget: number;
	readonly spent: number;
}

function honestyRow(
	ctx: YearContext,
	envelope: Envelope,
	months: readonly MonthKey[],
	weeks: readonly PeriodWeek[],
	spend: ReadonlyMap<IsoDate, ReadonlyMap<string, number>>,
): HonestyRow | undefined {
	const tallies: MonthTally[] = [];
	for (const month of months) {
		let budget = 0;
		let spent = 0;
		let complete = true;
		for (const week of weeks.filter((w) => w.month === month)) {
			const amount = envelopeAmount(envelope, week);
			if (amount === undefined) {
				complete = false;
				break;
			}
			// A week the envelope was closed for held nothing back: it is left out of both sides.
			if (isWeekClosed(envelope, week)) continue;
			budget += amount;
			spent += spend.get(week.start)?.get(envelope.id) ?? 0;
		}
		if (complete && budget > 0) tallies.push({ budget, spent });
	}
	const over = tallies.filter((t) => t.spent > t.budget).length;
	if (over < HONESTY_MIN_MONTHS || over * 100 < HONESTY_MIN_PERCENT * tallies.length) return undefined;
	const label = ctx.all.envelopes.get(envelope.id);
	const hidden = label?.hidden ?? false;
	const name = label?.name ?? PRIVATE_ENVELOPE_NAME;
	const typical = medianCents(tallies.map((t) => t.spent));
	const budget = Math.floor(tallies.reduce((t, x) => t + x.budget, 0) / tallies.length);
	return {
		id: envelope.id,
		name,
		hidden,
		monthsOver: over,
		monthsCounted: tallies.length,
		typicalMonthCents: typical,
		budgetMonthCents: budget,
		sentence: `${who(name, hidden)} ran over in ${String(over)} of ${String(tallies.length)} months: the budget looks too small, not you. A typical month cost ${money(typical)}, against ${money(budget)} budgeted.`,
	};
}

/** Weekly envelopes that run over in most months, so the budget is too small (MR-299). */
export function envelopeHonesty(ctx: YearContext): HonestyInsight {
	const id = "envelope-honesty";
	const weeks = periodWeeks(ctx);
	const months = wholeMonths(ctx).filter((m) => {
		const inMonth = weeks.filter((w) => w.month === m);
		return inMonth.every((w) => w.whole);
	});
	if (months.length < HONESTY_MIN_MONTHS) {
		return {
			id,
			state: "not-enough-history",
			sentence: notEnough(
				ctx,
				`${String(HONESTY_MIN_MONTHS)} whole months are needed to say whether a budget fits, and there are ${String(months.length)} ${ctx.history.coverText}.`,
			),
		};
	}
	const spend = weekSpend(ctx, weeks);
	const rows = ctx.input.envelopes
		.filter((e) => e.kind === "budget" && e.cadence.kind === "weekly")
		.flatMap((e) => honestyRow(ctx, e, months, weeks, spend) ?? [])
		.sort((a, b) => b.monthsOver - a.monthsOver || compareText(a.name, b.name));
	return {
		id,
		state: "figures",
		sentence:
			rows.length === 0
				? `No weekly envelope ran over in ${String(HONESTY_MIN_MONTHS)} or more of the ${String(months.length)} whole months ${ctx.history.coverText}.`
				: rows.map((r) => r.sentence).join(" "),
		figures: { wholeMonths: months.length, rows },
	};
}

// ---------------------------------------------------------------------------------------------------------------
// 7. Best and worst weeks
// ---------------------------------------------------------------------------------------------------------------

/** The cheapest and costliest whole weeks, and what differed (MR-300). */
export function bestAndWorstWeeks(ctx: YearContext): WeeksInsight {
	const id = "best-and-worst-weeks";
	const weeks = periodWeeks(ctx).filter((w) => w.whole);
	const spend = weekSpend(ctx, weeks);
	const totals = weeks
		.map((w) => ({
			start: w.start,
			cents: [...(spend.get(w.start)?.values() ?? [])].reduce((t, c) => t + c, 0),
		}))
		.filter((w) => w.cents > 0);
	if (totals.length < WEEK_GROUP * 2) {
		return {
			id,
			state: "not-enough-history",
			sentence: notEnough(
				ctx,
				`${String(WEEK_GROUP * 2)} whole weeks with spending are needed to set the cheapest against the costliest, and there are ${String(totals.length)} ${ctx.history.coverText}.`,
			),
		};
	}
	// Ties go to the earlier week, in both groups.
	const cheapWeeks = [...totals]
		.sort((a, b) => a.cents - b.cents || compareDates(a.start, b.start))
		.slice(0, WEEK_GROUP);
	const costlyWeeks = [...totals]
		.sort((a, b) => b.cents - a.cents || compareDates(a.start, b.start))
		.slice(0, WEEK_GROUP);
	const group = (picked: readonly { readonly start: IsoDate; readonly cents: number }[]): WeekGroup => {
		const starts = new Set(picked.map((p) => p.start));
		const lines = ctx.lines.filter((l) => starts.has(envelopeWeek(l.day).start));
		const entries = new Set(lines.map((l) => l.entryId));
		const total = picked.reduce((t, p) => t + p.cents, 0);
		return {
			weekStarts: picked.map((p) => p.start).sort(compareDates),
			totalCents: total,
			averageCents: roundDiv(total, picked.length),
			purchaseCount: entries.size,
			smallCount: [...entries].filter((e) => (ctx.entryCents.get(e) ?? 0) < LEAK_MAX_CENTS).length,
		};
	};
	const cheap = group(cheapWeeks);
	const costly = group(costlyWeeks);
	const sumBy = (picked: readonly { readonly start: IsoDate }[]): Map<string, number> => {
		const out = new Map<string, number>();
		for (const p of picked) {
			for (const [envelopeId, cents] of spend.get(p.start) ?? [])
				out.set(envelopeId, (out.get(envelopeId) ?? 0) + cents);
		}
		return out;
	};
	const cheapBy = sumBy(cheapWeeks);
	const costlyBy = sumBy(costlyWeeks);
	let best: { id: string; name: string; hidden: boolean; cheap: number; costly: number } | undefined;
	for (const envelopeId of new Set([...cheapBy.keys(), ...costlyBy.keys()])) {
		const label = ctx.all.envelopes.get(envelopeId);
		const row = {
			id: envelopeId,
			name: envelopeId === NO_ENVELOPE_ROW_ID ? "No envelope" : (label?.name ?? envelopeId),
			hidden: label?.hidden ?? false,
			cheap: cheapBy.get(envelopeId) ?? 0,
			costly: costlyBy.get(envelopeId) ?? 0,
		};
		const gap = Math.abs(row.costly - row.cheap);
		const bestGap = best === undefined ? -1 : Math.abs(best.costly - best.cheap);
		if (gap > bestGap || (gap === bestGap && best !== undefined && compareText(row.name, best.name) < 0))
			best = row;
	}
	const small = (g: WeekGroup): string =>
		`${plural(g.purchaseCount, "purchase", "purchases")}, ${String(g.smallCount)} under ${money(LEAK_MAX_CENTS)}`;
	const gapWords =
		best === undefined || best.costly === best.cheap
			? ""
			: ` ${who(best.name, best.hidden)} differed most: ${money(best.costly)} in the costliest weeks against ${money(best.cheap)} in the cheapest.`;
	const word = String(WEEK_GROUP);
	return {
		id,
		state: "figures",
		sentence: `The ${word} cheapest weeks averaged ${money(cheap.averageCents)} (${small(cheap)}); the ${word} costliest averaged ${money(costly.averageCents)} (${small(costly)}).${gapWords}`,
		figures: {
			weeksCounted: totals.length,
			cheap,
			costly,
			...(best === undefined || best.costly === best.cheap
				? {}
				: {
						biggestDifference: {
							id: best.id,
							name: best.name,
							hidden: best.hidden,
							cheapCents: best.cheap,
							costlyCents: best.costly,
						},
					}),
		},
	};
}

/** All seven, in {@link YEAR_INSIGHT_IDS} order. */
export function allInsights(ctx: YearContext): YearInsight[] {
	return [
		trueHourlyCost(ctx),
		leakFinder(ctx),
		annualizedSubscriptions(ctx),
		runway(ctx),
		paycheckDrift(ctx),
		envelopeHonesty(ctx),
		bestAndWorstWeeks(ctx),
	];
}
