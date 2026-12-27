/**
 * The mock of the Cards page's table (dev and tests only: nothing here is real, and nothing is stored anywhere but memory).
 * It answers what the Worker answers: a save, an end and a removal are checked again by core's `cardSaveCheck`,
 * `cardEndCheck` and `cardRemoveCheck` on the mock's own rows (a form that isn't good comes back `refused` with core's
 * words, a row that changed since it was read comes back `stale`, one that isn't there `gone`), and a removal archives the
 * row (it leaves the list and stops mapping its card; nothing is deleted). The same request id answers the same way and
 * writes once. The snapshot's people, aliases, movements and words stay as seeded; the table starts as
 * `?cards=list|empty|problems` says. A Member's calls reject 403, like every admin-only call. A pasted bank line never
 * reaches the mock: the look-up runs in the page on the snapshot.
 */

import {
	cardEndCheck,
	cardRemoveCheck,
	cardSaveCheck,
	type CardRecord,
	type CardsSnapshot,
} from "@home-budget/core";
import type {
	CardEndBody,
	CardEndResult,
	CardRemoveBody,
	CardRemoveResult,
	CardSaveBody,
	CardSaveResult,
} from "@home-budget/core/wire";
import { cardsSnapshot, type CardsScenario } from "@home-budget/mocks";
import { DataSourceError, type Role } from "./data-source.ts";

/** The Cards page calls of the mock data source. */
export interface MockCards {
	cardsSnapshot(): Promise<CardsSnapshot>;
	saveCard(body: CardSaveBody): Promise<CardSaveResult>;
	endCard(id: string, body: CardEndBody): Promise<CardEndResult>;
	removeCard(id: string, body: CardRemoveBody): Promise<CardRemoveResult>;
	/** The card rows that were removed (archived), oldest first, for tests to look at. */
	archivedCards(): readonly CardRecord[];
}

const NOT_FOR_YOU = "Only the admin can use the Cards page.";

/** Builds the mock card table for one viewer, seeded by the `?cards=` switch. */
export function createMockCards(
	role: Role,
	start: CardsScenario | undefined,
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	fail: () => Promise<never> | undefined,
): MockCards {
	const seed = cardsSnapshot(start ?? "list");
	let rows: readonly CardRecord[] = seed.cards;
	const archived: CardRecord[] = [];
	/** Answers by request id, kept only for a press that wrote (a refusal, a stale row or a "gone" can be pressed again). */
	const seenSaves = new Map<string, CardSaveResult>();
	const seenEnds = new Map<string, CardEndResult>();
	const seenRemoves = new Map<string, CardRemoveResult>();
	let made = 0;
	const guard = (): Promise<never> | undefined =>
		role === "admin" ? fail() : Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
	const read = (): CardsSnapshot => ({ ...seed, cards: rows });

	return {
		cardsSnapshot: () => guard() ?? Promise.resolve(read()),
		saveCard: (body) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const first = seenSaves.get(body.requestId);
			if (first !== undefined) return Promise.resolve(first);
			const { requestId, ...request } = body;
			const checked = cardSaveCheck(read(), request);
			if (!checked.ok) {
				return Promise.resolve(
					checked.kind === "refused"
						? { kind: "refused", errors: checked.errors, first: checked.first }
						: { kind: checked.kind, message: checked.message },
				);
			}
			const { plan } = checked;
			let result: CardSaveResult;
			if (plan.kind === "same") {
				result = { kind: "saved", id: plan.id, change: "same" };
			} else if (plan.kind === "create") {
				made += 1;
				const id = `card-new-${String(made)}`;
				rows = [...rows, { id, ...plan.fields }];
				result = { kind: "saved", id, change: "created" };
			} else {
				rows = rows.map((r) => (r.id === plan.id ? { id: plan.id, ...plan.fields } : r));
				result = { kind: "saved", id: plan.id, change: "edited" };
			}
			seenSaves.set(requestId, result);
			return Promise.resolve(result);
		},
		endCard: (id, body) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const first = seenEnds.get(body.requestId);
			if (first !== undefined) return Promise.resolve(first);
			const checked = cardEndCheck(read(), { id, basis: body.basis, on: body.on });
			if (!checked.ok) return Promise.resolve({ kind: checked.kind, message: checked.message });
			if (!checked.same) {
				const { before, endOn } = checked.plan;
				const ended: CardRecord = {
					id,
					last4: before.last4,
					owner: before.owner,
					...(before.from === undefined ? {} : { from: before.from }),
					...(endOn === null ? {} : { to: endOn }),
					notes: before.notes,
				};
				rows = rows.map((r) => (r.id === id ? ended : r));
			}
			const result: CardEndResult = { kind: "ended", on: checked.plan.endOn, same: checked.same };
			seenEnds.set(body.requestId, result);
			return Promise.resolve(result);
		},
		removeCard: (id, body) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const first = seenRemoves.get(body.requestId);
			if (first !== undefined) return Promise.resolve(first);
			const checked = cardRemoveCheck(read(), { id, basis: body.basis });
			if (!checked.ok) return Promise.resolve({ kind: checked.kind, message: checked.message });
			const row = rows.find((r) => r.id === id);
			if (row !== undefined) archived.push(row);
			rows = rows.filter((r) => r.id !== id);
			const result: CardRemoveResult = { kind: "removed" };
			seenRemoves.set(body.requestId, result);
			return Promise.resolve(result);
		},
		archivedCards: () => archived,
	};
}
