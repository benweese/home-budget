/**
 * The Cards page's states for `/gallery`: each is the pure `CardsView` on made-up data (not the demo household's: the real build
 * must not carry it), read through core's own view models and look-up, so the words are the real ones, with the form, the End box,
 * the notices and the look-up's answers set by hand. Kept out of `Gallery.tsx` so that file stays a list.
 */

import {
	cardBasis,
	cardFormFor,
	cardLookup,
	cardsPage,
	parseIsoDate,
	type CardRecord,
	type CardsSnapshot,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { CardsView, type CardsUi } from "./pages/cards/CardsPage.tsx";
import { BLANK_FORM, type CardFormValues } from "./pages/cards/cards-controller.ts";
import { cardsList } from "./pages/cards/cards-list.ts";
import { CARDS_WORDS as W } from "./pages/cards/cards-words.ts";

const day = parseIsoDate;

/** Made-up people, bank words and aliases, and a "today" in the middle of the year. */
const BASE: Omit<CardsSnapshot, "cards"> = {
	today: day("2026-12-03"),
	people: [
		{ value: "alex", label: "Alex" },
		{ value: "sam", label: "Sam" },
	],
	aliases: [
		{ match: "Maple Market", merchant: "Maple Market" },
		{ match: "Union Card", merchant: "Union Card", cardPayment: true },
		{ match: "Hobby Depot", merchant: "Hobby Depot", owner: "alex" },
	],
	movements: [{ match: "to mortgage", moneyOut: "mortgage payback" }],
	words: {
		virtualCard: { start: "VCX", marker: "VCARDCO" },
		debitLeads: ["Purchase authorized on"],
		cardWord: "Card",
		placeCodes: ["NJ", "NY"],
		transferWords: ["transfer"],
	},
	virtualCardOwner: "sam",
};
const ROWS: readonly CardRecord[] = [
	{ id: "c-1", last4: "4242", owner: "alex", notes: "The everyday card." },
	{ id: "c-2", last4: "7007", owner: "sam", to: day("2026-09-30"), notes: "Replaced in the autumn." },
	{ id: "c-3", last4: "7118", owner: "sam", from: day("2026-10-01"), notes: "The replacement for 7007." },
	{ id: "c-4", last4: "9090", owner: "alex", from: day("2027-01-15"), notes: "" },
];
const LIST: CardsSnapshot = { ...BASE, cards: ROWS };
/** One card, in use: Show: Ended has nothing to show. */
const EMPTY_ENDED: CardsSnapshot = { ...BASE, cards: ROWS.slice(0, 1) };
const EMPTY: CardsSnapshot = { ...BASE, cards: [] };
const PROBLEMS: CardsSnapshot = {
	...BASE,
	cards: [
		...ROWS,
		// The same card as c-1 for days it already covers, a card that isn't four digits, a last day before the first, and an
		// owner who isn't one of the people any more.
		{ id: "c-5", last4: "4242", owner: "sam", from: day("2026-06-01"), notes: "" },
		{ id: "c-6", last4: "42", owner: "alex", notes: "" },
		{ id: "c-7", last4: "5151", owner: "alex", from: day("2026-05-01"), to: day("2026-04-01"), notes: "" },
		{ id: "c-8", last4: "6262", owner: "nobody", notes: "" },
	],
};

const UI: CardsUi = {
	filter: "",
	show: "all",
	showEnded: false,
	editing: undefined,
	editingRow: undefined,
	form: BLANK_FORM,
	errors: {},
	warnings: [],
	saving: false,
	ending: undefined,
	endError: undefined,
	endingNow: undefined,
	confirmingRemove: undefined,
	removing: undefined,
	notice: undefined,
	stale: false,
	lookText: "",
	lookDay: "",
	lookMoneyIn: false,
	lookResult: undefined,
	onFilter: () => {},
	onShow: () => {},
	onShowProblems: () => {},
	onClearSearch: () => {},
	onShowAll: () => {},
	onGoToField: () => {},
	onShowEnded: () => {},
	onAdd: () => {},
	onEdit: () => {},
	onField: () => {},
	onSave: () => {},
	onCancel: () => {},
	onOpenEnd: () => {},
	onEndDay: () => {},
	onConfirmEnd: () => {},
	onClearEnd: () => {},
	onCancelEnd: () => {},
	onAskRemove: () => {},
	onCancelRemove: () => {},
	onRemove: () => {},
	onLookText: () => {},
	onLookDay: () => {},
	onLookMoneyIn: () => {},
	onLook: () => {},
	onClearLook: () => {},
	onRefresh: () => {},
};
const FOCUS = { id: "status", seq: 0 } as const;

/** The page in one state: `snapshot` is the table, `ui` what is typed and said, `layout` the compact list (a phone) or the table with the form beside it (from 56rem). */
function view(
	snapshot: CardsSnapshot,
	ui: Partial<CardsUi> = {},
	layout: "list" | "table" = "list",
): ComponentChildren {
	const merged = { ...UI, ...ui };
	const page = cardsPage(snapshot, { filter: merged.filter, showEnded: merged.showEnded });
	// The row the form is open on, worded from the whole table, as the page's controller does.
	const open = merged.editing;
	const editingRow =
		open?.kind === "edit"
			? cardsPage(snapshot, { showEnded: true }).rows.find((row) => row.id === open.id)
			: undefined;
	return (
		<CardsView
			state="ready"
			message=""
			view={page}
			list={cardsList(page, merged.show, snapshot.cards.length)}
			layout={layout}
			ui={{ ...merged, editingRow }}
			focus={FOCUS}
			onRetry={() => {}}
		/>
	);
}

/** The form open on `values` (for the row `id` when given). */
function editor(
	snapshot: CardsSnapshot,
	values: Partial<CardFormValues>,
	id?: string,
	ui: Partial<CardsUi> = {},
	layout: "list" | "table" = "list",
): ComponentChildren {
	const row = snapshot.cards.find((c) => c.id === id);
	return view(
		snapshot,
		{
			editing: row === undefined ? { kind: "new" } : { kind: "edit", id: row.id, basis: cardBasis(row) },
			form: { ...BLANK_FORM, ...(row === undefined ? {} : cardFormFor(row)), ...values },
			...ui,
		},
		layout,
	);
}

/** The change form open on the card `id`, with whatever the page holds beside it (an End box, a Remove question). */
const changing = (
	id: string,
	ui: Partial<CardsUi> = {},
	layout: "list" | "table" = "list",
): ComponentChildren => editor(LIST, {}, id, ui, layout);

/** An End box's day for the card `id`, as the page opens it. */
const endBox = (id: string, day: string): Partial<CardsUi> => {
	const row = ROWS.find((r) => r.id === id) ?? { id, last4: "", owner: "", notes: "" };
	return { ending: { id, basis: cardBasis(row), day } };
};

/**
 * A state drawn in the wide layout (a table, a panel beside or under the list) is wider than a phone's screen, and the gallery shows it
 * at any width: it sits in a labelled region that scrolls sideways on its own, so the page itself never does. (The real page only
 * draws the wide layout from 56rem, so it never needs this.)
 */
const scrolled = (caption: string, shown: ComponentChildren): ComponentChildren => (
	<div class="gallery-scroll" role="region" tabIndex={0} aria-label={`${caption}, scrolls sideways`}>
		{shown}
	</div>
);

const looked = (
	snapshot: CardsSnapshot,
	text: string,
	options: { readonly day?: string; readonly moneyIn?: boolean } = {},
): Partial<CardsUi> => {
	const input = { text, day: options.day ?? "", moneyIn: options.moneyIn ?? false };
	return {
		lookText: input.text,
		lookDay: input.day,
		lookMoneyIn: input.moneyIn,
		lookResult: cardLookup(snapshot, input),
	};
};

const NEW_CARD = { last4: "5555", owner: "alex" } as const;

/** Every state, in the order the gallery shows them: a caption and the page in that state. */
export const cardsStates = (): readonly (readonly [string, ComponentChildren])[] =>
	// Every caption starts with the page's name: a landmark's name is its caption plus its heading, and the Aliases states have
	// "The list" and more of the same words.
	cardsStatesNamed().map(([title, node]) => [`Cards page: ${title}`, node]);

const cardsStatesNamed = (): readonly (readonly [string, ComponentChildren])[] =>
	cardsStatesRaw().map((state): readonly [string, ComponentChildren] => [
		state[0],
		/\btable\b|56rem/.test(state[0]) ? scrolled(state[0], state[1]) : state[1],
	]);

const cardsStatesRaw = (): readonly (readonly [string, ComponentChildren])[] => [
	["The list", view(LIST)],
	["The list as a table (from 56rem)", view(LIST, {}, "table")],
	["The list with the ended cards shown", view(LIST, { showEnded: true })],
	["No cards yet", view(EMPTY)],
	["Rows that need fixing", view(PROBLEMS)],
	["Show: Needs fixing, nothing to fix", view(LIST, { show: "fixing" })],
	["Show: Ended, none ended", view(EMPTY_ENDED, { show: "ended", showEnded: true })],
	["A filter with some rows", view(LIST, { filter: "sam", showEnded: true })],
	["A filter that finds nothing", view(LIST, { filter: "zzzz" })],
	["The add form, nothing typed yet", editor(LIST, {})],
	[
		"The add form, every field wrong",
		editor(LIST, { last4: "12", notes: "n".repeat(250) }, undefined, {
			errors: {
				last4: "Use exactly 4 digits, 0 to 9. Keep a zero at the start if the card has one.",
				owner: "Pick who the card belongs to.",
				from: "Pick a real day, or leave it empty for since always.",
				to: "The last day can't be before the first day.",
				notes: "Keep the notes to 200 characters or fewer.",
			},
		}),
	],
	["The add form, ready to save", editor(LIST, NEW_CARD)],
	[
		"The change form, with its heads-up and End or remove",
		editor(LIST, { owner: "sam" }, "c-1", {
			warnings: [
				"Entries already placed keep the owner they have. Only bank lines read from now on use this change.",
			],
		}),
	],
	["The change form beside the table (from 56rem)", changing("c-3", {}, "table")],
	[
		"The add form, a change on its way",
		editor(LIST, NEW_CARD, undefined, {
			saving: true,
			notice: { kind: "working", title: W.workingSave, lines: [] },
		}),
	],
	["After saving", view(LIST, { notice: { kind: "saved", title: W.saved("Card ending 5555"), lines: [] } })],
	[
		"After a refusal from the server",
		editor(LIST, NEW_CARD, undefined, {
			errors: { last4: "Server words for the card." },
			notice: { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] },
		}),
	],
	["The End box in the form, a card in use", changing("c-1", endBox("c-1", "2026-12-31"))],
	[
		"The End box in the form, a card with a last day",
		changing("c-2", { ...endBox("c-2", "2026-09-30"), showEnded: true }),
	],
	[
		"The End box in the form, a day that isn't allowed",
		changing("c-3", {
			...endBox("c-3", "2026-09-01"),
			endError: "It can't end before it starts (Oct 1, 2026).",
		}),
	],
	[
		"After ending a card",
		view(LIST, {
			notice: {
				kind: "ended",
				title: W.ended("Card ending 4242", "Through Dec 31, 2026"),
				lines: ["A replacement card can start on Jan 1, 2027, the day after."],
			},
		}),
	],
	["Remove asking first, in the form", changing("c-4", { confirmingRemove: "c-4" })],
	[
		"After removing",
		view(LIST, {
			notice: { kind: "removed", title: W.removed("Card ending 9090"), lines: [W.removedBody] },
		}),
	],
	[
		"A card that changed since it was opened",
		view(LIST, {
			notice: {
				kind: "gone",
				title: W.staleNoticeTitle,
				lines: ["That card changed since you opened it, so nothing was saved. The list has been read again."],
			},
		}),
	],
	[
		"A call that failed",
		view(LIST, { notice: { kind: "problem", title: W.problemTitle, lines: [W.unreachable] } }),
	],
	["The list may be out of date", view(LIST, { stale: true })],
	[
		"Look up, a card in use",
		view(LIST, looked(LIST, "Purchase authorized on 12/03 MAPLE MARKET NJ Card 4242")),
	],
	[
		"Look up, a card on a day it was the other one's",
		view(LIST, looked(LIST, "Purchase authorized on 09/20 MAPLE MARKET NJ Card 7007", { day: "2026-09-20" })),
	],
	[
		"Look up, a card that changed hands",
		view(LIST, looked(LIST, "Purchase authorized on 12/03 MAPLE MARKET NJ Card 7118")),
	],
	[
		"Look up, a card nobody listed",
		view(LIST, looked(LIST, "Purchase authorized on 12/03 MAPLE MARKET NJ Card 3333")),
	],
	[
		"Look up, a card with a problem",
		view(PROBLEMS, looked(PROBLEMS, "Purchase authorized on 12/03 MAPLE MARKET NJ Card 4242")),
	],
	[
		"Look up, an alias gives it an owner",
		view(LIST, looked(LIST, "Purchase authorized on 12/03 HOBBY DEPOT NJ Card 4242")),
	],
	["Look up, a payment to a household card", view(LIST, looked(LIST, "Union Card payment thank you"))],
	["Look up, a money movement", view(LIST, looked(LIST, "Online transfer to mortgage escrow"))],
	[
		"Look up, no card number on the line",
		view(LIST, looked(LIST, "Purchase authorized on 12/03 MAPLE MARKET NJ")),
	],
	["Look up, a day that isn't real", view(LIST, looked(LIST, "Card 4242", { day: "2026-13-45" }))],
	["Look up, nothing pasted", view(LIST, looked(LIST, ""))],
	[
		"Loading",
		<CardsView
			state="loading"
			message=""
			view={undefined}
			list={undefined}
			ui={UI}
			focus={FOCUS}
			onRetry={() => {}}
		/>,
	],
	[
		"An error",
		<CardsView
			state="error"
			message={W.unreadable}
			view={undefined}
			list={undefined}
			ui={UI}
			focus={FOCUS}
			onRetry={() => {}}
		/>,
	],
];
