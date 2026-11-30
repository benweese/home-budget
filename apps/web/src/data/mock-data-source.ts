/**
 * The mock data source: the Addams household (`@home-budget/mocks`) behind the {@link DataSource} interface, with
 * an in-memory store so a write shows up on the next read. Each scenario switch puts it in a state a page has to
 * show (see `mock-options.ts`). Dev and tests only: nothing here is real.
 */

import {
	partnerAdd,
	partnerMove,
	partnerSaveNote,
	type AddPlan,
	type EnvelopeMove,
	type ForecastEntry,
	type MoveRequest,
	type MoveResult,
	type SaveNoteRequest,
	type SaveNoteResult,
	type SpendRequest,
} from "@home-budget/core";
import {
	demoNow,
	emptySnapshot,
	lockSnapshot,
	overSnapshot,
	partnerSnapshot,
	people,
	staleSnapshot,
	visibleEnvelopes,
} from "@home-budget/mocks";
import {
	DataSourceError,
	type AddEntryRequest,
	type AddEntryResult,
	type DataSource,
	type Session,
	type Snapshot,
} from "./data-source.ts";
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
};

const UNREACHABLE = "Can't reach the server right now.";

/** The Addams household behind the data-source interface. Each call to this starts a fresh in-memory store. */
export function createMockDataSource(options: MockOptions = {}): MockDataSource {
	const scenario = options.scenario;
	const role = options.as ?? "member";
	const personId = role === "admin" ? "gomez" : "morticia";
	const clock = options.now ?? demoNow;

	const written: { id: string; entry: ForecastEntry; plan: AddPlan }[] = [];
	const writtenMoves: EnvelopeMove[] = [];
	const notes = new Map<string, string>();
	const seen = new Map<string, AddEntryResult>();

	const read = (): Snapshot => {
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
							: start;
		return {
			...scenic,
			ledger: {
				...scenic.ledger,
				// Another person's private envelope never reaches the page by name.
				envelopes: visibleEnvelopes(scenic),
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
			}),
		partnerSnapshot: () =>
			scenario === "error" || scenario === "loading" ? unreachable() : Promise.resolve(read()),
		addEntry: (request: AddEntryRequest): Promise<AddEntryResult> => {
			if (scenario === "error") return Promise.reject(new DataSourceError(UNREACHABLE));
			const { requestId, ...spend } = request;
			const first = seen.get(requestId);
			if (first !== undefined) return Promise.resolve(first);
			const result = partnerAdd(read(), spend, clock);
			if (result.kind === "write") {
				const { entry, move } = result.plan;
				const id = `new-${String(written.length + 1)}`;
				written.push({
					id,
					plan: result.plan,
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
				seen.set(requestId, result);
			}
			return Promise.resolve(result);
		},
		saveNote: (request: SaveNoteRequest): Promise<SaveNoteResult> => {
			if (scenario === "error") return Promise.reject(new DataSourceError(UNREACHABLE));
			const result = partnerSaveNote(read(), request, clock);
			if (result.kind === "saved") notes.set(result.entryId, result.note);
			return Promise.resolve(result);
		},
		moveBetweenEnvelopes: (request: MoveRequest): Promise<MoveResult> => {
			if (scenario === "error") return Promise.reject(new DataSourceError(UNREACHABLE));
			const result = partnerMove(read(), request, clock);
			if (result.kind === "write") writtenMoves.push(result.move);
			return Promise.resolve(result);
		},
		now: () => clock,
		writes: () => written.map((w) => ({ entryId: w.id, plan: w.plan })),
		moves: () => writtenMoves,
	};
}
