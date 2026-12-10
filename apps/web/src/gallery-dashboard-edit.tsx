/**
 * The dashboard being edited, for `/gallery`: the real page and controller over a small in-memory source (made-up facts, nothing
 * saved), put through a few steps so each state of the editor is drawn by the code that draws it for real.
 */

import { useEffect, useState } from "preact/hooks";
import { galleryDashboardSource } from "./gallery-dashboard.ts";
import { createDashboardController } from "./pages/dashboard/dashboard-controller.ts";
import { DashboardReady } from "./pages/dashboard/DashboardPage.tsx";
import { WIDE_SCREEN, useMatchMedia } from "./use-match-media.ts";

export type EditStep = "edit" | "pick-savings" | "hide-savings" | "move-chart";

export function GalleryDashboardEdit({
	steps,
	failSaves,
}: {
	steps: readonly EditStep[];
	failSaves: boolean;
}) {
	const [ctrl] = useState(() => createDashboardController(galleryDashboardSource("okay", failSaves)));
	const wide = useMatchMedia(WIDE_SCREEN);
	const mode = wide ? "wide" : "phone";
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
	return <DashboardReady ctrl={ctrl} home={state.home} />;
}
