/**
 * The Envelopes page's own routes: its snapshot for anyone signed in, its save, close and reopen for anyone signed in too, Member
 * and Admin alike (MR-132), and a fund's money (back from savings, a check back, a correction and its Undo) for the Admin alone
 * (`requireAdmin("fundMoney")`, before the body is read; MR-135, MR-138). There is no approval step; what is locked is decided on
 * the Worker's own rows in `target`: a weekly envelope and an archived one for everyone, and another person's private envelope
 * for everyone (an opaque id is `gone`: nobody but the maker reads or changes a private envelope, the Admin included).
 * Core decides every one (`envelopeFormCheck`, `reopenCheck`) on the Worker's own rows, so the words and the limits are the
 * mock's; `envelope-writes.ts` persists only what passed. A check that doesn't pass is 200 data (`refused`, `blocked`, `stale`,
 * `gone`) and writes nothing. Every write is idempotent on its `requestId`, writes an audit line (who did it: the signed-in person,
 * never a role) and refuses a save made from an older version of the envelope. Every read cuts another person's private envelope
 * to an opaque row (`privacyFor`), and its name, tag and id never leave (`privacy.ts`).
 */

import {
	amountText,
	envelopeFormCheck,
	envelopeSummary,
	fundEntryAmount,
	fundCorrectionCheck,
	fundCorrectionDone,
	fundEntryNote,
	fundGoalCheck,
	fundGoalDone,
	fundGoalText,
	fundLeftText,
	fundMoneyCheck,
	isArchived,
	isEnvelopeLocked,
	newTypedEntry,
	reopenCheck,
	WEEKLY_LOCKED,
	type EnvelopeRecord,
} from "@home-budget/core";
import {
	ENVELOPE_ARCHIVED_WORDS,
	ENVELOPE_GONE_WORDS,
	ENVELOPE_STALE_WORDS,
	FUND_CORRECTION_GONE_WORDS,
	FUND_CORRECTION_ONLY_WORDS,
	FUND_GOAL_ONLY_WORDS,
	FUND_ONLY_WORDS,
	envelopeChangeBodySchema,
	envelopeChangeResultSchema,
	envelopeSaveBodySchema,
	envelopeSaveResultSchema,
	envelopesSnapshotSchema,
	fundGoalBodySchema,
	fundGoalResultSchema,
	fundCorrectionBodySchema,
	fundCorrectionResultSchema,
	fundCorrectionUndoBodySchema,
	fundCorrectionUndoResultSchema,
	fundMoneyBodySchema,
	fundMoneyResultSchema,
	type EnvelopeChangeResult,
	type EnvelopeSaveResult,
	type FundGoalBody,
	type FundGoalResult,
	type FundCorrectionBody,
	type FundCorrectionResult,
	type FundCorrectionUndoBody,
	type FundCorrectionUndoResult,
	type FundMoneyBody,
	type FundMoneyResult,
} from "@home-budget/core/wire";
import { Hono } from "hono";
import type { Db } from "../../db/index.ts";
import { requireAdmin } from "../auth.ts";
import type { AppEnv, Clock, Viewer } from "../env.ts";
import { envelopesSnapshotFrom, loadEnvelopeVersions, takenTags } from "../envelopes-data.ts";
import {
	closeChange,
	goalChange,
	closeUsedUpEnvelopes,
	envelopeIdFor,
	persistEnvelopeChange,
	persistNewEnvelope,
	reopenChange,
	replayEnvelope,
	updateChange,
	type EnvelopeFields,
} from "../envelope-writes.ts";
import {
	countFundCorrections,
	fundCorrectionIdFor,
	fundEntryIdFor,
	persistFundCorrection,
	persistFundCorrectionUndo,
	persistFundMoney,
	replayFundCorrectionUndo,
} from "../fund-writes.ts";
import { loadHousehold, type Household } from "../load.ts";
import { emptyQuery, fundCorrectionParam, idParam, validate } from "../schemas.ts";
import { privacyFor } from "../privacy.ts";
import { replayOf } from "../writes.ts";
import { smallBody } from "./pages.ts";

/** Everything a write checks against, read fresh. */
async function readState(db: Db, clock: Clock, viewer: Viewer) {
	const [household, versions] = await Promise.all([loadHousehold(db), loadEnvelopeVersions(db)]);
	const privacy = privacyFor(household, viewer);
	const snapshot = envelopesSnapshotFrom(household, versions, clock, viewer);
	return { household, versions, privacy, snapshot };
}

type State = Awaited<ReturnType<typeof readState>>;

/**
 * The envelope a request names, as this viewer may change it: `gone` when there is none, `blocked` when it is a weekly one or an
 * archived one (closed, and its closing week has passed: MR-136), and `stale` when the history has
 * moved on since `version` (left out for a write that only adds an entry). Otherwise its record and version.
 */
function target(
	state: State,
	clock: Clock,
	id: string,
	version: number | undefined,
):
	| { readonly kind: "ok"; readonly record: EnvelopeRecord }
	| { readonly kind: "gone" | "stale" | "blocked"; readonly message: string } {
	const raw = state.household.envelopes.find((e) => e.id === id);
	// Another person's private envelope is `gone` to a Member whatever its state: its archived words would say it exists.
	if (raw === undefined || state.privacy.hides(id)) return { kind: "gone", message: ENVELOPE_GONE_WORDS };
	if (isArchived(raw, clock.today)) return { kind: "blocked", message: ENVELOPE_ARCHIVED_WORDS };
	const record = state.snapshot.envelopes.find((e) => e.id === id);
	if (record === undefined) return { kind: "gone", message: ENVELOPE_GONE_WORDS };
	if (isEnvelopeLocked(record)) return { kind: "blocked", message: WEEKLY_LOCKED };
	if (version !== undefined && (state.versions.get(id) ?? 0) !== version) {
		return { kind: "stale", message: ENVELOPE_STALE_WORDS };
	}
	return { kind: "ok", record };
}

const fieldsOfRequest = (r: {
	name: string;
	kind: EnvelopeFields["kind"];
	start: EnvelopeFields["customStart"];
	end: EnvelopeFields["customEnd"];
	cents: number;
	private: boolean;
}): EnvelopeFields => ({
	name: r.name,
	kind: r.kind,
	customStart: r.start,
	customEnd: r.end,
	customCents: r.cents,
	private: r.private,
});

const fieldsOfEnvelope = (household: Household, id: string): EnvelopeFields | undefined => {
	const e = household.envelopes.find((x) => x.id === id);
	if (e === undefined || e.cadence.kind !== "custom") return undefined;
	return {
		name: e.name,
		kind: e.kind,
		customStart: e.cadence.start,
		customEnd: e.cadence.end,
		customCents: e.cadence.cents,
		private: e.private,
	};
};

/** The Envelopes page: either person makes, changes, closes and reopens envelopes; a fund's money is the Admin's. */
export const envelopeEditorRoutes = new Hono<AppEnv>()
	// The page's data for this viewer. Checked on the way out against the wire schema the page parses.
	.get("/envelope-editor", validate("query", emptyQuery), async (c) => {
		const { snapshot } = await readState(c.get("db"), c.get("clock"), c.get("viewer"));
		return c.json(envelopesSnapshotSchema.parse(snapshot));
	})

	// Save an envelope (no `id` = a new one). Core checks the form again on the Worker's own rows, with every tag in use.
	.post("/envelope-editor", smallBody, validate("json", envelopeSaveBodySchema), async (c) => {
		const body = c.req.valid("json");
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		const request = JSON.stringify([
			body.id ?? null,
			body.version ?? null,
			body.name,
			body.tag,
			body.kind,
			body.start,
			body.end,
			body.cents,
			body.private,
		]);
		const first = await replayEnvelope(db, body.requestId, viewer, request, envelopeSaveResultSchema);
		if (first !== undefined) return c.json(first);

		const state = await readState(db, clock, viewer);
		let current: EnvelopeRecord | undefined;
		if (body.id !== undefined) {
			const found = target(state, clock, body.id, body.version ?? 0);
			if (found.kind !== "ok") {
				const answer: EnvelopeSaveResult = { kind: found.kind, message: found.message };
				return c.json(answer);
			}
			current = found.record;
		}
		const checked = envelopeFormCheck(
			{
				today: clock.today,
				taken: takenTags(state.household, state.privacy, false),
				...(current === undefined ? {} : { current }),
			},
			{
				...(body.id === undefined ? {} : { id: body.id }),
				name: body.name,
				tag: body.tag,
				kind: body.kind,
				start: body.start,
				end: body.end,
				amountText: amountText(body.cents),
				private: body.private,
			},
		);
		if (!checked.ok) {
			const refused: EnvelopeSaveResult = { kind: "refused", errors: checked.errors, first: checked.first };
			return c.json(refused);
		}
		const fields = fieldsOfRequest(checked.request);
		const write = { requestId: body.requestId, request, viewer, clock };

		if (current === undefined) {
			const id = envelopeIdFor(body.requestId);
			try {
				await persistNewEnvelope(db, {
					...write,
					fields,
					tag: checked.request.tag,
					answer: { kind: "saved", id },
				});
			} catch (error) {
				// Two copies of one press: the second insert is refused, and the first one's answer is the answer.
				const raced = await replayEnvelope(db, body.requestId, viewer, request, envelopeSaveResultSchema);
				if (raced === undefined) throw error;
				return c.json(raced);
			}
			const saved: EnvelopeSaveResult = { kind: "saved", id };
			return c.json(saved);
		}

		const before = fieldsOfEnvelope(state.household, current.id);
		if (before === undefined) {
			const answer: EnvelopeSaveResult = { kind: "blocked", message: WEEKLY_LOCKED };
			return c.json(answer);
		}
		const saved: EnvelopeSaveResult = { kind: "saved", id: current.id };
		const changed = await persistEnvelopeChange(db, {
			...write,
			id: current.id,
			version: body.version ?? 0,
			change: updateChange(before, fields),
			answer: saved,
		});
		if (changed) {
			await closeUsedUpEnvelopes(db, clock);
			return c.json(saved);
		}
		const raced = await replayEnvelope(db, body.requestId, viewer, request, envelopeSaveResultSchema);
		if (raced !== undefined) return c.json(raced);
		// Not written: it vanished, or changed between the read and the write.
		const again = target(await readState(db, clock, viewer), clock, current.id, body.version ?? 0);
		const answer: EnvelopeSaveResult =
			again.kind === "ok"
				? { kind: "stale", message: ENVELOPE_STALE_WORDS }
				: { kind: again.kind, message: again.message };
		return c.json(answer);
	})

	// Close or reopen an envelope: the same request-id and version rules as a save.
	.post(
		"/envelope-editor/:id/close",
		smallBody,
		validate("param", idParam),
		validate("json", envelopeChangeBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, version } = c.req.valid("json");
			return c.json(
				await changeEnvelope(c.get("db"), c.get("clock"), c.get("viewer"), "close", id, requestId, version),
			);
		},
	)
	.post(
		"/envelope-editor/:id/reopen",
		smallBody,
		validate("param", idParam),
		validate("json", envelopeChangeBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, version } = c.req.valid("json");
			return c.json(
				await changeEnvelope(c.get("db"), c.get("clock"), c.get("viewer"), "reopen", id, requestId, version),
			);
		},
	)

	// Set or clear a fund's goal (MR-320): both people, like any change to a fund; a write like a save, with the audit line.
	.post(
		"/envelope-editor/:id/goal",
		smallBody,
		validate("param", idParam),
		validate("json", fundGoalBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			return c.json(
				await fundGoalWrite(c.get("db"), c.get("clock"), c.get("viewer"), id, c.req.valid("json")),
			);
		},
	)

	// Put money into a fund, or give some back (a check back): a typed entry tagged to the fund (MR-135).
	.post(
		"/envelope-editor/:id/fund-money",
		requireAdmin("fundMoney"),
		smallBody,
		validate("param", idParam),
		validate("json", fundMoneyBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			return c.json(await fundMoney(c.get("db"), c.get("clock"), c.get("viewer"), id, c.req.valid("json")));
		},
	)

	// Correct what a fund has left: a dated line of its own, never a rewrite of the old ones (MR-138).
	.post(
		"/envelope-editor/:id/fund-correction",
		requireAdmin("fundMoney"),
		smallBody,
		validate("param", idParam),
		validate("json", fundCorrectionBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			return c.json(
				await fundCorrection(c.get("db"), c.get("clock"), c.get("viewer"), id, c.req.valid("json")),
			);
		},
	)

	// Undo one correction: it stops counting, and stays in the fund's history (MR-138).
	.post(
		"/envelope-editor/:id/fund-correction/:cid/undo",
		requireAdmin("fundMoney"),
		smallBody,
		validate("param", fundCorrectionParam),
		validate("json", fundCorrectionUndoBodySchema),
		async (c) => {
			const { id, cid } = c.req.valid("param");
			return c.json(
				await undoFundCorrection(c.get("db"), c.get("clock"), c.get("viewer"), id, cid, c.req.valid("json")),
			);
		},
	);

const FUND_GOAL_CHANGED_WORDS =
	"The fund was being changed at the same moment, so nothing was saved. Try again.";
const FUND_GOAL_CLOSED_WORDS = "A closed fund takes no goal. Reopen it first.";

/**
 * Sets or clears a fund's goal. Core checks the form again (`fundGoalCheck`); `envelope-writes.ts` writes the two columns and one
 * audit line (who, the old goal and the new) in one batch, while the fund's history is still as it was read. The same request id
 * answers the same and writes once; another person's repeat is a 409. A budget envelope, a savings plan and a closed fund take none.
 * The goal replaces what was there and carries no version from the page: the last save wins. The version read here only stops
 * two writes landing at the same instant from tearing (the loser is told to try again).
 */
async function fundGoalWrite(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	id: string,
	body: FundGoalBody,
): Promise<FundGoalResult> {
	const request = JSON.stringify(["goal", id, body.goal]);
	const first = await replayEnvelope(db, body.requestId, viewer, request, fundGoalResultSchema);
	if (first !== undefined) return first;
	const state = await readState(db, clock, viewer);
	const found = target(state, clock, id, undefined);
	if (found.kind !== "ok")
		return { kind: found.kind === "gone" ? "gone" : "blocked", message: found.message };
	const envelope = state.household.envelopes.find((e) => e.id === id);
	if (envelope === undefined || envelope.kind !== "fund" || envelope.plan === true) {
		return { kind: "blocked", message: FUND_GOAL_ONLY_WORDS };
	}
	if (envelope.closedOn !== undefined) return { kind: "blocked", message: FUND_GOAL_CLOSED_WORDS };
	const checked = fundGoalCheck(
		{ today: clock.today },
		{ targetText: fundGoalText(body.goal ?? undefined), dateText: body.goal?.date ?? "" },
	);
	if (!checked.ok) return { kind: "refused", errors: checked.errors, first: checked.first };
	const answer: FundGoalResult = { kind: "saved", message: fundGoalDone(checked.request) };
	const written = await persistEnvelopeChange(db, {
		requestId: body.requestId,
		request,
		viewer,
		clock,
		id,
		version: state.versions.get(id) ?? 0,
		change: goalChange(envelope.goal, checked.request.goal),
		answer,
	});
	if (written) return answer;
	const raced = await replayEnvelope(db, body.requestId, viewer, request, fundGoalResultSchema);
	return raced ?? { kind: "blocked", message: FUND_GOAL_CHANGED_WORDS };
}

const FUND_CORRECTION_CHANGED_WORDS =
	"The fund was corrected by someone else first, so nothing was written. Read its numbers again and try again.";

/**
 * Corrects what a fund has left. Core checks the form again on the fund's own numbers (`fundCorrectionCheck`: the difference is
 * worked out here, from what the fund shows now) and `fund-writes.ts` persists one dated row and its audit line. The same request
 * id answers the same and writes once; another person's repeat is a 409.
 */
async function fundCorrection(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	id: string,
	body: FundCorrectionBody,
): Promise<FundCorrectionResult> {
	const correctionId = fundCorrectionIdFor(body.requestId);
	const first = await replayOf(db, "fund_corrections", correctionId, viewer, fundCorrectionResultSchema);
	if (first !== undefined) return first;
	// Read before the numbers: a correction made in between moves the count, and this one is then not written.
	const known = await countFundCorrections(db, id);
	const state = await readState(db, clock, viewer);
	const found = target(state, clock, id, undefined);
	if (found.kind !== "ok")
		return { kind: found.kind === "gone" ? "gone" : "blocked", message: found.message };
	const envelope = state.household.envelopes.find((e) => e.id === id);
	if (envelope === undefined || envelope.cadence.kind !== "custom" || envelope.kind !== "fund") {
		return { kind: "blocked", message: FUND_CORRECTION_ONLY_WORDS };
	}
	const summary = envelopeSummary(
		envelope,
		envelope.cadence.start,
		clock.today,
		state.household.entries,
		state.household.moves.map((m) => m.move),
		state.household.envelopes,
	);
	const checked = fundCorrectionCheck(
		{
			today: clock.today,
			start: envelope.cadence.start,
			startCents: envelope.cadence.cents,
			leftCents: summary?.left ?? 0,
		},
		{ leftText: fundLeftText(body.leftCents), day: body.day, note: body.note },
	);
	if (!checked.ok) return { kind: "refused", errors: checked.errors, first: checked.first };
	const { request } = checked;
	const answer: FundCorrectionResult = {
		kind: "recorded",
		correctionId,
		message: fundCorrectionDone(request),
	};
	try {
		const written = await persistFundCorrection(db, {
			requestId: body.requestId,
			viewer,
			clock,
			fundId: id,
			request,
			answer,
			known,
		});
		if (written === undefined) return { kind: "blocked", message: FUND_CORRECTION_CHANGED_WORDS };
	} catch (error) {
		// Two copies of one press: the second insert is refused, and the first one's answer is the answer.
		const raced = await replayOf(db, "fund_corrections", correctionId, viewer, fundCorrectionResultSchema);
		if (raced === undefined) throw error;
		return raced;
	}
	return answer;
}

/** Undoes one correction of this fund. A correction that is not there, or is already undone, is `gone`. */
async function undoFundCorrection(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	id: string,
	correctionId: string,
	body: FundCorrectionUndoBody,
): Promise<FundCorrectionUndoResult> {
	const first = await replayFundCorrectionUndo(
		db,
		correctionId,
		body.requestId,
		viewer,
		fundCorrectionUndoResultSchema,
	);
	if (first !== undefined) return first;
	const state = await readState(db, clock, viewer);
	const found = target(state, clock, id, undefined);
	if (found.kind !== "ok")
		return { kind: found.kind === "gone" ? "gone" : "blocked", message: found.message };
	const envelope = state.household.envelopes.find((e) => e.id === id);
	if (envelope === undefined || envelope.kind !== "fund") {
		return { kind: "blocked", message: FUND_CORRECTION_ONLY_WORDS };
	}
	const counted = envelope.corrections?.find((c) => c.id === correctionId);
	if (counted === undefined) return { kind: "gone", message: FUND_CORRECTION_GONE_WORDS };
	const answer: FundCorrectionUndoResult = {
		kind: "undone",
		message: "The correction is undone. The fund's numbers are back as they were.",
	};
	const undone = await persistFundCorrectionUndo(db, {
		requestId: body.requestId,
		viewer,
		clock,
		correctionId,
		answer,
	});
	if (undone) return answer;
	const raced = await replayFundCorrectionUndo(
		db,
		correctionId,
		body.requestId,
		viewer,
		fundCorrectionUndoResultSchema,
	);
	return raced ?? { kind: "gone", message: FUND_CORRECTION_GONE_WORDS };
}

/**
 * Records a deposit or a check back on a fund. Core checks the form again on the fund's own numbers (`fundMoneyCheck`) and says what
 * the entry is; `fund-writes.ts` persists only that. The same request id answers the same and writes once; another person's repeat
 * is a 409. Only a fund takes it, and only a person who may change the fund (never another person's private one).
 */
async function fundMoney(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	id: string,
	body: FundMoneyBody,
): Promise<FundMoneyResult> {
	const entryId = fundEntryIdFor(body.requestId);
	const first = await replayOf(db, "entries", entryId, viewer, fundMoneyResultSchema);
	if (first !== undefined) return first;
	const state = await readState(db, clock, viewer);
	const found = target(state, clock, id, undefined);
	if (found.kind !== "ok")
		return { kind: found.kind === "gone" ? "gone" : "blocked", message: found.message };
	const envelope = state.household.envelopes.find((e) => e.id === id);
	if (envelope === undefined || envelope.cadence.kind !== "custom" || envelope.kind !== "fund") {
		return { kind: "blocked", message: FUND_ONLY_WORDS };
	}
	const summary = envelopeSummary(
		envelope,
		envelope.cadence.start,
		clock.today,
		state.household.entries,
		state.household.moves.map((m) => m.move),
		state.household.envelopes,
	);
	const checked = fundMoneyCheck(
		body.kind,
		{ today: clock.today, start: envelope.cadence.start, tallyCents: summary?.left ?? 0 },
		{ amountText: amountText(body.cents), day: body.day, note: body.note },
	);
	if (!checked.ok) return { kind: "refused", errors: checked.errors, first: checked.first };
	const { request } = checked;
	const amountCents = fundEntryAmount(request);
	const answer: FundMoneyResult = { kind: "recorded", entryId };
	try {
		await persistFundMoney(db, {
			requestId: body.requestId,
			viewer,
			clock,
			fundId: id,
			request,
			amountCents,
			note: fundEntryNote(request, envelope.tag),
			status: newTypedEntry(request.day, amountCents, clock.today).status,
			answer,
		});
	} catch (error) {
		// Two copies of one press: the second insert is refused, and the first one's answer is the answer.
		const raced = await replayOf(db, "entries", entryId, viewer, fundMoneyResultSchema);
		if (raced === undefined) throw error;
		return raced;
	}
	return answer;
}

const ALREADY_CLOSED = "It is already closed. The list has been read again.";

/** Closes or reopens one envelope (core's `reopenCheck` for a reopen); the answer is kept with the audit line so a repeat says the same. */
async function changeEnvelope(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	action: "close" | "reopen",
	id: string,
	requestId: string,
	version: number,
): Promise<EnvelopeChangeResult> {
	const request = `${action}|${id}|${String(version)}`;
	const first = await replayEnvelope(db, requestId, viewer, request, envelopeChangeResultSchema);
	if (first !== undefined) return first;
	const state = await readState(db, clock, viewer);
	const found = target(state, clock, id, version);
	if (found.kind !== "ok") return { kind: found.kind, message: found.message };
	const { record } = found;
	let change;
	if (action === "close") {
		if (record.closedOn !== null) return { kind: "blocked", message: ALREADY_CLOSED };
		change = closeChange(clock.today);
	} else {
		const allowed = reopenCheck(record, clock.today);
		if (!allowed.ok) return { kind: "blocked", message: allowed.message };
		change = reopenChange(record.closedOn ?? clock.today);
	}
	const answer: EnvelopeChangeResult = { kind: action === "close" ? "closed" : "reopened" };
	const changed = await persistEnvelopeChange(db, {
		requestId,
		request,
		viewer,
		clock,
		id,
		version,
		change,
		answer,
	});
	if (changed) {
		await closeUsedUpEnvelopes(db, clock);
		return answer;
	}
	const raced = await replayEnvelope(db, requestId, viewer, request, envelopeChangeResultSchema);
	if (raced !== undefined) return raced;
	const again = target(await readState(db, clock, viewer), clock, id, version);
	return again.kind === "ok"
		? { kind: "stale", message: ENVELOPE_STALE_WORDS }
		: { kind: again.kind, message: again.message };
}
