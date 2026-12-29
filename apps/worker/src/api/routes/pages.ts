/**
 * What the two pages read and write, for anyone signed in (Member and Admin): the snapshots, and the few writes the
 * pages need (Add it, Add a charge, a Needs-a-note save, a move between envelopes). Every write re-checks with core on
 * fresh rows; the Worker persists only what core's plan says (`writes.ts`). Settings, Reconcile, recurring items,
 * aliases and the rest are Admin-only (`admin.ts`).
 */

import {
	canUndo,
	dashboardAddCharge,
	entriesAllowedFor,
	partnerAdd,
	partnerMove,
	partnerSaveNote,
	type PartnerAddResult,
	type SpendRequest,
} from "@home-budget/core";
import type { DashboardLayoutResult, PartnerAddAnswer } from "@home-budget/core/wire";
import {
	entryRequestSchema,
	moveBodySchema,
	moveResultSchema,
	noteBodySchema,
	partnerAddAnswerSchema,
	partnerAddResultSchema,
	partnerSnapshotSchema,
	dashboardLayoutBodySchema,
	dashboardSnapshotSchema,
	undoBodySchema,
	undoResultSchema,
	type UndoResult,
} from "@home-budget/core/wire";
import { eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Db } from "../../db/index.ts";
import * as t from "../../db/schema.ts";
import type { AppEnv, Clock, Viewer } from "../env.ts";
import { ApiError, errorBody } from "../errors.ts";
import { addedSince, loadChangedEntryIds } from "../added.ts";
import { closeUsedUpEnvelopes } from "../envelope-writes.ts";
import { changedSinceAdd, persistUndo, pullMoveOf, replayByRequest } from "../item-writes.ts";
import { notYours } from "../ledger-writes.ts";
import { loadHousehold } from "../load.ts";
import { loadJobHealth, loadReconcileLists } from "../reconcile-data.ts";
import { emptyQuery, idParam, validate } from "../schemas.ts";
import { dashboardSnapshotOf, partnerSnapshotOf, type SnapshotInput } from "../snapshots.ts";
import { settingsOn } from "../views.ts";
import {
	entryIdFor,
	moveIdFor,
	persistAdd,
	persistMove,
	persistNote,
	planProblems,
	replayOf,
	usedByOtherRoute,
} from "../writes.ts";

/** The body of Add it or Add a charge, as the route validated it. */
export type EntryRequest = z.output<typeof entryRequestSchema>;

/** Everything a snapshot needs, read fresh. */
export async function readInput(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	options: { readonly withAdded?: boolean } = {},
): Promise<SnapshotInput> {
	const [household, jobHealth, changedEntryIds] = await Promise.all([
		loadHousehold(db),
		loadJobHealth(db),
		options.withAdded === true ? loadChangedEntryIds(db, addedSince(clock.now)) : undefined,
	]);
	return {
		household,
		clock,
		viewer,
		settings: settingsOn(household, clock),
		jobHealth,
		...(changedEntryIds === undefined ? {} : { changedEntryIds }),
	};
}

/**
 * Add it's answer as the page gets it: a write names the entry it made (`entry-<requestId>`, also for a repeat). Checked on the
 * way out against the schema the page parses with, so a bad one is a server error here, never a broken page there.
 */
const withEntryId = (result: PartnerAddResult, entryId: string): PartnerAddAnswer =>
	partnerAddAnswerSchema.parse(result.kind === "write" ? { ...result, entryId } : result);

const USED = new ApiError(409, "conflict", "That request id was already used. Make a new request.");
const NOT_AVAILABLE = ["That isn't available right now. Reload the page."];
const TOO_LARGE = ["That number is too large to work with. Check it, or ask the admin to add it."];

/**
 * Core's rules run on numbers a request chose. Whatever they refuse comes back as words; a number too big to add
 * exactly (a RangeError) is words too, never a 500.
 */
export function safely<R extends { readonly kind: string }>(
	run: () => R,
): R | { kind: "problem"; problems: string[] } {
	try {
		return run();
	} catch (error) {
		if (error instanceof RangeError) return { kind: "problem", problems: TOO_LARGE };
		throw error;
	}
}

/** A write's body is a few fields: anything past 16 KB is refused before it is read (413, in the one error shape). */
const BODY_LIMIT_BYTES = 16 * 1024;
/** Refuses (413) a request body over the size any form here needs, before it is parsed. */
export const smallBody = bodyLimit({
	maxSize: BODY_LIMIT_BYTES,
	onError: (c) => c.json(errorBody("payload_too_large", "That request is too large."), 413),
});

/**
 * Add it and Add a charge as ONE function, so the route and Bob's confirm run the same code: the same checks on fresh rows, the same
 * audit line, the same idempotency on the request id (a repeat gets the first answer; the same id used by another route is a 409).
 */
export async function addEntryFor(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	body: EntryRequest,
): Promise<PartnerAddAnswer | PartnerAddResult> {
	const id = entryIdFor(body.requestId);
	const first = await replayOf(db, "entries", id, viewer, partnerAddResultSchema);
	if (first !== undefined) return withEntryId(first, id);
	if (await usedByOtherRoute(db, "envelope_moves", moveIdFor(body.requestId))) throw USED;

	const input = await readInput(db, clock, viewer);
	const { requestId, ...request } = body;
	const result: PartnerAddResult = safely(() =>
		request.kind === "charge"
			? dashboardAddCharge(dashboardSnapshotOf(input), spendOf(request), clock.now)
			: partnerAdd(
					partnerSnapshotOf(input),
					{ ...spendOf(request), ...(request.pull === undefined ? {} : { pull: request.pull }) },
					clock.now,
				),
	);
	if (result.kind !== "write") return result;
	const problems = planProblems(input.household, result.plan);
	if (problems.length > 0) return { kind: "problem" as const, problems };
	try {
		await persistAdd(db, { requestId, viewer, clock, plan: result.plan, answer: result });
	} catch (error) {
		// The same request id arriving twice at once: the second insert is refused, and it gets the first's answer.
		const raced = await replayOf(db, "entries", id, viewer, partnerAddResultSchema);
		if (raced !== undefined) return withEntryId(raced, id);
		throw error;
	}
	// A charge may use an envelope up: it closes by itself now, not on the next change made on the Envelopes page.
	await closeUsedUpEnvelopes(db, clock);
	return withEntryId(result, id);
}

/**
 * Undo after Add it: archives the entry (and the move a pull made) while it is unlocked and untouched, for the person who added it
 * or the admin. A refusal is data in words, and writes nothing. Idempotent on the request id. The route and Bob's confirm both run it.
 */
export async function undoEntryFor(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	id: string,
	requestId: string,
): Promise<UndoResult> {
	const first = await replayByRequest(db, id, requestId, viewer, undoResultSchema);
	if (first !== undefined) return first;
	const refuse = (
		reason: Extract<UndoResult, { kind: "refused" }>["reason"],
		message: string,
	): UndoResult => ({
		kind: "refused",
		reason,
		message,
	});
	const row = await db.select().from(t.entries).where(eq(t.entries.id, id)).get();
	// Someone else's Private transaction reads as "not yours" to everyone, the admin too (only they can take it back).
	if (row !== undefined && row.privateBy !== null && row.privateBy !== viewer.id) {
		const stranger = notYours();
		return refuse(stranger.reason, stranger.message);
	}
	const verdict = canUndo(
		row === undefined
			? undefined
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
	if (!verdict.ok || row === undefined) {
		const reason = verdict.ok ? "not-found" : verdict.reason;
		return refuse(reason, verdict.ok ? "That entry isn't there. Reload the page." : verdict.message);
	}
	const moveId = await pullMoveOf(db, id);
	const movedBack = moveId !== undefined;
	const answer: UndoResult = {
		kind: "undone",
		entryId: id,
		movedBack,
		message: movedBack
			? "Undone. The entry and the move between envelopes are archived, not deleted."
			: "Undone. The entry is archived, not deleted.",
	};
	const done = await persistUndo(db, {
		entryId: id,
		updatedAt: row.updatedAt,
		requestId,
		viewer,
		clock,
		moveId,
		answer,
	});
	if (done) return answer;
	// Lost a race: the same request arriving twice at once gets the first answer; anything else changed first.
	const raced = await replayByRequest(db, id, requestId, viewer, undoResultSchema);
	if (raced !== undefined) return raced;
	return refuse("changed", "This one changed while you were undoing it. Reload the page.");
}

/** The "Can I spend this?" and dashboard pages: their snapshots and writes, for anyone signed in. */
export const pageRoutes = new Hono<AppEnv>()
	.get("/snapshot/partner", validate("query", emptyQuery), async (c) => {
		const input = await readInput(c.get("db"), c.get("clock"), c.get("viewer"), { withAdded: true });
		// Checked on the way out: the page parses the same schema, so what leaves is what it accepts.
		return c.json(partnerSnapshotSchema.parse(partnerSnapshotOf(input)));
	})

	.get("/snapshot/dashboard", validate("query", emptyQuery), async (c) => {
		const input = await readInput(c.get("db"), c.get("clock"), c.get("viewer"), { withAdded: true });
		// The To do card's "items need you" (MR-475): the Reconcile page's own lists, counted here so the dashboard doesn't
		// read every run the page shows. The admin's only.
		const lists =
			input.viewer.role === "admin"
				? await loadReconcileLists(c.get("db"), input.household, input.clock, input.settings)
				: undefined;
		const needs = lists === undefined ? 0 : lists.didntPost.length + lists.dropAsks.length;
		return c.json(
			dashboardSnapshotSchema.parse({
				...dashboardSnapshotOf(input),
				...(needs === 0 ? {} : { reconcileNeeds: needs }),
			}),
		);
	})

	// The viewer's own layout of the dashboard for one screen (MR-120): a whole replacement of that screen's list, so repeating
	// it writes the same thing, and the other screen's list is untouched (SQLite's JSON functions set or remove one key in one
	// statement, so two devices saving the two screens at once can't overwrite each other). Only the viewer's own row is
	// touched (the id comes from who is signed in, never the body), and `null` puts the app's own layout back. It holds no
	// money, so it leaves no audit line.
	.put("/dashboard/layout", smallBody, validate("json", dashboardLayoutBodySchema), async (c) => {
		const { mode, entries } = c.req.valid("json");
		// A card the viewer's role may not have (an admin-only widget, for a Member) is never stored for them.
		if (entries !== null && !entriesAllowedFor(c.get("viewer").role, entries)) {
			throw new ApiError(400, "invalid_request", "That card isn't one you can have on your dashboard.");
		}
		const result: DashboardLayoutResult = { kind: "saved", mode, entries };
		const column = t.people.dashboardLayout;
		// A column that is empty, isn't JSON or isn't an object starts over as an empty object.
		const base = sql`CASE WHEN json_valid(${column}) THEN CASE WHEN json_type(${column}) = 'object' THEN ${column} ELSE '{}' END ELSE '{}' END`;
		const path = `$.${mode}`;
		const next =
			entries === null
				? sql`json_remove(${base}, ${path})`
				: sql`json_set(${base}, ${path}, json(${JSON.stringify(entries)}))`;
		await c
			.get("db")
			.update(t.people)
			// Saving either screen retires the older single order (migration 0007): it only ever seeded a screen nobody had
			// customized, and "Back to the usual layout" has to be able to get rid of it.
			.set({ dashboardLayout: sql`nullif(${next}, '{}')`, dashboardOrder: null })
			.where(eq(t.people.id, c.get("viewer").id));
		return c.json(result);
	})

	// Add it (`kind: "add"`) and Add a charge (`kind: "charge"`). Idempotent on `requestId`: the repeat gets the
	// first answer and writes nothing. The owner and `created_by` are never read from the body (the schema is strict).
	.post("/entries", smallBody, validate("json", entryRequestSchema), async (c) => {
		return c.json(await addEntryFor(c.get("db"), c.get("clock"), c.get("viewer"), c.req.valid("json")));
	})

	// Needs a note: only the note changes. The note core builds is re-made from the real (unmasked) row so another
	// person's private tag in it is kept, and what comes back is masked for this viewer.
	.patch(
		"/entries/:id/note",
		smallBody,
		validate("param", idParam),
		validate("json", noteBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const body = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const input = await readInput(db, clock, viewer);
			const request = { entryId: id, ...body };
			const seen = safely(() => partnerSaveNote(partnerSnapshotOf(input), request, clock.now));
			if (seen.kind !== "saved") return c.json(seen);
			const entry = input.household.entries.find((e) => e.id === id);
			if (entry === undefined) return c.json({ kind: "problem" as const, problems: NOT_AVAILABLE });
			// What is stored comes from the unmasked rows, so another person's private tag already in the note is kept.
			// The ANSWER is always the viewer's own (masked) run, exactly as Add it answers from its masked run: nothing
			// the viewer typed is checked against, or shown from, the rows she can't see (no way to probe for a private tag).
			const real = safely(() =>
				partnerSaveNote(partnerSnapshotOf(input, { masked: false }), request, clock.now),
			);
			const kept = await persistNote(db, {
				entryId: id,
				viewer,
				clock,
				oldNote: entry.note,
				amountCents: entry.amountCents,
				newNote: real.kind === "saved" ? real.note : seen.note,
			});
			if (!kept) {
				throw new ApiError(409, "conflict", "That payment changed while you were saving. Reload the page.");
			}
			return c.json(seen);
		},
	)

	// Undo after Add it: archives the entry (and the move a pull made) while it is unlocked and untouched, for the person
	// who added it or the admin. A refusal is 200 data in words (like a `problem`), and writes nothing. Idempotent on the
	// request id: a repeat gets the first answer.
	.post(
		"/entries/:id/undo",
		smallBody,
		validate("param", idParam),
		validate("json", undoBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId } = c.req.valid("json");
			return c.json(await undoEntryFor(c.get("db"), c.get("clock"), c.get("viewer"), id, requestId));
		},
	)

	// A plain move between two weekly envelopes this week (a pull rides along with Add it instead).
	.post("/envelope-moves", smallBody, validate("json", moveBodySchema), async (c) => {
		const { requestId, ...request } = c.req.valid("json");
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		const id = moveIdFor(requestId);
		const first = await replayOf(db, "envelope_moves", id, viewer, moveResultSchema);
		if (first !== undefined) return c.json(first);
		if (await usedByOtherRoute(db, "entries", entryIdFor(requestId))) throw USED;

		const input = await readInput(db, clock, viewer);
		const result = safely(() => partnerMove(partnerSnapshotOf(input), request, clock.now));
		if (result.kind !== "write") return c.json(result);
		const known = new Set(input.household.envelopes.map((e) => e.id));
		if (!known.has(result.move.from) || !known.has(result.move.to)) {
			return c.json({ kind: "problem" as const, problems: NOT_AVAILABLE });
		}
		try {
			await persistMove(db, { requestId, viewer, clock, move: result.move, answer: result });
		} catch (error) {
			const raced = await replayOf(db, "envelope_moves", id, viewer, moveResultSchema);
			if (raced !== undefined) return c.json(raced);
			throw error;
		}
		return c.json(result);
	});

/** The spend request core reads: the body's amount, note, day and envelope (no `kind`, no request id). */
function spendOf(request: {
	readonly amountCents: number;
	readonly note: string;
	readonly date: string;
	readonly envelopeId?: string;
	readonly noTax?: boolean;
	readonly placeId?: string;
}): SpendRequest {
	const { amountCents, note, date, envelopeId, noTax, placeId } = request;
	return {
		amountCents,
		note,
		date,
		...(envelopeId === undefined ? {} : { envelopeId }),
		...(noTax === true ? { noTax } : {}),
		...(placeId === undefined ? {} : { placeId }),
	};
}
