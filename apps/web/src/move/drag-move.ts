/**
 * Moving one thing to another place by hand, in two ways that do the same: drag it there with a mouse (or a finger where the
 * browser lets one drag), or select it and press Shift with the left or right arrow. Nothing here knows what a "thing" or a
 * "place" is: both are ids, so the Ledger's transactions and days use it today and the dashboard's cards can use it later.
 *
 * It is only a pointer shortcut. Every move this makes is also possible without dragging (WCAG 2.2 SC 2.5.7): the keys, and
 * on the Ledger the edit form's day field. The page decides what a drop does and what it says; this file holds the state of
 * the drag (what is held, what it is over) and the attributes that make an element a handle or a place.
 */

import { signal, type Signal } from "@preact/signals";

/** The drag's data type, so a file or some text dragged in from elsewhere is never taken for a move. */
export const MOVE_TYPE = "application/x-budget-bob-move";

/** The slice of a drag's data store this needs (the real `DataTransfer` fits). */
export interface DragData {
	setData(type: string, value: string): void;
	effectAllowed: string;
	dropEffect: string;
}

/** The slice of a drag event this needs (the real `DragEvent` fits). */
export interface DragLike {
	readonly dataTransfer: DragData | null;
	preventDefault(): void;
}

/** What is held and what it is over: ids, or none. */
export interface DragState {
	readonly dragging: Signal<string | undefined>;
	readonly over: Signal<string | undefined>;
}

export const createDragState = (): DragState => ({
	dragging: signal<string | undefined>(undefined),
	over: signal<string | undefined>(undefined),
});

export interface HandleProps {
	readonly draggable: boolean;
	readonly onDragStart: (event: DragLike) => void;
	readonly onDragEnd: () => void;
}

/**
 * The attributes for a thing that can be picked up. `enabled` false leaves it undraggable (a locked one, or no moves right
 * now). Starting the drag holds its id; ending it, dropped or not, lets go.
 */
export function handleProps(state: DragState, id: string, enabled: boolean): HandleProps {
	return {
		draggable: enabled,
		onDragStart: (event) => {
			if (!enabled || event.dataTransfer === null) return;
			// Firefox starts no drag without data; the type keeps strangers out.
			event.dataTransfer.setData(MOVE_TYPE, id);
			event.dataTransfer.effectAllowed = "move";
			state.dragging.value = id;
		},
		onDragEnd: () => {
			state.dragging.value = undefined;
			state.over.value = undefined;
		},
	};
}

export interface PlaceProps {
	readonly onDragOver: (event: DragLike) => void;
	readonly onDragLeave: () => void;
	readonly onDrop: (event: DragLike) => void;
}

/**
 * The attributes for a place that takes a held thing. `accepts` is asked while it hovers (no drop sign over a place that
 * would refuse); `onDrop` gets the id of what was dropped, and the real checks run there.
 */
export function placeProps(
	state: DragState,
	placeId: string,
	accepts: (heldId: string) => boolean,
	onDrop: (heldId: string, placeId: string) => void,
): PlaceProps {
	return {
		onDragOver: (event) => {
			const held = state.dragging.value;
			if (held === undefined || !accepts(held)) {
				if (state.over.value === placeId) state.over.value = undefined;
				return;
			}
			// Cancelling the event is what makes this a drop target.
			event.preventDefault();
			if (event.dataTransfer !== null) event.dataTransfer.dropEffect = "move";
			state.over.value = placeId;
		},
		onDragLeave: () => {
			if (state.over.value === placeId) state.over.value = undefined;
		},
		onDrop: (event) => {
			const held = state.dragging.value;
			state.dragging.value = undefined;
			state.over.value = undefined;
			if (held === undefined || !accepts(held)) return;
			event.preventDefault();
			onDrop(held, placeId);
		},
	};
}

/**
 * Which way a key press asks to move: Shift and the left arrow is back (-1), Shift and the right arrow forward (1). For
 * things laid out in a column (`vertical`) it is the up arrow for back and the down arrow for forward.
 */
export function stepOfKey(
	event: {
		readonly key: string;
		readonly shiftKey: boolean;
		readonly altKey: boolean;
		readonly ctrlKey: boolean;
		readonly metaKey: boolean;
	},
	axis: "horizontal" | "vertical" = "horizontal",
): -1 | 1 | undefined {
	if (!event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return undefined;
	const [back, forward] = axis === "horizontal" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
	if (event.key === back) return -1;
	if (event.key === forward) return 1;
	return undefined;
}

/** The place `step` along from `from` in an ordered list of places, or none past either end (or when `from` isn't there). */
export function neighbour<T>(places: readonly T[], from: T, step: -1 | 1): T | undefined {
	const at = places.indexOf(from);
	const to = at + step;
	return at === -1 || to < 0 ? undefined : places.at(to);
}
