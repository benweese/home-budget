/**
 * Find and fix (MR-180) for `/gallery`: each state is the pure `FindFixView` on made-up lines (not the demo household's: the real
 * build must not carry it), read through core's own words (`bulkEnvelopeChoices`, `bulkFixPreview`, `bulkFixSummary`), with what is
 * typed, picked and said set by hand. Also what the component tests draw.
 */

import {
	BULK_REASONS,
	bulkEnvelopeChoices,
	bulkFixPreview,
	bulkFixSummary,
	EMPTY_SEARCH_FORM,
	parseIsoDate,
	tallyBulk,
	type BulkFixDone,
	type LedgerSearchRow,
	type SearchEnvelopeChoice,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { FindFixView, type FindActions, type FindUi } from "./pages/ledger/find/FindFixView.tsx";
import { PICK } from "./pages/ledger/find/find-fix-controller.ts";

/** The made-up envelopes Find and fix offers in these states. */
export const FIND_CHOICES: readonly SearchEnvelopeChoice[] = [
	{ value: "env-gifts", label: "Gifts" },
	{ value: "env-savings", label: "Birthday fund" },
	{ value: "env-old", label: "Holiday (closed)" },
];

const row = (
	n: number,
	date: string,
	dayText: string,
	name: string,
	cents: number,
	envelopeId: string,
	envelopeLabel: string,
	fix: LedgerSearchRow["fix"],
	stateText = "Posted, locked",
): LedgerSearchRow => ({
	id: `line-${String(n)}`,
	date: parseIsoDate(date),
	dayText,
	name,
	amountCents: cents,
	stateText,
	envelopeId,
	envelopeLabel,
	updatedAt: "v0",
	fix,
});

const BOTH = { ok: true, envelopeIds: ["", "env-gifts", "env-savings", "env-old"] } as const;
const ONLY_NEW = { ok: true, envelopeIds: ["", "env-gifts", "env-savings"] } as const;

/** Six made-up lines: five can be fixed (one only by the newer envelopes), one is money in. */
export const FIND_ROWS: readonly LedgerSearchRow[] = [
	row(1, "2026-03-04", "Wed, Mar 4, 2026", "Cake for Pugsley #bfund", -4_218, "", "No envelope", ONLY_NEW),
	row(2, "2025-12-20", "Sat, Dec 20, 2025", "Wrapping paper #xmas", -1_375, "", "No envelope", BOTH),
	row(3, "2025-12-18", "Thu, Dec 18, 2025", "Cousin Itt gift #xmas", -6_000, "", "No envelope", BOTH),
	row(4, "2025-12-15", "Mon, Dec 15, 2025", "Candles #xmas", -2_240, "env-gifts", "Gifts", BOTH),
	row(5, "2025-11-30", "Sun, Nov 30, 2025", "Bake sale #bfund", -900, "", "No envelope", BOTH),
	row(
		6,
		"2025-11-28",
		"Fri, Nov 28, 2025",
		"Refund for the party hats #xmas",
		1_500,
		"",
		"No envelope",
		{ ok: false, reason: BULK_REASONS.moneyIn },
		"Posted, locked",
	),
];

const noop = (): void => {};
/** Find and fix handlers that do nothing, for drawing a state (the component tests use them too). */
export const FIND_NO_ACTIONS: FindActions = {
	setField: noop,
	search: noop,
	retry: noop,
	more: noop,
	pick: noop,
	pickAll: noop,
	chooseEnvelope: noop,
	review: noop,
	keepThem: noop,
	apply: noop,
	undo: noop,
	dismiss: noop,
	close: noop,
};

/** Find and fix with the made-up lines found and nothing picked; other states spread their changes over it. */
export const FIND_BASE: FindUi = {
	form: EMPTY_SEARCH_FORM,
	errors: {},
	summary: undefined,
	state: { kind: "ready" },
	rows: FIND_ROWS,
	total: FIND_ROWS.length,
	hasMore: false,
	choices: FIND_CHOICES,
	loadingMore: false,
	moreError: undefined,
	stale: false,
	picked: new Set(),
	envelopeChoice: PICK,
	choiceError: undefined,
	offered: bulkEnvelopeChoices([], FIND_CHOICES),
	confirm: undefined,
	applying: false,
	undoing: false,
	outcome: undefined,
	canUndo: false,
	focus: { id: "results", seq: 0 },
};

/** The picked lines' state: `ids` ticked, `envelope` chosen. */
export function findPicked(
	ids: readonly string[],
	envelope: string = PICK,
	extra: Partial<FindUi> = {},
): FindUi {
	const picked = FIND_ROWS.filter((r) => ids.includes(r.id));
	return {
		...FIND_BASE,
		picked: new Set(ids),
		envelopeChoice: envelope,
		offered: bulkEnvelopeChoices(picked, FIND_CHOICES),
		...extra,
	};
}

const LABEL_OF = (value: string): string =>
	value === "" ? "No envelope" : (FIND_CHOICES.find((c) => c.value === value)?.label ?? value);

/** The confirm step for the lines `ids` going to `envelope`. */
export function findConfirm(ids: readonly string[], envelope: string): FindUi {
	const picked = FIND_ROWS.filter((r) => ids.includes(r.id));
	return findPicked(ids, envelope, { confirm: bulkFixPreview(picked, envelope, LABEL_OF(envelope)) });
}

/** What a press answered: `skipped` lines are named in the list. */
export function findDone(fixed: number, stale: number): BulkFixDone {
	const tally = tallyBulk([
		...Array.from({ length: fixed }, () => "fixed" as const),
		...Array.from({ length: stale }, () => "stale" as const),
	]);
	return {
		ok: true,
		batchId: "batch-1",
		envelopeLabel: "Gifts",
		fixed,
		same: 0,
		stale,
		gone: 0,
		refused: 0,
		summary: bulkFixSummary(tally, "Gifts"),
		skipped: Array.from({ length: stale }, (_, i) => ({
			id: `line-${String(i + 2)}`,
			name: FIND_ROWS.at(i + 1)?.name ?? "A line",
			why: "stale" as const,
			message: "It changed meanwhile.",
		})),
	};
}

const view = (ui: FindUi): ComponentChildren => <FindFixView ui={ui} actions={FIND_NO_ACTIONS} />;

/** Every state, with a caption (the gallery's `State` wraps each). */
export function findStates(): readonly (readonly [string, ComponentChildren])[] {
	return [
		["Find and fix: results, nothing picked", view(FIND_BASE)],
		["Find and fix: searching", view({ ...FIND_BASE, state: { kind: "loading" }, rows: [] })],
		[
			"Find and fix: couldn't search",
			view({
				...FIND_BASE,
				state: { kind: "error", message: "Can't reach the server right now." },
				rows: [],
			}),
		],
		[
			"Find and fix: no lines match",
			view({ ...FIND_BASE, form: { ...EMPTY_SEARCH_FORM, tag: "#nothing" }, rows: [], total: 0 }),
		],
		[
			"Find and fix: a mistake in the form",
			view({
				...FIND_BASE,
				form: { ...EMPTY_SEARCH_FORM, from: "2026-03-01", to: "2026-01-01" },
				errors: { to: "The last day can't be before the first day." },
				summary: "Fix the day below and search again.",
			}),
		],
		["Find and fix: more lines to show", view({ ...FIND_BASE, total: 140, hasMore: true })],
		["Find and fix: three lines picked", view(findPicked(["line-1", "line-2", "line-3"]))],
		["Find and fix: an envelope chosen", view(findPicked(["line-2", "line-3"], "env-gifts"))],
		[
			"Find and fix: nothing chosen to put them in",
			view(
				findPicked(["line-2", "line-3"], PICK, {
					choiceError: "Pick an envelope first, or No envelope.",
				}),
			),
		],
		[
			"Find and fix: the question before fixing",
			view(findConfirm(["line-1", "line-2", "line-3", "line-4", "line-5"], "env-savings")),
		],
		["Find and fix: fixing", view({ ...findConfirm(["line-2", "line-3"], "env-gifts"), applying: true })],
		[
			"Find and fix: fixed",
			view({
				...findPicked([]),
				outcome: { kind: "applied", answer: findDone(3, 0) },
				canUndo: true,
			}),
		],
		[
			"Find and fix: some skipped",
			view({
				...findPicked([]),
				outcome: { kind: "applied", answer: findDone(2, 1) },
				canUndo: true,
			}),
		],
		[
			"Find and fix: undone",
			view({
				...findPicked([]),
				outcome: { kind: "undone", message: "Undone. 3 lines are back as they were." },
			}),
		],
		[
			"Find and fix: couldn't reach the server",
			view({
				...findPicked([]),
				outcome: {
					kind: "problem",
					message: "Couldn't reach the server, so nothing was fixed. Try again.",
				},
			}),
		],
		["Find and fix: the list may be out of date", view({ ...FIND_BASE, stale: true })],
	];
}
