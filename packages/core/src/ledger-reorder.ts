/**
 * Reordering the lines inside one Ledger day, by drag, by Move up and Move down, or by Shift with the up or down arrow
 * (MR-155). Pure. The order is display only: it is kept per line (`sortOrder`, the same for the whole household) and read by
 * {@link orderWithin}; no balance, total, lock, forecast or envelope reads it, so a day ends the day with the same balance
 * whatever order its lines are in.
 *
 * Which lines move: every line that has a row and whose description the viewer can read. A Posted and locked line moves too
 * (only the order it is drawn in changes, never the line). Another person's Private line and a planned occurrence no row stands
 * for yet stay in the place they hold: the lines that can move fill the places the movable lines held, in the new order, the way
 * the dashboard's cards do. A planned occurrence without a row has nowhere to keep a place, so it is drawn after the placed lines.
 *
 * The check ({@link ledgerReorderCheck}) runs on the viewer's own snapshot, in the app and on the server, against what the
 * request says the day looked like (`expected`): a day that changed since is refused as stale, so a drag never lands on
 * a different list than the one it was made on.
 */

import { daysBetween, isIsoDate, type IsoDate } from "./dates.ts";
import {
	ledgerColumn,
	ledgerContext,
	shortDay,
	type LedgerContext,
	type LedgerDay,
	type LedgerEntryView,
} from "./ledger-columns.ts";
import { columnKeyOf } from "./ledger-days.ts";
import { defaultFacts, type LedgerEntryFacts, type LedgerSnapshot } from "./ledger.ts";
import { LEDGER_ORDER_MAX_LINES } from "./ledger-order.ts";

// ---------------------------------------------------------------------------------------------------------------
// Words

/** What the reorder controls say, in the words the page uses. */
export const LEDGER_ORDER_WORDS = {
	/** The button that puts a day's lines in reorder mode, and takes them out of it. */
	open: "Reorder lines",
	done: "Done reordering",
	/** Under the button while it is on. */
	on: "Each line now has a handle and Move up and Move down buttons.",
	hint: "Drag a line by its handle to another place in the day or, on a wide screen, to another day. Or use its Move up and Move down buttons (Shift with the up or down arrow does the same), or Move to a day, which picks a day and a place. The order is the same for everyone and changes no balance.",
	reset: "Back to the usual order",
	resetDone: "Back in the usual order.",
	saveFailed: "Couldn't reach the server, so the order wasn't saved. Try again.",
	stale: "That day changed while you were moving a line. It has been read again.",
} as const;

/** What the activity log says for a reorder: that, never which lines or what they were. */
export const LEDGER_REORDERED = "Reordered a day on the Lynx Ledger.";

/** The shortcut a line announces while reordering is on (`aria-keyshortcuts`). */
export const LEDGER_REORDER_SHORTCUTS = "Shift+ArrowUp Shift+ArrowDown";

// ---------------------------------------------------------------------------------------------------------------
// The move (what a press or a drop does to the order)

/** What a press or drop does to a day's order (MR-155). */
export type LedgerOrderMove =
	/** `order` is the new order of the day's lines that have a row; `words` is what the live region says. */
	| {
			readonly ok: true;
			readonly order: readonly string[];
			readonly words: string;
			/** Where the line is drawn once moved: 1-based, and how many lines the day draws. */
			readonly place: { readonly position: number; readonly total: number };
	  }
	/** Nothing to do and nothing to say (dropped on itself, or on a line that holds its own place). */
	| { readonly ok: false; readonly kind: "same" }
	/** At the end of the movable lines: said, nothing saved. */
	| { readonly ok: false; readonly kind: "end"; readonly words: string };

const nameOf = (day: LedgerDay, id: string): string =>
	day.entries.find((e) => e.id === id)?.name ?? "That line";

/**
 * The lines of a day in the order a reorder counts places in: the lines that have a row, in the day's order, then the planned
 * occurrences with no row (they have nowhere to keep a place, so they trail once a day is put in order).
 */
export function ledgerDrawn(day: LedgerDay): readonly LedgerEntryView[] {
	const byId = new Map(day.entries.map((e) => [e.id, e]));
	return [...day.order.ids.flatMap((id) => byId.get(id) ?? []), ...day.entries.filter((e) => e.virtual)];
}

/** "Where the line is drawn": the real lines in `order`, then the lines with no row in the usual order. */
function placeAfter(
	day: LedgerDay,
	order: readonly string[],
	id: string,
): { position: number; total: number } {
	const drawn = [...order, ...day.entries.filter((e) => e.virtual).map((e) => e.id)];
	return { position: drawn.indexOf(id) + 1, total: drawn.length };
}

/** `order` with the movable lines put, in this sequence, in the places the movable lines held. */
function fillPlaces(
	ids: readonly string[],
	movable: ReadonlySet<string>,
	sequence: readonly string[],
): string[] {
	const queue = [...sequence];
	return ids.map((id) => (movable.has(id) ? (queue.shift() ?? id) : id));
}

function movedWords(
	day: LedgerDay,
	order: readonly string[],
	id: string,
	how: "up" | "down",
): LedgerOrderMove {
	const place = placeAfter(day, order, id);
	return {
		ok: true,
		order,
		place,
		words: `Moved ${nameOf(day, id)} ${how}. It is now ${String(place.position)} of ${String(place.total)}.`,
	};
}

/** Moves a line one place up (-1) or down (1) among the lines that can move. At either end it says so. */
export function ledgerOrderStep(day: LedgerDay, id: string, step: -1 | 1): LedgerOrderMove {
	const movable = day.order.movable;
	const at = movable.indexOf(id);
	if (at === -1) return { ok: false, kind: "same" };
	const next = movable.at(at + step);
	if (at + step < 0 || next === undefined) {
		return {
			ok: false,
			kind: "end",
			words: `${nameOf(day, id)} can't go any ${step < 0 ? "higher" : "lower"}.`,
		};
	}
	// Swap the two neighbours: `id` and the movable line beside it.
	const sequence = movable.map((m) => (m === id ? next : m === next ? id : m));
	const order = fillPlaces(day.order.ids, new Set(movable), sequence);
	return movedWords(day, order, id, step < 0 ? "up" : "down");
}

/** Moves a line onto another line's place (a drop): it takes that place and the lines between shift along. */
export function ledgerOrderOnto(day: LedgerDay, id: string, onto: string): LedgerOrderMove {
	const movable = day.order.movable;
	const from = movable.indexOf(id);
	const to = movable.indexOf(onto);
	if (id === onto || from === -1 || to === -1) return { ok: false, kind: "same" };
	const sequence = movable.filter((m) => m !== id);
	sequence.splice(to, 0, id);
	const order = fillPlaces(day.order.ids, new Set(movable), sequence);
	return movedWords(day, order, id, from > to ? "up" : "down");
}

/**
 * What the live region says when a line lands on a place in a day (by a drop or by "Move to a day"): the day and the place
 * it really holds, which can differ from the one asked for when a line the viewer can't move holds that place.
 */
export const ledgerPlacedWords = (name: string, day: IsoDate, position: number, total: number): string =>
	`Moved ${name} to ${shortDay(day)}, position ${String(position)} of ${String(total)}.`;

/**
 * Puts a line of this day at a place in it (1 is the top; past the end is the end). The place counts every line the day draws,
 * like "2 of 5" does. A line the viewer can't move keeps the place it holds, so the line can land one place off the one asked
 * for; the words say where it really is. Nothing changes when it is already there.
 */
export function ledgerOrderTo(day: LedgerDay, id: string, position: number): LedgerOrderMove {
	const movable = day.order.movable;
	if (!movable.includes(id)) return { ok: false, kind: "same" };
	const held = new Set(movable);
	const others = ledgerDrawn(day)
		.map((e) => e.id)
		.filter((other) => other !== id);
	const at = Math.min(Math.max(Math.trunc(position) - 1, 0), others.length);
	// Where it goes among the lines that can move: how many of them are drawn before that place.
	const among = others.slice(0, at).filter((other) => held.has(other)).length;
	const sequence = movable.filter((m) => m !== id);
	sequence.splice(among, 0, id);
	const order = fillPlaces(day.order.ids, held, sequence);
	if (order.every((o, i) => o === day.order.ids.at(i))) return { ok: false, kind: "same" };
	const place = placeAfter(day, order, id);
	return {
		ok: true,
		order,
		place,
		words: ledgerPlacedWords(nameOf(day, id), day.key, place.position, place.total),
	};
}

/** Where a line sits in the day, for its buttons' names and the live region: "2 of 5". None for a line that isn't in the day. */
export function ledgerLinePlace(day: LedgerDay, id: string): string | undefined {
	const at = day.entries.findIndex((e) => e.id === id);
	return at === -1 ? undefined : `${String(at + 1)} of ${String(day.entries.length)}`;
}

/** Whether a line can be picked up: it has a row and its description isn't withheld. */
export const ledgerCanReorder = (entry: LedgerEntryView): boolean => !entry.virtual && !entry.withheld;

// ---------------------------------------------------------------------------------------------------------------
// The check (what the app and the server run before a write)

/** A day's new order, with the order it was made from so a stale one is refused. */
export interface LedgerReorderRequest {
	/** The day's column key. */
	readonly day: string;
	/** The ids of the lines that have a row, in the order the page drew them. */
	readonly expected: readonly string[];
	/** The same ids in the order asked for; none puts the day back in the usual order. */
	readonly order?: readonly string[] | undefined;
}

/** The sort places to write. */
export interface LedgerReorderPlan {
	readonly day: IsoDate;
	/** One place for each line that has a row, to write; `null` clears it (the usual order). Every line of `expected` is here. */
	readonly places: readonly { readonly entryId: string; readonly sortOrder: number | null }[];
	/** True when the plan is the usual order. */
	readonly usual: boolean;
	/** What the person is told: "Back in the usual order." or "Reordered Thu Dec 3." */
	readonly confirmation: string;
}

/** A plan to write, nothing to do, or why not. */
export type LedgerReorderResult =
	| { readonly ok: true; readonly plan: LedgerReorderPlan }
	/** The day already is in that order: nothing to write. */
	| { readonly ok: false; readonly kind: "same" }
	/** The day changed since the page drew it: read it again. */
	| { readonly ok: false; readonly kind: "stale"; readonly message: string }
	| { readonly ok: false; readonly kind: "refused"; readonly message: string };

const NOT_REORDERED = "Not reordered.";

const refused = (message: string): LedgerReorderResult => ({
	ok: false,
	kind: "refused",
	message: `${NOT_REORDERED} ${message}`,
});

/** Whether `key` is the key of one of the ledger's columns. */
export function isLedgerColumnKey(ctx: LedgerContext, key: string): key is IsoDate {
	if (!isIsoDate(key)) return false;
	const { range } = ctx;
	return (
		daysBetween(range.firstKey, key) >= 0 &&
		daysBetween(key, range.lastKey) >= 0 &&
		columnKeyOf(key, range.rules) === key
	);
}

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
	a.length === b.length && a.every((id, i) => id === b.at(i));

/**
 * Checks a reorder against the day as this snapshot draws it and plans its write. Never changes a line's description, amount,
 * day, status or lock, and never moves a line the viewer can't move.
 */
export function ledgerReorderCheck(
	snapshot: LedgerSnapshot,
	request: LedgerReorderRequest,
	now: Date,
): LedgerReorderResult {
	const ctx = ledgerContext(snapshot, now);
	if (!isLedgerColumnKey(ctx, request.day)) return refused("That day isn't on the ledger.");
	const key = request.day;
	const day = ledgerColumn(ctx, key);
	const { ids, movable, custom } = day.order;
	if (!sameList(request.expected, ids))
		return { ok: false, kind: "stale", message: LEDGER_ORDER_WORDS.stale };
	if (ids.length > LEDGER_ORDER_MAX_LINES) return refused("That day has too many lines to put in order.");
	const confirmation = `Reordered ${shortDay(key)}.`;
	if (request.order === undefined) {
		if (!custom) return { ok: false, kind: "same" };
		return {
			ok: true,
			plan: {
				day: key,
				places: ids.map((entryId) => ({ entryId, sortOrder: null })),
				usual: true,
				confirmation: LEDGER_ORDER_WORDS.resetDone,
			},
		};
	}
	const { order } = request;
	if (
		order.length !== ids.length ||
		new Set(order).size !== order.length ||
		!order.every((id) => ids.includes(id))
	) {
		return refused("That order doesn't match the day's lines.");
	}
	const held = new Set(movable);
	// A line the viewer can't move keeps the place it holds.
	if (ids.some((id, i) => !held.has(id) && order.at(i) !== id)) {
		return refused("A line you can't move has to stay where it is.");
	}
	if (sameList(order, ids)) return { ok: false, kind: "same" };
	return {
		ok: true,
		plan: {
			day: key,
			places: order.map((entryId, sortOrder) => ({ entryId, sortOrder })),
			usual: false,
			confirmation,
		},
	};
}

/** A line's facts with a place on them, or without one (`null` or none takes the place away). Never changes the original. */
export function withSortOrder(fact: LedgerEntryFacts, place: number | null | undefined): LedgerEntryFacts {
	const next: { -readonly [K in keyof LedgerEntryFacts]: LedgerEntryFacts[K] } = { ...fact };
	delete next.sortOrder;
	return place === null || place === undefined ? next : { ...next, sortOrder: place };
}

/**
 * The snapshot with these places set (`null` takes a line's place away): what the page shows at once, before the server has
 * answered, and what a read that was answered before a save landed is put right with. Changes only each line's `sortOrder`.
 */
export function ledgerWithPlaces(
	snapshot: LedgerSnapshot,
	places: readonly { readonly entryId: string; readonly sortOrder: number | null }[],
): LedgerSnapshot {
	const wanted = new Map(places.map((p) => [p.entryId, p.sortOrder]));
	const placed = withSortOrder;
	const known = new Set(snapshot.entryFacts.map((f) => f.entryId));
	return {
		...snapshot,
		entryFacts: [
			...snapshot.entryFacts.map((f) => (wanted.has(f.entryId) ? placed(f, wanted.get(f.entryId)) : f)),
			// A line with no facts reads as the defaults; its place needs a fact to sit on.
			...places.flatMap((p) =>
				known.has(p.entryId) || p.sortOrder === null ? [] : [placed(defaultFacts(p.entryId), p.sortOrder)],
			),
		],
	};
}
