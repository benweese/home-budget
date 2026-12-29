/**
 * The one small interface the pages read and write through. The mock (`mock-data-source.ts`) implements it
 * over the Addams household with an in-memory store, and the API source implements it against the Worker,
 * so no page ever knows which one it has. Money rules never live in a page: a page reads a {@link Snapshot} and
 * hands it to `@home-budget/core`'s view models (`partnerHome`, `partnerCheck`); a write comes back as the same
 * core result type the Worker's own re-check produces.
 */

import { type BreakdownPage, type BreakdownQuery, LEDGER_UNDONE_MESSAGE } from "@home-budget/core";
import type {
	AuditFilter,
	AuditHistoryPage,
	AccountProfile,
	FlagsView,
	DashboardMode,
	StoredEntry,
	AddChargeResult,
	AliasesSnapshot,
	CleanupWizardSnapshot,
	AvatarKey,
	BobAnswer,
	CardsSnapshot,
	InsightsView,
	NetWorthView,
	YearReviewView,
	RecapView,
	TagsSnapshot,
	PlannedCostsData,
	ChristmasData,
	RemindersData,
	IsoDate,
	RecurringSnapshot,
	EnvelopesSnapshot,
	DashboardSnapshot,
	LedgerAddRequest,
	LedgerAddResult,
	LedgerEditPlan,
	LineNoteAnswer,
	LedgerEditRequest,
	LedgerEditResult,
	LedgerLockPlan,
	LedgerPrivateRequest,
	LedgerRemovePlan,
	LedgerFindQuery,
	LedgerFound,
	LedgerSearchAnswer,
	LedgerSearchQuery,
	BulkLineRequest,
	LedgerSnapshot,
	MoveRequest,
	MoveResult,
	MovementsSnapshot,
	PartnerAddRequest,
	PartnerSnapshot,
	PlanProposal,
	PlansSnapshot,
	ReconcileAction,
	ReconcileSnapshot,
	SettingsSnapshot,
	SaveNoteRequest,
	SaveNoteResult,
	SpendRequest,
	UndoResult,
} from "@home-budget/core";
import type {
	FlagMarkAnswer,
	FlagWriteAnswer,
	BulkFixAnswer,
	BulkUndoAnswer,
	AccountChangeBody,
	AccountResult,
	BugReportBody,
	BugReportStatus,
	PlanWriteResult,
	AliasApplyPreviewBody,
	AliasCleanupBody,
	AliasCleanupResult,
	AliasNames,
	AliasApplyPreviewResult,
	AliasMergeBody,
	AliasMergePreviewBody,
	AliasMergePreviewResult,
	AliasMergeResult,
	AliasRemoveResult,
	AliasSaveBody,
	AliasSaveResult,
	CardEndBody,
	CardEndResult,
	CardRemoveBody,
	CardRemoveResult,
	CardSaveBody,
	CardSaveResult,
	DefinedTagsList,
	SaleEventSaveBody,
	SaleEventSaveResult,
	SaleEventsPage,
	TagArchiveBody,
	ChristmasBudgetBody,
	ChristmasBudgetResult,
	ChristmasCloseBody,
	ChristmasCloseResult,
	ChristmasEntryBody,
	ChristmasBuyerArchiveBody,
	ChristmasBuyerArchiveResult,
	ChristmasBuyerBody,
	ChristmasBuyerResult,
	ChristmasEntryRemoveBody,
	ChristmasEntryRemoveResult,
	ChristmasEntryResult,
	ChristmasRemoveBody,
	ChristmasRemoveResult,
	ChristmasSaveBody,
	ChristmasSaveResult,
	PlannedRemoveBody,
	PlannedRemoveResult,
	PlannedSaveBody,
	PlannedSaveResult,
	ReceiptFile,
	ReceiptGiftsBody,
	ReceiptGiftsResult,
	ReceiptGiftsSaveResult,
	ReceiptReadBody,
	ReceiptReadResult,
	ReceiptRemoveBody,
	ReceiptRemoveResult,
	ReceiptSaveBody,
	ReceiptSaveResult,
	ReceiptsData,
	ReceiptUploadBody,
	ReceiptUploadResult,
	ReminderDoneBody,
	ReminderDoneResult,
	ReminderRemoveBody,
	ReminderRemoveResult,
	ReminderSaveBody,
	ReminderSaveResult,
	TagArchiveResult,
	TagSaveBody,
	TagSaveResult,
	EnvelopeChangeBody,
	WeekChangeBody,
	EnvelopeChangeResult,
	EnvelopeSaveBody,
	EnvelopeSaveResult,
	WeeklyAmountBody,
	WeeklyAmountResult,
	DebtCreateBody,
	DebtEditBody,
	DebtPaidOffBody,
	DebtPlanCreateBody,
	RetirementAccountCreateBody,
	RetirementAccountEditBody,
	RetirementAccountRemoveBody,
	RetirementAssumptionsBody,
	RetirementBalanceBody,
	RetirementEstimateBody,
	RetirementProfileBody,
	RetirementResponse,
	RetirementWriteResult,
	DebtPlanEditBody,
	DebtPlanEndBody,
	DebtPlanWriteResult,
	DebtsResponse,
	DebtWriteResult,
	CollegeAssumptionsBody,
	CollegeAssumptionsResult,
	CollegeKidCreateBody,
	CollegeKidEditBody,
	CollegeKidRemoveBody,
	CollegeKidResult,
	CollegeResponse,
	TaxesResponse,
	TaxItemArchiveBody,
	TaxYearAsideBody,
	TaxItemCreateBody,
	TaxItemEditBody,
	TaxItemStatusBody,
	TaxItemValuesBody,
	TaxPrefillBody,
	TaxPrefillResult,
	TaxWriteResult,
	TaxYearCreateBody,
	TaxYearEditBody,
	TaxYearResultBody,
	FundCorrectionBody,
	FundGoalBody,
	FundGoalResult,
	FundCorrectionResult,
	FundCorrectionUndoBody,
	FundCorrectionUndoResult,
	FundMoneyBody,
	FundMoneyResult,
	BorrowCommitBody,
	BorrowCommitResult,
	MovementRemoveResult,
	MovementSaveBody,
	MovementSaveResult,
	LedgerReorderAnswer,
	OccurrenceAnswer,
	PartnerAddAnswer,
	RecurringEndResult,
	RecurringRemoveResult,
	RecurringSaveBody,
	RecurringSaveResult,
	PullNowResult,
	ReconcileUndoResult,
	ReconcileActionResult,
	SettingEditBody,
	SettingEditResult,
	SettingOffBody,
	SettingRemoveBody,
	SettingRemoveResult,
	SettingSaveBody,
	SettingSaveResult,
	SimplefinConnectResult,
	SimplefinDisconnectResult,
	SimplefinStatus,
	BobProposalResult,
} from "@home-budget/core/wire";

import type { AvatarLooks } from "./avatar-look-types.ts";

/** Which of the two kinds of user is signed in. The admin also gets the editors and settings. */
export type Role = "admin" | "member";

/**
 * Who is using the app. `displayNames` maps every person id to the name shown (never hard-coded in a page);
 * `avatars` maps every person id to their built-in icon key, or null for "show initials"; `looks` adds each one's colour and picture.
 */
export interface Session {
	readonly role: Role;
	readonly personId: string;
	readonly displayNames: Readonly<Record<string, string>>;
	readonly avatars: Readonly<Record<string, AvatarKey | null>>;
	/** Every person id's picked colour and uploaded picture (not private: everyone sees everyone's avatar). */
	readonly looks: AvatarLooks;
	/**
	 * Where Log out goes. Only the real app has one (Cloudflare Access ends the login there); the demo and the local
	 * test setup have no login, so it is left out and the app shows no Log out.
	 */
	readonly signOutUrl?: string;
}

/**
 * Everything Partner's page reads, as plain JSON: the API returns exactly this and the mock builds the same
 * thing, so a page can't tell them apart.
 */
export type Snapshot = PartnerSnapshot;

/** Add it. `requestId` makes a double tap or a retry write once; the second call returns the first result. */
export interface AddEntryRequest extends PartnerAddRequest {
	readonly requestId: string;
}
/**
 * What Add it answers. A write names the entry it made (`entryId`) when the source knows it, so the page can offer Undo
 * for that entry straight away; without it the entry still shows (with its Undo button) in "Recently added". The mock
 * and the API both set it; the type is the wire's own (`PartnerAddAnswer`).
 */
export type AddEntryResult = PartnerAddAnswer;

/** Add a charge from the dashboard. `requestId` makes a double tap or a retry write once, as for {@link AddEntryRequest}. */
export interface AddChargeRequest extends SpendRequest {
	readonly requestId: string;
}

/** A plain move between envelopes, and (optionally) the id of the press, so a retry of it writes once. */
export interface MoveEnvelopesRequest extends MoveRequest {
	readonly requestId?: string;
}

/** One press of "Undo the last reconcile": the run the question named, and the id of the press (a retry reuses it). */
export interface ReconcileUndoRequest {
	readonly requestId: string;
	readonly runId: string;
}

/** Which area of the change history, and how many lines to skip (the page size is fixed). */
export interface AuditHistoryQuery {
	readonly area: AuditFilter;
	readonly skip: number;
}

/**
 * One Reconcile button on one item (`itemId` is core's `reconcileItemId`), with the id of the press so a retry
 * writes once.
 */
export interface ReconcileActionRequest {
	readonly itemId: string;
	readonly action: ReconcileAction;
	readonly requestId: string;
}

/**
 * Add a transaction on the Lynx Ledger, charge or income (core's `LedgerAddRequest`). `requestId` makes a double tap or a
 * retry write once: the second call returns the first answer.
 */
export interface AddTransactionRequest extends LedgerAddRequest {
	readonly requestId: string;
}

/**
 * What an add answers: core's own result (`ledgerAddCheck`: the plan that was written, or the problems on each field) and,
 * for a write, the id of the entry made, so the page can offer Undo for it straight away.
 */
export type AddTransactionResult =
	| (Extract<LedgerAddResult, { readonly ok: true }> & { readonly entryId: string })
	| Extract<LedgerAddResult, { readonly ok: false }>;

/** Edit an open transaction on the Lynx Ledger (core's `LedgerEditRequest`). `requestId` makes a retry write once. */
export interface EditTransactionRequest extends LedgerEditRequest {
	readonly requestId: string;
}

/** Set Private (and, on a locked entry that needed a note, its note). `requestId` makes a retry write once. */
export interface SetPrivateRequest extends LedgerPrivateRequest {
	readonly requestId: string;
}

/**
 * What an edit or a Private change answers: core's own result (the plan that was written, or the problems on each field, or a
 * refusal in words) and, for a write, the `undoId` of the Undo that is good right after it.
 */
export type EditTransactionResult =
	| { readonly ok: true; readonly plan: LedgerEditPlan; readonly undoId: string }
	| Extract<LedgerEditResult, { readonly ok: false }>;

/** Unlock one locked line, or lock an unlocked one again (admin only, MR-140). `requestId` makes a retry write once. */
export interface LockTransactionRequest {
	readonly entryId: string;
	readonly requestId: string;
}

/**
 * What an unlock or a lock again answers: the plan that was written (its `confirmation` is the line to say), or why not in
 * words (not the admin, not locked, already unlocked, gone). A refusal is an answer, not an error. There is no Undo: the other
 * button is the way back.
 */
export type LockTransactionResult =
	{ readonly ok: true; readonly plan: LedgerLockPlan } | { readonly ok: false; readonly message: string };

/** Remove (delete for good) a transaction that has not posted. `requestId` makes a retry delete once. */
export interface RemoveTransactionRequest {
	readonly entryId: string;
	readonly requestId: string;
}

/** What a remove answers: the plan (with the `undoId` of the Undo that is good right after it) or why not, in words. */
export type RemoveTransactionResult =
	| { readonly ok: true; readonly plan: LedgerRemovePlan; readonly undoId: string }
	| { readonly ok: false; readonly message: string };

/**
 * What {@link DataSource.undoLedgerChange} answers. A refusal is an answer, not an error: the change was already undone, or
 * something wrote to the entry since (Undo is only good right after). Who may undo a change (the person who made it, or the
 * admin) is the server's rule to define: the mock lets whoever holds the token undo it.
 */
export type LedgerChangeUndoResult =
	| { readonly kind: "undone"; readonly message: string }
	| { readonly kind: "refused"; readonly message: string };

/** One press of Find and fix's Fix them (admin only, MR-180): the envelope ("" = none) and the lines with the versions they were listed at. */
export interface BulkFixRequest {
	readonly requestId: string;
	readonly envelopeId: string;
	readonly lines: readonly BulkLineRequest[];
}

/** Undo of a whole batch: the batch is named by the press's own request id. */
export interface BulkUndoRequest {
	readonly requestId: string;
	readonly batchId: string;
}

/**
 * Put one Ledger day's lines in order (MR-155). `expected` is the day's lines as the page drew them (core's `LedgerDay.order.ids`),
 * `order` the same lines in the new order; no `order` puts the day back in the usual order. `requestId` makes a retry write once.
 */
export interface ReorderDayRequest {
	readonly day: string;
	readonly expected: readonly string[];
	readonly order?: readonly string[] | undefined;
	readonly requestId: string;
}

/**
 * What a reorder answers: saved, or a refusal in words that isn't an error (nothing to do, the day changed since the page drew
 * it, a line that has to stay put). A failed save is a {@link DataSourceError}.
 */
export type ReorderDayResult = LedgerReorderAnswer;

/** A person's note on one Ledger line (MR-270). `requestId` makes a retry of one press write once. */
export interface LineNoteRequest {
	readonly entryId: string;
	/** The note as typed; core's `lineNoteCheck` trims it and "" takes it off. */
	readonly note: string;
	readonly requestId: string;
}

/** Edit one planned date of a recurring item: the size, the name and the day as typed (MR-251). `requestId` makes a retry write once. */
export interface EditOccurrenceRequest {
	readonly itemId: string;
	readonly scheduled: string;
	readonly amountText: string;
	readonly name: string;
	readonly date: string;
	readonly requestId: string;
}

/** Skip, or put back, one planned date of a recurring item. `requestId` makes a retry write once. */
export interface OccurrenceRefRequest {
	readonly itemId: string;
	readonly scheduled: string;
	readonly requestId: string;
}

/**
 * What an occurrence write answers: saved (with the words), or an answer in words that isn't an error (a mistake on a field, the date
 * is not there any more, nothing differs). A failed save is a {@link DataSourceError}.
 */
export type OccurrenceResult = OccurrenceAnswer;

/** What {@link DataSource.undoTransaction} says when it worked: the Lynx Ledger deletes the transaction for good, no copy kept. */
export { LEDGER_UNDONE_MESSAGE };

/** What the Monthly recap is asked for. */
export interface RecapAsk {
	readonly month?: string | undefined;
	readonly ownerId?: string | undefined;
}

/**
 * Everything the pages read and write. Get one from `getDataSource()`: the mock in dev, the demo and tests, the
 * API in the real app.
 */
export interface DataSource {
	session(): Promise<Session>;
	/** Rejects with {@link DataSourceError} when the data can't be read. */
	partnerSnapshot(): Promise<Snapshot>;
	/**
	 * Everything the dashboard reads, as plain JSON (Partner's snapshot plus the dashboard's own facts). Rejects with
	 * {@link DataSourceError} when the data can't be read. Both pages read one store: a charge added from either shows in both.
	 */
	dashboardSnapshot(): Promise<DashboardSnapshot>;
	/**
	 * Saves the signed-in person's own layout of the dashboard for one screen (MR-120): the cards in order with their width,
	 * whether hidden and what they show; `null` puts the app's own layout back for that screen. The other screen's layout is
	 * untouched, and only their snapshot shows it. Rejects with {@link DataSourceError} when it can't be saved.
	 */
	saveDashboardLayout(mode: DashboardMode, entries: readonly StoredEntry[] | null): Promise<void>;
	/**
	 * Everything the Lynx Ledger reads, as plain JSON: the dashboard's snapshot plus the facts about each entry (who made it,
	 * Private, confirmed by the bank). Another person's Private descriptions are already withheld (core's `redactLedgerFor`).
	 * Rejects with {@link DataSourceError} when the data can't be read. One store with the other pages: what is added on one
	 * shows on the others.
	 */
	ledgerSnapshot(): Promise<LedgerSnapshot>;
	/**
	 * Add a transaction from the Lynx Ledger, charge or income, as the person adding it (core's `ledgerAddCheck` checks it
	 * on the source's own numbers). A request that isn't good writes nothing and comes back as problems, one per field.
	 */
	addTransaction(request: AddTransactionRequest): Promise<AddTransactionResult>;
	/**
	 * Takes back a transaction just added from the Lynx Ledger. The same rule as {@link DataSource.undo} (the person who
	 * added it, or the admin, while it is unlocked and unchanged), but the ledger's words are the plan's: the transaction is
	 * **deleted for good**, no copy kept. A refusal is an answer, not an error. Hand in the `requestId` of the press.
	 */
	undoTransaction(entryId: string, requestId: string): Promise<UndoResult>;
	/**
	 * Saves an edit of an open transaction on the Lynx Ledger, as the person editing (core's `ledgerEditCheck` checks it on the
	 * source's own numbers). A request that isn't good writes nothing and comes back as problems, one per field, or a refusal.
	 * The answer names the `undoId` of the Undo that is good right after it.
	 */
	editTransaction(request: EditTransactionRequest): Promise<EditTransactionResult>;
	/**
	 * Ticks or unticks Private, and on a locked entry that needed a note saves the note (core's `ledgerPrivateCheck`): the
	 * only edits a locked transaction allows. Only the person who ticked Private can untick it.
	 */
	setPrivate(request: SetPrivateRequest): Promise<EditTransactionResult>;
	/**
	 * Deletes a transaction that has not posted for good: no archive, no copy kept (core's `ledgerRemoveCheck`). The audit log
	 * says only that a delete happened. The answer names the `undoId` of the Undo that is good right after it.
	 */
	removeTransaction(request: RemoveTransactionRequest): Promise<RemoveTransactionResult>;
	/**
	 * Unlocks one locked line on the Lynx Ledger (admin only, MR-140; core's `ledgerUnlockCheck` checks it on the source's own
	 * numbers). Only the lock changes: the line stays the bank's. A Member's call comes back as a refusal in words.
	 */
	unlockTransaction(request: LockTransactionRequest): Promise<LockTransactionResult>;
	/** Locks an unlocked line again, by hand (admin only, core's `ledgerRelockCheck`). */
	relockTransaction(request: LockTransactionRequest): Promise<LockTransactionResult>;
	/**
	 * Find and fix (admin only, MR-180): one page of the lines that match, from every line the viewer may see (not just the
	 * Ledger's weeks), newest first (core's `ledgerSearch`). A Member's call rejects with {@link DataSourceError} status 403.
	 */
	searchLedger(query: LedgerSearchQuery): Promise<LedgerSearchAnswer>;
	/**
	 * Searches the Ledger (MR-196 to MR-199): one page of the lines the viewer may read, old ones too, with filters, newest day first
	 * (core's `searchLedger`). Admin and Member. The answer carries the count and totals of every match and where the next page starts.
	 */
	findLedgerLines(query: LedgerFindQuery): Promise<LedgerFound>;
	/**
	 * Puts many lines in one envelope, each through the single-line fix (core's `bulkFixCheck`, MR-141): a line that changed since it
	 * was listed is skipped and counted, never an error. Admin only (a Member's call rejects 403). Idempotent on `requestId`.
	 */
	bulkFixEnvelopes(request: BulkFixRequest): Promise<BulkFixAnswer>;
	/** Undoes a whole batch: each line's own Undo, right after the press. A refusal is an answer; the counts say how many went back. */
	undoBulkFix(request: BulkUndoRequest): Promise<BulkUndoAnswer>;
	/**
	 * Undo of an edit, a Private change or a remove, right after it: puts the transaction back exactly as it was (a delete's
	 * Undo creates it again, with the same id). Good only until anything else writes to that transaction. Hand in the
	 * `requestId` of the press so a retry of it writes once.
	 */
	undoLedgerChange(undoId: string, requestId: string): Promise<LedgerChangeUndoResult>;
	/**
	 * Puts one day's lines on the Lynx Ledger in the household's order (core's `ledgerReorderCheck` checks it on the source's own
	 * numbers; display only, the same order for everyone, no balance changes). A day that changed since the page drew it comes back
	 * `stale`. Rejects with {@link DataSourceError} when it can't be saved.
	 */
	reorderLedgerDay(request: ReorderDayRequest): Promise<ReorderDayResult>;
	/**
	 * Writes (or takes off) a person's note on one Ledger line, a bank line or a locked one included, for either role (MR-270). Core's
	 * `lineNoteDecision` decides; the note is kept apart from the line's name and nothing else about the line changes. A note that is
	 * refused (too long, a line private to someone else, a line that is gone) and one that is already kept come back as words, not
	 * errors. Rejects with {@link DataSourceError} when it can't be saved.
	 */
	saveLineNote(request: LineNoteRequest): Promise<LineNoteAnswer>;
	/**
	 * Changes one planned date of a recurring item, never the item (MR-251, MR-252; core's `occurrenceEditCheck` checks it on the source's
	 * own numbers). Both roles. The Ledger reads it back on its next snapshot.
	 */
	editOccurrence(request: EditOccurrenceRequest): Promise<OccurrenceResult>;
	/** Skips one planned date of a recurring item (core's `occurrenceSkipCheck`); later dates still come. */
	skipOccurrence(request: OccurrenceRefRequest): Promise<OccurrenceResult>;
	/** Puts one planned date back to what the schedule says: takes a skip or a change away (core's `occurrenceRestoreCheck`). */
	restoreOccurrence(request: OccurrenceRefRequest): Promise<OccurrenceResult>;
	/**
	 * Add a charge: writes the entry as the person adding it, with no spend check and no pull (core's
	 * `dashboardAddCharge`). A request that isn't good writes nothing and comes back as problems.
	 */
	addCharge(request: AddChargeRequest): Promise<AddChargeResult>;
	/**
	 * Add it: writes the entry, and an accepted pull as a move in the same step, after re-checking on current data.
	 * Nothing is written when the answer changed: the result says so and carries the new answer.
	 */
	addEntry(request: AddEntryRequest): Promise<AddEntryResult>;
	/** Needs a note: saves "<App> - <what>" into a Venmo entry's note. */
	saveNote(request: SaveNoteRequest): Promise<SaveNoteResult>;
	/**
	 * A plain move between two weekly envelopes this week (a pull rides along with `addEntry` instead). Hand in the
	 * `requestId` of the press so a retry of it writes once; without one every call is a new move.
	 */
	moveBetweenEnvelopes(request: MoveEnvelopesRequest): Promise<MoveResult>;
	/**
	 * Takes back an entry somebody added through the app, while it is unlocked and unchanged (core's `canUndo`): the entry
	 * (and the move an accepted pull made) is archived, never deleted. A refusal is an answer, not an error: it carries the
	 * words. Hand in the `requestId` of the press so a retry of it writes once.
	 */
	undo(entryId: string, requestId: string): Promise<UndoResult>;
	/**
	 * Everything the Reconcile page reads: the settings' mode, every run and pull, and what needs the admin (admin only: a
	 * Member's read rejects with {@link DataSourceError} status 403). Plain JSON; core's `reconcilePage` words it.
	 */
	reconcileSnapshot(): Promise<ReconcileSnapshot>;
	/**
	 * A Reconcile button on one item (admin only). The item must still be waiting; a button that can't work comes back as
	 * `refused` with words (an answer, not an error). Nothing is deleted: Skip, Ended and Drop archive. Hand in the
	 * `requestId` of the press so a retry of it writes once.
	 */
	reconcileAction(request: ReconcileActionRequest): Promise<ReconcileActionResult>;
	/**
	 * Pull now (admin only): runs the bank pull and reconcile on demand, in the mode Settings say (dry-run reports and writes
	 * nothing; live writes). Every outcome is an answer in words, not an error: done, refused (pulls off, one already started
	 * a moment ago, no connection) or failed (it ran and didn't work; the run is saved).
	 */
	pullNow(): Promise<PullNowResult>;
	/**
	 * Undo the last reconcile (admin only; MR-370): takes back what the newest live run that wrote anything added and changed, for
	 * the lines nothing has touched since, once. A refusal (nothing to undo, already undone, the page was out of date) is an
	 * answer with words, not an error. Hand in the press's `requestId` so a retry of it writes once.
	 */
	reconcileUndo(request: ReconcileUndoRequest): Promise<ReconcileUndoResult>;
	/**
	 * The change history (admin only; MR-371): who did what and when, in words, one filter and one page at a time (newest first).
	 * Read only; no amounts, notes or names of merchants or envelopes.
	 */
	auditHistory(query: AuditHistoryQuery): Promise<AuditHistoryPage>;
	/**
	 * Settings: is a SimpleFIN connection stored and readable, and is the encryption key in place (admin only: a Member's call
	 * rejects 403). Never the connection itself: there is no field for it.
	 */
	simplefinStatus(): Promise<SimplefinStatus>;
	/**
	 * Settings: paste a SimpleFIN setup token (admin only). The server claims it and keeps the result encrypted. A token that can't
	 * be used (already used, no key, can't be reached ...) comes back as `refused` with plain words: an answer, not an error.
	 */
	simplefinConnect(token: string): Promise<SimplefinConnectResult>;
	/** Settings: wipes the stored connection (admin only). Fine when there is none. */
	simplefinDisconnect(): Promise<SimplefinDisconnectResult>;
	/**
	 * The signed-in person's own details (everyone, only their own): name, avatar, the LAST FOUR digits of their phone (never the
	 * whole number) and their active cards. Rejects with {@link DataSourceError} when it can't be read.
	 */
	accountProfile(): Promise<AccountProfile>;
	/**
	 * Changes one detail of the signed-in person's own: their name, avatar (a built-in key or `initials`) or phone (a number, or
	 * `null` to remove it). The server checks it again (core's `accountNameCheck` and the others): a value that isn't good comes
	 * back as `refused` with the words for its field, an answer and not an error. The person is never in the request.
	 */
	saveAccountProfile(change: AccountChangeBody): Promise<AccountResult>;
	/**
	 * Adds a card, by its last four digits, to the signed-in person. A last four that is already on an active card of anyone comes
	 * back `refused` ("That card is already on an account."). Hand in the `requestId` of the press so a retry writes once.
	 */
	addAccountCard(last4: string, requestId: string): Promise<AccountResult>;
	/**
	 * Removes (archives, never deletes) one of the signed-in person's own cards. A card that isn't theirs, or isn't there, comes back
	 * as `gone`. Removing one that is already removed is fine.
	 */
	removeAccountCard(id: string): Promise<AccountResult>;
	/**
	 * The alias names the Lynx Ledger's "What is it?" field suggests from (both roles). The admin also gets each alias's Match (the
	 * bank's words); a Member gets names only, and neither gets an alias tied to someone else's private envelope. Core's
	 * `aliasSuggestions` picks from it.
	 */
	aliasNames(): Promise<AliasNames>;
	/**
	 * Everything the Aliases page reads (admin only: a Member's read rejects with {@link DataSourceError} status 403): the
	 * active aliases, what an alias may point at, the money movements, the bank's words and some recent lines. Plain JSON;
	 * core's `aliasesPage`, `aliasCatches` and `tryLine` word it.
	 */
	aliasesSnapshot(): Promise<AliasesSnapshot>;
	/**
	 * The merchant cleanup wizard's steps (admin only: a Member's read rejects with {@link DataSourceError} status 403): the bank
	 * names no alias catches, a few lines each, the names an alias can't fix, and the places to pick from. Another person's private
	 * lines are left out whole. Saving a step is {@link saveAlias} (with {@link previewAliasApply} for "also apply to earlier entries").
	 */
	cleanupWizard(): Promise<CleanupWizardSnapshot>;
	/**
	 * Saves one alias (admin only): a new row, or the row named by `id`. The server checks the fields again on its own rows:
	 * a form that isn't good comes back as `refused` with the same per-field words as core's `aliasFormCheck`, and a row that
	 * is no longer there as `gone` (both are answers, not errors). Hand in the `requestId` of the press so a retry writes once.
	 */
	saveAlias(body: AliasSaveBody): Promise<AliasSaveResult>;
	/**
	 * The question before a save (admin only): how many earlier entries the alias would change ("Also apply to N earlier
	 * entries?"), a few of them in words and what was left alone. Writes nothing. Hand the answer's `asOf` and `count` back
	 * as the save's `apply` to say Yes. A form that isn't good comes back `refused`, a row that is gone `gone`.
	 */
	previewAliasApply(body: AliasApplyPreviewBody): Promise<AliasApplyPreviewResult>;
	/**
	 * The question before a merge (admin only, MR-175): how many earlier entries the merged rows would change, as
	 * {@link previewAliasApply} does for one alias. Writes nothing. Hand the answer's `asOf` and `count` back as the merge's `apply`.
	 */
	previewAliasMerge(body: AliasMergePreviewBody): Promise<AliasMergePreviewResult>;
	/**
	 * Merges several aliases into one name, envelope and owner (admin only, MR-175). The rows the kept words already catch are
	 * archived, never deleted, and with `apply` the earlier entries change too, all in one write. A merge that isn't good comes
	 * back `refused` with core's words, a row that is no longer there `gone`. Hand in the `requestId` of the press so a retry writes once.
	 */
	mergeAliases(body: AliasMergeBody): Promise<AliasMergeResult>;
	/**
	 * Asks Bob's model to PROPOSE which aliases and bank names are one place (admin only, MR-212; one batch, `cursor` = the last
	 * answer's `next` for the one after). It changes nothing and stores nothing: the groups live in the page until it is left, and
	 * applying one is {@link mergeAliases} and {@link saveAlias}. Resting, no model and an answer that couldn't be read are answers
	 * (`kind`), not errors; a Member's call rejects 403.
	 */
	proposeAliasCleanup(body: AliasCleanupBody): Promise<AliasCleanupResult>;
	/**
	 * Removes one alias (admin only). It is archived, never deleted: it stops matching and leaves the list. A row that is no
	 * longer there comes back as `gone`. Hand in the `requestId` of the press so a retry writes once.
	 */
	removeAlias(id: string, requestId: string): Promise<AliasRemoveResult>;
	/**
	 * Everything the Cards page reads (admin only: a Member's read rejects with {@link DataSourceError} status 403): the
	 * card rows, the people a card may belong to, and what reconcile reads a bank line with (aliases, money movements, the
	 * bank's words, the virtual-card owner) so the look-up can read a pasted line. Plain JSON; core's `cardsPage` and
	 * `cardLookup` word it. A pasted bank line is never sent anywhere: the look-up runs on this snapshot.
	 */
	cardsSnapshot(): Promise<CardsSnapshot>;
	/**
	 * Saves one card row (admin only): a new row, or the row named by `id` (with the `basis` the person saw). The server checks
	 * again on its own rows: a form that isn't good comes back `refused` with core's per-field words, a row that changed
	 * since it was read as `stale`, one that is no longer there as `gone` (all answers, not errors). Hand in the press's
	 * `requestId` so a retry writes once.
	 */
	saveCard(body: CardSaveBody): Promise<CardSaveResult>;
	/**
	 * Ends one card row on a day, or clears its last day with `on: null` (admin only). The row stays, so the past keeps its
	 * owner. A refusal, a changed row and a missing one are answers. Hand in the press's `requestId`.
	 */
	endCard(id: string, body: CardEndBody): Promise<CardEndResult>;
	/**
	 * Removes one card row (admin only). It is archived, never deleted: it stops mapping its card and leaves the list. A changed
	 * row comes back `stale`, a missing one `gone`. Hand in the press's `requestId`.
	 */
	removeCard(id: string, body: CardRemoveBody): Promise<CardRemoveResult>;
	/**
	 * The defined tag list a picker offers (anyone signed in): the tags that aren't archived, by label (MR-190). Plain JSON; core's
	 * `resolveNoteTags` reads a note with it. Rejects with {@link DataSourceError} when it can't be read.
	 */
	definedTags(): Promise<DefinedTagsList>;
	/**
	 * Everything the Tags page reads (admin only: a Member's read rejects with {@link DataSourceError} status 403): every row (an
	 * archived one too), the words that already mean something in notes, and the unknown words the notes use (MR-193).
	 */
	tagsSnapshot(): Promise<TagsSnapshot>;
	/**
	 * Everything the Planned costs page reads (both roles): Partner's snapshot, whose forecast already holds the needs that have a day, and
	 * the list of planned costs (MR-430 to MR-435).
	 */
	plannedCosts(): Promise<PlannedCostsData>;
	/**
	 * Saves one planned cost (both roles; a change or remove is the adder's or the admin's): a new row, or the row named by `id` with the
	 * `basis` the person saw. The server checks again on its own rows: a form that isn't good comes back `refused` with core's per-field words,
	 * a row that changed since is `stale`, one that isn't there `gone`, someone else's `not yours`, and a full list `full`. A repeat of one
	 * request id answers the same and writes once; the same id for another request rejects with a 409.
	 */
	savePlannedCost(body: PlannedSaveBody): Promise<PlannedSaveResult>;
	/** Removes (archives) one planned cost, with the same answers as a save (`gone`, `stale`, `not yours`) and the same request-id rule. */
	removePlannedCost(id: string, body: PlannedRemoveBody): Promise<PlannedRemoveResult>;
	/**
	 * One Christmas season (both roles, MR-491 to MR-495): its gifts (the ones removed or archived too, marked), the budget for each buyer, the
	 * fund envelopes a Fund gift may use, and whether the year is closed. No `year` = the next Christmas.
	 */
	christmas(year?: number): Promise<ChristmasData>;
	/**
	 * Saves one gift (both roles): a new one, or the gift named by `id` with the `basis` the person saw. The server checks again on its own
	 * rows: a form that isn't good comes back `refused` with core's per-field words, a gift that changed since is `stale`, one that isn't
	 * there `gone`, a closed year `closed`, a full list `full`. A repeat of one request id answers the same and writes once; the same id
	 * for another request rejects with a 409.
	 */
	saveChristmasGift(body: ChristmasSaveBody): Promise<ChristmasSaveResult>;
	/** Removes (archives) one gift, with the same answers as a save (`gone`, `stale`, `closed`) and the same request-id rule. */
	removeChristmasGift(id: string, body: ChristmasRemoveBody): Promise<ChristmasRemoveResult>;
	/** Sets one buyer's budget for a year (both roles); a closed year answers `closed`. */
	setChristmasBudget(body: ChristmasBudgetBody): Promise<ChristmasBudgetResult>;
	/** Closes a year (admin only; a Member's call rejects with {@link DataSourceError} status 403): bought gifts stay, the rest are archived. */
	closeChristmasYear(body: ChristmasCloseBody): Promise<ChristmasCloseResult>;
	/**
	 * Adds to one of the other Christmas lists (MR-498: a person by name). A refusal, a full list or a closed year is an answer, never a
	 * rejection; one request id per press.
	 */
	saveChristmasEntry(body: ChristmasEntryBody): Promise<ChristmasEntryResult>;
	/** Removes (archives) an entry of one of those lists. */
	removeChristmasEntry(id: string, body: ChristmasEntryRemoveBody): Promise<ChristmasEntryRemoveResult>;
	/**
	 * Adds a Christmas buyer or changes its name or tag (MR-580; admin only, a Member's call rejects with status 403). A refusal, a
	 * stale page or a full list is an answer; one request id per press.
	 */
	saveChristmasBuyer(body: ChristmasBuyerBody): Promise<ChristmasBuyerResult>;
	/** Removes or restores a buyer (MR-581; admin only). Nothing recorded under it changes. */
	setChristmasBuyerRemoved(id: string, body: ChristmasBuyerArchiveBody): Promise<ChristmasBuyerArchiveResult>;
	/** The receipts this person may see and the charges one can be attached to (both roles, MR-502 to MR-506). */
	receipts(): Promise<ReceiptsData>;
	/** Sends a photo or PDF: kept, then waiting to be read and checked. A repeat of one request id adds it once. */
	uploadReceipt(body: ReceiptUploadBody): Promise<ReceiptUploadResult>;
	/** Asks the model to draft a receipt nobody has read yet. It saves nothing as fact; `unread` or `resting` means type it in. */
	readReceipt(id: string, body: ReceiptReadBody): Promise<ReceiptReadResult>;
	/**
	 * Saves what a person checked (no `id` = typed in by hand). The server checks again with core: `refused` carries its words, a receipt
	 * changed since it was read is `stale`, one that isn't there `gone`. A repeat of one request id writes once.
	 */
	saveReceipt(body: ReceiptSaveBody): Promise<ReceiptSaveResult>;
	/** Removes (archives) one receipt, `gone` when it isn't there. Same request-id rule. */
	removeReceipt(id: string, body: ReceiptRemoveBody): Promise<ReceiptRemoveResult>;
	/** The gifts one receipt's lines can be marked as, or why none can (MR-507). */
	receiptGifts(id: string): Promise<ReceiptGiftsResult>;
	/** Marks the picked gifts bought from the receipt, all or none: `stale` when something changed. Same request-id rule. */
	markReceiptGifts(id: string, body: ReceiptGiftsBody): Promise<ReceiptGiftsSaveResult>;
	/** The photo or PDF of one receipt. */
	receiptFile(id: string): Promise<ReceiptFile>;
	/** The household's free-form reminders (both roles, MR-471 to MR-474) and the household's day: the page, the sidebar's count. */
	reminders(): Promise<RemindersData>;
	/**
	 * Saves one reminder (both roles; the list is shared): a new row, or the row named by `id` with the `basis` the person saw. The server
	 * checks again on its own rows: a form that isn't good comes back `refused` with core's per-field words, a row that changed since is
	 * `stale`, one that isn't there `gone`, and a full list `full`. A repeat of one request id answers the same and writes once; the same
	 * id for another request rejects with a 409.
	 */
	saveReminder(body: ReminderSaveBody): Promise<ReminderSaveResult>;
	/** Ticks a reminder off (`done` true) or puts it back; ticking what is already ticked is `changed: false`. Same request-id rule. */
	setReminderDone(id: string, body: ReminderDoneBody): Promise<ReminderDoneResult>;
	/** Removes (archives) one reminder, `gone` when it isn't there. Same request-id rule. */
	removeReminder(id: string, body: ReminderRemoveBody): Promise<ReminderRemoveResult>;
	/**
	 * Saves one tag row (admin only): a new row, or the row named by `id` (with the `basis` the person saw; only its label and note
	 * change). The server checks again on its own rows: a form that isn't good comes back `refused` with core's per-field words, a
	 * row that changed since it was read as `stale`, one that is no longer there as `gone` (all answers, not errors). Hand in the
	 * press's `requestId` so a retry writes once.
	 */
	saveTag(body: TagSaveBody): Promise<TagSaveResult>;
	/**
	 * Archives (`archived: true`) or restores one tag row (admin only). It is never deleted: an archived tag leaves the pickers and
	 * old notes still read it. A changed row comes back `stale`, a missing one `gone`. Hand in the press's `requestId`.
	 */
	archiveTag(id: string, body: TagArchiveBody): Promise<TagArchiveResult>;
	/**
	 * The Sale events section (anyone signed in): core's view of every event with what is left of its budget, and (admin only) what the
	 * form checks against. Plain JSON. Rejects with {@link DataSourceError} when it can't be read.
	 */
	saleEvents(): Promise<SaleEventsPage>;
	/**
	 * Saves one sale event (admin only: a Member's save rejects with status 403): a new one, or the one named by `id` (with the `basis`
	 * the person saw; its word never changes). The server checks again on its own rows: a form that isn't good comes back `refused`
	 * with core's per-field words, a row that changed since it was read `stale`, one that is no longer there `gone` (answers, not
	 * errors). Hand in the press's `requestId` so a retry writes once.
	 */
	saveSaleEvent(body: SaleEventSaveBody): Promise<SaleEventSaveResult>;
	/**
	 * Everything the Recurring items page reads (admin only: a Member's read rejects with {@link DataSourceError} status 403): today and
	 * the active items, each with the entries tied to it. Plain JSON; core's `recurringPage`, `recurringFormCheck` and `recurringPreview`
	 * word it.
	 */
	recurringSnapshot(): Promise<RecurringSnapshot>;
	/**
	 * Saves one recurring item (admin only): a new item, or the one named by `id`. The server checks again on its own rows: a form that
	 * isn't good comes back `refused` with core's per-field words, an item that changed since the page read it `stale`, one that is
	 * no longer there `gone` (all answers, not errors). A new amount, schedule or paycheck flag on a running item ends the old row
	 * the day before and starts a new one (`saved` with `change: "changed"`). Hand in the `requestId` of the press so a retry writes once.
	 */
	saveRecurring(body: RecurringSaveBody): Promise<RecurringSaveResult>;
	/**
	 * Ends one item on a day (admin only): the row stays, nothing after the day falls. `on: null` clears the last day instead
	 * (the item has no end). `basis` is what the page last saw of it.
	 */
	endRecurring(id: string, requestId: string, basis: string, on: IsoDate | null): Promise<RecurringEndResult>;
	/** Removes one item (admin only). It is archived, never deleted. `basis` is what the page last saw of it. */
	removeRecurring(id: string, requestId: string, basis: string): Promise<RecurringRemoveResult>;
	/**
	 * Everything the Settings editor reads (admin only: a Member's read rejects with {@link DataSourceError} status 403): every
	 * key the app reads with its rows, the value in force today, what is scheduled, the history. The admin's phone number
	 * arrives masked (its last two digits), never whole. Plain JSON; core's `settingsPage` words it.
	 */
	settingsSnapshot(): Promise<SettingsSnapshot>;
	/**
	 * Changes one setting (admin only): a NEW row from today or a later day, never an edit of an old one. The server checks the
	 * form again on its own rows: a refusal (per field), a stale save, a question to confirm (going live) and a key the page
	 * doesn't change all come back as answers, not errors. Hand in the `requestId` of the press so a retry writes once.
	 */
	saveSetting(key: string, body: SettingSaveBody): Promise<SettingSaveResult>;
	/**
	 * Turns an OPTIONAL key off from a day (admin only): a new row whose value is blank, which the app reads as "none". A required
	 * key, a key with no value from that day and a day that has gone by come back as `refused`. Same answers as {@link saveSetting}.
	 */
	turnOffSetting(key: string, body: SettingOffBody): Promise<SettingSaveResult>;
	/**
	 * Changes the value of a change that waits for a day AFTER today (admin only); its key and day never change. A row that
	 * isn't waiting (started, or gone) comes back as `gone`. Same answers as {@link saveSetting} otherwise.
	 */
	editSetting(key: string, day: string, body: SettingEditBody): Promise<SettingEditResult>;
	/**
	 * Takes back a change that waits for a day AFTER today (admin only). The row is kept in the server's audit log, never just
	 * lost, and the key carries on as it was. A row that isn't waiting comes back as `gone`.
	 */
	removeSetting(key: string, day: string, body: SettingRemoveBody): Promise<SettingRemoveResult>;
	/**
	 * Everything the Envelopes page reads (both roles): every envelope the person may see with its numbers. Another person's
	 * private envelope comes as an opaque row (no name, tag, kind or dates). Plain JSON; core's `envelopesPage` words it.
	 */
	envelopesEditorSnapshot(): Promise<EnvelopesSnapshot>;
	/**
	 * Saves one custom or fund envelope (both roles): a new one, or the one named by `id` (then with the `version` it was read
	 * at). The server checks the fields again on its own rows: a form that isn't good comes back as `refused` with the same
	 * per-field words as core's `envelopeFormCheck`; an envelope that is gone, changed since, or not for this person to change
	 * comes back as `gone`, `stale` or `blocked` (all answers, not errors). Hand in the `requestId` of the press so a retry writes once.
	 */
	saveEnvelope(body: EnvelopeSaveBody): Promise<EnvelopeSaveResult>;
	/** Closes one envelope: what is left goes back to cash flow. Nothing is deleted. Same answers and request-id rule as a save. */
	closeEnvelope(id: string, body: EnvelopeChangeBody): Promise<EnvelopeChangeResult>;
	/** Reopens a closed envelope that has something left. Same answers and request-id rule as a save. */
	reopenEnvelope(id: string, body: EnvelopeChangeBody): Promise<EnvelopeChangeResult>;
	/**
	 * Closes a weekly envelope for the week holding today (MR-184): it holds nothing back until next week, when it opens again by
	 * itself. Admin only (a Member's call is refused, 403). Same answers (`closed`, `gone`, `stale`, `blocked`) and request-id rule as
	 * a close; an envelope already closed for the week, or not a weekly one, is `blocked` with the words. The body names the week the
	 * page showed (`weekStart`): when the week has rolled over since, the answer is `stale` and nothing is written.
	 */
	closeEnvelopeWeek(id: string, body: WeekChangeBody): Promise<EnvelopeChangeResult>;
	/** Takes that back, on any day of that week (`reopened`). Same answers and request-id rule. */
	reopenEnvelopeWeek(id: string, body: WeekChangeBody): Promise<EnvelopeChangeResult>;
	/**
	 * Puts money into a fund (a deposit) or gives some back (a check back): a typed entry tagged to the fund. Both roles; never
	 * another person's private fund. The server checks the form again on its own numbers (a check back can't be more than the fund
	 * holds); a form that isn't good comes back as `refused` with core's words per field, and `gone` / `blocked` are answers too. Hand
	 * in the `requestId` of the press so a retry writes once.
	 */
	fundMoney(id: string, body: FundMoneyBody): Promise<FundMoneyResult>;
	/**
	 * Changes a weekly envelope's amount from this week's or next week's first day (admin only, MR-183: a Member's call rejects
	 * with {@link DataSourceError} status 403). The server checks the form again on its own rows: a form that isn't good comes back
	 * as `refused` with core's words per field; an envelope that is gone, changed since (`version`) or not a weekly one comes back as
	 * `gone`, `stale` or `blocked` (answers, not errors). Hand in the `requestId` of the press so a retry writes once.
	 */
	saveWeeklyAmount(id: string, body: WeeklyAmountBody): Promise<WeeklyAmountResult>;
	/**
	 * Corrects what a fund has left (admin only, MR-138): the body says what Left should be, the day it counts from and a note.
	 * The server works out the difference from its own numbers and writes one dated, audited correction: no entry is rewritten or
	 * removed, and checking is untouched. A form that isn't good comes back as `refused` with core's words per field; `gone` /
	 * `blocked` are answers too. Hand in the `requestId` of the press so a retry writes once.
	 */
	fundCorrection(id: string, body: FundCorrectionBody): Promise<FundCorrectionResult>;
	/**
	 * Sets or clears a fund's goal (MR-320), for the Admin and the Member alike: the body carries the amount and optional day, or
	 * `null` to clear it. The server checks the form again; a form that isn't good comes back as `refused` with core's words per
	 * field, and `gone` / `blocked` (a budget, a savings plan, a closed fund) are answers too. Hand in the press's `requestId`.
	 */
	fundGoal(id: string, body: FundGoalBody): Promise<FundGoalResult>;
	/** Undoes one correction (admin only): it stops counting and stays in the fund's history. A correction already undone is `gone`. */
	undoFundCorrection(
		id: string,
		correctionId: string,
		body: FundCorrectionUndoBody,
	): Promise<FundCorrectionUndoResult>;
	/**
	 * Everything the Money movements page reads (admin only: a Member's read rejects with {@link DataSourceError} status 403): the
	 * active rows, everyone an allowance may be for, the aliases (to warn about shared words), the bank's words and some recent
	 * lines. Plain JSON; core's `movementsPage`, `movementCatches` and `movementTryLine` word it.
	 */
	movementsSnapshot(): Promise<MovementsSnapshot>;
	/**
	 * Saves one money movement (admin only): a new row, or the row named by `id`. The server checks the fields again on its own
	 * rows: a form that isn't good comes back as `refused` with the same per-field words as core's `movementFormCheck`, and a row
	 * that is no longer there as `gone` (both are answers, not errors). Hand in the `requestId` of the press so a retry writes once.
	 */
	saveMovement(body: MovementSaveBody): Promise<MovementSaveResult>;
	/**
	 * Removes one money movement (admin only). It is archived, never deleted: it stops matching and leaves the list. A row that is
	 * no longer there comes back as `gone`. Hand in the `requestId` of the press so a retry writes once.
	 */
	removeMovement(id: string, requestId: string): Promise<MovementRemoveResult>;
	/**
	 * What "Plan a borrow" reads (admin only: a Member's read rejects with {@link DataSourceError} status 403): Partner's snapshot,
	 * whose ledger carries the Escrow and every pot entry, so core's `planBorrow` can preview a borrow with no request.
	 */
	borrowSnapshot(): Promise<Snapshot>;
	/**
	 * Plans the borrow for real (admin only, MR-285): the server plans it again on its own rows and writes one planned Mortgage
	 * borrow only when the plan is not blocked (a warning needs `acknowledged`). The same request id answers the same and writes once.
	 */
	commitBorrow(body: BorrowCommitBody): Promise<BorrowCommitResult>;
	/** Takes a planned borrow back (the Ledger's Undo): the same words as {@link DataSource.undoTransaction}. */
	undoBorrow(entryId: string, requestId: string): Promise<UndoResult>;
	/**
	 * Bob's suggested questions for the signed-in person's role, in order (a Member is offered fewer than the admin). Rejects with
	 * {@link DataSourceError} when they can't be read. Only the words come back: a chip is asked by sending its text to {@link askBob}.
	 */
	bobChips(): Promise<readonly BobSuggestion[]>;
	/**
	 * Asks Bob one question and answers in core's `BobAnswer` (an answer, a resting Bob, a refusal or "unavailable": all four are
	 * answers, not errors). A question that is a suggested chip's own words is answered from facts alone, with no model. The browser
	 * never calls a model: the Worker does, and the public demo answers the suggested questions only. Rejects with
	 * {@link DataSourceError} only when Bob can't be reached or the reply isn't a `BobAnswer`.
	 */
	askBob(question: string): Promise<BobAnswer>;
	/**
	 * Confirms something Bob proposed (an `askBob` answer of kind `proposal`) by the id of the choice taken. Only the id is sent:
	 * the server holds what was proposed and writes it through the app's own checks, so no figure can change on the way. Every
	 * outcome is an answer (saved, refused, expired, cancelled, not yours, gone), not an error; a `saved` may carry an Undo, itself
	 * confirmed with this same call. Rejects with {@link DataSourceError} only when the server can't be reached.
	 */
	bobProposalConfirm(id: string): Promise<BobProposalResult>;
	/** Cancels what Bob proposed (all of its choices): nothing is saved. */
	bobProposalCancel(id: string): Promise<BobProposalResult>;
	/**
	 * Whether "Report a problem" is set up (the Worker has what it needs to file a GitHub issue). Both roles read it; the page shows a
	 * resting state when it is not. Rejects with {@link DataSourceError} when it can't be read.
	 */
	bugReportStatus(): Promise<BugReportStatus>;
	/**
	 * Sends one problem report (both roles). The server cleans the words (core's `scrubReportText`) and files one issue; every way it can
	 * fail (not set up, over the hourly limit, GitHub refusing, blank words) is an answer, not an error. The words are never read back.
	 * Rejects with {@link DataSourceError} only when the server can't be reached.
	 */
	sendBugReport(body: BugReportBody): Promise<BugReportResult>;
	/**
	 * The warning flags raised right now for the signed-in person (core's `flagsFor`): not dismissed, highest first, with the name
	 * of anything private to someone else withheld (the amount shows). Both roles read it. Rejects with {@link DataSourceError}
	 * when it can't be read.
	 */
	flagsSnapshot(): Promise<FlagsView>;
	/**
	 * Answers a flag for the whole household (either person hides it for both). With no `snoozeUntil` it is hidden for good ("It's
	 * fine"); with one it is hidden through that day and raised again the day after ("Remind me in a week", core's `remindInAWeek`),
	 * and the day must be after today and within a year or it rejects. A flag that isn't raised any more comes back as `unknown`
	 * and nothing is written. Hand in the `requestId` of the press so a retry writes once. Rejects with {@link DataSourceError}
	 * when it can't be reached.
	 */
	dismissFlag(flagId: string, requestId: string, snoozeUntil?: IsoDate): Promise<FlagWriteAnswer>;
	/** Shows a dismissed (or reminded) flag again (the Undo line). Same answers and request id as {@link DataSource.dismissFlag}. */
	undoDismissFlag(flagId: string, requestId: string): Promise<FlagWriteAnswer>;
	/**
	 * A Member asks the admin to update the recurring amount behind a price that went up (MR-282): one press, kept once per flag (a
	 * second press, by anyone, writes nothing and answers `repeat`), and the admin's flags then say who asked. Only a price-up flag
	 * that is raised right now can be asked about, else `unknown` and nothing is written. The admin's own press rejects with a 403
	 * {@link DataSourceError}: the update is theirs to make. Same request id rule as {@link DataSource.dismissFlag}.
	 */
	askAdminToUpdateFlag(flagId: string, requestId: string): Promise<FlagWriteAnswer>;
	/**
	 * Puts a "look at this later" mark on a Ledger line (`marked` true) or takes it off (false), for the whole household (MR-248): it
	 * raises a flag of its own and never changes the line. A line that isn't on the Ledger comes back as `unknown` and nothing is
	 * written; a line already that way is a `repeat` and nothing is written. Hand in the `requestId` of the press so a retry writes
	 * once. Rejects with {@link DataSourceError} when it can't be reached.
	 */
	markEntryForLater(entryId: string, marked: boolean, requestId: string): Promise<FlagMarkAnswer>;
	/**
	 * Everything the Savings plans page reads (both roles): the viewer's own plans and everyone's shared ones in full, the other
	 * person's private plans as the amount set aside and nothing else, and what the household can carry (core's `PlansSnapshot`).
	 * Rejects with {@link DataSourceError} when it can't be read. Core's `plansPage`, `planSavings` and `reviewPlan` word it.
	 */
	plansSnapshot(): Promise<PlansSnapshot>;
	/**
	 * Writes one plan change (both roles): core's `PlanProposal` (create, edit, close, reopen, deposit, undeposit) is the ONE shape
	 * the form, Bob and the Discord buttons all send. The server checks it again on its own rows: it comes back `saved`, `refused`
	 * (the same words per field as core's `planFieldProblems`) or `gone` (a plan that isn't there or isn't for this person to see:
	 * the same words either way), all answers and not errors. Hand in the `requestId` of the press so a retry writes once.
	 */
	writePlan(requestId: string, proposal: PlanProposal): Promise<PlanWriteResult>;
	/**
	 * Everything the College page reads (both roles, MR-560 to MR-566): the snapshot core's `collegePage` runs on, whether this person
	 * may change it, and the basis to send back with a change. Rejects with {@link DataSourceError} when it can't be read.
	 */
	college(): Promise<CollegeResponse>;
	/**
	 * The College writes (all admin only: a Member's call rejects with status 403): add a kid, change one (`basis` is `meta[id].basis`
	 * as read), remove (archive) one, or save the household's assumptions (`basis` is `assumptionsBasis`). Each answers `saved`,
	 * `refused` (core's words per field), `stale` or `gone`, all answers and not errors. Hand in the `requestId` of the press so a
	 * retry writes once.
	 */
	addCollegeKid(body: CollegeKidCreateBody): Promise<CollegeKidResult>;
	editCollegeKid(id: string, body: CollegeKidEditBody): Promise<CollegeKidResult>;
	removeCollegeKid(id: string, body: CollegeKidRemoveBody): Promise<CollegeKidResult>;
	saveCollegeAssumptions(body: CollegeAssumptionsBody): Promise<CollegeAssumptionsResult>;
	/**
	 * Everything the Debts page reads (both roles, the household's one list): the snapshot core's `debtsPage` ran on, the page for
	 * the viewer's role (`page.canEdit` says whether the add / change / paid-off buttons show), and by debt id what to send back with
	 * a change. `extraCents` is the money a month to plan with on top of the payments (0 or more). Rejects with
	 * {@link DataSourceError} when it can't be read.
	 */
	debts(extraCents: number): Promise<DebtsResponse>;
	/**
	 * Adds a debt (admin only: a Member's call rejects with {@link DataSourceError} status 403). The server checks it again with
	 * core's `debtCheck`: it comes back `saved` or `refused` (core's words per field), both answers and not errors. Hand in the
	 * `requestId` of the press so a retry writes once.
	 */
	addDebt(body: DebtCreateBody): Promise<DebtWriteResult>;
	/** Changes an active debt (admin only). `basis` is the debt's `meta.basis` as read: a debt changed since comes back `stale`. */
	editDebt(id: string, body: DebtEditBody): Promise<DebtWriteResult>;
	/** Marks a debt paid off (admin only): its row stays, with the day, and the payment it is linked to ends. */
	markDebtPaidOff(id: string, body: DebtPaidOffBody): Promise<DebtWriteResult>;
	/**
	 * The debt management plan (MR-480 to MR-483; admin only, a Member's call rejects with status 403): set it up with a name and
	 * optionally the one bill that pays it, change it (`basis` is `planMeta.basis` as read), or end it (refused until every debt
	 * enrolled in it is paid off). Each answers `saved`, `refused`, `stale` or `gone`; a repeat of one press writes once.
	 */
	addDebtPlan(body: DebtPlanCreateBody): Promise<DebtPlanWriteResult>;
	editDebtPlan(id: string, body: DebtPlanEditBody): Promise<DebtPlanWriteResult>;
	endDebtPlan(id: string, body: DebtPlanEndBody): Promise<DebtPlanWriteResult>;

	/**
	 * The Retirement page's data (MR-540 to MR-550): everyone reads; a member's answer has no last 4. `canEdit` says whether to show the
	 * buttons. The page works its figures out from the snapshot itself. Rejects with {@link DataSourceError} when it can't be read.
	 */
	retirement(): Promise<RetirementResponse>;
	/**
	 * The page's writes, all the admin's (a member's rejects 403). Each answers `saved`, `refused` (core's words per field), `stale` or
	 * `gone` (none of them an error). Hand in the `requestId` of the press so a retry writes once; the same id for something else
	 * rejects with a 409.
	 */
	saveRetirementProfile(personId: string, body: RetirementProfileBody): Promise<RetirementWriteResult>;
	addRetirementAccount(body: RetirementAccountCreateBody): Promise<RetirementWriteResult>;
	editRetirementAccount(id: string, body: RetirementAccountEditBody): Promise<RetirementWriteResult>;
	removeRetirementAccount(id: string, body: RetirementAccountRemoveBody): Promise<RetirementWriteResult>;
	saveRetirementBalance(id: string, body: RetirementBalanceBody): Promise<RetirementWriteResult>;
	saveRetirementEstimate(body: RetirementEstimateBody): Promise<RetirementWriteResult>;
	saveRetirementAssumptions(body: RetirementAssumptionsBody): Promise<RetirementWriteResult>;
	/**
	 * Everything the Taxes page reads (both roles, the household's one set of tax years): the snapshot core's `taxesPage` ran on, the
	 * page for the viewer's role (`page.canEdit` says whether the buttons show), and by form id and for the year what to send back as
	 * `basis` with a change. `taxYear` is the year to show; left out, the newest. A year that has not been started shows no year.
	 * Everyone reads the checklist and the year's result; **only the admin's answer carries the numbers copied off the forms** (a Member's
	 * has none, anywhere: the Worker strips them). Rejects with {@link DataSourceError} when it can't be read.
	 */
	taxes(taxYear?: number): Promise<TaxesResponse>;
	/**
	 * Starts a tax year (admin only: a Member's call rejects with {@link DataSourceError} status 403). Its forms are copied from the
	 * newest earlier year as expected, without their numbers. Comes back `saved` or `refused` (core's `taxYearCheck` words), both
	 * answers and not errors. Hand in the `requestId` of the press so a retry writes once.
	 */
	startTaxYear(body: TaxYearCreateBody): Promise<TaxWriteResult>;
	/** Changes (or, with "", clears) a year's appointment (admin only). `basis` is the page's `yearMeta.basis` as read. */
	editTaxYear(body: TaxYearEditBody): Promise<TaxWriteResult>;
	/** Types the year's result, refund or owed with whole cents, or clears it with `result: null` (admin only). Everyone reads it. */
	saveTaxYearResult(body: TaxYearResultBody): Promise<TaxWriteResult>;
	/** Adds a form to a year (admin only): expected, no numbers. Checked again by core's `taxItemCheck`. */
	addTaxItem(body: TaxItemCreateBody): Promise<TaxWriteResult>;
	/** Changes a form's name, holder and "where it lives" note (admin only; its kind never changes). `basis` is the form's `items[id].basis`. */
	editTaxItem(id: string, body: TaxItemEditBody): Promise<TaxWriteResult>;
	/** Moves a form one step: expected, received, entered (admin only). Entering needs the numbers saved (core's `moveTaxStatus`). */
	moveTaxItem(id: string, body: TaxItemStatusBody): Promise<TaxWriteResult>;
	/** Saves the numbers copied off a form (admin only), checked by core's `taxValuesCheck`; the status stays as it is. */
	saveTaxValues(id: string, body: TaxItemValuesBody): Promise<TaxWriteResult>;
	/** Removes a form from its year's list (admin only): the row stays on the server, so nothing is lost for good. */
	removeTaxItem(id: string, body: TaxItemArchiveBody): Promise<TaxWriteResult>;
	/**
	 * Sets a whole tax year aside (admin only; MR-455): it leaves the year list, shows in the "Set aside" group and is read-only until
	 * it is brought back. `basis` is the page's `yearMeta.basis`. Comes back `saved`, `stale`, `gone` or `refused` (already set aside).
	 */
	setTaxYearAside(body: TaxYearAsideBody): Promise<TaxWriteResult>;
	/** Brings a year that is set aside back onto the year list (admin only; MR-455). */
	bringTaxYearBack(body: TaxYearAsideBody): Promise<TaxWriteResult>;
	/**
	 * Deletes a tax year for good (admin only; MR-456): only a year that is set aside and more than 4 tax years old, otherwise
	 * `refused` in words. Its forms go with it and only a tombstone (who, when, the year number) is kept. `stale` and `gone` as the rest.
	 */
	deleteTaxYear(body: TaxYearAsideBody): Promise<TaxWriteResult>;
	/**
	 * Asks Bob's model to PROPOSE amounts for a year's childcare, NEST 529 and vehicle tax forms from the household's spending (admin
	 * only: a Member's call rejects with {@link DataSourceError} status 403). It changes nothing and stores nothing: the page puts an
	 * amount into a form's box only when the admin presses "Use this amount", and saving it is {@link saveTaxValues}. Resting, no model
	 * and an answer that couldn't be read are answers (`kind`), not errors.
	 */
	proposeTaxPrefill(body: TaxPrefillBody): Promise<TaxPrefillResult>;
	/**
	 * What the dashboard's Insights widgets show (MR-230): this month and the few before it, summed by core on the server (or,
	 * on the demo, from the Addams household), for the signed-in person (another person's private things keep their amount and
	 * lose their name). One read serves every Insights widget on the page. Rejects with {@link DataSourceError} when it can't
	 * be read; "not enough history yet" is an answer, not an error. `months` is how many calendar months to read, this one
	 * included (2 to 12; left out, the usual six): a card that shows twelve asks for twelve, and the sentences and the other
	 * cards read the same whatever it is.
	 */
	getInsights(months?: number): Promise<InsightsView>;
	/**
	 * The Year in review page's one read (MR-291 to MR-300), both roles: where a calendar year's money went, summed and worded by
	 * core on the server (or, on the demo, from the Addams household): the totals by envelope and store, what the funds saved and
	 * seven insights, for the signed-in person (another person's private things keep their amount and lose their name). `year`
	 * is a past year or this one; left out it is this year, up to today. Rejects with {@link DataSourceError} when it can't be read
	 * (a year the server refuses included); "not enough history yet" and "needs a setting" are answers, not errors.
	 */
	getYearReview(year?: number): Promise<YearReviewView>;
	/**
	 * The Net worth card's one read (MR-640 to MR-643), both roles: today's total and its trend, summed and worded by core. A
	 * balance nobody knows is named, never counted as nothing. Rejects with {@link DataSourceError} when it can't be read.
	 */
	getNetWorth(): Promise<NetWorthView>;
	/**
	 * The Monthly recap page's one read (MR-410 to MR-416), both roles: one calendar month's spending against the average of the
	 * months before it, and who spent it, summed and worded by core on the server (or, on the demo, from the Addams household).
	 * `month` is `YYYY-MM` (left out: last month); `ownerId` is a person's id or `household` (left out: everyone). Another person's
	 * private things keep their amount and lose their name. Rejects with {@link DataSourceError} when it can't be read (a month that
	 * has not started or a person who is not in the household included); "no history yet" is an answer, not an error.
	 */
	getRecap(ask?: RecapAsk): Promise<RecapView>;
	/**
	 * The spending breakdown's one read (MR-510 to MR-513), both roles: the funds and tags that can be picked and, when one is
	 * asked for, its lines and totals, made by core for the person asking. It reaches back as far as the history does. Rejects with
	 * {@link DataSourceError} when it can't be read; a pick that isn't offered is an answer (`notFound`), not an error.
	 */
	breakdown(query?: BreakdownQuery): Promise<BreakdownPage>;
	/** The server's current moment: the clock every check runs on (a device clock can be wrong). */
	now(): Date;
}

/** One of Bob's suggested questions: an id the server knows it by and the words it shows (and sends back to ask it). */
export interface BobSuggestion {
	readonly id: string;
	readonly text: string;
}

/** What sending a problem report came to: logged under a number, or one of the ways it can't be (none carries the report back). */
export type BugReportResult =
	| { readonly kind: "logged"; readonly number: number }
	/** The Worker has no GitHub token or repository: reporting is not set up. */
	| { readonly kind: "off" }
	/** This person has sent their reports for the hour. */
	| { readonly kind: "limit" }
	/** GitHub didn't take it (or couldn't be reached from the Worker): nothing was saved. */
	| { readonly kind: "failed" }
	/** The words themselves were refused (blank, or nothing left once numbers and amounts were taken out): a sentence to show on the field. */
	| { readonly kind: "refused"; readonly message: string };

/** What a failed API call knew: the HTTP status and the API's error code (the mock has neither). */
export interface DataSourceErrorDetails {
	readonly status?: number;
	readonly code?: string;
}

/** A read or write that couldn't happen (offline, server error): the page shows its words and a retry. */
export class DataSourceError extends Error {
	readonly status: number | undefined;
	readonly code: string | undefined;

	constructor(message: string, details: DataSourceErrorDetails = {}) {
		super(message);
		this.name = "DataSourceError";
		this.status = details.status;
		this.code = details.code;
	}
}
