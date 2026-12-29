/**
 * The Ask Bob page's states for `/gallery`: each is the pure `BobView` on made-up words (a sample household: nothing here is
 * real data, and none of it is the mock household). Kept out of `Gallery.tsx` so that file stays a list.
 */

import { BOB_QUESTION_MAX } from "@home-budget/core";
import type { ComponentChildren } from "preact";
import type { BobSuggestion } from "./data/data-source.ts";
import { backWhen, charactersLeft } from "./pages/bob/bob-lines.ts";
import { BOB_WORDS as W } from "./pages/bob/bob-words.ts";
import type { ChipsState, Turn } from "./pages/bob/bob-controller.ts";
import type { ProposalState } from "./pages/bob/bob-proposals.ts";
import { BobView, type BobUi } from "./pages/bob/BobPage.tsx";

/** Thu Dec 3 2026, 10:00 in New York. */
const NOW = new Date("2026-12-03T15:00:00Z");

const MEMBER_CHIPS: readonly BobSuggestion[] = [
	{ id: "next-payday", text: "When is the next payday?" },
	{ id: "left-this-week", text: "What is left in each envelope?" },
];
const ADMIN_CHIPS: readonly BobSuggestion[] = [
	{ id: "checking-today", text: "How much is in checking today?" },
	{ id: "tightest-day", text: "Why is the tightest day so low?" },
	...MEMBER_CHIPS,
	{ id: "funds", text: "How are the funds doing?" },
	{ id: "bills-coming", text: "What bills are coming up?" },
	{ id: "week-ahead", text: "What's coming up this week?" },
	{ id: "plan-savings", text: "Can you plan savings for something?" },
];

const ready = (chips: readonly BobSuggestion[]): ChipsState => ({ kind: "ready", chips });

const turn = (id: number, question: string, text: string, extra: Partial<Turn> = {}): Turn => ({
	id,
	question,
	answer: { kind: "answer", text },
	...extra,
});

const NEXT_PAYDAY = turn(
	1,
	"When is the next payday?",
	"Next payday is Fri, Dec 4, with $1,000.00 coming in.",
);
const ENVELOPES = turn(
	2,
	"What is left in each envelope?",
	[
		"This week runs Tue, Dec 1 to Mon, Dec 7.",
		"Groceries: $120.00 left, of $200.00.",
		"Shopping: $50.00 left, of $60.00.",
		"Eating out: $40.00 left, of $70.00.",
	].join("\n"),
);

const WEEK_AHEAD = turn(
	9,
	"What's coming up this week?",
	[
		"3 bills due this week, $300.00 in all; balance dips to $180.00 on Sat, Dec 5, under the $200.00 cushion.",
		"Fri, Dec 4: Rent, \u2212$250.00.",
		"Sat, Dec 5: A private bill, \u2212$40.00.",
		"Sun, Dec 6: A planned bill, \u2212$10.00.",
	].join("\n"),
);

/** Made-up suggestions (the words are the kind core writes; nothing here is the sample household). */
const ONE_CHARGE = {
	id: "bp_one",
	label: "Add the charge",
	text: 'Add $12.50 for "Corner Market" on Thu, Dec 3 to Groceries.',
};
const PLAN_CHOICES = [
	{
		id: "bp_steady",
		label: "Steady",
		text: 'Start a plan for "laptop". It costs $400.00 and $0.00 is already saved. Set aside $100.00 each paycheck. The money stays in checking, held back from spending. Shared: the other person sees it too.',
	},
	{
		id: "bp_date",
		label: "By your date",
		text: 'Start a plan for "laptop". It costs $400.00 and $0.00 is already saved. Set aside $200.00 each paycheck. You want it by Fri, Jan 15, 2027. The money stays in checking, held back from spending. Shared: the other person sees it too.',
	},
] as const;
const proposalTurn = (
	id: number,
	question: string,
	intro: string,
	choices: readonly { id: string; label: string; text: string }[],
): Turn => ({
	id,
	question,
	answer: { kind: "proposal", text: intro, choices, expiresAt: "2026-12-03T15:15:00.000Z" },
});
const CHARGE_TURN = proposalTurn(
	7,
	"add a charge of $12.50 at Corner Market on Groceries",
	"Here is the charge I would add. Nothing is saved until you confirm.",
	[ONE_CHARGE],
);
const PLAN_TURN = proposalTurn(
	8,
	"I want to buy a laptop for $400",
	"Here are two ways to save for it. Pick one to start it. Nothing is saved until you confirm.",
	PLAN_CHOICES,
);
const PROPOSAL_FRESH: ProposalState = {
	picked: undefined,
	working: undefined,
	outcome: undefined,
	undone: undefined,
	unreachable: false,
};
const withState = (turn: Turn, state: Partial<ProposalState>): Partial<BobUi> => ({
	turns: [turn],
	proposals: new Map([[turn.id, { ...PROPOSAL_FRESH, ...state }]]),
});

/** The view with every press doing nothing: a gallery state only shows. */
function view(chips: ChipsState, ui: Partial<BobUi> = {}, foldOpen?: boolean): ComponentChildren {
	const draft = ui.draft ?? "";
	const full: BobUi = {
		draft,
		left: charactersLeft(draft.length, BOB_QUESTION_MAX),
		submitReason: draft.trim() === "" ? W.submitEmpty : undefined,
		turns: [],
		pending: undefined,
		failed: undefined,
		focus: { id: "none", seq: 0 },
		onDraft: () => undefined,
		onSubmit: () => undefined,
		onChip: () => undefined,
		onRetry: () => undefined,
		proposals: new Map(),
		onPick: () => undefined,
		onConfirm: () => undefined,
		onCancel: () => undefined,
		onUndo: () => undefined,
		...ui,
	};
	return (
		<div class="bob">
			<BobView chips={chips} foldOpen={foldOpen} ui={full} onChipsRetry={() => undefined} />
		</div>
	);
}

/**
 * Every `/gallery` state of the Ask Bob page: the suggested questions, the answers and failures, and a suggestion from
 * offered through saved, undone or refused.
 */
export function bobStates(): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	const resting = backWhen("2026-12-04T14:00:00Z", NOW, "America/New_York");
	const back = resting?.kind === "at" ? W.backTime(resting.time) : undefined;
	const typed = "What is left in the groceries envelope this week?";
	return [
		{
			title:
				"First visit: the suggested questions in a shut fold, nothing asked yet (the button says why it can't be pressed)",
			node: view(ready(ADMIN_CHIPS)),
		},
		{
			title: "The fold of suggested questions open",
			node: view(ready(ADMIN_CHIPS), {}, true),
		},
		{
			title: "Member view: the same suggested questions (both people have every question)",
			node: view(ready(ADMIN_CHIPS)),
		},
		{ title: "Suggested questions loading", node: view({ kind: "loading" }) },
		{ title: "Suggested questions couldn't load (typing still works)", node: view({ kind: "error" }) },
		{
			title: "A question typed (the button can be pressed)",
			node: view(ready(ADMIN_CHIPS), { draft: typed }),
		},
		{
			title: "A question near the length limit (the counter shows)",
			node: view(ready(ADMIN_CHIPS), { draft: "x".repeat(BOB_QUESTION_MAX - 12) }),
		},
		{
			title: "Loading: Bob is thinking (the question sits above, the button says why it waits)",
			node: view(ready(ADMIN_CHIPS), {
				pending: "When is the next payday?",
				submitReason: W.submitBusy,
			}),
		},
		{
			title: "Answer",
			node: view(ready(ADMIN_CHIPS), { turns: [NEXT_PAYDAY] }),
		},
		{
			title: "A multi-line answer (each line kept, newest conversation on top)",
			node: view(ready(ADMIN_CHIPS), { turns: [NEXT_PAYDAY, ENVELOPES] }),
		},
		{
			title:
				"A week-ahead answer (the bills by day, a private one with its amount only, and the lowest balance)",
			node: view(ready(ADMIN_CHIPS), { turns: [WEEK_AHEAD] }),
		},
		{
			title: "Resting: a friendly line and when Bob is back, on the household's clock",
			node: view(ready(ADMIN_CHIPS), {
				turns: [
					{
						id: 3,
						question: "Why is the tightest day so low?",
						answer: {
							kind: "resting",
							text: "I've answered a lot today and I'm taking a rest. I'll be back tomorrow.",
							resetsAt: "2026-12-04T14:00:00Z",
						},
						...(back === undefined ? {} : { back }),
					},
				],
			}),
		},
		{
			title: "Refused (advice Bob doesn't give)",
			node: view(ready(ADMIN_CHIPS), {
				turns: [
					{
						id: 4,
						question: "Which stocks should we buy?",
						answer: {
							kind: "refused",
							text: "I can't help with investing. I can explain what your numbers say.",
						},
					},
				],
			}),
		},
		{
			title: "Refused in the demo (your own question needs the real app)",
			node: view(ready(MEMBER_CHIPS), {
				turns: [
					{
						id: 5,
						question: "How are we doing this month?",
						answer: {
							kind: "refused",
							text: 'Typing your own question needs the real app. This demo answers the suggested questions and a plain "Can I spend $12.50?", so pick one of those.',
						},
					},
				],
			}),
		},
		{
			title: "Unavailable (Bob couldn't read the numbers)",
			node: view(ready(ADMIN_CHIPS), {
				turns: [
					{
						id: 6,
						question: "How much is in checking today?",
						answer: {
							kind: "unavailable",
							text: "I can't read the numbers right now. Try again in a little while.",
						},
					},
				],
			}),
		},
		{
			title: "Network error (Try again sends the same question)",
			node: view(ready(ADMIN_CHIPS), {
				failed: {
					question: "How are the funds doing?",
					lines: ["Can't reach the server right now.", W.errorBody],
					from: { kind: "chip", id: "funds" },
				},
			}),
		},
		{
			title: "Suggestion: one thing to confirm (Confirm and Cancel, exactly what would be saved)",
			node: view(ready(MEMBER_CHIPS), withState(CHARGE_TURN, { picked: "bp_one" })),
		},
		{
			title: "Suggestion: choices, none picked yet (Confirm says why it waits)",
			node: view(ready(MEMBER_CHIPS), withState(PLAN_TURN, {})),
		},
		{
			title: "Suggestion: choices, one picked",
			node: view(ready(MEMBER_CHIPS), withState(PLAN_TURN, { picked: "bp_date" })),
		},
		{
			title: "Suggestion: saving (the buttons wait)",
			node: view(ready(MEMBER_CHIPS), withState(CHARGE_TURN, { picked: "bp_one", working: "confirm" })),
		},
		{
			title: "Suggestion: saved, with Undo",
			node: view(
				ready(MEMBER_CHIPS),
				withState(CHARGE_TURN, {
					picked: "bp_one",
					outcome: {
						result: "saved",
						message: "Added $12.50 for Corner Market.",
						undo: {
							id: "bp_undo",
							label: "Undo",
							text: "Take back the charge I just added. It is archived, not deleted.",
						},
					},
				}),
			),
		},
		{
			title: "Suggestion: saved, then undone",
			node: view(
				ready(MEMBER_CHIPS),
				withState(CHARGE_TURN, {
					picked: "bp_one",
					outcome: {
						result: "saved",
						message: "Added $12.50 for Corner Market.",
						undo: { id: "bp_undo", label: "Undo", text: "Take back the charge I just added." },
					},
					undone: { result: "saved", message: "Taken back. The charge is archived." },
				}),
			),
		},
		{
			title: "Suggestion: cancelled",
			node: view(
				ready(MEMBER_CHIPS),
				withState(CHARGE_TURN, {
					picked: "bp_one",
					outcome: { result: "cancelled", message: "That was cancelled, so nothing was saved." },
				}),
			),
		},
		{
			title: "Suggestion: ran out of time",
			node: view(
				ready(MEMBER_CHIPS),
				withState(CHARGE_TURN, {
					picked: "bp_one",
					outcome: {
						result: "expired",
						message: "That suggestion has run out of time (it lasts 15 minutes). Ask me again.",
					},
				}),
			),
		},
		{
			title: "Suggestion: refused when confirmed (the app's own check said no)",
			node: view(
				ready(MEMBER_CHIPS),
				withState(CHARGE_TURN, {
					picked: "bp_one",
					outcome: { result: "refused", message: "Groceries has $5.00 left, so $12.50 doesn't fit." },
				}),
			),
		},
		{
			title: "Suggestion: couldn't reach the server (nothing changed, the buttons are still here)",
			node: view(ready(MEMBER_CHIPS), withState(CHARGE_TURN, { picked: "bp_one", unreachable: true })),
		},
		{
			title: "Member view: a member's answer",
			node: view(ready(MEMBER_CHIPS), { turns: [ENVELOPES] }),
		},
	];
}
