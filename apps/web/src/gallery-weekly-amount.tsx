/**
 * The weekly card's Change amount states for `/gallery` (MR-183): each is the pure `EnvelopesView` on made-up data, with the weekly
 * form and its notices set by hand, read through core's own view models and checks so the words are the real ones. The household
 * is made up for the gallery, not the demo's. Kept apart from `gallery-envelope-editor.tsx`, which these states build on.
 */

import {
	blankWeeklyAmountForm,
	parseIsoDate,
	weeklyAmountCheck,
	weeklyAmountSavedWords,
	weeklyStartChoices,
	type EnvelopeFacts,
	type EnvelopesSnapshot,
	type EnvelopeViewer,
	type WeeklyAmountInput,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { snapshotOf, view } from "./gallery-envelope-editor.tsx";
import type { WeeklyNotice } from "./pages/envelopes/weekly-amount-controller.ts";
import { WEEKLY_AMOUNT_WORDS as W } from "./pages/envelopes/weekly-amount-words.ts";
import type { WeeklyUi } from "./pages/envelopes/WeeklyAmount.tsx";

const d = parseIsoDate;
const TODAY = d("2026-12-03");

const weekly = (
	over: Partial<EnvelopeFacts> & Pick<EnvelopeFacts, "id" | "name" | "tag" | "amountCents">,
): EnvelopeFacts => ({
	kind: "budget",
	cadence: "weekly",
	spentCents: 0,
	leftCents: over.amountCents,
	private: false,
	createdBy: "alex",
	builtIn: true,
	version: 0,
	...over,
});

const LIST: EnvelopeFacts[] = [
	weekly({
		id: "groceries",
		name: "Groceries",
		tag: "groceries",
		amountCents: 22_500,
		spentCents: 8_740,
		leftCents: 13_760,
	}),
	weekly({
		id: "shopping",
		name: "Shopping",
		tag: "shopping",
		amountCents: 9_000,
		spentCents: 3_210,
		leftCents: 5_790,
		later: { from: d("2026-12-29"), cents: 12_000 },
	}),
	weekly({
		id: "eatingout",
		name: "Eating out",
		tag: "eatingout",
		amountCents: 7_500,
		spentCents: 7_900,
		leftCents: -400,
	}),
];
const ADMIN = snapshotOf(LIST);
const MEMBER = snapshotOf(LIST, "sam");

/** What the weekly card draws for `id` as `snapshot` has it, with the form open on it and `input` typed. */
function ui(
	snapshot: EnvelopesSnapshot,
	id: string | undefined,
	over: Partial<WeeklyUi> & { readonly input?: Partial<WeeklyAmountInput> } = {},
	viewer: EnvelopeViewer = "admin",
): WeeklyUi {
	const record = snapshot.envelopes.find((e) => e.id === id);
	const form = {
		...(record === undefined ? { amountText: "", start: "this-week" } : blankWeeklyAmountForm(record)),
		...over.input,
	};
	const checked =
		record === undefined ? undefined : weeklyAmountCheck({ today: snapshot.today, current: record }, form);
	return {
		open: id,
		record,
		form,
		errors: {},
		warnings: checked?.ok === true ? checked.warnings : [],
		choices: weeklyStartChoices(snapshot.today),
		saving: false,
		notice: undefined,
		focus: { id: "status", seq: 0 },
		canChange: (candidate) => viewer === "admin" && snapshot.envelopes.some((e) => e.id === candidate),
		onOpen: () => {},
		onField: () => {},
		onSave: () => {},
		onCancel: () => {},
		onGoToField: () => {},
		...over,
	};
}

const page = (
	snapshot: EnvelopesSnapshot,
	weeklyUi: WeeklyUi,
	layout: "list" | "table" = "list",
	viewer: EnvelopeViewer = "admin",
): ComponentChildren => view(snapshot, { weekly: weeklyUi }, layout, viewer);

const saved: WeeklyNotice = {
	kind: "saved",
	title: weeklyAmountSavedWords("Groceries", 25_000, d("2026-12-01"), TODAY),
	lines: [W.pastWeeks],
};

const states = (): readonly (readonly [string, ComponentChildren])[] => [
	[
		"Weekly amounts: the rows with Change amount, a change waiting on Shopping",
		page(ADMIN, ui(ADMIN, undefined)),
	],
	["Weekly amounts: the table (from 56rem)", page(ADMIN, ui(ADMIN, undefined), "table")],
	[
		"Weekly amounts: a Member's view, no Change amount buttons",
		page(MEMBER, ui(MEMBER, undefined, {}, "member"), "list", "member"),
	],
	["Weekly amounts: the form, nothing typed yet", page(ADMIN, ui(ADMIN, "groceries"))],
	[
		"Weekly amounts: the form for an envelope with a change waiting",
		page(ADMIN, ui(ADMIN, "shopping", { input: { amountText: "100", start: "next-week" } })),
	],
	[
		"Weekly amounts: the form, the amount is wrong",
		page(
			ADMIN,
			ui(ADMIN, "groceries", {
				input: { amountText: "lots" },
				errors: { amount: "Enter an amount in dollars and cents, like 12.50." },
			}),
		),
	],
	[
		"Weekly amounts: the form, every field wrong",
		page(
			ADMIN,
			ui(ADMIN, "groceries", {
				input: { amountText: "", start: "" },
				errors: {
					amount: "Enter an amount in dollars and cents, like 12.50.",
					start: "Pick this week or next week.",
				},
			}),
		),
	],
	[
		"Weekly amounts: the form, an amount under what is spent",
		page(ADMIN, ui(ADMIN, "groceries", { input: { amountText: "50" } })),
	],
	[
		"Weekly amounts: the form beside the table (from 56rem)",
		page(ADMIN, ui(ADMIN, "eatingout", { input: { amountText: "90" } }), "table"),
	],
	[
		"Weekly amounts: a save on its way",
		page(
			ADMIN,
			ui(ADMIN, "groceries", {
				input: { amountText: "250" },
				saving: true,
				notice: { kind: "working", title: W.working, lines: [] },
			}),
		),
	],
	["Weekly amounts: after saving", page(ADMIN, ui(ADMIN, undefined, { notice: saved }))],
	[
		"Weekly amounts: after a refusal from the server",
		page(
			ADMIN,
			ui(ADMIN, "groceries", {
				errors: { amount: "That is already this week's amount. Enter a different amount." },
				notice: { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] },
			}),
		),
	],
	[
		"Weekly amounts: an envelope that changed first",
		page(
			ADMIN,
			ui(ADMIN, undefined, {
				notice: {
					kind: "gone",
					title: W.staleTitle,
					lines: ["That envelope changed since you opened it. The list has been read again."],
				},
			}),
		),
	],
	[
		"Weekly amounts: a call that failed",
		page(
			ADMIN,
			ui(ADMIN, "groceries", {
				notice: { kind: "problem", title: W.problemTitle, lines: [W.unreachable] },
			}),
		),
	],
];

/** Every state, in the order the gallery shows them (captions start with the page's name, as the Envelopes states' do). */
export const weeklyAmountStates = (): readonly (readonly [string, ComponentChildren])[] =>
	states().map(([title, node]): readonly [string, ComponentChildren] => {
		const caption = `Envelopes page: ${title}`;
		return [
			caption,
			/\btable\b|56rem/.test(title) ? (
				<div class="gallery-scroll" role="region" tabIndex={0} aria-label={`${caption}, scrolls sideways`}>
					{node}
				</div>
			) : (
				node
			),
		];
	});
