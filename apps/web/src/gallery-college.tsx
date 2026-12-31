/**
 * The College page's states for `/gallery`: each is the pure `CollegeView` on the made-up Addams kids (read through core's own view
 * model, so the words are the real ones), with the forms and the notices set by hand. Kept out of `Gallery.tsx` so that file stays a
 * list. Nothing here is real data.
 */

import {
	COLLEGE_DEFAULTS,
	collegePage,
	parseIsoDate,
	type CollegeKid,
	type CollegePage,
	type CollegeSnapshot,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import {
	kidFormOpened,
	type AssumptionsForm,
	type KidForm,
	type Notice,
} from "./pages/college/college-controller.ts";
import { assumptionsFormOf, blankKidForm, kidFormOf, kidFormRead } from "./pages/college/college-form.ts";
import { CollegeView, type CollegeUi } from "./pages/college/CollegePage.tsx";
import { COLLEGE_WORDS as W } from "./pages/college/college-words.ts";

const demoToday = parseIsoDate("2026-12-03");

const noop = (): void => undefined;

const ui = (over: Partial<CollegeUi> = {}): CollegeUi => ({
	kidForm: undefined,
	assumptionsForm: undefined,
	saving: false,
	removing: undefined,
	confirmingRemove: undefined,
	notice: undefined,
	stale: false,
	onAdd: noop,
	onEdit: noop,
	onAssumptions: noop,
	onKidField: noop,
	onAssumptionField: noop,
	onSaveKid: noop,
	onSaveAssumptions: noop,
	onCancel: noop,
	onGoToField: noop,
	onAskRemove: noop,
	onCancelRemove: noop,
	onRemove: noop,
	onRefresh: noop,
	...over,
});

type Household = "list" | "empty" | "edges";

const kid = (id: string, over: Partial<CollegeKid>): CollegeKid => ({
	id,
	name: "Kid A",
	birthYear: 2012,
	birthMonth: 3,
	goal: "four_year",
	balanceCents: 0,
	balanceAsOf: parseIsoDate("2026-12-01"),
	monthlyCents: 10_000,
	...over,
});

/** Made-up kids, kept here: the app's production build holds no mock data (`test/bundle.test.ts`). */
const KIDS: Readonly<Record<Household, readonly CollegeKid[]>> = {
	list: [
		kid("g1", {
			balanceCents: 4_200_000,
			monthlyCents: 50_000,
			balanceFromBank: true,
			deposits: {
				since: parseIsoDate("2026-09-01"),
				soFarCents: 150_000,
				monthly: { cents: 50_000, fromMonth: "2026-09", toMonth: "2026-11" },
			},
			bankLines: [
				{ day: parseIsoDate("2026-11-30"), cents: 50_000, text: "Contribution", counted: true },
				{ day: parseIsoDate("2026-11-30"), cents: 1_200, text: "Dividend", counted: false },
			],
		}),
		kid("g2", {
			name: "Kid B",
			birthYear: 2013,
			birthMonth: 10,
			goal: "two_year",
			balanceCents: 2_100_000,
			monthlyCents: 12_500,
		}),
		kid("g3", {
			name: "Kid C",
			birthYear: 2018,
			birthMonth: 6,
			goal: "undecided",
			balanceCents: 200_000,
			monthlyCents: 7_500,
		}),
	],
	empty: [],
	edges: [
		kid("g1", { birthYear: 2008, birthMonth: 2, balanceCents: 3_000_000 }),
		kid("g2", { name: "Kid B", birthYear: 2002, birthMonth: 4 }),
		kid("g3", {
			name: "Kid C",
			birthYear: 2009,
			birthMonth: 5,
			goal: "two_year",
			startYear: 2027,
			yearCostCents: 900_000,
			yearCostPriceYear: 2026,
		}),
	],
};

const snapshotOf = (household: Household): CollegeSnapshot => ({
	today: demoToday,
	kids: KIDS[household],
	assumptions: COLLEGE_DEFAULTS,
});

const pageOf = (household: Household, viewer: "admin" | "member" = "admin"): CollegePage =>
	collegePage(snapshotOf(household), viewer);

const show = (view: CollegePage, over: Partial<CollegeUi> = {}): ComponentChildren => (
	<div class="college">
		<CollegeView
			state="ready"
			message=""
			view={view}
			today={demoToday}
			focus={{ id: "status", seq: 0 }}
			ui={ui(over)}
			onRetry={noop}
		/>
	</div>
);

const waiting = (state: "loading" | "error"): ComponentChildren => (
	<div class="college">
		<CollegeView
			state={state}
			message={state === "error" ? "The budget server couldn't be reached." : ""}
			view={undefined}
			today={undefined}
			focus={{ id: "status", seq: 0 }}
			ui={ui()}
			onRetry={noop}
		/>
	</div>
);

const notice = (kind: Notice["kind"], title: string, lines: readonly string[] = []): Notice => ({
	kind,
	title,
	lines,
});

const wrongForm = (): KidForm => {
	const input = {
		...blankKidForm(demoToday),
		birthYear: "2027",
		birthMonth: "1",
		balanceText: "lots",
		balanceAsOf: "",
		yearCostText: "0",
	};
	const read = kidFormRead(input, demoToday);
	return { ...kidFormOpened({ kind: "new" }, input), errors: read.ok ? {} : read.errors };
};

const editForm = (): KidForm => {
	const kid = snapshotOf("list").kids.at(0);
	return kid === undefined
		? kidFormOpened({ kind: "new" }, blankKidForm(demoToday))
		: kidFormOpened({ kind: "edit", id: kid.id, name: kid.name }, kidFormOf(kid));
};

const assumptions = (): AssumptionsForm => ({
	input: assumptionsFormOf(snapshotOf("list").assumptions),
	errors: {},
});

/** Every `/gallery` state of the College page: loading, both people's views, the forms and what follows a save. */
export function collegeStates(): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	const list = pageOf("list");
	const first = list.kids.at(0)?.id;
	return [
		{ title: "Loading", node: waiting("loading") },
		{ title: "Couldn't load", node: waiting("error") },
		{ title: "No kids yet (admin)", node: show(pageOf("empty")) },
		{ title: "No kids yet (Member)", node: show(pageOf("empty", "member")) },
		{ title: "The admin's page", node: show(list) },
		{ title: "A Member's page", node: show(pageOf("list", "member")) },
		{ title: "In college, finished, and a start year set by hand", node: show(pageOf("edges")) },
		{ title: "Remove asks first", node: show(list, { confirmingRemove: first }) },
		{ title: "Saved", node: show(list, { notice: notice("saved", W.saved) }) },
		{ title: "Stale", node: show(list, { notice: notice("stale", W.basisMissing) }) },
		{
			title: "A save that failed",
			node: show(list, { notice: notice("problem", W.saveFailed, [W.retryHint]) }),
		},
		{ title: "May be out of date", node: show(list, { stale: true }) },
		{
			title: "Add a kid",
			node: show(list, {
				kidForm: kidFormOpened({ kind: "new" }, blankKidForm(demoToday)),
			}),
		},
		{ title: "Every field wrong", node: show(list, { kidForm: wrongForm() }) },
		{ title: "Change a kid, saving", node: show(list, { kidForm: editForm(), saving: true }) },
		{ title: "Change assumptions", node: show(list, { assumptionsForm: assumptions() }) },
	];
}
