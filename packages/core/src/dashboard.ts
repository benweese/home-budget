/**
 * The admin's dashboard: what the page shows (the verdict header, the tiles, the balance chart, the job-health line, the
 * Savings and Owed-to-family widgets, the envelope cards) and what "Add a charge" writes. Pure: a
 * {@link DashboardSnapshot} (plain JSON the API returns) and the current moment go in, view-model data comes out.
 * Every money rule is composed from the other core modules (the forecast, the mortgage pot and lock window, the
 * freshness rules, Partner's add); this file only adds and subtracts cents and words them.
 *
 * - One dashboard for both roles. The Member variant (Partner opening it) is the same page: the trust shows as the
 *   mortgage pot only (the snapshot never carries the trust's balance), Savings and Owed to family are shown, and the
 *   Reconcile link is there but disabled, with the reason in words.
 * - The verdict follows the Sheet: the days the checking balance ends below zero from today on (0 good, 1-2 tight,
 *   3 or more bad). The days under the cushion are reported next to it, not instead of it.
 * - "Checking today" is today's end-of-day balance in the forecast (what the Sheet's cell shows: the bank's posted
 *   balance less what hasn't posted yet and the envelope reserves). The bank's posted balance stays available as
 *   `numbers.inBankCents`.
 * - Layout is data (`dashboardLayout`): ordered widget ids with an on-mobile flag. The reserved spot (Ask Bob)
 *   is in it with `shown: false`; they have no behaviour.
 */

import {
	LEGACY_COLUMNS,
	dashboardLayoutFor,
	isUsualLayout,
	placeUsual,
	startsHiddenFor,
	usualRows,
	usualShow,
	usualSpan,
	isMovableWidget,
	widgetAllowed,
	type ChartDays,
	type DashboardMode,
	type GridColumns,
	type StoredLayout,
	type WidgetShow,
	type WidgetSpan,
} from "./dashboard-arrange.ts";
import { backupFundView, fundsHeldCents, type BackupFundView } from "./backup-fund.ts";
import { bankHolidayName, isClearingWeekend } from "./bank-calendar.ts";
import { dateInZone, daysBetween, type IsoDate } from "./dates.ts";
import {
	amountInForce,
	buildForecast,
	daysUnder,
	nextPaydayDay,
	paydayCents,
	paydayChecks,
	scariestDay,
	type Forecast,
	type DatedAmount,
} from "./forecast.ts";
import { familyLoanOwed, type FamilyLoanMove } from "./family-loan.ts";
import { formatDay, formatMoney, formatMoment, partsText, signedMoney, type MoneyPart } from "./format.ts";
import {
	isMemberFreshness,
	updatedAtOf,
	type Freshness,
	type FreshnessFacts,
	type MemberFreshnessFacts,
	type UpdatedAt,
} from "./freshness.ts";
import { isInLockWindow, mortgagePot } from "./mortgage.ts";
import { monthlyMortgageOn } from "./mortgage-split.ts";
import { weekAhead } from "./week-ahead.ts";
import { weekAheadCard, type WeekAheadCard } from "./week-ahead-card.ts";
import { needsNoteRows } from "./payment-notes.ts";
import { NO_TAX_PLACE_ID } from "./sales-tax-places.ts";
import {
	partnerAdd,
	partnerHome,
	type AddPlan,
	type EnvelopeOption,
	type PartnerHome,
	type PartnerSnapshot,
	type SpendRequest,
} from "./partner.ts";

/** A job-health warning shows when the last good bank pull is this many hours old or more. */
export const JOB_HEALTH_MAX_HOURS = 26;
/** A verdict is "tight" up to this many days below zero; more is "bad". */
export const TIGHT_MAX_DAYS = 2;
/** The chart's y-domain has this much room (percent of its height) above and below. */
export const CHART_PADDING_PERCENT = 8;

// ---------------------------------------------------------------------------------------------------------------
// The snapshot

/** What the Worker knows about the bank pulls: the freshness facts and the last pull that failed. */
export interface JobHealthFacts extends FreshnessFacts {
	/** When the latest pull failed (epoch milliseconds); left out when none has. */
	readonly lastFailedAt?: number;
}

/** The household savings account (never the trust): its balance and when the bank last updated it. */
export interface SavingsFacts {
	readonly cents: number;
	/** Epoch milliseconds. */
	readonly asOfAt: number;
}

/**
 * Everything the dashboard reads, as plain JSON (the API returns exactly this). It is Partner's snapshot plus the
 * dashboard's own facts, so one store can serve both pages. The trust's balance is never in it.
 */
export interface DashboardSnapshot extends PartnerSnapshot {
	/** The Admin's full facts; a Member's small shape (no mode, errors or last good pull). */
	readonly freshness: JobHealthFacts | MemberFreshnessFacts;
	/** The `escrow` setting, effective-dated: the mortgage pot's target. */
	readonly escrow: readonly DatedAmount[];
	/** The household savings balance; none = not connected yet. */
	readonly savings?: SavingsFacts;
	/** The family loan debt's typed balance, from the day it was typed (the Debts page). */
	readonly familyLoanOwed: readonly DatedAmount[];
	/**
	 * The optional `backup_fund_target` setting, in cents (MR-400): the admin's Savings card shows progress against it. Only the
	 * admin's snapshot carries it; a Member's leaves it out. None = no target, and the card shows nothing about it.
	 */
	readonly backupFundTargetCents?: number;
	/** The family loan debt's name: who it is owed to. None = "family". Never in the code. */
	readonly familyLenderName?: string;
	/** Entries a money movement row reads as family loan in / payback: they add to and take from the amount (MR-137). */
	readonly familyLoanMoves?: readonly FamilyLoanMove[];
	/**
	 * Settings problems the Worker found that core can't (a tag-spellings list it couldn't read), in plain words. The
	 * Admin's line lists them; a Member's snapshot leaves them out.
	 */
	readonly settingsProblems?: readonly string[];
	/**
	 * How many entries wait for an answer on the Reconcile page (its "needs you" count), for the To do card (MR-475). The
	 * Admin's only; a Member's snapshot leaves it out. Absent = none.
	 */
	readonly reconcileNeeds?: number;
	/**
	 * The viewer's own saved order of the dashboard's cards (MR-120): only for them, never another person's. What is stored
	 * is read through `cleanDashboardOrder`, so an unknown or repeated id is left out. None = the app's own order.
	 */
	readonly dashboardOrder?: readonly string[];
	/**
	 * The viewer's own saved layouts, one for a wide screen and one for a phone (MR-120): only for them. What is stored is
	 * read through `cleanDashboardLayout`, so a bad width, tile list or id is left out. A mode that isn't there is the app's own.
	 */
	readonly dashboardLayout?: StoredLayout;
}

// ---------------------------------------------------------------------------------------------------------------
// Layout

/** Every card the dashboard knows. */
export type DashboardWidgetId =
	| "verdict"
	| "job-health"
	| "flags"
	| "needs-note"
	| "tiles"
	| "savings"
	| "owed-to-family"
	| "chart"
	| "envelopes"
	| "add-charge"
	| "insights-highlights"
	| "insights-month"
	| "insights-envelopes"
	| "insights-stores"
	| "insights-trend"
	| "insights-tags"
	| "year-review"
	| "week-ahead"
	| "net-worth"
	| "ask-bob";

/** One card in a person's layout (MR-120), as the page should draw it. */
export interface DashboardWidget {
	readonly id: DashboardWidgetId;
	/** False for a reserved spot: its place is kept, nothing is drawn or announced. */
	readonly shown: boolean;
	/** How many of the grid's columns (three, or five from 90rem of page) it takes on a wide screen (always 1 on a phone). */
	readonly span: WidgetSpan;
	/** Its column (0 to 2 on three columns, 0 to 4 on five) and row on a wide screen's grid, and how many rows tall it is there (a phone's card is as tall as its words). */
	readonly x: number;
	readonly y: number;
	readonly h: number;
	/** The person hid it: it isn't drawn, and is offered under "Hidden cards". */
	readonly hidden: boolean;
	/** What it shows (the tiles drawn, the days the chart covers); only At a glance and the chart read it. */
	readonly show: WidgetShow;
}

/**
 * The dashboard's own layout for a role and screen, top to bottom (the Sheet's page order, with Savings, Owed to family and
 * the envelopes added). A wide screen is a grid of three columns (five from 90rem of page, `columns`): the verdict, bank status, At a glance, the chart and the envelopes
 * take a full row, and Savings, Owed to family and Add a charge share one. A phone is one column and starts without Owed to
 * family. Flags comes under the bank status for both; Ask Bob's reserved spot sits at the bottom of both. A person's saved layout is laid over this
 * by `dashboardLayoutFor`.
 */
export function dashboardLayout(
	role: "admin" | "member",
	mode: DashboardMode,
	columns: GridColumns = LEGACY_COLUMNS,
): readonly DashboardWidget[] {
	const card = (id: DashboardWidgetId): DashboardWidget => {
		const movable = isMovableWidget(id);
		return {
			id,
			shown: true,
			span: movable ? usualSpan(id, mode, columns) : mode === "wide" ? columns : 1,
			x: 0,
			y: 0,
			h: movable ? usualRows(id) : 1,
			hidden: movable && startsHiddenFor(id, mode),
			show: usualShow(mode),
		};
	};
	const spot = (id: DashboardWidgetId): DashboardWidget => ({ ...card(id), shown: false, hidden: false });
	// A card the role may not have (an admin-only widget, for a member) is not in the layout at all.
	const allowed = (id: DashboardWidgetId): boolean => !isMovableWidget(id) || widgetAllowed(id, role);
	const only = (...ids: DashboardWidgetId[]): DashboardWidget[] => ids.filter(allowed).map(card);
	const tail: DashboardWidgetId[] =
		mode === "wide" ? ["add-charge", "chart", "envelopes"] : ["chart", "envelopes", "add-charge"];
	// The Insights widgets come last: Highlights is on for the admin, the other four wait under "Hidden cards".
	const insights: DashboardWidgetId[] = [
		"insights-highlights",
		"insights-month",
		"insights-envelopes",
		"insights-stores",
		"insights-trend",
		"insights-tags",
		"year-review",
		"week-ahead",
	];
	return placeUsual(
		[
			...only("verdict", "job-health", "flags"),
			...only("needs-note", "tiles", "savings", "owed-to-family"),
			// Net worth is on for everyone, under the envelopes.
			...only(...tail, "net-worth", ...insights),
			spot("ask-bob"),
		],
		mode,
		columns,
	);
}

// ---------------------------------------------------------------------------------------------------------------
// Verdict

/** How the verdict header reads; "neutral" means there isn't enough to judge. */
export type VerdictTone = "good" | "tight" | "bad" | "neutral";
/** The icon beside the verdict, so tone never rests on colour alone. */
export type VerdictIcon = "check" | "alert" | "cross" | "question";

/**
 * The headline when there is nothing to judge yet: no word that claims a verdict (neither "okay" nor "not okay"), a
 * question mark, and the reason says what is missing. See {@link noVerdictReason}.
 */
export const NO_VERDICT: {
	readonly tone: "neutral";
	readonly headline: string;
	readonly icon: "question";
} = { tone: "neutral", headline: "Nothing to judge yet", icon: "question" };

/**
 * Why there is no verdict: the bank was never read, no live pull has worked yet (only dry-run pulls have), or no
 * paycheck is set up (a forecast of bills alone says nothing).
 */
export type NoVerdictCause = "never-read" | "no-live-pull" | "no-paycheck";

/** The plain words for {@link NoVerdictCause}: what is missing and what to do about it. */
export function noVerdictReason(cause: NoVerdictCause): string {
	switch (cause) {
		case "never-read":
			return "The bank hasn't been read yet, so there is nothing to judge. This fills in after the first bank pull.";
		case "no-live-pull":
			return "No live bank pull has worked yet, so there is nothing to judge. A pull that only reports (dry-run) doesn't update the numbers.";
		case "no-paycheck":
			return "No paycheck is set up yet, so there is nothing to judge. The chart shows only what is already planned.";
	}
}

/** The tone, the words and the icon for the number of days the balance ends below zero. Words and icon, never colour alone. */
export function dashboardVerdict(
	belowZeroDays: number,
):
	| { readonly tone: "good"; readonly headline: string; readonly icon: "check" }
	| { readonly tone: "tight"; readonly headline: string; readonly icon: "alert" }
	| { readonly tone: "bad"; readonly headline: string; readonly icon: "cross" } {
	if (belowZeroDays === 0) return { tone: "good", headline: "You're okay", icon: "check" };
	if (belowZeroDays <= TIGHT_MAX_DAYS) return { tone: "tight", headline: "It's tight", icon: "alert" };
	return { tone: "bad", headline: "Not okay", icon: "cross" };
}

/** The verdict header: how the forecast looks and why. */
export interface DashboardVerdictView {
	readonly tone: VerdictTone;
	readonly headline: string;
	readonly icon: VerdictIcon;
	/** In plain words: why. */
	readonly reason: string;
	/** Set when the tone is "neutral": what is missing. The two day counts below are then only facts, not a verdict. */
	readonly noVerdict?: NoVerdictCause;
	/** Days from today on that end below zero. */
	readonly belowZeroDays: number;
	/** Days from today on that end under the cushion (strictly). */
	readonly underCushionDays: number;
}

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

function verdictOf(
	forecast: Forecast,
	cushionCents: number,
	noVerdict: NoVerdictCause | undefined,
): DashboardVerdictView {
	const belowZeroDays = daysUnder(forecast, 0).length;
	const underCushionDays = daysUnder(forecast, cushionCents).length;
	if (noVerdict !== undefined)
		return { ...NO_VERDICT, reason: noVerdictReason(noVerdict), noVerdict, belowZeroDays, underCushionDays };
	const low = scariestDay(forecast);
	const reason =
		belowZeroDays === 0
			? `Never below zero through ${formatDay(forecast.last)}.` +
				(underCushionDays === 0
					? ""
					: ` It dips under the ${formatMoney(cushionCents)} cushion on ${String(underCushionDays)} ${plural(underCushionDays, "day", "days")}.`)
			: `Below zero ${String(belowZeroDays)} ${plural(belowZeroDays, "day", "days")} from today on. Lowest is ${signedMoney(low.cents).text} on ${formatDay(low.date)}.`;
	return { ...dashboardVerdict(belowZeroDays), reason, belowZeroDays, underCushionDays };
}

// ---------------------------------------------------------------------------------------------------------------
// Tiles

/** Which figure a top tile shows. */
export type TileId = "checking" | "scariest" | "next-payday" | "mortgage";

/** One of the top tiles, already worded. */
export interface DashboardTile {
	readonly id: TileId;
	readonly label: string;
	/** The big words: "$5,447.50", "Fri, Dec 4", "Locked until Fri, Dec 4". */
	readonly value: string;
	/** `value` in parts when it holds an amount, so a page draws the figure red or green (MR-160). */
	readonly valueParts: readonly MoneyPart[];
	/** The small line under it; "" when there's nothing to add. */
	readonly sub: string;
	/** `sub` in parts, as `valueParts`. */
	readonly subParts: readonly MoneyPart[];
	/** "lock" on the mortgage tile in the lock window (the words say Locked too). */
	readonly icon?: "lock";
	/** The numbers may be out of date: dim the tile (the muted colour still reads at 4.5:1). */
	readonly dimmed: boolean;
}

/** The numbers behind the tiles, for a page that wants them as data. */
export interface DashboardNumbers {
	/** Today's end-of-day balance in the forecast: the "Checking today" tile. */
	readonly checkingCents: number;
	/** The bank's posted checking balance at the end of today (before what hasn't posted and the reserves). */
	readonly inBankCents: number;
	/** The lowest ending balance from today on; the earliest day on a tie. */
	readonly scariest: { readonly date: IsoDate; readonly cents: number };
	/** The first payday after today; none when no paycheck is set up. `checks` = how many paychecks land that day. */
	readonly nextPayday?: { readonly date: IsoDate; readonly cents: number; readonly checks: number };
	readonly mortgage: {
		readonly locked: boolean;
		/** The day the lock ends (the next mortgage payday); none when locked and no mortgage payday is set up. */
		readonly lockedUntil?: IsoDate;
		/** Set-asides - borrows + paybacks this month, through today; never the trust's balance. */
		readonly potCents: number;
		/** The `escrow` setting in force today; none when it isn't set. */
		readonly targetCents?: number;
	};
}

function mortgageFacts(forecast: Forecast, escrow: readonly DatedAmount[]): DashboardNumbers["mortgage"] {
	const { today, mortgage } = forecast;
	const locked = isInLockWindow(today, mortgage.paydays);
	// The lock ends on the next mortgage payday (a payday is the first day it is open again).
	const next = mortgage.paydays
		.filter((p) => daysBetween(today, p) > 0)
		.reduce<IsoDate | undefined>((a, b) => (a === undefined || daysBetween(b, a) > 0 ? b : a), undefined);
	const target = amountInForce(escrow, today);
	return {
		locked,
		...(locked && next !== undefined ? { lockedUntil: next } : {}),
		potCents: mortgagePot(mortgage.entries, today, mortgage.shifts),
		...(target === undefined ? {} : { targetCents: target }),
	};
}

/** A tile from its parts: `value` and `sub` are the same words as plain text. */
function tileOf(
	t: Pick<DashboardTile, "id" | "label" | "dimmed"> & {
		readonly valueParts: readonly MoneyPart[];
		readonly subParts?: readonly MoneyPart[];
		readonly icon?: "lock";
	},
): DashboardTile {
	const subParts = t.subParts ?? [];
	return {
		id: t.id,
		label: t.label,
		value: partsText(t.valueParts),
		valueParts: t.valueParts,
		sub: partsText(subParts),
		subParts,
		...(t.icon === undefined ? {} : { icon: t.icon }),
		dimmed: t.dimmed,
	};
}

function tilesOf(numbers: DashboardNumbers, dimmed: boolean): DashboardTile[] {
	const { mortgage: m, nextPayday: pay, scariest } = numbers;
	const mortgageTile: DashboardTile = m.locked
		? tileOf({
				id: "mortgage",
				label: "Mortgage",
				valueParts: [
					m.lockedUntil === undefined
						? "Locked until next month's first paycheck"
						: `Locked until ${formatDay(m.lockedUntil)}`,
				],
				icon: "lock",
				dimmed,
			})
		: tileOf({
				id: "mortgage",
				label: "Mortgage",
				valueParts:
					m.targetCents === undefined
						? [{ cents: m.potCents }, " · borrowable"]
						: [{ cents: m.potCents }, " of ", { cents: m.targetCents, plain: true }, " · borrowable"],
				subParts: m.targetCents === undefined ? ["Set the escrow amount in Settings"] : [],
				dimmed,
			});
	return [
		tileOf({
			id: "checking",
			label: "Checking today",
			valueParts: [{ cents: numbers.checkingCents }],
			// The bank's posted balance beside it: today's end-of-day number is that less what hasn't posted and the reserves.
			subParts: ["In the bank: ", { cents: numbers.inBankCents }],
			dimmed,
		}),
		tileOf({
			id: "scariest",
			label: "Scariest day",
			valueParts: [{ cents: scariest.cents }],
			subParts: [formatDay(scariest.date)],
			dimmed,
		}),
		tileOf({
			id: "next-payday",
			label: "Next payday",
			valueParts: [pay === undefined ? "None set up yet" : formatDay(pay.date)],
			subParts:
				pay === undefined
					? []
					: [{ cents: pay.cents }, ...(pay.checks > 1 ? [` (${String(pay.checks)} checks)`] : [])],
			dimmed,
		}),
		mortgageTile,
	];
}

// ---------------------------------------------------------------------------------------------------------------
// The balance chart

/** One day of the balance chart. */
export interface ChartPoint {
	readonly date: IsoDate;
	/** The balance at the end of the day. */
	readonly cents: number;
	readonly belowZero: boolean;
	readonly underCushion: boolean;
}

/** A shaded run of days: the clearing weekend (Sat, Sun, Mon) or a bank holiday, with its name. */
export interface ChartBand {
	readonly kind: "weekend" | "holiday";
	/** "Weekend" or the holiday's name. */
	readonly name: string;
	/** Indexes into `points` (inclusive); a holiday's own days, so a Monday holiday is its own band. */
	readonly firstIndex: number;
	readonly lastIndex: number;
	readonly from: IsoDate;
	readonly to: IsoDate;
}

/** A payday marked on the balance chart. */
export interface ChartPayday {
	readonly index: number;
	readonly date: IsoDate;
	/** What the day's paychecks add up to (0 when today's already posted). */
	readonly cents: number;
	/** How many paychecks land that day. */
	readonly checks: number;
	/** A mortgage paycheck: it moves the lock window. */
	readonly mortgage: boolean;
}

/**
 * The balance chart as data: one point per forecast day, the shading, the payday markers, the cushion line and the
 * y-domain. Pixels are the page's job.
 */
export interface BalanceChart {
	readonly points: readonly ChartPoint[];
	readonly bands: readonly ChartBand[];
	readonly paydays: readonly ChartPayday[];
	/** Always 0: the forecast starts today. */
	readonly todayIndex: number;
	readonly cushionCents: number;
	/** The y-domain in whole cents: the lowest and highest of the balances, the cushion and 0, plus room. */
	readonly yMinCents: number;
	readonly yMaxCents: number;
	/** The chart's name for a screen reader: what it is and the range it covers ("Checking balance, Sun, Dec 6 to Fri, Mar 5"). */
	readonly summary: string;
	/** The chart in words as short facts, drawn as a list next to the picture so it isn't image-only. */
	readonly stats: readonly ChartStat[];
}

/**
 * One fact about the chart: "Lowest −$87.60 Wed, Dec 9" or "Days below zero 3 days". Money is kept as cents for the page to
 * draw in the app's money colours; a count is words ("3 days", "None") because there is nothing to sign.
 */
export type ChartStat =
	| {
			readonly key: "first" | "lowest" | "highest";
			readonly term: string;
			/** The balance at the end of that day. */
			readonly cents: number;
			readonly date: IsoDate;
			/** "Wed, Dec 9". */
			readonly day: string;
	  }
	| {
			readonly key: "below" | "cushion";
			readonly term: string;
			/** "3 days", "1 day" or "None". */
			readonly count: string;
			/** Whether any day counts: the page marks it. */
			readonly flagged: boolean;
	  };

/**
 * The chart's facts, in the order a person asks them: where it starts, the worst day, the best day, how many days end
 * below zero, how many end under the cushion. The lowest and highest are the earliest day when two tie, within the days
 * the chart draws.
 */
function chartStats(points: readonly ChartPoint[], cushionCents: number): ChartStat[] {
	const first = points.at(0);
	if (first === undefined) return [];
	const lowest = points.reduce((a, b) => (b.cents < a.cents ? b : a));
	const highest = points.reduce((a, b) => (b.cents > a.cents ? b : a));
	const days = (n: number): string => (n === 0 ? "None" : `${String(n)} ${plural(n, "day", "days")}`);
	const below = points.filter((p) => p.belowZero).length;
	const under = points.filter((p) => p.underCushion).length;
	const at = (key: "first" | "lowest" | "highest", term: string, p: ChartPoint): ChartStat => ({
		key,
		term,
		cents: p.cents,
		date: p.date,
		day: formatDay(p.date),
	});
	return [
		at("first", "Today ends at", first),
		at("lowest", "Lowest", lowest),
		at("highest", "Highest", highest),
		{ key: "below", term: "Days below zero", count: days(below), flagged: below > 0 },
		{
			key: "cushion",
			term: `Days under the ${formatMoney(cushionCents)} cushion`,
			count: days(under),
			flagged: under > 0,
		},
	];
}

function chartOf(whole: Forecast, cushionCents: number, count?: number): BalanceChart {
	const days = count === undefined ? whole.days : whole.days.slice(0, count);
	const forecast: Forecast = { ...whole, days, last: days.at(-1)?.date ?? whole.last };
	const points = days.map((day): ChartPoint => ({
		date: day.date,
		cents: day.endingCents,
		belowZero: day.endingCents < 0,
		underCushion: day.endingCents < cushionCents,
	}));
	const bands: ChartBand[] = [];
	days.forEach((day, index) => {
		const holiday = bankHolidayName(day.date);
		const kind = holiday !== undefined ? "holiday" : isClearingWeekend(day.date) ? "weekend" : undefined;
		if (kind === undefined) return;
		const name = holiday ?? "Weekend";
		const open = bands.at(-1);
		if (open !== undefined && open.lastIndex === index - 1 && open.name === name) {
			bands[bands.length - 1] = { ...open, lastIndex: index, to: day.date };
		} else {
			bands.push({ kind, name, firstIndex: index, lastIndex: index, from: day.date, to: day.date });
		}
	});
	const paydays = days.flatMap((day, index): ChartPayday[] =>
		day.flags.payday
			? [
					{
						index,
						date: day.date,
						cents: paydayCents(day),
						checks: paydayChecks(day),
						mortgage: day.flags.mortgagePayday,
					},
				]
			: [],
	);
	const values = [...points.map((p) => p.cents), cushionCents, 0];
	const low = Math.min(...values);
	let high = Math.max(...values);
	// A flat chart (every value 0) still gets a height.
	if (low === high) high += 100;
	const room = Math.ceil(((high - low) * CHART_PADDING_PERCENT) / 100);
	const below = points.filter((p) => p.belowZero).length;
	return {
		points,
		bands,
		paydays,
		todayIndex: 0,
		cushionCents,
		// Room goes below only when a balance does: a chart that never goes negative starts at 0.
		yMinCents: below === 0 ? low : low - room,
		yMaxCents: high + room,
		summary: `Checking balance, ${formatDay(forecast.today)} to ${formatDay(forecast.last)}`,
		stats: chartStats(points, cushionCents),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Job health

/** Whether the bank pulls are healthy, in one line; a member gets a plainer one. */
export interface JobHealthLine {
	/** No warnings. */
	readonly ok: boolean;
	readonly icon: "check" | "alert";
	/** The one line: "Bank: last good pull today, 9:02 AM", or the warnings and the last good pull. */
	readonly text: string;
	/** Every warning that applies, in order; empty when ok. */
	readonly warnings: readonly string[];
	/** Those of the warnings that are about the Settings rows, not the bank (the admin's line only). */
	readonly settings?: readonly string[];
	/** The last good bank pull (live or dry run), as data; none when there never was one. */
	readonly lastGood?: UpdatedAt;
	/** Whole hours since the last good pull; none when there never was one. */
	readonly hoursAgo?: number;
	/** The link to the Reconcile page: on for Admin, off for Member (with the reason in words). */
	readonly reconcile: { readonly label: string; readonly enabled: boolean; readonly disabledReason?: string };
}

/** A Member's line is only ever one of these three; the numbers behind it stay on the server. */
const memberLine = (level: "ok" | "late" | "stale"): string =>
	level === "ok"
		? "Bank numbers are up to date."
		: level === "late"
			? "Bank numbers are a little late."
			: "Bank numbers may be out of date.";

/**
 * What a Member is told about the bank pulls: up to date, a little late or may be out of date. Nothing about modes,
 * logins, failures, counts or the last good pull (the `Updated` line and the stale banner carry the one time she sees).
 */
function memberJobHealthOf(
	freshness: Freshness,
	lastLiveOkAt: number | undefined,
	now: Date,
	isAdmin: boolean,
	adminName: string,
): JobHealthLine {
	const hoursAgo = lastLiveOkAt === undefined ? undefined : (now.getTime() - lastLiveOkAt) / 3_600_000;
	const level = freshness.stale
		? "stale"
		: hoursAgo !== undefined && hoursAgo >= JOB_HEALTH_MAX_HOURS
			? "late"
			: "ok";
	return {
		ok: level === "ok",
		icon: level === "ok" ? "check" : "alert",
		text: memberLine(level),
		warnings: level === "ok" ? [] : [memberLine(level)],
		reconcile: isAdmin
			? { label: "Bank", enabled: true }
			: {
					label: "Bank",
					enabled: false,
					disabledReason: `Only ${adminName} can open the Bank page.`,
				},
	};
}

/** The text of the missing-Escrow warning (the check below and its tests share it). */
export const ESCROW_MISSING = "The mortgage amount isn't filled in. Add the Escrow in Settings.";

/**
 * Problems with the Settings rows, in plain words, for the Admin's warnings: the Escrow (the monthly mortgage) must be filled in,
 * which is a row in force today holding an amount above zero (cents are whole numbers: the forecast refuses anything else) (the
 * Escrow split and the mortgage tile both read it), plus whatever the Worker found that core can't see.
 */
export function settingsProblems(snapshot: DashboardSnapshot, today: IsoDate): string[] {
	return [
		...(monthlyMortgageOn(snapshot.escrow, today) === undefined ? [ESCROW_MISSING] : []),
		...(snapshot.settingsProblems ?? []),
	];
}

function jobHealthOf(
	snapshot: DashboardSnapshot,
	freshness: Freshness,
	now: Date,
	today: IsoDate,
	isAdmin: boolean,
	adminName: string,
): JobHealthLine {
	const facts = snapshot.freshness;
	// A Member's line is the same whichever shape of facts arrived: the page never relies on the server to hide detail.
	// (An Admin handed the small facts, which the Worker never does, gets the same plain line with Reconcile on.)
	if (!isAdmin || isMemberFreshness(facts)) {
		return memberJobHealthOf(freshness, facts.lastLiveOkAt, now, isAdmin, adminName);
	}
	const goodAt =
		facts.lastLiveOkAt === undefined
			? facts.lastGoodPullAt
			: Math.max(facts.lastLiveOkAt, facts.lastGoodPullAt ?? facts.lastLiveOkAt);
	const lastGood = goodAt === undefined ? undefined : updatedAtOf(goodAt, today, snapshot.timeZone);
	const hoursAgo =
		goodAt === undefined ? undefined : Math.max(0, Math.floor((now.getTime() - goodAt) / 3_600_000));
	const failed = facts.lastFailedAt !== undefined && (goodAt === undefined || facts.lastFailedAt > goodAt);
	const settings = settingsProblems(snapshot, today);
	const warnings = [
		...(facts.mode === "off" ? ["Bank pulls are off (reconcile mode is off in Settings)."] : []),
		...(facts.mode === "dry-run" ? ["Reconcile is in dry-run: it reports but writes nothing."] : []),
		...(facts.needsReauth ? ["The bank connection needs a new login."] : []),
		...(goodAt === undefined
			? ["No bank pull has worked yet. Check the bank connection and the schedule."]
			: []),
		...(hoursAgo !== undefined && hoursAgo >= JOB_HEALTH_MAX_HOURS
			? [`No bank pull has worked in ${String(hoursAgo)} hours.`]
			: []),
		...(failed ? ["The latest bank pull failed."] : []),
		...settings,
	];
	const last = lastGood === undefined ? undefined : `last good pull ${formatMoment(lastGood)}`;
	const ok = warnings.length === 0;
	return {
		ok,
		icon: ok ? "check" : "alert",
		text: ok
			? `Bank: ${last ?? "no pull yet"}`
			: [...warnings, ...(last === undefined ? [] : [`The ${last}.`])].join(" "),
		warnings,
		...(settings.length === 0 ? {} : { settings }),
		...(lastGood === undefined ? {} : { lastGood }),
		...(hoursAgo === undefined ? {} : { hoursAgo }),
		reconcile: { label: "Bank", enabled: true },
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Widgets: needs a note, Savings, Owed to family

/** Counts payments that still need a note and says who can add it. */
export interface NeedsNoteLine {
	readonly count: number;
	/** "2 Venmo payments need a note — Morticia can add them on their own page."; "" when none. */
	readonly text: string;
	/** Who adds them: the household's member; none when there is no member. */
	readonly partnerName?: string;
}

function needsNoteOf(count: number, viewerIsAdmin: boolean, partnerName: string | undefined): NeedsNoteLine {
	if (count === 0) return { count, text: "" };
	const one = count === 1;
	const head = `${String(count)} Venmo ${one ? "payment needs" : "payments need"} a note`;
	const tail = !viewerIsAdmin
		? ` — add ${one ? "it" : "them"} on your own page.`
		: partnerName === undefined
			? "."
			: ` — ${partnerName} can add ${one ? "it" : "them"} on their own page.`;
	return { count, text: `${head}${tail}`, ...(partnerName === undefined ? {} : { partnerName }) };
}

/** The savings card, with the backup fund for the admin (MR-400). */
export interface SavingsWidget {
	readonly status: "ok" | "not set up";
	readonly cents?: number;
	/** When the bank last updated it, on the household's clock. */
	readonly asOf?: UpdatedAt;
	/** "Savings: $8,400.00 · as of today, 7:00 AM", or "Savings: not set up yet". */
	readonly text: string;
	/** Where the backup fund stands against the admin's target (MR-400); none when no target is set or the viewer isn't the admin. */
	readonly backup?: BackupFundView;
}

/** The family loan card (MR-137). */
export interface OwedToFamilyWidget {
	readonly status: "ok" | "not set up";
	/**
	 * The card's heading. Owed (above zero) or even: "Owed to family", or "Owed to <name>" when the family loan debt has a name. More paid back than was owed (below zero): "<name> owes the household" ("Family owes the
	 * household" with no name), so a credit never reads as a debt (MR-137, MR-160).
	 */
	readonly title: string;
	/** What is owed, from the loan rule: above zero is a debt, below zero is a credit (more was paid back than was owed). */
	readonly cents?: number;
	/**
	 * What the household's side of it is: the amount owed below zero (red with the minus, MR-160), a credit above zero
	 * (green, no sign), and exactly zero when it is paid off (neutral).
	 */
	readonly balanceCents?: number;
	/** "Owed to family: −$13,000.00", "Family owes the household: $250.00", or "Owed to family: not set up yet". */
	readonly text: string;
	/** Shown at desktop width only (also in the layout). */
	readonly desktopOnly: true;
}

function savingsOf(snapshot: DashboardSnapshot, today: IsoDate): SavingsWidget {
	const { savings } = snapshot;
	const target = snapshot.backupFundTargetCents;
	const backup =
		target === undefined
			? {}
			: {
					backup: backupFundView({
						targetCents: target,
						savingsCents: savings?.cents,
						fundsHeldCents: fundsHeldCents(
							snapshot.ledger.envelopes,
							snapshot.ledger.entries,
							snapshot.ledger.moves,
							today,
						),
					}),
				};
	if (savings === undefined) return { status: "not set up", text: "Savings: not set up yet", ...backup };
	const asOf = updatedAtOf(savings.asOfAt, today, snapshot.timeZone);
	return {
		status: "ok",
		cents: savings.cents,
		asOf,
		text: `Savings: ${signedMoney(savings.cents).text} · as of ${formatMoment(asOf)}`,
		...backup,
	};
}

/**
 * The card's heading: the lender's name when Settings has one (it is never in the code), else "family". When more has
 * been paid back than was owed (`cents` below zero) the household is the one owed: "<name> owes the household".
 */
export function owedTitle(lenderName: string | undefined, cents = 0): string {
	const name = lenderName?.trim() ?? "";
	if (cents < 0) return `${name === "" ? "Family" : name} owes the household`;
	return `Owed to ${name === "" ? "family" : name}`;
}

function owedOf(snapshot: DashboardSnapshot, today: IsoDate): OwedToFamilyWidget {
	const cents = familyLoanOwed(snapshot.familyLoanOwed, snapshot.familyLoanMoves ?? [], today);
	if (cents === undefined) {
		const title = owedTitle(snapshot.familyLenderName);
		return { status: "not set up", title, text: `${title}: not set up yet`, desktopOnly: true };
	}
	const title = owedTitle(snapshot.familyLenderName, cents);
	const balanceCents = 0 - cents; // never -0
	return {
		status: "ok",
		title,
		cents,
		balanceCents,
		text: `${title}: ${signedMoney(balanceCents).text}`,
		desktopOnly: true,
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Home

/** What "Add a charge" needs besides the snapshot: the form's limits and options. */
export interface AddChargeForm {
	/** Today, in the household's zone. */
	readonly defaultDate: IsoDate;
	/** The earliest and latest day it takes. */
	readonly pickDay: { readonly min: IsoDate; readonly max: IsoDate };
	readonly noteMaxLength: number;
	readonly envelopeOptions: readonly EnvelopeOption[];
	/** The entry is owned by the person adding it. */
	readonly ownerId: string;
	readonly ownerName: string;
}

/** Everything the dashboard draws. */
export interface DashboardHome {
	readonly today: IsoDate;
	readonly viewer: { readonly id: string; readonly name: string; readonly isAdmin: boolean };
	readonly admin: { readonly id: string; readonly name: string };
	/** How many columns `layouts.wide` is drawn on: three, or five from 90rem of page. */
	readonly columns: GridColumns;
	/** The viewer's layout for each screen: ordered widgets with their width, whether hidden and what they show. */
	readonly layouts: Readonly<Record<DashboardMode, readonly DashboardWidget[]>>;
	/** A layout is not the app's own: the viewer changed it (so "Back to the usual layout" has something to do). */
	readonly customized: Readonly<Record<DashboardMode, boolean>>;
	readonly verdict: DashboardVerdictView;
	readonly freshness: {
		readonly stale: boolean;
		readonly reasons: Freshness["reasons"];
		/** The last live run that worked (the "Updated" line); none = "Not updated yet". */
		readonly updated?: UpdatedAt;
		/** Only when stale: "As of Thu, Dec 3" or "Not updated yet". */
		readonly asOfText?: string;
	};
	/** The stale banner, amber; none when the numbers are fresh. */
	readonly banner?: { readonly text: string };
	readonly jobHealth: JobHealthLine;
	readonly needsNote: NeedsNoteLine;
	/** Entries waiting on the Reconcile page; 0 for a Member. */
	readonly reconcileNeeds: number;
	readonly tiles: readonly DashboardTile[];
	readonly numbers: DashboardNumbers;
	readonly savings: SavingsWidget;
	readonly owedToFamily: OwedToFamilyWidget;
	/** The balance chart over the whole forecast (90 days). */
	readonly chart: BalanceChart;
	/** The chart for each number of days the chart card may cover. */
	readonly charts: Readonly<Record<ChartDays, BalanceChart>>;
	/** Partner's envelopes part as it is, with the Open total (see `PartnerHome`). */
	readonly envelopes: PartnerHome["envelopes"];
	readonly addCharge: AddChargeForm;
	/** The "This week" card: the bills due in the next seven days (core's `weekAheadCard`). */
	readonly week: WeekAheadCard;
}

/**
 * Whether there is nothing to judge (MR-101). The bank comes first: no live run has ever worked ("no-live-pull" when
 * only dry-run pulls have, else "never-read"; Partner's small facts can't tell them apart). Then a household with no
 * payday in the forecast (the Next payday tile's own rule) and money in the bank today. One that is already
 * overdrawn today keeps its real verdict, whatever its income.
 */
function noVerdictOf(
	liveRead: boolean,
	facts: JobHealthFacts | MemberFreshnessFacts,
	hasPayday: boolean,
	checkingCents: number,
): NoVerdictCause | undefined {
	if (!liveRead)
		return !isMemberFreshness(facts) && facts.lastGoodPullAt !== undefined ? "no-live-pull" : "never-read";
	return !hasPayday && checkingCents >= 0 ? "no-paycheck" : undefined;
}

/** The amber stale banner's words: the Admin is told only that the numbers may be out of date; a Member whom to ask. */
export function staleBanner(isAdmin: boolean, adminName: string): { readonly text: string } {
	return {
		text: isAdmin ? "Numbers may be out of date." : `Numbers may be out of date — ask ${adminName}.`,
	};
}

/** Everything the dashboard shows, at `now`. Throws when the snapshot's viewer or admin isn't among its people. */
export function dashboardHome(
	snapshot: DashboardSnapshot,
	now: Date,
	/** How many columns a wide screen draws (three, or five from 90rem of page): `layouts.wide` is the person's layout on that many. */
	columns: GridColumns = LEGACY_COLUMNS,
): DashboardHome {
	// Partner's home already knows who the viewer and admin are, the envelope cards and the freshness.
	const home = partnerHome(snapshot, now);
	const today = dateInZone(now, snapshot.timeZone);
	const forecast = buildForecast({ ...snapshot.ledger, today });
	const { viewer, admin } = home;
	const stale = home.freshness.stale;
	const payDay = nextPaydayDay(forecast);
	const numbers: DashboardNumbers = {
		checkingCents: forecast.days.at(0)?.endingCents ?? forecast.openingCents,
		inBankCents: forecast.openingCents,
		scariest: scariestDay(forecast),
		...(payDay === undefined
			? {}
			: { nextPayday: { date: payDay.date, cents: paydayCents(payDay), checks: paydayChecks(payDay) } }),
		mortgage: mortgageFacts(forecast, snapshot.escrow),
	};
	const partner = snapshot.people.find((p) => p.role === "member");
	const role = viewer.isAdmin ? "admin" : "member";
	const layouts = {
		wide: dashboardLayoutFor(role, "wide", snapshot.dashboardLayout, snapshot.dashboardOrder, columns),
		phone: dashboardLayoutFor(role, "phone", snapshot.dashboardLayout, snapshot.dashboardOrder),
	};
	const noVerdict = noVerdictOf(
		home.freshness.updated !== undefined,
		snapshot.freshness,
		payDay !== undefined,
		numbers.checkingCents,
	);
	return {
		today,
		viewer,
		admin,
		columns,
		layouts,
		customized: {
			wide: !isUsualLayout(role, "wide", layouts.wide, columns),
			phone: !isUsualLayout(role, "phone", layouts.phone),
		},
		verdict: verdictOf(forecast, snapshot.cushionCents, noVerdict),
		freshness: home.freshness,
		...(stale ? { banner: staleBanner(viewer.isAdmin, admin.name) } : {}),
		jobHealth: jobHealthOf(snapshot, home.freshness, now, today, viewer.isAdmin, admin.name),
		reconcileNeeds: viewer.isAdmin ? (snapshot.reconcileNeeds ?? 0) : 0,
		needsNote: needsNoteOf(
			needsNoteRows(snapshot.ledger.entries, today).length,
			viewer.isAdmin,
			partner?.name,
		),
		tiles: tilesOf(numbers, stale),
		numbers,
		savings: savingsOf(snapshot, today),
		owedToFamily: owedOf(snapshot, today),
		chart: chartOf(forecast, snapshot.cushionCents),
		charts: {
			30: chartOf(forecast, snapshot.cushionCents, 30),
			60: chartOf(forecast, snapshot.cushionCents, 60),
			90: chartOf(forecast, snapshot.cushionCents),
		},
		envelopes: home.envelopes,
		week: weekAheadCard(weekAhead(snapshot, now), noVerdict === undefined),
		addCharge: {
			defaultDate: today,
			pickDay: home.pickDay,
			noteMaxLength: home.noteMaxLength,
			envelopeOptions: home.envelopeOptions,
			ownerId: viewer.id,
			ownerName: viewer.name,
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Add a charge

/** What "Add a charge" will write, or what to fix first. */
export type AddChargeResult =
	/** Write the plan: the entry, owned by the person adding it. */
	| { readonly kind: "write"; readonly plan: AddPlan; readonly message: string }
	| { readonly kind: "problem"; readonly problems: readonly string[] };

/**
 * Add a charge: the same checks and the same write plan as Partner's Add it (an amount over zero, a note, a day in
 * range, an envelope that covers it, tags that agree), with no spend check and no pull: it writes whatever the
 * answer would have been. The entry's owner is the person adding it unless the note has an owner tag.
 */
export function dashboardAddCharge(
	snapshot: DashboardSnapshot,
	request: SpendRequest,
	now: Date,
): AddChargeResult {
	const { amountCents, note, date, envelopeId } = request;
	const result = partnerAdd(
		// The amount is the charge as typed: no sales tax is added to it here (MR-114, MR-182).
		{ ...snapshot, salesTaxPlace: NO_TAX_PLACE_ID },
		{ amountCents, note, date, ...(envelopeId === undefined ? {} : { envelopeId }) },
		now,
	);
	// Without a pull the add is never "changed": that answer only comes from re-checking a pull.
	return result.kind === "changed" ? { kind: "problem", problems: [result.message] } : result;
}
