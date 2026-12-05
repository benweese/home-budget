/**
 * Rearranging the dashboard's cards (MR-120): which cards move, how a saved order is applied to the fixed layout, and the
 * move itself (one place up or down, or onto another card), with the words for each. Pure. The order is kept per person
 * (the Worker stores it on the person, the page only reads and writes it), so Gomez's dashboard and Morticia's can differ.
 *
 * The fixed layout (`dashboardLayout`) stays the truth about what exists and for whom. A saved order only decides where the
 * movable cards sit among the slots they already take: the reserved spots (the hidden flags, Ask Bob) and the "needs a note"
 * entry (which draws nothing of its own) keep their own places, an id the app no longer knows is dropped, and a card that
 * isn't in the saved order (a new one) goes after the card it follows in the fixed layout.
 */

import { dashboardLayout, type DashboardWidget, type DashboardWidgetId } from "./dashboard.ts";

/** The cards a person can move, in the fixed layout's order, with the name each is called when it is moved. */
export const MOVABLE_WIDGETS = [
	{ id: "verdict", title: "Verdict" },
	{ id: "job-health", title: "Bank status" },
	{ id: "tiles", title: "At a glance" },
	{ id: "savings", title: "Savings" },
	{ id: "owed-to-family", title: "Owed to family" },
	{ id: "chart", title: "Balance chart" },
	{ id: "envelopes", title: "Envelopes this week" },
	{ id: "add-charge", title: "Add a charge" },
] as const satisfies readonly { readonly id: DashboardWidgetId; readonly title: string }[];

export type MovableWidgetId = (typeof MOVABLE_WIDGETS)[number]["id"];

const MOVABLE_IDS: readonly string[] = MOVABLE_WIDGETS.map((w) => w.id);

/** Whether an id is a card that can be moved. */
export const isMovableWidget = (id: string): id is MovableWidgetId => MOVABLE_IDS.includes(id);

/** The name a card goes by when it is moved ("Savings"); the id itself for one that doesn't move. */
export const widgetTitle = (id: DashboardWidgetId): string =>
	MOVABLE_WIDGETS.find((w) => w.id === id)?.title ?? id;

/**
 * What a stored order says, whatever was stored: only known movable ids, each once, in the order stored. Anything else
 * (not a list, an unknown id, a repeat) is left out, so a bad value is an empty order rather than an error.
 */
export function cleanDashboardOrder(stored: unknown): MovableWidgetId[] {
	if (!Array.isArray(stored)) return [];
	const seen = new Set<string>();
	const out: MovableWidgetId[] = [];
	const list: readonly unknown[] = stored;
	for (const id of list) {
		if (typeof id === "string" && isMovableWidget(id) && !seen.has(id)) {
			seen.add(id);
			out.push(id);
		}
	}
	return out;
}

/** The movable ids in the order they should sit: the saved ones first as saved, the rest each after its predecessor. */
function arrangedIds(base: readonly MovableWidgetId[], saved: readonly MovableWidgetId[]): MovableWidgetId[] {
	const out = saved.filter((id) => base.includes(id));
	base.forEach((id, i) => {
		if (out.includes(id)) return;
		// The nearest card before it in the fixed layout is already placed (they are handled in order).
		const before = base.slice(0, i).findLast((b) => out.includes(b));
		out.splice(before === undefined ? 0 : out.indexOf(before) + 1, 0, id);
	});
	return out;
}

/** The layout with the movable cards put in the slots they take, in this order (the rest stay where they are). */
function withOrder(layout: readonly DashboardWidget[], order: readonly MovableWidgetId[]): DashboardWidget[] {
	const slots = layout.flatMap((w, i) => (isMovableWidget(w.id) ? [i] : []));
	return layout.map((w, i) => {
		const id = order.at(slots.indexOf(i));
		return slots.includes(i) ? (layout.find((m) => m.id === id) ?? w) : w;
	});
}

/** The movable cards of a layout, in the order they sit. */
export const movableOrder = (layout: readonly DashboardWidget[]): MovableWidgetId[] =>
	layout.flatMap((w) => (isMovableWidget(w.id) ? [w.id] : []));

/** The layout with a saved order applied: movable cards fill the movable slots in that order; everything else stays put. */
export function arrangeLayout(
	layout: readonly DashboardWidget[],
	stored: unknown,
): readonly DashboardWidget[] {
	return withOrder(layout, arrangedIds(movableOrder(layout), cleanDashboardOrder(stored)));
}

/** The dashboard's layout for a role with a person's saved order applied. */
export const dashboardLayoutFor = (role: "admin" | "member", stored: unknown): readonly DashboardWidget[] =>
	arrangeLayout(dashboardLayout(role), stored);

/** Whether two orders are the same. */
export const sameOrder = (a: readonly string[], b: readonly string[]): boolean =>
	a.length === b.length && a.every((id, i) => id === b.at(i));

/** Whether a layout is in the app's own order. */
export const isUsualOrder = (role: "admin" | "member", layout: readonly DashboardWidget[]): boolean =>
	sameOrder(movableOrder(layout), movableOrder(dashboardLayout(role)));

/**
 * The cards a person sees now: all of them on a wide screen, and without the desktop-only ones on a phone. Moving one place
 * means one place among these (a card that isn't drawn would make the press look like it did nothing).
 */
const seenCards = (layout: readonly DashboardWidget[], wide: boolean): MovableWidgetId[] =>
	layout.flatMap((w) => (isMovableWidget(w.id) && w.shown && (wide || w.mobile) ? [w.id] : []));

/** Where a card sits among the cards seen: "3 of 7". */
export function widgetPlace(
	layout: readonly DashboardWidget[],
	id: DashboardWidgetId,
	wide: boolean,
): { readonly position: number; readonly total: number; readonly words: string } | undefined {
	const seen = seenCards(layout, wide);
	const at = seen.findIndex((s) => s === id);
	if (at === -1) return undefined;
	return { position: at + 1, total: seen.length, words: `${String(at + 1)} of ${String(seen.length)}` };
}

export type WidgetMove =
	| { readonly ok: true; readonly order: MovableWidgetId[]; readonly words: string }
	| { readonly ok: false; readonly kind: "same" }
	| { readonly ok: false; readonly kind: "end"; readonly words: string };

/** The movable ids with `id` taken out and put in the slot `to` held (the others shift along). */
function reorder(
	order: readonly MovableWidgetId[],
	id: MovableWidgetId,
	to: MovableWidgetId,
): MovableWidgetId[] {
	const rest = order.filter((o) => o !== id);
	const at = order.indexOf(to);
	rest.splice(at, 0, id);
	return rest;
}

/** What a move says once done: "Moved Savings up. It is now 3 of 7." */
const movedWords = (
	layout: readonly DashboardWidget[],
	order: readonly MovableWidgetId[],
	id: MovableWidgetId,
	how: string,
	wide: boolean,
): string => {
	const place = widgetPlace(withOrder(layout, order), id, wide);
	return `Moved ${widgetTitle(id)} ${how}.${place === undefined ? "" : ` It is now ${place.words}.`}`;
};

/** Moves a card one place up (-1) or down (1) among the cards seen. At either end it says so instead. */
export function moveWidgetStep(
	layout: readonly DashboardWidget[],
	id: MovableWidgetId,
	step: -1 | 1,
	wide: boolean,
): WidgetMove {
	const seen = seenCards(layout, wide);
	const at = seen.indexOf(id);
	// A card that isn't drawn has no place to move from.
	if (at === -1) return { ok: false, kind: "same" };
	const neighbour = seen.at(at + step);
	if (at + step < 0 || neighbour === undefined) {
		return {
			ok: false,
			kind: "end",
			words: `${widgetTitle(id)} is already ${step < 0 ? "first" : "last"}.`,
		};
	}
	const order = reorder(movableOrder(layout), id, neighbour);
	return { ok: true, order, words: movedWords(layout, order, id, step < 0 ? "up" : "down", wide) };
}

/** Moves a card onto another card's place (a drop): it takes that place and the cards between shift along. */
export function moveWidgetOnto(
	layout: readonly DashboardWidget[],
	id: MovableWidgetId,
	onto: MovableWidgetId,
	wide: boolean,
): WidgetMove {
	const seen = seenCards(layout, wide);
	if (id === onto || !seen.includes(id) || !seen.includes(onto)) return { ok: false, kind: "same" };
	const order = reorder(movableOrder(layout), id, onto);
	const how = seen.indexOf(id) > seen.indexOf(onto) ? "up" : "down";
	return { ok: true, order, words: movedWords(layout, order, id, how, wide) };
}

/** What the Arrange controls say, in the words the page uses. */
export const ARRANGE_WORDS = {
	open: "Rearrange the cards",
	on: "Rearranging. Each card now has a bar with Move up and Move down buttons.",
	done: "Done rearranging",
	reset: "Back to the usual order",
	resetDone: "Back in the usual order.",
	hint: "Drag a card by its bar to another place, or use its Move up and Move down buttons (Shift with the up or down arrow on a button does the same). Each move is saved for you only.",
	saveFailed: "Couldn't reach the server, so that wasn't saved. Try again.",
} as const;
