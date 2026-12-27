/**
 * The Planned costs page's states for `/gallery`: each is the pure `PlannedView` on the made-up household's planned costs (read
 * through core's own view model, so the words are the real ones), with the form and the notices set by hand. Kept out of
 * `Gallery.tsx` so that file stays a list. Nothing here is real data.
 */

import {
	parseIsoDate,
	plannedBlankForm,
	plannedCostsPage,
	plannedNeedsOf,
	type PartnerSnapshot,
	type PlannedCost,
	type PlannedCostsPage,
	type PlannedRowView,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import type { PlannedForm } from "./pages/planned/planned-controller.ts";
import { PlannedView, type PlannedUi } from "./pages/planned/PlannedPage.tsx";
import { PLANNED_WORDS as W } from "./pages/planned/planned-words.ts";

const NOW = new Date("2026-12-05T15:00:00Z");
const none = (): void => undefined;
const FOCUS = { id: "status", seq: 0 } as const;

const ui = (over: Partial<PlannedUi> = {}): PlannedUi => ({
	form: undefined,
	saving: false,
	notice: undefined,
	confirmingRemove: undefined,
	removing: undefined,
	stale: false,
	onAdd: none,
	onEdit: none,
	onField: none,
	onSave: none,
	onCancel: none,
	onGoToField: none,
	onAskRemove: none,
	onCancelRemove: none,
	onRemove: none,
	onRefresh: none,
	...over,
});

const d = parseIsoDate;

/** Made-up planned costs: three needs (one waits for an event) and three wants (one that fits, one that doesn't, one with no day). */
const fixtures = (): readonly PlannedCost[] => [
	{
		id: "p1",
		name: "Gargoyle repair",
		amountCents: 25_000,
		kind: "need",
		date: d("2026-12-10"),
		addedBy: "gomez",
	},
	{
		id: "p2",
		name: "Nevermore tuition",
		amountCents: 120_000,
		kind: "need",
		date: d("2026-12-18"),
		addedBy: "morticia",
	},
	{
		id: "p3",
		name: "Crypt insurance top-up",
		amountCents: 9_000,
		kind: "need",
		event: "Policy renewal",
		addedBy: "gomez",
	},
	{
		id: "p4",
		name: "Telescope for the tower",
		amountCents: 18_000,
		kind: "want",
		date: d("2026-12-12"),
		addedBy: "gomez",
	},
	{
		id: "p5",
		name: "Haunted pipe organ",
		amountCents: 900_000,
		kind: "want",
		date: d("2026-12-14"),
		addedBy: "morticia",
	},
	{
		id: "p6",
		name: "Chandelier",
		amountCents: 45_000,
		kind: "want",
		event: "Spring sale",
		addedBy: "morticia",
	},
];

/** A household with $7,000.00 in the bank and no bills, so a small want fits and a large one does not. */
const snapshotFor = (viewerId: string, costs: readonly PlannedCost[], stale: boolean): PartnerSnapshot => ({
	viewerId,
	people: [
		{ id: "gomez", name: "Gomez", role: "admin", avatar: null },
		{ id: "morticia", name: "Morticia", role: "member", avatar: null },
	],
	timeZone: "America/New_York",
	cushionCents: 50_000,
	freshness: { trouble: stale, lastLiveOkAt: NOW.getTime() - (stale ? 40 : 1) * 3_600_000 },
	tagVocabulary: { envelopes: [], owners: [] },
	ledger: {
		openingCents: 700_000,
		entries: [],
		recurring: [],
		moves: [],
		envelopes: [],
		plannedCosts: plannedNeedsOf(costs),
	},
});

/** The page for a person (`gomez` is the admin) over the list or none; `stale` makes the numbers old. */
function viewOf(viewer: "gomez" | "morticia", scenario: "list" | "empty", stale = false): PlannedCostsPage {
	const costs = scenario === "list" ? fixtures() : [];
	return plannedCostsPage({ snapshot: snapshotFor(viewer, costs, stale), costs }, NOW);
}

function page(view: PlannedCostsPage, over: Partial<PlannedUi> = {}): ComponentChildren {
	return (
		<div class="planned">
			<h2>{W.title}</h2>
			<PlannedView state="ready" message="" view={view} ui={ui(over)} focus={FOCUS} onRetry={none} />
		</div>
	);
}

/** A want with the given answer, to show the answers the mock list doesn't reach (Ask and Can't tell yet). */
const wantWith = (
	view: PlannedCostsPage,
	answer: PlannedRowView["answer"],
	name: string,
): PlannedCostsPage => {
	const first = view.wants.at(0);
	if (first === undefined) throw new RangeError("the gallery's list has no want");
	return {
		...view,
		wants: [{ ...first, id: `want-${name}`, name, ...(answer === undefined ? {} : { answer }) }],
	};
};

const typed = (over: Partial<ReturnType<typeof plannedBlankForm>>): PlannedForm => ({
	input: { ...plannedBlankForm(), ...over },
	errors: {},
});

/** Every `/gallery` state of the Planned costs page: both people's lists, the add and change forms and what follows a write. */
export function plannedStates(): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	const admin = viewOf("gomez", "list");
	const member = viewOf("morticia", "list");
	const gargoyle = admin.needs.find((r) => r.name === "Gargoyle repair");
	const editing: PlannedForm = {
		input: gargoyle?.form ?? plannedBlankForm(),
		errors: {},
	};
	return [
		{
			title: "Planned costs: loading",
			node: (
				<div class="planned">
					<h2>{W.title}</h2>
					<PlannedView state="loading" message="" view={undefined} ui={ui()} focus={FOCUS} onRetry={none} />
				</div>
			),
		},
		{
			title: "Planned costs: error with Try again",
			node: (
				<div class="planned">
					<h2>{W.title}</h2>
					<PlannedView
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
		{ title: "Planned costs: none yet", node: page(viewOf("gomez", "empty")) },
		{ title: "Planned costs: Gomez's list (every row his to change)", node: page(admin) },
		{ title: "Planned costs: Morticia's list (only her own rows to change)", node: page(member) },
		{ title: "Planned costs: numbers out of date", node: page(viewOf("gomez", "list", true)) },
		{
			title: "Planned costs: a want that needs Gomez's yes",
			node: page(
				wantWith(
					admin,
					{
						answer: "ask",
						headline: "Ask Gomez",
						reason: "The money set aside covers the dip, so it is his call.",
					},
					"Ask example",
				),
			),
		},
		{
			title: "Planned costs: a want past the forecast",
			node: page(
				wantWith(
					admin,
					{
						answer: "unknown",
						headline: "Can't tell yet",
						reason: "That day is past what the forecast reaches.",
					},
					"Unknown example",
				),
			),
		},
		{ title: "Planned costs: list full", node: page({ ...admin, full: true, canAdd: false }) },
		{
			title: "Planned costs: Remove asking first",
			node: page(admin, { confirmingRemove: gargoyle?.id ?? "planned-roof" }),
		},
		{
			title: "Planned costs: a write on its way",
			node: page(admin, { removing: "planned-roof", notice: { kind: "working", title: W.removing } }),
		},
		{ title: "Planned costs: saved", node: page(admin, { notice: { kind: "saved", title: W.saved } }) },
		{
			title: "Planned costs: not allowed",
			node: page(member, {
				notice: {
					kind: "refused",
					title: "Only the person who added a planned cost, or the admin, can change it.",
				},
			}),
		},
		{
			title: "Planned costs: a save that failed",
			node: page(admin, { notice: { kind: "problem", title: W.problemSave } }),
		},
		{ title: "Planned costs: the list may be out of date", node: page(admin, { stale: true }) },
		{ title: "Planned costs: add form, nothing typed", node: page(admin, { form: typed({}) }) },
		{
			title: "Planned costs: add form, every field wrong",
			node: page(admin, {
				form: {
					input: { ...plannedBlankForm(), amountText: "0" },
					errors: {
						name: "Enter what it is, like Gargoyle repair.",
						amount: "Enter an amount above $0.00.",
						kind: "Pick need or want.",
						date: "Give a day, or the event it waits for.",
					},
				},
			}),
		},
		{
			title: "Planned costs: add form, filled in",
			node: page(admin, {
				form: typed({
					name: "Mausoleum paint",
					amountText: "75.50",
					kind: "want",
					date: "2026-12-20",
					event: "Spring sale",
				}),
			}),
		},
		{ title: "Planned costs: change form", node: page(admin, { form: editing }) },
		{
			title: "Planned costs: a save on its way",
			node: page(admin, {
				form: typed({ name: "Mausoleum paint", amountText: "75.50", kind: "need", date: "2026-12-20" }),
				saving: true,
				notice: { kind: "working", title: W.saving },
			}),
		},
	];
}
