/**
 * The docked Ask Bob box's states for `/gallery`: each is the pure `AskBobDockView` on made-up words (a sample household:
 * nothing here is real data, and none of it is the mock household). Both people have every suggested question, so the
 * Member's states show the same list; the Member's answer shows another person's private envelope the way every shared place
 * does, by its amount alone. Kept out of `Gallery.tsx` so that file stays a list.
 */

import type { ComponentChildren } from "preact";
import type { BobSuggestion } from "./data/data-source.ts";
import { DEMO_FREE_TEXT_WORDS } from "./data/mock-bob-words.ts";
import { AskBobDockView, type AskBobDockViewProps } from "./pages/bob/AskBobDock.tsx";
import type { ChipsState, Failed, Turn } from "./pages/bob/bob-controller.ts";
import { backWhen } from "./pages/bob/bob-lines.ts";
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
const SUGGESTION = turn(3, "I put $50 toward the greenhouse", {
	kind: "proposal",
	text: "Here is the set-aside I would add. Nothing is saved until you confirm.",
	choices: [],
	expiresAt: "2026-12-03T15:15:00.000Z",
});
const FAILED: Failed = {
	question: "When is the next payday?",
	lines: ["Nothing was lost. Check the connection and try again."],
	from: { kind: "dock" },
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
			title: "Ask Bob box: a suggestion that would write something (its Confirm is in Ask Bob)",
			node: dock({ shown: SUGGESTION }),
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
