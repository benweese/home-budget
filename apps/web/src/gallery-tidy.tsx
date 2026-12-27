/**
 * "Tidy up with Bob"'s states for `/gallery`: each is the pure `TidyView` on made-up data (Maple Market and friends, read through
 * core's own checks, so the cards' notes and the summary's lines are the real words). Kept apart from `Gallery.tsx` so that file
 * stays a list.
 */

import {
	aliasCleanupPlan,
	aliasCleanupTotals,
	type AliasesSnapshot,
	type TidyGroup,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { TidyView, type TidyUi } from "./pages/aliases/TidyWithBob.tsx";
import { cardViews, approvalOf, type TidyCard } from "./pages/aliases/tidy-cards.ts";
import type { ConfirmItem, Outcome, TidyBatch, TidyPhase } from "./pages/aliases/tidy-controller.ts";
import { TIDY_WORDS as W } from "./pages/aliases/tidy-words.ts";

const TABLE: AliasesSnapshot = {
	aliases: [
		{ id: "a-1", match: "Maple", merchant: "Maple Market", envelopeId: "groceries", notes: "" },
		{ id: "a-2", match: "Maple Mkt #2", merchant: "Maple Mkt", envelopeId: "groceries", notes: "" },
		{ id: "a-3", match: "Pine & Co", merchant: "Pine & Co.", envelopeId: "shopping", notes: "" },
		{ id: "a-4", match: "Lakeside Diner", merchant: "Lakeside Diner", notes: "" },
		{
			id: "a-5",
			match: "Cobweb",
			merchant: "Cobweb Box",
			envelopeId: "groceries",
			owner: "gomez",
			notes: "",
		},
		{
			id: "a-6",
			match: "Cobweb Subscription",
			merchant: "Cobweb Box Co",
			envelopeId: "shopping",
			owner: "morticia",
			cardPayment: true,
			notes: "",
		},
	],
	envelopes: [
		{ value: "groceries", label: "Groceries" },
		{ value: "shopping", label: "Shopping" },
	],
	people: [
		{ value: "gomez", label: "Gomez" },
		{ value: "morticia", label: "Morticia" },
	],
	movements: [],
	words: {
		virtualCard: { start: "VCX", marker: "VCARDCO" },
		debitLeads: ["Purchase authorized on"],
		cardWord: "Card",
		placeCodes: ["NJ", "NY"],
		transferWords: ["transfer"],
	},
	lines: [],
};

const G1: TidyGroup = {
	id: "g1",
	keepId: "a-1",
	name: "Maple Market",
	aliasIds: ["a-1", "a-2"],
	bankNames: ["MPL MKT 12"],
};
const G2: TidyGroup = {
	id: "g2",
	keepId: "a-3",
	name: "Pine & Co.",
	aliasIds: ["a-3"],
	bankNames: ["PINE AND CO 8812", "PNE CO 4"],
};
const G3: TidyGroup = {
	id: "g3",
	name: "Acorn Bakery",
	aliasIds: [],
	bankNames: ["Acorn Bakery 3", "ACORN BAKERY 9"],
};
// The name is another alias's: core refuses it, and the card says why.
const G4: TidyGroup = {
	id: "g4",
	keepId: "a-4",
	name: "Maple Market",
	aliasIds: ["a-4"],
	bankNames: ["Lakeside Grill 2"],
};
// The two aliases disagree on envelope, owner and Card payment: the card says so, and nothing ticks it for the admin.
const G5: TidyGroup = {
	id: "g5",
	name: "Cobweb Box",
	aliasIds: ["a-5", "a-6"],
	bankNames: [],
};
const GROUPS: readonly TidyGroup[] = [G1, G2, G3, G4, G5];

const card = (group: TidyGroup, ticked: boolean): TidyCard => ({ group, name: group.name, ticked });
const noop = (): void => undefined;

const BATCH: TidyBatch = { looked: 9, dropped: 0, remaining: 0 };

function ui(phase: TidyPhase, over: Partial<TidyUi> = {}, cards: readonly TidyCard[] = []): TidyUi {
	return {
		phase,
		cards: cardViews(cards, TABLE),
		batch: undefined,
		problem: undefined,
		totals: { groups: 0, archives: 0, spellings: 0, creates: 0 },
		focus: { id: "", seq: 0 },
		onStart: noop,
		onName: noop,
		onTick: noop,
		onTickAll: noop,
		onSkip: noop,
		onApply: noop,
		onBack: noop,
		onConfirm: noop,
		onContinue: noop,
		onNext: noop,
		onClose: noop,
		...over,
	};
}

const confirmItems = (ids: readonly string[]): ConfirmItem[] =>
	GROUPS.filter((g) => ids.includes(g.id)).map((group) => ({
		id: group.id,
		name: group.name,
		plan: aliasCleanupPlan(TABLE, approvalOf(card(group, true))),
	}));

const done: Outcome = {
	id: "g1",
	name: "Maple Market",
	status: "done",
	archived: 1,
	added: 1,
	created: false,
};

const view = (u: TidyUi): ComponentChildren => <TidyView ui={u} />;

/** Every `/gallery` state of Tidy up with Bob, from idle to applied, as [caption, content] pairs. */
export function tidyStates(): [string, ComponentChildren][] {
	const all = GROUPS.map((g) => card(g, false));
	const ticked = [card(G1, true), card(G2, false), card(G3, true), card(G4, true)];
	const confirmed = confirmItems(["g1", "g3", "g4"]);
	const totals = aliasCleanupTotals(confirmed.map((i) => i.plan));
	const proposals: TidyPhase = { kind: "proposals" };
	return [
		["Tidy up: idle (what is sent, and that it only suggests)", view(ui({ kind: "idle" }))],
		["Tidy up: Bob is reading", view(ui({ kind: "running", next: false }))],
		["Tidy up: Bob is reading the next batch", view(ui({ kind: "running", next: true }))],
		[
			"Tidy up: Bob is resting",
			view(
				ui({
					kind: "resting",
					text: "I'm resting for now: the model shares a daily allowance, and today's is used up. It starts over at 7:00 PM today.",
				}),
			),
		],
		[
			"Tidy up: the model isn't available",
			view(
				ui({
					kind: "problem",
					why: "unavailable",
					text: "Bob's model isn't available right now, so there is nothing to propose. Nothing was changed. Try again later.",
				}),
			),
		],
		[
			"Tidy up: Bob's answer couldn't be read",
			view(
				ui({
					kind: "problem",
					why: "junk",
					text: "Bob couldn't read his own answer: try again. Nothing was changed.",
				}),
			),
		],
		[
			"Tidy up: the server couldn't be reached",
			view(ui({ kind: "problem", why: "unreachable", text: W.unreachable })),
		],
		["Tidy up: nothing to tidy (the last batch)", view(ui({ kind: "nothing" }, { batch: BATCH }))],
		[
			"Tidy up: nothing to tidy here, more batches left",
			view(ui({ kind: "nothing" }, { batch: { looked: 120, dropped: 0, remaining: 31, next: "cursor" } })),
		],
		["Tidy up: Bob's suggestions, nothing ticked", view(ui(proposals, { batch: BATCH }, all))],
		[
			"Tidy up: suggestions with some ticked, one that can't be applied, more batches and a thrown-away group",
			view(ui(proposals, { batch: { looked: 120, dropped: 2, remaining: 31, next: "cursor" } }, ticked)),
		],
		[
			"Tidy up: a group whose aliases disagree (a warning, left unticked)",
			view(ui(proposals, { batch: BATCH }, [card(G5, false), card(G1, false)])),
		],
		["Tidy up: one suggestion left", view(ui(proposals, { batch: BATCH }, [card(G3, true)]))],
		[
			"Tidy up: checking the ticked groups could not run",
			view(ui(proposals, { batch: BATCH, problem: W.unreachable }, ticked)),
		],
		["Tidy up: checking the ticked groups", view(ui({ kind: "checking" }, {}, ticked))],
		[
			"Tidy up: the summary before applying",
			view(ui({ kind: "confirm", items: confirmed }, { totals }, ticked)),
		],
		[
			"Tidy up: the summary for a group whose aliases disagree (every alias's change is listed)",
			view(
				ui(
					{ kind: "confirm", items: confirmItems(["g5"]) },
					{ totals: aliasCleanupTotals(confirmItems(["g5"]).map((i) => i.plan)) },
					[card(G5, true)],
				),
			),
		],
		[
			"Tidy up: the summary when nothing can be applied",
			view(ui({ kind: "confirm", items: confirmItems(["g4"]) }, {}, ticked)),
		],
		["Tidy up: applying", view(ui({ kind: "applying", at: 2, of: 3 }, {}, ticked))],
		[
			"Tidy up: done, more suggestions waiting",
			view(
				ui(
					{
						kind: "applied",
						outcomes: [
							done,
							{ ...done, id: "g3", name: "Acorn Bakery", archived: 0, added: 2, created: true },
						],
					},
					{ batch: BATCH },
					[card(G2, false)],
				),
			),
		],
		[
			"Tidy up: done, and a next batch to run",
			view(
				ui(
					{ kind: "applied", outcomes: [done] },
					{ batch: { looked: 120, dropped: 0, remaining: 31, next: "cursor" } },
				),
			),
		],
		[
			"Tidy up: done with some groups left undone",
			view(
				ui(
					{
						kind: "applied",
						outcomes: [
							done,
							{
								id: "g2",
								name: "Pine & Co.",
								status: "partial",
								archived: 1,
								added: 0,
								created: false,
								reason: '"PNE CO 4" already has these words.',
								leftover: ["PNE CO 4", "PINE AND CO 8812"],
								keepId: "a-3",
							},
							{
								id: "g4",
								name: "Maple Market",
								status: "failed",
								archived: 0,
								added: 0,
								created: false,
								reason: "That alias is already gone.",
							},
							{ id: "g3", name: "Acorn Bakery", status: "not-tried", archived: 0, added: 0, created: false },
						],
					},
					{ batch: BATCH },
					[card(G3, true)],
				),
			),
		],
	];
}
