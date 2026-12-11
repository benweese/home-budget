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

/** The view with every press doing nothing: a gallery state only shows. */
function view(chips: ChipsState, ui: Partial<BobUi> = {}): ComponentChildren {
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
		...ui,
	};
	return (
		<div class="bob">
			<BobView chips={chips} ui={full} onChipsRetry={() => undefined} />
		</div>
	);
}

export function bobStates(): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	const resting = backWhen("2026-12-04T14:00:00Z", NOW, "America/New_York");
	const back = resting?.kind === "at" ? W.backTime(resting.time) : undefined;
	const typed = "What is left in the groceries envelope this week?";
	return [
		{
			title:
				"First visit: the suggested questions, nothing asked yet (the button says why it can't be pressed)",
			node: view(ready(ADMIN_CHIPS)),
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
			title: "Member view: a member's answer",
			node: view(ready(MEMBER_CHIPS), { turns: [ENVELOPES] }),
		},
	];
}
