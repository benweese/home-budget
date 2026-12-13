/**
 * The What if page's states for `/gallery`: each is the pure `WhatIfView` on the Addams household (read through core's own `whatIf`,
 * so the words are the real ones), with the list of changes and the form set by hand. Kept out of `Gallery.tsx` so that file stays a
 * list. Nothing here is real data.
 */

import {
	parseIsoDate,
	whatIf,
	whatIfBills,
	whatIfCuts,
	type ForecastRecurring,
	type Schedule,
	type WhatIfScenario,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import {
	blankDraft,
	type CutsState,
	type Draft,
	type Errors,
	type Ready,
} from "./pages/what-if/what-if-controller.ts";
import { WhatIfView, type WhatIfUi } from "./pages/what-if/WhatIfPage.tsx";

const d = parseIsoDate;
const today = d("2026-12-03");
const monthly = (day: number | "last"): Schedule => ({
	unit: "month",
	every: 1,
	day,
	start: d("2026-01-01"),
	shift: "none",
});
const item = (
	id: string,
	name: string,
	amountCents: number,
	schedule: Schedule,
	over: Partial<ForecastRecurring> = {},
): ForecastRecurring => ({ id, name, amountCents, schedule, ...over });
// A small made-up household, written by hand so the gallery pulls in no mock data.
const recurring = [
	item(
		"dividends",
		"Gomez's dividends",
		310_000,
		{ unit: "week", every: 2, weekday: 5, start: d("2026-01-02"), shift: "before" },
		{ paycheck: "paycheck", ownerId: "gomez", kind: "income" },
	),
	item("gallery", "Morticia's gallery", 145_000, monthly(15), {
		paycheck: "paycheck",
		ownerId: "morticia",
		kind: "income",
	}),
	item("crypt-insurance", "Crypt insurance", -9_800, monthly("last"), { kind: "fixed" }),
	item("electric", "Electric", -21_350, monthly(20), { kind: "variable bill" }),
	item("streaming", "Raven streaming", -1_500, monthly(5), { kind: "subscription" }),
	item("gym", "Mausoleum gym", -4_000, monthly(8), { kind: "subscription" }),
];
const people = [
	{ id: "gomez", name: "Gomez" },
	{ id: "morticia", name: "Morticia" },
];
const input = {
	forecast: { today, openingCents: 587_400, entries: [], recurring, envelopes: [], moves: [] },
	people,
};
const ready: Ready = { input, today, bills: whatIfBills(recurring), people };

const UI: WhatIfUi = {
	draft: blankDraft("skip-bill", today, ready),
	errors: {},
	status: "",
	focus: { id: "none", seq: 0 },
	onKind: () => {},
	onSet: () => {},
	onAdd: () => {},
	onRemove: () => {},
	onClear: () => {},
	onAddCut: () => {},
	onAddChosen: () => {},
};

const state = (
	title: string,
	scenarios: readonly WhatIfScenario[],
	ui: Partial<WhatIfUi> = {},
	r: Ready = ready,
	cuts?: CutsState,
): { readonly title: string; readonly node: ComponentChildren } => ({
	title,
	node: (
		<WhatIfView
			ready={r}
			view={whatIf(r.input, scenarios)}
			cuts={cuts ?? { kind: "ready", cuts: whatIfCuts(r.input, scenarios) }}
			ui={{ ...UI, ...ui }}
		/>
	),
});

/** The household with another bank balance (what decides whether the cuts close the gap). */
const withOpening = (openingCents: number): Ready => ({
	...ready,
	input: { ...input, forecast: { ...input.forecast, openingCents } },
});
const STOPS: WhatIfScenario = { id: "s", kind: "income-stops", from: today };

const draft = (over: Partial<Draft>): Draft => ({ ...blankDraft("skip-bill", today, ready), ...over });
const errors = (found: Errors): Partial<WhatIfUi> => ({ errors: found });

const RAISE: WhatIfScenario = {
	id: "a",
	kind: "raise",
	from: today,
	change: { kind: "percent", basisPoints: 500 },
};
const LOSS: WhatIfScenario = { id: "b", kind: "job-loss", personId: "morticia", from: today };
const SKIP: WhatIfScenario = { id: "c", kind: "skip-bill", itemId: "crypt-insurance", which: "all" };
const ROOF: WhatIfScenario = {
	id: "d",
	kind: "one-off",
	label: "New roof",
	amountCents: -950_000,
	on: d("2026-12-10"),
};

/** Every state, in the order the gallery shows them. */
export const whatIfStates = (): readonly { readonly title: string; readonly node: ComponentChildren }[] => [
	state("What if: a first visit, no changes", []),
	state("What if: one change that helps", [SKIP], {
		status: "Added: Skip Crypt insurance every time (3 in the next 90 days).",
	}),
	state("What if: a raise", [RAISE]),
	state("What if: a job loss", [LOSS]),
	state("What if: changes that send the account below zero", [
		LOSS,
		{ ...LOSS, id: "e", personId: "gomez" },
		ROOF,
	]),
	state("What if: a mix of good and bad", [
		ROOF,
		{ id: "f", kind: "one-off", label: "Windfall", amountCents: 2_000_000, on: d("2027-02-20") },
	]),
	state("What if: a change that does nothing", [
		{ id: "g", kind: "one-off", label: "Gift", amountCents: 5_000, on: d("2027-06-01") },
	]),
	state("What if: a bill moved to another day", [
		{ id: "h", kind: "move-bill", itemId: "crypt-insurance", to: d("2026-12-28") },
	]),
	state("What if: two raises and a new expense", [
		RAISE,
		{ id: "i", kind: "raise", personId: "gomez", from: today, change: { kind: "amount", cents: 20_000 } },
		{
			id: "j",
			kind: "new-recurring",
			label: "Gym",
			amountCents: -2_500,
			every: "week",
			first: d("2026-12-07"),
		},
	]),
	state("What if: the form for moving a bill", [], {
		draft: draft({ kind: "move-bill", billId: "crypt-insurance", to: "2026-12-28" }),
	}),
	state("What if: the form for a raise, a percent with a mistake", [], {
		draft: draft({ kind: "raise", percent: "0" }),
		...errors({ percent: "Enter a raise of more than 0%." }),
	}),
	state("What if: the form for a raise, dollars on each paycheck", [], {
		draft: draft({ kind: "raise", raiseKind: "amount", amount: "200", whose: "morticia" }),
	}),
	state("What if: the form for a job loss", [], { draft: draft({ kind: "job-loss", personId: "morticia" }) }),
	state("What if: the form for a new regular expense, with mistakes", [], {
		draft: draft({ kind: "new-recurring", every: "week" }),
		...errors({ label: "Give it a short name." }),
	}),
	state("What if: the form for a one-time income", [], {
		draft: draft({ kind: "one-off", direction: "in", label: "Gift", amount: "50" }),
		...errors({ on: "That day has already passed." }),
	}),
	state("What if: a household with no bills", [], {}, { ...ready, bills: [] }),
	state("What if: the form for all income stopping", [], { draft: draft({ kind: "income-stops" }) }),
	state("What if: all income stops, the ways to cut close the gap", [STOPS], {}, withOpening(80_000)),
	state("What if: all income stops, even every cut leaves a gap", [STOPS], {}, withOpening(20_000)),
	state("What if: ways to cut with no shortfall", []),
	state(
		"What if: nothing to cut",
		[],
		{},
		{
			...ready,
			input: { ...input, forecast: { ...input.forecast, recurring: recurring.slice(0, 2) } },
		},
	),
	state("What if: the ways to cut could not be worked out", [], {}, ready, { kind: "error" }),
];
