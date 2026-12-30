/**
 * Made-up Lynx Ledgers for `/gallery`: one household ("Sample 1" the admin, "Wednesday" the member) read through core's
 * `ledgerView` and `ledgerAddForm`, so each state the page can be in is drawn from the real view model. Nothing here is real
 * data, and none of it is the mock household (the API build must not carry that).
 */

import {
	aliasRenameOffer,
	aliasSuggestions,
	ledgerAddCheck,
	ledgerAddForm,
	ledgerEditCheck,
	ledgerEditForm,
	ledgerUnlockCheck,
	ledgerView,
	ledgerWithPlaces,
	LEDGER_ORDER_WORDS,
	parseIsoDate,
	type AliasName,
	type AliasesSnapshot,
	type Envelope,
	type ForecastEntry,
	type ForecastRecurring,
	type IsoDate,
	type LedgerAddForm,
	type LedgerEditForm,
	type LedgerEditRequest,
	type LedgerEntryFacts,
	type LedgerAddRequest,
	type LedgerSnapshot,
	type LedgerView,
	type PickerTag,
} from "@home-budget/core";
import { GALLERY_NOW } from "./gallery-dashboard.ts";
import type { AddTransactionUi } from "./pages/ledger/AddTransaction.tsx";
import type { EditTransactionUi } from "./pages/ledger/EditTransaction.tsx";
import type { LedgerUi } from "./pages/ledger/LedgerView.tsx";

const d = parseIsoDate;
const HOUR = 3_600_000;

const weekly = (id: string, name: string, cents: number): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents }] },
	private: false,
	createdBy: "sample-1",
	builtIn: true,
});

interface Row {
	readonly date: string;
	readonly cents: number;
	readonly note: string;
	readonly status?: ForecastEntry["status"];
	readonly bank?: boolean;
	readonly confirmed?: boolean;
	readonly was?: number;
	/** The day the bank posted it, when it sits on another day. */
	readonly postedOn?: string;
	readonly owner?: string;
	readonly by?: string;
	readonly envelope?: string;
	readonly privateBy?: string;
}

/** Every kind of entry the page shows, over the days around Thu Dec 3 (today). */
const ROWS: readonly Row[] = [
	// Tue Dec 1: everything bank-confirmed and Posted, so the day is locked.
	{
		date: "2026-12-01",
		cents: -8_740,
		note: "Sample market",
		status: "posted",
		bank: true,
		confirmed: true,
		owner: "sample-b",
		envelope: "groceries",
	},
	{
		date: "2026-12-01",
		cents: -3_480,
		note: "Sample pharmacy",
		status: "posted",
		bank: true,
		confirmed: true,
		owner: "sample-b",
	},
	// Wed Dec 2: a locked-looking Posted row, a Pending one.
	{
		date: "2026-12-02",
		cents: -23_000,
		note: "Sample insurance",
		status: "posted",
		bank: true,
		confirmed: true,
		postedOn: "2026-12-03",
	},
	{ date: "2026-12-02", cents: -2_650, note: "Sample diner", status: "pending", bank: true, envelope: "fun" },
	// Today: Charged, Posted by hand (Awaiting the bank), an amount the bank changed, and a payment that needs a note.
	{
		date: "2026-12-03",
		cents: -3_210,
		note: "Sample hardware",
		status: "charged",
		owner: "sample-1",
		by: "sample-1",
		envelope: "fun",
	},
	{
		date: "2026-12-03",
		cents: -1_875,
		note: "Sample bulbs",
		status: "posted",
		// A bank row reconcile hasn't confirmed yet. (A hand-set Posted would keep Tue Dec 1 open: it isn't in the
		// bank's balance. The "hand-set" sample shows that case: `snapshotFor` makes this row typed.)
		bank: true,
		owner: "sample-1",
		by: "sample-1",
	},
	{
		date: "2026-12-03",
		cents: -6_490,
		note: "Sample grocer",
		status: "posted",
		bank: true,
		confirmed: true,
		was: -6_200,
		envelope: "groceries",
	},
	{
		date: "2026-12-03",
		cents: -1_800,
		note: "Venmo",
		status: "posted",
		bank: true,
		confirmed: true,
		owner: "sample-b",
	},
	// Fri Dec 4: plans, one Private of the other person's (withheld), one of the viewer's own.
	{ date: "2026-12-04", cents: -6_000, note: "Sample school trip", by: "sample-1" },
	{
		date: "2026-12-04",
		cents: -4_800,
		note: "Sample birthday gift",
		owner: "sample-b",
		by: "sample-b",
		envelope: "fun",
		privateBy: "sample-b",
	},
	{
		date: "2026-12-04",
		cents: -2_500,
		note: "Sample surprise",
		owner: "sample-1",
		by: "sample-1",
		privateBy: "sample-1",
	},
	// A weekend ahead (a column for each day), with income.
	{
		date: "2026-12-05",
		cents: -3_500,
		note: "Sample market",
		owner: "sample-b",
		by: "sample-b",
		envelope: "groceries",
	},
	{ date: "2026-12-06", cents: -1_000, note: "Sample class", by: "sample-1" },
	{ date: "2026-12-07", cents: 12_500, note: "Sample refund", owner: "sample-1", by: "sample-1" },
];

/** A paycheck on the 4th and a bill on the 10th, so the days around them are placed by the forecast. */
const RECURRING: readonly ForecastRecurring[] = [
	{
		id: "pay",
		name: "Sample pay",
		amountCents: 350_000,
		paycheck: "paycheck",
		kind: "income",
		schedule: { unit: "month", every: 1, day: 4, start: d("2026-01-01"), shift: "none" },
	},
	{
		id: "rent",
		name: "Sample rent",
		amountCents: -120_000,
		kind: "fixed",
		schedule: { unit: "month", every: 1, day: 10, start: d("2026-01-01"), shift: "none" },
	},
];

function entriesOf(rows: readonly Row[]): { entries: ForecastEntry[]; facts: LedgerEntryFacts[] } {
	const entries: ForecastEntry[] = [];
	const facts: LedgerEntryFacts[] = [];
	rows.forEach((row, i) => {
		const id = `gl-${String(i + 1).padStart(2, "0")}`;
		entries.push({
			id,
			date: d(row.date),
			amountCents: row.cents,
			status: row.status ?? (d(row.date) <= d("2026-12-03") ? "charged" : "planned"),
			note: row.note,
			parts: row.envelope === undefined ? [] : [{ envelopeId: row.envelope, cents: Math.abs(row.cents) }],
		});
		facts.push({
			entryId: id,
			source: row.bank === true ? "bank" : "typed",
			confirmed: row.confirmed === true,
			...(row.was === undefined ? {} : { previousAmountCents: row.was }),
			...(row.postedOn === undefined ? {} : { postedOn: d(row.postedOn) }),
			...(row.owner === undefined ? {} : { ownerId: row.owner }),
			...(row.by === undefined ? {} : { createdBy: row.by }),
			...(row.privateBy === undefined ? {} : { privateBy: row.privateBy }),
		});
	});
	return { entries, facts };
}

const BASE = ((): LedgerSnapshot => {
	const { entries, facts } = entriesOf(ROWS);
	return {
		viewerId: "sample-1",
		people: [
			{ id: "sample-1", name: "Sample 1", role: "admin", avatar: "badge-1" },
			{ id: "sample-b", name: "Wednesday", role: "member", avatar: null },
		],
		timeZone: "America/New_York",
		cushionCents: 50_000,
		freshness: { mode: "live", lastLiveOkAt: GALLERY_NOW.getTime() - 5 * HOUR, needsReauth: false },
		tagVocabulary: { envelopes: [], owners: [] },
		escrow: [],
		familyLoanOwed: [],
		ledger: {
			openingCents: 40_000,
			entries,
			recurring: RECURRING,
			envelopes: [
				weekly("groceries", "Groceries", 12_000),
				weekly("fun", "Fun", 4_000),
				// Closed on Dec 2 but not archived yet: still offered for a line on a day it covered (MR-141).
				{
					id: "science",
					name: "Science fair",
					tag: "science",
					kind: "budget",
					cadence: { kind: "custom", start: d("2026-11-20"), end: d("2026-12-31"), cents: 15_000 },
					closedOn: d("2026-12-02"),
					private: false,
					createdBy: "sample-1",
					builtIn: false,
				},
			],
			moves: [],
		},
		entryFacts: facts,
	};
})();

/** The same ledger with "Sample bulbs" set to Posted by hand (typed, not the bank's): the days before it can't lock. */
const HAND_SET: LedgerSnapshot = {
	...BASE,
	entryFacts: BASE.entryFacts.map((f) => (f.entryId === "gl-06" ? { ...f, source: "typed" } : f)),
};

/** The same ledger with the locked "gl-08" line unlocked by the admin (MR-140): Posted, not confirmed, still the bank's. */
const UNLOCKED_SET: LedgerSnapshot = {
	...BASE,
	entryFacts: BASE.entryFacts.map((f) =>
		f.entryId === "gl-08" ? { ...f, confirmed: false, unlocked: true } : f,
	),
};

/** Names the made-up Lynx Ledger that `galleryLedger` builds. */
export type GalleryLedger =
	| "default"
	| "hand-set"
	| "red"
	| "clear"
	| "locked-day"
	| "stale"
	| "empty"
	| "member"
	/** The first day with two lines to move, in its own order (the lines the other way round). */
	| "reordered";

/** The sample ledger with the first day that has two or more lines to move put in the reverse of the usual order. */
const REORDERED: LedgerSnapshot = ((): LedgerSnapshot => {
	const day = ledgerView(BASE, GALLERY_NOW).columns.find((c) => c.order.movable.length >= 2);
	const places = [...(day?.order.movable ?? [])]
		.reverse()
		.map((entryId, sortOrder) => ({ entryId, sortOrder }));
	return ledgerWithPlaces(BASE, places);
})();

function snapshotFor(which: GalleryLedger): LedgerSnapshot {
	switch (which) {
		case "default":
		case "locked-day":
			return BASE;
		case "hand-set":
			return HAND_SET;
		case "red":
			return { ...BASE, ledger: { ...BASE.ledger, openingCents: -80_000 } };
		case "clear":
			return { ...BASE, ledger: { ...BASE.ledger, openingCents: 900_000 } };
		case "stale":
			return { ...BASE, freshness: { ...BASE.freshness, lastLiveOkAt: GALLERY_NOW.getTime() - 40 * HOUR } };
		case "empty":
			return {
				...BASE,
				ledger: { ...BASE.ledger, openingCents: 300_000, entries: [], recurring: [], envelopes: [] },
				entryFacts: [],
			};
		case "member":
			return { ...BASE, viewerId: "sample-b" };
		case "reordered":
			return REORDERED;
	}
}

/** What `galleryLedger` hands the gallery to draw the Ledger page. */
export interface GalleryLedgerPage {
	readonly view: LedgerView;
	readonly form: LedgerAddForm;
	readonly adminName: string;
}

/** The ledger as the page would read it in the given state (the locked day is shown in the middle for "locked-day"). */
export function galleryLedger(which: GalleryLedger, focus?: IsoDate): GalleryLedgerPage {
	const snapshot = snapshotFor(which);
	const view = ledgerView(
		snapshot,
		GALLERY_NOW,
		focus ?? (which === "locked-day" ? d("2026-12-01") : undefined),
	);
	return {
		view,
		form: ledgerAddForm(snapshot, GALLERY_NOW, view.addDefaultDate),
		adminName: "Sample 1",
	};
}

/** Names the state of the add-a-transaction form that `galleryAddUi` builds. */
export type GalleryAdd =
	| "empty"
	| "errors"
	| "income"
	| "added"
	| "locked-day"
	| "adding"
	| "type-ahead"
	| "tags"
	| "tags-picked"
	| "tags-none";

/** Made-up alias names, as the Aliases page holds them (for the type-ahead and the offer after a rename). */
const SAMPLE_NAMES: readonly AliasName[] = [
	{ name: "Sample Grocer", match: "SMPL GROCER" },
	{ name: "Sample Grill", match: "SMPL GRILL" },
	{ name: "Sample Hardware" },
	{ name: "Grove Bakery" },
];

/** The Aliases table behind the offer: one alias named "Sample Grocer". */
const SAMPLE_ALIASES: AliasesSnapshot = {
	aliases: [{ id: "ga-1", match: "SMPL GROCER", merchant: "Sample Grocer", notes: "" }],
	envelopes: [],
	people: [],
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

/** The defined tags the pickers offer in the gallery: made up, none archived. */
const SAMPLE_TAGS: readonly PickerTag[] = [
	{ id: "tag-s1", name: "bill", label: "Bill", archived: false },
	{ id: "tag-s2", name: "subscription", label: "Subscription", archived: false },
	{ id: "tag-s3", name: "gift", label: "Gift", archived: false },
];

const TODAY = "2026-12-03";

/** The form as a person left it, with the words core's check gives for each mistake (never worded here). */
export function galleryAddUi(which: GalleryAdd): AddTransactionUi {
	const base: AddTransactionUi = {
		direction: "out",
		amount: "",
		note: "",
		day: TODAY,
		envelopeId: "",
		isPrivate: false,
		ownerId: "",
		errors: {},
		summary: "",
		openSeq: 0,
		adding: false,
		noticeSeq: 0,
	};
	const refused = (request: LedgerAddRequest): AddTransactionUi => {
		const result = ledgerAddCheck(BASE, request, GALLERY_NOW);
		if (result.ok) return base;
		return {
			...base,
			direction: request.direction,
			amount: request.amountText,
			note: request.note,
			day: request.date,
			envelopeId: request.envelopeId ?? "",
			errors: Object.fromEntries(result.problems.map((p) => [p.field, p.message])),
			summary: result.summary,
		};
	};
	switch (which) {
		case "empty":
			return base;
		case "type-ahead":
			// Typing "sam": the browser's own list under the field offers the alias names that begin with it.
			return { ...base, note: "sam", suggestions: aliasSuggestions(SAMPLE_NAMES, "sam") };
		case "errors":
			return refused({
				direction: "out",
				amountText: "twelve",
				note: "",
				date: "2030-01-01",
				private: false,
			});
		case "locked-day":
			return refused({
				direction: "out",
				amountText: "12.50",
				note: "Sample coffee",
				date: "2026-12-01",
				private: false,
			});
		case "income":
			return { ...base, direction: "in", amount: "1200.00", note: "Sample refund" };
		case "adding":
			return { ...base, amount: "12.50", note: "Sample coffee", adding: true };
		case "tags":
			return { ...base, amount: "12.50", note: "Sample coffee", tags: SAMPLE_TAGS };
		// A typed #bill shows ticked; #pumpkins is on no list, so it stays plain text in the note.
		case "tags-picked":
			return {
				...base,
				amount: "60.00",
				note: "Sample power #bill #gift #pumpkins",
				tags: SAMPLE_TAGS,
			};
		// The list could not be read (or is empty): the form is as it always was.
		case "tags-none":
			return { ...base, amount: "12.50", note: "Sample coffee #bill", tags: [] };
		case "added": {
			const result = ledgerAddCheck(
				BASE,
				{ direction: "in", amountText: "40.00", note: "Sample refund", date: TODAY, private: false },
				GALLERY_NOW,
			);
			return {
				...base,
				notice: {
					kind: "added",
					text: result.ok ? result.plan.confirmation : "",
					entryId: "gl-99",
					undoName: "Sample refund",
				},
				// Focus stays put on /gallery: the box only takes it when a press has just said something.
				noticeSeq: 0,
			};
		}
	}
}

/** The edit form in each state it can be in (the sample's entries: `gl-NN` is the Nth row of the made-up ledger). */
export type GalleryEdit =
	| "planned"
	| "pending"
	| "posted-by-hand"
	| "locked-note"
	| "locked-no-note"
	| "private-own"
	| "private-other"
	| "income"
	| "remove-confirm"
	| "errors"
	| "locked-day"
	| "saving"
	| "saved"
	| "removed"
	| "unlock-ask"
	| "unlocking"
	| "unlocked"
	| "locked-member"
	| "locked-admin"
	| "rename-add"
	| "rename-add-ticked"
	| "rename-new"
	| "rename-blocked"
	| "rename-member"
	| "tags";

const EDIT_ENTRY: Readonly<Record<GalleryEdit, string>> = {
	planned: "gl-12",
	pending: "gl-04",
	"posted-by-hand": "gl-06",
	"locked-note": "gl-08",
	"locked-no-note": "gl-03",
	"private-own": "gl-11",
	"private-other": "gl-10",
	income: "gl-14",
	"remove-confirm": "gl-05",
	errors: "gl-12",
	"locked-day": "gl-12",
	saving: "gl-05",
	saved: "gl-05",
	removed: "gl-05",
	"unlock-ask": "gl-08",
	unlocking: "gl-08",
	unlocked: "gl-08",
	"locked-member": "gl-03",
	"locked-admin": "gl-01",
	"rename-add": "gl-04",
	"rename-add-ticked": "gl-04",
	"rename-new": "gl-04",
	"rename-blocked": "gl-04",
	"rename-member": "gl-04",
	tags: "gl-12",
};

/** What `galleryEdit` hands the gallery to draw one state of the edit form. */
export interface GalleryEditPage {
	/** What core says is open; none once the form has shut (saved or removed: only the line is left). */
	readonly form: LedgerEditForm | undefined;
	readonly ui: EditTransactionUi;
	/** The transaction whose button has the outline. */
	readonly openId: string | undefined;
}

/** The edit form as a person left it, with the words core gives for each state (never worded here). */
export function galleryEdit(which: GalleryEdit): GalleryEditPage {
	const id = EDIT_ENTRY[which];
	// The member's rules (MR-116) are drawn as a member sees them; the admin's own fix of a locked line (MR-141) as the admin does.
	const snapshot =
		which === "posted-by-hand"
			? HAND_SET
			: which === "unlocked"
				? UNLOCKED_SET
				: which === "locked-member" || which === "locked-note" || which === "locked-no-note"
					? { ...BASE, viewerId: "sample-b" }
					: which === "rename-member"
						? { ...BASE, viewerId: "sample-b" }
						: BASE;
	const form = ledgerEditForm(snapshot, id, GALLERY_NOW);
	if (form === undefined) throw new Error(`the gallery has no entry ${id}`);
	const ui: EditTransactionUi = {
		amount: form.values.amountText,
		note: form.values.note,
		day: form.values.date,
		envelopeId: form.values.envelopeId,
		status: form.values.status,
		isPrivate: form.values.private,
		ownerId: "",
		errors: {},
		summary: "",
		openSeq: 0,
		saving: false,
		confirmRemove: false,
		removing: false,
		confirmUnlock: false,
		locking: false,
		noticeSeq: 0,
	};
	const refused = (over: Partial<LedgerEditRequest>): EditTransactionUi => {
		const request: LedgerEditRequest = {
			entryId: id,
			amountText: ui.amount,
			note: ui.note,
			date: ui.day,
			envelopeId: ui.envelopeId,
			status: ui.status,
			private: ui.isPrivate,
			...over,
		};
		const result = ledgerEditCheck(snapshot, request, GALLERY_NOW);
		if (result.ok || result.kind !== "fields") return ui;
		return {
			...ui,
			amount: request.amountText,
			note: request.note,
			day: request.date,
			errors: Object.fromEntries(result.problems.map((p) => [p.field, p.message])),
			summary: result.summary,
		};
	};
	// The admin's rename of a line the bank made: what was typed, and the offer core makes for it (never worded here).
	const renamed = (to: string, ticked: boolean, table = SAMPLE_ALIASES): EditTransactionUi => {
		const offer = aliasRenameOffer(table, { from: form.renameFrom ?? "", to });
		return {
			...ui,
			note: to,
			suggestions: aliasSuggestions(SAMPLE_NAMES, to),
			rename: { offer, checked: ticked },
		};
	};
	switch (which) {
		case "rename-add":
			return { form, ui: renamed("sample grocer", false), openId: id };
		case "rename-add-ticked":
			return { form, ui: renamed("sample grocer", true), openId: id };
		case "rename-new":
			// No alias has the name and none reads these words: one new alias is offered.
			return { form, ui: renamed("Sample Bistro", false), openId: id };
		case "rename-blocked":
			// Another alias ("Corner Diner") already reads the bank's words, so a second one would clash.
			return {
				form,
				ui: renamed("Sample Bistro", false, {
					...SAMPLE_ALIASES,
					aliases: [
						...SAMPLE_ALIASES.aliases,
						{ id: "ga-2", match: "Sample diner", merchant: "Corner Diner", notes: "" },
					],
				}),
				openId: id,
			};
		case "rename-member":
			// A Member gets the type-ahead and never the offer.
			return {
				form,
				ui: { ...ui, note: "sam", suggestions: aliasSuggestions(SAMPLE_NAMES, "sam") },
				openId: id,
			};
		// A Planned charge whose note carries a tag: its box is ticked, the others are offered.
		case "tags":
			return { form, ui: { ...ui, note: `${ui.note} #subscription`, tags: SAMPLE_TAGS }, openId: id };
		case "errors":
			return { form, ui: refused({ amountText: "twelve", note: "", date: "2030-01-01" }), openId: id };
		case "locked-day":
			return { form, ui: refused({ date: "2026-12-01" }), openId: id };
		case "remove-confirm":
			return { form, ui: { ...ui, confirmRemove: true }, openId: id };
		case "saving":
			return { form, ui: { ...ui, saving: true }, openId: id };
		case "unlock-ask":
			return { form, ui: { ...ui, confirmUnlock: true }, openId: id };
		case "unlocking":
			return { form, ui: { ...ui, confirmUnlock: true, locking: true }, openId: id };
		case "unlocked": {
			const done = ledgerUnlockCheck(BASE, id);
			return {
				form,
				ui: {
					...ui,
					notice: { kind: "lock", text: done.ok ? done.plan.confirmation : "" },
					noticeSeq: 0,
				},
				openId: id,
			};
		}
		case "saved":
			return {
				form: undefined,
				ui: {
					...ui,
					notice: {
						kind: "saved",
						text: "Saved. Sample hardware, −$32.10, Charged.",
						undoId: "gallery-undo-1",
						undoName: "Undo editing Sample hardware",
					},
					noticeSeq: 1,
				},
				openId: undefined,
			};
		case "removed":
			return {
				form: undefined,
				ui: {
					...ui,
					notice: {
						kind: "removed",
						text: "Removed. Sample hardware is out of the balance. It is deleted for good.",
						undoId: "gallery-undo-2",
						undoName: "Undo removing Sample hardware",
					},
					noticeSeq: 1,
				},
				openId: undefined,
			};
		default:
			return { form, ui, openId: id };
	}
}

/** The page's own state around the view: the forms open or shut, nothing said yet. */
export function galleryLedgerUi(
	add?: AddTransactionUi,
	edit?: GalleryEditPage,
	reorder?: "on" | "failed",
): LedgerUi {
	// A move that could not be saved is said on the status line (quietly: focus stays where it was).
	const failed: EditTransactionUi = {
		...galleryEditIdle,
		notice: { kind: "problem", text: LEDGER_ORDER_WORDS.saveFailed, quiet: true },
		noticeSeq: 1,
	};
	return {
		addOpen: add !== undefined,
		add: add ?? galleryAddUi("empty"),
		edit: edit?.ui ?? (reorder === "failed" ? failed : galleryEditIdle),
		editOpenId: edit?.openId,
		moved: 0,
		announcement: "",
		reordering: reorder !== undefined,
	};
}

/** The edit form's values when none is open. */
const galleryEditIdle: EditTransactionUi = {
	amount: "",
	note: "",
	day: TODAY,
	envelopeId: "",
	status: "charged",
	isPrivate: false,
	ownerId: "",
	errors: {},
	summary: "",
	openSeq: 0,
	saving: false,
	confirmRemove: false,
	removing: false,
	confirmUnlock: false,
	locking: false,
	noticeSeq: 0,
};
