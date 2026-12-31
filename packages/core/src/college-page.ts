/**
 * The College page's view model (MR-560 to MR-566): each kid's card, the household's school years with who is in college in
 * each, and the monthly saving needed now. Every word and every sum is here; the page only draws it. Both people read the same
 * page; `canEdit` says whether the admin's buttons show.
 */

import {
	COLLEGE_DEFAULTS,
	collegeCostOf,
	collegeMonthlyCents,
	collegeMonthlyNeededCents,
	collegeOutlook,
	collegePhase,
	collegeRates,
	collegeStartYear,
	collegeYears,
	currentSchoolYear,
	simulateCollege,
	type CollegeAssumptions,
	type CollegeGoal,
	type CollegeKid,
	type CollegeOutlook,
	type CollegePhase,
	type CollegeSimulation,
	type CollegeSpan,
} from "./college.ts";
import type { IsoDate } from "./dates.ts";
import { depositsText, listedLineViews, type ListedDepositLineView } from "./deposits.ts";
import type { MoneyPart } from "./format.ts";

/** Everything the College page is worked out from. */
export interface CollegeSnapshot {
	readonly today: IsoDate;
	readonly kids: readonly CollegeKid[];
	readonly assumptions: CollegeAssumptions;
}

/** Month names, January first, for the birth month picker and wording. */
export const COLLEGE_MONTH_NAMES = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
] as const;

/** The words for each college goal. */
export const COLLEGE_GOAL_LABELS: Readonly<Record<CollegeGoal, string>> = {
	two_year: "Community college (2 years)",
	four_year: "Four-year college (4 years)",
	undecided: "Undecided",
};

/** Said on screen wherever an undecided goal is planned. */
export const COLLEGE_UNDECIDED_WORDS = "Planned as a four-year college.";

/** Where the starting college costs come from, shown beside them. */
export const COLLEGE_SOURCE_WORDS = "College Board 2026-27 national averages, before financial aid";

const monthName = (month: number): string => COLLEGE_MONTH_NAMES.at(month - 1) ?? "";

/** '2026-12-01' -> "Dec 1, 2026". */
const dayWords = (day: IsoDate): string =>
	`${monthName(Number(day.slice(5, 7))).slice(0, 3)} ${String(Number(day.slice(8, 10)))}, ${day.slice(0, 4)}`;

/** A school year by the fall it starts: 2030 -> "2030–31". */
export const schoolYearLabel = (year: number): string =>
	`${String(year)}–${String((year + 1) % 100).padStart(2, "0")}`;

/** The school year a cost is the price for: 2026 -> "2026–27 prices". */
export const collegePriceText = (year: number): string => `${schoolYearLabel(year)} prices`;

/** 500 -> "5.00%". */
export const collegeRateText = (bp: number): string =>
	`${String(Math.floor(bp / 100))}.${String(bp % 100).padStart(2, "0")}%`;

/** "Kid A", "Kid A and Kid B", "Kid A, Kid B and Kid C". */
const listWords = (items: readonly string[]): string =>
	items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;

/** One kid's card on the College page. */
export interface CollegeKidRow {
	readonly id: string;
	readonly name: string;
	readonly goalLabel: string;
	/** "Planned as a four-year college." for undecided, else "". */
	readonly goalNote: string;
	readonly bornText: string;
	readonly whenText: string;
	/** The 529 balance, its day and the monthly deposit. */
	readonly savingParts: readonly MoneyPart[];
	/** Where the monthly deposit is from, or "" for an account whose bank lines were never read (MR-594). */
	readonly depositsText: string;
	/** The linked account's newest bank lines: the admin's only, else none. */
	readonly bankLines: readonly ListedDepositLineView[];
	readonly costParts: readonly MoneyPart[];
	readonly phase: CollegePhase;
	readonly outlook?: CollegeOutlook;
	readonly statusText: string;
	/** Absent once college is finished. */
	readonly totalCents?: number;
	/** Saved by September of the start year; only while saving. */
	readonly saved?: CollegeSpan;
	readonly covered?: CollegeSpan;
	readonly short?: CollegeSpan;
	readonly leftOver?: CollegeSpan;
	/** The monthly deposit that covers it all at the middle rate; absent when saving has stopped. */
	readonly neededCents?: number;
	readonly neededParts: readonly MoneyPart[];
	readonly notes: readonly string[];
}

/** One school year, with who is in college and what it costs. */
export interface CollegeYearRow {
	readonly year: number;
	readonly label: string;
	readonly names: readonly string[];
	/** "2 kids in college at once: Kid A and Kid B". */
	readonly whoText: string;
	readonly overlap: boolean;
	readonly costCents: number;
	readonly covered: CollegeSpan;
	readonly toPay: CollegeSpan;
	/** Kids whose cost this year the balance already counts, or "". */
	readonly note: string;
	/** False when there is no cost to show: no one is in college, or every balance already counts the year. */
	readonly showFigures: boolean;
}

/** The growth, cost rise and yearly costs the page is using, worded. */
export interface CollegeAssumptionsView {
	readonly growthText: string;
	readonly increaseText: string;
	readonly fourYearCents: number;
	readonly twoYearCents: number;
	/** "2026–27 prices": the school year each cost is the price for. */
	readonly fourYearPriceText: string;
	readonly twoYearPriceText: string;
	/** True while nothing differs from the starting numbers. */
	readonly isDefault: boolean;
}

/** Everything the College page draws (MR-560 to MR-566). */
export interface CollegePage {
	readonly canEdit: boolean;
	readonly kids: readonly CollegeKidRow[];
	readonly years: readonly CollegeYearRow[];
	/** "Two kids are in college at once in 2032–33 and 2033–34." or "". */
	readonly overlapText: string;
	/** The monthly saving needed now across the kids still saving who have a month left to save, and what they put in now. */
	readonly neededCents: number;
	readonly savingCents: number;
	readonly totalParts: readonly MoneyPart[];
	readonly totalNotes: readonly string[];
	readonly rangeText: string;
	readonly assumptions: CollegeAssumptionsView;
}

interface Projection {
	readonly kid: CollegeKid;
	readonly start: number;
	readonly end: number;
	readonly phase: CollegePhase;
	readonly low: CollegeSimulation;
	readonly mid: CollegeSimulation;
	readonly high: CollegeSimulation;
	readonly needed: number | undefined;
}

function project(kid: CollegeKid, assumptions: CollegeAssumptions, today: IsoDate): Projection {
	const rates = collegeRates(assumptions.growthBp);
	const start = collegeStartYear(kid.birthYear, kid.birthMonth, kid.startYear);
	return {
		kid,
		start,
		end: start + collegeYears(kid.goal),
		phase: collegePhase(kid, today),
		low: simulateCollege(kid, assumptions, today, rates.low),
		mid: simulateCollege(kid, assumptions, today, rates.mid),
		high: simulateCollege(kid, assumptions, today, rates.high),
		needed: collegeMonthlyNeededCents(kid, assumptions, today),
	};
}

const spanOf = (p: Projection, pick: (run: CollegeSimulation) => number): CollegeSpan => ({
	low: pick(p.low),
	mid: pick(p.mid),
	high: pick(p.high),
});

const OUTLOOK_WORDS: Readonly<Record<CollegeOutlook, string>> = {
	covered: "Covered, even at low growth",
	depends: "Depends on growth: short at low growth, covered at high growth",
	short: "Short, even at high growth",
};

const NO_DEPOSIT_WORDS = "No monthly deposit is left before September, so saving can't close the gap.";

function neededPartsOf(p: Projection, growthBp: number): readonly MoneyPart[] {
	if (p.phase === "in_college") return ["College has started, so monthly saving has stopped."];
	if (p.phase === "finished") return [];
	if (p.needed === undefined) return [NO_DEPOSIT_WORDS];
	if (p.needed === 0) return ["Already covered: no more saving needed."];
	return [{ cents: p.needed, plain: true }, ` a month covers it all at ${collegeRateText(growthBp)} growth.`];
}

function kidRow(p: Projection, assumptions: CollegeAssumptions, today: IsoDate): CollegeKidRow {
	const { kid, start, end, phase, mid, needed } = p;
	const count = end - start;
	const finished = phase === "finished";
	const price = collegeCostOf(kid, assumptions);
	const short = spanOf(p, (run) => run.shortCents);
	const outlook = finished ? undefined : collegeOutlook(short);
	const notes: string[] = [];
	if (phase === "saving" && start === Number(today.slice(0, 4))) notes.push("College starts this fall.");
	if (phase === "in_college") notes.push("In college now.");
	if (!finished && mid.draws.length < count)
		notes.push(
			`School years that began on or before ${dayWords(kid.balanceAsOf)} are already counted in the balance.`,
		);
	const savedAtStart = phase === "saving" && mid.savedAtStartCents !== undefined;
	return {
		id: kid.id,
		name: kid.name,
		goalLabel: COLLEGE_GOAL_LABELS[kid.goal],
		goalNote: kid.goal === "undecided" ? COLLEGE_UNDECIDED_WORDS : "",
		bornText: `Born ${monthName(kid.birthMonth)} ${String(kid.birthYear)}`,
		whenText: `${phase === "saving" ? "Starts" : "Started"} fall ${String(start)}: ${String(count)} school years, ${schoolYearLabel(start)} to ${schoolYearLabel(end - 1)}.${kid.startYear === undefined ? "" : " Start year set by hand."}`,
		savingParts: [
			"529 balance ",
			{ cents: kid.balanceCents },
			` as of ${dayWords(kid.balanceAsOf)}${kid.balanceFromBank === true ? ", from the bank" : ""}. Adding `,
			{ cents: collegeMonthlyCents(kid), plain: true },
			kid.deposits?.monthly === undefined ? " a month." : " a month, by the bank's deposits.",
		],
		depositsText: depositsText(kid.deposits, "figure"),
		bankLines: listedLineViews(kid.bankLines),
		costParts: [
			"A school year costs ",
			{ cents: price.cents, plain: true },
			` in ${collegePriceText(price.priceYear)}${kid.yearCostCents === undefined ? "." : ", set for this kid."}`,
		],
		phase,
		...(outlook === undefined ? {} : { outlook }),
		// eslint-disable-next-line security/detect-object-injection -- `outlook` is one of the three CollegeOutlook words
		statusText: outlook === undefined ? "College finished" : OUTLOOK_WORDS[outlook],
		...(finished
			? {}
			: {
					totalCents: mid.totalCents,
					covered: spanOf(p, (run) => run.coveredCents),
					short,
					leftOver: spanOf(p, (run) => run.leftOverCents),
				}),
		...(savedAtStart ? { saved: spanOf(p, (run) => run.savedAtStartCents ?? 0) } : {}),
		...(needed === undefined ? {} : { neededCents: needed }),
		neededParts: neededPartsOf(p, assumptions.growthBp),
		notes,
	};
}

const enrolled = (p: Projection, year: number): boolean => year >= p.start && year < p.end;

/** MR-565: a row for every school year from the first with a kid in college, or a cost still to pay, to the last. A kid who has finished is in none. */
function yearRows(all: readonly Projection[], today: IsoDate): readonly CollegeYearRow[] {
	const now = currentSchoolYear(today);
	const projections = all.filter((p) => p.phase !== "finished");
	const wanted: number[] = [];
	for (const p of projections) {
		wanted.push(...p.mid.draws.map((draw) => draw.year));
		for (let year = Math.max(p.start, now); year < p.end; year += 1) wanted.push(year);
	}
	if (wanted.length === 0) return [];
	const first = Math.min(...wanted);
	const last = Math.max(...wanted);
	const rows: CollegeYearRow[] = [];
	for (let year = first; year <= last; year += 1) {
		const here = projections.filter((p) => enrolled(p, year));
		const names = here.map((p) => p.kid.name);
		const drawsOf = (pick: (p: Projection) => CollegeSimulation) =>
			here.flatMap((p) => pick(p).draws.filter((draw) => draw.year === year));
		const covered = (pick: (p: Projection) => CollegeSimulation): number =>
			drawsOf(pick).reduce((sum, draw) => sum + draw.coveredCents, 0);
		const short = (pick: (p: Projection) => CollegeSimulation): number =>
			drawsOf(pick).reduce((sum, draw) => sum + draw.shortCents, 0);
		const paid = here.filter((p) => !p.mid.draws.some((draw) => draw.year === year)).map((p) => p.kid.name);
		rows.push({
			year,
			label: schoolYearLabel(year),
			names,
			whoText:
				names.length === 0
					? "No one is in college"
					: names.length === 1
						? `1 kid in college: ${listWords(names)}`
						: `${String(names.length)} kids in college at once: ${listWords(names)}`,
			overlap: names.length > 1,
			costCents: drawsOf((p) => p.mid).reduce((sum, draw) => sum + draw.costCents, 0),
			covered: { low: covered((p) => p.low), mid: covered((p) => p.mid), high: covered((p) => p.high) },
			toPay: { low: short((p) => p.low), mid: short((p) => p.mid), high: short((p) => p.high) },
			note:
				paid.length === 0 ? "" : `This year's cost for ${listWords(paid)} is already counted in the balance.`,
			showFigures: paid.length < here.length,
		});
	}
	return rows;
}

function overlapWords(years: readonly CollegeYearRow[]): string {
	const shared = years.filter((row) => row.overlap);
	if (shared.length === 0) return "";
	const most = Math.max(...shared.map((row) => row.names.length));
	const who = most === 2 ? "Two kids are" : "Two or more kids are";
	return `${who} in college at once in ${listWords(shared.map((row) => row.label))}.`;
}

/**
 * MR-564: the household's monthly figure, over the kids it can cover: one with no month left to save before college starts is
 * named beside it instead, and when that is all of them there is no figure, only words.
 */
function monthlyTotal(saving: readonly Projection[], growthBp: number) {
	const counted = saving.filter((p) => p.needed !== undefined);
	const stuck = listWords(saving.filter((p) => p.needed === undefined).map((p) => p.kid.name));
	const neededCents = counted.reduce((sum, p) => sum + (p.needed ?? 0), 0);
	const savingCents = counted.reduce((sum, p) => sum + collegeMonthlyCents(p.kid), 0);
	const totals = (totalParts: readonly MoneyPart[], totalNotes: readonly string[] = []) => ({
		neededCents,
		savingCents,
		totalParts,
		totalNotes,
	});
	if (saving.length === 0) return totals(["No kid is still saving for college."]);
	if (counted.length === 0) return totals([`No monthly saving figure for ${stuck}. ${NO_DEPOSIT_WORDS}`]);
	return totals(
		[
			`Saving needed now to cover ${counted.length === 1 ? "one kid" : `${String(counted.length)} kids`} at ${collegeRateText(growthBp)} growth: `,
			{ cents: neededCents, plain: true },
			" a month. Going in now: ",
			{ cents: savingCents, plain: true },
			" a month.",
		],
		stuck === "" ? [] : [`${stuck}: not in that figure. ${NO_DEPOSIT_WORDS}`],
	);
}

/** Builds the College page for a viewer; everyone sees the same figures and only the admin may edit. */
export function collegePage(snapshot: CollegeSnapshot, viewer: "admin" | "member"): CollegePage {
	const { today, assumptions } = snapshot;
	const projections = snapshot.kids.map((kid) => project(kid, assumptions, today));
	const years = yearRows(projections, today);
	const saving = projections.filter((p) => p.phase === "saving");
	const rates = collegeRates(assumptions.growthBp);
	return {
		canEdit: viewer === "admin",
		kids: projections.map((p) => kidRow(p, assumptions, today)),
		years,
		overlapText: overlapWords(years),
		...monthlyTotal(saving, assumptions.growthBp),
		rangeText: `Ranges show savings growing ${collegeRateText(rates.low)}, ${collegeRateText(rates.mid)} and ${collegeRateText(rates.high)} a year. They are estimates, not promises.`,
		assumptions: {
			growthText: collegeRateText(assumptions.growthBp),
			increaseText: collegeRateText(assumptions.costIncreaseBp),
			fourYearCents: assumptions.fourYearCents,
			twoYearCents: assumptions.twoYearCents,
			fourYearPriceText: collegePriceText(assumptions.fourYearPriceYear),
			twoYearPriceText: collegePriceText(assumptions.twoYearPriceYear),
			isDefault:
				assumptions.growthBp === COLLEGE_DEFAULTS.growthBp &&
				assumptions.costIncreaseBp === COLLEGE_DEFAULTS.costIncreaseBp &&
				assumptions.fourYearCents === COLLEGE_DEFAULTS.fourYearCents &&
				assumptions.twoYearCents === COLLEGE_DEFAULTS.twoYearCents &&
				assumptions.fourYearPriceYear === COLLEGE_DEFAULTS.fourYearPriceYear &&
				assumptions.twoYearPriceYear === COLLEGE_DEFAULTS.twoYearPriceYear,
		},
	};
}
