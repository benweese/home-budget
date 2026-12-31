/**
 * The wire format: Zod schemas for the plain-JSON types that cross between the Worker and the app (the two page
 * snapshots, the write requests and what a write answers). They live beside the types they describe, annotated
 * `z.ZodType<T>`, so TypeScript fails here when a type changes and its schema doesn't. The Worker checks every
 * request body with them; the app parses every answer with them, so a page never holds a value the server's types
 * promise but the wire didn't deliver (an `IsoDate` is checked, not assumed).
 *
 * Import from `@home-budget/core/wire`, not from the package root: only the app and the Worker pay for Zod.
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "./dates.ts";
import { FUND_GOAL_MAX_CENTS, type FundGoalTarget } from "./fund-goal.ts";
import { MAX_ROW } from "./dashboard-grid.ts";
import {
	GRID_COLUMNS,
	isMovableWidget,
	LEGACY_COLUMNS,
	maxSpanOf,
	minSpanOf,
	MOVABLE_WIDGETS,
	rowsOf,
	TILE_CHOICES,
	usualSpan,
	type DashboardMode,
	type MovableWidgetId,
	type StoredEntry,
	type StoredLayout,
} from "./dashboard-arrange.ts";
import type { DashboardSnapshot } from "./dashboard.ts";
import { OCCURRENCE_NAME_MAX, type OccurrenceOverride } from "./occurrence-overrides.ts";
import type { AddChargeResult } from "./dashboard.ts";
import type { Envelope, EnvelopeMove, EnvelopePart, FundCorrection } from "./envelopes.ts";
import type { EntryStatus } from "./entries.ts";
import type { PlannedCostsData } from "./planned-costs.ts";
import { plannedCostSchema } from "./planned-wire.ts";
import type { ForecastEntry, ForecastPlannedCost, ForecastRecurring, DatedAmount } from "./forecast.ts";
import { RECURRING_ITEM_KINDS } from "./recurring-page.ts";
import { AVATAR_KEYS } from "./avatars.ts";
import type { FreshnessFacts, FreshnessInput, MemberFreshnessFacts } from "./freshness.ts";
import { MAX_SETTING_TEXT } from "./settings-page.ts";
import type {
	AddPlan,
	AdminText,
	DeclinedPull,
	EnvelopeOutcome,
	MoveRequest,
	MoveResult,
	NewEntry,
	PartnerAddRequest,
	PartnerAddResult,
	PartnerCheckAnswer,
	PartnerPerson,
	PartnerSnapshot,
	PullOffer,
	SaveNoteRequest,
	SaveNoteResult,
} from "./partner.ts";
import { SMS_LINK_START } from "./partner.ts";
import { MAX_SALES_TAX_BP, type PriceBreakdown } from "./sales-tax.ts";
import { RECONCILE_ACTIONS, RECONCILE_ITEM_KINDS, type ReconcileAction } from "./reconcile-items.ts";
import type { ReconcilePageEntry, ReconcileSnapshot } from "./reconcile-page.ts";
import {
	AUDIT_AREAS,
	AUDIT_FILTERS,
	AUDIT_NOUNS,
	AUDIT_VERBS,
	type AuditFilter,
	type AuditHistoryPage,
} from "./audit-history.ts";
import type { UndoOffer } from "./reconcile-undo.ts";
import type { LedgerEntryFacts, LedgerSnapshot } from "./ledger.ts";
import { LEDGER_ORDER_MAX_LINES } from "./ledger-order.ts";
import { LINE_NOTE_MAX, type LineNoteAnswer } from "./line-note.ts";
import type { LedgerAddPlan, LedgerAddResult, LedgerNewEntry } from "./ledger-add.ts";
import type {
	LedgerEditPlan,
	LedgerEditResult,
	LedgerEntryWrite,
	LedgerLockPlan,
	LedgerRemovePlan,
} from "./ledger-edit.ts";
import type { AddedFact } from "./recently-added.ts";
import type { Schedule } from "./schedule.ts";
import { UNDO_REFUSALS, type UndoResult } from "./undo.ts";

import { NET_WORTH_GROUPS, type NetWorthView } from "./net-worth.ts";
import type { TagVocabulary } from "./tags.ts";

export type { UndoResult };

// No generated code: the app's CSP forbids `eval`, and Zod would otherwise probe for it with a caught `new Function("")`
// that the browser still reports as a violation. Set before any schema below is built (`test/csp-eval.test.ts` in the app).
z.config({ jitless: true });

const opt = z.exactOptional;

/** A real `YYYY-MM-DD` day. */
export const isoDateSchema: z.ZodType<IsoDate> = z
	.string()
	.refine(isIsoDate, { error: "Not a YYYY-MM-DD day." });

/** Whole cents: a safe integer. */
export const centsSchema: z.ZodType<number> = z.number().int();

/** A tax place id (MR-182): short lower case words with dashes (it is checked against the table by core, not here). */
export const taxPlaceIdSchema: z.ZodType<string> = z.string().min(1).max(40);

/** A sales tax rate in basis points (MR-182): a whole number from 0 up to the biggest rate the Settings take. */
export const salesTaxBpSchema: z.ZodType<number> = z.number().int().min(0).max(MAX_SALES_TAX_BP);

/**
 * The most any one request may carry, either way: $10,000,000.00. Far above any real purchase and far below the point
 * where sums of cents stop being exact (a request near the safe-integer limit would poison every later total).
 */
export const MAX_REQUEST_CENTS = 1_000_000_000;

/** Whole cents in a request: a safe integer no bigger than {@link MAX_REQUEST_CENTS}. */
export const requestCentsSchema: z.ZodType<number> = z
	.number()
	.int()
	.min(-MAX_REQUEST_CENTS)
	.max(MAX_REQUEST_CENTS);

const id = z.string().min(1).max(64);
const text = z.string().max(2_000);

const entryStatus: z.ZodType<EntryStatus> = z.enum(["planned", "charged", "pending", "posted"]);

// ---------------------------------------------------------------------------------------------------------------
// The ledger

const envelopePart: z.ZodType<EnvelopePart> = z.object({ envelopeId: id, cents: centsSchema });

const forecastEntry: z.ZodType<ForecastEntry> = z.object({
	date: isoDateSchema,
	amountCents: centsSchema,
	parts: z.array(envelopePart),
	id,
	status: entryStatus,
	note: text,
	recurring: opt(z.object({ itemId: id, scheduled: isoDateSchema })),
	mortgage: opt(z.enum(["set-aside", "borrow", "payback"])),
	fundReturn: opt(z.literal(true)),
	spentOn: opt(isoDateSchema),
});

const weekday = z.union([
	z.literal(0),
	z.literal(1),
	z.literal(2),
	z.literal(3),
	z.literal(4),
	z.literal(5),
	z.literal(6),
]);

const scheduleBase = {
	every: z.number().int().min(1),
	start: isoDateSchema,
	end: opt(isoDateSchema),
	shift: z.enum(["before", "after", "none"]),
};

const schedule: z.ZodType<Schedule> = z.union([
	z.object({ ...scheduleBase, unit: z.literal("week"), weekday }),
	z.object({
		...scheduleBase,
		unit: z.enum(["month", "year"]),
		day: z.union([z.number().int().min(1).max(31), z.literal("last")]),
	}),
]);

const recurring: z.ZodType<ForecastRecurring> = z.object({
	id,
	name: text,
	amountCents: centsSchema,
	schedule,
	paycheck: opt(z.enum(["paycheck", "mortgage paycheck"])),
	kind: opt(z.enum(RECURRING_ITEM_KINDS)),
	setAside: opt(z.boolean()),
	ownerId: opt(id),
});

const occurrenceOverrideSchema: z.ZodType<OccurrenceOverride> = z.object({
	itemId: id,
	scheduled: isoDateSchema,
	action: z.enum(["skip", "override"]),
	amountCents: opt(centsSchema),
	name: opt(z.string().min(1).max(OCCURRENCE_NAME_MAX)),
	day: opt(isoDateSchema),
});

const fundCorrection: z.ZodType<FundCorrection> = z.object({
	id,
	date: isoDateSchema,
	cents: centsSchema.refine((cents) => cents !== 0, { error: "A correction is never 0." }),
	note: z.string().max(200),
	by: id,
});

const fundGoalTarget: z.ZodType<FundGoalTarget> = z.object({
	cents: z.number().int().min(1).max(FUND_GOAL_MAX_CENTS),
	date: opt(isoDateSchema),
});

const envelope: z.ZodType<Envelope> = z.object({
	id,
	name: text,
	tag: text,
	kind: z.enum(["budget", "fund"]),
	cadence: z.union([
		z.object({
			kind: z.literal("weekly"),
			amounts: z.array(z.object({ from: isoDateSchema, cents: centsSchema })),
		}),
		z.object({
			kind: z.literal("custom"),
			start: isoDateSchema,
			end: isoDateSchema,
			cents: centsSchema,
		}),
	]),
	closedOn: opt(isoDateSchema),
	private: z.boolean(),
	createdBy: id,
	builtIn: z.boolean(),
	closedWeeks: opt(z.array(isoDateSchema)),
	corrections: opt(z.array(fundCorrection)),
	goal: opt(fundGoalTarget),
});

const envelopeMove: z.ZodType<EnvelopeMove> = z.object({
	periodStart: isoDateSchema,
	from: id,
	to: id,
	cents: centsSchema,
	by: id,
	madeOn: isoDateSchema,
});

const plannedForecastCost: z.ZodType<ForecastPlannedCost> = z.object({
	id,
	name: text,
	costCents: centsSchema.refine((cents) => cents > 0, { error: "A planned cost is above 0." }),
	date: isoDateSchema,
});

const datedAmount: z.ZodType<DatedAmount> = z.object({
	from: isoDateSchema,
	cents: centsSchema,
	off: z.exactOptional(z.literal(true)),
});

const freshnessFacts = {
	mode: z.enum(["live", "dry-run", "off"]),
	lastLiveOkAt: opt(z.number().int()),
	lastGoodPullAt: opt(z.number().int()),
	needsReauth: z.boolean(),
	bankDate: opt(isoDateSchema),
};

/** What a Member's snapshot carries about the bank pulls: one flag and the last live run. Nothing else is allowed. */
const memberFreshnessFacts = {
	trouble: z.boolean(),
	lastLiveOkAt: opt(z.number().int()),
};

// The Member shape can't be forced by this union: the wire doesn't know the viewer's role, so an Admin-shaped object is
// valid for anyone. The Worker tests pin what each role is actually sent.
const freshness: z.ZodType<FreshnessInput> = z.union([
	z.strictObject(memberFreshnessFacts) satisfies z.ZodType<MemberFreshnessFacts>,
	z.object(freshnessFacts) satisfies z.ZodType<FreshnessFacts>,
]);

const tagVocabulary: z.ZodType<TagVocabulary> = z.object({
	envelopes: z.array(z.object({ tag: text, envelopeId: id })),
	owners: z.array(z.object({ tag: text, ownerId: id })),
	debts: z.exactOptional(z.array(z.object({ tag: text, debtId: id }))),
});

const person: z.ZodType<PartnerPerson> = z.object({
	id,
	name: text,
	role: z.enum(["admin", "member"]),
	avatar: z.enum(AVATAR_KEYS).nullable(),
});

/** A moment as the Worker writes it: an ISO date and time with its zone. */
const momentSchema = z.iso.datetime({ offset: true });

const addedFact: z.ZodType<AddedFact> = z.object({
	entryId: id,
	addedBy: id,
	addedAt: momentSchema,
	updatedAt: momentSchema,
	confirmed: z.boolean(),
	changedSince: opt(z.boolean()),
});

const partnerFields = {
	viewerId: id,
	people: z.array(person),
	timeZone: text,
	cushionCents: centsSchema,
	sanityCapCents: opt(centsSchema),
	/** The household's default tax place (MR-182): a place id or `none`. */
	salesTaxPlace: opt(taxPlaceIdSchema),
	adminSmsLink: opt(z.string().regex(SMS_LINK_START)),
	tagVocabulary,
	added: opt(
		z.array(addedFact).refine((facts) => new Set(facts.map((f) => f.entryId)).size === facts.length, {
			error: "Each entry may appear once in the added list.",
		}),
	),
	ledger: z.object({
		openingCents: centsSchema,
		entries: z.array(forecastEntry),
		recurring: z.array(recurring),
		envelopes: z.array(envelope),
		moves: z.array(envelopeMove),
		mortgageMonthly: opt(z.array(datedAmount)),
		overrides: opt(z.array(occurrenceOverrideSchema)),
		plannedCosts: opt(z.array(plannedForecastCost)),
	}),
};

/** What the Planned costs page reads: Partner's snapshot (its forecast holds the needs) and the list. */
export const plannedCostsDataSchema: z.ZodType<PlannedCostsData> = z.object({
	snapshot: z.lazy(() => partnerSnapshotSchema),
	costs: z.array(plannedCostSchema),
});

/** What Partner's page reads. */
export const partnerSnapshotSchema: z.ZodType<PartnerSnapshot> = z.object({
	...partnerFields,
	freshness,
});

const movableWidgetSchema = z.custom<MovableWidgetId>(
	(value) => typeof value === "string" && isMovableWidget(value),
	{
		error: "Not a card that moves.",
	},
);

const storedEntrySchema: z.ZodType<StoredEntry> = z
	.object({
		id: movableWidgetSchema,
		span: opt(z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)])),
		h: opt(z.number().int().min(1).max(MAX_ROW)),
		x: opt(
			z
				.number()
				.int()
				.min(0)
				.max(GRID_COLUMNS - 1),
		),
		y: opt(z.number().int().min(0).max(MAX_ROW)),
		hidden: opt(z.literal(true)),
		tiles: opt(
			z
				.array(z.enum(["checking", "scariest", "next-payday", "mortgage"]))
				.min(1)
				.max(TILE_CHOICES.length)
				.refine((tiles) => new Set(tiles).size === tiles.length, { error: "Each tile may be listed once." }),
		),
		chartDays: opt(z.union([z.literal(30), z.literal(60), z.literal(90)])),
		months: opt(z.union([z.literal(3), z.literal(6), z.literal(12)])),
		// How many columns `x` and `span` count in: five on the five-column grid, left out for the old three.
		cols: opt(z.literal(5)),
	})
	.strict();

const layoutEntries = z
	.array(storedEntrySchema)
	.min(1)
	.max(MOVABLE_WIDGETS.length)
	.refine((entries) => new Set(entries.map((e) => e.id)).size === entries.length, {
		error: "Each card may be listed once.",
	})
	.refine((entries) => entries.every((e) => (e.cols === undefined) === (entries.at(0)?.cols === undefined)), {
		error: "Every card of a list counts in the same columns.",
	})
	.refine(
		(entries) =>
			entries.every((e) => e.span === undefined || e.span >= minSpanOf(e.id, e.cols ?? LEGACY_COLUMNS)),
		{
			error: "A card is too narrow.",
		},
	)
	.refine(
		(entries) =>
			entries.every((e) => e.span === undefined || e.span <= maxSpanOf(e.id, e.cols ?? LEGACY_COLUMNS)),
		{
			error: "A card is too wide.",
		},
	)
	.refine(
		(entries) =>
			entries.every((e) => {
				const rows = rowsOf(e.id);
				return e.h === undefined || (e.h >= rows.min && e.h <= rows.max);
			}),
		{ error: "A card is the wrong height." },
	)
	.refine((entries) => entries.every((e) => (e.x === undefined) === (e.y === undefined)), {
		error: "A place needs both a column and a row.",
	})
	.refine(
		(entries) =>
			entries.every((e) => {
				const columns = e.cols ?? LEGACY_COLUMNS;
				return e.x === undefined || e.x + (e.span ?? usualSpan(e.id, "wide", columns)) <= columns;
			}),
		{
			error: "A card runs off the right edge.",
		},
	);

const dashboardFields = {
	...partnerFields,
	freshness: z.union([
		z.strictObject(memberFreshnessFacts) satisfies z.ZodType<MemberFreshnessFacts>,
		z.object({ ...freshnessFacts, lastFailedAt: opt(z.number().int()) }),
	]),
	escrow: z.array(datedAmount),
	savings: opt(z.object({ cents: centsSchema, asOfAt: z.number().int() })),
	familyLoanOwed: z.array(datedAmount),
	backupFundTargetCents: opt(centsSchema),
	familyLenderName: opt(z.string().max(MAX_SETTING_TEXT)),
	familyLoanMoves: opt(
		z.array(z.object({ date: isoDateSchema, cents: z.number().int(), onTypedDay: opt(z.boolean()) })),
	),
	settingsProblems: opt(z.array(text)),
	reconcileNeeds: opt(z.number().int().min(0).max(100_000)),
	dashboardOrder: opt(z.array(z.string().max(40)).max(40)),
	dashboardLayout: opt(
		z.strictObject({ wide: opt(layoutEntries), phone: opt(layoutEntries) }) satisfies z.ZodType<StoredLayout>,
	),
};

/**
 * Saving the viewer's layout for one screen (MR-120): the movable cards in order, each with only what differs from the
 * usual (width, height, hidden, the tiles, the chart's days) and, for a wide screen, each card's column and row, or `null` for the app's own layout. A whole replacement of that one
 * screen's layout, so repeating it writes the same thing and the other screen's layout is untouched. Anything but known
 * cards, a width the card can take and a tile or day count it offers is a 400.
 */
export interface DashboardLayoutBody {
	readonly mode: DashboardMode;
	readonly entries: readonly StoredEntry[] | null;
}

/** Checks the body of `PUT /api/dashboard/layout`; unknown cards and sizes are refused. */
export const dashboardLayoutBodySchema: z.ZodType<DashboardLayoutBody> = z
	.object({ mode: z.enum(["wide", "phone"]), entries: layoutEntries.nullable() })
	.strict();

/** What a saved layout answers: the layout as it was stored (a read cleans it the same way for the page). */
export interface DashboardLayoutResult {
	readonly kind: "saved";
	readonly mode: DashboardMode;
	readonly entries: readonly StoredEntry[] | null;
}

/** Checks a {@link DashboardLayoutResult}. */
export const dashboardLayoutResultSchema: z.ZodType<DashboardLayoutResult> = z.object({
	kind: z.literal("saved"),
	mode: z.enum(["wide", "phone"]),
	entries: layoutEntries.nullable(),
});

/** What the dashboard reads: Partner's snapshot and the dashboard's own facts. */
export const dashboardSnapshotSchema: z.ZodType<DashboardSnapshot> = z.object(dashboardFields);

const ledgerEntryFacts: z.ZodType<LedgerEntryFacts> = z.object({
	entryId: id,
	source: z.enum(["typed", "bank"]),
	confirmed: z.boolean(),
	previousAmountCents: opt(centsSchema),
	ownerId: opt(id),
	createdBy: opt(id),
	privateBy: opt(id),
	neededNote: opt(z.boolean()),
	userNote: opt(z.string().max(LINE_NOTE_MAX)),
	unlocked: opt(z.boolean()),
	movement: opt(z.boolean()),
	savingsIn: opt(z.boolean()),
	postedOn: opt(isoDateSchema),
	sortOrder: opt(z.number().int().min(0)),
});

/** What the Lynx Ledger reads: the dashboard's snapshot and the per-entry facts. Not strict: the Worker may say more. */
export const ledgerSnapshotSchema: z.ZodType<LedgerSnapshot> = z.object({
	...dashboardFields,
	entryFacts: z
		.array(ledgerEntryFacts)
		.refine((facts) => new Set(facts.map((f) => f.entryId)).size === facts.length, {
			error: "Each entry may have one set of facts.",
		}),
});

// ---------------------------------------------------------------------------------------------------------------
// Write requests (what the app sends)

/**
 * The longest request id. Row ids are made from it (`entry-<requestId>` is the id the lists and Add it's answer carry, and ids
 * stop at 64 characters), so the id stops at 64 less the 6 of `entry-`: a longer one would write and then fail every read.
 */
export const MAX_REQUEST_ID_LENGTH = 58;

/** A request id: the app makes a fresh one per press, and a retry of the same press reuses it. */
export const requestIdSchema: z.ZodType<string> = z
	.string()
	// The 58 below is MAX_REQUEST_ID_LENGTH (a literal pattern, so the linter can see it is safe); a test holds the two together.
	.regex(/^[A-Za-z0-9_-]{8,58}$/, {
		error: `Use 8 to ${String(MAX_REQUEST_ID_LENGTH)} letters, digits, - or _.`,
	});

const spendFields = {
	amountCents: requestCentsSchema,
	note: z.string().max(500),
	/** Checked as a real day inside "Pick a day" by core, so the words a person sees come from core. */
	date: z.string().max(32),
	envelopeId: opt(id),
	/** "No sales tax on this" (MR-182): left out, the household's tax is added to the price. */
	noTax: opt(z.boolean()),
	/** Where the purchase is made (MR-182): a tax place id; left out, the household's default place. */
	placeId: opt(taxPlaceIdSchema),
};

/** Add it: Partner's `PartnerAddRequest` plus the request id. Unknown fields are refused (no owner from the body). */
export const addEntryRequestSchema = z
	.object({
		...spendFields,
		pull: opt(z.object({ fromEnvelopeId: id, cents: requestCentsSchema })),
		requestId: requestIdSchema,
	})
	.strict() satisfies z.ZodType<PartnerAddRequest & { requestId: string }>;

/** Add a charge: a spend request and the request id. */
export const addChargeRequestSchema = z.object({ ...spendFields, requestId: requestIdSchema }).strict();

/**
 * `POST /api/entries`: Add it (`kind: "add"`, with an optional accepted pull) or Add a charge (`kind: "charge"`, no pull,
 * no spend check). Strict, so an `ownerId` or `createdBy` in the body is refused: the Worker takes both from the session.
 */
export const entryRequestSchema = z.discriminatedUnion("kind", [
	z
		.object({
			kind: z.literal("add"),
			...spendFields,
			pull: opt(z.object({ fromEnvelopeId: id, cents: requestCentsSchema })),
			requestId: requestIdSchema,
		})
		.strict(),
	z.object({ kind: z.literal("charge"), ...spendFields, requestId: requestIdSchema }).strict(),
]);

/** `PATCH /api/entries/:id/note`: the entry is in the path. */
export const noteBodySchema = z
	.object({ amountCents: requestCentsSchema, text: z.string().max(500) })
	.strict();

/** `POST /api/envelope-moves`: a move and the request id that makes a repeat write once. */
export const moveBodySchema = z
	.object({ fromEnvelopeId: id, toEnvelopeId: id, cents: requestCentsSchema, requestId: requestIdSchema })
	.strict();

/** Checks the app's note save request; over HTTP the entry id travels in the path (`noteBodySchema`). */
export const saveNoteRequestSchema: z.ZodType<SaveNoteRequest> = z
	.object({ entryId: id, amountCents: requestCentsSchema, text: z.string().max(500) })
	.strict();

/** Checks the app's envelope move request; the HTTP body adds a request id (`moveBodySchema`). */
export const moveRequestSchema: z.ZodType<MoveRequest> = z
	.object({ fromEnvelopeId: id, toEnvelopeId: id, cents: requestCentsSchema })
	.strict();

// ---------------------------------------------------------------------------------------------------------------
// Write answers (what the app reads back)

const newEntry: z.ZodType<NewEntry> = z.object({
	date: isoDateSchema,
	amountCents: centsSchema,
	note: text,
	status: entryStatus,
	ownerId: id,
	createdBy: id,
	envelopeId: opt(id),
	parts: z.array(envelopePart),
});

/** The price, its sales tax and the total (MR-182). */
const priceBreakdown: z.ZodType<PriceBreakdown> = z.object({
	kind: z.enum(["taxed", "exempt", "none"]),
	priceCents: centsSchema,
	taxCents: centsSchema,
	totalCents: centsSchema,
	rateBp: salesTaxBpSchema,
	placeId: opt(taxPlaceIdSchema),
});

const addPlan: z.ZodType<AddPlan> = z.object({
	entry: newEntry,
	move: opt(envelopeMove),
	summary: text,
	price: priceBreakdown,
});

const pullOffer: z.ZodType<PullOffer> = z.object({
	fromEnvelopeId: id,
	fromName: text,
	fromLeftCents: centsSchema,
	cents: centsSchema,
	label: text,
	acceptedText: text,
	add: addPlan,
});

const declinedPull: z.ZodType<DeclinedPull> = z.object({
	answer: z.literal("yes"),
	reason: text,
	add: addPlan,
});

const envelopeOutcome: z.ZodType<EnvelopeOutcome> = z.object({
	envelopeId: id,
	name: text,
	status: z.enum(["ok", "over", "log", "unset", "closed"]),
	when: z.enum(["past", "this", "future"]),
	periodStart: isoDateSchema,
	leftCents: opt(centsSchema),
	afterCents: opt(centsSchema),
	shortfallCents: opt(centsSchema),
});

const adminText: z.ZodType<AdminText> = z.object({
	label: text,
	message: text,
	smsHref: opt(text),
});

const problems = z.array(text);

const checkAnswer: z.ZodType<PartnerCheckAnswer> = z.object({
	ok: z.literal(true),
	answer: z.enum(["yes", "ask", "no", "unknown", "pull"]),
	headline: text,
	icon: z.enum(["check", "alert", "cross", "question"]),
	reason: text,
	stale: z.boolean(),
	price: priceBreakdown,
	pulls: z.array(pullOffer),
	declined: opt(declinedPull),
	add: opt(addPlan),
	addProblems: problems,
	warnings: problems,
	offerLogAnyway: z.boolean(),
	textAdmin: opt(adminText),
	envelope: opt(envelopeOutcome),
});

const problemResult = z.object({ kind: z.literal("problem"), problems });

/** An Add it answer without the entry id: the form the Worker stores and replays to a repeated request. */
export const partnerAddResultSchema: z.ZodType<PartnerAddResult> = z.union([
	z.object({ kind: z.literal("write"), plan: addPlan, message: text }),
	z.object({ kind: z.literal("changed"), message: text, check: checkAnswer }),
	problemResult,
]);

/**
 * What `POST /api/entries` answers when it wrote an Add it: core's `write` result plus the id of the entry it made
 * (`entry-<requestId>`), so the page can offer Undo straight away. The stored answer (what a repeat gets back) has no id:
 * the Worker adds it on the way out, the same for the first answer and a repeat.
 */
export type PartnerAddAnswer =
	| (Extract<PartnerAddResult, { kind: "write" }> & { readonly entryId?: string })
	| Exclude<PartnerAddResult, { kind: "write" }>;

/** Checks the Add it answer the app reads: {@link PartnerAddAnswer}. */
export const partnerAddAnswerSchema: z.ZodType<PartnerAddAnswer> = z.union([
	z.object({ kind: z.literal("write"), plan: addPlan, message: text, entryId: opt(id) }),
	z.object({ kind: z.literal("changed"), message: text, check: checkAnswer }),
	problemResult,
]);

/** Checks what the dashboard's Add a charge gets back from `POST /api/entries`. */
export const addChargeResultSchema: z.ZodType<AddChargeResult> = z.union([
	z.object({ kind: z.literal("write"), plan: addPlan, message: text }),
	problemResult,
]);

/** Checks what `PATCH /api/entries/:id/note` answers. */
export const saveNoteResultSchema: z.ZodType<SaveNoteResult> = z.union([
	z.object({ kind: z.literal("saved"), entryId: id, note: text, message: text }),
	problemResult,
]);

/** Checks what `POST /api/envelope-moves` answers. */
export const moveResultSchema: z.ZodType<MoveResult> = z.union([
	z.object({ kind: z.literal("write"), move: envelopeMove, message: text }),
	problemResult,
]);

// ---------------------------------------------------------------------------------------------------------------
// Undo after Add it, and the Reconcile page's buttons

/** `POST /api/entries/:id/undo`: the entry is in the path; the request id makes a retry of one press write once. */
export const undoBodySchema = z.object({ requestId: requestIdSchema }).strict();

/** Checks an undo of something just added (MR-104). */
export const undoResultSchema: z.ZodType<UndoResult> = z.union([
	z.object({ kind: z.literal("undone"), entryId: id, movedBack: z.boolean(), message: text }),
	z.object({ kind: z.literal("refused"), reason: z.enum(UNDO_REFUSALS), message: text }),
]);

/** A Reconcile item kind, as the page names it. */
export const reconcileItemKindSchema = z.enum(RECONCILE_ITEM_KINDS);

/** A Reconcile button. */
export const reconcileActionSchema = z.enum(RECONCILE_ACTIONS);

/** `POST /api/reconcile/actions`: one button on one item (`itemId` is `<kind>:<entry id>`), with its request id. */
export const reconcileActionBodySchema = z
	.object({ itemId: z.string().min(3).max(100), action: reconcileActionSchema, requestId: requestIdSchema })
	.strict();

/** What a button answers: done (with the words to show), or why it can't be, in words. */
export type ReconcileActionResult =
	| {
			readonly kind: "done";
			readonly itemId: string;
			readonly action: ReconcileAction;
			readonly message: string;
	  }
	| { readonly kind: "refused"; readonly message: string };

/** Checks what a Reconcile page button answers (`POST /api/reconcile/actions`, admin only). */
export const reconcileActionResultSchema: z.ZodType<ReconcileActionResult> = z.union([
	z.object({ kind: z.literal("done"), itemId: z.string(), action: reconcileActionSchema, message: text }),
	z.object({ kind: z.literal("refused"), message: text }),
]);

// ---------------------------------------------------------------------------------------------------------------
// Undo the last reconcile (MR-370) and the change history (MR-371). Both admin only.

/**
 * `POST /api/reconcile/undo`: one press, with its request id and the run the question named (`runId`, from the offer the admin read).
 * A press for any other run than the newest that wrote something is refused as `stale`.
 */
export const reconcileUndoBodySchema = z.object({ requestId: requestIdSchema, runId: id }).strict();

/** Why an undo wasn't done. `stale`: the run isn't the newest that wrote anything any more, or its lines changed under the press. */
export const RECONCILE_UNDO_REFUSALS = ["nothing", "already", "stale"] as const;
/** One of {@link RECONCILE_UNDO_REFUSALS}. */
export type ReconcileUndoRefusal = (typeof RECONCILE_UNDO_REFUSALS)[number];

/** What undoing the last reconcile answers (MR-370). */
export type ReconcileUndoResult =
	| {
			readonly kind: "done";
			readonly reverted: number;
			readonly leftEdited: number;
			readonly leftGone: number;
			readonly message: string;
	  }
	| { readonly kind: "refused"; readonly reason: ReconcileUndoRefusal; readonly message: string };

/** Checks a {@link ReconcileUndoResult}. */
export const reconcileUndoResultSchema: z.ZodType<ReconcileUndoResult> = z.union([
	z.object({
		kind: z.literal("done"),
		reverted: z.number().int().nonnegative(),
		leftEdited: z.number().int().nonnegative(),
		leftGone: z.number().int().nonnegative(),
		message: text,
	}),
	z.object({ kind: z.literal("refused"), reason: z.enum(RECONCILE_UNDO_REFUSALS), message: text }),
]);

const count = z.number().int().nonnegative().max(1_000_000);
const undoRun = z.object({ runId: id, startedAt: momentSchema, added: count, changed: count });

/** Checks what the Reconcile page is told it can undo (MR-370). */
export const undoOfferSchema: z.ZodType<UndoOffer> = z.union([
	z.object({
		kind: z.literal("none"),
		reason: z.enum(["never", "not-recorded", "nothing-left"]),
		run: opt(undoRun),
	}),
	z.object({
		kind: z.literal("ready"),
		run: undoRun,
		revertAdded: count,
		revertChanged: count,
		leftEdited: count,
		leftGone: count,
	}),
	z.object({ kind: z.literal("undone"), run: undoRun, at: momentSchema, reverted: count, leftAlone: count }),
]);

/** `GET /api/reconcile/history?area=&skip=`: which area, and how many lines to skip (the page is fixed). */
export const auditHistoryQuerySchema = z.object({
	area: z.enum(AUDIT_FILTERS).default("all"),
	skip: z.coerce.number().int().min(0).max(5000).default(0),
});

/** Checks a page of the change history (`GET /api/reconcile/history`, admin only, MR-371). */
export const auditHistoryPageSchema: z.ZodType<AuditHistoryPage> = z.object({
	lines: z.array(
		z.object({
			id: z.string().min(1).max(80),
			at: momentSchema,
			actor: id.nullable(),
			area: z.enum(AUDIT_AREAS),
			verb: z.enum(AUDIT_VERBS),
			noun: z.enum(AUDIT_NOUNS),
			counts: opt(z.tuple([count, count])),
		}),
	),
	total: count,
	hasMore: z.boolean(),
});

export type { AuditFilter };

// ---------------------------------------------------------------------------------------------------------------
// What the Reconcile page reads (admin only)

const reconcileEntry: z.ZodType<ReconcilePageEntry> = z.object({
	id,
	date: isoDateSchema,
	amountCents: centsSchema,
	previousAmountCents: centsSchema.nullable(),
	note: text,
	status: z.enum(["planned", "charged", "pending", "posted"]),
	createdBy: id.nullable(),
});

const itemFields = {
	id: z.string(),
	entryId: id,
	actions: z.array(reconcileActionSchema),
	entry: reconcileEntry,
};

/** A real IANA zone name (what `Intl` can format in), so a bad one is a "couldn't load" and never a throw while drawing. */
const timeZoneSchema = z
	.string()
	.min(1)
	.max(64)
	.refine((zone) => {
		try {
			new Intl.DateTimeFormat("en-CA", { timeZone: zone });
			return true;
		} catch {
			return false;
		}
	}, "Not a time zone");

const runFacts = z.object({
	id,
	startedAt: momentSchema,
	mode: z.enum(["live", "dry-run"]),
	outcome: z.enum(["ok", "error", "needs-relogin"]),
	matched: z.number().int().nonnegative(),
	amountDiffers: z.number().int().nonnegative(),
	missing: z.number().int().nonnegative(),
	extra: z.number().int().nonnegative(),
	pending: z.number().int().nonnegative(),
	added: z.number().int().nonnegative(),
	updated: z.number().int().nonnegative(),
	balanceDiffCents: centsSchema.nullable(),
	error: z.string().max(500).nullable(),
	undoneAt: opt(momentSchema),
});

/**
 * What the Reconcile page reads: the settings' mode, every run and pull, and what needs the admin. The server's own
 * answer carries more (the raw error text, the run's window); a schema that isn't strict drops what the page never reads.
 */
export const reconcileSnapshotSchema: z.ZodType<ReconcileSnapshot> = z.object({
	timeZone: timeZoneSchema,
	mode: z.enum(["live", "dry-run", "off"]),
	runs: z.array(runFacts),
	pulls: z.array(
		z.object({
			id,
			runId: id,
			accountRole: z.enum(["checking", "savings", "trust"]),
			pulledAt: momentSchema,
			ok: z.boolean(),
			itemCount: z.number().int().nonnegative(),
			pendingCount: z.number().int().nonnegative(),
			bankUpdatedOn: isoDateSchema.nullable(),
		}),
	),
	bankAccounts: z.array(
		z.object({
			id,
			name: z.string().max(200),
			institution: z.string().max(60).nullable(),
			last4: z
				.string()
				.regex(/^\d{4}$/)
				.nullable(),
			balanceCents: centsSchema.nullable(),
			balanceAt: momentSchema.nullable(),
			state: z.enum(["ok", "stuck", "needs-login"]),
			stuckSince: momentSchema.nullable(),
		}),
	),
	people: z.array(z.object({ id, name: z.string().max(100), avatar: z.enum(AVATAR_KEYS).nullable() })),
	undo: opt(undoOfferSchema),
	needsAdmin: z.object({
		amountDiffers: z.array(reconcileEntry),
		dropAsks: z.array(
			z.object({
				...itemFields,
				kind: z.literal("drop-ask"),
				vanishedOn: isoDateSchema,
				days: z.number().int(),
			}),
		),
		didntPost: z.array(
			z.object({
				...itemFields,
				kind: z.literal("didnt-post"),
				origin: isoDateSchema,
				businessDays: z.number().int(),
				paycheck: z.boolean(),
			}),
		),
		notAtBank: z.array(
			z.object({ ...itemFields, kind: z.literal("not-at-bank"), daysAgo: z.number().int() }),
		),
	}),
});

// ---------------------------------------------------------------------------------------------------------------
// The Lynx Ledger's writes (add, edit, Private, remove, Undo)

const addProblem = z.object({ field: z.enum(["amount", "note", "day", "envelope"]), message: text });
const addField = z.enum(["amount", "note", "day", "envelope"]);

/** What the add form sends. Who made it is never read from the body: the session decides. */
export const ledgerAddBodySchema = z
	.object({
		direction: z.enum(["out", "in"]),
		amountText: z.string().max(64),
		note: z.string().max(500),
		date: z.string().max(32),
		envelopeId: opt(z.string().max(64)),
		private: z.boolean(),
		/** Who it is for, when picked: core checks it is someone in the household. */
		ownerId: opt(z.string().max(64)),
		requestId: requestIdSchema,
	})
	.strict();

/** What the edit form sends (the entry is in the path). */
export const ledgerEditBodySchema = z
	.object({
		amountText: z.string().max(64),
		note: z.string().max(500),
		date: z.string().max(32),
		envelopeId: opt(z.string().max(64)),
		status: entryStatus,
		private: z.boolean(),
		ownerId: opt(z.string().max(64)),
		requestId: requestIdSchema,
	})
	.strict();

/** The Private box, the note on a locked entry that needed one, and the envelope of a locked bank line that has none (the entry is in the path). */
export const ledgerPrivateBodySchema = z
	.object({
		private: z.boolean(),
		note: opt(z.string().max(500)),
		envelopeId: opt(z.string().max(64)),
		requestId: requestIdSchema,
	})
	.strict();

const newLedgerEntry: z.ZodType<LedgerNewEntry> = z.object({
	date: isoDateSchema,
	amountCents: centsSchema,
	note: text,
	status: entryStatus,
	ownerId: id,
	createdBy: id,
	envelopeId: opt(id),
	parts: z.array(envelopePart),
	direction: z.enum(["out", "in"]),
	private: z.boolean(),
	privateBy: opt(id),
});

const ledgerAddPlan: z.ZodType<LedgerAddPlan> = z.object({
	entry: newLedgerEntry,
	summary: text,
	confirmation: text,
});

const ledgerFieldProblems = {
	problems: z.array(addProblem),
	firstField: addField,
	summary: text,
};

/** What an add answers: core's result and, for a write, the id of the entry made. */
export type LedgerAddAnswer =
	| (Extract<LedgerAddResult, { readonly ok: true }> & { readonly entryId: string })
	| Extract<LedgerAddResult, { readonly ok: false }>;

/** Checks what adding a Ledger transaction answers (MR-114). */
export const ledgerAddAnswerSchema: z.ZodType<LedgerAddAnswer> = z.union([
	z.object({ ok: z.literal(true), plan: ledgerAddPlan, entryId: id }),
	z.object({ ok: z.literal(false), ...ledgerFieldProblems }),
]);

const ledgerEntryWrite: z.ZodType<LedgerEntryWrite> = z.object({
	entryId: id,
	date: isoDateSchema,
	amountCents: centsSchema,
	note: text,
	status: entryStatus,
	parts: z.array(envelopePart),
	confirmed: z.boolean(),
	// A write stored before the unlock existed (an Undo plan kept for a retry) has none: it was never unlocked.
	unlocked: z.boolean().default(false),
	privateBy: opt(id),
	neededNote: z.boolean(),
	ownerId: opt(id),
});

const ledgerEditPlan: z.ZodType<LedgerEditPlan> = z.object({
	write: ledgerEntryWrite,
	confirmation: text,
	undone: text,
	undoName: text,
});

/** What an edit or a Private change answers: the plan written and the id of the Undo good right after it, or why not. */
export type LedgerEditAnswer =
	| { readonly ok: true; readonly plan: LedgerEditPlan; readonly undoId: string }
	| Extract<LedgerEditResult, { readonly ok: false }>;

/** Checks what an edit or a Private change answers (MR-115, MR-116). */
export const ledgerEditAnswerSchema: z.ZodType<LedgerEditAnswer> = z.union([
	z.object({ ok: z.literal(true), plan: ledgerEditPlan, undoId: id }),
	z.object({ ok: z.literal(false), kind: z.literal("fields"), ...ledgerFieldProblems }),
	z.object({ ok: z.literal(false), kind: z.literal("refused"), message: text }),
]);

const ledgerRemovePlan: z.ZodType<LedgerRemovePlan> = z.object({
	entryId: id,
	confirmation: text,
	undoName: text,
	undone: text,
});

/** What a remove answers: the plan and the id of the Undo good right after it, or why not in words. */
export type LedgerRemoveAnswer =
	| { readonly ok: true; readonly plan: LedgerRemovePlan; readonly undoId: string }
	| { readonly ok: false; readonly message: string };

/** Checks what removing a transaction answers (MR-117). */
export const ledgerRemoveAnswerSchema: z.ZodType<LedgerRemoveAnswer> = z.union([
	z.object({ ok: z.literal(true), plan: ledgerRemovePlan, undoId: id }),
	z.object({ ok: z.literal(false), message: text }),
]);

const ledgerLockPlan: z.ZodType<LedgerLockPlan> = z.object({
	kind: z.enum(["unlock", "relock"]),
	write: ledgerEntryWrite,
	confirmation: text,
});

/** What an unlock or a lock again answers: the plan written, or why not in words (MR-140). */
export type LedgerLockAnswer =
	{ readonly ok: true; readonly plan: LedgerLockPlan } | { readonly ok: false; readonly message: string };

/** Checks what unlock and lock again answer (admin only, MR-140). */
export const ledgerLockAnswerSchema: z.ZodType<LedgerLockAnswer> = z.union([
	z.object({ ok: z.literal(true), plan: ledgerLockPlan }),
	z.object({ ok: z.literal(false), message: text }),
]);

/** What undoing an edit, a Private change or a remove answers: a refusal is an answer, not an error. */
export type LedgerChangeUndoAnswer =
	| { readonly kind: "undone"; readonly message: string }
	| { readonly kind: "refused"; readonly message: string };

/** Checks what undoing a Ledger change answers. */
export const ledgerChangeUndoAnswerSchema: z.ZodType<LedgerChangeUndoAnswer> = z.union([
	z.object({ kind: z.literal("undone"), message: text }),
	z.object({ kind: z.literal("refused"), message: text }),
]);

/** Reorder the lines of one Ledger day (the day is in the path): what the page drew, and the order asked for (none = the usual order). */
export const ledgerReorderBodySchema = z
	.object({
		expected: z.array(id).max(LEDGER_ORDER_MAX_LINES + 50),
		order: opt(z.array(id).max(LEDGER_ORDER_MAX_LINES + 50)),
		requestId: requestIdSchema,
	})
	.strict();

/** What a reorder answers: saved, or an answer in words (nothing to do, the day changed since, or a refusal). Nothing here is an error. */
export type LedgerReorderAnswer =
	| { readonly ok: true; readonly day: string; readonly usual: boolean; readonly confirmation: string }
	| { readonly ok: false; readonly kind: "same" }
	| { readonly ok: false; readonly kind: "stale"; readonly message: string }
	| { readonly ok: false; readonly kind: "refused"; readonly message: string };

/** Checks what reordering a day's lines answers (MR-155). */
export const ledgerReorderAnswerSchema: z.ZodType<LedgerReorderAnswer> = z.union([
	z.object({ ok: z.literal(true), day: isoDateSchema, usual: z.boolean(), confirmation: text }),
	z.object({ ok: z.literal(false), kind: z.literal("same") }),
	z.object({ ok: z.literal(false), kind: z.literal("stale"), message: text }),
	z.object({ ok: z.literal(false), kind: z.literal("refused"), message: text }),
]);

/** `POST /api/ledger/transactions/:id/note`: the note as typed (the Worker checks it with core's `lineNoteCheck`) and the request id. */
export const lineNoteBodySchema = z
	.object({ note: z.string().max(LINE_NOTE_MAX * 4), requestId: requestIdSchema })
	.strict();

/** What a note write answers: kept (or already so), or words saying why not. Nothing here is an error. */
export const lineNoteAnswerSchema: z.ZodType<LineNoteAnswer> = z.union([
	z.object({ ok: z.literal(true), note: z.string().max(LINE_NOTE_MAX), repeat: z.boolean(), message: text }),
	z.object({ ok: z.literal(false), message: text }),
]);

const occurrenceRef = { itemId: id, scheduled: isoDateSchema };

/** Edit one planned date of a recurring item (MR-251): the size, the name and the day, as typed. */
export const occurrenceEditBodySchema = z
	.object({
		...occurrenceRef,
		amountText: z.string().max(40),
		name: z.string().max(OCCURRENCE_NAME_MAX + 50),
		date: z.string().max(10),
		requestId: requestIdSchema,
	})
	.strict();

/** Skip, or put back, one planned date. */
export const occurrenceRefBodySchema = z.object({ ...occurrenceRef, requestId: requestIdSchema }).strict();

/** What an occurrence write answers: saved (with the words), or an answer in words. A refusal is an answer, not an error. */
export type OccurrenceAnswer =
	| {
			readonly ok: true;
			readonly kind: "edit" | "skip" | "restore";
			readonly confirmation: string;
	  }
	| {
			readonly ok: false;
			readonly kind: "fields";
			readonly problems: readonly { readonly field: "amount" | "name" | "day"; readonly message: string }[];
			readonly firstField: "amount" | "name" | "day";
			readonly summary: string;
	  }
	| { readonly ok: false; readonly kind: "gone" | "same"; readonly message: string };

/** Checks what editing, skipping or restoring one planned date answers (MR-251, MR-252). */
export const occurrenceAnswerSchema: z.ZodType<OccurrenceAnswer> = z.union([
	z.object({ ok: z.literal(true), kind: z.enum(["edit", "skip", "restore"]), confirmation: text }),
	z.object({
		ok: z.literal(false),
		kind: z.literal("fields"),
		problems: z.array(z.object({ field: z.enum(["amount", "name", "day"]), message: text })),
		firstField: z.enum(["amount", "name", "day"]),
		summary: text,
	}),
	z.object({ ok: z.literal(false), kind: z.enum(["gone", "same"]), message: text }),
]);

export * from "./simplefin-wire.ts";
export * from "./aliases-wire.ts";
export * from "./aliases-cleanup-wire.ts";
export * from "./cleanup-wizard-wire.ts";
export * from "./cards-wire.ts";
export * from "./sale-events-wire.ts";
export * from "./tags-wire.ts";
export * from "./planned-wire.ts";
export * from "./christmas-wire.ts";
export * from "./reminders-wire.ts";
export * from "./receipts-wire.ts";
export * from "./recurring-wire.ts";
export * from "./settings-wire.ts";
export * from "./envelopes-wire.ts";
export * from "./weekly-amount-wire.ts";
export * from "./movements-wire.ts";
export * from "./borrow-wire.ts";
export * from "./pull-now-wire.ts";
export * from "./account-wire.ts";
export * from "./bug-report-wire.ts";
export * from "./ledger-search-wire.ts";
export * from "./ledger-find-wire.ts";
export * from "./breakdown-wire.ts";
export * from "./bob/wire.ts";
export * from "./flags/wire.ts";
export * from "./plans/wire.ts";
export * from "./insights/wire.ts";
export * from "./year-review/wire.ts";
export * from "./debts-wire.ts";
export * from "./debts-api-wire.ts";
export * from "./tax/wire.ts";
export * from "./recap/wire.ts";
export * from "./retirement/wire.ts";
export * from "./college-wire.ts";

// ---------------------------------------------------------------------------------------------------------------
// Net worth (MR-640 to MR-643)

/** Checks a {@link NetWorthView}. */
export const netWorthViewSchema: z.ZodType<NetWorthView> = z.strictObject({
	state: z.enum(["empty", "figures"]),
	totalCents: centsSchema,
	groups: z.array(z.strictObject({ group: z.enum(NET_WORTH_GROUPS), label: text, cents: centsSchema })),
	missing: opt(text),
	old: opt(text),
	change: opt(z.strictObject({ cents: centsSchema, sinceLabel: text, leftOut: opt(text) })),
	points: z.array(
		z.strictObject({
			day: isoDateSchema,
			label: text,
			totalCents: centsSchema,
			barPercent: z.number().int().min(0).max(100),
			note: opt(text),
		}),
	),
});
