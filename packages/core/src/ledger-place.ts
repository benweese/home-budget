/**
 * Putting a Ledger line on a day AND at a place in it, in one move (MR-155, MR-121): a drop on a line of another day, a drop on
 * the empty part of a day, or the "Move to a day" form (the button way that needs no drag, WCAG 2.2 SC 2.5.7). Pure.
 *
 * It adds no rule of its own. A move to another day is {@link ledgerMoveCheck} (an edit that changes only the day, so the
 * day lock, the envelope check and the Private rules are the edit form's), and the place in the day is {@link ledgerOrderTo}
 * run on the day as it is once the line has landed (the order is display only, MR-155). The page does the two writes one after
 * the other through the Ledger's own save paths; this file says what to ask for and in what words.
 */

import type { IsoDate } from "./dates.ts";
import { ledgerColumn, ledgerContext, type LedgerDay, type LedgerEntryView } from "./ledger-columns.ts";
import { columnKeyOf } from "./ledger-days.ts";
import {
	ledgerCanMove,
	ledgerMoveCheck,
	NOT_MOVED,
	type LedgerMoveRequest,
	type LedgerMoveResult,
} from "./ledger-move.ts";
import {
	isLedgerColumnKey,
	ledgerCanReorder,
	ledgerDrawn,
	ledgerOrderTo,
	type LedgerOrderMove,
} from "./ledger-reorder.ts";
import type { LedgerSnapshot } from "./ledger.ts";

/** What the "Move to a day" form says. */
export const LEDGER_PLACE_WORDS = {
	/** The button on a line that opens the form. */
	open: "Move to a day",
	day: "Day",
	position: "Place in the day",
	move: "Move",
	cancel: "Cancel",
	/** Under the form's fields. */
	hint: "Pick a day and a place in it, then press Move. The same move works by dragging the handle on a wide screen.",
	/** The Move button when the pick is where the line already is. */
	already: "It is already there.",
	/** A day's name in the list when it takes nothing. */
	locked: "posted and locked",
	cantLeave: "this line can't leave its day",
	/** Said (after "Not moved.") when the place asked for gives the line the place it already has. */
	stays: "It stays where it is.",
} as const;

/** Whether a line has any move at all: to another day, or inside its own. */
export const ledgerCanPlace = (entry: LedgerEntryView): boolean =>
	ledgerCanMove(entry) || ledgerCanReorder(entry);

/** A day the "Move to a day" form can offer. */
export interface LedgerPlaceDayChoice {
	readonly key: IsoDate;
	/** "Fri Dec 4". */
	readonly label: string;
	readonly available: boolean;
	/** Why it can't be picked ("posted and locked"); none when it can. */
	readonly reason?: string;
}

/** A place within the picked day. */
export interface LedgerPlaceChoice {
	/** The place as text ("1" is the top), the value of the select's option. */
	readonly value: string;
	/** "1 of 4, first" / "3 of 4, after Gloom Coffee". */
	readonly label: string;
}

/** The "Move to a day" form, the way to move a line without dragging. */
export interface LedgerPlaceForm {
	readonly entryId: string;
	readonly name: string;
	/** Every day on show, in order; the form lists the ones that are available. */
	readonly days: readonly LedgerPlaceDayChoice[];
	/** One sentence saying which days aren't listed and why ("Not listed: Wed Dec 2 (posted and locked)."); "" when every day is. */
	readonly unlisted: string;
	/** The day picked: the line's own until another is chosen. */
	readonly dayKey: IsoDate;
	readonly positions: readonly LedgerPlaceChoice[];
	/** The place picked, 1-based. */
	readonly position: number;
	/** The pick is where the line already is: Move has nothing to do. */
	readonly unchanged: boolean;
}

/** What a person picked so far: a day, a place in it. Anything that isn't a choice falls back to the default. */
export interface LedgerPlacePick {
	readonly dayKey?: string | undefined;
	readonly position?: number | undefined;
}

const dayLabel = (day: LedgerDay): string => `${day.weekdayText} ${day.dateText}`;

/**
 * The form for one line: which days it can go to, and the places in the picked day. A line that can't be moved at all has no
 * form (none). The days it can't go to stay in the list with their reason, so the list is the same for everyone. The default
 * is the line's own place; once another day is picked the default is the end of it.
 */
export function ledgerPlaceForm(
	columns: readonly LedgerDay[],
	entryId: string,
	pick: LedgerPlacePick = {},
): LedgerPlaceForm | undefined {
	const from = columns.find((c) => c.entries.some((e) => e.id === entryId));
	if (from === undefined) return undefined;
	const entry = from.entries.find((e) => e.id === entryId);
	if (entry === undefined || !ledgerCanPlace(entry)) return undefined;
	const leaves = ledgerCanMove(entry);
	const days: LedgerPlaceDayChoice[] = columns.map((c) => {
		const label = dayLabel(c);
		// Whatever can be moved can be reordered, so a line that has any move at all can take a place in its own day.
		if (c.key === from.key) return { key: c.key, label, available: true };
		if (!leaves) return { key: c.key, label, available: false, reason: LEDGER_PLACE_WORDS.cantLeave };
		if (!c.add.available) return { key: c.key, label, available: false, reason: LEDGER_PLACE_WORDS.locked };
		return { key: c.key, label, available: true };
	});
	const skipped = days.filter((x) => !x.available);
	const unlisted =
		skipped.length === 0
			? ""
			: `Not listed: ${skipped.map((x) => `${x.label} (${x.reason ?? ""})`).join(", ")}.`;
	const picked = days.find((d) => d.key === pick.dayKey && d.available);
	const dayKey =
		picked?.key ??
		(days.find((d) => d.key === from.key && d.available) ?? days.find((d) => d.available))?.key;
	const target = columns.find((c) => c.key === dayKey);
	if (target === undefined) return undefined;
	const same = target.key === from.key;
	const others = ledgerDrawn(target).filter((e) => e.id !== entryId);
	const total = others.length + 1;
	const positions: LedgerPlaceChoice[] = Array.from({ length: total }, (_, i) => {
		const before = others.at(i - 1);
		const how = i === 0 || before === undefined ? "first" : `after ${before.name}`;
		return { value: String(i + 1), label: `${String(i + 1)} of ${String(total)}, ${how}` };
	});
	const current = same ? ledgerDrawn(target).findIndex((e) => e.id === entryId) + 1 : total;
	const wanted =
		pick.position !== undefined && (pick.dayKey ?? from.key) === target.key
			? Math.trunc(pick.position)
			: current;
	const position = Math.min(Math.max(wanted, 1), total);
	return {
		entryId,
		name: entry.name,
		days,
		unlisted,
		dayKey: target.key,
		positions,
		position,
		unchanged: same && position === current,
	};
}

/** A day and a place in it to put a line. */
export interface LedgerPlaceRequest {
	readonly entryId: string;
	/** A column's key as text, checked here. */
	readonly toDay: string;
	/** 1 is the top of the day; a place past the end is the end. */
	readonly position: number;
}

/** Whether it is a reorder, a move then a place, nothing, or a refusal. */
export type LedgerPlaceResult =
	/** The line stays on its day: `order` is the day's new order (save it as a reorder). */
	| {
			readonly ok: true;
			readonly kind: "order";
			readonly day: IsoDate;
			readonly order: LedgerOrderMove & { readonly ok: true };
	  }
	/** The line goes to another day first (the edit), then takes `position` there (`ledgerOrderTo` on the day it landed in). */
	| {
			readonly ok: true;
			readonly kind: "move";
			readonly day: IsoDate;
			readonly position: number;
			readonly move: LedgerMoveResult & { readonly ok: true };
	  }
	/** The line is already where the pick puts it (held lines can make another place give the same order): nothing to write. */
	| { readonly ok: false; readonly kind: "same" }
	| { readonly ok: false; readonly kind: "refused"; readonly message: string };

const refused = (message: string): LedgerPlaceResult => ({
	ok: false,
	kind: "refused",
	message: `${NOT_MOVED} ${message}`,
});

/**
 * Checks "put this line on that day at that place" against the snapshot. On its own day it is a reorder; on another day it is
 * the day move and the place to take there. Says why not, in words, for a day that isn't on the ledger, a place that isn't in
 * the day, a line that can't be picked up and a day that takes nothing.
 */
export function ledgerPlaceCheck(
	snapshot: LedgerSnapshot,
	request: LedgerPlaceRequest,
	now: Date,
): LedgerPlaceResult {
	const ctx = ledgerContext(snapshot, now);
	if (!isLedgerColumnKey(ctx, request.toDay)) return refused("That day isn't on the ledger.");
	const target = request.toDay;
	const row = snapshot.ledger.entries.find((e) => e.id === request.entryId);
	if (row === undefined) return refused("That line isn't on the ledger any more.");
	const entryDay = ledgerColumn(ctx, columnKeyOf(row.date, ctx.range.rules));
	const entry = entryDay.entries.find((e) => e.id === request.entryId);
	if (entry === undefined) return refused("That line isn't on the ledger any more.");
	if (!Number.isInteger(request.position) || request.position < 1)
		return refused("That place isn't in the day.");
	if (entryDay.key === target) {
		if (!ledgerCanReorder(entry)) return refused("That line can't be put in a place.");
		if (request.position > entryDay.entries.length) return refused("That place isn't in the day.");
		const order = ledgerOrderTo(entryDay, request.entryId, request.position);
		return order.ok ? { ok: true, kind: "order", day: target, order } : { ok: false, kind: "same" };
	}
	const day = ledgerColumn(ctx, target);
	if (request.position > day.entries.length + 1) return refused("That place isn't in the day.");
	const toDate = day.add.defaultDate;
	const asked: LedgerMoveRequest = { entryId: request.entryId, toDate };
	const move = ledgerMoveCheck(snapshot, asked, now);
	if (!move.ok) return move;
	return { ok: true, kind: "move", day: target, position: request.position, move };
}
