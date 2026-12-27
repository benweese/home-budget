/**
 * The mock of "Plan a borrow" (dev and tests only; memory only). It answers what the Worker answers: the snapshot is the mock
 * household's with the Escrow in force (so there is something to refill) and the borrows planned so far, a commit is planned
 * again by core's `planBorrow` on the mock's own rows (a blocked plan, or a warning not acknowledged, comes back `refused` and
 * writes nothing), the same request id answers the same and writes once, and Undo takes a planned borrow out again. A Member's
 * calls reject 403, like every admin-only call.
 */

import {
	borrowEntryOf,
	dateInZone,
	isIsoDate,
	parseIsoDate,
	planBorrow,
	type ForecastEntry,
} from "@home-budget/core";
import type { BorrowCommitBody, BorrowCommitResult } from "@home-budget/core/wire";
import type { UndoResult } from "@home-budget/core";
import { DataSourceError, type Role, type Snapshot } from "./data-source.ts";

/** The "Plan a borrow" calls of the mock data source. */
export interface MockBorrow {
	borrowSnapshot(): Promise<Snapshot>;
	commitBorrow(body: BorrowCommitBody): Promise<BorrowCommitResult>;
	undoBorrow(entryId: string, requestId: string): Promise<UndoResult>;
}

const NOT_FOR_YOU = "Only the admin can plan a borrow.";
const GONE = "That borrow is already gone.";

/** The Escrow the demo household has in force: the mortgage for one month. */
const ESCROW_FROM = parseIsoDate("2026-01-01");
const ESCROW_CENTS = 145_000;

/** Builds the mock borrow store over the mock household; admin only. */
export function createMockBorrow(
	role: Role,
	partner: () => Snapshot,
	now: () => Date,
	fail: () => Promise<never> | undefined,
): MockBorrow {
	let planned: readonly ForecastEntry[] = [];
	let made = 0;
	const seen = new Map<string, BorrowCommitResult>();
	const guard = (): Promise<never> | undefined =>
		role === "admin" ? fail() : Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
	const read = (): Snapshot => {
		const base = partner();
		return {
			...base,
			ledger: {
				...base.ledger,
				entries: [...base.ledger.entries, ...planned],
				mortgageMonthly: [{ from: ESCROW_FROM, cents: ESCROW_CENTS }],
			},
		};
	};

	return {
		borrowSnapshot: () => guard() ?? Promise.resolve(read()),
		commitBorrow: (body) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const first = seen.get(body.requestId);
			if (first !== undefined) return Promise.resolve(first);
			const snapshot = read();
			const today = parseIsoDate(dateInZone(now(), snapshot.timeZone));
			const date = isIsoDate(body.date) ? parseIsoDate(body.date) : today;
			const plan = planBorrow(snapshot.ledger, today, snapshot.cushionCents, {
				date,
				cents: isIsoDate(body.date) ? body.cents : 0,
			});
			if (plan.status === "blocked" || (plan.status === "warn" && !body.acknowledged)) {
				return Promise.resolve({ kind: "refused", plan });
			}
			made += 1;
			const entryId = `borrow-${String(made)}`;
			planned = [...planned, borrowEntryOf({ date, cents: body.cents }, entryId)];
			const done: BorrowCommitResult = { kind: "saved", entryId, plan };
			seen.set(body.requestId, done);
			return Promise.resolve(done);
		},
		undoBorrow: (entryId) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			if (!planned.some((e) => e.id === entryId)) {
				return Promise.resolve({ kind: "refused", reason: "already-undone", message: GONE });
			}
			planned = planned.filter((e) => e.id !== entryId);
			return Promise.resolve({ kind: "undone", entryId, movedBack: false, message: "Taken back." });
		},
	};
}
