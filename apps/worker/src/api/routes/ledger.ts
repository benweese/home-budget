/**
 * The Lynx Ledger's own routes, for anyone signed in (Member and Admin): its snapshot and its writes (add, edit, the
 * Private box, Remove, and the Undo of each), and, for the Admin alone, unlock and lock again of one line (MR-140; the
 * `requireAdmin("unlock")` guard comes first, so a Member is refused before anything is read). Core decides every one
 * (`ledgerUnlockCheck`, `ledgerRelockCheck`, `ledgerAddCheck`, `ledgerEditCheck`,
 * `ledgerPrivateCheck`, `ledgerRemoveCheck`) on the viewer's own masked snapshot, so the words, the limits and the lock rules are
 * the mock's; `ledger-writes.ts` persists only a plan that passed. A check that doesn't pass is 200 data (`ok: false`) and
 * writes nothing. Every write is idempotent on its `requestId`.
 */

import {
	BORROW_NOTE,
	isIsoDate,
	parseIsoDate,
	planBorrow,
	canUndo,
	HOUSEHOLD,
	ledgerSearch,
	searchLedger,
	ledgerAddCheck,
	ledgerEditCheck,
	ledgerPrivateCheck,
	ledgerRelockCheck,
	ledgerRemoveCheck,
	ledgerUnlockCheck,
	ledgerReorderCheck,
	LINE_NOTE_WORDS,
	type LineNoteAnswer,
	lineNoteDecision,
	occurrenceEditCheck,
	occurrenceRestoreCheck,
	occurrenceSkipCheck,
	LEDGER_AUDIT_NOTES,
	LEDGER_ORDER_WORDS,
	LEDGER_UNDONE_MESSAGE,
	NOT_THERE,
	OCCURRENCE_GONE,
	type LedgerAddResult,
	type LedgerEditPlan,
	type LedgerEditResult,
	type LedgerLockResult,
	type LedgerRemoveResult,
} from "@home-budget/core";
import {
	borrowCommitBodySchema,
	borrowCommitResultSchema,
	type BorrowCommitResult,
	ledgerAddAnswerSchema,
	ledgerAddBodySchema,
	ledgerChangeUndoAnswerSchema,
	ledgerEditAnswerSchema,
	ledgerEditBodySchema,
	ledgerLockAnswerSchema,
	ledgerPrivateBodySchema,
	ledgerRemoveAnswerSchema,
	ledgerReorderAnswerSchema,
	ledgerReorderBodySchema,
	lineNoteAnswerSchema,
	lineNoteBodySchema,
	ledgerSnapshotSchema,
	occurrenceAnswerSchema,
	occurrenceEditBodySchema,
	occurrenceRefBodySchema,
	bulkFixAnswerSchema,
	bulkFixBodySchema,
	bulkUndoAnswerSchema,
	bulkUndoBodySchema,
	ledgerFindQuerySchema,
	ledgerFoundSchema,
	ledgerSearchAnswerSchema,
	ledgerSearchQuerySchema,
	undoBodySchema,
	undoResultSchema,
	type LedgerAddAnswer,
	type LedgerEditAnswer,
	type LedgerLockAnswer,
	type LedgerRemoveAnswer,
	type LedgerReorderAnswer,
	type OccurrenceAnswer,
	type UndoResult,
} from "@home-budget/core/wire";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import * as t from "../../db/schema.ts";
import type { Db } from "../../db/index.ts";
import { requireAdmin } from "../auth.ts";
import type { AppEnv, Clock, Viewer } from "../env.ts";
import type { Household } from "../load.ts";
import { privacyFor } from "../privacy.ts";
import { ApiError, errorBody } from "../errors.ts";
import { changedSinceAdd } from "../item-writes.ts";
import {
	auditCountOf,
	envelopeAuditName,
	loadEntry,
	newestOccurrenceChange,
	notYours,
	persistAdd,
	persistChange,
	persistLock,
	persistOccurrence,
	persistRemove,
	persistReorder,
	persistUndoAdd,
	persistUserNote,
	replayLedger,
	undoIdFor,
	undoLedgerChange,
	usedElsewhere,
} from "../ledger-writes.ts";
import { bulkFix, bulkUndo, hiddenFrom } from "../ledger-bulk.ts";
import { dateParam, emptyQuery, idParam, validate } from "../schemas.ts";
import { ledgerSnapshotOf, partnerSnapshotOf } from "../snapshots.ts";
import { entryIdFor } from "../writes.ts";
import { readInput, smallBody } from "./pages.ts";

/** A press of Fix them names up to 100 lines (an id and a version each): about 13 KB, so it gets a larger limit than a small write. */
const bigBody = bodyLimit({
	maxSize: 64 * 1024,
	onError: (c) => c.json(errorBody("payload_too_large", "That request is too large."), 413),
});

const USED = new ApiError(409, "conflict", "That request id was already used. Make a new request.");
const CHANGED = new ApiError(
	409,
	"conflict",
	"That transaction changed while you were saving. Reload the page.",
);
const LEDGER_ORDER_STALE = LEDGER_ORDER_WORDS.stale;
const NOT_AVAILABLE = "That envelope isn't available. Reload the page.";
const IN_PRIVATE_ENVELOPE = "That one is in someone else's private envelope. Only they can change it.";
const TOO_LARGE = "That number is too large to work with. Check it, or ask the admin to add it.";

/**
 * One write of a planned date: a retry of the same press gets the first answer; core checks on the viewer's own snapshot; a plan that
 * passed is persisted, and a lost race (another change for the date landed first) is "gone" in words, never an error.
 */
export async function occurrenceWrite(
	db: Db,
	viewer: Viewer,
	clock: Clock,
	requestId: string,
	kind: "edit" | "skip" | "restore",
	ref: { readonly itemId: string; readonly scheduled: string },
	check: (snapshot: ReturnType<typeof ledgerSnapshotOf>, now: Date) => ReturnType<typeof occurrenceSkipCheck>,
	/** Who the change is recorded as, when it is not the viewer whose snapshot is checked (a forwarded bill: the reserved email person). */
	actor: Viewer = viewer,
): Promise<OccurrenceAnswer> {
	const replay = () =>
		replayLedger(db, requestId, `occurrence-${kind}`, actor, clock, occurrenceAnswerSchema);
	const first = await replay();
	if (first !== undefined) return first;
	if (await usedElsewhere(db, requestId)) throw USED;
	const input = await readInput(db, clock, viewer);
	const checked = check(ledgerSnapshotOf(input), clock.now);
	if (!checked.ok) return checked;
	const { plan } = checked;
	const answer: OccurrenceAnswer = { ok: true, kind: plan.kind, confirmation: plan.confirmation };
	const newest = await newestOccurrenceChange(db, ref.itemId, ref.scheduled);
	const done = await persistOccurrence(db, { requestId, viewer: actor, clock, plan, newest, answer }).catch(
		async (error: unknown) => {
			// The same request id arriving twice at once: the second insert is refused, and it gets the first's answer.
			if ((await replay()) !== undefined) return true;
			throw error;
		},
	);
	if (!done) {
		const raced = await replay();
		if (raced !== undefined) return raced;
		return { ok: false, kind: "gone", message: OCCURRENCE_GONE };
	}
	return (await replay()) ?? answer;
}

type FieldProblems = Extract<LedgerEditResult, { readonly kind: "fields" }>;

/** One problem on one field, in the shape core's own field problems have. */
const oneProblem = (
	field: "amount" | "envelope",
	message: string,
	verb: "added" | "saved",
): FieldProblems => ({
	ok: false,
	kind: "fields",
	problems: [{ field, message }],
	firstField: field,
	summary: `Nothing was ${verb}. Fix the 1 marked field and try again.`,
});

/** Core's rules run on numbers a request chose: one too big to add exactly (a RangeError) is words, never a 500. */
function safely<R>(run: () => R, tooLarge: R): R {
	try {
		return run();
	} catch (error) {
		if (error instanceof RangeError) return tooLarge;
		throw error;
	}
}

/** The entry changed between the read core checked and the row about to be written. */
const changedSinceRead = (
	household: Household,
	row: { readonly id: string; readonly updatedAt: string },
): boolean => household.entries.find((e) => e.id === row.id)?.updatedAt !== row.updatedAt;

/** The entry sits in another person's private envelope (or its note names that envelope's tag): what the page shows of it is masked. */
const inPrivateEnvelope = (
	privacy: ReturnType<typeof privacyFor>,
	entry: {
		readonly row: { readonly note: string };
		readonly parts: readonly { readonly envelopeId: string }[];
	},
): boolean =>
	entry.parts.some((p) => privacy.hides(p.envelopeId)) || privacy.note(entry.row.note) !== entry.row.note;

/** Every envelope a write names must be a real, live one: a hidden envelope's `private-N` id (or anything else) is not. */
const unknownEnvelope = (
	household: Household,
	parts: readonly { readonly envelopeId: string }[],
): boolean => {
	const known = new Set(household.envelopes.map((e) => e.id));
	return !parts.every((p) => known.has(p.envelopeId));
};

/** The Lynx Ledger's snapshot and writes for anyone signed in; unlock, bulk fix and Plan a borrow are the Admin's. */
export const ledgerRoutes = new Hono<AppEnv>()
	.get("/snapshot/ledger", validate("query", emptyQuery), async (c) => {
		const input = await readInput(c.get("db"), c.get("clock"), c.get("viewer"), { withAdded: true });
		// Checked on the way out: the page parses the same schema.
		return c.json(ledgerSnapshotSchema.parse(ledgerSnapshotOf(input)));
	})

	// Add a transaction (charge or income). Who made it comes from the session; whose it is may be picked, and core checks it.
	.post("/ledger/transactions", smallBody, validate("json", ledgerAddBodySchema), async (c) => {
		const { requestId, envelopeId, ...rest } = c.req.valid("json");
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		const first = await replayLedger(db, requestId, "add", viewer, clock, ledgerAddAnswerSchema);
		if (first !== undefined) return c.json(first);
		if (await usedElsewhere(db, requestId)) throw USED;

		const input = await readInput(db, clock, viewer);
		const snapshot = ledgerSnapshotOf(input);
		const tooLarge: LedgerAddResult = {
			ok: false,
			problems: [{ field: "amount", message: TOO_LARGE }],
			firstField: "amount",
			summary: "Nothing was added. Fix the 1 marked field and try again.",
		};
		const result = safely(
			() =>
				ledgerAddCheck(snapshot, { ...rest, ...(envelopeId === undefined ? {} : { envelopeId }) }, clock.now),
			tooLarge,
		);
		if (!result.ok) return c.json(result);
		const { entry } = result.plan;
		const owners = new Set([HOUSEHOLD, ...input.household.people.map((p) => p.id)]);
		if (unknownEnvelope(input.household, entry.parts) || !owners.has(entry.ownerId)) {
			const problem = oneProblem("envelope", NOT_AVAILABLE, "added");
			return c.json({
				ok: false as const,
				problems: problem.problems,
				firstField: problem.firstField,
				summary: problem.summary,
			});
		}
		const entryId = entryIdFor(requestId);
		const answer: LedgerAddAnswer = { ...result, entryId };
		try {
			await persistAdd(db, {
				requestId,
				viewer,
				clock,
				entry: { ...entry },
				answer,
			});
		} catch (error) {
			// The same request id arriving twice at once: the second insert is refused, and it gets the first's answer.
			const raced = await replayLedger(db, requestId, "add", viewer, clock, ledgerAddAnswerSchema);
			if (raced !== undefined) return c.json(raced);
			throw error;
		}
		return c.json(answer);
	})

	// Plan a borrow, the commit (MR-285): the Admin only. The plan is worked out again here, on the Worker's own rows, and a
	// blocked one is refused (an answer, nothing written); a warning goes through only when the form said it was seen. What is
	// written is one planned entry through the Ledger's add: money in on the day, saved as a Mortgage borrow, owned by the
	// household, with an audit line, so Undo (`undo-add`) takes it back like any added line.
	.post(
		"/ledger/borrow",
		requireAdmin("movements"),
		smallBody,
		validate("json", borrowCommitBodySchema),
		async (c) => {
			const { requestId, date, cents, acknowledged } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const first = await replayLedger(db, requestId, "borrow", viewer, clock, borrowCommitResultSchema);
			if (first !== undefined) return c.json(first);
			if (await usedElsewhere(db, requestId)) throw USED;

			const input = await readInput(db, clock, viewer);
			const partner = partnerSnapshotOf(input, { masked: false, whole: true });
			const day = isIsoDate(date) ? parseIsoDate(date) : clock.today;
			const plan = planBorrow(partner.ledger, clock.today, partner.cushionCents, {
				date: day,
				cents: isIsoDate(date) ? cents : 0,
			});
			if (plan.status === "blocked" || (plan.status === "warn" && !acknowledged)) {
				return c.json<BorrowCommitResult>({ kind: "refused", plan });
			}
			const entryId = entryIdFor(requestId);
			const answer: BorrowCommitResult & { readonly entryId: string } = { kind: "saved", entryId, plan };
			try {
				await persistAdd(db, {
					requestId,
					kind: "borrow",
					viewer,
					clock,
					words: "Planned a mortgage borrow on the Money movements page.",
					entry: {
						date: day,
						amountCents: cents,
						note: BORROW_NOTE,
						status: "planned",
						ownerId: HOUSEHOLD,
						parts: [],
						movementKind: "mortgage borrow",
					},
					answer,
				});
			} catch (error) {
				const raced = await replayLedger(db, requestId, "borrow", viewer, clock, borrowCommitResultSchema);
				if (raced !== undefined) return c.json(raced);
				throw error;
			}
			return c.json(answer);
		},
	)

	// Edit an open transaction.
	.patch(
		"/ledger/transactions/:id",
		smallBody,
		validate("param", idParam),
		validate("json", ledgerEditBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, envelopeId, ...rest } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const first = await replayLedger(db, requestId, "edit", viewer, clock, ledgerEditAnswerSchema);
			if (first !== undefined) return c.json(first);
			if (await usedElsewhere(db, requestId)) throw USED;

			const input = await readInput(db, clock, viewer);
			const snapshot = ledgerSnapshotOf(input);
			const tooLarge = oneProblem("amount", TOO_LARGE, "saved");
			const checked = safely<LedgerEditResult>(
				() =>
					ledgerEditCheck(
						snapshot,
						{ entryId: id, ...rest, ...(envelopeId === undefined ? {} : { envelopeId }) },
						clock.now,
					),
				tooLarge,
			);
			if (!checked.ok) return c.json(checked);
			return c.json(
				await saveChange(db, viewer, clock, {
					kind: "edit",
					id,
					requestId,
					plan: checked.plan,
					household: input.household,
				}),
			);
		},
	)

	// The Private box, and the note on a locked transaction that needed one.
	.patch(
		"/ledger/transactions/:id/private",
		smallBody,
		validate("param", idParam),
		validate("json", ledgerPrivateBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, note, envelopeId, private: ticked } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const first = await replayLedger(db, requestId, "private", viewer, clock, ledgerEditAnswerSchema);
			if (first !== undefined) return c.json(first);
			if (await usedElsewhere(db, requestId)) throw USED;

			const input = await readInput(db, clock, viewer);
			const checked = ledgerPrivateCheck(
				ledgerSnapshotOf(input),
				{
					entryId: id,
					private: ticked,
					...(note === undefined ? {} : { note }),
					...(envelopeId === undefined ? {} : { envelopeId }),
				},
				clock.now,
			);
			if (!checked.ok) return c.json(checked);
			return c.json(
				await saveChange(db, viewer, clock, {
					kind: "private",
					id,
					requestId,
					plan: checked.plan,
					household: input.household,
				}),
			);
		},
	)

	// Remove: a real delete of a Planned or Charged transaction the bank hasn't confirmed.
	.post(
		"/ledger/transactions/:id/remove",
		smallBody,
		validate("param", idParam),
		validate("json", undoBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const first = await replayLedger(db, requestId, "remove", viewer, clock, ledgerRemoveAnswerSchema);
			if (first !== undefined) return c.json(first);
			if (await usedElsewhere(db, requestId)) throw USED;

			const input = await readInput(db, clock, viewer);
			const checked: LedgerRemoveResult = ledgerRemoveCheck(ledgerSnapshotOf(input), id);
			if (!checked.ok) return c.json(checked);
			const before = await loadEntry(db, id);
			if (before === undefined || before.row.archivedAt !== null) {
				return c.json({ ok: false as const, message: NOT_THERE });
			}
			if (changedSinceRead(input.household, before.row)) throw CHANGED;
			if (inPrivateEnvelope(privacyFor(input.household, viewer), before)) {
				return c.json({ ok: false as const, message: IN_PRIVATE_ENVELOPE });
			}
			const answer: LedgerRemoveAnswer = { ok: true, plan: checked.plan, undoId: undoIdFor(requestId) };
			const done = await persistRemove(db, {
				requestId,
				viewer,
				clock,
				before,
				undone: checked.plan.undone,
				answer,
				undoId: answer.undoId,
				auditBefore: await auditCountOf(db, id),
			});
			if (!done) {
				const raced = await replayLedger(db, requestId, "remove", viewer, clock, ledgerRemoveAnswerSchema);
				if (raced !== undefined) return c.json(raced);
				throw CHANGED;
			}
			return c.json(answer);
		},
	)

	// Unlock one locked line, and lock one unlocked line again (MR-140): the Admin only, and only the lock changes.
	.post(
		"/entries/:id/unlock",
		requireAdmin("unlock"),
		smallBody,
		validate("param", idParam),
		validate("json", undoBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId } = c.req.valid("json");
			return c.json(await changeLock(c.get("db"), c.get("viewer"), c.get("clock"), "unlock", id, requestId));
		},
	)
	.post(
		"/entries/:id/relock",
		requireAdmin("unlock"),
		smallBody,
		validate("param", idParam),
		validate("json", undoBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId } = c.req.valid("json");
			return c.json(await changeLock(c.get("db"), c.get("viewer"), c.get("clock"), "relock", id, requestId));
		},
	)

	// Find and fix (MR-180), the Admin only. The search reads every line the Admin may see (the snapshot's window doesn't apply);
	// another person's Private line, or one in her private envelope, is left out, not masked.
	.get("/ledger/search", requireAdmin("bulkFix"), validate("query", ledgerSearchQuerySchema), async (c) => {
		const query = c.req.valid("query");
		const input = await readInput(c.get("db"), c.get("clock"), c.get("viewer"));
		const privacy = privacyFor(input.household, c.get("viewer"));
		const snapshot = ledgerSnapshotOf(input, { whole: true });
		const extras = input.household.entries.map((e) => ({
			id: e.id,
			merchant: e.merchant,
			updatedAt: e.updatedAt,
			...(hiddenFrom(privacy, e) ? { hidden: true as const } : {}),
		}));
		return c.json(ledgerSearchAnswerSchema.parse(ledgerSearch(snapshot, extras, query, c.get("clock").now)));
	})

	// Search the Ledger (MR-196 to MR-199), Admin and Member. The same core `searchLedger` the demo runs, over every line the viewer may
	// see (the snapshot's window doesn't apply). The snapshot is already masked for the viewer; a line the viewer may not read is
	// also marked `hidden`, so the bank's name for it is never matched. Nothing is written.
	.get("/ledger/find", validate("query", ledgerFindQuerySchema), async (c) => {
		const query = c.req.valid("query");
		const input = await readInput(c.get("db"), c.get("clock"), c.get("viewer"));
		const privacy = privacyFor(input.household, c.get("viewer"));
		const snapshot = ledgerSnapshotOf(input, { whole: true });
		const extras = input.household.entries.map((e) => ({
			id: e.id,
			merchant: e.merchant,
			...(hiddenFrom(privacy, e) ? { hidden: true as const } : {}),
		}));
		return c.json(ledgerFoundSchema.parse(searchLedger(snapshot, query, c.get("clock").now, extras)));
	})

	// Put many lines in one envelope with one press: each line goes through the single-line fix (MR-141); a line that changed
	// since it was listed is skipped and counted. Idempotent on `requestId`.
	.post(
		"/ledger/bulk-fix",
		requireAdmin("bulkFix"),
		bigBody,
		validate("json", bulkFixBodySchema),
		async (c) => {
			const body = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const first = await replayLedger(db, body.requestId, "bulk-fix", viewer, clock, bulkFixAnswerSchema);
			if (first !== undefined) return c.json(first);
			if (await usedElsewhere(db, body.requestId)) throw USED;
			const input = await readInput(db, clock, viewer);
			try {
				const answer = await bulkFix(db, {
					viewer,
					clock,
					body,
					snapshot: ledgerSnapshotOf(input, { whole: true }),
					household: input.household,
					privacy: privacyFor(input.household, viewer),
				});
				return c.json(bulkFixAnswerSchema.parse(answer));
			} catch (error) {
				// The same press arriving twice at once: the first one's answer is the answer.
				const raced = await replayLedger(db, body.requestId, "bulk-fix", viewer, clock, bulkFixAnswerSchema);
				if (raced !== undefined) return c.json(raced);
				throw error;
			}
		},
	)

	// Undo the whole batch: each line's own Undo, right after (the same limits as a single Undo).
	.post(
		"/ledger/bulk-fix/undo",
		requireAdmin("bulkFix"),
		smallBody,
		validate("json", bulkUndoBodySchema),
		async (c) => {
			const { requestId, batchId } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const first = await replayLedger(db, requestId, "bulk-undo", viewer, clock, bulkUndoAnswerSchema);
			if (first !== undefined) return c.json(first);
			if (await usedElsewhere(db, requestId)) throw USED;
			return c.json(bulkUndoAnswerSchema.parse(await bulkUndo(db, { viewer, clock, requestId, batchId })));
		},
	)

	// Undo of a transaction just added: the same rule as Partner's Undo (who, and untouched), but it deletes for good.
	.post(
		"/ledger/transactions/:id/undo-add",
		smallBody,
		validate("param", idParam),
		validate("json", undoBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const first = await replayLedger(db, requestId, "undo-add", viewer, clock, undoResultSchema);
			if (first !== undefined) return c.json(first);
			if (await usedElsewhere(db, requestId)) throw USED;
			const found = await loadEntry(db, id);
			const row = found?.row;
			const refuse = (verdict: Extract<ReturnType<typeof canUndo>, { ok: false }>): UndoResult => ({
				kind: "refused",
				reason: verdict.reason,
				message: verdict.message,
			});
			// Someone else's Private transaction reads as "not yours" to everyone, the admin too.
			if (row !== undefined && row.privateBy !== null && row.privateBy !== viewer.id) {
				return c.json(refuse(notYours()));
			}
			// A transaction deleted for good leaves its audit line: that is how "already undone" is told from "never there".
			const deletedBy =
				row === undefined
					? await db
							.select({ actorId: t.auditLog.actorId, at: t.auditLog.at })
							.from(t.auditLog)
							.where(
								and(
									eq(t.auditLog.tableName, "entries"),
									eq(t.auditLog.recordId, id),
									eq(t.auditLog.action, "delete"),
								),
							)
							.get()
					: undefined;
			const verdict = canUndo(
				row === undefined
					? deletedBy === undefined
						? undefined
						: {
								id,
								source: "typed",
								status: "charged",
								confirmed: false,
								createdBy: deletedBy.actorId,
								createdAt: deletedBy.at,
								updatedAt: deletedBy.at,
								archived: true,
							}
					: {
							id: row.id,
							source: row.source,
							status: row.status,
							confirmed: row.confirmed,
							createdBy: row.createdBy,
							createdAt: row.createdAt,
							updatedAt: row.updatedAt,
							archived: row.archivedAt !== null,
							changedSince: await changedSinceAdd(db, id),
						},
				viewer,
			);
			if (!verdict.ok) return c.json(refuse(verdict));
			if (row === undefined) {
				return c.json<UndoResult>({
					kind: "refused",
					reason: "not-found",
					message: "That entry isn't there. Reload the page.",
				});
			}
			const answer: UndoResult = {
				kind: "undone",
				entryId: id,
				movedBack: false,
				message: LEDGER_UNDONE_MESSAGE,
			};
			const done = await persistUndoAdd(db, { requestId, viewer, clock, row, answer });
			if (done) return c.json(answer);
			const raced = await replayLedger(db, requestId, "undo-add", viewer, clock, undoResultSchema);
			if (raced !== undefined) return c.json(raced);
			return c.json<UndoResult>({
				kind: "refused",
				reason: "changed",
				message: "This one changed while you were undoing it. Reload the page.",
			});
		},
	)

	// Put a day's lines in the household's own order (MR-155): display only, so open to both roles, and nothing about a line's
	// money, day or lock is read or written. Core checks it on the viewer's own snapshot (a day that changed since the page drew
	// it is "stale", a line the viewer can't move must stay put); this only persists a plan that passed.
	.post(
		"/ledger/days/:date/order",
		smallBody,
		validate("param", dateParam),
		validate("json", ledgerReorderBodySchema),
		async (c) => {
			const { date } = c.req.valid("param");
			const { requestId, expected, order } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const first = await replayLedger(db, requestId, "reorder", viewer, clock, ledgerReorderAnswerSchema);
			if (first !== undefined) return c.json(first);
			if (await usedElsewhere(db, requestId)) throw USED;

			const input = await readInput(db, clock, viewer);
			const checked = ledgerReorderCheck(
				ledgerSnapshotOf(input),
				{ day: date, expected, ...(order === undefined ? {} : { order }) },
				clock.now,
			);
			if (!checked.ok) return c.json<LedgerReorderAnswer>(checked);
			const { plan } = checked;
			const held = new Map(input.household.entries.map((e) => [e.id, e]));
			const answer: LedgerReorderAnswer = {
				ok: true,
				day: plan.day,
				usual: plan.usual,
				confirmation: plan.confirmation,
			};
			const done = await persistReorder(db, {
				requestId,
				viewer,
				clock,
				day: plan.day,
				lines: plan.places.map((p) => {
					const row = held.get(p.entryId);
					// Core planned these from this same read, so a line it names is always here.
					if (row === undefined) throw new Error("A planned line is not in the household's entries.");
					return { entryId: p.entryId, was: row.sortOrder ?? null, date: row.date, sortOrder: p.sortOrder };
				}),
				answer,
			}).catch(async (error: unknown) => {
				// The same request id arriving twice at once: the second insert is refused, and it gets the first's answer.
				if (
					(await replayLedger(db, requestId, "reorder", viewer, clock, ledgerReorderAnswerSchema)) !==
					undefined
				) {
					return true;
				}
				throw error;
			});
			if (!done) {
				// The same request id landing twice at once: the loser gets the winner's answer, not "stale". Only when nothing of
				// the kind was stored is it a lost race with another save.
				const first = await replayLedger(db, requestId, "reorder", viewer, clock, ledgerReorderAnswerSchema);
				if (first !== undefined) return c.json(first);
				return c.json<LedgerReorderAnswer>({
					ok: false,
					kind: "stale",
					message: LEDGER_ORDER_STALE,
				});
			}
			return c.json(
				(await replayLedger(db, requestId, "reorder", viewer, clock, ledgerReorderAnswerSchema)) ?? answer,
			);
		},
	)

	// A note a person writes about any line (MR-270): open to both roles, on a line of any status (a bank line, a Venmo line and a
	// locked one included), and it writes the one note column only: the line's name, amount, day, envelope and lock are never read as
	// something to change. Core checks the words; a line private to someone else is refused, since its note could never be read by them.
	.post(
		"/ledger/transactions/:id/note",
		smallBody,
		validate("param", idParam),
		validate("json", lineNoteBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, note: typed } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const first = await replayLedger(db, requestId, "note", viewer, clock, lineNoteAnswerSchema);
			if (first !== undefined) return c.json(first);
			if (await usedElsewhere(db, requestId)) throw USED;
			const before = await loadEntry(db, id);
			if (before === undefined || before.row.archivedAt !== null) {
				return c.json<LineNoteAnswer>({ ok: false, message: LINE_NOTE_WORDS.notThere });
			}
			const input = await readInput(db, clock, viewer);
			const privacy = privacyFor(input.household, viewer);
			if (privacy.entryHidden(id) || before.parts.some((p) => privacy.hides(p.envelopeId))) {
				return c.json<LineNoteAnswer>({ ok: false, message: LINE_NOTE_WORDS.privateLine });
			}
			const kept = before.row.userNote ?? "";
			const decided = lineNoteDecision(typed, kept);
			if (!decided.ok) return c.json<LineNoteAnswer>(decided);
			if (decided.repeat) {
				return c.json<LineNoteAnswer>({
					ok: true,
					note: decided.note,
					repeat: true,
					message: decided.message,
				});
			}
			const answer: LineNoteAnswer = {
				ok: true,
				note: decided.note,
				repeat: false,
				message: decided.message,
			};
			const done = await persistUserNote(db, {
				requestId,
				viewer,
				clock,
				entryId: id,
				was: kept,
				note: decided.note,
				answer,
			}).catch(async (error: unknown) => {
				// The same request id arriving twice at once: the second insert is refused and it gets the first's answer.
				if ((await replayLedger(db, requestId, "note", viewer, clock, lineNoteAnswerSchema)) !== undefined)
					return true;
				throw error;
			});
			if (!done) {
				const raced = await replayLedger(db, requestId, "note", viewer, clock, lineNoteAnswerSchema);
				if (raced !== undefined) return c.json(raced);
				throw CHANGED;
			}
			return c.json(
				(await replayLedger(db, requestId, "note", viewer, clock, lineNoteAnswerSchema)) ?? answer,
			);
		},
	)
	// Edit this one, Skip this one and Put it back (MR-251 to MR-253): one planned date of a recurring item, never the item. Open to both
	// roles (the Ledger's own edit rules). Core checks it on the viewer's own snapshot; this persists a plan that passed.
	.post("/ledger/occurrences/edit", smallBody, validate("json", occurrenceEditBodySchema), (c) => {
		const { requestId, ...asked } = c.req.valid("json");
		return occurrenceWrite(
			c.get("db"),
			c.get("viewer"),
			c.get("clock"),
			requestId,
			"edit",
			asked,
			(snapshot, now) => occurrenceEditCheck(snapshot, asked, now),
		).then((answer) => c.json(answer));
	})
	.post("/ledger/occurrences/skip", smallBody, validate("json", occurrenceRefBodySchema), (c) => {
		const { requestId, ...ref } = c.req.valid("json");
		return occurrenceWrite(
			c.get("db"),
			c.get("viewer"),
			c.get("clock"),
			requestId,
			"skip",
			ref,
			(snapshot, now) => occurrenceSkipCheck(snapshot, ref, now),
		).then((answer) => c.json(answer));
	})
	.post("/ledger/occurrences/restore", smallBody, validate("json", occurrenceRefBodySchema), (c) => {
		const { requestId, ...ref } = c.req.valid("json");
		return occurrenceWrite(
			c.get("db"),
			c.get("viewer"),
			c.get("clock"),
			requestId,
			"restore",
			ref,
			(snapshot, now) => occurrenceRestoreCheck(snapshot, ref, now),
		).then((answer) => c.json(answer));
	})

	// Undo of an edit, a Private change or a remove, right after it, by the person who made it.
	.post(
		"/ledger/undo/:id",
		smallBody,
		validate("param", idParam),
		validate("json", undoBodySchema),
		async (c) => {
			const { id: undoId } = c.req.valid("param");
			const { requestId } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const first = await replayLedger(db, requestId, "undo", viewer, clock, ledgerChangeUndoAnswerSchema);
			if (first !== undefined) return c.json(first);
			if (await usedElsewhere(db, requestId)) throw USED;
			return c.json(await undoLedgerChange(db, { undoId, requestId, viewer, clock }));
		},
	);

/**
 * What a save changed on a locked line (MR-141): when the line was locked and its envelope or its note is not what it was, the
 * audit line's states (the envelope's tag before and after, and that the note changed, never what it said). None when it is not
 * a locked line or neither changed (a Private tick keeps its own words).
 */
function lockedFix(
	household: Household,
	before: {
		readonly row: { readonly confirmed: boolean; readonly note: string };
		readonly parts: readonly { readonly envelopeId: string }[];
	},
	write: LedgerEditPlan["write"],
):
	| { readonly before: Readonly<Record<string, string>>; readonly after: Readonly<Record<string, string>> }
	| undefined {
	// Confirmed means Posted (the database holds the two together), so this is the locked state.
	if (!before.row.confirmed) return undefined;
	const was = envelopeAuditName(household, before.parts);
	const now = envelopeAuditName(household, write.parts);
	const noteChanged = write.note !== before.row.note;
	if (was === now && !noteChanged) return undefined;
	return { before: { envelope: was }, after: { envelope: now, note: noteChanged ? "changed" : "same" } };
}

/**
 * Saves a passed edit or Private check: the same write either way. The page only knows an opaque id for another person's private
 * envelope, and a note that names its tag reads `#private`, so a write that would carry either back would corrupt the stored
 * row: such a transaction is refused for anyone but the envelope's creator.
 */
async function saveChange(
	db: Db,
	viewer: Viewer,
	clock: Clock,
	args: {
		readonly kind: "edit" | "private";
		readonly id: string;
		readonly requestId: string;
		readonly plan: LedgerEditPlan;
		readonly household: Household;
	},
): Promise<LedgerEditAnswer> {
	const { kind, id, requestId, plan, household } = args;
	const before = await loadEntry(db, id);
	if (before === undefined || before.row.archivedAt !== null) {
		return { ok: false, kind: "refused", message: NOT_THERE };
	}
	// The check ran on the rows read at the start: it holds only while the entry is still as it was then (someone may have ticked
	// Private, edited it, or reconcile confirmed it since).
	if (changedSinceRead(household, before.row)) throw CHANGED;
	const privacy = privacyFor(household, viewer);
	if (inPrivateEnvelope(privacy, before)) return { ok: false, kind: "refused", message: IN_PRIVATE_ENVELOPE };
	const parts = plan.write.parts;
	if (unknownEnvelope(household, parts)) return oneProblem("envelope", NOT_AVAILABLE, "saved");
	const undoId = undoIdFor(requestId);
	const answer: LedgerEditAnswer = { ok: true, plan, undoId };
	const fixed = lockedFix(household, before, plan.write);
	const done = await persistChange(db, {
		requestId,
		viewer,
		clock,
		before,
		write: { ...plan.write, parts },
		// "Fixed" is the admin's own words (MR-141): a member's note on a line that needed one (MR-116) keeps the plain words,
		// and still carries the before and after states below.
		auditWords:
			fixed !== undefined && viewer.role === "admin"
				? LEDGER_AUDIT_NOTES.fix
				: kind === "edit"
					? LEDGER_AUDIT_NOTES.edit
					: LEDGER_AUDIT_NOTES.private,
		...(fixed === undefined ? {} : { auditStates: fixed }),
		undone: plan.undone,
		answer,
		kind,
		undoId,
		auditBefore: await auditCountOf(db, id),
	});
	if (done) return answer;
	// The same request arriving twice at once gets the first answer; anything else changed first.
	const raced = await replayLedger(db, requestId, kind, viewer, clock, ledgerEditAnswerSchema);
	if (raced !== undefined) return raced;
	throw CHANGED;
}

/**
 * An unlock or a lock again. Core checks it on the Admin's own snapshot (a locked line, an unlocked one, a line that is there),
 * then the line is read again: gone or archived is an answer, one that changed since the check is a 409, and one in someone
 * else's private envelope is refused as everywhere else. A repeat of the same request id gets the first answer and writes once.
 */
async function changeLock(
	db: Db,
	viewer: Viewer,
	clock: Clock,
	kind: "unlock" | "relock",
	id: string,
	requestId: string,
): Promise<LedgerLockAnswer> {
	const first = await replayLedger(db, requestId, kind, viewer, clock, ledgerLockAnswerSchema);
	if (first !== undefined) return first;
	if (await usedElsewhere(db, requestId)) throw USED;
	const input = await readInput(db, clock, viewer);
	const snapshot = ledgerSnapshotOf(input);
	const checked: LedgerLockResult =
		kind === "unlock" ? ledgerUnlockCheck(snapshot, id) : ledgerRelockCheck(snapshot, id);
	if (!checked.ok) return checked;
	const before = await loadEntry(db, id);
	if (before === undefined || before.row.archivedAt !== null) return { ok: false, message: NOT_THERE };
	if (changedSinceRead(input.household, before.row)) throw CHANGED;
	if (inPrivateEnvelope(privacyFor(input.household, viewer), before)) {
		return { ok: false, message: IN_PRIVATE_ENVELOPE };
	}
	const answer: LedgerLockAnswer = { ok: true, plan: checked.plan };
	const done = await persistLock(db, { requestId, viewer, clock, before, kind, answer });
	if (done) return answer;
	const raced = await replayLedger(db, requestId, kind, viewer, clock, ledgerLockAnswerSchema);
	if (raced !== undefined) return raced;
	throw CHANGED;
}
