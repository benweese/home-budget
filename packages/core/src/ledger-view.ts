/**
 * The Lynx Ledger's view model: everything the page shows, with the words and the money text already made, so the page
 * only renders. Pure: a {@link LedgerSnapshot}, the current moment and (optionally) the day to focus go in. It composes
 * Partner's home (the envelope cards, the Updated line, the stale banner, the payday line), the forecast, the bank
 * calendar and the entry rules, and only adds or subtracts cents. The day columns are in `ledger-columns.ts`, the calendar
 * in `ledger-days.ts`, the add form in `ledger-add.ts`.
 *
 * - Header (MR-108): "Checking today" is the forecast's end-of-day balance with words and an icon, the lowest day ahead,
 *   the "Updated" line.
 * - Danger list (MR-110): each day under the cushion, the button's tone (red when any listed day is below zero, otherwise
 *   yellow), the jump order and its "1 of 2" announcement. The list counts calendar days from the forecast's `daysUnder`,
 *   one item per column (the column's worst day), so a dip on a folded weekend day is not lost.
 * - Envelope strip (MR-112): the Open total.
 * - Navigation (MR-107): Last / Next week (five columns), Day before / after, Today and Pick a day, with the ledger's limits
 *   (28 days back, 120 ahead) and a visible reason where an end is reached.
 */

import { staleBanner } from "./dashboard.ts";
import { daysBetween, type IsoDate } from "./dates.ts";
import { envelopeReserve, envelopeSummary } from "./envelopes.ts";
import { daysUnder, scariestDay } from "./forecast.ts";
import { formatMoment, formatMoney } from "./format.ts";
import type { EnvelopeCard } from "./partner.ts";
import { envelopeWeek } from "./weeks.ts";
import {
	balanceOn,
	ledgerBalance,
	ledgerColumn,
	ledgerContext,
	shortDay,
	type LedgerBalance,
	type LedgerContext,
	type LedgerDay,
} from "./ledger-columns.ts";
import { clampToRange, columnKeyOf, LEDGER_COLUMNS, ledgerWindow, stepColumns } from "./ledger-days.ts";
import type { LedgerSnapshot } from "./ledger.ts";

// ---------------------------------------------------------------------------------------------------------------
// Header

export interface LedgerHeader {
	readonly label: string;
	/** Today's end-of-day balance in the forecast (what the Sheet's cell shows). */
	readonly checking: LedgerBalance;
	/** "Above the cushion", or "Under the cushion (cushion $500.00)": the status in words. */
	readonly statusText: string;
	/** The lowest end-of-day balance in the forecast; the earliest day on a tie. */
	readonly lowest: { readonly date: IsoDate; readonly cents: number; readonly text: string };
	/** "Updated today, 9:02 AM" or "Not updated yet". */
	readonly updatedText: string;
	/** "Next payday: Fri, Dec 4 (+$3,100.00)" (Partner's words). */
	readonly paydayLine: string;
}

// ---------------------------------------------------------------------------------------------------------------
// Danger zone

export interface LedgerDangerItem {
	/** The day that ends under the cushion (the column's worst, when several of its days do). */
	readonly date: IsoDate;
	/** The column to jump to. */
	readonly columnKey: IsoDate;
	readonly cents: number;
	readonly tone: "under" | "below";
	/** "Thu Dec 3: $483.38 (under the cushion)". */
	readonly text: string;
	/** What the live region says on a jump: "Danger zone 1 of 2: Thu Dec 3. End of day $483.38, $16.62 under the cushion." */
	readonly announcement: string;
}

export interface LedgerDanger {
	/** No day under the cushion: the button is hidden and `clearText` shows instead. */
	readonly hidden: boolean;
	/** The button's fill: red when any listed day is below zero, otherwise yellow. */
	readonly tone: "yellow" | "red";
	/** "2 days under the $500.00 cushion, at least one below zero"; "" when hidden. */
	readonly headline: string;
	readonly items: readonly LedgerDangerItem[];
	/** "No day in the next 90 days goes under the $500.00 cushion." Always set; shown when the button is hidden. */
	readonly clearText: string;
}

/** What a jump goes to: the item, where it sits in the list and the column to show. */
export interface LedgerDangerJump {
	readonly item: LedgerDangerItem;
	/** 1-based. */
	readonly position: number;
	readonly total: number;
	readonly focusDate: IsoDate;
}

/**
 * The next stop of the Danger zone button: the first listed day, then each one after the column last jumped to
 * (`after`), then back to the first. None when the list is empty.
 */
export function ledgerDangerJump(danger: LedgerDanger, after?: IsoDate): LedgerDangerJump | undefined {
	const { items } = danger;
	const next =
		after === undefined
			? items.at(0)
			: (items.find((i) => daysBetween(after, i.columnKey) > 0) ?? items.at(0));
	if (next === undefined) return undefined;
	return {
		item: next,
		position: items.indexOf(next) + 1,
		total: items.length,
		focusDate: next.columnKey,
	};
}

function dangerOf(ctx: LedgerContext): LedgerDanger {
	const cushion = ctx.snapshot.cushionCents;
	const worst = new Map<IsoDate, { date: IsoDate; cents: number }>();
	for (const day of daysUnder(ctx.forecast, cushion)) {
		const key = columnKeyOf(day.date);
		const seen = worst.get(key);
		if (seen === undefined || day.cents < seen.cents) worst.set(key, day);
	}
	const listed = [...worst].sort(([a], [b]) => daysBetween(b, a));
	const items = listed.map(([columnKey, day], i): LedgerDangerItem => {
		const balance = ledgerBalance(day.cents, cushion);
		const tone = balance.tone === "below" ? "below" : "under";
		return {
			date: day.date,
			columnKey,
			cents: day.cents,
			tone,
			text: `${shortDay(day.date)}: ${balance.text} (${balance.words.toLowerCase()})`,
			announcement:
				`Danger zone ${String(i + 1)} of ${String(listed.length)}: ${shortDay(day.date)}. ` +
				`End of day ${balance.text}, ${formatMoney(cushion - day.cents)} under the cushion` +
				(tone === "below" ? ", below zero." : "."),
		};
	});
	const below = items.some((i) => i.tone === "below");
	return {
		hidden: items.length === 0,
		tone: below ? "red" : "yellow",
		headline:
			items.length === 0
				? ""
				: `${String(items.length)} ${items.length === 1 ? "day" : "days"} under the ${formatMoney(cushion)} cushion` +
					(below ? ", at least one below zero" : ""),
		items,
		clearText: `No day in the next 90 days goes under the ${formatMoney(cushion)} cushion.`,
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The envelope strip

export interface LedgerEnvelopes {
	/** "Envelopes this week". */
	readonly heading: string;
	/** "Tue Dec 1 to Mon Dec 7". */
	readonly weekText: string;
	/** The shared cards, as the dashboard shows them. */
	readonly cards: readonly EnvelopeCard[];
	/** Open custom envelopes, behind "More envelopes". */
	readonly more: readonly EnvelopeCard[];
	/**
	 * The Open total (MR-112): what the forecast still holds back for the envelopes on show. "Open $391.00".
	 */
	readonly open: { readonly cents: number; readonly text: string };
}

/**
 * The Open total: the sum of `envelopeReserve` over the envelopes the cards show, each for the period the card shows
 * (this week for a weekly envelope, its own range for a custom one). That is what is left on each (0 when over or when no
 * amount is set), so while the week is open it equals the sum of the cards' "left". It counts exactly the cards the
 * viewer sees, another person's private envelope included (its card shows as "Private" with its amount), and never
 * an envelope that isn't on a card. The previous week's reserve, which the forecast keeps through its first Wednesday for
 * late posts, has no card and is not in it.
 */
function openTotal(ctx: LedgerContext, cards: readonly EnvelopeCard[]): number {
	const shown = new Set(cards.map((c) => c.id));
	const { envelopes, entries, moves } = ctx.snapshot.ledger;
	return envelopes
		.filter((e) => shown.has(e.id))
		.reduce((sum, envelope) => {
			const date = envelope.cadence.kind === "custom" ? envelope.cadence.start : ctx.today;
			const summary = envelopeSummary(envelope, date, ctx.today, entries, moves, envelopes);
			return summary === undefined ? sum : sum + envelopeReserve(envelope, summary, ctx.today);
		}, 0);
}

// ---------------------------------------------------------------------------------------------------------------
// Navigation

export interface LedgerNavButton {
	readonly label: string;
	/** The day to focus when pressed. None when unavailable. */
	readonly focusDate?: IsoDate;
	readonly available: boolean;
	/** Shown beside an unavailable button: why. */
	readonly reason?: string;
}

export interface LedgerNav {
	/** "Fri Nov 27 to Thu Dec 3": the five columns on show. */
	readonly rangeText: string;
	readonly lastWeek: LedgerNavButton;
	readonly nextWeek: LedgerNavButton;
	/** "Yesterday" on today's column, else "Day before". */
	readonly dayBefore: LedgerNavButton;
	/** "Tomorrow" on today's column, else "Day after". */
	readonly dayAfter: LedgerNavButton;
	/** "Today" on a phone, "Back to today" on a wide screen. */
	readonly today: LedgerNavButton & { readonly desktopLabel: string };
	/** "Pick a day": the native date input's limits and what it shows. */
	readonly pick: {
		readonly label: string;
		readonly min: IsoDate;
		readonly max: IsoDate;
		readonly value: IsoDate;
	};
}

function navOf(ctx: LedgerContext, focusKey: IsoDate): LedgerNav {
	const { range, today } = ctx;
	const win = ledgerWindow(focusKey, range);
	const at = (index: number): IsoDate => stepColumns(range.firstKey, index);
	const last = range.count - 1;
	const startReason = `The ledger starts ${shortDay(range.min)}, ${String(daysBetween(range.min, today))} days before today.`;
	const endReason = `The ledger ends ${shortDay(range.max)}, ${String(daysBetween(today, range.max))} days after today.`;
	const move = (label: string, index: number, open: boolean, reason: string): LedgerNavButton =>
		open
			? { label, focusDate: at(Math.min(Math.max(index, 0), last)), available: true }
			: { label, available: false, reason };
	const todayKey = columnKeyOf(today);
	const onToday = focusKey === todayKey;
	return {
		rangeText: `${shortDay(win.keys.at(0) ?? focusKey)} to ${shortDay(win.keys.at(-1) ?? focusKey)}`,
		lastWeek: move("Last week", win.focusIndex - 5, win.firstIndex > 0, startReason),
		nextWeek: move("Next week", win.focusIndex + 5, win.firstIndex + LEDGER_COLUMNS - 1 < last, endReason),
		dayBefore: move(
			onToday ? "Yesterday" : "Day before",
			win.focusIndex - 1,
			win.focusIndex > 0,
			startReason,
		),
		dayAfter: move(onToday ? "Tomorrow" : "Day after", win.focusIndex + 1, win.focusIndex < last, endReason),
		today: {
			label: "Today",
			desktopLabel: "Back to today",
			...(onToday
				? { available: false, reason: "You are already on today." }
				: { available: true, focusDate: todayKey }),
		},
		pick: { label: "Pick a day", min: range.min, max: range.max, value: focusKey },
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The view

export interface LedgerView {
	readonly today: IsoDate;
	readonly viewer: { readonly id: string; readonly name: string; readonly isAdmin: boolean };
	readonly header: LedgerHeader;
	/** The stale banner (Partner's words), amber; none when the numbers are fresh. */
	readonly banner?: { readonly text: string };
	readonly danger: LedgerDanger;
	readonly envelopes: LedgerEnvelopes;
	/** The focus column's key (a phone shows only this one). */
	readonly focusKey: IsoDate;
	/** The five columns of a wide screen, earliest first. */
	readonly columns: readonly LedgerDay[];
	/** Where the focus column sits in `columns` (2 unless the focus is within two columns of an end). */
	readonly focusAt: number;
	readonly nav: LedgerNav;
	/** The day the top "Add a transaction" button opens the form with: the focus column's day, or today when it is locked. */
	readonly addDefaultDate: IsoDate;
}

/**
 * Everything the Lynx Ledger shows at `now`, with `focusDate` (any day; held inside the ledger's days) in the middle of
 * the five columns. No `focusDate` = today's column. Throws when the snapshot's viewer or admin isn't among its people.
 */
export function ledgerView(snapshot: LedgerSnapshot, now: Date, focusDate?: IsoDate): LedgerView {
	const ctx = ledgerContext(snapshot, now);
	const { home, today, range, forecast } = ctx;
	const focusKey = columnKeyOf(clampToRange(focusDate ?? today, range));
	const win = ledgerWindow(focusKey, range);
	const columns = win.keys.map((key) => ledgerColumn(ctx, key));
	const focus = columns.at(win.focusAt);
	const checkingCents = balanceOn(ctx, today) ?? forecast.openingCents;
	const checking = ledgerBalance(checkingCents, snapshot.cushionCents);
	const low = scariestDay(forecast);
	const cards = [...home.envelopes.cards, ...home.envelopes.more];
	const openCents = openTotal(ctx, cards);
	const week = envelopeWeek(today);
	return {
		today,
		viewer: home.viewer,
		header: {
			label: "Checking today",
			checking,
			statusText:
				checking.tone === "ok"
					? checking.words
					: `${checking.words} (cushion ${formatMoney(snapshot.cushionCents)})`,
			lowest: {
				date: low.date,
				cents: low.cents,
				text: `Lowest day ahead: ${formatMoney(low.cents)} on ${shortDay(low.date)}`,
			},
			updatedText:
				home.freshness.updated === undefined
					? "Not updated yet"
					: `Updated ${formatMoment(home.freshness.updated)}`,
			paydayLine: home.paydayLine,
		},
		...(home.banner === undefined ? {} : { banner: staleBanner(home.viewer.isAdmin, home.admin.name) }),
		danger: dangerOf(ctx),
		envelopes: {
			heading: "Envelopes this week",
			weekText: `${shortDay(week.start)} to ${shortDay(week.end)}`,
			cards: home.envelopes.cards,
			more: home.envelopes.more,
			open: { cents: openCents, text: `Open ${formatMoney(openCents)}` },
		},
		focusKey,
		columns,
		focusAt: win.focusAt,
		nav: navOf(ctx, focusKey),
		addDefaultDate: focus === undefined || focus.locked ? today : focus.add.defaultDate,
	};
}
