/**
 * The Savings plans page's states for `/gallery`: each is the pure `PlansView` on a few made-up plans (read through
 * core's own view models, so the words are the real ones), with the form and the notices set by hand. Kept out of `Gallery.tsx` so
 * that file stays a list. Nothing here is real data.
 */

import {
	addDays,
	blankPlanForm,
	committedBy,
	parseIsoDate,
	plansSnapshotFor,
	type IsoDate,
	type Plan,
	type PlanningFacts,
	planFormCheck,
	planFormOf,
	planSavings,
	plansPage,
	type PlanFormInput,
	type PlansSnapshot,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import type { PlanForm } from "./pages/plans/plans-controller.ts";
import { PlansView, type PlansUi } from "./pages/plans/PlansPage.tsx";
import { PLANS_WORDS as W } from "./pages/plans/plans-words.ts";

const d = parseIsoDate;

const demoToday = d("2026-12-03");

/** Made-up plans for the gallery: a shared one on track, a shared one in savings that is behind, a private one and a closed one. */
const planFixtures = (): readonly Plan[] => [
	{
		id: "plan-greenhouse",
		name: "Greenhouse for the roses",
		costCents: 480_000,
		targetDate: d("2027-03-31"),
		openingCents: 60_000,
		planCents: 70_000,
		period: "paycheck",
		note: "Glass roof, near the crypt door.",
		private: false,
		holder: "checking",
		ownerId: "morticia",
		startedOn: d("2026-11-04"),
		closedOn: null,
		deposits: [
			{ id: "dep-greenhouse-1", day: d("2026-11-06"), cents: 70_000, note: "", by: "morticia" },
			{ id: "dep-greenhouse-2", day: d("2026-11-13"), cents: 70_000, note: "", by: "gomez" },
			{ id: "dep-greenhouse-3", day: d("2026-11-20"), cents: 70_000, note: "", by: "morticia" },
		],
	},
	{
		id: "plan-telescope",
		name: "Telescope for the tower",
		costCents: 400_000,
		targetDate: null,
		openingCents: 0,
		planCents: 20_000,
		period: "week",
		note: "",
		private: false,
		holder: "savings",
		ownerId: "gomez",
		startedOn: d("2026-10-20"),
		closedOn: null,
		deposits: [
			{ id: "dep-telescope-1", day: d("2026-10-27"), cents: 20_000, note: "First week", by: "gomez" },
			{ id: "dep-telescope-2", day: d("2026-11-03"), cents: 20_000, note: "", by: "gomez" },
			{ id: "dep-telescope-3", day: d("2026-11-17"), cents: 20_000, note: "", by: "morticia" },
		],
	},
	{
		id: "plan-gift",
		name: "Anniversary surprise",
		costCents: 240_000,
		targetDate: d("2027-02-14"),
		openingCents: 12_000,
		planCents: 25_000,
		period: "paycheck",
		note: "A pocket watch with a green dial.",
		private: true,
		holder: "checking",
		ownerId: "morticia",
		startedOn: d("2026-11-04"),
		closedOn: null,
		deposits: [
			{ id: "dep-gift-1", day: d("2026-11-06"), cents: 25_000, note: "", by: "morticia" },
			{ id: "dep-gift-2", day: d("2026-11-13"), cents: 25_000, note: "", by: "morticia" },
			{ id: "dep-gift-3", day: d("2026-11-20"), cents: 25_000, note: "", by: "morticia" },
			{ id: "dep-gift-4", day: d("2026-12-01"), cents: 25_000, note: "An extra one", by: "morticia" },
		],
	},
	{
		id: "plan-gnome",
		name: "Garden gnome",
		costCents: 12_000,
		targetDate: null,
		openingCents: 12_000,
		planCents: 4_000,
		period: "paycheck",
		note: "",
		private: false,
		holder: "checking",
		ownerId: "gomez",
		startedOn: d("2026-10-01"),
		closedOn: d("2026-11-15"),
		deposits: [],
	},
];

/** What the made-up household can carry: a payday every 14 days from Dec 4, and a little or a lot free. */
const planningOf = (hiddenPlans: readonly Plan[], from: IsoDate, lean = false): PlanningFacts => {
	const paydays: IsoDate[] = [];
	for (let day = d("2026-12-04"); paydays.length < 60; day = addDays(day, 14)) paydays.push(day);
	const facts: PlanningFacts = {
		cushionCents: 50_000,
		paydays,
		from,
		headroom: lean
			? { paycheckCents: 30_000, weekCents: 14_000 }
			: { paycheckCents: 123_164, weekCents: 62_724 },
		hiddenCommitted: { paycheckCents: 0, weekCents: 0 },
	};
	return { ...facts, hiddenCommitted: committedBy(hiddenPlans, facts) };
};

const people = [
	{ id: "gomez", name: "Gomez" },
	{ id: "morticia", name: "Morticia" },
];

const snapshotOf = (viewerId: string, plans: readonly Plan[], lean = false): PlansSnapshot =>
	plansSnapshotFor({
		today: demoToday,
		viewerId,
		people,
		plans,
		planningFor: (hidden, from) => planningOf(hidden, from, lean),
	});

const member = (): PlansSnapshot => snapshotOf("morticia", planFixtures());
const admin = (): PlansSnapshot => snapshotOf("gomez", planFixtures());
const lean = (): PlansSnapshot => snapshotOf("morticia", [], true);

const none = (): void => undefined;

const ui = (over: Partial<PlansUi> = {}): PlansUi => ({
	form: undefined,
	editedRow: undefined,
	saving: false,
	saveReason: undefined,
	notice: undefined,
	confirmingClose: undefined,
	changing: undefined,
	stale: false,
	onAdd: none,
	onEdit: none,
	onField: none,
	onCheck: none,
	onChoose: none,
	onSave: none,
	onCancel: none,
	onGoToField: none,
	onAskClose: none,
	onCancelClose: none,
	onClose: none,
	onReopen: none,
	onSetAside: none,
	onUndo: none,
	onApplyAmount: none,
	onRefresh: none,
	...over,
});

const FOCUS = { id: "status", seq: 0 } as const;

function page(snapshot: PlansSnapshot, over: Partial<PlansUi> = {}): ComponentChildren {
	return (
		<div class="plans">
			<h2>{W.title}</h2>
			<PlansView
				state="ready"
				message=""
				view={plansPage(snapshot)}
				ui={ui(over)}
				focus={FOCUS}
				onRetry={none}
			/>
		</div>
	);
}

/** A form filled in as typed, with the options a Check on it finds (and the one picked). */
function formOn(
	snapshot: PlansSnapshot,
	input: PlanFormInput,
	chosen?: "faster" | "steady" | "gentler" | "date",
) {
	const read = planFormCheck(input, snapshot.today, false);
	if (!read.ok) throw new RangeError("the gallery's form is not good");
	const choices = planSavings({
		today: snapshot.today,
		costCents: read.fields.costCents,
		savedCents: read.fields.savedCents,
		targetDate: read.fields.targetDate,
		period: read.fields.period,
		planning: snapshot.planning,
		plans: snapshot.plans,
	});
	const form: PlanForm = {
		mode: { kind: "new" },
		input,
		errors: {},
		choices,
		chosen: choices.options.find((o) => o.key === chosen)?.key ?? choices.options.at(0)?.key,
	};
	return form;
}

const typed = (over: Partial<PlanFormInput>): PlanFormInput => ({ ...blankPlanForm(), ...over });

/** Every `/gallery` state of the Savings plans page: both people's lists, the form and its options, and what follows a write. */
export function plansStates(): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	const mine = member();
	const roomy = typed({ name: "Weather vane", costText: "600" });
	const big = typed({ name: "Big boat", costText: "9000" });
	const impossible = typed({ name: "Castle", costText: "1000000" });
	const dated = typed({ name: "Sundial", costText: "900", date: "2026-12-31" });
	const dateFits = typed({ name: "Sundial", costText: "900", date: "2027-03-31" });
	const noForm = (extra: Partial<PlansUi> = {}) => page(mine, extra);
	const greenhouse = plansPage(mine).open.find((r) => r.id === "plan-greenhouse");
	const editing = (snapshot: PlansSnapshot, id: string): PlanForm => {
		const plan = snapshot.plans.find((p) => p.id === id);
		if (plan === undefined) throw new RangeError("no such plan in the gallery");
		return {
			mode: { kind: "edit", id },
			input: planFormOf(plan),
			errors: {},
			choices: undefined,
			chosen: undefined,
		};
	};
	return [
		{
			title: "Plans: loading",
			node: (
				<div class="plans">
					<h2>{W.title}</h2>
					<PlansView state="loading" message="" view={undefined} ui={ui()} focus={FOCUS} onRetry={none} />
				</div>
			),
		},
		{
			title: "Plans: error with Try again",
			node: (
				<div class="plans">
					<h2>{W.title}</h2>
					<PlansView
						state="error"
						message="Check the connection and try again."
						view={undefined}
						ui={ui()}
						focus={FOCUS}
						onRetry={none}
					/>
				</div>
			),
		},
		{ title: "Plans: none yet", node: page(snapshotOf("morticia", [])) },
		{ title: "Plans: Morticia's list (on track, ahead, behind, closed)", node: page(mine) },
		{ title: "Plans: Gomez's list (Morticia's private plan as an amount only)", node: page(admin()) },
		{
			title: "Plans: the list while a write is on its way",
			node: noForm({ changing: "plan-greenhouse", notice: { kind: "working", title: W.working, lines: [] } }),
		},
		{
			title: "Plans: Close asking first",
			node: noForm({ confirmingClose: greenhouse?.id ?? "plan-greenhouse" }),
		},
		{
			title: "Plans: saved",
			node: page(mine, { notice: { kind: "saved", title: 'Started the plan "Weather vane".', lines: [] } }),
		},
		{
			title: "Plans: refused",
			node: page(mine, {
				notice: { kind: "refused", title: "Nothing was saved. Look at the form.", lines: [] },
			}),
		},
		{
			title: "Plans: gone",
			node: page(mine, { notice: { kind: "gone", title: "That plan isn't there any more.", lines: [] } }),
		},
		{
			title: "Plans: a failed call",
			node: page(mine, {
				notice: {
					kind: "problem",
					title: "Couldn't reach the server.",
					lines: ["Press Save again to retry."],
				},
			}),
		},
		{ title: "Plans: a list that may be out of date", node: noForm({ stale: true }) },
		{
			title: "Form: Start a plan, nothing typed",
			node: page(lean(), {
				form: {
					mode: { kind: "new" },
					input: blankPlanForm(),
					errors: {},
					choices: undefined,
					chosen: undefined,
				},
				saveReason: W.saveReason,
			}),
		},
		{
			title: "Form: every field wrong",
			node: page(lean(), {
				form: {
					mode: { kind: "new" },
					input: typed({ name: "", costText: "lots", savedText: "-4", date: "2026-12-01" }),
					errors: {
						name: "Give the plan a name.",
						cost: "Enter an amount in dollars and cents, like 12.50.",
						saved: "Enter an amount in dollars and cents, like 12.50.",
						date: "Pick a day after today.",
					},
					choices: undefined,
					chosen: undefined,
				},
				saveReason: W.saveReason,
			}),
		},
		{
			title: "Form: options, comfortable (Steady picked)",
			node: page(mine, { form: formOn(mine, roomy) }),
		},
		{
			title: "Form: options, tight and comfortable (little free)",
			node: page(lean(), { form: formOn(lean(), big, "faster") }),
		},
		{ title: "Form: nothing fits", node: page(lean(), { form: formOn(lean(), impossible) }) },
		{ title: "Form: a date that is too soon", node: page(mine, { form: formOn(mine, dated) }) },
		{ title: "Form: a date that fits", node: page(mine, { form: formOn(mine, dateFits, "date") }) },
		{
			title: "Form: kept in savings (no Private box)",
			node: page(lean(), {
				form: formOn(lean(), typed({ name: "Sundial", costText: "900", holder: "savings" })),
			}),
		},
		{
			title: "Form: a private plan",
			node: page(mine, { form: formOn(mine, typed({ name: "Surprise", costText: "300", private: true })) }),
		},
		{
			title: "Form: changing a shared plan someone else made",
			node: page(admin(), {
				form: editing(admin(), "plan-greenhouse"),
				editedRow: plansPage(admin()).open.find((r) => r.id === "plan-greenhouse"),
				saveReason: undefined,
			}),
		},
		{
			title: "Form: changing your own plan",
			node: page(mine, {
				form: editing(mine, "plan-gift"),
				editedRow: plansPage(mine).open.find((r) => r.id === "plan-gift"),
			}),
		},
		{
			title: "Form: a save on its way",
			node: page(mine, {
				form: formOn(mine, roomy),
				saving: true,
				notice: { kind: "working", title: W.saving, lines: [] },
			}),
		},
	];
}
