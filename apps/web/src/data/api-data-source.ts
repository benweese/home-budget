/**
 * The API data source: the same {@link DataSource} interface as the mock, backed by the Worker's `/api` routes through
 * the typed Hono client (`hc<AppType>`, a type-only import: no server code reaches the bundle). Everything that comes
 * back is parsed with the wire schemas in `@home-budget/core/wire`, so a page never holds a value the server only
 * promised. Money rules stay in core: a write is re-checked by the Worker with core's own functions and the answer is
 * core's result type, exactly what the mock returns.
 *
 * - `now()` is the server's moment: every answer carries `X-Server-Now`, and the clock runs on from the latest one with
 *   a monotonic timer (the device's wall clock is never read). With a local `now` override it stays on that moment.
 * - Who is signed in comes from Cloudflare Access in production (it adds the login header itself; the app sends
 *   nothing). A local build can hand in a stub login (`token`, see `local-login.ts`); this file never makes one.
 * - Any failure (no connection, an error answer, an answer that isn't the expected shape) rejects with a
 *   {@link DataSourceError} in plain words; the page shows them and offers a retry.
 */

import {
	accountProfileSchema,
	accountResultSchema,
	bugReportLoggedSchema,
	bugReportStatusSchema,
	addChargeResultSchema,
	aliasApplyPreviewResultSchema,
	aliasMergePreviewResultSchema,
	aliasCleanupResultSchema,
	aliasNamesSchema,
	flagsViewSchema,
	flagMarkAnswerSchema,
	flagWriteAnswerSchema,
	aliasMergeResultSchema,
	aliasRemoveResultSchema,
	aliasSaveResultSchema,
	aliasesSnapshotSchema,
	cleanupWizardSnapshotSchema,
	bobAnswerSchema,
	bobProposalResultSchema,
	cardEndResultSchema,
	cardRemoveResultSchema,
	cardSaveResultSchema,
	cardsSnapshotSchema,
	definedTagsListSchema,
	saleEventSaveResultSchema,
	saleEventsPageSchema,
	tagArchiveResultSchema,
	tagSaveResultSchema,
	tagsSnapshotSchema,
	plannedCostsDataSchema,
	christmasBudgetResultSchema,
	christmasCloseResultSchema,
	christmasDataSchema,
	christmasBuyerArchiveResultSchema,
	christmasBuyerResultSchema,
	christmasEntryRemoveResultSchema,
	christmasEntryResultSchema,
	christmasRemoveResultSchema,
	christmasSaveResultSchema,
	collegeAssumptionsResultSchema,
	collegeKidResultSchema,
	collegeResponseSchema,
	plannedRemoveResultSchema,
	plannedSaveResultSchema,
	receiptFileSchema,
	receiptGiftsResultSchema,
	receiptGiftsSaveResultSchema,
	receiptReadResultSchema,
	receiptRemoveResultSchema,
	receiptSaveResultSchema,
	receiptsDataSchema,
	receiptUploadResultSchema,
	reminderDoneResultSchema,
	reminderRemoveResultSchema,
	reminderSaveResultSchema,
	remindersDataSchema,
	envelopeChangeResultSchema,
	envelopeSaveResultSchema,
	envelopesSnapshotSchema,
	fundCorrectionResultSchema,
	fundGoalResultSchema,
	fundCorrectionUndoResultSchema,
	debtsResponseSchema,
	retirementResponseSchema,
	retirementWriteResultSchema,
	debtPlanWriteResultSchema,
	debtWriteResultSchema,
	taxesResponseSchema,
	taxPrefillResultSchema,
	taxWriteResultSchema,
	planWriteResultSchema,
	plansSnapshotSchema,
	fundMoneyResultSchema,
	weeklyAmountResultSchema,
	dashboardLayoutResultSchema,
	dashboardSnapshotSchema,
	insightsViewSchema,
	borrowCommitResultSchema,
	netWorthViewSchema,
	yearReviewViewSchema,
	recapViewSchema,
	movementRemoveResultSchema,
	movementSaveResultSchema,
	movementsSnapshotSchema,
	bulkFixAnswerSchema,
	bulkUndoAnswerSchema,
	findParamsOf,
	breakdownParamsOf,
	breakdownPageSchema,
	ledgerFoundSchema,
	ledgerSearchAnswerSchema,
	searchParamsOf,
	ledgerAddAnswerSchema,
	ledgerChangeUndoAnswerSchema,
	ledgerEditAnswerSchema,
	ledgerLockAnswerSchema,
	ledgerRemoveAnswerSchema,
	ledgerReorderAnswerSchema,
	lineNoteAnswerSchema,
	occurrenceAnswerSchema,
	ledgerSnapshotSchema,
	moveResultSchema,
	recurringEndResultSchema,
	recurringRemoveResultSchema,
	recurringSaveResultSchema,
	recurringSnapshotSchema,
	partnerAddAnswerSchema,
	partnerSnapshotSchema,
	pullNowResultSchema,
	reconcileActionResultSchema,
	reconcileUndoResultSchema,
	auditHistoryPageSchema,
	reconcileSnapshotSchema,
	saveNoteResultSchema,
	simplefinConnectResultSchema,
	simplefinDisconnectResultSchema,
	settingEditResultSchema,
	settingRemoveResultSchema,
	settingSaveResultSchema,
	settingsSnapshotSchema,
	simplefinStatusSchema,
	undoResultSchema,
} from "@home-budget/core/wire";
import type {
	AccountChangeBody,
	AccountResult,
	BugReportBody,
	BugReportStatus,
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
	EnvelopeChangeBody,
	WeekChangeBody,
	EnvelopeChangeResult,
	EnvelopeSaveBody,
	EnvelopeSaveResult,
	FundCorrectionBody,
	FundGoalBody,
	FundGoalResult,
	FundCorrectionResult,
	FundCorrectionUndoBody,
	FundCorrectionUndoResult,
	FundMoneyBody,
	FlagMarkAnswer,
	FlagWriteAnswer,
	FundMoneyResult,
	WeeklyAmountBody,
	WeeklyAmountResult,
	BorrowCommitBody,
	BorrowCommitResult,
	MovementRemoveResult,
	MovementSaveBody,
	MovementSaveResult,
	ReconcileActionResult,
	ReconcileUndoResult,
	RecurringEndResult,
	RecurringRemoveResult,
	RecurringSaveBody,
	RecurringSaveResult,
	SettingEditBody,
	SettingEditResult,
	SettingOffBody,
	SettingRemoveBody,
	SettingRemoveResult,
	SettingSaveBody,
	SettingSaveResult,
	BobProposalResult,
	SaleEventSaveBody,
	SaleEventSaveResult,
	SaleEventsPage,
	TagArchiveBody,
	TagArchiveResult,
	TagSaveBody,
	TagSaveResult,
} from "@home-budget/core/wire";
import {
	type BreakdownPage,
	type BreakdownQuery,
	AVATAR_COLOURS,
	AVATAR_KEYS,
	AVATAR_PICTURE_MAX_CHARS,
	avatarPictureOf,
} from "@home-budget/core";
import type {
	AuditHistoryPage,
	PlanProposal,
	PlansSnapshot,
	BobAnswer,
	FlagsView,
	BulkFixAnswer,
	BulkUndoAnswer,
	LedgerFindQuery,
	LedgerFound,
	LedgerSearchAnswer,
	LedgerSearchQuery,
	AccountProfile,
	MovementsSnapshot,
	AddChargeResult,
	AliasesSnapshot,
	CleanupWizardSnapshot,
	CardsSnapshot,
	TagsSnapshot,
	PlannedCostsData,
	ChristmasData,
	RemindersData,
	EnvelopesSnapshot,
	DashboardSnapshot,
	InsightsView,
	NetWorthView,
	YearReviewView,
	RecapView,
	IsoDate,
	RecurringSnapshot,
	LedgerSnapshot,
	DashboardMode,
	StoredEntry,
	MoveResult,
	SettingsSnapshot,
	ReconcileSnapshot,
	SaveNoteRequest,
	SaveNoteResult,
	UndoResult,
	LineNoteAnswer,
} from "@home-budget/core";
import type { AppType } from "@home-budget/worker";
import { hc } from "hono/client";
import { z } from "zod";
import {
	DataSourceError,
	type AddChargeRequest,
	type AddEntryRequest,
	type AddEntryResult,
	type AddTransactionRequest,
	type AddTransactionResult,
	type BobSuggestion,
	type RecapAsk,
	type BugReportResult,
	type BulkFixRequest,
	type BulkUndoRequest,
	type EditTransactionRequest,
	type EditTransactionResult,
	type LedgerChangeUndoResult,
	type LockTransactionRequest,
	type LockTransactionResult,
	type RemoveTransactionRequest,
	type RemoveTransactionResult,
	type LineNoteRequest,
	type EditOccurrenceRequest,
	type OccurrenceRefRequest,
	type OccurrenceResult,
	type ReorderDayRequest,
	type ReorderDayResult,
	type SetPrivateRequest,
	type MoveEnvelopesRequest,
	type AuditHistoryQuery,
	type ReconcileActionRequest,
	type ReconcileUndoRequest,
	type DataSource,
	type Session,
	type Snapshot,
} from "./data-source.ts";

/** Overrides for tests and local development; the real build passes none. */
export interface ApiSourceOptions {
	/** Where the API is. Default: this page's own address (a relative `/api/...`). */
	readonly base?: string;
	/** The fetch to use (tests hand in the Worker's own `fetch`). Default: the browser's. */
	readonly fetch?: typeof fetch;
	/** A stub login for local development: sent as the Access login header. Never set in a production build. */
	readonly token?: string;
	/** Pretend the server's clock is this moment (`X-Now`); the Worker only accepts it locally. */
	readonly now?: Date;
}

/** The header Cloudflare Access puts the signed login in; the local stub login uses the same one. */
const LOGIN_HEADER = "Cf-Access-Jwt-Assertion";
const SERVER_NOW_HEADER = "X-Server-Now";

const UNREACHABLE = "Can't reach the server right now.";
const UNEXPECTED = "The server's answer wasn't what this page expects. Reload the page and try again.";

const meSchema = z.object({
	person: z.object({ id: z.string(), name: z.string() }),
	role: z.enum(["admin", "member"]),
});
/** A person's uploaded picture: checked again here with core's own check, so a bad one never reaches an `<img>` (it reads as none). */
const pictureSchema = z
	.string()
	.max(AVATAR_PICTURE_MAX_CHARS)
	.nullable()
	.transform((picture) => avatarPictureOf(picture));
const peopleSchema = z.object({
	people: z.array(
		z.object({
			id: z.string(),
			name: z.string(),
			avatar: z.enum(AVATAR_KEYS).nullable(),
			// A server that doesn't send them yet (the web app can be a deploy ahead or behind) means nobody has picked: none.
			colour: z.enum(AVATAR_COLOURS).nullable().catch(null),
			picture: pictureSchema.catch(null),
		}),
	),
});
/** What `GET /api/bob/chips` answers: `{ chips: [{ id, label }] }`. The label is the chip's words; other fields are not read. */
const bobChipsSchema = z
	.object({ chips: z.array(z.object({ id: z.string().min(1), label: z.string().min(1) })) })
	.transform(({ chips }) => chips.map((chip): BobSuggestion => ({ id: chip.id, text: chip.label })));
const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

/** The words for a status the API gave no words for. */
const statusWords = (status: number): string =>
	status === 401
		? "You aren't signed in."
		: status === 403
			? "This login can't do that."
			: status === 429
				? "That's a lot in a short time. Nothing was lost. Wait a moment and try again."
				: status >= 500
					? "Something went wrong on the server. Try again in a moment."
					: "The server refused that request.";

/** A fresh id for a write that has none of its own (a move): one per press, never reused. */
const newRequestId = (): string =>
	typeof crypto.randomUUID === "function"
		? crypto.randomUUID()
		: `${String(Date.now())}-${Math.random().toString(36).slice(2)}`;

/** What a typed client answer offers: enough to read it. */
interface Answer {
	readonly ok: boolean;
	readonly status: number;
	json(): Promise<unknown>;
}

/** Reads a good answer with `schema`; anything else becomes a {@link DataSourceError}. */
async function parsed<S extends z.ZodType>(
	answer: Answer,
	schema: S,
	/** Facts the app adds to the answer before it is read (the Reconcile page's people come from the session). */
	extra: Readonly<Record<string, unknown>> = {},
): Promise<z.output<S>> {
	const body = await bodyOf(answer);
	if (!answer.ok) throw errorFrom(answer.status, body);
	const result = schema.safeParse(
		typeof body === "object" && body !== null && !Array.isArray(body) ? { ...body, ...extra } : body,
	);
	// Only the fact that it didn't fit is kept: a schema issue can quote what came back.
	if (!result.success) throw new DataSourceError(UNEXPECTED, { status: answer.status });
	return result.data;
}

async function bodyOf(answer: Answer): Promise<unknown> {
	try {
		return await answer.json();
	} catch {
		return undefined;
	}
}

function errorFrom(status: number, body: unknown): DataSourceError {
	const known = errorSchema.safeParse(body);
	return known.success
		? new DataSourceError(known.data.error.message, { status, code: known.data.error.code })
		: new DataSourceError(statusWords(status), { status });
}

/** The save's body with exactly the fields the Worker's strict schema takes (nothing stray rides along). */
function aliasSaveJson(body: AliasSaveBody): Record<string, unknown> {
	return {
		requestId: body.requestId,
		...(body.id === undefined ? {} : { id: body.id }),
		match: body.match,
		merchant: body.merchant,
		...(body.envelopeId === undefined ? {} : { envelopeId: body.envelopeId }),
		...(body.owner === undefined ? {} : { owner: body.owner }),
		cardPayment: body.cardPayment,
		notes: body.notes,
		...(body.apply === undefined ? {} : { apply: { asOf: body.apply.asOf, count: body.apply.count } }),
	};
}

/** The question's body with exactly the fields the Worker's strict schema takes. */
function aliasPreviewJson(body: AliasApplyPreviewBody): Record<string, unknown> {
	return {
		...(body.id === undefined ? {} : { id: body.id }),
		match: body.match,
		merchant: body.merchant,
		...(body.envelopeId === undefined ? {} : { envelopeId: body.envelopeId }),
		...(body.owner === undefined ? {} : { owner: body.owner }),
		cardPayment: body.cardPayment,
		notes: body.notes,
		...(body.again === undefined ? {} : { again: body.again }),
	};
}

/** The merge's request fields, as the Worker's strict schema takes them (the same for the question and the write). */
function aliasMergeRequestJson(body: AliasMergePreviewBody): Record<string, unknown> {
	return {
		ids: [...body.ids],
		keepId: body.keepId,
		merchant: body.merchant,
		...(body.envelopeId === undefined ? {} : { envelopeId: body.envelopeId }),
		...(body.owner === undefined ? {} : { owner: body.owner }),
		removeCovered: body.removeCovered,
	};
}

/** The card save's body with exactly the fields the Worker's strict schema takes (nothing stray rides along). */
function cardSaveJson(body: CardSaveBody): Record<string, unknown> {
	return {
		requestId: body.requestId,
		...(body.id === undefined ? {} : { id: body.id }),
		...(body.basis === undefined ? {} : { basis: body.basis }),
		last4: body.last4,
		owner: body.owner,
		...(body.from === undefined ? {} : { from: body.from }),
		...(body.to === undefined ? {} : { to: body.to }),
		notes: body.notes,
	};
}

/** The tag save's body with exactly the fields the Worker's strict schema takes (nothing stray rides along). */
function tagSaveJson(body: TagSaveBody): Record<string, unknown> {
	return {
		requestId: body.requestId,
		...(body.id === undefined ? {} : { id: body.id }),
		...(body.basis === undefined ? {} : { basis: body.basis }),
		name: body.name,
		label: body.label,
		note: body.note,
	};
}

/** The sale event save's body with exactly the fields the Worker's strict schema takes (nothing stray rides along). */
function saleEventSaveJson(body: SaleEventSaveBody): Record<string, unknown> {
	return {
		requestId: body.requestId,
		...(body.id === undefined ? {} : { id: body.id }),
		...(body.basis === undefined ? {} : { basis: body.basis }),
		name: body.name,
		tag: body.tag,
		start: body.start,
		end: body.end,
		budgetCents: body.budgetCents,
	};
}

/** The save's body with exactly the fields the Worker's strict schema takes (nothing stray rides along). */
function recurringSaveJson(body: RecurringSaveBody): Record<string, unknown> {
	const s = body.schedule;
	return {
		requestId: body.requestId,
		...(body.id === undefined ? {} : { id: body.id }),
		...(body.basis === undefined ? {} : { basis: body.basis }),
		name: body.name,
		amountCents: body.amountCents,
		kind: body.kind,
		...(body.paycheck === undefined ? {} : { paycheck: body.paycheck }),
		schedule: {
			unit: s.unit,
			every: s.every,
			...(s.unit === "week" ? { weekday: s.weekday } : { day: s.day }),
			start: s.start,
			...(s.end === undefined ? {} : { end: s.end }),
			shift: s.shift,
		},
	};
}

/** The save's body with exactly the fields the Worker's strict schema takes (nothing stray rides along). */
function envelopeSaveJson(body: EnvelopeSaveBody): Record<string, unknown> {
	return {
		requestId: body.requestId,
		...(body.id === undefined ? {} : { id: body.id }),
		...(body.version === undefined ? {} : { version: body.version }),
		name: body.name,
		tag: body.tag,
		kind: body.kind,
		start: body.start,
		end: body.end,
		cents: body.cents,
		private: body.private,
	};
}
/** The save's body with exactly the fields the Worker's strict schema takes (nothing stray rides along). */
function movementSaveJson(body: MovementSaveBody): Record<string, unknown> {
	return {
		requestId: body.requestId,
		...(body.id === undefined ? {} : { id: body.id }),
		match: body.match,
		...(body.moneyIn === undefined ? {} : { moneyIn: body.moneyIn }),
		...(body.moneyOut === undefined ? {} : { moneyOut: body.moneyOut }),
		...(body.personId === undefined ? {} : { personId: body.personId }),
	};
}
/** Where Cloudflare Access ends a login, on the app's own address (Access answers it before the Worker is reached). */
export const SIGN_OUT_URL = "/cdn-cgi/access/logout";

/**
 * Makes the data source for this page load: asks `/api/me` once (who is signed in, and the server's moment), so a
 * login that doesn't work fails here, in words, before any page tries to draw.
 */
export async function createApiDataSource(options: ApiSourceOptions = {}): Promise<DataSource> {
	const send = options.fetch ?? ((input, init) => fetch(input, init));
	const base = options.base ?? "";
	const override = options.now;

	// The server's moment, as of the latest answer, and the monotonic timer reading then.
	let clock: { readonly instant: number; readonly at: number } | undefined;
	const note = (stamp: string | null): void => {
		const instant = stamp === null ? Number.NaN : Date.parse(stamp);
		if (!Number.isNaN(instant)) clock = { instant, at: performance.now() };
	};

	/** Every request goes through here: the login header, the pretend clock, the server's moment noted from each answer. */
	const sendWithLogin = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const headers = new Headers(init?.headers);
		if (options.token !== undefined) headers.set(LOGIN_HEADER, options.token);
		if (override !== undefined) headers.set("X-Now", override.toISOString());
		let response: Response;
		try {
			response = await send(input, { ...init, headers });
		} catch {
			throw new DataSourceError(UNREACHABLE);
		}
		note(response.headers.get(SERVER_NOW_HEADER));
		return response;
	};
	const client = hc<AppType>(base, { fetch: sendWithLogin });
	/** A POST with a JSON body, for the routes the typed client doesn't know yet. */
	const sendJson = (
		url: string,
		body: unknown,
		method: "POST" | "PUT" | "PATCH" = "POST",
	): Promise<Response> =>
		sendWithLogin(url, {
			method,
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});

	// Every call goes through here, so a request that never gets an answer is the caller's to time out, and a thrown
	// error from the client itself (not the network) is still a DataSourceError.
	const call = async <T>(run: () => Promise<T>): Promise<T> => {
		try {
			return await run();
		} catch (error) {
			throw error instanceof DataSourceError ? error : new DataSourceError(UNREACHABLE);
		}
	};

	const me = await call(async () => parsed(await client.api.me.$get({ query: {} }), meSchema));
	const people = await call(async () => parsed(await client.api.people.$get({ query: {} }), peopleSchema));
	let session: Session = {
		role: me.role,
		personId: me.person.id,
		displayNames: Object.fromEntries(people.people.map((p) => [p.id, p.name])),
		avatars: Object.fromEntries(people.people.map((p) => [p.id, p.avatar])),
		looks: Object.fromEntries(people.people.map((p) => [p.id, { colour: p.colour, picture: p.picture }])),
		// The local test setup signs in with a stub token and has no Access to log out of.
		...(options.token === undefined ? { signOutUrl: SIGN_OUT_URL } : {}),
	};

	/** After a save of the signed-in person's own name or picture, the session says so too (the header and the menu read it). */
	const noteOwnDetails = (profile: AccountProfile): void => {
		session = {
			...session,
			displayNames: { ...session.displayNames, [session.personId]: profile.name },
			avatars: { ...session.avatars, [session.personId]: profile.avatar },
			looks: { ...session.looks, [session.personId]: { colour: profile.colour, picture: profile.picture } },
		};
	};
	const accountAnswer = async (answer: Response): Promise<AccountResult> => {
		const result = await parsed(answer, accountResultSchema);
		if (result.kind !== "refused") noteOwnDetails(result.profile);
		return result;
	};

	return {
		session: () => Promise.resolve(session),

		// The Account page's routes, by path. The person is never sent: the Worker takes it from the login.
		accountProfile: (): Promise<AccountProfile> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/account`), accountProfileSchema)),

		saveAccountProfile: (change: AccountChangeBody): Promise<AccountResult> =>
			call(async () => accountAnswer(await sendJson(`${base}/api/account`, change, "PUT"))),

		addAccountCard: (last4: string, requestId: string): Promise<AccountResult> =>
			call(async () => accountAnswer(await sendJson(`${base}/api/account/cards`, { last4, requestId }))),

		removeAccountCard: (id: string): Promise<AccountResult> =>
			call(async () => accountAnswer(await sendJson(`${base}/api/account/cards/remove`, { id }))),

		partnerSnapshot: (): Promise<Snapshot> =>
			call(async () => parsed(await client.api.snapshot.partner.$get({ query: {} }), partnerSnapshotSchema)),

		dashboardSnapshot: (): Promise<DashboardSnapshot> =>
			call(async () =>
				parsed(await client.api.snapshot.dashboard.$get({ query: {} }), dashboardSnapshotSchema),
			),

		ledgerSnapshot: (): Promise<LedgerSnapshot> =>
			call(async () => parsed(await client.api.snapshot.ledger.$get({ query: {} }), ledgerSnapshotSchema)),

		addTransaction: (request: AddTransactionRequest): Promise<AddTransactionResult> =>
			call(async () =>
				parsed(
					await client.api.ledger.transactions.$post({
						json: {
							direction: request.direction,
							amountText: request.amountText,
							note: request.note,
							date: request.date,
							...(request.envelopeId === undefined ? {} : { envelopeId: request.envelopeId }),
							private: request.private,
							...(request.ownerId === undefined ? {} : { ownerId: request.ownerId }),
							requestId: request.requestId,
						},
					}),
					ledgerAddAnswerSchema,
				),
			),

		undoTransaction: (entryId: string, requestId: string): Promise<UndoResult> =>
			call(async () =>
				parsed(
					await client.api.ledger.transactions[":id"]["undo-add"].$post({
						param: { id: encodeURIComponent(entryId) },
						json: { requestId },
					}),
					undoResultSchema,
				),
			),

		editTransaction: (request: EditTransactionRequest): Promise<EditTransactionResult> =>
			call(async () =>
				parsed(
					await client.api.ledger.transactions[":id"].$patch({
						param: { id: encodeURIComponent(request.entryId) },
						json: {
							amountText: request.amountText,
							note: request.note,
							date: request.date,
							...(request.envelopeId === undefined ? {} : { envelopeId: request.envelopeId }),
							status: request.status,
							private: request.private,
							...(request.ownerId === undefined ? {} : { ownerId: request.ownerId }),
							requestId: request.requestId,
						},
					}),
					ledgerEditAnswerSchema,
				),
			),

		setPrivate: (request: SetPrivateRequest): Promise<EditTransactionResult> =>
			call(async () =>
				parsed(
					await client.api.ledger.transactions[":id"].private.$patch({
						param: { id: encodeURIComponent(request.entryId) },
						json: {
							private: request.private,
							...(request.note === undefined ? {} : { note: request.note }),
							...(request.envelopeId === undefined ? {} : { envelopeId: request.envelopeId }),
							requestId: request.requestId,
						},
					}),
					ledgerEditAnswerSchema,
				),
			),

		removeTransaction: (request: RemoveTransactionRequest): Promise<RemoveTransactionResult> =>
			call(async () =>
				parsed(
					await client.api.ledger.transactions[":id"].remove.$post({
						param: { id: encodeURIComponent(request.entryId) },
						json: { requestId: request.requestId },
					}),
					ledgerRemoveAnswerSchema,
				),
			),

		unlockTransaction: (request: LockTransactionRequest): Promise<LockTransactionResult> =>
			call(async () =>
				parsed(
					await client.api.entries[":id"].unlock.$post({
						param: { id: encodeURIComponent(request.entryId) },
						json: { requestId: request.requestId },
					}),
					ledgerLockAnswerSchema,
				),
			),

		relockTransaction: (request: LockTransactionRequest): Promise<LockTransactionResult> =>
			call(async () =>
				parsed(
					await client.api.entries[":id"].relock.$post({
						param: { id: encodeURIComponent(request.entryId) },
						json: { requestId: request.requestId },
					}),
					ledgerLockAnswerSchema,
				),
			),

		searchLedger: (query: LedgerSearchQuery): Promise<LedgerSearchAnswer> =>
			call(async () =>
				parsed(
					await client.api.ledger.search.$get({ query: searchParamsOf(query) }),
					ledgerSearchAnswerSchema,
				),
			),

		findLedgerLines: (query: LedgerFindQuery): Promise<LedgerFound> =>
			call(async () =>
				parsed(await client.api.ledger.find.$get({ query: findParamsOf(query) }), ledgerFoundSchema),
			),

		breakdown: (query: BreakdownQuery = {}): Promise<BreakdownPage> =>
			call(async () => {
				const text = new URLSearchParams(breakdownParamsOf(query)).toString();
				return parsed(
					await sendWithLogin(`${base}/api/breakdown${text === "" ? "" : `?${text}`}`),
					breakdownPageSchema,
				);
			}),

		bulkFixEnvelopes: (request: BulkFixRequest): Promise<BulkFixAnswer> =>
			call(async () =>
				parsed(
					await client.api.ledger["bulk-fix"].$post({
						json: {
							requestId: request.requestId,
							envelopeId: request.envelopeId,
							lines: request.lines.map((l) => ({ id: l.id, updatedAt: l.updatedAt })),
						},
					}),
					bulkFixAnswerSchema,
				),
			),

		undoBulkFix: (request: BulkUndoRequest): Promise<BulkUndoAnswer> =>
			call(async () =>
				parsed(
					await client.api.ledger["bulk-fix"].undo.$post({
						json: { requestId: request.requestId, batchId: request.batchId },
					}),
					bulkUndoAnswerSchema,
				),
			),

		undoLedgerChange: (undoId: string, requestId: string): Promise<LedgerChangeUndoResult> =>
			call(async () =>
				parsed(
					await client.api.ledger.undo[":id"].$post({
						param: { id: encodeURIComponent(undoId) },
						json: { requestId },
					}),
					ledgerChangeUndoAnswerSchema,
				),
			),

		reorderLedgerDay: (request: ReorderDayRequest): Promise<ReorderDayResult> =>
			call(async () =>
				parsed(
					await client.api.ledger.days[":date"].order.$post({
						param: { date: request.day },
						json: {
							expected: [...request.expected],
							...(request.order === undefined ? {} : { order: [...request.order] }),
							requestId: request.requestId,
						},
					}),
					ledgerReorderAnswerSchema,
				),
			),

		saveLineNote: (request: LineNoteRequest): Promise<LineNoteAnswer> =>
			call(async () =>
				parsed(
					await client.api.ledger.transactions[":id"].note.$post({
						param: { id: request.entryId },
						json: { note: request.note, requestId: request.requestId },
					}),
					lineNoteAnswerSchema,
				),
			),

		editOccurrence: (request: EditOccurrenceRequest): Promise<OccurrenceResult> =>
			call(async () =>
				parsed(await client.api.ledger.occurrences.edit.$post({ json: request }), occurrenceAnswerSchema),
			),

		skipOccurrence: (request: OccurrenceRefRequest): Promise<OccurrenceResult> =>
			call(async () =>
				parsed(await client.api.ledger.occurrences.skip.$post({ json: request }), occurrenceAnswerSchema),
			),

		restoreOccurrence: (request: OccurrenceRefRequest): Promise<OccurrenceResult> =>
			call(async () =>
				parsed(await client.api.ledger.occurrences.restore.$post({ json: request }), occurrenceAnswerSchema),
			),

		addEntry: (request: AddEntryRequest): Promise<AddEntryResult> =>
			call(async () =>
				parsed(
					await client.api.entries.$post({
						json: {
							kind: "add",
							amountCents: request.amountCents,
							note: request.note,
							date: request.date,
							...(request.envelopeId === undefined ? {} : { envelopeId: request.envelopeId }),
							...(request.noTax === true ? { noTax: true } : {}),
							...(request.placeId === undefined ? {} : { placeId: request.placeId }),
							...(request.pull === undefined ? {} : { pull: request.pull }),
							requestId: request.requestId,
						},
					}),
					partnerAddAnswerSchema,
				),
			),

		addCharge: (request: AddChargeRequest): Promise<AddChargeResult> =>
			call(async () =>
				parsed(
					await client.api.entries.$post({
						json: {
							kind: "charge",
							amountCents: request.amountCents,
							note: request.note,
							date: request.date,
							...(request.envelopeId === undefined ? {} : { envelopeId: request.envelopeId }),
							requestId: request.requestId,
						},
					}),
					addChargeResultSchema,
				),
			),

		saveNote: (request: SaveNoteRequest): Promise<SaveNoteResult> =>
			call(async () =>
				parsed(
					await client.api.entries[":id"].note.$patch({
						param: { id: encodeURIComponent(request.entryId) },
						json: { amountCents: request.amountCents, text: request.text },
					}),
					saveNoteResultSchema,
				),
			),

		moveBetweenEnvelopes: (request: MoveEnvelopesRequest): Promise<MoveResult> =>
			call(async () =>
				parsed(
					await client.api["envelope-moves"].$post({
						json: {
							fromEnvelopeId: request.fromEnvelopeId,
							toEnvelopeId: request.toEnvelopeId,
							cents: request.cents,
							requestId: request.requestId ?? newRequestId(),
						},
					}),
					moveResultSchema,
				),
			),

		undo: (entryId: string, requestId: string): Promise<UndoResult> =>
			call(async () =>
				parsed(
					await client.api.entries[":id"].undo.$post({
						param: { id: encodeURIComponent(entryId) },
						json: { requestId },
					}),
					undoResultSchema,
				),
			),

		reconcileSnapshot: (): Promise<ReconcileSnapshot> =>
			call(async () =>
				parsed(await client.api.reconcile.$get({ query: {} }), reconcileSnapshotSchema, {
					people: people.people.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar })),
				}),
			),

		reconcileAction: (request: ReconcileActionRequest): Promise<ReconcileActionResult> =>
			call(async () =>
				parsed(
					await client.api.reconcile.actions.$post({
						json: { itemId: request.itemId, action: request.action, requestId: request.requestId },
					}),
					reconcileActionResultSchema,
				),
			),

		pullNow: () =>
			call(async () => parsed(await client.api.reconcile.pull.$post({ query: {} }), pullNowResultSchema)),

		reconcileUndo: (request: ReconcileUndoRequest): Promise<ReconcileUndoResult> =>
			call(async () =>
				parsed(
					await client.api.reconcile.undo.$post({
						json: { requestId: request.requestId, runId: request.runId },
					}),
					reconcileUndoResultSchema,
				),
			),

		auditHistory: (query: AuditHistoryQuery): Promise<AuditHistoryPage> =>
			call(async () =>
				parsed(
					await client.api.reconcile.history.$get({
						query: { area: query.area, skip: String(query.skip) },
					}),
					auditHistoryPageSchema,
				),
			),

		simplefinStatus: () =>
			call(async () => parsed(await client.api.simplefin.$get({ query: {} }), simplefinStatusSchema)),

		simplefinConnect: (token: string) =>
			call(async () =>
				parsed(await client.api.simplefin.token.$post({ json: { token } }), simplefinConnectResultSchema),
			),

		simplefinDisconnect: () =>
			call(async () =>
				parsed(await client.api.simplefin.$delete({ query: {} }), simplefinDisconnectResultSchema),
			),

		// The Aliases routes go through the same request function as the typed client, by path (the id is URL-encoded by hand).
		aliasNames: (): Promise<AliasNames> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/aliases/names`), aliasNamesSchema)),

		aliasesSnapshot: (): Promise<AliasesSnapshot> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/aliases/snapshot`), aliasesSnapshotSchema)),

		cleanupWizard: (): Promise<CleanupWizardSnapshot> =>
			call(async () =>
				parsed(await sendWithLogin(`${base}/api/aliases/cleanup-wizard`), cleanupWizardSnapshotSchema),
			),

		saveAlias: (body: AliasSaveBody): Promise<AliasSaveResult> =>
			call(async () =>
				parsed(await sendJson(`${base}/api/aliases`, aliasSaveJson(body)), aliasSaveResultSchema),
			),

		previewAliasApply: (body: AliasApplyPreviewBody): Promise<AliasApplyPreviewResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/aliases/apply-preview`, aliasPreviewJson(body)),
					aliasApplyPreviewResultSchema,
				),
			),

		previewAliasMerge: (body: AliasMergePreviewBody): Promise<AliasMergePreviewResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/aliases/merge-preview`, {
						...aliasMergeRequestJson(body),
						...(body.again === undefined ? {} : { again: body.again }),
					}),
					aliasMergePreviewResultSchema,
				),
			),

		mergeAliases: (body: AliasMergeBody): Promise<AliasMergeResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/aliases/merge`, {
						requestId: body.requestId,
						...aliasMergeRequestJson(body),
						...(body.apply === undefined
							? {}
							: { apply: { asOf: body.apply.asOf, count: body.apply.count } }),
					}),
					aliasMergeResultSchema,
				),
			),

		proposeAliasCleanup: (body: AliasCleanupBody): Promise<AliasCleanupResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/aliases/cleanup-proposal`, {
						...(body.cursor === undefined ? {} : { cursor: body.cursor }),
					}),
					aliasCleanupResultSchema,
				),
			),

		removeAlias: (id: string, requestId: string): Promise<AliasRemoveResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/aliases/${encodeURIComponent(id)}/remove`, { requestId }),
					aliasRemoveResultSchema,
				),
			),

		// The Cards routes the same way: by path through the one request function, ids encoded by hand.
		cardsSnapshot: (): Promise<CardsSnapshot> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/cards/snapshot`), cardsSnapshotSchema)),

		saveCard: (body: CardSaveBody): Promise<CardSaveResult> =>
			call(async () => parsed(await sendJson(`${base}/api/cards`, cardSaveJson(body)), cardSaveResultSchema)),

		endCard: (id: string, body: CardEndBody): Promise<CardEndResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/cards/${encodeURIComponent(id)}/end`, {
						requestId: body.requestId,
						basis: body.basis,
						on: body.on,
					}),
					cardEndResultSchema,
				),
			),

		removeCard: (id: string, body: CardRemoveBody): Promise<CardRemoveResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/cards/${encodeURIComponent(id)}/remove`, {
						requestId: body.requestId,
						basis: body.basis,
					}),
					cardRemoveResultSchema,
				),
			),

		// The defined tag list: the pickers' read (anyone), then the Tags page's routes, the same way as Cards.
		definedTags: (): Promise<DefinedTagsList> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/tags`), definedTagsListSchema)),

		tagsSnapshot: (): Promise<TagsSnapshot> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/tags/snapshot`), tagsSnapshotSchema)),

		plannedCosts: (): Promise<PlannedCostsData> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/planned-costs`), plannedCostsDataSchema)),

		savePlannedCost: (body: PlannedSaveBody): Promise<PlannedSaveResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/planned-costs`, {
						requestId: body.requestId,
						...(body.id === undefined ? {} : { id: body.id }),
						...(body.basis === undefined ? {} : { basis: body.basis }),
						name: body.name,
						amountCents: body.amountCents,
						kind: body.kind,
						date: body.date,
						event: body.event,
					}),
					plannedSaveResultSchema,
				),
			),

		removePlannedCost: (id: string, body: PlannedRemoveBody): Promise<PlannedRemoveResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/planned-costs/${encodeURIComponent(id)}/remove`, {
						requestId: body.requestId,
						basis: body.basis,
					}),
					plannedRemoveResultSchema,
				),
			),

		christmas: (year?: number): Promise<ChristmasData> =>
			call(async () =>
				parsed(
					await sendWithLogin(`${base}/api/christmas${year === undefined ? "" : `?year=${String(year)}`}`),
					christmasDataSchema,
				),
			),

		saveChristmasGift: (body: ChristmasSaveBody): Promise<ChristmasSaveResult> =>
			call(async () =>
				parsed(await sendJson(`${base}/api/christmas/gifts`, body), christmasSaveResultSchema),
			),

		removeChristmasGift: (id: string, body: ChristmasRemoveBody): Promise<ChristmasRemoveResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/christmas/gifts/${encodeURIComponent(id)}/remove`, body),
					christmasRemoveResultSchema,
				),
			),

		setChristmasBudget: (body: ChristmasBudgetBody): Promise<ChristmasBudgetResult> =>
			call(async () =>
				parsed(await sendJson(`${base}/api/christmas/budgets`, body, "PUT"), christmasBudgetResultSchema),
			),

		saveChristmasBuyer: (body: ChristmasBuyerBody): Promise<ChristmasBuyerResult> =>
			call(async () =>
				parsed(await sendJson(`${base}/api/christmas/buyers`, body), christmasBuyerResultSchema),
			),

		setChristmasBuyerRemoved: (
			id: string,
			body: ChristmasBuyerArchiveBody,
		): Promise<ChristmasBuyerArchiveResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/christmas/buyers/${encodeURIComponent(id)}/archive`, body),
					christmasBuyerArchiveResultSchema,
				),
			),

		saveChristmasEntry: (body: ChristmasEntryBody): Promise<ChristmasEntryResult> =>
			call(async () =>
				parsed(await sendJson(`${base}/api/christmas/entries`, body), christmasEntryResultSchema),
			),

		removeChristmasEntry: (id: string, body: ChristmasEntryRemoveBody): Promise<ChristmasEntryRemoveResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/christmas/entries/${encodeURIComponent(id)}/remove`, body),
					christmasEntryRemoveResultSchema,
				),
			),

		closeChristmasYear: (body: ChristmasCloseBody): Promise<ChristmasCloseResult> =>
			call(async () =>
				parsed(await sendJson(`${base}/api/christmas/close`, body), christmasCloseResultSchema),
			),

		receipts: (): Promise<ReceiptsData> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/receipts`), receiptsDataSchema)),

		uploadReceipt: (body: ReceiptUploadBody): Promise<ReceiptUploadResult> =>
			call(async () =>
				parsed(await sendJson(`${base}/api/receipts/upload`, body), receiptUploadResultSchema),
			),

		readReceipt: (id: string, body: ReceiptReadBody): Promise<ReceiptReadResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/receipts/${encodeURIComponent(id)}/read`, body),
					receiptReadResultSchema,
				),
			),

		saveReceipt: (body: ReceiptSaveBody): Promise<ReceiptSaveResult> =>
			call(async () => parsed(await sendJson(`${base}/api/receipts`, body), receiptSaveResultSchema)),

		removeReceipt: (id: string, body: ReceiptRemoveBody): Promise<ReceiptRemoveResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/receipts/${encodeURIComponent(id)}/remove`, body),
					receiptRemoveResultSchema,
				),
			),

		receiptGifts: (id: string): Promise<ReceiptGiftsResult> =>
			call(async () =>
				parsed(
					await sendWithLogin(`${base}/api/receipts/${encodeURIComponent(id)}/gifts`),
					receiptGiftsResultSchema,
				),
			),

		markReceiptGifts: (id: string, body: ReceiptGiftsBody): Promise<ReceiptGiftsSaveResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/receipts/${encodeURIComponent(id)}/gifts`, body),
					receiptGiftsSaveResultSchema,
				),
			),

		receiptFile: (id: string): Promise<ReceiptFile> =>
			call(async () =>
				parsed(await sendWithLogin(`${base}/api/receipts/${encodeURIComponent(id)}/file`), receiptFileSchema),
			),

		reminders: (): Promise<RemindersData> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/reminders`), remindersDataSchema)),

		saveReminder: (body: ReminderSaveBody): Promise<ReminderSaveResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/reminders`, {
						requestId: body.requestId,
						...(body.id === undefined ? {} : { id: body.id }),
						...(body.basis === undefined ? {} : { basis: body.basis }),
						text: body.text,
						date: body.date,
					}),
					reminderSaveResultSchema,
				),
			),

		setReminderDone: (id: string, body: ReminderDoneBody): Promise<ReminderDoneResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/reminders/${encodeURIComponent(id)}/done`, {
						requestId: body.requestId,
						done: body.done,
					}),
					reminderDoneResultSchema,
				),
			),

		removeReminder: (id: string, body: ReminderRemoveBody): Promise<ReminderRemoveResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/reminders/${encodeURIComponent(id)}/remove`, {
						requestId: body.requestId,
					}),
					reminderRemoveResultSchema,
				),
			),

		saveTag: (body: TagSaveBody): Promise<TagSaveResult> =>
			call(async () => parsed(await sendJson(`${base}/api/tags`, tagSaveJson(body)), tagSaveResultSchema)),

		archiveTag: (id: string, body: TagArchiveBody): Promise<TagArchiveResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/tags/${encodeURIComponent(id)}/archive`, {
						requestId: body.requestId,
						basis: body.basis,
						archived: body.archived,
					}),
					tagArchiveResultSchema,
				),
			),

		// The Sale events section: everyone reads, the admin saves.
		saleEvents: (): Promise<SaleEventsPage> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/sale-events`), saleEventsPageSchema)),

		saveSaleEvent: (body: SaleEventSaveBody): Promise<SaleEventSaveResult> =>
			call(async () =>
				parsed(await sendJson(`${base}/api/sale-events`, saleEventSaveJson(body)), saleEventSaveResultSchema),
			),

		// The Recurring items routes, the same way (the id is URL-encoded by hand).
		recurringSnapshot: (): Promise<RecurringSnapshot> =>
			call(async () =>
				parsed(await sendWithLogin(`${base}/api/recurring/snapshot`), recurringSnapshotSchema),
			),

		saveRecurring: (body: RecurringSaveBody): Promise<RecurringSaveResult> =>
			call(async () =>
				parsed(await sendJson(`${base}/api/recurring`, recurringSaveJson(body)), recurringSaveResultSchema),
			),

		endRecurring: (
			id: string,
			requestId: string,
			basis: string,
			on: IsoDate | null,
		): Promise<RecurringEndResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/recurring/${encodeURIComponent(id)}/end`, { requestId, basis, on }),
					recurringEndResultSchema,
				),
			),

		removeRecurring: (id: string, requestId: string, basis: string): Promise<RecurringRemoveResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/recurring/${encodeURIComponent(id)}/remove`, { requestId, basis }),
					recurringRemoveResultSchema,
				),
			),

		// Warning flags: what is raised, and the household's dismiss and undo of one (the answers are checked by core's wire schemas).
		flagsSnapshot: (): Promise<FlagsView> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/flags`), flagsViewSchema)),

		dismissFlag: (flagId: string, requestId: string, snoozeUntil?: IsoDate): Promise<FlagWriteAnswer> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/flags/dismiss`, {
						flagId,
						requestId,
						...(snoozeUntil === undefined ? {} : { snoozeUntil }),
					}),
					flagWriteAnswerSchema,
				),
			),

		undoDismissFlag: (flagId: string, requestId: string): Promise<FlagWriteAnswer> =>
			call(async () =>
				parsed(await sendJson(`${base}/api/flags/undo`, { flagId, requestId }), flagWriteAnswerSchema),
			),

		// A Member asks the admin to update the recurring amount behind a price that went up (MR-282).
		askAdminToUpdateFlag: (flagId: string, requestId: string): Promise<FlagWriteAnswer> =>
			call(async () =>
				parsed(await sendJson(`${base}/api/flags/ask`, { flagId, requestId }), flagWriteAnswerSchema),
			),

		// A "look at this later" mark on a Ledger line, or taking it off (MR-248): the answer is checked by core's wire schema.
		markEntryForLater: (entryId: string, marked: boolean, requestId: string): Promise<FlagMarkAnswer> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/flags/marks`, { entryId, marked, requestId }),
					flagMarkAnswerSchema,
				),
			),

		// Bob: the suggested questions and one question. The browser only asks the Worker; no model is ever called from here.
		bobChips: (): Promise<readonly BobSuggestion[]> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/bob/chips`), bobChipsSchema)),

		// Report a problem: whether it is set up, and one report. The Worker's refusals (503 not set up, 429 over the hour, 502 GitHub
		// said no, 400 for words that were refused) are answers here, not errors; only a server that can't be reached is.
		bugReportStatus: (): Promise<BugReportStatus> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/bug-report`), bugReportStatusSchema)),

		sendBugReport: (body: BugReportBody): Promise<BugReportResult> =>
			call(async () => {
				const answer = await sendJson(`${base}/api/bug-report`, body);
				if (answer.ok) return { kind: "logged" as const, ...(await parsed(answer, bugReportLoggedSchema)) };
				const failure = errorFrom(answer.status, await bodyOf(answer));
				switch (failure.code) {
					case "not_set_up":
						return { kind: "off" as const };
					case "report_limit":
						return { kind: "limit" as const };
					case "upstream_failed":
						return { kind: "failed" as const };
					case "invalid_request":
						if (answer.status === 400) return { kind: "refused" as const, message: failure.message };
				}
				throw failure;
			}),

		// The dashboard's Insights widgets: one read for all of them, already summed and worded by core on the server.
		getInsights: (months?: number): Promise<InsightsView> =>
			call(async () =>
				parsed(
					await sendWithLogin(
						`${base}/api/insights${months === undefined ? "" : `?months=${String(months)}`}`,
					),
					insightsViewSchema,
				),
			),

		// The Year in review page: one read, summed and worded by core on the server. A year is a number the page offered.
		getYearReview: (year?: number): Promise<YearReviewView> =>
			call(async () =>
				parsed(
					await sendWithLogin(
						`${base}/api/year-review${year === undefined ? "" : `?year=${encodeURIComponent(String(year))}`}`,
					),
					yearReviewViewSchema,
				),
			),

		// The Net worth card: one read, summed and worded by core on the server.
		getNetWorth: (): Promise<NetWorthView> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/net-worth`), netWorthViewSchema)),

		// The Monthly recap page: one read, summed and worded by core on the server. A month is `YYYY-MM`, an owner an id the page offered.
		getRecap: (ask?: RecapAsk): Promise<RecapView> =>
			call(async () => {
				const query = new URLSearchParams();
				if (ask?.month !== undefined) query.set("month", ask.month);
				if (ask?.ownerId !== undefined) query.set("owner", ask.ownerId);
				const text = query.toString();
				return parsed(
					await sendWithLogin(`${base}/api/recap${text === "" ? "" : `?${text}`}`),
					recapViewSchema,
				);
			}),

		askBob: (question: string): Promise<BobAnswer> =>
			call(async () => parsed(await sendJson(`${base}/api/bob`, { question }), bobAnswerSchema)),

		// A press on what Bob proposed: only the id goes (the Worker holds the rest), and every outcome is an answer.
		bobProposalConfirm: (id: string): Promise<BobProposalResult> =>
			call(async () =>
				parsed(
					await sendWithLogin(`${base}/api/bob/proposals/${encodeURIComponent(id)}/confirm`, {
						method: "POST",
					}),
					bobProposalResultSchema,
				),
			),
		bobProposalCancel: (id: string): Promise<BobProposalResult> =>
			call(async () =>
				parsed(
					await sendWithLogin(`${base}/api/bob/proposals/${encodeURIComponent(id)}/cancel`, {
						method: "POST",
					}),
					bobProposalResultSchema,
				),
			),

		// The Settings editor's routes, by path (the key is URL-encoded by hand). The body is exactly the strict schema's fields.
		settingsSnapshot: (): Promise<SettingsSnapshot> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/settings/snapshot`), settingsSnapshotSchema)),

		saveSetting: (key: string, body: SettingSaveBody): Promise<SettingSaveResult> =>
			call(async () =>
				parsed(
					await sendJson(
						`${base}/api/settings/${encodeURIComponent(key)}`,
						{
							requestId: body.requestId,
							value: body.value,
							effectiveFrom: body.effectiveFrom,
							expected: body.expected,
							...(body.confirmed === undefined ? {} : { confirmed: body.confirmed }),
						},
						"PUT",
					),
					settingSaveResultSchema,
				),
			),

		turnOffSetting: (key: string, body: SettingOffBody): Promise<SettingSaveResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/settings/${encodeURIComponent(key)}/off`, {
						requestId: body.requestId,
						effectiveFrom: body.effectiveFrom,
						expected: body.expected,
					}),
					settingSaveResultSchema,
				),
			),

		editSetting: (key: string, day: string, body: SettingEditBody): Promise<SettingEditResult> =>
			call(async () =>
				parsed(
					await sendJson(
						`${base}/api/settings/${encodeURIComponent(key)}/${encodeURIComponent(day)}`,
						{
							requestId: body.requestId,
							value: body.value,
							expected: body.expected,
							...(body.confirmed === undefined ? {} : { confirmed: body.confirmed }),
						},
						"PUT",
					),
					settingEditResultSchema,
				),
			),

		removeSetting: (key: string, day: string, body: SettingRemoveBody): Promise<SettingRemoveResult> =>
			call(async () =>
				parsed(
					await sendJson(
						`${base}/api/settings/${encodeURIComponent(key)}/${encodeURIComponent(day)}/remove`,
						{ requestId: body.requestId, expected: body.expected },
					),
					settingRemoveResultSchema,
				),
			),

		// The Savings plans routes: one read, one write that takes core's proposal as it is.
		plansSnapshot: (): Promise<PlansSnapshot> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/plans`), plansSnapshotSchema)),

		writePlan: (requestId: string, proposal: PlanProposal): Promise<PlanWriteResult> =>
			call(async () =>
				parsed(await sendJson(`${base}/api/plans`, { requestId, proposal }), planWriteResultSchema),
			),

		// The College routes: one read for both roles and four admin writes. A refusal, a stale page and a gone kid are 200 answers.
		college: (): Promise<CollegeResponse> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/college`), collegeResponseSchema)),

		addCollegeKid: (body: CollegeKidCreateBody): Promise<CollegeKidResult> =>
			call(async () => parsed(await sendJson(`${base}/api/college/kids`, body), collegeKidResultSchema)),

		editCollegeKid: (id: string, body: CollegeKidEditBody): Promise<CollegeKidResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/college/kids/${encodeURIComponent(id)}`, body, "PATCH"),
					collegeKidResultSchema,
				),
			),

		removeCollegeKid: (id: string, body: CollegeKidRemoveBody): Promise<CollegeKidResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/college/kids/${encodeURIComponent(id)}/remove`, body),
					collegeKidResultSchema,
				),
			),

		saveCollegeAssumptions: (body: CollegeAssumptionsBody): Promise<CollegeAssumptionsResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/college/assumptions`, body, "PUT"),
					collegeAssumptionsResultSchema,
				),
			),

		// The Debts routes: one read (the extra money a month in the query) and three admin writes. A refusal, a stale debt and a gone
		// one are 200 answers; a Member's write is a 403 the Worker gives before it reads the body.
		debts: (extraCents: number): Promise<DebtsResponse> =>
			call(async () =>
				parsed(
					await sendWithLogin(`${base}/api/debts?extra=${encodeURIComponent(String(extraCents))}`),
					debtsResponseSchema,
				),
			),

		addDebt: (body: DebtCreateBody): Promise<DebtWriteResult> =>
			call(async () => parsed(await sendJson(`${base}/api/debts`, body), debtWriteResultSchema)),

		editDebt: (id: string, body: DebtEditBody): Promise<DebtWriteResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/debts/${encodeURIComponent(id)}`, body, "PATCH"),
					debtWriteResultSchema,
				),
			),

		markDebtPaidOff: (id: string, body: DebtPaidOffBody): Promise<DebtWriteResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/debts/${encodeURIComponent(id)}/paid-off`, body),
					debtWriteResultSchema,
				),
			),

		// The debt management plan's three admin writes, the same way.
		addDebtPlan: (body: DebtPlanCreateBody): Promise<DebtPlanWriteResult> =>
			call(async () => parsed(await sendJson(`${base}/api/debts/plan`, body), debtPlanWriteResultSchema)),

		editDebtPlan: (id: string, body: DebtPlanEditBody): Promise<DebtPlanWriteResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/debts/plan/${encodeURIComponent(id)}`, body, "PATCH"),
					debtPlanWriteResultSchema,
				),
			),

		endDebtPlan: (id: string, body: DebtPlanEndBody): Promise<DebtPlanWriteResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/debts/plan/${encodeURIComponent(id)}/end`, body),
					debtPlanWriteResultSchema,
				),
			),

		// The Retirement routes: one read and the admin's writes; the figures are worked out by the page from the snapshot.
		retirement: (): Promise<RetirementResponse> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/retirement`), retirementResponseSchema)),

		saveRetirementProfile: (personId: string, body: RetirementProfileBody): Promise<RetirementWriteResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/retirement/people/${encodeURIComponent(personId)}`, body, "PUT"),
					retirementWriteResultSchema,
				),
			),

		addRetirementAccount: (body: RetirementAccountCreateBody): Promise<RetirementWriteResult> =>
			call(async () =>
				parsed(await sendJson(`${base}/api/retirement/accounts`, body), retirementWriteResultSchema),
			),

		editRetirementAccount: (id: string, body: RetirementAccountEditBody): Promise<RetirementWriteResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/retirement/accounts/${encodeURIComponent(id)}`, body, "PATCH"),
					retirementWriteResultSchema,
				),
			),

		removeRetirementAccount: (
			id: string,
			body: RetirementAccountRemoveBody,
		): Promise<RetirementWriteResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/retirement/accounts/${encodeURIComponent(id)}/archive`, body),
					retirementWriteResultSchema,
				),
			),

		saveRetirementBalance: (id: string, body: RetirementBalanceBody): Promise<RetirementWriteResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/retirement/accounts/${encodeURIComponent(id)}/balance`, body),
					retirementWriteResultSchema,
				),
			),

		saveRetirementEstimate: (body: RetirementEstimateBody): Promise<RetirementWriteResult> =>
			call(async () =>
				parsed(await sendJson(`${base}/api/retirement/estimates`, body), retirementWriteResultSchema),
			),

		saveRetirementAssumptions: (body: RetirementAssumptionsBody): Promise<RetirementWriteResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/retirement/assumptions`, body, "PUT"),
					retirementWriteResultSchema,
				),
			),

		// The Taxes routes: one read (the year in the query) and ten admin writes. A refusal, a stale form and a gone one are 200
		// answers; a Member's write is a 403 the Worker gives before it reads the body.
		taxes: (taxYear?: number): Promise<TaxesResponse> =>
			call(async () =>
				parsed(
					await sendWithLogin(
						`${base}/api/taxes${taxYear === undefined ? "" : `?year=${encodeURIComponent(String(taxYear))}`}`,
					),
					taxesResponseSchema,
				),
			),

		startTaxYear: (body: TaxYearCreateBody): Promise<TaxWriteResult> =>
			call(async () => parsed(await sendJson(`${base}/api/taxes/years`, body), taxWriteResultSchema)),

		editTaxYear: (body: TaxYearEditBody): Promise<TaxWriteResult> =>
			call(async () =>
				parsed(await sendJson(`${base}/api/taxes/years`, body, "PATCH"), taxWriteResultSchema),
			),

		saveTaxYearResult: (body: TaxYearResultBody): Promise<TaxWriteResult> =>
			call(async () =>
				parsed(await sendJson(`${base}/api/taxes/years/result`, body, "PATCH"), taxWriteResultSchema),
			),

		addTaxItem: (body: TaxItemCreateBody): Promise<TaxWriteResult> =>
			call(async () => parsed(await sendJson(`${base}/api/taxes/items`, body), taxWriteResultSchema)),

		editTaxItem: (id: string, body: TaxItemEditBody): Promise<TaxWriteResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/taxes/items/${encodeURIComponent(id)}`, body, "PATCH"),
					taxWriteResultSchema,
				),
			),

		moveTaxItem: (id: string, body: TaxItemStatusBody): Promise<TaxWriteResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/taxes/items/${encodeURIComponent(id)}/status`, body, "PATCH"),
					taxWriteResultSchema,
				),
			),

		saveTaxValues: (id: string, body: TaxItemValuesBody): Promise<TaxWriteResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/taxes/items/${encodeURIComponent(id)}/values`, body, "PATCH"),
					taxWriteResultSchema,
				),
			),

		proposeTaxPrefill: (body: TaxPrefillBody): Promise<TaxPrefillResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/taxes/prefill`, { taxYear: body.taxYear }),
					taxPrefillResultSchema,
				),
			),

		removeTaxItem: (id: string, body: TaxItemArchiveBody): Promise<TaxWriteResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/taxes/items/${encodeURIComponent(id)}/archive`, body),
					taxWriteResultSchema,
				),
			),

		setTaxYearAside: (body: TaxYearAsideBody): Promise<TaxWriteResult> =>
			call(async () =>
				parsed(await sendJson(`${base}/api/taxes/years/set-aside`, body), taxWriteResultSchema),
			),

		bringTaxYearBack: (body: TaxYearAsideBody): Promise<TaxWriteResult> =>
			call(async () =>
				parsed(await sendJson(`${base}/api/taxes/years/bring-back`, body), taxWriteResultSchema),
			),

		deleteTaxYear: (body: TaxYearAsideBody): Promise<TaxWriteResult> =>
			call(async () => parsed(await sendJson(`${base}/api/taxes/years/delete`, body), taxWriteResultSchema)),

		// The Envelopes routes, the same way (by path, the id URL-encoded by hand).
		envelopesEditorSnapshot: (): Promise<EnvelopesSnapshot> =>
			call(async () => parsed(await sendWithLogin(`${base}/api/envelope-editor`), envelopesSnapshotSchema)),

		saveEnvelope: (body: EnvelopeSaveBody): Promise<EnvelopeSaveResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/envelope-editor`, envelopeSaveJson(body)),
					envelopeSaveResultSchema,
				),
			),

		closeEnvelope: (id: string, body: EnvelopeChangeBody): Promise<EnvelopeChangeResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/envelope-editor/${encodeURIComponent(id)}/close`, {
						requestId: body.requestId,
						version: body.version,
					}),
					envelopeChangeResultSchema,
				),
			),

		reopenEnvelope: (id: string, body: EnvelopeChangeBody): Promise<EnvelopeChangeResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/envelope-editor/${encodeURIComponent(id)}/reopen`, {
						requestId: body.requestId,
						version: body.version,
					}),
					envelopeChangeResultSchema,
				),
			),

		closeEnvelopeWeek: (id: string, body: WeekChangeBody): Promise<EnvelopeChangeResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/envelopes/${encodeURIComponent(id)}/close-week`, {
						requestId: body.requestId,
						version: body.version,
						weekStart: body.weekStart,
					}),
					envelopeChangeResultSchema,
				),
			),

		reopenEnvelopeWeek: (id: string, body: WeekChangeBody): Promise<EnvelopeChangeResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/envelopes/${encodeURIComponent(id)}/reopen-week`, {
						requestId: body.requestId,
						version: body.version,
						weekStart: body.weekStart,
					}),
					envelopeChangeResultSchema,
				),
			),

		fundMoney: (id: string, body: FundMoneyBody): Promise<FundMoneyResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/envelope-editor/${encodeURIComponent(id)}/fund-money`, {
						requestId: body.requestId,
						kind: body.kind,
						cents: body.cents,
						day: body.day,
						note: body.note,
					}),
					fundMoneyResultSchema,
				),
			),
		saveWeeklyAmount: (id: string, body: WeeklyAmountBody): Promise<WeeklyAmountResult> =>
			call(async () =>
				parsed(
					await sendJson(
						`${base}/api/envelopes/${encodeURIComponent(id)}/weekly-amounts`,
						{ requestId: body.requestId, version: body.version, cents: body.cents, start: body.start },
						"PUT",
					),
					weeklyAmountResultSchema,
				),
			),
		fundCorrection: (id: string, body: FundCorrectionBody): Promise<FundCorrectionResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/envelope-editor/${encodeURIComponent(id)}/fund-correction`, {
						requestId: body.requestId,
						leftCents: body.leftCents,
						day: body.day,
						note: body.note,
					}),
					fundCorrectionResultSchema,
				),
			),

		fundGoal: (id: string, body: FundGoalBody): Promise<FundGoalResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/envelope-editor/${encodeURIComponent(id)}/goal`, {
						requestId: body.requestId,
						goal: body.goal,
					}),
					fundGoalResultSchema,
				),
			),

		undoFundCorrection: (
			id: string,
			correctionId: string,
			body: FundCorrectionUndoBody,
		): Promise<FundCorrectionUndoResult> =>
			call(async () =>
				parsed(
					await sendJson(
						`${base}/api/envelope-editor/${encodeURIComponent(id)}/fund-correction/${encodeURIComponent(correctionId)}/undo`,
						{ requestId: body.requestId },
					),
					fundCorrectionUndoResultSchema,
				),
			),

		// The Money movements routes, the same way (the id is URL-encoded by hand).
		movementsSnapshot: (): Promise<MovementsSnapshot> =>
			call(async () =>
				parsed(await sendWithLogin(`${base}/api/money-movements/snapshot`), movementsSnapshotSchema),
			),

		saveMovement: (body: MovementSaveBody): Promise<MovementSaveResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/money-movements`, movementSaveJson(body)),
					movementSaveResultSchema,
				),
			),

		removeMovement: (id: string, requestId: string): Promise<MovementRemoveResult> =>
			call(async () =>
				parsed(
					await sendJson(`${base}/api/money-movements/${encodeURIComponent(id)}/remove`, { requestId }),
					movementRemoveResultSchema,
				),
			),
		// Plan a borrow (MR-285): the preview reads Partner's snapshot; the commit and the Undo are the Ledger's own routes.
		borrowSnapshot: (): Promise<Snapshot> =>
			call(async () => parsed(await client.api.snapshot.partner.$get({ query: {} }), partnerSnapshotSchema)),

		commitBorrow: (body: BorrowCommitBody): Promise<BorrowCommitResult> =>
			call(async () => parsed(await sendJson(`${base}/api/ledger/borrow`, body), borrowCommitResultSchema)),

		undoBorrow: (entryId: string, requestId: string): Promise<UndoResult> =>
			call(async () =>
				parsed(
					await client.api.ledger.transactions[":id"]["undo-add"].$post({
						param: { id: encodeURIComponent(entryId) },
						json: { requestId },
					}),
					undoResultSchema,
				),
			),

		saveDashboardLayout: (mode: DashboardMode, entries: readonly StoredEntry[] | null): Promise<void> =>
			call(async () => {
				await parsed(
					await sendJson(`${base}/api/dashboard/layout`, { mode, entries }, "PUT"),
					dashboardLayoutResultSchema,
				);
			}),

		now: (): Date => {
			if (override !== undefined) return override;
			// The first `/api/me` answer set the clock; the timer only carries it forward until the next answer.
			return clock === undefined
				? new Date(Number.NaN)
				: new Date(clock.instant + (performance.now() - clock.at));
		},
	};
}
