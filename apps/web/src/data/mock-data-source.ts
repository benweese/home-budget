/**
 * The mock data source: the Addams household (`@home-budget/mocks`) behind the {@link DataSource} interface, with
 * an in-memory store so a write shows up on the next read. Each scenario switch puts it in a state a page has to
 * show (see `mock-options.ts`). Dev and tests only: nothing here is real.
 */

import {
	canUndo,
	checkUndo,
	dashboardAddCharge,
	dateInZone,
	HOUSEHOLD,
	ledgerAddCheck,
	parseIsoDate,
	partnerAdd,
	partnerMove,
	partnerSaveNote,
	redactLedgerFor,
	parseReconcileItemId,
	planReconcileAction,
	UNDO_MESSAGES,
	UNDONE_MESSAGES,
	undoFactsOf,
	type AddChargeResult,
	type AddedFact,
	type AddPlan,
	type DashboardSnapshot,
	type EnvelopeMove,
	type ForecastEntry,
	type LedgerEntryFacts,
	type LedgerSnapshot,
	type MoveResult,
	type ReconcileAction,
	type ReconcileActionPlan,
	type ReconcileLists,
	type ReconcileSnapshot,
	type SaveNoteRequest,
	type SaveNoteResult,
	type SpendRequest,
	type UndoResult,
} from "@home-budget/core";
import type { ReconcileActionResult } from "@home-budget/core/wire";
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
	shiftDashboardFacts,
	shiftDay,
	shiftEpoch,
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
import {
	DataSourceError,
	LEDGER_UNDONE_MESSAGE,
	type AddChargeRequest,
	type AddEntryRequest,
	type AddEntryResult,
	type AddTransactionRequest,
	type AddTransactionResult,
	type DataSource,
	type MoveEnvelopesRequest,
	type ReconcileActionRequest,
	type Session,
	type Snapshot,
} from "./data-source.ts";
import type { DemoPerson } from "../components/DemoLogin.tsx";
import type { MockOptions, MockScenario } from "./mock-options.ts";
import { createMockSimplefin } from "./mock-simplefin.ts";

/** What a write left in the store, for tests to look at. */
export interface MockWrite {
	readonly entryId: string;
	readonly plan: AddPlan;
}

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
}

/** One Reconcile press that worked and the write core planned for it. */
export interface MockReconcileWrite {
	readonly itemId: string;
	readonly action: ReconcileAction;
	readonly plan: Extract<ReconcileActionPlan, { readonly ok: true }>;
}

const SHOES: SpendRequest = { amountCents: 4_000, note: "shoes", date: "2026-12-03" };

const SUGGESTED: Readonly<Record<MockScenario, SpendRequest>> = {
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
};

const NOT_FOR_YOU = "Only the admin can use the Reconcile page.";

const UNREACHABLE = "Can't reach the server right now.";

/** The Addams household behind the data-source interface. Each call to this starts a fresh in-memory store. */
/** The two people the demo can be used as, named from the mock household: the admin and the member. */
export function demoLogins(): readonly DemoPerson[] {
	return people.flatMap((p) =>
		p.role === "kid" ? [] : [{ as: p.role, id: p.id, name: p.name, avatar: p.avatar ?? null }],
	);
}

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
	// "unlocked" is a Tuesday in the middle of the month; every other state is the demo Thursday.
	const base = scenario === "unlocked" ? unlockedNow : demoNow;
	const clock = options.now ?? (days === 0 ? base : new Date(shiftEpoch(base.getTime(), days)));

	const written: {
		id: string;
		entry: ForecastEntry;
		plan: AddPlan;
		fact: AddedFact;
		/** What the Lynx Ledger knows of it: who it belongs to and made it, and whether it is Private. */
		facts: LedgerEntryFacts;
	}[] = [];
	/** Ids are never reused, even after the Lynx Ledger deletes a row for good. */
	let made = 0;
	/** The rows the Lynx Ledger's Undo deleted for good (kept only so a second press can be told it is already gone). */
	const deleted = new Map<string, { entry: ForecastEntry; fact: AddedFact }>();
	const seenTransactions = new Map<string, AddTransactionResult>();
	const seenTransactionUndos = new Map<string, UndoResult>();
	const writtenMoves: EnvelopeMove[] = [];
	const notes = new Map<string, string>();
	const seen = new Map<string, AddEntryResult>();
	const seenCharges = new Map<string, AddChargeResult>();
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

	const reconcileRead = (): ReconcileSnapshot => {
		const { needsAdmin } = reconcileStart;
		const waiting = <T extends { readonly entryId: string }>(items: readonly T[]): T[] =>
			items.filter((i) => !reconcileArchived.has(i.entryId) && !reconcileRestarted.has(i.entryId));
		return {
			...reconcileStart,
			needsAdmin: {
				amountDiffers: needsAdmin.amountDiffers.filter((e) => !reconcileArchived.has(e.id)),
				dropAsks: waiting(needsAdmin.dropAsks),
				didntPost: waiting(needsAdmin.didntPost),
				notAtBank: waiting(needsAdmin.notAtBank),
			},
		};
	};

	const readAll = (): Snapshot => {
		const start = shiftPartnerSnapshot(partnerSnapshot(personId), days);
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
		return {
			...scenic,
			added: [...(scenic.added ?? []), ...written.map((w) => w.fact)],
			ledger: {
				...scenic.ledger,
				entries: [
					...scenic.ledger.entries.map((e) => {
						const note = notes.get(e.id);
						return note === undefined ? e : { ...e, note };
					}),
					...written.map((w) => w.entry),
				],
				moves: [...scenic.ledger.moves, ...writtenMoves],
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

	const readDashboard = (): DashboardSnapshot => shiftDashboardFacts(withDashboardFacts(read()), days);

	/** Keeps what a write plan says to add, so the next read of either page shows it. */
	const record = (plan: AddPlan, privateBy?: string): string => {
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
		const start = addamsLedgerSnapshot(personId);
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

	/**
	 * What the Lynx Ledger reads: the ledger household with everything written through any page on top (a transaction added
	 * on the dashboard shows here, and the other way round), without the rows Undo took back. Another person's Private
	 * descriptions are withheld last, as the Worker will do.
	 */
	const readLedger = (): LedgerSnapshot => {
		const start = ledgerStart();
		const gone = (id: string): boolean => archived.has(id);
		const mine = written.filter((w) => !gone(w.id));
		return redactLedgerFor(
			{
				...start,
				added: [...(start.added ?? []), ...mine.map((w) => w.fact)],
				ledger: {
					...start.ledger,
					entries: [...start.ledger.entries, ...mine.map((w) => w.entry)],
					moves: [...start.ledger.moves, ...writtenMoves],
				},
				entryFacts: [...start.entryFacts, ...mine.map((w) => w.facts)],
			},
			personId,
		);
	};

	// error: every read and write rejects. loading: every read and write hangs.
	const broken = scenario === "error" || scenario === "loading";
	const unreachable = (): Promise<never> =>
		scenario === "error"
			? Promise.reject(new DataSourceError(UNREACHABLE))
			: new Promise<never>(() => undefined);

	return {
		scenario,
		suggestedCheck:
			scenario === undefined
				? { ...SHOES, date: shiftDay(parseIsoDate(SHOES.date), days) }
				: SUGGESTED[scenario],
		session: (): Promise<Session> =>
			Promise.resolve({
				role,
				personId,
				displayNames: Object.fromEntries(people.map((p) => [p.id, p.name])),
				avatars: Object.fromEntries(
					people.map((p) => [p.id, options.noAvatars === true ? null : (p.avatar ?? null)]),
				),
			}),
		partnerSnapshot: () => (broken ? unreachable() : Promise.resolve(read())),
		dashboardSnapshot: () => (broken ? unreachable() : Promise.resolve(readDashboard())),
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
				// The rule says yes only for a row somebody added through the app, and those are all in `written`.
				result = { kind: "refused", reason: "not-found", message: UNDO_MESSAGES["not-found"] };
			} else {
				result = { kind: "refused", reason: verdict.reason, message: verdict.message };
			}
			seenTransactionUndos.set(key, result);
			return Promise.resolve(result);
		},
		addCharge: (request: AddChargeRequest): Promise<AddChargeResult> => {
			if (broken) return unreachable();
			const { requestId, ...spend } = request;
			const first = seenCharges.get(requestId);
			if (first !== undefined) return Promise.resolve(first);
			const result = dashboardAddCharge(readDashboard(), spend, clock);
			if (result.kind === "write") {
				record(result.plan);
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
		now: () => clock,
		writes: () => written.map((w) => ({ entryId: w.id, plan: w.plan })),
		moves: () => writtenMoves,
		reconcileWrites: () => reconcileWrites,
	};
}
