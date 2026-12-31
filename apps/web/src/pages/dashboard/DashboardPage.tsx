import { type DashboardHome, type DashboardMode, type GridColumns } from "@home-budget/core";
import { useEffect, useState } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { HelpLinks } from "../../components/HelpLinks.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { AskBobDock } from "../bob/AskBobDock.tsx";
import { SetupBanner } from "../setup/SetupBanner.tsx";
import type { DataSource } from "../../data/data-source.ts";
import { DASHBOARD_FIVE_FROM_REM, WIDE_SCREEN, useMatchMedia, useRemWide } from "../../use-match-media.ts";
import { updatedLine } from "../spend/words.ts";
import { createDashboardController, type DashboardController } from "./dashboard-controller.ts";
import { EditGrid } from "./EditGrid.tsx";
import { ArrangeBar, EditToolbar, HiddenCards, PhoneBar, UndoNotice } from "./EditControls.tsx";
import { ViewGrid } from "./ViewGrid.tsx";
import { titleOf } from "./widgets.tsx";
import { isMovableWidget } from "@home-budget/core";

/** Where focus goes after an edit, as the controller says (the thing it was on may have moved or gone). */
function focusTarget(
	where: NonNullable<DashboardController["arrangeFocus"]["value"]>,
): HTMLElement | undefined {
	const find = (selector: string): HTMLElement | undefined =>
		document.querySelector<HTMLElement>(selector) ?? undefined;
	switch (where.where) {
		case "bar": {
			const buttons = [...(find(`[data-arrange-bar="${where.id}"]`)?.querySelectorAll("button") ?? [])];
			return where.dir === "down" ? buttons.at(1) : buttons.at(0);
		}
		case "hidden":
			return find(`[data-hidden-card="${where.id}"] button`);
		case "card":
			return find(`[data-edit-select="${where.id}"]`);
		case "toolbar":
			return find("[data-edit-toolbar-heading]");
		case "undo":
			return find(".dash-undo-note button") ?? find(".dash-arrange-line button");
		case "edit":
			return find(".dash-arrange-buttons button");
	}
}

/**
 * The page once it has loaded: the widgets of the layout for this screen (a grid of three columns from 56rem, five from 90rem
 * of page, one column below).
 * Without a controller (the gallery shows the states of the numbers, not the form) "Add a charge" is left out and there
 * is no Edit dashboard button.
 */
export function DashboardReady({
	ctrl,
	home,
	pin,
}: {
	ctrl?: DashboardController | undefined;
	home: DashboardHome;
	/** The component gallery pins what it draws: a phone's layout whatever its window is, and/or five columns once the window is wide. */
	pin?: { readonly mode?: DashboardMode; readonly columns: GridColumns } | undefined;
}) {
	const isWide = useMatchMedia(WIDE_SCREEN);
	const wide = pin?.mode === undefined ? isWide : pin.mode === "wide";
	const mode: DashboardMode = wide ? "wide" : "phone";
	// The grid draws three columns, or five from 90rem of page; the controller keeps the layout on the number the window has.
	const isFive = useRemWide(DASHBOARD_FIVE_FROM_REM);
	const wanted: GridColumns = pin === undefined ? (isFive ? 5 : 3) : pin.columns;
	useEffect(() => {
		ctrl?.setColumns(wanted);
	}, [ctrl, wanted]);
	const layout = home.layouts[mode];
	const arranging = ctrl?.arranging.value === true;
	// After an edit that moves a control, focus goes to where it went (the card has moved or gone from the page).
	const focus = ctrl?.arrangeFocus.value;
	useEffect(() => {
		if (focus !== undefined) focusTarget(focus)?.focus();
	}, [focus]);
	return (
		<>
			{home.banner !== undefined && (
				<Banner tone="caution" title={home.banner.text}>
					<p>The numbers below show the last ones we have.</p>
				</Banner>
			)}
			<p class="page-updated spend-updated">{updatedLine(home.freshness.updated)}</p>
			{ctrl !== undefined && (
				<div class={arranging && wide ? "card dash-editbar" : "dash-editbar-plain"}>
					<ArrangeBar home={home} mode={mode} ctrl={ctrl} />
					{arranging && wide && <EditToolbar layout={layout} home={home} ctrl={ctrl} />}
				</div>
			)}
			{ctrl !== undefined && arranging && <HiddenCards layout={layout} home={home} mode={mode} ctrl={ctrl} />}
			{ctrl !== undefined && arranging && wide ? (
				<EditGrid key={home.columns} layout={layout} home={home} ctrl={ctrl} />
			) : (
				<ViewGrid
					layout={layout}
					mode={mode}
					home={home}
					ctrl={ctrl}
					dress={
						ctrl !== undefined && arranging
							? {
									hiddenSlot: (widget) =>
										ctrl.undoable.value?.mode === "phone" && ctrl.undoable.value.id === widget.id ? (
											<UndoNotice title={ctrl.undoable.value.title} ctrl={ctrl} />
										) : null,
									above: (widget) =>
										isMovableWidget(widget.id) ? (
											<PhoneBar
												id={widget.id}
												title={titleOf(widget.id, home)}
												widget={widget}
												layout={layout}
												ctrl={ctrl}
											/>
										) : null,
								}
							: {}
					}
				/>
			)}
		</>
	);
}

/**
 * The admin's dashboard: the verdict, the tiles, the 90-day balance chart, the job-health line, Savings, Owed to
 * family (desktop width only), the envelopes and "Add a charge". The Member can open it too and sees the Member
 * variant (the view model leaves the trust's balance out and turns the Reconcile link off). It reads and writes only
 * through the `source` it is given.
 */
export function DashboardPage({ source }: { source: DataSource }) {
	const five = useRemWide(DASHBOARD_FIVE_FROM_REM);
	const [ctrl] = useState(() => createDashboardController(source, undefined, source, five ? 5 : 3));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	const state = ctrl.load.value;
	return (
		<div class="dash">
			<h1 class="page-title">Dashboard</h1>
			<AskBobDock
				source={source}
				onSaved={() => {
					void ctrl.changedElsewhere();
				}}
			/>
			<SetupBanner source={source} />
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message={state.kind === "error" ? state.message : ""}
				onRetry={() => {
					void ctrl.start();
				}}
			/>
			{state.kind === "ready" && <DashboardReady ctrl={ctrl} home={state.home} />}
			<HelpLinks />
		</div>
	);
}
