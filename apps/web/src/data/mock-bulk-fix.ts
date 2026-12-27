/**
 * Find and fix for the mock source (MR-180): the same core checks the Worker runs (`ledgerSearch`, `bulkFixCheck`,
 * `bulkFixAnswer`), over the mock's in-memory ledger. A line's version is how many times the mock wrote it (`v0`, `v1`, ...), so a
 * change made after a list was read is a stale line, as on the server. The mock keeps no old history beyond the Addams ledger's own
 * lines, so a search finds what the Ledger has; the rules are the same.
 */

import {
	bulkFixAnswer,
	bulkFixCheck,
	bulkUndoSummary,
	ledgerSearch,
	type BulkLineResult,
	type LedgerEntryWrite,
	type LedgerSnapshot,
} from "@home-budget/core";
import type { BulkFixAnswer, BulkUndoAnswer, LedgerSearchAnswer, LedgerSearchQuery } from "@home-budget/core";
import {
	DataSourceError,
	type BulkFixRequest,
	type BulkUndoRequest,
	type LedgerChangeUndoResult,
} from "./data-source.ts";

const NOT_FOR_YOU = "Only the admin can use Find and fix.";

/** What the mock Find and fix borrows from the mock ledger to read and write lines. */
export interface MockBulkFixDeps {
	readonly admin: boolean;
	readonly now: Date;
	readonly readLedger: () => LedgerSnapshot;
	/** How many times the mock wrote the entry. */
	readonly versionOf: (entryId: string) => number;
	/** Writes one line's fix as the single-line save does (an Undo token, an audit line) and returns the token, or none when it failed. */
	readonly applyFix: (entryId: string, write: LedgerEntryWrite, undone: string) => string | undefined;
	readonly undoOne: (undoId: string, requestId: string) => Promise<LedgerChangeUndoResult>;
}

/** The Find and fix calls of the mock data source. */
export interface MockBulkFix {
	search(query: LedgerSearchQuery): Promise<LedgerSearchAnswer>;
	fix(request: BulkFixRequest): Promise<BulkFixAnswer>;
	undo(request: BulkUndoRequest): Promise<BulkUndoAnswer>;
}

const version = (n: number): string => `v${String(n)}`;

/** Builds the mock Find and fix; it refuses everyone but the admin. */
export function createMockBulkFix(deps: MockBulkFixDeps): MockBulkFix {
	const answers = new Map<string, BulkFixAnswer>();
	const undoIdsOf = new Map<string, readonly string[]>();
	const undoAnswers = new Map<string, BulkUndoAnswer>();
	const refuse = (): Promise<never> => Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));

	return {
		search: (query) => {
			if (!deps.admin) return refuse();
			const snapshot = deps.readLedger();
			const extras = snapshot.ledger.entries.map((e) => ({
				id: e.id,
				updatedAt: version(deps.versionOf(e.id)),
			}));
			return Promise.resolve(ledgerSearch(snapshot, extras, query, deps.now));
		},

		fix: (request) => {
			if (!deps.admin) return refuse();
			const first = answers.get(request.requestId);
			if (first !== undefined) return Promise.resolve(first);
			const snapshot = deps.readLedger();
			const stamps = new Map(
				snapshot.ledger.entries.map((e) => [e.id, version(deps.versionOf(e.id))] as const),
			);
			const checked = bulkFixCheck(snapshot, request, stamps, deps.now);
			if (!checked.ok) return Promise.resolve({ ok: false, message: checked.message });
			const results = new Map<string, BulkLineResult>();
			const undoIds: string[] = [];
			for (const outcome of checked.plan.outcomes) {
				if (outcome.kind === "skip") results.set(outcome.id, outcome.why);
				else if (outcome.kind === "same") results.set(outcome.id, "same");
				else {
					const undoId = deps.applyFix(outcome.id, outcome.write, outcome.undone);
					results.set(outcome.id, undoId === undefined ? "gone" : "fixed");
					if (undoId !== undefined) undoIds.push(undoId);
				}
			}
			const answer: BulkFixAnswer = bulkFixAnswer({
				batchId: request.requestId,
				plan: checked.plan,
				results,
				nameOf: (id) => snapshot.ledger.entries.find((e) => e.id === id)?.note.trim() || "(no name)",
			});
			answers.set(request.requestId, answer);
			undoIdsOf.set(request.requestId, undoIds);
			return Promise.resolve(answer);
		},

		undo: async (request) => {
			if (!deps.admin) return refuse();
			const first = undoAnswers.get(request.requestId);
			if (first !== undefined) return first;
			const ids = undoIdsOf.get(request.batchId);
			if (ids === undefined) return { kind: "refused", message: "That can't be undone any more." };
			let undone = 0;
			let refused = 0;
			for (const [position, undoId] of ids.entries()) {
				const result = await deps.undoOne(undoId, `${request.requestId}.${String(position)}`);
				if (result.kind === "undone") undone += 1;
				else refused += 1;
			}
			const answer: BulkUndoAnswer = {
				kind: "undone",
				undone,
				refused,
				message: bulkUndoSummary(undone, refused),
			};
			undoAnswers.set(request.requestId, answer);
			return answer;
		},
	};
}
