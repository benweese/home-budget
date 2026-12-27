/**
 * The mock of the Money movements page's table (dev and tests only: nothing here is real, and nothing is stored anywhere but
 * memory). It answers what the Worker answers: a save is checked again by core's `movementFormCheck` on the mock's own rows (a form
 * that isn't good comes back `refused` with core's words), a row that isn't there comes back `gone`, and a removal archives the row
 * (it leaves the list and stops matching; nothing is deleted). The same request id answers the same way and writes once. The
 * snapshot's recent lines, aliases and people stay as seeded; the table starts as `?movements=list|empty|problems` says. A
 * Member's calls reject 403, like every admin-only call.
 */

import { movementFormCheck, type MovementRecord, type MovementsSnapshot } from "@home-budget/core";
import {
	MOVEMENT_GONE_WORDS,
	type MovementRemoveResult,
	type MovementSaveBody,
	type MovementSaveResult,
} from "@home-budget/core/wire";
import { movementsSnapshot, type MovementsScenario } from "@home-budget/mocks";
import { DataSourceError, type Role } from "./data-source.ts";

/** The Money movements page calls of the mock data source. */
export interface MockMovements {
	movementsSnapshot(): Promise<MovementsSnapshot>;
	saveMovement(body: MovementSaveBody): Promise<MovementSaveResult>;
	removeMovement(id: string, requestId: string): Promise<MovementRemoveResult>;
	/** The money movements that were removed (archived), oldest first, for tests to look at. */
	archivedMovements(): readonly MovementRecord[];
}

const NOT_FOR_YOU = "Only the admin can use the Money movements page.";

/** Builds the mock money-movement table for one viewer, seeded by the `?movements=` switch. */
export function createMockMovements(
	role: Role,
	start: MovementsScenario | undefined,
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	fail: () => Promise<never> | undefined,
): MockMovements {
	const seed = movementsSnapshot(start ?? "list");
	let rows: readonly MovementRecord[] = seed.movements;
	const archived: MovementRecord[] = [];
	/** Answers by request id, kept only for a press that wrote (a refusal or a "gone" can be pressed again with the same id). */
	const seenSaves = new Map<string, MovementSaveResult>();
	const seenRemoves = new Map<string, MovementRemoveResult>();
	let made = 0;
	const guard = (): Promise<never> | undefined =>
		role === "admin" ? fail() : Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
	const read = (): MovementsSnapshot => ({ ...seed, movements: rows });

	return {
		movementsSnapshot: () => guard() ?? Promise.resolve(read()),
		saveMovement: (body) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const first = seenSaves.get(body.requestId);
			if (first !== undefined) return Promise.resolve(first);
			const { requestId, ...request } = body;
			if (request.id !== undefined && !rows.some((r) => r.id === request.id)) {
				return Promise.resolve({ kind: "gone", message: MOVEMENT_GONE_WORDS });
			}
			const checked = movementFormCheck(read(), {
				...(request.id === undefined ? {} : { id: request.id }),
				match: request.match,
				moneyIn: request.moneyIn ?? "",
				moneyOut: request.moneyOut ?? "",
				personId: request.personId ?? "",
			});
			if (!checked.ok) {
				return Promise.resolve({ kind: "refused", errors: checked.errors, first: checked.first });
			}
			const { id: given, ...fields } = checked.request;
			made += given === undefined ? 1 : 0;
			const id = given ?? `movement-new-${String(made)}`;
			const row: MovementRecord = { id, ...fields };
			rows = given === undefined ? [...rows, row] : rows.map((r) => (r.id === given ? row : r));
			const result: MovementSaveResult = { kind: "saved", id };
			seenSaves.set(requestId, result);
			return Promise.resolve(result);
		},
		removeMovement: (id, requestId) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const first = seenRemoves.get(requestId);
			if (first !== undefined) return Promise.resolve(first);
			const row = rows.find((r) => r.id === id);
			if (row === undefined) return Promise.resolve({ kind: "gone", message: MOVEMENT_GONE_WORDS });
			rows = rows.filter((r) => r.id !== id);
			archived.push(row);
			const result: MovementRemoveResult = { kind: "removed" };
			seenRemoves.set(requestId, result);
			return Promise.resolve(result);
		},
		archivedMovements: () => archived,
	};
}
