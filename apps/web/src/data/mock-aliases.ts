/**
 * The mock of the Aliases page's table (dev and tests only: nothing here is real, and nothing is stored anywhere but memory).
 * It answers what the Worker answers: a save is checked again by core's `aliasFormCheck` on the mock's own rows (a form that
 * isn't good comes back `refused` with core's words), a row that isn't there comes back `gone`, and a removal archives the row
 * (it leaves the list and stops matching; nothing is deleted). The same request id answers the same way and writes once. The
 * snapshot's recent lines, movements and choices stay as seeded; the table starts as `?aliases=list|empty|problems` says.
 * A Member's calls reject 403, like every admin-only call.
 */

import {
	ALIAS_APPLY_CAP,
	aliasApplyPlan,
	aliasApplyResultWords,
	cleanupWizardSnapshot,
	envelopeNameFor,
	wizardWindow,
	aliasFormCheck,
	aliasMergeApplyPlan,
	aliasMergeCheck,
	type AliasApplyEntry,
	type AliasApplyPlan,
	type AliasRecord,
	type AliasesSnapshot,
	type CleanupWizardSnapshot,
} from "@home-budget/core";
import {
	ALIAS_GONE_WORDS,
	type AliasApplyPreviewBody,
	type AliasCleanupBody,
	type AliasCleanupResult,
	type AliasNames,
	type AliasApplyPreviewResult,
	type AliasMergeBody,
	type AliasMergePreviewBody,
	type AliasMergePreviewResult,
	type AliasMergeResult,
	type AliasRemoveResult,
	type AliasSaveBody,
	type AliasSaveResult,
} from "@home-budget/core/wire";
import {
	ALIAS_APPLY_TODAY,
	aliasApplyEntries,
	aliasVaryingStores,
	aliasesSnapshot,
	cleanupMortgageWords,
	cleanupWizardAccounts,
	cleanupWizardLines,
	envelopes,
	type AliasesScenario,
	type CleanupScenario,
} from "@home-budget/mocks";
import { DataSourceError, type Role } from "./data-source.ts";
import { mockCleanupProposal } from "./mock-alias-cleanup.ts";

/** What the mock data source uses for the Aliases table, cleanup wizard and name suggestions. */
export interface MockAliases {
	/** The names the Ledger suggests from (both roles): the admin also gets each Match; a Member never gets an alias on the admin's private envelope. */
	aliasNames(): Promise<AliasNames>;
	aliasesSnapshot(): Promise<AliasesSnapshot>;
	/** The merchant cleanup wizard's steps (MR-228), read from the table as it is now, so a saved alias takes its name off the list. */
	cleanupWizard(): Promise<CleanupWizardSnapshot>;
	saveAlias(body: AliasSaveBody): Promise<AliasSaveResult>;
	removeAlias(id: string, requestId: string): Promise<AliasRemoveResult>;
	/** The question before a save: how many earlier entries the alias would change (nothing is written). */
	previewAliasApply(body: AliasApplyPreviewBody): Promise<AliasApplyPreviewResult>;
	/** Merges the picked aliases into one name (MR-175), the same way the Worker does; the rows the kept words catch are archived. */
	mergeAliases(body: AliasMergeBody): Promise<AliasMergeResult>;
	/** The question before a merge: how many earlier entries the merged rows would change (nothing is written). */
	previewAliasMerge(body: AliasMergePreviewBody): Promise<AliasMergePreviewResult>;
	/** One batch of Bob's proposals (canned; nothing is applied: that is {@link mergeAliases} and {@link saveAlias}). */
	proposeAliasCleanup(body: AliasCleanupBody): Promise<AliasCleanupResult>;
	/** The aliases that were removed (archived), oldest first, for tests to look at. */
	archivedAliases(): readonly AliasRecord[];
	/** The earlier entries as they are now (an apply changes them), for tests to look at. */
	aliasEntries(): readonly AliasApplyEntry[];
	/** For tests: someone changes this entry after the question was asked, so an apply skips it and says so. */
	changeAliasEntryMeanwhile(id: string): void;
}

/** The moment the demo's question is asked at (the demo's own now). */
const DEMO_ASKED_AT = "2026-12-03T15:00:00.000Z";

/** Who the demo's admin is: the one person whose private envelopes the admin may see. */
const VIEWER_ID = "gomez";

const NOT_FOR_YOU = "Only the admin can use the Aliases page.";

/** Builds the mock alias store for one viewer, seeded by the `?aliases=` switch. */
export function createMockAliases(
	role: Role,
	start: AliasesScenario | undefined,
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	fail: () => Promise<never> | undefined,
	/** Which names the cleanup wizard starts with (`?cleanup=list|one|empty|elsewhere`); none = several. */
	cleanup?: CleanupScenario,
): MockAliases {
	const seed = aliasesSnapshot(start ?? "list");
	let rows: readonly AliasRecord[] = seed.aliases;
	const archived: AliasRecord[] = [];
	let entries: readonly AliasApplyEntry[] = aliasApplyEntries();
	/** Entries someone changed after the question: an apply leaves them alone. */
	const changedMeanwhile = new Set<string>();
	/** Answers by request id, kept only for a press that wrote (a refusal or a "gone" can be pressed again with the same id). */
	const seenSaves = new Map<string, AliasSaveResult>();
	const seenRemoves = new Map<string, AliasRemoveResult>();
	let made = 0;
	const guard = (): Promise<never> | undefined =>
		role === "admin" ? fail() : Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
	// What each store's amounts did follows the table: a new alias for a store brings its numbers, a removed one takes them away (MR-211).
	const read = (): AliasesSnapshot => ({ ...seed, aliases: rows, varying: aliasVaryingStores(rows) });
	const planFor = (
		before: AliasRecord | undefined,
		request: Omit<AliasRecord, "id">,
		again: boolean,
		cap: number,
	) =>
		aliasApplyPlan({
			snapshot: read(),
			...(before === undefined ? {} : { before }),
			after: {
				id: before?.id ?? "draft",
				match: request.match,
				merchant: request.merchant,
				...(request.envelopeId === undefined ? {} : { envelopeId: request.envelopeId }),
				...(request.owner === undefined ? {} : { owner: request.owner }),
				...(request.cardPayment === undefined ? {} : { cardPayment: request.cardPayment }),
				notes: request.notes,
			},
			today: ALIAS_APPLY_TODAY,
			envelopes,
			entries,
			again,
			cap,
		});
	/** Applies the plan for the saved row to the entries, skipping any that changed meanwhile. */
	const applyTo = (before: AliasRecord | undefined, row: AliasRecord, expected: number) =>
		applyPlan(planFor(before, row, true, Number.MAX_SAFE_INTEGER), expected);
	const applyPlan = (plan: AliasApplyPlan, expected: number) => {
		// Cut to the window the question showed first, then drop what changed meanwhile (as the Worker does).
		const window = plan.changes.slice(0, expected);
		const chosen = window.filter((c) => !changedMeanwhile.has(c.entryId));
		const byId = new Map(chosen.map((c) => [c.entryId, c]));
		entries = entries.map((entry) => {
			const change = byId.get(entry.id);
			if (change === undefined) return entry;
			return {
				...entry,
				...(change.merchant === undefined ? {} : { merchant: change.merchant }),
				...(change.owner === undefined ? {} : { owner: change.owner }),
				...(change.envelopeId === undefined
					? {}
					: {
							parts:
								change.envelopeId === null
									? []
									: [{ envelopeId: change.envelopeId, cents: -entry.amountCents }],
						}),
			};
		});
		const skipped = Math.max(0, expected - chosen.length);
		const rest = plan.changes.length - window.length;
		return {
			applied: chosen.length,
			skipped,
			rest,
			words: aliasApplyResultWords(chosen.length, skipped, rest),
		};
	};

	const mergePlanFor = (body: AliasMergePreviewBody | AliasMergeBody) =>
		aliasMergeCheck(read(), {
			ids: body.ids,
			keepId: body.keepId,
			merchant: body.merchant,
			envelopeId: body.envelopeId ?? "",
			owner: body.owner ?? "",
			removeCovered: body.removeCovered,
		});
	const seenMerges = new Map<string, AliasMergeResult>();

	return {
		aliasNames: () => {
			const hidden = new Set(envelopes.filter((e) => e.private && role !== "admin").map((e) => e.id));
			return (
				fail() ??
				Promise.resolve({
					names: rows
						.filter((a) => a.envelopeId === undefined || !hidden.has(a.envelopeId))
						.map((a) => ({ name: a.merchant, ...(role === "admin" ? { match: a.match } : {}) })),
				})
			);
		},
		aliasesSnapshot: () => guard() ?? Promise.resolve(read()),
		cleanupWizard: () => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const window = wizardWindow(cleanupWizardLines(cleanup ?? "list"), ALIAS_APPLY_TODAY);
			return Promise.resolve(
				cleanupWizardSnapshot({
					snapshot: read(),
					lines: window.lines,
					read: { since: window.since, truncated: window.truncated },
					accounts: cleanupWizardAccounts(),
					mortgageWords: cleanupMortgageWords(),
					// Only another person's private envelope is hidden, as in the API: the admin's own is theirs to see.
					hiddenEnvelopeIds: new Set(
						envelopes.filter((e) => envelopeNameFor(e, VIEWER_ID) === undefined).map((e) => e.id),
					),
				}),
			);
		},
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
			const before = rows.find((r) => r.id === given);
			// "Yes": the entries the question named, minus any that changed since, in the same step as the save.
			const applied = request.apply === undefined ? undefined : applyTo(before, row, request.apply.count);
			rows = given === undefined ? [...rows, row] : rows.map((r) => (r.id === given ? row : r));
			const result: AliasSaveResult = {
				kind: "saved",
				id,
				...(applied === undefined ? {} : { applied }),
			};
			seenSaves.set(requestId, result);
			return Promise.resolve(result);
		},
		previewAliasApply: (body) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			if (body.id !== undefined && !rows.some((r) => r.id === body.id)) {
				return Promise.resolve({ kind: "gone", message: ALIAS_GONE_WORDS });
			}
			const checked = aliasFormCheck(read(), {
				...(body.id === undefined ? {} : { id: body.id }),
				match: body.match,
				merchant: body.merchant,
				envelopeId: body.envelopeId ?? "",
				owner: body.owner ?? "",
				cardPayment: body.cardPayment,
				notes: body.notes,
			});
			if (!checked.ok) {
				return Promise.resolve({ kind: "refused", errors: checked.errors, first: checked.first });
			}
			const before = rows.find((r) => r.id === body.id);
			const plan = planFor(
				before,
				{ ...checked.request, notes: checked.request.notes },
				body.again === true,
				ALIAS_APPLY_CAP,
			);
			changedMeanwhile.clear();
			return Promise.resolve({
				kind: "preview",
				asOf: DEMO_ASKED_AT,
				count: plan.count,
				total: plan.total,
				rest: plan.rest,
				question: plan.question,
				sample: plan.sample,
				sampleMore: plan.sampleMore,
				heldWords: plan.heldWords,
				capWords: plan.capWords,
			});
		},
		previewAliasMerge: (body) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			if (body.ids.some((id) => !rows.some((r) => r.id === id))) {
				return Promise.resolve({ kind: "gone", message: ALIAS_GONE_WORDS });
			}
			const checked = mergePlanFor(body);
			if (!checked.ok) {
				return Promise.resolve({ kind: "refused", errors: checked.errors, first: checked.first });
			}
			const plan = aliasMergeApplyPlan({
				snapshot: read(),
				plan: checked.plan,
				today: ALIAS_APPLY_TODAY,
				envelopes,
				entries,
				cap: ALIAS_APPLY_CAP,
				...(body.again === true ? { again: true } : {}),
			});
			changedMeanwhile.clear();
			return Promise.resolve({
				kind: "preview",
				asOf: DEMO_ASKED_AT,
				count: plan.count,
				total: plan.total,
				rest: plan.rest,
				question: plan.question,
				sample: plan.sample,
				sampleMore: plan.sampleMore,
				heldWords: plan.heldWords,
				capWords: plan.capWords,
			});
		},
		mergeAliases: (body) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const first = seenMerges.get(body.requestId);
			if (first !== undefined) return Promise.resolve(first);
			if (body.ids.some((id) => !rows.some((r) => r.id === id))) {
				return Promise.resolve({ kind: "gone", message: ALIAS_GONE_WORDS });
			}
			const checked = mergePlanFor(body);
			if (!checked.ok) {
				return Promise.resolve({ kind: "refused", errors: checked.errors, first: checked.first });
			}
			const { plan } = checked;
			// "Yes": the entries the question named, read on the table as the merge leaves it, in the same step as the merge.
			const applied =
				body.apply === undefined
					? undefined
					: applyPlan(
							aliasMergeApplyPlan({
								snapshot: read(),
								plan,
								today: ALIAS_APPLY_TODAY,
								envelopes,
								entries,
								again: true,
								cap: Number.MAX_SAFE_INTEGER,
							}),
							body.apply.count,
						);
			for (const id of plan.removedIds) {
				const row = rows.find((r) => r.id === id);
				if (row !== undefined) archived.push(row);
			}
			rows = rows.flatMap((r) =>
				plan.removedIds.includes(r.id) ? [] : [plan.survivors.find((s) => s.id === r.id) ?? r],
			);
			const result: AliasMergeResult = {
				kind: "merged",
				id: plan.kept.id,
				removed: plan.removedIds.length,
				changed: plan.changed,
				...(applied === undefined ? {} : { applied }),
			};
			seenMerges.set(body.requestId, result);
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
		proposeAliasCleanup: (body) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			return Promise.resolve(mockCleanupProposal(read(), body));
		},
		archivedAliases: () => archived,
		aliasEntries: () => entries,
		changeAliasEntryMeanwhile: (id) => {
			changedMeanwhile.add(id);
		},
	};
}
