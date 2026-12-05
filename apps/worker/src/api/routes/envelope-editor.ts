/**
 * The Envelopes page's own routes, for anyone signed in (Member and Admin): its snapshot and its writes (save, close, reopen).
 * Core decides every one (`envelopeFormCheck`, `reopenCheck`) on the Worker's own rows, so the words and the limits are the
 * mock's; `envelope-writes.ts` persists only what passed. A check that doesn't pass is 200 data (`refused`, `blocked`, `stale`,
 * `gone`) and writes nothing. Every write is idempotent on its `requestId`, writes an audit line (who did it) and refuses a save
 * made from an older version of the envelope. Another person's private envelope is theirs alone to change: it answers
 * `blocked`, and its name, tag and id never leave (`privacy.ts`).
 */

import {
	amountText,
	envelopeFormCheck,
	hiddenEnvelopeWords,
	isEnvelopeLocked,
	reopenCheck,
	shouldAutoClose,
	WEEKLY_LOCKED,
	type EnvelopeRecord,
} from "@home-budget/core";
import {
	ENVELOPE_GONE_WORDS,
	ENVELOPE_STALE_WORDS,
	envelopeChangeBodySchema,
	envelopeChangeResultSchema,
	envelopeSaveBodySchema,
	envelopeSaveResultSchema,
	envelopesSnapshotSchema,
	type EnvelopeChangeResult,
	type EnvelopeSaveResult,
} from "@home-budget/core/wire";
import { envelopeSummary } from "@home-budget/core";
import { Hono } from "hono";
import type { Db } from "../../db/index.ts";
import type { AppEnv, Clock, Viewer } from "../env.ts";
import { envelopesSnapshotFrom, loadEnvelopeVersions, takenTags } from "../envelopes-data.ts";
import {
	closeChange,
	envelopeIdFor,
	persistAutoClose,
	persistEnvelopeChange,
	persistNewEnvelope,
	reopenChange,
	replayEnvelope,
	updateChange,
	type EnvelopeFields,
} from "../envelope-writes.ts";
import { loadHousehold, type Household } from "../load.ts";
import { privacyFor } from "../privacy.ts";
import { emptyQuery, idParam, validate } from "../schemas.ts";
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
 * The envelope a request names, as this viewer may change it: `gone` when there is none, `blocked` when it is another person's
 * private one or a weekly one, and `stale` when the history has moved on since `version`. Otherwise its record and version.
 */
function target(
	state: State,
	id: string,
	version: number,
):
	| { readonly kind: "ok"; readonly record: EnvelopeRecord }
	| { readonly kind: "gone" | "stale" | "blocked"; readonly message: string } {
	const raw = state.household.envelopes.find((e) => e.id === id);
	if (raw === undefined) return { kind: "gone", message: ENVELOPE_GONE_WORDS };
	const record = state.snapshot.envelopes.find(
		(e) => e.id === (state.privacy.hides(id) ? state.privacy.id(id) : id),
	);
	if (record === undefined) return { kind: "gone", message: ENVELOPE_GONE_WORDS };
	if (state.privacy.hides(id)) return { kind: "blocked", message: hiddenEnvelopeWords(record.madeBy) };
	if (isEnvelopeLocked(record)) return { kind: "blocked", message: WEEKLY_LOCKED };
	if ((state.versions.get(id) ?? 0) !== version) return { kind: "stale", message: ENVELOPE_STALE_WORDS };
	return { kind: "ok", record };
}

/** Closes each open custom envelope with nothing left (`shouldAutoClose`), by itself. */
async function closeUsedUp(db: Db, clock: Clock): Promise<void> {
	const household = await loadHousehold(db);
	const moves = household.moves.map((m) => m.move);
	for (const envelope of household.envelopes) {
		if (envelope.cadence.kind !== "custom") continue;
		const summary = envelopeSummary(
			envelope,
			envelope.cadence.start,
			clock.today,
			household.entries,
			moves,
			household.envelopes,
		);
		if (summary !== undefined && shouldAutoClose(envelope, summary))
			await persistAutoClose(db, envelope.id, clock);
	}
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
			const found = target(state, body.id, body.version ?? 0);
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
			await closeUsedUp(db, clock);
			return c.json(saved);
		}
		const raced = await replayEnvelope(db, body.requestId, viewer, request, envelopeSaveResultSchema);
		if (raced !== undefined) return c.json(raced);
		// Not written: it vanished, or changed between the read and the write.
		const again = target(await readState(db, clock, viewer), current.id, body.version ?? 0);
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
	);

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
	const found = target(state, id, version);
	if (found.kind !== "ok") return { kind: found.kind, message: found.message };
	const { record } = found;
	let change;
	if (action === "close") {
		if (record.closedOn !== null) return { kind: "blocked", message: ALREADY_CLOSED };
		change = closeChange(clock.today);
	} else {
		const allowed = reopenCheck(record);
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
		await closeUsedUp(db, clock);
		return answer;
	}
	const raced = await replayEnvelope(db, requestId, viewer, request, envelopeChangeResultSchema);
	if (raced !== undefined) return raced;
	const again = target(await readState(db, clock, viewer), id, version);
	return again.kind === "ok"
		? { kind: "stale", message: ENVELOPE_STALE_WORDS }
		: { kind: again.kind, message: again.message };
}
