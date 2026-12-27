/**
 * The dashboard being edited, for `/gallery`: the real page and controller over a small in-memory source (made-up facts, nothing
 * saved), put through a few steps so each state of the editor is drawn by the code that draws it for real.
 */

import type { DashboardMode, GridColumns } from "@home-budget/core";
import { useEffect, useState } from "preact/hooks";
import { galleryDashboardSource } from "./gallery-dashboard.ts";
import { createDashboardController } from "./pages/dashboard/dashboard-controller.ts";
import { DashboardReady } from "./pages/dashboard/DashboardPage.tsx";
import { WIDE_SCREEN, useMatchMedia } from "./use-match-media.ts";

/**
 * One thing done to the gallery's editable dashboard before it is shown: turn editing on, pick or hide the Savings card,
 * or move the chart card up.
 */
export type EditStep = "edit" | "pick-savings" | "hide-savings" | "move-chart";

/** Which screen a state draws: the window's own (the default), a phone's layout, or five columns (when the window is wide enough for a grid at all). */
export type EditScreen = "window" | "phone" | "five";

/**
 * One gallery state of dashboard editing: runs `steps` once the dashboard has loaded. With `failSaves` every layout save
 * is refused.
 */
export function GalleryDashboardEdit({
	steps,
	failSaves,
	screen = "window",
}: {
	steps: readonly EditStep[];
	failSaves: boolean;
	screen?: EditScreen;
}) {
	const [ctrl] = useState(() =>
		createDashboardController(
			galleryDashboardSource("okay", failSaves),
			undefined,
			undefined,
			screen === "five" ? 5 : 3,
		),
	);
	const wide = useMatchMedia(WIDE_SCREEN);
	const mode: DashboardMode = screen !== "phone" && wide ? "wide" : "phone";
	const state = ctrl.load.value;
	const [done, setDone] = useState(false);
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	useEffect(() => {
		if (state.kind !== "ready" || done) return;
		setDone(true);
		for (const step of steps) {
			if (step === "edit") ctrl.toggleArranging(mode);
			if (step === "pick-savings") ctrl.select("savings");
			if (step === "hide-savings") ctrl.hideCard(mode, "savings");
			if (step === "move-chart") {
				if (mode === "wide") ctrl.moveBy("chart", "up");
				else ctrl.moveCard("phone", "chart", -1);
			}
		}
	}, [state.kind, done, steps, ctrl, mode]);
	if (state.kind !== "ready") return <p>Loading.</p>;
	const columns: GridColumns = screen === "five" ? 5 : 3;
	const pin = screen === "window" ? undefined : screen === "phone" ? { mode, columns } : { columns };
	return <DashboardReady ctrl={ctrl} home={state.home} pin={pin} />;
}
