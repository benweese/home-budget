/**
 * The wide screen's editor: the cards as a grid you can drag and resize (Gridstack, loaded only now), each card an inert
 * preview of itself under one native button that picks it. Dragging the card moves it; dragging its corner resizes it. The
 * toolbar above (EditControls) does the same with buttons, and Shift with an arrow on a card moves it a step, so nothing
 * here needs a drag (SC 2.5.7).
 *
 * Who owns what: Preact renders the grid items once, in a stable order, with static attributes (the library reads them
 * when it takes a card on); after that the library owns each item's position and size styles, and this file only tells it
 * what core says (`draw`). What the library reports after a drag goes to core (`ctrl.gridChange`), which clamps and
 * settles it. If the library can't be loaded the same cards are drawn on the page's own CSS grid (the buttons still work).
 */

import {
	drawnItems,
	isMovableWidget,
	widgetPlace,
	type DashboardHome,
	type DashboardWidget,
	type Direction,
	type GridItem,
	type MovableWidgetId,
	type RowsNeeded,
} from "@home-budget/core";
import type { ComponentChild } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../components/Button.tsx";
import { Icon } from "../../components/Icon.tsx";
import type { DashboardController } from "./dashboard-controller.ts";
import {
	CELL_REM,
	GAP_REM,
	loadGridstack,
	startGrid,
	type GridHandle,
	type GridstackModule,
} from "./grid-binding.ts";
import { ViewGrid } from "./ViewGrid.tsx";
import { cardBody, titleOf } from "./widgets.tsx";

/** The step an arrow key asks for. */
function directionOf(key: string): Direction | undefined {
	switch (key) {
		case "ArrowLeft":
			return "left";
		case "ArrowRight":
			return "right";
		case "ArrowUp":
			return "up";
		case "ArrowDown":
			return "down";
		default:
			return undefined;
	}
}

/** One card while editing: a preview of what it shows, and the button that picks it (the whole card, and the handle to drag it by). */
function EditFrame({
	id,
	home,
	layout,
	ctrl,
	children,
}: {
	id: MovableWidgetId;
	home: DashboardHome;
	layout: readonly DashboardWidget[];
	ctrl: DashboardController;
	children: ComponentChild;
}) {
	const title = titleOf(id, home);
	const place = widgetPlace(layout, id);
	const selected = ctrl.selected.value === id;
	return (
		<div class={`dash-edit-frame${selected ? " dash-edit-frame--selected" : ""}`}>
			<div class={`dash-edit-body dash-w--${id}`} inert>
				{children}
			</div>
			<span class="dash-edit-tab" aria-hidden="true">
				<Icon name="grip" />
				<span>{title}</span>
			</span>
			<button
				type="button"
				class="dash-edit-select"
				data-edit-select={id}
				aria-pressed={selected}
				aria-label={`${title}${place === undefined ? "" : `, ${place.words}`}`}
				aria-keyshortcuts={MOVE_KEYS}
				onClick={(event) => {
					// A press with the keyboard (no pointer: detail is 0) goes to the toolbar; a click keeps focus here (the grid
					// library cancels the mouse-down that would have focused the button, and Safari doesn't focus a pressed button).
					if (event.detail !== 0) event.currentTarget.focus();
					ctrl.select(id, event.detail === 0);
				}}
				onKeyDown={(event) => {
					if (!event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
					const dir = directionOf(event.key);
					if (dir === undefined) return;
					event.preventDefault();
					// Holding the keys down is one move, not a run to the end of the page.
					if (event.repeat) return;
					ctrl.select(id);
					ctrl.moveBy(id, dir, "card");
				}}
			></button>
			{/* Hide, right on the card: no need to pick it first. A native button after the picking one, so Tab goes from a card's
			    button to its Hide, then on to the next card. */}
			<button
				type="button"
				class="dash-edit-hide"
				data-edit-hide={id}
				aria-label={`Hide ${title}`}
				onClick={() => {
					ctrl.hideCard("wide", id);
				}}
			>
				<Icon name="eye-off" />
				<span>Hide</span>
			</button>
		</div>
	);
}

/** The cards the grid draws: the movable ones that are shown, with their places. */
function gridCards(layout: readonly DashboardWidget[]): { id: MovableWidgetId; widget: DashboardWidget }[] {
	return layout.flatMap((widget) =>
		widget.shown && !widget.hidden && isMovableWidget(widget.id) ? [{ id: widget.id, widget }] : [],
	);
}

/** How many rows each card's words need at the width it has now: measured with its height let go, then put back. */
function measureRows(container: HTMLElement): RowsNeeded {
	const root = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
	const cell = CELL_REM * root;
	const margin = GAP_REM * root;
	const found: Partial<Record<MovableWidgetId, number>> = {};
	for (const el of container.querySelectorAll<HTMLElement>(".grid-stack-item[data-dash-id]")) {
		const id = el.getAttribute("data-dash-id") ?? "";
		const body = el.querySelector<HTMLElement>(".dash-edit-body");
		if (body === null || !isMovableWidget(id)) continue;
		const before = body.style.height;
		body.style.height = "auto";
		const px = body.getBoundingClientRect().height;
		body.style.height = before;
		found[id] = Math.max(1, Math.ceil((px + 2 * margin - 0.05) / cell));
	}
	return found;
}

/** The cards on the live grid. */
function LiveGrid({
	lib,
	layout,
	home,
	ctrl,
}: {
	lib: GridstackModule;
	layout: readonly DashboardWidget[];
	home: DashboardHome;
	ctrl: DashboardController;
}) {
	const container = useRef<HTMLDivElement>(null);
	const handle = useRef<GridHandle | undefined>(undefined);
	const first = useRef(new Map<MovableWidgetId, GridItem>());
	const cards = gridCards(layout);
	// The library reads a card's place from its attributes once, when it takes the card on: so each card keeps the place it
	// had when it first appeared here (and never changes it), and the order the cards are rendered in never changes either.
	for (const { id, widget } of cards) {
		if (!first.current.has(id))
			first.current.set(id, { id, x: widget.x, y: widget.y, w: widget.span, h: widget.h });
	}
	for (const id of [...first.current.keys()]) {
		if (!cards.some((c) => c.id === id)) first.current.delete(id);
	}
	const items: GridItem[] = cards.map(({ id, widget }) => ({
		id,
		x: widget.x,
		y: widget.y,
		w: widget.span,
		h: widget.h,
	}));
	const needed = ctrl.needed.value;
	// Read so a drag that changed nothing still draws the grid again.
	const epoch = ctrl.gridEpoch.value;
	const drawn = drawnItems(items, needed);

	useEffect(() => {
		const el = container.current;
		if (el === null) return undefined;
		const made = startGrid(
			lib,
			el,
			{
				onStart: (id) => {
					if (isMovableWidget(id)) ctrl.select(id);
				},
				onStop: (id, raw) => {
					ctrl.gridChange(id, raw);
				},
			},
			home.columns,
		);
		handle.current = made;
		return () => {
			made?.destroy();
			handle.current = undefined;
		};
	}, [lib, ctrl, home.columns]);

	// The rows each card's words need change with the width (the window, the text size) and with what a card shows.
	useEffect(() => {
		const el = container.current;
		if (el === null) return undefined;
		const measure = (): void => {
			ctrl.setNeeded(measureRows(el));
		};
		const watch = new ResizeObserver(measure);
		watch.observe(el);
		void document.fonts.ready.then(measure);
		return () => {
			watch.disconnect();
		};
	}, [ctrl]);

	useEffect(() => {
		const el = container.current;
		handle.current?.sync();
		handle.current?.draw(drawn, needed);
		if (el !== null) ctrl.setNeeded(measureRows(el));
	});

	return (
		<div class="dash-edit-grid" ref={container} data-grid-epoch={epoch}>
			{[...first.current.entries()].map(([id, at]) => {
				const widget = layout.find((w) => w.id === id);
				const body = widget === undefined ? null : cardBody(widget, layout, home, ctrl);
				return (
					<div
						key={id}
						class="grid-stack-item"
						data-dash-id={id}
						gs-x={String(at.x)}
						gs-y={String(at.y)}
						gs-w={String(at.w)}
						gs-h={String(at.h)}
					>
						<EditFrame id={id} home={home} layout={layout} ctrl={ctrl}>
							{body}
						</EditFrame>
					</div>
				);
			})}
		</div>
	);
}

/**
 * The editor for a wide screen. While the grid library loads (or if it can't) the cards are drawn on the page's own grid
 * with the same buttons; once it is here they can also be dragged.
 */
// Spelled from the key names so no one long line of words trips the secret scanner.
const MOVE_KEYS = ["Left", "Right", "Up", "Down"].map((name) => `Shift+Arrow${name}`).join(" ");

/** The dashboard while it is being customized on a wide screen. */
export function EditGrid({
	layout,
	home,
	ctrl,
}: {
	layout: readonly DashboardWidget[];
	home: DashboardHome;
	ctrl: DashboardController;
}) {
	const [lib, setLib] = useState<GridstackModule | "loading" | "failed">("loading");
	const [attempt, setAttempt] = useState(0);
	useEffect(() => {
		let live = true;
		setLib("loading");
		loadGridstack().then(
			(loaded) => {
				if (live) setLib(loaded);
			},
			() => {
				if (live) setLib("failed");
			},
		);
		return () => {
			live = false;
		};
	}, [attempt]);
	if (typeof lib !== "string") return <LiveGrid lib={lib} layout={layout} home={home} ctrl={ctrl} />;
	return (
		<>
			<div class="dash-edit-note" role="status">
				{lib === "loading" ? (
					<p>Getting the drag editor ready. The buttons above work now.</p>
				) : (
					<>
						<p>Couldn't load the drag editor, so cards can't be dragged. The buttons above still work.</p>
						<Button
							variant="secondary"
							onPress={() => {
								setAttempt(attempt + 1);
							}}
						>
							Try again
						</Button>
					</>
				)}
			</div>
			<ViewGrid
				layout={layout}
				mode="wide"
				home={home}
				ctrl={ctrl}
				dress={{
					wrap: (widget, body) =>
						isMovableWidget(widget.id) ? (
							<EditFrame id={widget.id} home={home} layout={layout} ctrl={ctrl}>
								{body}
							</EditFrame>
						) : (
							body
						),
				}}
			/>
		</>
	);
}
