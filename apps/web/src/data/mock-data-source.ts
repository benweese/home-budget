/**
 * The mock data source: the Addams household (`@home-budget/mocks`) behind the {@link DataSource} interface, with
 * an in-memory store so a write shows up on the next read. Each scenario switch puts it in a state a page has to
 * show (see `mock-options.ts`). Dev and tests only: nothing here is real.
 */

import {
	NO_TAX_PLACE_ID,
	applyLedgerWrite,
	canUndo,
	checkUndo,
	withStoredMode,
	dashboardAddCharge,
	dateInZone,
	envelopeSummary,
	tagKey,
	HOUSEHOLD,
	ledgerAddCheck,
	ledgerEditCheck,
	ledgerEntryState,
	type TagWord,
	ledgerPrivateCheck,
	LEDGER_UNDO_GONE,
	LEDGER_UNDO_STALE,
	ledgerRelockCheck,
	ledgerRemoveCheck,
	ledgerUnlockCheck,
	ledgerReorderCheck,
	LINE_NOTE_WORDS,
	lineNoteDecision,
	lineNoteForm,
	applyOccurrencePlan,
	occurrenceEditCheck,
	occurrenceRestoreCheck,
	occurrenceSkipCheck,
	OCCURRENCE_GONE,
	isIsoDate,
	type OccurrenceOverride,
	withSortOrder,
	LEDGER_REORDERED,
	LEDGER_AUDIT_NOTES,
	NOT_THERE,
	parseIsoDate,
	partnerAdd,
	partnerMove,
	partnerSaveNote,
	redactLedgerFor,
	breakdownPage,
	type BreakdownQuery,
	parseReconcileItemId,
	planReconcileAction,
	UNDO_MESSAGES,
	UNDONE_MESSAGES,
	undoFactsOf,
	type AddChargeResult,
	type AddedFact,
	type AddPlan,
	type DashboardSnapshot,
	needsItemIds,
	bankTroublesOf,
	type EnvelopeMove,
	type ForecastEntry,
	type LedgerEntryFacts,
	type LineNoteAnswer,
	type LedgerEntryState,
	type LedgerSnapshot,
	type DashboardMode,
	type StoredEntry,
	type StoredLayout,
	type MoveResult,
	type ReconcileAction,
	type ReconcileActionPlan,
	type ReconcileLists,
	type ReconcileSnapshot,
	type SaveNoteRequest,
	type SaveNoteResult,
	type SpendRequest,
	type UndoOffer,
	type UndoResult,
	type AuditHistoryPage,
	type AuditLineFacts,
	pageAuditLines,
	undoDoneWords,
	UNDO_NONE_WORDS,
	UNDO_STALE_WORDS,
	type PlannedCost,
	type Reminder,
} from "@home-budget/core";
import {
	pullNowDoneWords,
	pullNowRefusal,
	type PullNowResult,
	type ReconcileActionResult,
	type ReconcileUndoResult,
} from "@home-budget/core/wire";
import {
	badSnapshot,
	clearLedgerSnapshot,
	demoNow,
	emptyLedgerSnapshot,
	emptySnapshot,
	ledgerSnapshot as addamsLedgerSnapshot,
	lockSnapshot,
	overLedgerSnapshot,
	overSnapshot,
	partnerSnapshot,
	people,
	recentSnapshot,
	redLedgerSnapshot,
	reconcileRecurring,
	reconcileSnapshot,
	followDays,
	showcaseEnvelopeFacts,
	showcaseLedgerSnapshot,
	showcaseRecurringRecords,
	shiftLedgerSnapshot,
	shiftDashboardFacts,
	shiftDay,
	shiftEpoch,
	auditHistoryLines,
	shiftPartnerSnapshot,
	shiftReconcileRecurring,
	shiftReconcileSnapshot,
	type ReconcileScenario,
	staleSnapshot,
	tightSnapshot,
	unlockedNow,
	unlockedSnapshot,
	withDashboardFacts,
} from "@home-budget/mocks";
import { searchLedger, type LedgerFindQuery, type LedgerSearchQuery } from "@home-budget/core";
import {
	DataSourceError,
	LEDGER_UNDONE_MESSAGE,
	type AddChargeRequest,
	type AddEntryRequest,
	type AddEntryResult,
	type AddTransactionRequest,
	type AddTransactionResult,
	type BulkFixRequest,
	type BulkUndoRequest,
	type DataSource,
	type EditTransactionRequest,
	type EditTransactionResult,
	type LedgerChangeUndoResult,
	type LineNoteRequest,
	type LockTransactionRequest,
	type LockTransactionResult,
	type EditOccurrenceRequest,
	type OccurrenceRefRequest,
	type OccurrenceResult,
	type ReorderDayRequest,
	type ReorderDayResult,
	type RemoveTransactionRequest,
	type RemoveTransactionResult,
	type SetPrivateRequest,
	type MoveEnvelopesRequest,
	type AuditHistoryQuery,
	type ReconcileActionRequest,
	type ReconcileUndoRequest,
	type Session,
	type Snapshot,
} from "./data-source.ts";
import type { DemoPerson } from "../components/DemoLogin.tsx";
import type { MockOptions, MockScenario } from "./mock-options.ts";
import { createMockAccount, type MockAccount } from "./mock-account.ts";
import { createMockAliases, type MockAliases } from "./mock-aliases.ts";
import { createMockBulkFix } from "./mock-bulk-fix.ts";
import { createMockCards, type MockCards } from "./mock-cards.ts";
import { createMockSaleEvents } from "./mock-sale-events.ts";
import { createMockTags, type MockTags } from "./mock-tags.ts";
import { createMockBob } from "./mock-bob.ts";
import { createMockBugReports, type MockBugReports } from "./mock-bug-report.ts";
import { createMockFlags } from "./mock-flags.ts";
import { createMockInsights } from "./mock-insights.ts";
import { createMockRecap } from "./mock-recap.ts";
import { createMockYearReview } from "./mock-year-review.ts";
import { createMockNetWorth } from "./mock-net-worth.ts";
import { createMockRecurring, type MockRecurring } from "./mock-recurring.ts";
import { createMockSettings, type MockSettings } from "./mock-settings.ts";
import {
	createMockEnvelopeEditor,
	type EnvelopeDrift,
	type MockEnvelopeEditor,
} from "./mock-envelope-editor.ts";
import { createMockDebts, type MockDebts } from "./mock-debts.ts";
import { createMockRetirement } from "./mock-retirement.ts";
import { createMockTaxes, type MockTaxes } from "./mock-taxes.ts";
import { createMockPlans, type MockPlans } from "./mock-plans.ts";
import { createMockChristmas } from "./mock-christmas.ts";
import { createMockCollege } from "./mock-college.ts";
import { createMockPlanned } from "./mock-planned.ts";
import { createMockReceiptGifts } from "./mock-receipt-gifts.ts";
import { createMockReceipts } from "./mock-receipts.ts";
import { createMockReminders } from "./mock-reminders.ts";
import { createMockBorrow } from "./mock-borrow.ts";
import { createMockMovements, type MockMovements } from "./mock-movements.ts";
import { createMockSimplefin } from "./mock-simplefin.ts";

/** What an add wrote, for the mock: Partner's Add it (with its price and tax) and the Lynx Ledger's add both fit. */
type WrittenPlan = Pick<AddPlan, "entry" | "move" | "summary">;

/** What a write left in the store, for tests to look at. */
export interface MockWrite {
	readonly entryId: string;
	readonly plan: WrittenPlan;
}

/** A {@link DataSource} that also lets tests look at what was written. */
export interface MockDataSource extends DataSource {
	readonly scenario: MockScenario | undefined;
	/**
	 * A request that reaches this scenario's state when checked: the answer a page shows for the scenario
	 * (`yes` by default, `pull` for over, `no` for lock, `unknown`, and `ask` for stale).
	 */
	readonly suggestedCheck: SpendRequest;
	/** Entries added so far, in order. */
	writes(): readonly MockWrite[];
	/** The moves written so far (pulls and plain moves). */
	moves(): readonly EnvelopeMove[];
	/** What the Reconcile buttons that worked would write, in order (the plan core made: archive, restart, end an item). */
	reconcileWrites(): readonly MockReconcileWrite[];
	/** The aliases the Aliases page removed (archived, not deleted), oldest first. */
	archivedAliases: MockAliases["archivedAliases"];
	/** The signed-in person's phone as stored, whole (tests only: no answer carries it). */
	storedPhone: MockAccount["storedPhone"];
	/** What the Worker would write in the audit log for each change on the Account page, in order: fixed words, never the value. */
	accountAudit: MockAccount["accountAudit"];
	/** What the demo "logged" as problem reports (cleaned words and page), for tests. */
	bugReportsLogged: MockBugReports["bugReportsLogged"];
	/** Every card row, a removed one too (archived, never deleted). */
	accountCards: MockAccount["accountCards"];
	/** The card rows the Cards page removed (archived, not deleted), oldest first. */
	archivedCards: MockCards["archivedCards"];
	/** Every tag row, an archived one too (archived, never deleted). */
	allTags: MockTags["allTags"];
	/** Every sale event as the section holds it now, for tests. */
	allSaleEvents: ReturnType<typeof createMockSaleEvents>["allSaleEvents"];
	/** Every planned cost that is not removed, for tests to look at. */
	allPlanned: () => readonly PlannedCost[];
	/** Every reminder that is not removed, for tests to look at. */
	allReminders: () => readonly Reminder[];
	/** The recurring items the Recurring items page removed (archived, not deleted), oldest first. */
	archivedRecurring: MockRecurring["archivedRecurring"];
	/** The Aliases page's earlier entries as they are now (an apply changes them), and a way to change one after the question. */
	aliasEntries: MockAliases["aliasEntries"];
	changeAliasEntryMeanwhile: MockAliases["changeAliasEntryMeanwhile"];
	/** The Settings rows as stored (the admin's number whole), for tests to look at. */
	storedSettings: MockSettings["storedSettings"];
	/** What the Worker would write in the audit log for each Envelopes change, in order: who, what, and the envelope's id. */
	envelopeAudit: MockEnvelopeEditor["envelopeAudit"];
	planAudit: MockPlans["planAudit"];
	debtAudit: MockDebts["debtAudit"];
	/** What the Worker would write in the audit log for each Taxes change, in order: ids and words, never a number, a name or a note. */
	taxAudit: MockTaxes["taxAudit"];
	/** The money movements the Money movements page removed (archived, not deleted), oldest first. */
	archivedMovements: MockMovements["archivedMovements"];
	/**
	 * What the Worker would write in the audit log for each Lynx Ledger edit, Private change, remove and Undo, in order: the
	 * kind of change and nothing about what it held (core's `LEDGER_AUDIT_NOTES`).
	 */
	ledgerAudit(): readonly string[];
}

/** One Reconcile press that worked and the write core planned for it. */
export interface MockReconcileWrite {
	readonly itemId: string;
	readonly action: ReconcileAction;
	readonly plan: Extract<ReconcileActionPlan, { readonly ok: true }>;
}

const SHOES: SpendRequest = { amountCents: 4_000, note: "shoes", date: "2026-12-03" };

const SUGGESTED: Readonly<Record<MockScenario, SpendRequest>> = {
	undone: SHOES,
	stale: SHOES,
	empty: SHOES,
	error: SHOES,
	loading: SHOES,
	over: { amountCents: 3_000, note: "snacks", date: "2026-12-03", envelopeId: "groceries" },
	lock: { amountCents: 2_000, note: "shoes", date: "2026-12-03" },
	unknown: { amountCents: 3_000, note: "gift", date: "2027-03-20" },
	tight: SHOES,
	bad: SHOES,
	locked: SHOES,
	unlocked: { ...SHOES, date: "2026-12-08" },
	recent: SHOES,
	noruns: SHOES,
	cleanrun: SHOES,
	failedpull: SHOES,
	red: SHOES,
	clear: SHOES,
};

/** Which Reconcile page state each scenario shows; every other one shows the page with items waiting. */
const RECONCILE_SCENARIO: Partial<Record<MockScenario, ReconcileScenario>> = {
	noruns: "none",
	cleanrun: "clean",
	failedpull: "failed",
	undone: "undone",
};

const NOT_FOR_YOU = "Only the admin can use the Bank page.";

export { LEDGER_UNDO_STALE };

const UNREACHABLE = "Can't reach the server right now.";

/** What the mock's pull says it found (counts only, like the Worker's line). */
const MOCK_PULL_LINE = "Checked 14 bank lines: 13 matched, 1 not yet in the record.";

/** One entry a person added through a page, with what the pages and the Lynx Ledger know of it. */
interface WrittenRow {
	id: string;
	entry: ForecastEntry;
	plan: WrittenPlan;
	fact: AddedFact;
	/** What the Lynx Ledger knows of it: who it belongs to and made it, and whether it is Private. */
	facts: LedgerEntryFacts;
}

/** What Undo needs to put one entry back: its state before the change, and where a deleted one sat. */
interface LedgerUndoRecord {
	readonly entryId: string;
	/** The entry's version right after the change: any later write to it makes the Undo stale. */
	readonly version: number;
	readonly before: LedgerEntryState;
	/** The "added through a page" fact of a written row, as it was. */
	readonly fact?: AddedFact;
	/** For a remove: the row was deleted (not just changed). A written row comes back where it sat in the order of writes. */
	readonly removed?: { readonly row?: WrittenRow; readonly index?: number };
	readonly undone: string;
}

/** The two people the demo can be used as, named from the mock household: the admin and the member. */
export function demoLogins(): readonly DemoPerson[] {
	return people.flatMap((p) =>
		p.role === "kid" ? [] : [{ as: p.role, id: p.id, name: p.name, avatar: p.avatar ?? null }],
	);
}

/** The Addams household behind the data-source interface. Each call to this starts a fresh in-memory store. */
export function createMockDataSource(options: MockOptions = {}): MockDataSource {
	const scenario = options.scenario;
	const role = options.as ?? "member";
	const personId = role === "admin" ? "gomez" : "morticia";
	// The public demo follows today: the whole household moves by whole weeks to the latest Thursday on or before the
	// real day. Only the ordinary state does: a scenario, or a clock named in the address, is exactly what was asked for.
	const days =
		options.followToday === undefined || scenario !== undefined || options.now !== undefined
			? 0
			: followDays(options.followToday);
	// The public demo's filled household: the ordinary state only, like following today.
	const showcase = options.showcase === true && scenario === undefined;
	const filled = showcase ? ("list" as const) : undefined;
	// "unlocked" is a Tuesday in the middle of the month; every other state is the demo Thursday.
	const base = scenario === "unlocked" ? unlockedNow : demoNow;
	const clock = options.now ?? (days === 0 ? base : new Date(shiftEpoch(base.getTime(), days)));

	const written: WrittenRow[] = [];
	/** Ids are never reused, even after the Lynx Ledger deletes a row for good. */
	let made = 0;
	/** The rows the Lynx Ledger's Undo deleted for good (kept only so a second press can be told it is already gone). */
	const deleted = new Map<string, { entry: ForecastEntry; fact: AddedFact }>();
	const seenTransactions = new Map<string, AddTransactionResult>();
	/**
	 * Rows of the ledger household that the Lynx Ledger changed (an edit, a Private tick): the entry and facts as they now
	 * are, by id. Rows it deleted for good are in `removedSeeds`. A row a person added through a page is in `written`
	 * instead, and is changed there.
	 */
	const editedSeeds = new Map<string, LedgerEntryState>();
	const removedSeeds = new Set<string>();
	/** How many times each entry was written by the Lynx Ledger: an Undo is good only while this is what it was right after. */
	const versions = new Map<string, number>();
	/** The Undo of each edit, Private change and remove that is still good (single use), and the ones already used. */
	const ledgerUndos = new Map<string, LedgerUndoRecord>();
	const usedLedgerUndos = new Set<string>();
	let undoMade = 0;
	/** Answers to the Lynx Ledger's writes by request id (a retry gets the first answer), and which kind of write used each id. */
	const seenEdits = new Map<string, EditTransactionResult>();
	const seenRemoves = new Map<string, RemoveTransactionResult>();
	const seenLocks = new Map<string, LockTransactionResult>();
	const seenLedgerUndos = new Map<string, LedgerChangeUndoResult>();
	const claims = new Map<
		string,
		| "edit"
		| "private"
		| "remove"
		| "undo"
		| "reorder"
		| "note"
		| "unlock"
		| "relock"
		| "occurrence-edit"
		| "occurrence-skip"
		| "occurrence-restore"
	>();
	/** The planned dates of recurring items a person changed or skipped on their own (MR-251), the one in force for each, and the answers by request id. */
	let occurrenceOverrides: readonly OccurrenceOverride[] = [];
	const seenOccurrences = new Map<string, OccurrenceResult>();
	/** The household's order of each day's lines (MR-155): a place per entry, `null` once the day went back to the usual order. */
	const places = new Map<string, number | null>();
	const seenReorders = new Map<string, ReorderDayResult>();
	/** A person's note on a line (MR-270), by entry id; "" once it was taken off. Kept apart from the line, like the Worker's column. */
	const userNotes = new Map<string, string>();
	const seenNotes = new Map<string, LineNoteAnswer>();
	const audit: string[] = [];
	const seenTransactionUndos = new Map<string, UndoResult>();
	const writtenMoves: EnvelopeMove[] = [];
	const notes = new Map<string, string>();
	const seen = new Map<string, AddEntryResult>();
	const seenCharges = new Map<string, AddChargeResult>();
	/** The entry a charge made, by the request id that made it (so Bob can offer its Undo). */
	const chargeEntryIds = new Map<string, string>();
	const built: { mock?: MockDataSource } = {};
	const liveMock = (): MockDataSource => {
		if (built.mock === undefined) throw new Error("the mock data source is not built yet");
		return built.mock;
	};
	const seenMoves = new Map<string, MoveResult>();
	const seenUndos = new Map<string, UndoResult>();
	/** Entries taken back (Undo archives, never deletes): gone from the next read, whoever wrote them. */
	const archived = new Set<string>();

	// The Reconcile page's store: what each button did shows on the next read.
	const reconcileStart = shiftReconcileSnapshot(
		reconcileSnapshot(RECONCILE_SCENARIO[scenario ?? "stale"] ?? "items"),
		days,
	);
	const reconcileFrom = shiftReconcileRecurring(reconcileRecurring, days);
	/** Entries a Reconcile button archived (never deleted): off every list. */
	const reconcileArchived = new Set<string>();
	/** Items whose roll cap "Still coming" started over: not waiting on the admin again until they wait out the cap. */
	const reconcileRestarted = new Set<string>();
	/** Answers by entry and request id (the Worker looks a replay up the same way: the same id on another item is a new press). */
	const seenReconcile = new Map<string, ReconcileActionResult>();
	/** What each press that worked would write, in order (the plan: archive, restart the roll cap, end the item it came from). */
	const reconcileWrites: MockReconcileWrite[] = [];

	/** Pull now is being answered (a second press meanwhile is refused as busy, like the Worker's two-minute claim). */
	let pullingNow = false;
	/** The moment "Undo the last reconcile" worked (the "undone" scenario starts with it done): an undo is once only. */
	let undoneAt: string | undefined =
		reconcileStart.undo?.kind === "undone" ? reconcileStart.undo.at : undefined;
	/** The answer each undo press got, by request id (a retry gets the first answer). */
	const seenUndoPresses = new Map<string, ReconcileUndoResult>();
	/** The change history (newest first): an undo adds its own line at the top. */
	const historyLines = (): AuditLineFacts[] => {
		const start = auditHistoryLines().map((l) => ({
			...l,
			at: new Date(shiftEpoch(Date.parse(l.at), days)).toISOString(),
		}));
		const offer = reconcileRead().undo;
		return undoneAt !== undefined && offer?.kind === "undone" && reconcileStart.undo?.kind !== "undone"
			? [
					{
						id: "audit-undo",
						at: undoneAt,
						actor: personId,
						area: "reconcile" as const,
						verb: "undid" as const,
						noun: "reconcile-run" as const,
						counts: [offer.reverted, offer.leftAlone] as const,
					},
					...start,
				]
			: start;
	};

	const reconcileRead = (): ReconcileSnapshot => {
		const { needsAdmin } = reconcileStart;
		const waiting = <T extends { readonly entryId: string }>(items: readonly T[]): T[] =>
			items.filter((i) => !reconcileArchived.has(i.entryId) && !reconcileRestarted.has(i.entryId));
		const offer = reconcileStart.undo;
		const undo: UndoOffer | undefined =
			undoneAt !== undefined && offer?.kind === "ready"
				? {
						kind: "undone",
						run: offer.run,
						at: undoneAt,
						reverted: offer.revertAdded + offer.revertChanged,
						leftAlone: offer.leftEdited + offer.leftGone,
					}
				: offer;
		const undoneRun = undo?.kind === "undone" ? undo.run.runId : undefined;
		return {
			...reconcileStart,
			...(undo === undefined ? {} : { undo }),
			runs: reconcileStart.runs.map((r) =>
				r.id === undoneRun && undoneAt !== undefined ? { ...r, undoneAt } : r,
			),
			needsAdmin: {
				amountDiffers: needsAdmin.amountDiffers.filter((e) => !reconcileArchived.has(e.id)),
				dropAsks: waiting(needsAdmin.dropAsks),
				didntPost: waiting(needsAdmin.didntPost),
				notAtBank: waiting(needsAdmin.notAtBank),
			},
		};
	};

	/** Receipts (MR-502 to MR-506): none until `?receipts=list`. */
	const receipts = createMockReceipts({
		personId,
		start: options.receipts ?? filled,
		clock,
		days,
		fail: () => (broken ? unreachable() : undefined),
	});

	/** The free-form reminders (MR-471 to MR-474): a shared list, none until `?reminders=list`. */
	const reminders = createMockReminders({
		personId,
		start: options.reminders ?? filled,
		clock,
		days,
		fail: () => (broken ? unreachable() : undefined),
	});

	/** The planned costs (MR-430): their needs that have a day are in every page's forecast; the page's own data reads the household as the mock shows it. */
	const planned = createMockPlanned({
		personId,
		role,
		start: options.planned ?? filled,
		clock,
		days,
		snapshot: () => read(),
		fail: () => (broken ? unreachable() : undefined),
	});

	/** The Christmas season (MR-491): gifts and budgets in memory, checked by core like the Worker does. */
	const christmasMock = createMockChristmas({
		role,
		start: options.christmas ?? filled,
		// A list named in the address is shown whole.
		showcase: showcase && options.christmas === undefined,
		clock,
		tagWords: () => {
			const { tagVocabulary: words, ledger } = readLedger();
			const funds = new Set(ledger.envelopes.filter((e) => e.kind === "fund").map((e) => e.id));
			return [
				...words.envelopes.map((e): TagWord => ({
					tag: e.tag,
					kind: funds.has(e.envelopeId) ? "fund" : "envelope",
				})),
				...words.owners.map((o): TagWord => ({ tag: o.tag, kind: "owner" })),
				...(words.debts ?? []).map((d): TagWord => ({ tag: d.tag, kind: "debt" })),
			];
		},
		// Already redacted for this person: another's Private line says nothing, its tags included.
		ledgerLines: () => {
			const { ledger, entryFacts } = readLedger();
			const userNotes = new Map(entryFacts.map((f) => [f.entryId, f.userNote]));
			return ledger.entries.map((e) => {
				const userNote = userNotes.get(e.id);
				return userNote === undefined ? e : { ...e, userNote };
			});
		},
		fail: () => (broken ? unreachable() : undefined),
	});

	/** The College page (MR-560): kids and assumptions in memory, checked by core like the Worker does. */
	const collegeMock = createMockCollege({
		role,
		start: options.college,
		clock,
		days,
		fail: () => (broken ? unreachable() : undefined),
	});

	/** Gifts marked from a receipt (MR-507): the receipts above and the Christmas season's own rows. */
	const receiptGifts = createMockReceiptGifts({ receipts, christmas: christmasMock });

	/** The debts' tags (MR-484): the Debts mock fills this in once it exists; the Ledger's notes are read with them (MR-486). */
	let debtTags: () => readonly { readonly tag: string; readonly debtId: string }[] = () => [];

	const readAll = (): Snapshot => {
		// The filled demo has one household: Partner's and the dashboard's pages read the Ledger's.
		const start = shiftPartnerSnapshot(
			showcase ? showcaseLedgerSnapshot(personId) : partnerSnapshot(personId),
			days,
		);
		const scenic =
			scenario === "stale"
				? staleSnapshot(start)
				: scenario === "empty"
					? emptySnapshot(start)
					: scenario === "over"
						? overSnapshot(start)
						: scenario === "lock"
							? lockSnapshot(start)
							: scenario === "tight"
								? tightSnapshot(start)
								: scenario === "bad"
									? badSnapshot(start)
									: scenario === "unlocked"
										? unlockedSnapshot(start)
										: scenario === "recent"
											? recentSnapshot(start)
											: start;
		const withDebts = debtTags();
		return {
			...scenic,
			...(withDebts.length === 0 ? {} : { tagVocabulary: { ...scenic.tagVocabulary, debts: withDebts } }),
			...(options.place === undefined ? {} : { salesTaxPlace: options.place }),
			...(options.tax === "off" ? { salesTaxPlace: NO_TAX_PLACE_ID } : {}),
			added: [...(scenic.added ?? []), ...written.map((w) => w.fact)],
			ledger: {
				...scenic.ledger,
				entries: [
					...scenic.ledger.entries
						// What the Ledger's page changed or deleted (its ids are its own, so this is the filled demo only).
						.filter((e) => !removedSeeds.has(e.id))
						.map((e) => editedSeeds.get(e.id)?.entry ?? e)
						.map((e) => {
							const note = notes.get(e.id);
							return note === undefined ? e : { ...e, note };
						}),
					...written.map((w) => w.entry),
				],
				moves: [...scenic.ledger.moves, ...writtenMoves],
				...(occurrenceOverrides.length === 0 ? {} : { overrides: occurrenceOverrides }),
				...(planned.plannedNeeds().length === 0 ? {} : { plannedCosts: planned.plannedNeeds() }),
			},
		};
	};

	/** What a read shows: the store without the entries Undo took back. */
	const read = (): Snapshot => {
		const all = readAll();
		return {
			...all,
			added: (all.added ?? []).filter((a) => !archived.has(a.entryId)),
			ledger: { ...all.ledger, entries: all.ledger.entries.filter((e) => !archived.has(e.id)) },
		};
	};

	/** The signed-in person's own layouts of the dashboard, in memory (a screen that isn't there is the app's own). */
	let dashboardLayout: StoredLayout = {};

	/** The dashboard's "items need you": the mock Reconcile page's own count, the admin's only. */
	const reconcileNeeds = (snapshot: DashboardSnapshot): { reconcileNeeds?: number } => {
		const viewer = snapshot.people.find((p) => p.id === snapshot.viewerId);
		const count = viewer?.role === "admin" ? needsItemIds(reconcileRead()).length : 0;
		return count === 0 ? {} : { reconcileNeeds: count };
	};

	const dashboardFacts = (): DashboardSnapshot => shiftDashboardFacts(withDashboardFacts(read()), days);

	const readDashboard = (): DashboardSnapshot => ({
		...dashboardFacts(),
		...reconcileNeeds(dashboardFacts()),
		...(dashboardLayout.wide === undefined && dashboardLayout.phone === undefined ? {} : { dashboardLayout }),
	});

	/** Keeps what a write plan says to add, so the next read of either page shows it. */
	const record = (plan: WrittenPlan, privateBy?: string): string => {
		const { entry, move } = plan;
		made += 1;
		const id = `new-${String(made)}`;
		// Each add is a second after the one before it, so "newest first" has an order even on a clock that stands still.
		const at = new Date(clock.getTime() + made * 1_000).toISOString();
		written.push({
			id,
			plan,
			facts: {
				entryId: id,
				source: "typed",
				confirmed: false,
				...(entry.ownerId === HOUSEHOLD ? {} : { ownerId: entry.ownerId }),
				createdBy: entry.createdBy,
				...(privateBy === undefined ? {} : { privateBy }),
			},
			fact: { entryId: id, addedBy: personId, addedAt: at, updatedAt: at, confirmed: false },
			entry: {
				id,
				date: entry.date,
				amountCents: entry.amountCents,
				status: entry.status,
				note: entry.note,
				parts: entry.parts,
			},
		});
		if (move !== undefined) writtenMoves.push(move);
		return id;
	};

	/** The Addams ledger in this scenario, for the person using the source (their Private rows readable, the other's withheld). */
	const ledgerStart = (): LedgerSnapshot => {
		const household = showcase ? showcaseLedgerSnapshot : addamsLedgerSnapshot;
		const start = shiftLedgerSnapshot(household(personId), days);
		switch (scenario) {
			case "stale":
				return { ...start, freshness: staleSnapshot(start).freshness };
			case "empty":
				return emptyLedgerSnapshot(start);
			case "over":
				return overLedgerSnapshot(start);
			case "red":
			case "bad":
				return redLedgerSnapshot(start);
			case "clear":
				return clearLedgerSnapshot(start);
			default:
				return start;
		}
	};

	/** A fact with the household's saved place on it (or without the one it started with, once the day went back to the usual order). */
	const withPlace = (fact: LedgerEntryFacts): LedgerEntryFacts => {
		if (!places.has(fact.entryId)) return fact;
		return withSortOrder(fact, places.get(fact.entryId));
	};

	/** A fact with the note a person wrote on it (or without it, once it was taken off). */
	const withNote = (fact: LedgerEntryFacts): LedgerEntryFacts => {
		const note = userNotes.get(fact.entryId);
		if (note === undefined) return fact;
		// eslint-disable-next-line @typescript-eslint/no-unused-vars -- removed on purpose
		const { userNote, ...rest } = fact;
		return note === "" ? rest : { ...rest, userNote: note };
	};

	/**
	 * What the Lynx Ledger reads: the ledger household with everything written through any page on top (a transaction added
	 * on the dashboard shows here, and the other way round), without the rows Undo took back. Another person's Private
	 * descriptions are withheld last, as the Worker will do.
	 */
	const readLedger = (): LedgerSnapshot => {
		const start = ledgerStart();
		const gone = (id: string): boolean => archived.has(id);
		const mine = written.filter((w) => !gone(w.id));
		const kept = (id: string): boolean => !removedSeeds.has(id) && !gone(id);
		const withDebts = debtTags();
		return redactLedgerFor(
			{
				...start,
				...(withDebts.length === 0 ? {} : { tagVocabulary: { ...start.tagVocabulary, debts: withDebts } }),
				added: [...(start.added ?? []), ...mine.map((w) => w.fact)],
				ledger: {
					...start.ledger,
					entries: [
						...start.ledger.entries
							.filter((e) => kept(e.id))
							.map((e) => editedSeeds.get(e.id)?.entry ?? e)
							// A note saved on Partner's page shows here too.
							.map((e) => {
								const note = notes.get(e.id);
								return note === undefined ? e : { ...e, note };
							}),
						...mine.map((w) => w.entry),
					],
					moves: [...start.ledger.moves, ...writtenMoves],
					...(occurrenceOverrides.length === 0 ? {} : { overrides: occurrenceOverrides }),
					...(planned.plannedNeeds().length === 0 ? {} : { plannedCosts: planned.plannedNeeds() }),
				},
				entryFacts: [
					...start.entryFacts.filter((f) => kept(f.entryId) && !editedSeeds.has(f.entryId)),
					...[...editedSeeds.values()].filter((st) => kept(st.entry.id)).map((st) => st.facts),
					...mine.map((w) => w.facts),
				].map((fact) => withNote(withPlace(fact))),
			},
			personId,
		);
	};

	/**
	 * How far each envelope's numbers have moved since the page loaded, from what was changed on any other page (the filled
	 * demo's Envelopes page keeps its own rows, so this is how a charge or an Undo elsewhere reaches it).
	 */
	const envelopeDrift = (): ReadonlyMap<string, EnvelopeDrift> => {
		const before = ledgerStart().ledger;
		const after = readLedger().ledger;
		const today = dateInZone(clock, reconcileStart.timeZone);
		return new Map(
			before.envelopes.flatMap((envelope): [string, EnvelopeDrift][] => {
				const at = envelope.cadence.kind === "custom" ? envelope.cadence.start : today;
				const was = envelopeSummary(envelope, at, today, before.entries, before.moves, before.envelopes);
				const now = envelopeSummary(envelope, at, today, after.entries, after.moves, after.envelopes);
				if (was === undefined || now === undefined) return [];
				return [
					[envelope.id, { spentCents: now.spent - was.spent, leftCents: (now.left ?? 0) - (was.left ?? 0) }],
				];
			}),
		);
	};

	// The Lynx Ledger's own writes: the raw rows (never redacted), where an edit lands, and the Undo of each.
	const writtenRow = (id: string): WrittenRow | undefined =>
		written.find((w) => w.id === id && !archived.has(id));
	const rawState = (id: string): LedgerEntryState | undefined => {
		const row = writtenRow(id);
		if (row !== undefined) return { entry: row.entry, facts: row.facts };
		if (removedSeeds.has(id) || archived.has(id)) return undefined;
		return editedSeeds.get(id) ?? ledgerEntryState(ledgerStart(), id);
	};
	let touched = 0;
	const put = (id: string, state: LedgerEntryState, fact?: AddedFact): void => {
		const row = writtenRow(id);
		if (row === undefined) {
			editedSeeds.set(id, state);
			return;
		}
		touched += 1;
		row.entry = state.entry;
		row.facts = state.facts;
		// An edit touches what Recently added and Undo adding read, so Undo adding refuses ("changed since").
		row.fact = fact ?? {
			...row.fact,
			updatedAt: new Date(clock.getTime() + (made + touched) * 1_000 + 500).toISOString(),
		};
	};
	const bump = (id: string): number => {
		const next = (versions.get(id) ?? 0) + 1;
		versions.set(id, next);
		return next;
	};
	const keepUndo = (record: Omit<LedgerUndoRecord, "version">): string => {
		undoMade += 1;
		const id = `ledger-undo-${String(undoMade)}`;
		ledgerUndos.set(id, { ...record, version: bump(record.entryId) });
		return id;
	};
	/** One write of a planned date: the same press again gets the first answer; a check that passed is kept in force, its audit line noted. */
	const occurrenceWrite = (
		requestId: string,
		kind: "occurrence-edit" | "occurrence-skip" | "occurrence-restore",
		check: () => ReturnType<typeof occurrenceSkipCheck>,
	): Promise<OccurrenceResult> => {
		if (broken) return unreachable();
		const mixed = claim(requestId, kind);
		if (mixed !== undefined) return Promise.reject(mixed);
		const first = seenOccurrences.get(requestId);
		if (first !== undefined) return Promise.resolve(first);
		const checked = check();
		if (!checked.ok) return Promise.resolve(checked);
		occurrenceOverrides = applyOccurrencePlan(occurrenceOverrides, checked.plan);
		audit.push(checked.plan.audit);
		const done: OccurrenceResult = {
			ok: true,
			kind: checked.plan.kind,
			confirmation: checked.plan.confirmation,
		};
		seenOccurrences.set(requestId, done);
		return Promise.resolve(done);
	};
	/** The schedule's own day, when what came in is one. */
	const onDay = (text: string) => (isIsoDate(text) ? parseIsoDate(text) : undefined);
	/** What a date that isn't a day says (the server refuses such a body before it gets this far). */
	const gone = { ok: false, kind: "gone", message: OCCURRENCE_GONE } as const;
	/** A request id belongs to one kind of write: using it for another is a mistake, refused in words like the server does. */
	const claim = (
		requestId: string,
		kind:
			| "edit"
			| "private"
			| "remove"
			| "undo"
			| "reorder"
			| "note"
			| "unlock"
			| "relock"
			| "occurrence-edit"
			| "occurrence-skip"
			| "occurrence-restore",
	): DataSourceError | undefined => {
		const first = claims.get(requestId);
		if (first !== undefined && first !== kind) {
			return new DataSourceError("That request id was already used for another change. Make a new request.", {
				status: 409,
			});
		}
		claims.set(requestId, kind);
		return undefined;
	};
	/** Saves what a passed check planned, and keeps the Undo that is good right after it. */
	const saveEdit = (
		plan: Extract<ReturnType<typeof ledgerEditCheck>, { readonly ok: true }>["plan"],
		audited: string,
	): EditTransactionResult => {
		const before = rawState(plan.write.entryId);
		if (before === undefined) return { ok: false, kind: "refused", message: NOT_THERE };
		const fact = writtenRow(plan.write.entryId)?.fact;
		// A line saved with another day is a new line there: it loses its place among its old day's lines (MR-155).
		if (before.entry.date !== plan.write.date) places.set(plan.write.entryId, null);
		put(plan.write.entryId, applyLedgerWrite(before, plan.write));
		audit.push(audited);
		return {
			ok: true,
			plan,
			undoId: keepUndo({
				entryId: plan.write.entryId,
				before,
				...(fact === undefined ? {} : { fact }),
				undone: plan.undone,
			}),
		};
	};

	/** Unlock or lock again (MR-140): core's check says yes or no in words; a yes changes only the lock, and leaves no Undo. */
	const changeLock = (
		requestId: string,
		entryId: string,
		kind: "unlock" | "relock",
	): Promise<LockTransactionResult> => {
		if (broken) return unreachable();
		// The admin only (MR-140): like the server, a Member is refused before anything is read.
		if (role !== "admin") return Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
		const mixed = claim(requestId, kind);
		if (mixed !== undefined) return Promise.reject(mixed);
		const first = seenLocks.get(requestId);
		if (first !== undefined) return Promise.resolve(first);
		const checked =
			kind === "unlock" ? ledgerUnlockCheck(readLedger(), entryId) : ledgerRelockCheck(readLedger(), entryId);
		if (!checked.ok) return Promise.resolve(checked);
		const before = rawState(entryId);
		if (before === undefined) return Promise.resolve({ ok: false, message: NOT_THERE });
		put(entryId, applyLedgerWrite(before, checked.plan.write));
		bump(entryId);
		audit.push(LEDGER_AUDIT_NOTES[kind]);
		seenLocks.set(requestId, checked);
		return Promise.resolve(checked);
	};

	// error: every read and write rejects. loading: every read and write hangs.
	const broken = scenario === "error" || scenario === "loading";
	const unreachable = (): Promise<never> =>
		scenario === "error"
			? Promise.reject(new DataSourceError(UNREACHABLE))
			: new Promise<never>(() => undefined);

	// The Account page's store: the session below reads names and pictures from it, so a save shows in the header at once.
	const account = createMockAccount(
		personId,
		options.noAvatars === true,
		() => (broken ? unreachable() : undefined),
		() => dateInZone(clock, reconcileStart.timeZone),
	);

	// The Taxes page's mock, held here so Bob reads the same years the Taxes page shows (one per demo, as the Worker has one set).
	const taxesMock = createMockTaxes({
		role,
		start: options.taxes,
		clock,
		timeZone: reconcileStart.timeZone,
		days,
		fail: () => (broken ? unreachable() : undefined),
	});

	const retirementMock = createMockRetirement({
		role,
		start: options.retirement,
		clock,
		timeZone: reconcileStart.timeZone,
		days,
		fail: () => (broken ? unreachable() : undefined),
	});

	const { bills, ...recurring } = createMockRecurring(
		role,
		options.recurring,
		() => (broken ? unreachable() : undefined),
		{
			days,
			...(showcase && options.recurring === undefined ? { items: showcaseRecurringRecords() } : {}),
		},
	);

	// The tag pickers also offer the sale events that are on or coming (MR-443), unless the list already has the word.
	const debtsMock = createMockDebts({
		role,
		start: options.debts,
		showcase,
		clock,
		timeZone: reconcileStart.timeZone,
		days,
		bills,
		// The Ledger as the mock shows it now, so a line typed in the Ledger with a debt's tag moves that debt (MR-485).
		ledger: () => {
			const snapshot = readLedger();
			return { entries: snapshot.ledger.entries, vocabulary: snapshot.tagVocabulary };
		},
		christmasTags: () => christmasMock.christmasTags(),
		fail: () => (broken ? unreachable() : undefined),
	});
	debtTags = () => debtsMock.debtTagWords();
	const mockTags = createMockTags(
		role,
		options.tags,
		() => (broken ? unreachable() : undefined),
		() => debtTags(),
	);
	const mockSales = createMockSaleEvents(
		role,
		options.sales,
		() => dateInZone(clock, reconcileStart.timeZone),
		() => (broken ? unreachable() : undefined),
	);
	const tagsAndSales = {
		...mockTags,
		definedTags: async () => {
			const listed = await mockTags.definedTags();
			const taken = new Set(listed.tags.map((t) => tagKey(t.name)));
			return {
				tags: [...listed.tags, ...mockSales.saleEventTags().filter((t) => !taken.has(tagKey(t.name)))],
			};
		},
		saleEvents: () => mockSales.saleEvents(),
		saveSaleEvent: (body: Parameters<typeof mockSales.saveSaleEvent>[0]) => mockSales.saveSaleEvent(body),
		allSaleEvents: () => mockSales.allSaleEvents(),
	};

	const undoLedgerChange = (undoId: string, requestId: string): Promise<LedgerChangeUndoResult> => {
		if (broken) return unreachable();
		const mixed = claim(requestId, "undo");
		if (mixed !== undefined) return Promise.reject(mixed);
		const key = `${undoId}:${requestId}`;
		const first = seenLedgerUndos.get(key);
		if (first !== undefined) return Promise.resolve(first);
		const answer = (result: LedgerChangeUndoResult): Promise<LedgerChangeUndoResult> => {
			seenLedgerUndos.set(key, result);
			return Promise.resolve(result);
		};
		const record = ledgerUndos.get(undoId);
		if (usedLedgerUndos.has(undoId)) return answer({ kind: "refused", message: "That was already undone." });
		if (record === undefined) return answer({ kind: "refused", message: LEDGER_UNDO_GONE });
		if (versions.get(record.entryId) !== record.version) {
			return answer({ kind: "refused", message: LEDGER_UNDO_STALE });
		}
		const { entryId, before, removed } = record;
		if (removed === undefined) put(entryId, before, record.fact);
		else if (removed.row === undefined) {
			removedSeeds.delete(entryId);
			editedSeeds.set(entryId, before);
		} else {
			written.splice(removed.index ?? written.length, 0, {
				...removed.row,
				entry: before.entry,
				facts: before.facts,
			});
		}
		bump(entryId);
		usedLedgerUndos.add(undoId);
		audit.push(LEDGER_AUDIT_NOTES.restore);
		return answer({ kind: "undone", message: record.undone });
	};

	const bulk = createMockBulkFix({
		admin: role === "admin",
		now: clock,
		readLedger,
		versionOf: (id) => versions.get(id) ?? 0,
		applyFix: (entryId, write, undone) => {
			const saved = saveEdit({ write, confirmation: "", undone, undoName: "" }, LEDGER_AUDIT_NOTES.bulkFix);
			return saved.ok ? saved.undoId : undefined;
		},
		undoOne: undoLedgerChange,
	});

	const mock: MockDataSource = {
		scenario,
		suggestedCheck:
			scenario === undefined
				? { ...SHOES, date: shiftDay(parseIsoDate(SHOES.date), days) }
				: SUGGESTED[scenario],
		session: (): Promise<Session> =>
			Promise.resolve({
				role,
				personId,
				displayNames: Object.fromEntries(account.accountPeople().map((p) => [p.id, p.name])),
				avatars: Object.fromEntries(account.accountPeople().map((p) => [p.id, p.avatar])),
				looks: Object.fromEntries(
					account.accountPeople().map((p) => [p.id, { colour: p.colour, picture: p.picture }]),
				),
			}),
		partnerSnapshot: () => (broken ? unreachable() : Promise.resolve(read())),
		dashboardSnapshot: () => (broken ? unreachable() : Promise.resolve(readDashboard())),
		saveDashboardLayout: (mode: DashboardMode, entries: readonly StoredEntry[] | null): Promise<void> => {
			if (broken) return unreachable();
			dashboardLayout = withStoredMode(dashboardLayout, mode, entries);
			return Promise.resolve();
		},
		ledgerSnapshot: () => (broken ? unreachable() : Promise.resolve(readLedger())),
		addTransaction: (request: AddTransactionRequest): Promise<AddTransactionResult> => {
			if (broken) return unreachable();
			const { requestId, ...asked } = request;
			const first = seenTransactions.get(requestId);
			if (first !== undefined) return Promise.resolve(first);
			const result = ledgerAddCheck(readLedger(), asked, clock);
			if (!result.ok) return Promise.resolve(result);
			const done: AddTransactionResult = {
				...result,
				entryId: record(result.plan, result.plan.entry.privateBy),
			};
			seenTransactions.set(requestId, done);
			return Promise.resolve(done);
		},
		undoTransaction: (entryId: string, requestId: string): Promise<UndoResult> => {
			if (broken) return unreachable();
			// The id of an add can't be reused for an Undo (the server refuses it in words, as an error).
			if (seen.has(requestId) || seenCharges.has(requestId) || seenTransactions.has(requestId)) {
				return Promise.reject(
					new DataSourceError(
						"That request id was already used to add this entry. Make a new request to undo it.",
						{ status: 409 },
					),
				);
			}
			const key = `${entryId}:${requestId}`;
			const replay = seenTransactionUndos.get(key);
			if (replay !== undefined) return Promise.resolve(replay);
			const snapshot = readLedger();
			const viewer = { id: personId, role: role === "admin" ? ("admin" as const) : ("member" as const) };
			const row = written.find((w) => w.id === entryId);
			const removed = deleted.get(entryId);
			const verdict =
				removed === undefined
					? checkUndo(snapshot, entryId)
					: canUndo(
							{
								id: entryId,
								source: "typed",
								status: removed.entry.status,
								confirmed: removed.fact.confirmed,
								createdBy: removed.fact.addedBy,
								createdAt: removed.fact.addedAt,
								updatedAt: removed.fact.updatedAt,
								archived: true,
							},
							viewer,
						);
			let result: UndoResult;
			if (verdict.ok && row !== undefined) {
				// Deleted for good: the row leaves the store (the mock keeps no copy but the one that answers "already undone").
				written.splice(written.indexOf(row), 1);
				deleted.set(entryId, { entry: row.entry, fact: row.fact });
				result = { kind: "undone", entryId, movedBack: false, message: LEDGER_UNDONE_MESSAGE };
			} else if (verdict.ok) {
				// Not written here, so one of the household's own lines that "Recently added" lists (the filled demo's).
				const entry = snapshot.ledger.entries.find((e) => e.id === entryId);
				const fact = snapshot.added?.find((a) => a.entryId === entryId);
				if (entry === undefined || fact === undefined) {
					result = { kind: "refused", reason: "not-found", message: UNDO_MESSAGES["not-found"] };
				} else {
					removedSeeds.add(entryId);
					deleted.set(entryId, { entry, fact });
					result = { kind: "undone", entryId, movedBack: false, message: LEDGER_UNDONE_MESSAGE };
				}
			} else {
				result = { kind: "refused", reason: verdict.reason, message: verdict.message };
			}
			seenTransactionUndos.set(key, result);
			return Promise.resolve(result);
		},
		editTransaction: (request: EditTransactionRequest): Promise<EditTransactionResult> => {
			if (broken) return unreachable();
			const { requestId, ...asked } = request;
			const mixed = claim(requestId, "edit");
			if (mixed !== undefined) return Promise.reject(mixed);
			const first = seenEdits.get(requestId);
			if (first !== undefined) return Promise.resolve(first);
			const checked = ledgerEditCheck(readLedger(), asked, clock);
			if (!checked.ok) return Promise.resolve(checked);
			const done = saveEdit(checked.plan, LEDGER_AUDIT_NOTES.edit);
			if (done.ok) seenEdits.set(requestId, done);
			return Promise.resolve(done);
		},
		setPrivate: (request: SetPrivateRequest): Promise<EditTransactionResult> => {
			if (broken) return unreachable();
			const { requestId, ...asked } = request;
			const mixed = claim(requestId, "private");
			if (mixed !== undefined) return Promise.reject(mixed);
			const first = seenEdits.get(requestId);
			if (first !== undefined) return Promise.resolve(first);
			const checked = ledgerPrivateCheck(readLedger(), asked, clock);
			if (!checked.ok) return Promise.resolve(checked);
			// A locked line whose envelope or note changed says so in the log (MR-141), like the Worker's audit line.
			const was = rawState(asked.entryId);
			const { write } = checked.plan;
			const fixed =
				was !== undefined &&
				was.facts.confirmed &&
				(write.note !== was.entry.note ||
					JSON.stringify(write.parts.map((p) => p.envelopeId)) !==
						JSON.stringify(was.entry.parts.map((p) => p.envelopeId)));
			const done = saveEdit(checked.plan, fixed ? LEDGER_AUDIT_NOTES.fix : LEDGER_AUDIT_NOTES.private);
			if (done.ok) seenEdits.set(requestId, done);
			return Promise.resolve(done);
		},
		removeTransaction: (request: RemoveTransactionRequest): Promise<RemoveTransactionResult> => {
			if (broken) return unreachable();
			const { requestId, entryId } = request;
			const mixed = claim(requestId, "remove");
			if (mixed !== undefined) return Promise.reject(mixed);
			const first = seenRemoves.get(requestId);
			if (first !== undefined) return Promise.resolve(first);
			const checked = ledgerRemoveCheck(readLedger(), entryId);
			if (!checked.ok) return Promise.resolve(checked);
			const before = rawState(entryId);
			if (before === undefined) return Promise.resolve({ ok: false, message: NOT_THERE });
			// Deleted for good: the row leaves the store. The only copy is the one Undo keeps for right after.
			const row = writtenRow(entryId);
			const index = row === undefined ? undefined : written.indexOf(row);
			if (row === undefined) removedSeeds.add(entryId);
			else written.splice(written.indexOf(row), 1);
			audit.push(LEDGER_AUDIT_NOTES.remove);
			const done: RemoveTransactionResult = {
				ok: true,
				plan: checked.plan,
				undoId: keepUndo({
					entryId,
					before,
					removed: { ...(row === undefined ? {} : { row }), ...(index === undefined ? {} : { index }) },
					undone: checked.plan.undone,
				}),
			};
			seenRemoves.set(requestId, done);
			return Promise.resolve(done);
		},
		unlockTransaction: (request: LockTransactionRequest): Promise<LockTransactionResult> =>
			changeLock(request.requestId, request.entryId, "unlock"),
		relockTransaction: (request: LockTransactionRequest): Promise<LockTransactionResult> =>
			changeLock(request.requestId, request.entryId, "relock"),
		undoLedgerChange,
		searchLedger: (query: LedgerSearchQuery) => (broken ? unreachable() : bulk.search(query)),
		findLedgerLines: (query: LedgerFindQuery) =>
			broken ? unreachable() : Promise.resolve(searchLedger(readLedger(), query, clock)),
		breakdown: async (query: BreakdownQuery = {}) => {
			if (broken) return unreachable();
			const { receipts: kept } = await receipts.receipts();
			return breakdownPage(readLedger(), clock, query, [], kept);
		},
		bulkFixEnvelopes: (request: BulkFixRequest) => (broken ? unreachable() : bulk.fix(request)),
		undoBulkFix: (request: BulkUndoRequest) => (broken ? unreachable() : bulk.undo(request)),
		reorderLedgerDay: (request: ReorderDayRequest): Promise<ReorderDayResult> => {
			if (broken) return unreachable();
			const { requestId, ...asked } = request;
			const mixed = claim(requestId, "reorder");
			if (mixed !== undefined) return Promise.reject(mixed);
			const first = seenReorders.get(requestId);
			if (first !== undefined) return Promise.resolve(first);
			const checked = ledgerReorderCheck(readLedger(), asked, clock);
			if (!checked.ok) return Promise.resolve(checked);
			for (const place of checked.plan.places) places.set(place.entryId, place.sortOrder);
			audit.push(LEDGER_REORDERED);
			const done: ReorderDayResult = {
				ok: true,
				day: checked.plan.day,
				usual: checked.plan.usual,
				confirmation: checked.plan.confirmation,
			};
			seenReorders.set(requestId, done);
			return Promise.resolve(done);
		},
		saveLineNote: (request: LineNoteRequest): Promise<LineNoteAnswer> => {
			if (broken) return unreachable();
			const { entryId, note, requestId } = request;
			const mixed = claim(requestId, "note");
			if (mixed !== undefined) return Promise.reject(mixed);
			const first = seenNotes.get(requestId);
			if (first !== undefined) return Promise.resolve(first);
			const snapshot = readLedger();
			const form = lineNoteForm(snapshot, entryId);
			// A line that isn't there, or is private to someone else, takes no note (the Worker says the same words).
			const refused: LineNoteAnswer | undefined = !snapshot.ledger.entries.some((e) => e.id === entryId)
				? { ok: false, message: LINE_NOTE_WORDS.notThere }
				: form === undefined
					? { ok: false, message: LINE_NOTE_WORDS.privateLine }
					: undefined;
			const decided = refused ?? lineNoteDecision(note, form?.value ?? "");
			const answer: LineNoteAnswer = decided.ok
				? { ok: true, note: decided.note, repeat: decided.repeat, message: decided.message }
				: decided;
			if (answer.ok && !answer.repeat) {
				userNotes.set(entryId, answer.note);
				audit.push(LINE_NOTE_WORDS.audit);
			}
			seenNotes.set(requestId, answer);
			return Promise.resolve(answer);
		},
		editOccurrence: (request: EditOccurrenceRequest): Promise<OccurrenceResult> => {
			const { requestId, ...asked } = request;
			return occurrenceWrite(requestId, "occurrence-edit", () => {
				const day = onDay(asked.scheduled);
				return day === undefined
					? gone
					: occurrenceEditCheck(readLedger(), { ...asked, scheduled: day }, clock);
			});
		},
		skipOccurrence: (request: OccurrenceRefRequest): Promise<OccurrenceResult> => {
			const { requestId, ...ref } = request;
			return occurrenceWrite(requestId, "occurrence-skip", () => {
				const day = onDay(ref.scheduled);
				return day === undefined
					? gone
					: occurrenceSkipCheck(readLedger(), { itemId: ref.itemId, scheduled: day }, clock);
			});
		},
		restoreOccurrence: (request: OccurrenceRefRequest): Promise<OccurrenceResult> => {
			const { requestId, ...ref } = request;
			return occurrenceWrite(requestId, "occurrence-restore", () => {
				const day = onDay(ref.scheduled);
				return day === undefined
					? gone
					: occurrenceRestoreCheck(readLedger(), { itemId: ref.itemId, scheduled: day }, clock);
			});
		},
		addCharge: (request: AddChargeRequest): Promise<AddChargeResult> => {
			if (broken) return unreachable();
			const { requestId, ...spend } = request;
			const first = seenCharges.get(requestId);
			if (first !== undefined) return Promise.resolve(first);
			const result = dashboardAddCharge(readDashboard(), spend, clock);
			if (result.kind === "write") {
				chargeEntryIds.set(requestId, record(result.plan));
				seenCharges.set(requestId, result);
			}
			return Promise.resolve(result);
		},
		addEntry: (request: AddEntryRequest): Promise<AddEntryResult> => {
			if (broken) return unreachable();
			const { requestId, ...spend } = request;
			const first = seen.get(requestId);
			if (first !== undefined) return Promise.resolve(first);
			const result = partnerAdd(read(), spend, clock);
			if (result.kind === "write") {
				const done = { ...result, entryId: record(result.plan) };
				seen.set(requestId, done);
				return Promise.resolve(done);
			}
			return Promise.resolve(result);
		},
		saveNote: (request: SaveNoteRequest): Promise<SaveNoteResult> => {
			if (broken) return unreachable();
			const result = partnerSaveNote(read(), request, clock);
			if (result.kind === "saved") notes.set(result.entryId, result.note);
			return Promise.resolve(result);
		},
		moveBetweenEnvelopes: (request: MoveEnvelopesRequest): Promise<MoveResult> => {
			if (broken) return unreachable();
			// The same press sent twice (a retry) writes once and gets the first answer.
			const first = request.requestId === undefined ? undefined : seenMoves.get(request.requestId);
			if (first !== undefined) return Promise.resolve(first);
			const { requestId, ...asked } = request;
			const result = partnerMove(read(), asked, clock);
			if (result.kind === "write") {
				writtenMoves.push(result.move);
				if (requestId !== undefined) seenMoves.set(requestId, result);
			}
			return Promise.resolve(result);
		},
		undo: (entryId: string, requestId: string): Promise<UndoResult> => {
			if (broken) return unreachable();
			// The id of an Add it can't be reused for an Undo (the server refuses it in words, as an error).
			if (seen.has(requestId) || seenCharges.has(requestId)) {
				return Promise.reject(
					new DataSourceError(
						"That request id was already used to add this entry. Make a new request to undo it.",
						{
							status: 409,
						},
					),
				);
			}
			const key = `${entryId}:${requestId}`;
			const first = seenUndos.get(key);
			if (first !== undefined) return Promise.resolve(first);
			const snapshot = read();
			const viewer = { id: personId, role: role === "admin" ? ("admin" as const) : ("member" as const) };
			// An entry already taken back is gone from the read; the rule still says so in words for who may know.
			const gone = undoFactsOf(readAll(), entryId);
			const verdict = archived.has(entryId)
				? canUndo(gone === undefined ? undefined : { ...gone, archived: true }, viewer)
				: checkUndo(snapshot, entryId);
			let result: UndoResult;
			if (verdict.ok) {
				archived.add(entryId);
				const move = written.find((w) => w.id === entryId)?.plan.move;
				const movedBack = move !== undefined && writtenMoves.includes(move);
				if (movedBack) writtenMoves.splice(writtenMoves.indexOf(move), 1);
				result = {
					kind: "undone",
					entryId,
					movedBack,
					message: movedBack ? UNDONE_MESSAGES.entryAndMove : UNDONE_MESSAGES.entry,
				};
			} else {
				result = { kind: "refused", reason: verdict.reason, message: verdict.message };
			}
			seenUndos.set(key, result);
			return Promise.resolve(result);
		},
		reconcileSnapshot: (): Promise<ReconcileSnapshot> => {
			if (broken) return unreachable();
			if (role !== "admin") return Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
			return Promise.resolve(reconcileRead());
		},
		pullNow: async (): Promise<PullNowResult> => {
			if (broken) return unreachable();
			if (role !== "admin") return Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
			const { mode } = reconcileRead();
			if (mode === "off") {
				return pullNowRefusal("off");
			}
			// A press while another is still being answered is the double press the Worker refuses.
			if (pullingNow) return pullNowRefusal("busy");
			pullingNow = true;
			try {
				await Promise.resolve();
			} finally {
				pullingNow = false;
			}
			return { kind: "done", mode, message: pullNowDoneWords(mode, MOCK_PULL_LINE) };
		},
		reconcileUndo: (request: ReconcileUndoRequest): Promise<ReconcileUndoResult> => {
			if (broken) return unreachable();
			if (role !== "admin") return Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
			const first = seenUndoPresses.get(request.requestId);
			if (first !== undefined) return Promise.resolve(first);
			const offer = reconcileRead().undo;
			let result: ReconcileUndoResult;
			if (offer === undefined || offer.kind === "none") {
				const reason = offer?.reason ?? "never";
				result = { kind: "refused", reason: "nothing", message: UNDO_NONE_WORDS[reason] };
			} else if (offer.kind === "undone") {
				result = { kind: "refused", reason: "already", message: "That run was already undone." };
			} else if (offer.run.runId !== request.runId) {
				// The newest run isn't the one the question named: nothing is written.
				result = { kind: "refused", reason: "stale", message: UNDO_STALE_WORDS };
			} else {
				undoneAt = clock.toISOString();
				const reverted = offer.revertAdded + offer.revertChanged;
				result = {
					kind: "done",
					reverted,
					leftEdited: offer.leftEdited,
					leftGone: offer.leftGone,
					message: undoDoneWords(reverted, offer.leftEdited, offer.leftGone),
				};
			}
			seenUndoPresses.set(request.requestId, result);
			return Promise.resolve(result);
		},
		auditHistory: (query: AuditHistoryQuery): Promise<AuditHistoryPage> => {
			if (broken) return unreachable();
			if (role !== "admin") return Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
			return Promise.resolve(pageAuditLines(historyLines(), query.area, query.skip));
		},
		reconcileAction: (request: ReconcileActionRequest): Promise<ReconcileActionResult> => {
			if (broken) return unreachable();
			if (role !== "admin") return Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
			const { itemId, action, requestId } = request;
			const parsedItem = parseReconcileItemId(itemId);
			const entryId = parsedItem?.entryId ?? itemId;
			const replayKey = `${entryId}:${requestId}`;
			const first = seenReconcile.get(replayKey);
			if (first !== undefined) {
				// A retry of one press is the same press: the same request id on the same item with another button is a mistake.
				if (first.kind === "done" && (first.itemId !== itemId || first.action !== action)) {
					return Promise.reject(
						new DataSourceError(
							"That request id was already used for a different button. Make a new request.",
							{ status: 409 },
						),
					);
				}
				return Promise.resolve(first);
			}
			const { needsAdmin } = reconcileRead();
			const lists: ReconcileLists = {
				didntPost: [...needsAdmin.didntPost],
				dropAsks: [...needsAdmin.dropAsks],
				notAtBank: [...needsAdmin.notAtBank],
			};
			const found = [...needsAdmin.didntPost, ...needsAdmin.dropAsks, ...needsAdmin.notAtBank].find(
				(i) => i.entryId === entryId,
			)?.entry;
			const recurring = reconcileFrom.get(entryId);
			const plan = planReconcileAction({
				itemId,
				action,
				lists,
				entry:
					found === undefined
						? undefined
						: {
								id: found.id,
								date: found.date,
								locked: false,
								...(recurring === undefined ? {} : { recurring }),
							},
				today: dateInZone(clock, reconcileStart.timeZone),
			});
			let result: ReconcileActionResult;
			if (plan.ok) {
				reconcileWrites.push({ itemId, action, plan });
				if (plan.archive) reconcileArchived.add(plan.entryId);
				if (plan.restartRollOn !== undefined) reconcileRestarted.add(plan.entryId);
				result = { kind: "done", itemId, action, message: plan.message };
			} else {
				result = { kind: "refused", message: plan.message };
			}
			// Only a press that worked is kept: a refused one can be pressed again with the same id once things change.
			if (result.kind === "done") seenReconcile.set(replayKey, result);
			return Promise.resolve(result);
		},
		...createMockSimplefin(role, options.simplefin, () => (broken ? unreachable() : undefined)),
		accountProfile: account.accountProfile,
		saveAccountProfile: account.saveAccountProfile,
		addAccountCard: account.addAccountCard,
		removeAccountCard: account.removeAccountCard,
		storedPhone: account.storedPhone,
		accountAudit: account.accountAudit,
		accountCards: account.accountCards,
		...createMockAliases(role, options.aliases, () => (broken ? unreachable() : undefined), options.cleanup),
		...createMockCards(role, options.cards, () => (broken ? unreachable() : undefined)),
		...tagsAndSales,
		plannedCosts: () => planned.plannedCosts(),
		savePlannedCost: (body) => planned.savePlannedCost(body),
		removePlannedCost: (id, body) => planned.removePlannedCost(id, body),
		allPlanned: () => planned.allPlanned(),
		christmas: (year) => christmasMock.christmas(year),
		saveChristmasGift: (body) => christmasMock.saveChristmasGift(body),
		removeChristmasGift: (id, body) => christmasMock.removeChristmasGift(id, body),
		setChristmasBudget: (body) => christmasMock.setChristmasBudget(body),
		closeChristmasYear: (body) => christmasMock.closeChristmasYear(body),
		saveChristmasEntry: (body) => christmasMock.saveChristmasEntry(body),
		removeChristmasEntry: (id, body) => christmasMock.removeChristmasEntry(id, body),
		saveChristmasBuyer: (body) => christmasMock.saveChristmasBuyer(body),
		setChristmasBuyerRemoved: (id, body) => christmasMock.setChristmasBuyerRemoved(id, body),
		...collegeMock,
		receipts: () => receipts.receipts(),
		uploadReceipt: (body) => receipts.uploadReceipt(body),
		readReceipt: (id, body) => receipts.readReceipt(id, body),
		saveReceipt: (body) => receipts.saveReceipt(body),
		removeReceipt: (id, body) => receipts.removeReceipt(id, body),
		receiptFile: (id) => receipts.receiptFile(id),
		receiptGifts: (id) => receiptGifts.receiptGifts(id),
		markReceiptGifts: (id, body) => receiptGifts.markReceiptGifts(id, body),
		reminders: () => reminders.reminders(),
		saveReminder: (body) => reminders.saveReminder(body),
		setReminderDone: (id, body) => reminders.setReminderDone(id, body),
		removeReminder: (id, body) => reminders.removeReminder(id, body),
		allReminders: () => reminders.allReminders(),
		...recurring,
		...createMockFlags({
			personId,
			isAdmin: role === "admin",
			now: base,
			timeZone: reconcileStart.timeZone,
			fail: () => (broken ? unreachable() : undefined),
			debtAlerts: () => debtsMock.debtAlerts(),
			// The public demo's To do names the accounts its Bank page shows in trouble (the admin's only, MR-601).
			...(showcase && role === "admin"
				? {
						bankTroubles: () =>
							bankTroublesOf(reconcileRead().bankAccounts, (moment) =>
								dateInZone(new Date(moment), reconcileStart.timeZone),
							),
					}
				: {}),
			lineOf: (entryId) => {
				const state = rawState(entryId);
				if (state === undefined) return undefined;
				const by = state.facts.privateBy;
				return by === undefined ? state.entry : { ...state.entry, privateBy: by };
			},
		}),
		...createMockBugReports(options.bugReport, () => (broken ? unreachable() : undefined)),
		...createMockBob({
			asker: {
				id: personId,
				name: account.accountPeople().find((p) => p.id === personId)?.name ?? personId,
				role,
			},
			now: clock,
			partner: read,
			dashboard: readDashboard,
			recurring: () => recurring.billsForBob(),
			insights: () => liveMock().getInsights(),
			flags: () => liveMock().flagsSnapshot(),
			// The year in review as the page reads it (a pure function of the mock history, so a second copy of the mock is the same view).
			yearReview: () =>
				createMockYearReview({
					role,
					now: clock,
					timeZone: reconcileStart.timeZone,
					start: options.yearReview,
					...(showcase ? { records: showcaseRecurringRecords() } : {}),
					fail: () => (broken ? unreachable() : undefined),
				}).getYearReview(),
			// The Taxes page as this person reads it, with no worksheet: no box value is ever in Bob's hands.
			taxes: async () => ({ ...(await taxesMock.taxes()).page, worksheet: null }),
			fail: () => (broken ? unreachable() : undefined),
			writes: {
				plans: () => liveMock().plansSnapshot(),
				writePlan: (requestId, proposal) => liveMock().writePlan(requestId, proposal),
				addCharge: async (request, requestId) => {
					const answer = await liveMock().addCharge({ ...request, requestId });
					return answer.kind === "write"
						? { ok: true, message: answer.message, entryId: chargeEntryIds.get(requestId) ?? "" }
						: { ok: false, message: answer.problems.join(" ") };
				},
				undoEntry: (entryId, requestId) => liveMock().undo(entryId, requestId),
			},
		}),
		...createMockInsights({
			role,
			now: clock,
			timeZone: reconcileStart.timeZone,
			start: options.insights,
			fail: () => (broken ? unreachable() : undefined),
		}),
		...createMockYearReview({
			role,
			now: clock,
			timeZone: reconcileStart.timeZone,
			start: options.yearReview,
			...(showcase ? { records: showcaseRecurringRecords() } : {}),
			fail: () => (broken ? unreachable() : undefined),
		}),
		...createMockNetWorth({
			dashboard: () => readDashboard(),
			debts: () => liveMock().debts(0),
			retirement: () => liveMock().retirement(),
			college: () => liveMock().college(),
			today: () => dateInZone(clock, reconcileStart.timeZone),
			fail: () => (broken ? unreachable() : undefined),
		}),
		...createMockRecap({
			role,
			now: clock,
			timeZone: reconcileStart.timeZone,
			start: options.recap,
			fail: () => (broken ? unreachable() : undefined),
		}),
		...createMockSettings(
			role,
			options.settings,
			() => (broken ? unreachable() : undefined),
			() => dateInZone(clock, reconcileStart.timeZone),
			reconcileStart.timeZone,
		),
		...createMockEnvelopeEditor({
			...(showcase && options.envelopes === undefined
				? { facts: showcaseEnvelopeFacts(), drift: envelopeDrift }
				: {}),
			personId,
			role,
			start: options.envelopes,
			clock,
			days,
			fail: () => (broken ? unreachable() : undefined),
		}),
		...createMockPlans({
			personId,
			start: options.plans,
			clock,
			days,
			fail: () => (broken ? unreachable() : undefined),
		}),
		...debtsMock,
		...taxesMock,
		...retirementMock,
		...createMockMovements(role, options.movements, () => (broken ? unreachable() : undefined)),
		...createMockBorrow(
			role,
			() => read(),
			() => clock,
			() => (broken ? unreachable() : undefined),
		),
		now: () => clock,
		writes: () => written.map((w) => ({ entryId: w.id, plan: w.plan })),
		moves: () => writtenMoves,
		reconcileWrites: () => reconcileWrites,
		ledgerAudit: () => audit,
	};
	built.mock = mock;
	return mock;
}
