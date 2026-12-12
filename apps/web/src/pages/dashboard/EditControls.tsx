/**
 * The controls of "Edit dashboard": the switch row, the toolbar that acts on the selected card (a wide screen), the bar a
 * card gets on a phone, and the list of hidden widgets. Every move, resize, hide and add that can be done by dragging on
 * the wide grid can be done by one of these buttons or selects (SC 2.5.7, a single pointer alternative to dragging), and
 * each says what it did in the status line (`role="status"`).
 */

import {
	ARRANGE_WORDS,
	editingWords,
	hiddenCards,
	maxSpanOf,
	minSpanOf,
	rowsOf,
	spansOf,
	spanWords,
	widgetPlace,
	type Direction,
	type DashboardHome,
	type DashboardMode,
	type DashboardWidget,
	type MovableWidgetId,
	type WidgetSpan,
} from "@home-budget/core";
import { useId } from "preact/hooks";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { Button } from "../../components/Button.tsx";
import { Icon } from "../../components/Icon.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { stepOfKey } from "../../move/drag-move.ts";
import type { DashboardController } from "./dashboard-controller.ts";
import { WIDGET_VIEWS, titleOf } from "./widgets.tsx";

/** The switch into and out of editing, the way back to the usual layout, which layout this is, and what the last edit said. */
export function ArrangeBar({
	home,
	mode,
	ctrl,
}: {
	home: DashboardHome;
	mode: DashboardMode;
	ctrl: DashboardController;
}) {
	const arranging = ctrl.arranging.value;
	const undo = ctrl.undoable.value;
	return (
		<div class="dash-arrange">
			<div class="dash-arrange-buttons">
				<Button
					variant="secondary"
					onPress={() => {
						ctrl.toggleArranging(mode);
					}}
				>
					{arranging ? ARRANGE_WORDS.done : ARRANGE_WORDS.open}
				</Button>
				{arranging && (
					<Button
						variant="secondary"
						onPress={() => {
							ctrl.resetLayout(mode);
						}}
						{...(home.customized[mode] ? {} : { unavailableReason: "Already the usual layout." })}
					>
						{ARRANGE_WORDS.reset}
					</Button>
				)}
			</div>
			<div class="dash-arrange-line">
				<p class="dash-arrange-say" role="status">
					{ctrl.arrangeSay.value}
				</p>
				{arranging && ctrl.failed.value?.mode === mode && (
					<Button variant="secondary" onPress={ctrl.retrySave}>
						{ARRANGE_WORDS.tryAgain}
					</Button>
				)}
				{arranging && mode === "wide" && undo !== undefined && undo.mode === mode && (
					<Button
						variant="secondary"
						label={`${ARRANGE_WORDS.undo} hiding ${undo.title}`}
						onPress={ctrl.undoHide}
					>
						{ARRANGE_WORDS.undo}
					</Button>
				)}
			</div>
			{arranging && (
				<details class="dash-arrange-help">
					<summary>How editing works</summary>
					<p class="dash-arrange-hint">{editingWords(mode, home.columns)}</p>
					<p class="dash-arrange-hint">{ARRANGE_WORDS.hint[mode]}</p>
				</details>
			)}
		</div>
	);
}

/**
 * The line that takes a hidden card's place on a phone: what happened and Undo, right where the card was, so nothing is a scroll
 * away. Focus lands on Undo after a Hide (the card, and the Hide button that had focus, are gone). It goes with the next edit.
 */
export function UndoNotice({ title, ctrl }: { title: string; ctrl: DashboardController }) {
	return (
		<div class="dash-undo-note">
			<p>{`${title} is hidden.`}</p>
			<Button variant="secondary" label={`${ARRANGE_WORDS.undo} hiding ${title}`} onPress={ctrl.undoHide}>
				{ARRANGE_WORDS.undo}
			</Button>
		</div>
	);
}

/** The cards the person hid, each with an Add button that puts it back (the first free place on a wide screen, the end of a phone's list). */
export function HiddenCards({
	layout,
	home,
	mode,
	ctrl,
}: {
	layout: readonly DashboardWidget[];
	home: DashboardHome;
	mode: DashboardMode;
	ctrl: DashboardController;
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const hidden = hiddenCards(layout);
	return (
		<section class="card dash-hidden" aria-labelledby={labelledBy}>
			<h2 id={titleId}>Hidden cards</h2>
			{hidden.length === 0 ? (
				<p>No cards are hidden. Every card has its own Hide button.</p>
			) : (
				<ul class="dash-hidden-list">
					{hidden.map((card) => {
						const title = titleOf(card.id, home);
						return (
							<li key={card.id} data-hidden-card={card.id}>
								<span>{title}</span>
								<Button
									variant="secondary"
									label={`Add ${title}`}
									onPress={() => {
										ctrl.addCard(mode, card.id);
									}}
								>
									Add
								</Button>
							</li>
						);
					})}
				</ul>
			)}
		</section>
	);
}

/** What a widget shows, as controls (its tiles, its days): only some widgets have any. */
function Settings({
	id,
	widget,
	mode,
	ctrl,
	title,
}: {
	id: MovableWidgetId;
	widget: DashboardWidget;
	mode: DashboardMode;
	ctrl: DashboardController;
	title: string;
}) {
	const settings = WIDGET_VIEWS[id].settingsView;
	if (settings === undefined) return null;
	return (
		<details class="dash-settings">
			<summary>{`Settings, ${title}`}</summary>
			{settings({ id, widget, mode, ctrl })}
		</details>
	);
}

const MOVES: readonly {
	readonly dir: Direction;
	readonly word: string;
	readonly icon: "left" | "right" | "chevron-up" | "chevron-down";
}[] = [
	{ dir: "left", word: "Move left", icon: "left" },
	{ dir: "right", word: "Move right", icon: "right" },
	{ dir: "up", word: "Move up", icon: "chevron-up" },
	{ dir: "down", word: "Move down", icon: "chevron-down" },
];

/**
 * The buttons that do what dragging does, on the card that is selected: move a step in any direction, set its width and
 * its height, hide it. They are the same edits as the drag (core's `moveWidgetBy`, `setWidgetSpan`, `setWidgetRows`).
 */
export function EditToolbar({
	layout,
	home,
	ctrl,
}: {
	layout: readonly DashboardWidget[];
	home: DashboardHome;
	ctrl: DashboardController;
}) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	const selected = ctrl.selected.value;
	const widget =
		selected === undefined ? undefined : layout.find((w) => w.id === selected && w.shown && !w.hidden);
	if (selected === undefined || widget === undefined) {
		return (
			<section class="dash-toolbar" aria-labelledby={labelledBy}>
				<h2 id={headingId} tabIndex={-1} data-edit-toolbar-heading>
					Edit a card
				</h2>
				<p class="dash-toolbar-empty">Select a card to move, resize or hide it.</p>
			</section>
		);
	}
	const title = titleOf(selected, home);
	const place = widgetPlace(layout, selected);
	const rows = ctrl.rowsDrawn(selected) ?? widget.h;
	const spans = spansOf(selected, home.columns);
	const [minRows, maxRows] = [rowsOf(selected).min, rowsOf(selected).max];
	const least = Math.max(minRows, ctrl.needed.value[selected] ?? 0);
	return (
		<section class="dash-toolbar" aria-labelledby={labelledBy}>
			<div class="dash-toolbar-head">
				<h2 id={headingId} tabIndex={-1} data-edit-toolbar-heading>
					{`Selected: ${title}`}
				</h2>
				<p class="dash-toolbar-place">
					{`${place === undefined ? "" : `${place.words}. `}Column ${String(widget.x + 1)}, ${spanWords(widget.span)} wide, ${String(rows)} rows tall.`}
				</p>
			</div>
			<div class="dash-toolbar-controls">
				<div class="dash-toolbar-row" role="group" aria-label={`Move ${title}`}>
					{MOVES.map((move) => (
						<Button
							key={move.dir}
							variant="secondary"
							label={`${move.word}, ${title}`}
							onPress={() => {
								ctrl.moveBy(selected, move.dir);
							}}
						>
							<Icon name={move.icon} />
							{move.word}
						</Button>
					))}
				</div>
				<div class="dash-toolbar-row" role="group" aria-label={`Size of ${title}`}>
					<SelectField
						label={`Width of ${title}`}
						value={String(widget.span)}
						options={spans
							.filter(
								(span) =>
									span >= minSpanOf(selected, home.columns) && span <= maxSpanOf(selected, home.columns),
							)
							.map((span) => ({ value: String(span), label: spanWords(span) }))}
						onChange={(value) => {
							const span = spans.find((s) => String(s) === value);
							if (span !== undefined) ctrl.setSpan("wide", selected, span satisfies WidgetSpan);
						}}
					/>
					<Button
						variant="secondary"
						label={`Shorter, ${title}`}
						onPress={() => {
							ctrl.setRows(selected, rows - 1);
						}}
						{...(rows <= least ? { unavailableReason: `${title} is as short as it can be.` } : {})}
					>
						Shorter
					</Button>
					<Button
						variant="secondary"
						label={`Taller, ${title}`}
						onPress={() => {
							ctrl.setRows(selected, rows + 1);
						}}
						{...(rows >= maxRows ? { unavailableReason: `${title} is as tall as it can be.` } : {})}
					>
						Taller
					</Button>
				</div>
				<div class="dash-toolbar-row">
					<Button
						variant="secondary"
						label={`Hide ${title}`}
						onPress={() => {
							ctrl.hideCard("wide", selected);
						}}
					>
						Hide
					</Button>
				</div>
			</div>
			<Settings key={selected} id={selected} widget={widget} mode="wide" ctrl={ctrl} title={title} />
		</section>
	);
}

/**
 * A card on a phone while editing: a bar above it with its place ("3 of 7"), Move up, Move down and Hide (and its
 * settings). A phone has one column in reading order, so up and down is every move there is; Shift with the up or down
 * arrow on a button moves too.
 */
export function PhoneBar({
	id,
	title,
	widget,
	layout,
	ctrl,
}: {
	id: MovableWidgetId;
	title: string;
	widget: DashboardWidget;
	layout: readonly DashboardWidget[];
	ctrl: DashboardController;
}) {
	const place = widgetPlace(layout, id);
	return (
		<>
			<div
				class="dash-bar"
				role="group"
				aria-label={`${title}${place === undefined ? "" : `, ${place.words}`}`}
				data-arrange-bar={id}
				onKeyDown={(event) => {
					const step = stepOfKey(event, "vertical");
					if (step === undefined) return;
					event.preventDefault();
					// Holding the keys down is one move, not a run to the end of the page.
					if (event.repeat) return;
					// Focus goes back to the button that had it (the card has moved in the page).
					const buttons = [...event.currentTarget.querySelectorAll("button")];
					ctrl.moveCard(
						"phone",
						id,
						step,
						buttons.findIndex((b) => b === document.activeElement) === 1 ? "down" : "up",
					);
				}}
			>
				<span class="dash-bar-title">
					<span>{title}</span>
					{place !== undefined && <span class="dash-bar-place">{place.words}</span>}
				</span>
				<Button
					variant="secondary"
					label={`Move up, ${title}`}
					onPress={() => {
						ctrl.moveCard("phone", id, -1);
					}}
				>
					Move up
				</Button>
				<Button
					variant="secondary"
					label={`Move down, ${title}`}
					onPress={() => {
						ctrl.moveCard("phone", id, 1);
					}}
				>
					Move down
				</Button>
				<Button
					variant="secondary"
					label={`Hide ${title}`}
					onPress={() => {
						ctrl.hideCard("phone", id);
					}}
				>
					Hide
				</Button>
			</div>
			<Settings id={id} widget={widget} mode="phone" ctrl={ctrl} title={title} />
		</>
	);
}
