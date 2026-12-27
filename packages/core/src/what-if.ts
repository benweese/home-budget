/**
 * What if (MR-302, MR-303): try changes without saving them and see the forecast move. Pure: the forecast's own input and a list of
 * scenarios go in, a view model comes out. Nothing here writes, and the forecast itself ({@link buildForecast}) is not changed: the
 * baseline is the forecast as it is, and each scenario edits a copy of its lines.
 *
 * - A scenario is one small change: skip a bill (the next one, or every one in the window), move the next one to another day, a raise
 *   (a percent, or an amount on each paycheck, for one person or everyone, from a day), a job loss (one person's paychecks stop
 *   from a day), a new recurring expense or income, a one-off expense or income.
 * - They compose in the order given: each one acts on what the ones before it left. Remove one and the view is the same as if it
 *   had never been added, because the view is a function of the list.
 * - A person's paycheck is one whose recurring item names them as owner ({@link ForecastRecurring.ownerId}); when the item has no
 *   owner (or the household as owner) the person whose name stands in the item's name as a whole word owns it.
 * - The Escrow split's "Mortgage to trust" transfers are left as the forecast made them, even when a job loss removes the paycheck
 *   they were taken from, so a job loss errs on the careful side.
 * - "All income stops" is one more scenario: every paycheck (and every other income line a recurring item makes) from a day on, for
 *   everyone, whether or not the paycheck has an owner.
 * - Runway ({@link runwayWeeks}) follows the scenario that is tried: how long the bank balance lasts at the average weekly net burn
 *   (what goes out minus the income that still arrives over the 90 days). Income that still arrives counts, so one person's job loss
 *   keeps the other's paychecks; "all income stops" is how to ask what happens with none.
 * - A cut ("cut an item by a share, or entirely") takes money out of what goes out: a bill's lines or an envelope's reserve, by a
 *   share in hundredths of a percent. {@link whatIfCuts} (`what-if-cuts.ts`) ranks the cuts worth trying.
 */

import { addDays, compareDates, daysBetween, weekday, type IsoDate } from "./dates.ts";
import {
	buildForecast,
	type Forecast,
	type ForecastInput,
	type ForecastLine,
	type ForecastRecurring,
} from "./forecast.ts";
import { formatDay, formatMoney, partsText, type MoneyPart } from "./format.ts";
import { scheduledDates, type Schedule } from "./schedule.ts";

/** The most cents one amount in a scenario may be: $10,000,000.00. */
export const WHAT_IF_MAX_CENTS = 1_000_000_000;
/** How many scenarios are tried at once; the rest are left out. */
export const WHAT_IF_MAX_SCENARIOS = 12;
/** The longest name a new expense, income or one-off may have. */
export const WHAT_IF_LABEL_MAX = 40;
/** The biggest raise, in hundredths of a percent: 1,000%. */
const MAX_BASIS_POINTS = 100_000;

/** A raise as a percent or as an amount on each paycheck. */
export type WhatIfRaise =
	| { readonly kind: "percent"; /** Hundredths of a percent: 500 is 5%. */ readonly basisPoints: number }
	| { readonly kind: "amount"; readonly cents: number };

/** One change to try on a copy of the forecast (MR-302). */
export type WhatIfScenario =
	| {
			readonly id: string;
			readonly kind: "skip-bill";
			readonly itemId: string;
			readonly which: "next" | "all";
	  }
	| { readonly id: string; readonly kind: "move-bill"; readonly itemId: string; readonly to: IsoDate }
	| {
			readonly id: string;
			readonly kind: "raise";
			/** None = everyone's paychecks. */
			readonly personId?: string;
			readonly from: IsoDate;
			readonly change: WhatIfRaise;
	  }
	| { readonly id: string; readonly kind: "job-loss"; readonly personId: string; readonly from: IsoDate }
	| {
			readonly id: string;
			/** Every paycheck and every other income a recurring item makes stops, for everyone, from a day. */
			readonly kind: "income-stops";
			readonly from: IsoDate;
	  }
	| {
			readonly id: string;
			readonly kind: "cut";
			/** A bill (a recurring item) or an envelope. */
			readonly target: { readonly kind: "item" | "envelope"; readonly id: string };
			/** The share cut, in hundredths of a percent: 2,500 is a quarter, 10,000 is all of it. */
			readonly basisPoints: number;
	  }
	| {
			readonly id: string;
			readonly kind: "new-recurring";
			readonly label: string;
			/** Signed: negative is a new expense. */
			readonly amountCents: number;
			readonly every: "week" | "2 weeks" | "month";
			readonly first: IsoDate;
	  }
	| {
			readonly id: string;
			readonly kind: "one-off";
			readonly label: string;
			/** Signed: negative is an expense. */
			readonly amountCents: number;
			readonly on: IsoDate;
	  };

/** A person a raise or job loss can be for. */
export interface WhatIfPerson {
	readonly id: string;
	readonly name: string;
}

/** What `whatIf` needs besides the scenarios. */
export interface WhatIfInput {
	/** The forecast's input, as the household has it today. */
	readonly forecast: ForecastInput;
	/** The household's people: who a raise or a job loss can be for. */
	readonly people: readonly WhatIfPerson[];
}

// ---------------------------------------------------------------------------------------------------------------
// Runway

/** How long the money lasts: whole weeks, or no end when the income that still arrives covers what goes out. */
export type Runway = { readonly kind: "weeks"; readonly weeks: number } | { readonly kind: "no-end" };

/** The balance and the money in and out that the runway is worked from (MR-303). */
export interface RunwayInput {
	/** The bank balance today, in cents. Zero or below is no runway. */
	readonly balanceCents: number;
	/** Everything that goes out over `days`, as a positive number of cents. */
	readonly outflowCents: number;
	/** How many days `outflowCents` covers: 1 or more. */
	readonly days: number;
	/**
	 * Everything that still comes in over the same `days`, as a positive number of cents. Left out (0) it is the old question: how long
	 * the balance lasts if no income came in at all, so a caller written before income counted keeps its answer.
	 */
	readonly incomeCents?: number;
}

/**
 * Runway (MR-303): the whole weeks the balance lasts at the average weekly net burn. The net burn is what goes out minus what still
 * comes in, both over the days they were counted in: a week's net burn is `(outflowCents - incomeCents) * 7 / days`, and the runway is
 * the balance divided by that, rounded down.
 * - A balance of zero or below is 0 weeks, whatever goes out.
 * - A balance above zero with a net burn of zero or less (nothing goes out, or the income covers it) has no end.
 * With no `incomeCents` it is how long the balance lasts if income stopped.
 * Throws on a number that isn't whole cents, an outflow or income below zero or a day count that isn't a whole number of 1 or more.
 */
export function runwayWeeks(input: RunwayInput): Runway {
	const { balanceCents, outflowCents, days } = input;
	const incomeCents = input.incomeCents ?? 0;
	if (!Number.isSafeInteger(balanceCents)) throw new RangeError("balanceCents must be whole cents");
	if (!Number.isSafeInteger(outflowCents) || outflowCents < 0) {
		throw new RangeError("outflowCents must be whole cents, zero or more");
	}
	if (!Number.isSafeInteger(incomeCents) || incomeCents < 0) {
		throw new RangeError("incomeCents must be whole cents, zero or more");
	}
	if (!Number.isInteger(days) || days < 1) throw new RangeError("days must be a whole number of 1 or more");
	if (balanceCents <= 0) return { kind: "weeks", weeks: 0 };
	const burn = outflowCents - incomeCents;
	if (burn <= 0) return { kind: "no-end" };
	const top = balanceCents * days;
	const bottom = burn * 7;
	if (!Number.isSafeInteger(top) || !Number.isSafeInteger(bottom))
		throw new RangeError("Those numbers are too big");
	return { kind: "weeks", weeks: Math.floor(top / bottom) };
}

const outflowOf = (amounts: readonly number[]): number =>
	amounts.reduce((sum, a) => (a < 0 ? sum - a : sum), 0);
const incomeOf = (amounts: readonly number[]): number =>
	amounts.reduce((sum, a) => (a > 0 ? sum + a : sum), 0);

/**
 * The runway of a forecast: the bank balance it starts from against every line that takes money out over its days (bills,
 * unposted entries, the Escrow transfers and the envelope reserves) and every line that brings money in. Pass `countIncome: false` for
 * the old question, how long the balance lasts if no income came in at all.
 */
export function forecastRunway(forecast: Forecast, options: { readonly countIncome?: boolean } = {}): Runway {
	const amounts = forecast.days.flatMap((day) => day.lines.map((line) => line.amountCents));
	return runwayWeeks({
		balanceCents: forecast.openingCents,
		outflowCents: outflowOf(amounts),
		incomeCents: options.countIncome === false ? 0 : incomeOf(amounts),
		days: forecast.days.length,
	});
}

/** The runway in words: "About 12 weeks.", "Less than 1 week.", "No end: what comes in covers what goes out." */
export function runwayWords(runway: Runway): string {
	if (runway.kind === "no-end") return "No end: what comes in covers what goes out.";
	if (runway.weeks === 0) return "Less than 1 week.";
	return `About ${weeksText(runway.weeks)}.`;
}

const weeksText = (weeks: number): string => `${String(weeks)} ${weeks === 1 ? "week" : "weeks"}`;

// ---------------------------------------------------------------------------------------------------------------
// Checking a scenario

/** What is wrong with the amounts and words of a scenario, in plain words; nothing when they are fine (days are checked apart). */
function fieldProblem(scenario: WhatIfScenario): string | undefined {
	switch (scenario.kind) {
		case "skip-bill":
		case "job-loss":
		case "income-stops":
		case "move-bill":
			return undefined;
		case "cut":
			if (
				!Number.isInteger(scenario.basisPoints) ||
				scenario.basisPoints < 1 ||
				scenario.basisPoints > 10_000
			)
				return "A cut is from 0.01% to 100% of it.";
			return undefined;
		case "raise": {
			const { change } = scenario;
			if (change.kind === "percent") {
				if (!Number.isInteger(change.basisPoints)) return "Enter a percent with at most two decimals.";
				if (change.basisPoints <= 0) return "Enter a raise of more than 0%.";
				if (change.basisPoints > MAX_BASIS_POINTS) return "A raise can't be more than 1,000%.";
				return undefined;
			}
			if (!Number.isInteger(change.cents)) return "Enter an amount in whole cents.";
			if (change.cents <= 0) return "Enter a raise of more than $0.00.";
			if (change.cents > WHAT_IF_MAX_CENTS) return "That amount is too big.";
			return undefined;
		}
		case "new-recurring":
		case "one-off": {
			const label = scenario.label.trim();
			if (label.length === 0) return "Give it a short name.";
			if (label.length > WHAT_IF_LABEL_MAX)
				return `Keep the name to ${String(WHAT_IF_LABEL_MAX)} characters.`;
			if (!Number.isInteger(scenario.amountCents)) return "Enter an amount in whole cents.";
			if (scenario.amountCents === 0) return "Enter an amount that is not zero.";
			if (Math.abs(scenario.amountCents) > WHAT_IF_MAX_CENTS) return "That amount is too big.";
			return undefined;
		}
	}
}

const PASSED = "That day has already passed.";

/** A one-off or a move to a day before today. */
function dayProblem(scenario: WhatIfScenario, today: IsoDate): string | undefined {
	if (scenario.kind === "one-off" && compareDates(scenario.on, today) < 0) return PASSED;
	if (scenario.kind === "move-bill" && compareDates(scenario.to, today) < 0) return PASSED;
	return undefined;
}

/** Everything wrong with a scenario before it is tried, in plain words (a form shows it on its field); nothing when it is fine. */
export function whatIfProblem(scenario: WhatIfScenario, today: IsoDate): string | undefined {
	return fieldProblem(scenario) ?? dayProblem(scenario, today);
}

// ---------------------------------------------------------------------------------------------------------------
// The view

/** A day's ending balance without and with the scenarios. */
export interface WhatIfPoint {
	readonly date: IsoDate;
	readonly baselineCents: number;
	readonly scenarioCents: number;
}

/** The figures of one forecast, baseline or tried. */
export interface WhatIfSide {
	readonly lowest: { readonly date: IsoDate; readonly cents: number };
	/** The first day the balance ends below zero; none when it never does. */
	readonly firstNegative?: IsoDate;
	readonly daysBelowZero: number;
	/** The balance at the end of the last day. */
	readonly endCents: number;
	readonly runway: Runway;
}

/** One scenario as the list shows it: what it is, and what it did. */
export interface WhatIfItem {
	readonly id: string;
	readonly label: string;
	readonly effect: string;
	/** False when it changed nothing (the effect says why). */
	readonly applied: boolean;
}

/** A sentence, with its figures as parts so a page can draw them with the one money rule (MR-160). */
export interface WhatIfLine {
	readonly text: string;
	readonly parts: readonly MoneyPart[];
}

/** Whether the scenarios leave things the same, better, worse or both. */
export type WhatIfTone = "same" | "better" | "worse" | "mixed";

/** The comparison the page and Bob word. */
export interface WhatIfView {
	readonly today: IsoDate;
	readonly last: IsoDate;
	/** The bank balance the forecast starts from (what the runway is counted on). */
	readonly openingCents: number;
	readonly points: readonly WhatIfPoint[];
	readonly baseline: WhatIfSide;
	readonly scenario: WhatIfSide;
	readonly tone: WhatIfTone;
	readonly headline: string;
	/** The difference in plain English: empty with no scenarios. */
	readonly lines: readonly WhatIfLine[];
	readonly items: readonly WhatIfItem[];
	/** What else to say (scenarios left out for being too many). */
	readonly notes: readonly string[];
}

/** A line of the forecast as the scenarios edit it. */
interface Work {
	amountCents: number;
	live: boolean;
	/** Which day of the window (0 = today). */
	day: number;
	readonly itemId?: string;
	/** The envelope a reserve line holds money for. */
	readonly envelopeId?: string;
	readonly ownerId?: string;
	readonly paycheck: boolean;
	/** The day the line really sits on: only a past-due entry differs from its window day. */
	readonly sits: IsoDate;
}

interface Applied {
	readonly label: string;
	readonly effect: string;
	readonly applied: boolean;
}

const sum = (days: readonly (readonly Work[])[]): number =>
	days.reduce((all, day) => day.reduce((n, w) => (w.live ? n + w.amountCents : n), all), 0);

const moreOrLess = (delta: number, zero: string): string =>
	delta > 0
		? `${formatMoney(delta)} more over the 90 days.`
		: delta < 0
			? `${formatMoney(-delta)} less over the 90 days.`
			: zero;
const NO_CHANGE = "No change to the money over the 90 days.";
const nothing = (why: string): string => `Nothing to change: ${why}`;
const lowerFirst = (text: string): string => text.slice(0, 1).toLowerCase() + text.slice(1);

/** 500 → "5", 250 → "2.5", 5 → "0.05". */
export function percentText(basisPoints: number): string {
	const whole = Math.floor(basisPoints / 100);
	const fraction = String(basisPoints % 100)
		.padStart(2, "0")
		.replace(/0+$/, "");
	return fraction === "" ? String(whole) : `${String(whole)}.${fraction}`;
}

/** A percent of an amount in whole cents, a half cent rounding up. */
const percentOf = (cents: number, basisPoints: number): number =>
	Math.floor((cents * basisPoints + 5_000) / 10_000);

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whose paycheck an item is: its owner when that is a person; else the one person whose name the item's name holds. */
function personOf(item: ForecastRecurring | undefined, people: readonly WhatIfPerson[]): string | undefined {
	if (item === undefined) return undefined;
	if (item.ownerId !== undefined && item.ownerId !== "household") return item.ownerId;
	// eslint-disable-next-line security/detect-non-literal-regexp -- a person's name, escaped, between word boundaries
	const named = people.filter((p) => new RegExp(`\\b${escapeRegExp(p.name)}\\b`, "i").test(item.name));
	return named.length === 1 ? named.at(0)?.id : undefined;
}

function scheduleOf(every: "week" | "2 weeks" | "month", first: IsoDate): Schedule {
	if (every === "month") {
		return { unit: "month", every: 1, day: Number(first.slice(8, 10)), start: first, shift: "none" };
	}
	return {
		unit: "week",
		every: every === "week" ? 1 : 2,
		weekday: weekday(first),
		start: first,
		shift: "none",
	};
}

/** Takes a share (hundredths of a percent, a half cent rounding up) off each money-out line; all of it takes the line away. */
function cutLines(lines: readonly Work[], basisPoints: number): void {
	for (const w of lines) {
		if (basisPoints >= 10_000) w.live = false;
		else w.amountCents += percentOf(-w.amountCents, basisPoints);
	}
}

/** The scenarios tried on a copy of the forecast's lines. */
function tryScenarios(
	input: WhatIfInput,
	base: Forecast,
	scenarios: readonly WhatIfScenario[],
): { work: Work[][]; applied: Applied[] } {
	const { forecast, people } = input;
	const { today } = forecast;
	const items = new Map(forecast.recurring.map((item) => [item.id, item]));
	const entries = new Map(forecast.entries.map((entry) => [entry.id, entry]));
	const nameOf = (id: string): string => people.find((p) => p.id === id)?.name ?? "";

	const work: Work[][] = base.days.map((day, i) =>
		day.lines.map((line: ForecastLine): Work => {
			const itemId =
				line.kind === "recurring"
					? line.itemId
					: line.kind === "entry"
						? entries.get(line.entryId)?.recurring?.itemId
						: undefined;
			const item = itemId === undefined ? undefined : items.get(itemId);
			const paycheck = line.kind !== "reserve" && line.paycheck !== undefined && line.amountCents > 0;
			const ownerId = personOf(item, people);
			const envelopeId = line.kind === "reserve" ? line.envelopeId : undefined;
			return {
				amountCents: line.amountCents,
				live: true,
				day: i,
				paycheck,
				sits: day.date,
				...(itemId === undefined ? {} : { itemId }),
				...(envelopeId === undefined ? {} : { envelopeId }),
				...(ownerId === undefined ? {} : { ownerId }),
			};
		}),
	);
	const add = (day: number, amountCents: number, itemId?: string): void => {
		work.at(day)?.push({
			amountCents,
			live: true,
			day,
			paycheck: false,
			sits: addDays(today, day),
			...(itemId === undefined ? {} : { itemId }),
		});
	};
	const liveLines = (): Work[] => work.flat().filter((w) => w.live);
	const bill = (itemId: string): ForecastRecurring | undefined => {
		const item = items.get(itemId);
		return item !== undefined && item.amountCents < 0 && item.paycheck === undefined ? item : undefined;
	};
	const dueOf = (itemId: string): Work[] =>
		liveLines().filter((w) => w.itemId === itemId && w.amountCents < 0);

	const out: Applied[] = [];
	for (const scenario of scenarios) {
		const before = sum(work);
		const done = (label: string, effect: string, applied: boolean, zero = NO_CHANGE): void => {
			const text = applied ? moreOrLess(sum(work) - before, zero) : effect;
			out.push({ label, effect: applied ? text : effect, applied });
		};
		const skipped = (label: string, why: string): void => {
			done(label, nothing(why), false);
		};
		const wrong = fieldProblem(scenario);
		if (wrong !== undefined) {
			const label =
				scenario.kind === "skip-bill"
					? "Skip a bill"
					: scenario.kind === "raise"
						? "A raise"
						: scenario.kind === "cut"
							? "A cut"
							: "A change";
			skipped(label, lowerFirst(wrong));
			continue;
		}
		switch (scenario.kind) {
			case "skip-bill": {
				const item = bill(scenario.itemId);
				if (item === undefined) {
					skipped("Skip a bill", "that bill isn't on the list.");
					break;
				}
				const due = dueOf(scenario.itemId);
				const first = due.at(0);
				const label =
					scenario.which === "next" ? `Skip the next ${item.name}` : `Skip ${item.name} every time`;
				if (first === undefined) {
					skipped(label, `${item.name} isn't due in the next 90 days.`);
					break;
				}
				const hit = scenario.which === "next" ? [first] : due;
				for (const w of hit) w.live = false;
				done(
					scenario.which === "next"
						? `${label} (${formatDay(first.sits)})`
						: `${label} (${String(hit.length)} in the next 90 days)`,
					"",
					true,
				);
				break;
			}
			case "move-bill": {
				const item = bill(scenario.itemId);
				if (item === undefined) {
					skipped("Move a bill", "that bill isn't on the list.");
					break;
				}
				const label = `Move the next ${item.name}`;
				const first = dueOf(scenario.itemId).at(0);
				if (compareDates(scenario.to, today) < 0) {
					skipped(label, "that day has already passed.");
					break;
				}
				if (first === undefined) {
					skipped(label, `${item.name} isn't due in the next 90 days.`);
					break;
				}
				first.live = false;
				const target = daysBetween(today, scenario.to);
				const inside = target < base.days.length;
				if (inside) add(target, first.amountCents, first.itemId);
				const named = `${label} (${formatDay(first.sits)}) to ${formatDay(scenario.to)}`;
				if (inside) {
					done(named, "", true, "Same money over the 90 days, a different day.");
				} else {
					const delta = sum(work) - before;
					out.push({
						label: named,
						effect: `${moreOrLess(delta, NO_CHANGE).slice(0, -1)}: its new day is after them.`,
						applied: true,
					});
				}
				break;
			}
			case "raise": {
				const who = scenario.personId === undefined ? undefined : nameOf(scenario.personId);
				const day = formatDay(scenario.from);
				if (who === "") {
					skipped("A raise", "that person isn't in the household.");
					break;
				}
				const { change } = scenario;
				const whose = who === undefined ? "everyone" : who;
				const label =
					change.kind === "percent"
						? `A ${percentText(change.basisPoints)}% raise for ${whose}'s pay, from ${day}`
						: `A raise of ${formatMoney(change.cents)} on each ${who === undefined ? "paycheck" : `of ${who}'s paychecks`}, from ${day}`;
				const hit = liveLines().filter(
					(w) =>
						w.paycheck &&
						compareDates(w.sits, scenario.from) >= 0 &&
						(scenario.personId === undefined || w.ownerId === scenario.personId),
				);
				if (hit.length === 0) {
					skipped(label, `no paycheck ${who === undefined ? "" : `of ${who}'s `}falls on or after ${day}.`);
					break;
				}
				for (const w of hit) {
					w.amountCents +=
						change.kind === "percent" ? percentOf(w.amountCents, change.basisPoints) : change.cents;
				}
				done(label, "", true);
				break;
			}
			case "job-loss": {
				const who = nameOf(scenario.personId);
				if (who === "") {
					skipped("A job loss", "that person isn't in the household.");
					break;
				}
				const day = formatDay(scenario.from);
				const label = `${who}'s income stops on ${day}`;
				const hit = liveLines().filter(
					(w) => w.paycheck && w.ownerId === scenario.personId && compareDates(w.sits, scenario.from) >= 0,
				);
				if (hit.length === 0) {
					skipped(label, `no paycheck of ${who}'s falls on or after ${day}.`);
					break;
				}
				for (const w of hit) w.live = false;
				done(label, "", true);
				break;
			}
			case "income-stops": {
				const day = formatDay(scenario.from);
				const label = `All income stops on ${day}`;
				const hit = liveLines().filter(
					(w) =>
						w.amountCents > 0 &&
						(w.paycheck || w.itemId !== undefined) &&
						compareDates(w.sits, scenario.from) >= 0,
				);
				if (hit.length === 0) {
					skipped(label, `no income falls on or after ${day}.`);
					break;
				}
				for (const w of hit) w.live = false;
				done(label, "", true);
				break;
			}
			case "cut": {
				const { target, basisPoints } = scenario;
				const share = basisPoints >= 10_000 ? "all of" : `${percentText(basisPoints)}% of`;
				if (target.kind === "item") {
					const item = bill(target.id);
					if (item === undefined) {
						skipped("A cut", "that bill isn't on the list.");
						break;
					}
					const label = `Cut ${share} ${item.name}`;
					const hit = dueOf(target.id);
					if (hit.length === 0) {
						skipped(label, `${item.name} isn't due in the next 90 days.`);
						break;
					}
					cutLines(hit, basisPoints);
					done(label, "", true);
					break;
				}
				const envelope = forecast.envelopes.find((e) => e.id === target.id);
				if (envelope === undefined || envelope.private) {
					skipped("A cut", "that envelope isn't on the list.");
					break;
				}
				const label = `Cut ${share} the ${envelope.name} envelope`;
				const hit = liveLines().filter((w) => w.envelopeId === target.id && w.amountCents < 0);
				if (hit.length === 0) {
					skipped(label, `the ${envelope.name} envelope holds nothing back in the next 90 days.`);
					break;
				}
				cutLines(hit, basisPoints);
				done(label, "", true);
				break;
			}
			case "new-recurring": {
				const kind = scenario.amountCents < 0 ? "expense" : "income";
				const label = `A new ${formatMoney(Math.abs(scenario.amountCents))} ${kind} every ${scenario.every}, starting ${formatDay(scenario.first)}: ${scenario.label.trim()}`;
				const days = scheduledDates(scheduleOf(scenario.every, scenario.first), today, base.last);
				for (const { actual } of days) {
					const i = daysBetween(today, actual);
					if (i >= 0 && i < base.days.length) add(i, scenario.amountCents);
				}
				if (sum(work) === before) {
					skipped(label, "it doesn't fall in the next 90 days.");
				} else {
					done(label, "", true);
				}
				break;
			}
			case "one-off": {
				const kind = scenario.amountCents < 0 ? "expense" : "income";
				const label = `A one-off ${formatMoney(Math.abs(scenario.amountCents))} ${kind} on ${formatDay(scenario.on)}: ${scenario.label.trim()}`;
				if (compareDates(scenario.on, today) < 0) {
					skipped(label, "that day has already passed.");
					break;
				}
				if (compareDates(scenario.on, base.last) > 0) {
					skipped(label, "that day is after the 90 days.");
					break;
				}
				add(daysBetween(today, scenario.on), scenario.amountCents);
				done(label, "", true);
				break;
			}
		}
	}
	return { work, applied: out };
}

function sideOf(dates: readonly IsoDate[], balances: readonly number[], runway: Runway): WhatIfSide {
	const first = dates.at(0);
	if (first === undefined) throw new RangeError("A forecast has no days");
	let lowDate = first;
	let lowCents = balances.at(0) ?? 0;
	let firstNegative: IsoDate | undefined;
	let below = 0;
	for (const [i, cents] of balances.entries()) {
		const date = dates.at(i) ?? first;
		if (cents < lowCents) {
			lowCents = cents;
			lowDate = date;
		}
		if (cents < 0) {
			below += 1;
			if (firstNegative === undefined) firstNegative = date;
		}
	}
	return {
		lowest: { date: lowDate, cents: lowCents },
		...(firstNegative === undefined ? {} : { firstNegative }),
		daysBelowZero: below,
		endCents: balances.at(-1) ?? 0,
		runway,
	};
}

const line = (...parts: MoneyPart[]): WhatIfLine => ({ text: partsText(parts), parts });
const magnitude = (cents: number): MoneyPart => ({ cents: Math.abs(cents), plain: true });

function runwayLine(open: number, baseline: Runway, scenario: Runway): WhatIfLine {
	if (open <= 0) {
		return line("The account is at or below zero today, so the money would last 0 weeks.");
	}
	const say = (r: Runway): string =>
		r.kind === "no-end"
			? "the money would not run out: what comes in covers what goes out"
			: r.weeks === 0
				? "the money would last less than 1 week"
				: `the money would last about ${weeksText(r.weeks)}`;
	const now = (r: Runway): string =>
		r.kind === "no-end"
			? "no end now"
			: r.weeks === 0
				? "less than 1 week now"
				: `about ${weeksText(r.weeks)} now`;
	const same =
		baseline.kind === scenario.kind &&
		(baseline.kind === "no-end" || (scenario.kind === "weeks" && baseline.weeks === scenario.weeks));
	return line(
		`Counting the income that still arrives, ${say(scenario)}${same ? "" : ` (${now(baseline)})`}.`,
	);
}

/** The difference between the baseline and the scenario, in sentences (see the file's header). */
function differenceLines(
	view: Pick<WhatIfView, "baseline" | "scenario" | "last">,
	open: number,
): WhatIfLine[] {
	const { baseline: b, scenario: s } = view;
	const lines: WhatIfLine[] = [];
	const lowDiff = s.lowest.cents - b.lowest.cents;
	lines.push(
		lowDiff === 0
			? line("Your lowest balance stays at ", { cents: s.lowest.cents }, ` on ${formatDay(s.lowest.date)}.`)
			: line(
					`Your lowest balance ${lowDiff < 0 ? "drops" : "rises"} from `,
					{ cents: b.lowest.cents },
					` on ${formatDay(b.lowest.date)} to `,
					{ cents: s.lowest.cents },
					` on ${formatDay(s.lowest.date)}: `,
					magnitude(lowDiff),
					lowDiff < 0 ? " lower." : " higher.",
				),
	);
	const from = b.firstNegative;
	const to = s.firstNegative;
	if (from === undefined && to === undefined) {
		lines.push(line("You stay above zero for all 90 days, as you do today."));
	} else if (from === undefined && to !== undefined) {
		lines.push(line(`You would go below zero on ${formatDay(to)}. You don't today.`));
	} else if (from !== undefined && to === undefined) {
		lines.push(line("You would no longer go below zero."));
	} else if (from !== undefined && to !== undefined) {
		const order = compareDates(to, from);
		lines.push(
			line(
				order === 0
					? `You still go below zero on ${formatDay(to)}.`
					: `You would go below zero ${order < 0 ? "sooner" : "later"}: on ${formatDay(to)}, not ${formatDay(from)}.`,
			),
		);
	}
	const endDiff = s.endCents - b.endCents;
	lines.push(
		endDiff === 0
			? line(`On ${formatDay(view.last)} you would have the same, `, { cents: s.endCents }, ".")
			: line(
					`On ${formatDay(view.last)} you would have `,
					{ cents: s.endCents },
					" instead of ",
					{ cents: b.endCents },
					": ",
					magnitude(endDiff),
					endDiff < 0 ? " less." : " more.",
				),
	);
	lines.push(runwayLine(open, b.runway, s.runway));
	return lines;
}

function toneOf(lowDiff: number, endDiff: number): WhatIfTone {
	if (lowDiff === 0 && endDiff === 0) return "same";
	if (lowDiff >= 0 && endDiff >= 0) return "better";
	if (lowDiff <= 0 && endDiff <= 0) return "worse";
	return "mixed";
}

const HEADLINES: Readonly<Record<WhatIfTone, string>> = {
	same: "These changes leave the next 90 days as they are.",
	better: "With these changes you would be better off.",
	worse: "With these changes you would be worse off.",
	mixed: "Some days get tighter and some get easier.",
};

/**
 * The what-if view: the baseline forecast, the same forecast with the scenarios tried in order, and the difference in words
 * (see the file's header). Nothing in `input` is changed. At most {@link WHAT_IF_MAX_SCENARIOS} scenarios are tried; `limit` is for
 * the cuts search (`what-if-cuts.ts`), which tries a list and then some cuts on top of it.
 */
export function whatIf(
	input: WhatIfInput,
	scenarios: readonly WhatIfScenario[],
	limit: number = WHAT_IF_MAX_SCENARIOS,
): WhatIfView {
	const base = buildForecast(input.forecast);
	const tried = scenarios.slice(0, limit);
	const { work, applied } = tryScenarios(input, base, tried);
	const dates = base.days.map((day) => day.date);
	const baselineBalances = base.days.map((day) => day.endingCents);
	let running = base.openingCents;
	const scenarioBalances = work.map((day) => {
		running = day.reduce((n, w) => (w.live ? n + w.amountCents : n), running);
		return running;
	});
	const baselineRunway = forecastRunway(base);
	const scenarioAmounts = work.flat().flatMap((w) => (w.live ? [w.amountCents] : []));
	const scenarioRunway = runwayWeeks({
		balanceCents: base.openingCents,
		outflowCents: outflowOf(scenarioAmounts),
		incomeCents: incomeOf(scenarioAmounts),
		days: base.days.length,
	});
	const baseline = sideOf(dates, baselineBalances, baselineRunway);
	const scenario = sideOf(dates, scenarioBalances, scenarioRunway);
	const points = dates.map((date, i) => ({
		date,
		baselineCents: baselineBalances.at(i) ?? 0,
		scenarioCents: scenarioBalances.at(i) ?? 0,
	}));
	const tone = toneOf(scenario.lowest.cents - baseline.lowest.cents, scenario.endCents - baseline.endCents);
	const changedAnything = points.some((p) => p.baselineCents !== p.scenarioCents);
	const headline =
		tried.length === 0
			? "Nothing is changed yet. Add a change to see how the next 90 days move."
			: tone === "same" && changedAnything
				? "These changes only shift when money moves."
				: // eslint-disable-next-line security/detect-object-injection -- the key is one of the four tones
					HEADLINES[tone];
	const view = { baseline, scenario, last: base.last };
	return {
		today: base.today,
		last: base.last,
		openingCents: base.openingCents,
		points,
		baseline,
		scenario,
		tone,
		headline,
		lines: tried.length === 0 ? [] : differenceLines(view, base.openingCents),
		items: tried.map((s, i) => ({
			id: s.id,
			label: applied.at(i)?.label ?? "",
			effect: applied.at(i)?.effect ?? "",
			applied: applied.at(i)?.applied ?? false,
		})),
		notes: scenarios.length > limit ? [`Only the first ${String(limit)} changes are tried at once.`] : [],
	};
}

/** A bill the page can offer to skip or move: money out, not a paycheck, and not the old mortgage set-aside the Escrow split replaces. */
export function whatIfBills(
	recurring: readonly ForecastRecurring[],
): { readonly id: string; readonly name: string }[] {
	return recurring
		.filter((item) => item.amountCents < 0 && item.paycheck === undefined && item.setAside !== true)
		.map((item) => ({ id: item.id, name: item.name }));
}

/** A typed percent read as basis points, or what is wrong with it. */
export type PercentText = { readonly basisPoints: number } | { readonly problem: string };

/**
 * A percent as typed: "5", "5%", "2.5 %", "0.25". Whole hundredths of a percent, from 0.01% to 1,000%; no sign, no more than two
 * decimals. Never goes through a float.
 */
export function parsePercentText(text: string): PercentText {
	// eslint-disable-next-line security/detect-unsafe-regex -- digit runs of at most four and two, anchored at both ends
	const match = /^(\d{1,4})(?:\.(\d{1,2}))?$/.exec(text.replace(/[%\s]/g, ""));
	if (match === null) return { problem: "Enter a percent, like 5 or 2.5." };
	const basisPoints = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
	if (basisPoints < 1) return { problem: "Enter a raise of more than 0%." };
	if (basisPoints > MAX_BASIS_POINTS) return { problem: "A raise can't be more than 1,000%." };
	return { basisPoints };
}
