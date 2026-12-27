/**
 * The dashboard's widgets as the page draws them. A wide screen is a CSS grid of three columns (five from 90rem of page): each card sits at the
 * column, row, width and height of its layout entry (`--dash-col` and friends, set through the CSSOM, which the app's CSP
 * allows), and a row grows with its words, so nothing is ever clipped. A phone is one column in the layout's order.
 * No script positions anything here; the grid library is only loaded while editing (`EditGrid`).
 */

import {
	isMovableWidget,
	type DashboardHome,
	type DashboardMode,
	type DashboardWidget,
} from "@home-budget/core";
import type { ComponentChild } from "preact";
import type { DashboardController } from "./dashboard-controller.ts";
import { cardBody } from "./widgets.tsx";

/** What the page may put around a card: a phone's edit bar above it, or the wide editor's frame in place of it. */
export interface CardDress {
	/** Drawn above the card's content, inside its cell. */
	readonly above?: (widget: DashboardWidget) => ComponentChild;
	/** Drawn where a card the person just hid was (a phone's Undo line); nothing is drawn for a hidden card without it. */
	readonly hiddenSlot?: (widget: DashboardWidget) => ComponentChild;
	/** Drawn instead of the card's content (the content is passed in). */
	readonly wrap?: (widget: DashboardWidget, body: ComponentChild) => ComponentChild;
}

/** The dashboard's cards in the person's saved layout: every view but the wide screen's editor. */
export function ViewGrid({
	layout,
	mode,
	home,
	ctrl,
	dress = {},
}: {
	layout: readonly DashboardWidget[];
	mode: DashboardMode;
	home: DashboardHome;
	ctrl: DashboardController | undefined;
	dress?: CardDress;
}) {
	const wide = mode === "wide";
	const loose: ComponentChild[] = [];
	const cells: ComponentChild[] = [];
	for (const widget of layout) {
		// The reserved spots (the hidden flags, Ask Bob) keep their place as an empty `hidden` element: no landmark, no name,
		// not focusable, not announced. A card the person hid isn't in the page at all.
		if (!widget.shown) {
			cells.push(<div key={widget.id} hidden data-reserved={widget.id} />);
			continue;
		}
		if (widget.hidden) {
			const slot = dress.hiddenSlot?.(widget);
			if (slot !== undefined && slot !== null) {
				cells.push(
					<div key={widget.id} class="dash-w dash-w--note" data-dash-note={widget.id}>
						{slot}
					</div>,
				);
			}
			continue;
		}
		const body = cardBody(widget, layout, home, ctrl);
		if (body === null) continue;
		const inner = dress.wrap === undefined ? body : dress.wrap(widget, body);
		const cls = `dash-w dash-w--${widget.id}${dress.above === undefined ? "" : " dash-w--arranging"}`;
		if (wide && !isMovableWidget(widget.id)) {
			// A line that belongs to no widget (the note about payments that need one, when the bank card is hidden).
			loose.push(
				<div key={widget.id} class="dash-w dash-w--loose">
					{inner}
				</div>,
			);
			continue;
		}
		cells.push(
			<div
				key={widget.id}
				class={cls}
				data-dash-id={widget.id}
				style={
					wide
						? {
								"--dash-col": String(widget.x + 1),
								"--dash-span": String(widget.span),
								"--dash-row": String(widget.y + 1),
								"--dash-rows": String(widget.h),
							}
						: undefined
				}
			>
				{dress.above?.(widget)}
				{inner}
			</div>,
		);
	}
	return (
		<>
			{loose}
			<div class="dash-grid-widgets" data-mode={mode} data-columns={wide ? home.columns : 1}>
				{cells}
			</div>
		</>
	);
}
