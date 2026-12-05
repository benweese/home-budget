/**
 * The mock of the Aliases page's table (dev and tests only: nothing here is real, and nothing is stored anywhere but memory).
 * It answers what the Worker answers: a save is checked again by core's `aliasFormCheck` on the mock's own rows (a form that
 * isn't good comes back `refused` with core's words), a row that isn't there comes back `gone`, and a removal archives the row
 * (it leaves the list and stops matching; nothing is deleted). The same request id answers the same way and writes once. The
 * snapshot's recent lines, movements and choices stay as seeded; the table starts as `?aliases=list|empty|problems` says.
 * A Member's calls reject 403, like every admin-only call.
 */

import { aliasFormCheck, type AliasRecord, type AliasesSnapshot } from "@home-budget/core";
import {
	ALIAS_GONE_WORDS,
	type AliasRemoveResult,
	type AliasSaveBody,
	type AliasSaveResult,
} from "@home-budget/core/wire";
import { aliasesSnapshot, type AliasesScenario } from "@home-budget/mocks";
import { DataSourceError, type Role } from "./data-source.ts";

export interface MockAliases {
	aliasesSnapshot(): Promise<AliasesSnapshot>;
	saveAlias(body: AliasSaveBody): Promise<AliasSaveResult>;
	removeAlias(id: string, requestId: string): Promise<AliasRemoveResult>;
	/** The aliases that were removed (archived), oldest first, for tests to look at. */
	archivedAliases(): readonly AliasRecord[];
}

const NOT_FOR_YOU = "Only the admin can use the Aliases page.";

export function createMockAliases(
	role: Role,
	start: AliasesScenario | undefined,
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	fail: () => Promise<never> | undefined,
): MockAliases {
	const seed = aliasesSnapshot(start ?? "list");
	let rows: readonly AliasRecord[] = seed.aliases;
	const archived: AliasRecord[] = [];
	/** Answers by request id, kept only for a press that wrote (a refusal or a "gone" can be pressed again with the same id). */
	const seenSaves = new Map<string, AliasSaveResult>();
	const seenRemoves = new Map<string, AliasRemoveResult>();
	let made = 0;
	const guard = (): Promise<never> | undefined =>
		role === "admin" ? fail() : Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
	const read = (): AliasesSnapshot => ({ ...seed, aliases: rows });

	return {
		aliasesSnapshot: () => guard() ?? Promise.resolve(read()),
		saveAlias: (body) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const first = seenSaves.get(body.requestId);
			if (first !== undefined) return Promise.resolve(first);
			const { requestId, ...request } = body;
			if (request.id !== undefined && !rows.some((r) => r.id === request.id)) {
				return Promise.resolve({ kind: "gone", message: ALIAS_GONE_WORDS });
			}
			const checked = aliasFormCheck(read(), {
				...(request.id === undefined ? {} : { id: request.id }),
				match: request.match,
				merchant: request.merchant,
				envelopeId: request.envelopeId ?? "",
				owner: request.owner ?? "",
				cardPayment: request.cardPayment,
				notes: request.notes,
			});
			if (!checked.ok) {
				return Promise.resolve({ kind: "refused", errors: checked.errors, first: checked.first });
			}
			const { id: given, envelopeId, owner, cardPayment, ...text } = checked.request;
			made += given === undefined ? 1 : 0;
			const id = given ?? `alias-new-${String(made)}`;
			const row: AliasRecord = {
				id,
				match: text.match,
				merchant: text.merchant,
				...(envelopeId === undefined ? {} : { envelopeId }),
				...(owner === undefined ? {} : { owner }),
				cardPayment,
				notes: text.notes,
			};
			rows = given === undefined ? [...rows, row] : rows.map((r) => (r.id === given ? row : r));
			const result: AliasSaveResult = { kind: "saved", id };
			seenSaves.set(requestId, result);
			return Promise.resolve(result);
		},
		removeAlias: (id, requestId) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const first = seenRemoves.get(requestId);
			if (first !== undefined) return Promise.resolve(first);
			const row = rows.find((r) => r.id === id);
			if (row === undefined) return Promise.resolve({ kind: "gone", message: ALIAS_GONE_WORDS });
			rows = rows.filter((r) => r.id !== id);
			archived.push(row);
			const result: AliasRemoveResult = { kind: "removed" };
			seenRemoves.set(requestId, result);
			return Promise.resolve(result);
		},
		archivedAliases: () => archived,
	};
}
