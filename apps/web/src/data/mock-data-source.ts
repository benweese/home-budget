/**
 * The mock data source: the Addams household (`@home-budget/mocks`) behind the {@link DataSource} interface, with
 * an in-memory store so a write shows up on the next read. Each scenario switch puts it in a state a page has to
 * show (see `mock-options.ts`). Dev and tests only: nothing here is real.
 */

import {
	canUndo,
	checkUndo,
	dashboardAddCharge,
	partnerAdd,
	partnerMove,
	partnerSaveNote,
	UNDONE_MESSAGES,
	undoFactsOf,
	type AddChargeResult,
	type AddedFact,
	type AddPlan,
	type DashboardSnapshot,
	type EnvelopeMove,
	type ForecastEntry,
	type MoveResult,
	type SaveNoteRequest,
	type SaveNoteResult,
	type SpendRequest,
	type UndoResult,
} from "@home-budget/core";
import {
	badSnapshot,
	demoNow,
	emptySnapshot,
	lockSnapshot,
	overSnapshot,
	partnerSnapshot,
	people,
	recentSnapshot,
	staleSnapshot,
	tightSnapshot,
	unlockedNow,
	unlockedSnapshot,
	withDashboardFacts,
} from "@home-budget/mocks";
import {
	DataSourceError,
	type AddChargeRequest,
	type AddEntryRequest,
	type AddEntryResult,
	type DataSource,
	type MoveEnvelopesRequest,
	type Session,
	type Snapshot,
} from "./data-source.ts";
import type { DemoPerson } from "../components/DemoLogin.tsx";
import type { MockOptions, MockScenario } from "./mock-options.ts";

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
};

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
	// "unlocked" is a Tuesday in the middle of the month; every other state is the demo Thursday.
	const clock = options.now ?? (scenario === "unlocked" ? unlockedNow : demoNow);

	const written: { id: string; entry: ForecastEntry; plan: AddPlan; fact: AddedFact }[] = [];
	const writtenMoves: EnvelopeMove[] = [];
	const notes = new Map<string, string>();
	const seen = new Map<string, AddEntryResult>();
	const seenCharges = new Map<string, AddChargeResult>();
	const seenMoves = new Map<string, MoveResult>();
	const seenUndos = new Map<string, UndoResult>();
	/** Entries taken back (Undo archives, never deletes): gone from the next read, whoever wrote them. */
	const archived = new Set<string>();

	const readAll = (): Snapshot => {
		const start = partnerSnapshot(personId);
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

	const readDashboard = (): DashboardSnapshot => withDashboardFacts(read());

	/** Keeps what a write plan says to add, so the next read of either page shows it. */
	const record = (plan: AddPlan): string => {
		const { entry, move } = plan;
		const id = `new-${String(written.length + 1)}`;
		// Each add is a second after the one before it, so "newest first" has an order even on a clock that stands still.
		const at = new Date(clock.getTime() + written.length * 1_000).toISOString();
		written.push({
			id,
			plan,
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

	// error: every read and write rejects. loading: every read and write hangs.
	const broken = scenario === "error" || scenario === "loading";
	const unreachable = (): Promise<never> =>
		scenario === "error"
			? Promise.reject(new DataSourceError(UNREACHABLE))
			: new Promise<never>(() => undefined);

	return {
		scenario,
		suggestedCheck: scenario === undefined ? SHOES : SUGGESTED[scenario],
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
		now: () => clock,
		writes: () => written.map((w) => ({ entryId: w.id, plan: w.plan })),
		moves: () => writtenMoves,
	};
}
