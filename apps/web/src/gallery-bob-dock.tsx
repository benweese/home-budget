/**
 * The docked Ask Bob box's states for `/gallery`: each is the pure `AskBobDockView` on made-up words (a sample household:
 * nothing here is real data, and none of it is the mock household). Both people have every suggested question, so the
 * Member's states show the same list; the Member's answer shows another person's private envelope the way every shared place
 * does, by its amount alone. Kept out of `Gallery.tsx` so that file stays a list.
 */

import { BOB_QUESTION_MAX } from "@home-budget/core";
import type { ComponentChildren } from "preact";
import type { BobSuggestion } from "./data/data-source.ts";
import { DEMO_FREE_TEXT_WORDS } from "./data/mock-bob-words.ts";
import { AskBobDockView, type AskBobDockViewProps, type DockProposal } from "./pages/bob/AskBobDock.tsx";
import type { ChipsState, Failed, Turn } from "./pages/bob/bob-controller.ts";
import { backWhen } from "./pages/bob/bob-lines.ts";
import type { ProposalState } from "./pages/bob/bob-proposals.ts";
import { BOB_WORDS as W } from "./pages/bob/bob-words.ts";
import { DOCK_WORDS as D } from "./pages/bob/bob-dock-words.ts";

/** Thu Dec 3 2026, 10:00 in New York. */
const NOW = new Date("2026-12-03T15:00:00Z");

const CHIPS: readonly BobSuggestion[] = [
	{ id: "checking-today", text: "How much is in checking today?" },
	{ id: "tightest-day", text: "Why is the tightest day so low?" },
	{ id: "next-payday", text: "When is the next payday?" },
	{ id: "left-this-week", text: "What is left in each envelope?" },
	{ id: "funds", text: "How are the funds doing?" },
	{ id: "bills-coming", text: "What bills are coming up?" },
	{ id: "week-ahead", text: "What's coming up this week?" },
	{ id: "plan-savings", text: "Can you plan savings for something?" },
];
const ready: ChipsState = { kind: "ready", chips: CHIPS };

const turn = (id: number, question: string, answer: Turn["answer"], extra: Partial<Turn> = {}): Turn => ({
	id,
	question,
	answer,
	...extra,
});

const NEXT_PAYDAY = turn(1, "When is the next payday?", {
	kind: "answer",
	text: "Next payday is Fri, Dec 4, with $1,000.00 coming in.",
});
const ENVELOPES = turn(2, "What is left in each envelope?", {
	kind: "answer",
	text: [
		"This week runs Tue, Dec 1 to Mon, Dec 7.",
		"Groceries: $120.00 left, of $200.00.",
		"Private: $60.00 left, of $100.00.",
		"Eating out: $40.00 left, of $70.00.",
	].join("\n"),
});
const WEEK_AHEAD = turn(9, "What's coming up this week?", {
	kind: "answer",
	text: [
		"3 bills due this week, $300.00 in all; balance dips to $180.00 on Sat, Dec 5, under the $200.00 cushion.",
		"Fri, Dec 4: Rent, \u2212$250.00.",
		"Sat, Dec 5: A private bill, \u2212$40.00.",
		"Sun, Dec 6: A planned bill, \u2212$10.00.",
	].join("\n"),
});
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
): Turn =>
	turn(id, question, { kind: "proposal", text: intro, choices, expiresAt: "2026-12-03T15:15:00.000Z" });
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
const IDLE: DockProposal = {
	state: undefined,
	focus: { id: "none", seq: 0 },
	handlers: {
		onPick: () => undefined,
		onConfirm: () => undefined,
		onCancel: () => undefined,
		onUndo: () => undefined,
	},
};
const UNDO = {
	id: "bp_undo",
	label: "Undo",
	text: "Take back the charge I just added. It is archived, not deleted.",
};

const FAILED: Failed = {
	question: "When is the next payday?",
	lines: ["Can't reach the server right now.", W.errorBody],
};

/** The box with every press doing nothing: a gallery state only shows. */
function dock(over: Partial<AskBobDockViewProps> = {}): ComponentChildren {
	return (
		<AskBobDockView
			chips={ready}
			draft=""
			fieldError={undefined}
			pending={undefined}
			failed={undefined}
			shown={undefined}
			proposal={IDLE}
			onDraft={() => undefined}
			onSubmit={() => undefined}
			onChip={() => undefined}
			onRetry={() => undefined}
			onClose={() => undefined}
			onChipsRetry={() => undefined}
			{...over}
		/>
	);
}

/** The box showing a suggestion, at the point in its life that `state` says. */
const suggestion = (shown: Turn, state: Partial<ProposalState>): ComponentChildren =>
	dock({ shown, proposal: { ...IDLE, state: { ...PROPOSAL_FRESH, ...state } } });

/** Every `/gallery` state of the docked Ask Bob box, from idle through thinking and answered to resting, refused and failed. */
export function dockStates(): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	const resting = backWhen("2026-12-04T14:00:00Z", NOW, "America/New_York");
	const back = resting?.kind === "at" ? W.backTime(resting.time) : undefined;
	return [
		{ title: "Ask Bob box: idle (the suggested questions are in a shut fold)", node: dock() },
		{
			title: "Ask Bob box: the fold open, every suggested question (the same for both people)",
			node: dock({ foldOpen: true }),
		},
		{ title: "Ask Bob box: suggested questions loading", node: dock({ chips: { kind: "loading" } }) },
		{
			title: "Ask Bob box: suggested questions couldn't load (typing still works)",
			node: dock({ chips: { kind: "error" } }),
		},
		{
			title: "Ask Bob box: a question typed",
			node: dock({ draft: "What is left in the groceries envelope this week?" }),
		},
		{ title: "Ask Bob box: Ask pressed with nothing typed", node: dock({ fieldError: D.empty }) },
		{
			title: "Ask Bob box: Bob is thinking",
			node: dock({ pending: "When is the next payday?" }),
		},
		{ title: "Ask Bob box: an answer", node: dock({ shown: NEXT_PAYDAY }) },
		{
			title: "Ask Bob box: one thing to confirm (Confirm and Cancel, exactly what would be saved)",
			node: suggestion(CHARGE_TURN, { picked: "bp_one" }),
		},
		{
			title: "Ask Bob box: choices, none picked yet (Confirm says why it waits)",
			node: suggestion(PLAN_TURN, {}),
		},
		{ title: "Ask Bob box: choices, one picked", node: suggestion(PLAN_TURN, { picked: "bp_date" }) },
		{
			title: "Ask Bob box: saving (the buttons wait)",
			node: suggestion(CHARGE_TURN, { picked: "bp_one", working: "confirm" }),
		},
		{
			title: "Ask Bob box: saved, with Undo",
			node: suggestion(CHARGE_TURN, {
				picked: "bp_one",
				outcome: { result: "saved", message: "Added $12.50 for Corner Market.", undo: UNDO },
			}),
		},
		{
			title: "Ask Bob box: saved, then undone",
			node: suggestion(CHARGE_TURN, {
				picked: "bp_one",
				outcome: { result: "saved", message: "Added $12.50 for Corner Market.", undo: UNDO },
				undone: { result: "saved", message: "Taken back. The charge is archived." },
			}),
		},
		{
			title: "Ask Bob box: suggestion cancelled",
			node: suggestion(CHARGE_TURN, {
				picked: "bp_one",
				outcome: { result: "cancelled", message: "That was cancelled, so nothing was saved." },
			}),
		},
		{
			title: "Ask Bob box: suggestion ran out of time",
			node: suggestion(CHARGE_TURN, {
				picked: "bp_one",
				outcome: {
					result: "expired",
					message: "That suggestion has run out of time (it lasts 15 minutes). Ask me again.",
				},
			}),
		},
		{
			title: "Ask Bob box: refused when confirmed (the app's own check said no)",
			node: suggestion(CHARGE_TURN, {
				picked: "bp_one",
				outcome: { result: "refused", message: "Groceries has $5.00 left, so $12.50 doesn't fit." },
			}),
		},
		{
			title: "Ask Bob box: couldn't reach the server (nothing changed, the buttons are still here)",
			node: suggestion(CHARGE_TURN, { picked: "bp_one", unreachable: true }),
		},
		{
			title: "Ask Bob box: a question near the length limit (the counter shows)",
			node: dock({ draft: "x".repeat(BOB_QUESTION_MAX - 12) }),
		},
		{
			title: "Ask Bob box: a week-ahead answer (the bills by day, a private one with its amount only)",
			node: dock({ shown: WEEK_AHEAD }),
		},
		{
			title: "Ask Bob box: a multi-line answer (another person's private envelope by its amount alone)",
			node: dock({ shown: ENVELOPES }),
		},
		{
			title: "Ask Bob box: resting, with when Bob is back",
			node: dock({
				shown: turn(
					3,
					"Why is the tightest day so low?",
					{
						kind: "resting",
						text: "I've answered a lot today and I'm taking a rest. I'll be back tomorrow.",
						resetsAt: "2026-12-04T14:00:00Z",
					},
					back === undefined ? {} : { back },
				),
			}),
		},
		{
			title: "Ask Bob box: refused (advice Bob doesn't give)",
			node: dock({
				shown: turn(4, "Which stocks should we buy?", {
					kind: "refused",
					text: "I can't help with investing. I can explain what your numbers say.",
				}),
			}),
		},
		{
			title: "Ask Bob box: unavailable",
			node: dock({
				shown: turn(5, "How are the funds doing?", {
					kind: "unavailable",
					text: "I can't read the numbers right now. Try again in a little while.",
				}),
			}),
		},
		{
			title: "Ask Bob box: the demo's answer to a typed question (no model in the demo)",
			node: dock({
				shown: turn(6, "Can we afford a boat?", {
					kind: "refused",
					text: DEMO_FREE_TEXT_WORDS,
				}),
			}),
		},
		{
			title: "Ask Bob box: a network error with Ask again",
			node: dock({ failed: FAILED }),
		},
	];
}
