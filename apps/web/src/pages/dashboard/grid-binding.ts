/**
 * The one place the app touches the Gridstack library (ADR 0028). The library is loaded only when someone presses "Edit
 * dashboard" on a wide screen (`loadGridstack`, a dynamic import, so it is its own file in the build and the demo and the
 * app pay for it only then). It moves and sizes the cards by drag; it never decides what a layout is. Everything it
 * reports goes to core (`applyGridChange`), which clamps and settles it, and the page draws the grid from core's answer.
 *
 * What Gridstack writes to the page, and why none of it needs `unsafe-inline` styles: positions and sizes are CSS custom
 * properties and `left`/`top`/`width`/`height` set through the CSSOM (`element.style`), which the app's CSP allows; it
 * adds classes and `gs-*` attributes; it never inserts a `<style>` element (the stylesheet that positions the items is
 * the app's own, `.dash-edit-grid` in dashboard.css, not the library's gridstack.css, which has data: images, keyframe
 * animations and print rules this page doesn't want).
 */

import type { GridItem } from "@home-budget/core";
import type { GridItemHTMLElement, GridStack } from "gridstack";

/** The drag-and-resize library, as it arrives from its lazy import. */
export type GridstackModule = typeof import("gridstack");

let loading: Promise<GridstackModule> | undefined;

/** Loads the library once (a failure is not remembered, so Try again can load it again). */
export function loadGridstack(): Promise<GridstackModule> {
	loading ??= import("gridstack").catch((error: unknown) => {
		loading = undefined;
		throw error;
	});
	return loading;
}

/** One cell's height and the gap around a card, in rem, as the stylesheet draws them (`--dash-row`, `--dash-gap`). */
export const CELL_REM = 2;
/** The space between dashboard cards, matching the stylesheet. */
export const GAP_REM = 0.5;

/** What the page hears back from the grid. */
export interface GridEvents {
	/** A drag or a resize of this card began. */
	readonly onStart: (id: string) => void;
	/** It ended: every card as the grid has it now (untrusted: core reads it). */
	readonly onStop: (id: string, raw: readonly unknown[]) => void;
}

/** How the dashboard editor drives a running grid. */
export interface GridHandle {
	/** Starts managing the card elements Preact has added since, and lets go of the ones it removed. */
	readonly sync: () => void;
	/** Draws exactly these places and sizes (core's answer, already as tall as each card's words need). `minRows` keeps a card from being dragged shorter than its words. */
	readonly draw: (items: readonly GridItem[], minRows: Readonly<Record<string, number | undefined>>) => void;
	/** The cards as the grid has them (for a test; the page never trusts it). */
	readonly nodes: () => { id: string; x: number; y: number; w: number; h: number }[];
	readonly destroy: () => void;
}

const idOf = (el: HTMLElement): string => el.getAttribute("data-dash-id") ?? "";

/** Reads one card's place off the grid's node. */
function rawOf(
	el: GridItemHTMLElement,
): { id: string; x: number; y: number; w: number; h: number } | undefined {
	const node = el.gridstackNode;
	if (node === undefined) return undefined;
	return { id: idOf(el), x: node.x ?? 0, y: node.y ?? 0, w: node.w ?? 1, h: node.h ?? 1 };
}

/** Starts the grid on a container whose cards (`.grid-stack-item[data-dash-id]`) Preact has rendered. */
export function startGrid(
	lib: GridstackModule,
	container: HTMLElement,
	events: GridEvents,
	columns: number,
): GridHandle | undefined {
	let drawing = false;
	/** A drag or a resize is going on: the grid owns the cards' places until it ends, so nothing is drawn over it. */
	let gesture = false;
	const grid: GridStack | null = lib.GridStack.init(
		{
			column: columns,
			// Gravity: a card rises while the cell above it is free, like core's `settle`.
			mode: "top",
			cellHeight: `${String(CELL_REM)}rem`,
			margin: `${String(GAP_REM)}rem`,
			// No animation anywhere (the page's rule), so a move is one frame and nothing can be mid-way for a screen reader.
			animate: false,
			// The whole card is the handle (a button over it picks the card); the button's own presses stay presses.
			handle: ".dash-edit-select",
			draggable: { handle: ".dash-edit-select", cancel: "", scroll: true },
			resizable: { handles: "se", autoHide: false },
			alwaysShowResizeHandle: true,
			acceptWidgets: false,
			// The page's own stylesheet places a phone's cards; the grid is only ever started on a wide screen.
			columnOpts: { columnMax: columns },
		},
		container,
	);
	if (grid === null) return undefined;
	const finish = (el: HTMLElement): void => {
		// The grid has finished its own layout work by the end of this turn (it settles and then reports).
		queueMicrotask(() => {
			gesture = false;
			if (drawing) return;
			const raw = grid.engine.nodes.flatMap((n) => {
				const found = n.el === undefined ? undefined : rawOf(n.el);
				return found === undefined ? [] : [found];
			});
			events.onStop(idOf(el), raw);
		});
	};
	grid.on("dragstart", (_event, el) => {
		gesture = true;
		events.onStart(idOf(el));
	});
	grid.on("resizestart", (_event, el) => {
		gesture = true;
		events.onStart(idOf(el));
	});
	grid.on("dragstop", (_event, el) => {
		finish(el);
	});
	grid.on("resizestop", (_event, el) => {
		finish(el);
	});
	return {
		sync: () => {
			for (const node of [...grid.engine.nodes]) {
				if (node.el !== undefined && !container.contains(node.el)) grid.removeWidget(node.el, false, false);
			}
			for (const el of container.querySelectorAll<GridItemHTMLElement>(".grid-stack-item[data-dash-id]")) {
				if (el.gridstackNode === undefined) grid.makeWidget(el);
			}
		},
		draw: (items, minRows) => {
			if (gesture) return;
			drawing = true;
			try {
				grid.batchUpdate();
				for (const el of container.querySelectorAll<GridItemHTMLElement>(".grid-stack-item[data-dash-id]")) {
					const item = items.find((i) => i.id === idOf(el));
					const node = el.gridstackNode;
					if (item === undefined || node === undefined) continue;
					const minH = Math.max(1, minRows[item.id] ?? 1);
					if (
						node.x !== item.x ||
						node.y !== item.y ||
						node.w !== item.w ||
						node.h !== item.h ||
						node.minH !== minH
					) {
						grid.update(el, { x: item.x, y: item.y, w: item.w, h: item.h, minH });
					}
				}
				grid.batchUpdate(false);
			} finally {
				drawing = false;
			}
		},
		nodes: () =>
			grid.engine.nodes.flatMap((n) => {
				const found = n.el === undefined ? undefined : rawOf(n.el);
				return found === undefined ? [] : [found];
			}),
		destroy: () => {
			// `false`: the elements are Preact's, and it removes them.
			grid.destroy(false);
		},
	};
}
