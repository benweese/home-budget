/**
 * Held proposals (ADR 0030): what Bob suggests that WRITES, kept in `bob_proposals` until the person who asked confirms or
 * cancels it. The row's payload was made by core (`bobAct`), never by a model, and a button only ever sends the row's id, so no
 * number can change on the way. Confirm is:
 *
 *   find the row -> it must be this person's, from this channel, open and unexpired
 *   -> claim it (one conditional UPDATE open -> done: a double press or a Discord retry claims it once, the second gets the answer)
 *   -> the app's own validated write, with a request id made from the row's id (so even a crash between the claim and the answer
 *      replays harmlessly): `applyPlanProposal`, `addEntryFor` (Add a charge) or `undoEntryFor` (the entry Undo)
 *   -> keep the answer on the row, and, when it saved, hold the INVERSE as a fresh proposal: that is the Undo button.
 *
 * Every refusal is plain words. A person can't confirm another's proposal; the channel can't change (a proposal made in Discord is
 * confirmed there). The audit line of a confirm names the real person and `via`, never what was proposed.
 */

import {
	BOB_PROPOSAL_CANCELLED_WORDS,
	BOB_PROPOSAL_CHANNEL_WORDS,
	BOB_PROPOSAL_DONE_ELSEWHERE_WORDS,
	BOB_PROPOSAL_EXPIRED_WORDS,
	BOB_PROPOSAL_GONE_WORDS,
	BOB_PROPOSAL_NOT_YOURS_WORDS,
	BOB_PROPOSAL_MINUTES,
	BOB_UNDO_CHARGE_WORDS,
	BOB_UNDO_LABEL,
	bobUndoOf,
	describeProposal,
	planFor,
	type BobChannel,
	type BobDraft,
	type BobProposalChoice,
	type BobProposalPayload,
} from "@home-budget/core";
import {
	bobProposalPayloadSchema,
	bobProposalResultSchema,
	type BobProposalResult,
} from "@home-budget/core/wire";
import { eq, sql } from "drizzle-orm";
import type { Clock, Viewer } from "../api/env.ts";
import { applyPlanProposal, depositIdFor, planIdFor } from "../api/plan-writes.ts";
import { loadAllPlans } from "../api/plans-data.ts";
import { addEntryFor, undoEntryFor } from "../api/routes/pages.ts";
import { entryIdFor } from "../api/writes.ts";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";

/** The most suggestions (groups of choices) one person is offered a household day. An Undo offer doesn't count. */
export const PROPOSALS_PER_DAY = 20;
/** Said when a person has had the day's limit of proposals. */
export const PROPOSAL_LIMIT_WORDS =
	"I've suggested a lot of changes today, so I'm not making more until tomorrow. You can still make any of them on its page.";

/** An unguessable id: `bp_` and 22 URL-safe characters (128 random bits). */
export function newProposalId(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	const text = btoa(String.fromCharCode(...bytes))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replace(/=+$/, "");
	return `bp_${text}`;
}

const requestIdOf = (id: string): string => `bob-${id}`;

/** How many suggestions this person has been offered on a household day (an Undo offer is not one). */
export async function proposalsOn(db: Db, askerId: string, day: string): Promise<number> {
	const row = await db.get<{ n: number }>(
		sql`SELECT count(DISTINCT group_id) AS n FROM bob_proposals WHERE asker_id = ${askerId} AND day = ${day} AND undo_of IS NULL`,
	);
	return row.n;
}

/** The drafts to hold until the asker confirms or cancels them. */
export interface HoldInput {
	readonly askerId: string;
	readonly channel: BobChannel;
	readonly clock: Clock;
	readonly drafts: readonly BobDraft[];
	/** The proposal this one takes back. */
	readonly undoOf?: string;
}

const kindOf = (payload: BobProposalPayload): "plan" | "charge" | "undo-charge" => payload.kind;

/** Keeps drafts as open proposals of one group (one card, or several choices). Returns what the person is shown. */
export async function holdDrafts(
	db: Db,
	input: HoldInput,
): Promise<{ readonly choices: readonly BobProposalChoice[]; readonly expiresAt: string }> {
	const groupId = newProposalId();
	const created = input.clock.now;
	const expires = new Date(created.getTime() + BOB_PROPOSAL_MINUTES * 60_000);
	const rows = input.drafts.map((draft) => ({
		id: newProposalId(),
		groupId,
		askerId: input.askerId,
		channel: input.channel,
		day: input.clock.today,
		kind: kindOf(draft.payload),
		undoOf: input.undoOf ?? null,
		payload: JSON.stringify(draft.payload),
		label: draft.label,
		text: draft.text,
		createdAt: created.toISOString(),
		expiresAt: expires.toISOString(),
		status: "open" as const,
		result: null,
		decidedAt: null,
	}));
	const [first, ...rest] = rows.map((row) => db.insert(t.bobProposals).values(row));
	if (first === undefined) throw new RangeError("a proposal needs at least one draft");
	await db.batch([first, ...rest]);
	return {
		choices: rows.map((row) => ({ id: row.id, label: row.label, text: row.text })),
		expiresAt: expires.toISOString(),
	};
}

type Row = typeof t.bobProposals.$inferSelect;

const refuse = (
	result: Exclude<BobProposalResult["result"], "saved">,
	message: string,
): BobProposalResult => ({ result, message });

const find = (db: Db, id: string): Promise<Row | undefined> =>
	db.select().from(t.bobProposals).where(eq(t.bobProposals.id, id)).get();

/** Who may act on a row, and from where: undefined when fine, else the words. */
function whoProblem(row: Row, who: Viewer, channel: BobChannel): BobProposalResult | undefined {
	if (row.askerId !== who.id) return refuse("not-yours", BOB_PROPOSAL_NOT_YOURS_WORDS);
	if (row.channel !== channel) return refuse("refused", BOB_PROPOSAL_CHANNEL_WORDS);
	return undefined;
}

function storedResult(row: Row): BobProposalResult | undefined {
	if (row.result === null) return undefined;
	try {
		const parsed = bobProposalResultSchema.safeParse(JSON.parse(row.result));
		return parsed.success ? parsed.data : undefined;
	} catch {
		return undefined;
	}
}

async function expire(db: Db, id: string, at: string): Promise<void> {
	await db.run(
		sql`UPDATE bob_proposals SET status = 'expired', decided_at = ${at} WHERE id = ${id} AND status = 'open' AND expires_at <= ${at}`,
	);
}

/** What a repeat or a late press of a decided row says. */
function decidedWords(row: Row): BobProposalResult {
	if (row.status === "done") return storedResult(row) ?? refuse("refused", BOB_PROPOSAL_DONE_ELSEWHERE_WORDS);
	if (row.status === "cancelled") return refuse("cancelled", BOB_PROPOSAL_CANCELLED_WORDS);
	return refuse("expired", BOB_PROPOSAL_EXPIRED_WORDS);
}

/** The write itself, through the app's own validated path. Throws only for what throws everywhere (a database fault). */
async function write(
	db: Db,
	clock: Clock,
	who: Viewer,
	channel: BobChannel,
	row: Row,
	payload: BobProposalPayload,
): Promise<{ readonly saved: boolean; readonly message: string }> {
	const requestId = requestIdOf(row.id);
	if (payload.kind === "plan") {
		const answer = await applyPlanProposal(db, clock, who, payload.proposal, requestId, `bob-${channel}`);
		return { saved: answer.result === "saved", message: answer.message };
	}
	if (payload.kind === "charge") {
		const { request } = payload;
		const answer = await addEntryFor(db, clock, who, {
			kind: "charge",
			requestId,
			amountCents: request.amountCents,
			note: request.note,
			date: request.date,
			...(request.envelopeId === undefined ? {} : { envelopeId: request.envelopeId }),
		});
		if (answer.kind === "write") return { saved: true, message: answer.message };
		return { saved: false, message: answer.kind === "problem" ? answer.problems.join(" ") : answer.message };
	}
	const undone = await undoEntryFor(db, clock, who, payload.entryId, requestId);
	return { saved: undone.kind === "undone", message: undone.message };
}

/** The Undo offer for a payload that was just saved: held as its own proposal. */
async function offerUndo(
	db: Db,
	clock: Clock,
	who: Viewer,
	channel: BobChannel,
	row: Row,
	payload: BobProposalPayload,
	before: Awaited<ReturnType<typeof loadAllPlans>>,
): Promise<{ id: string; label: string; text: string } | undefined> {
	const requestId = requestIdOf(row.id);
	const planId =
		payload.kind === "plan" && "planId" in payload.proposal ? payload.proposal.planId : planIdFor(requestId);
	const inverse = bobUndoOf(
		payload,
		before.find((p) => p.id === planId),
		{ planId: planIdFor(requestId), depositId: depositIdFor(requestId), entryId: entryIdFor(requestId) },
	);
	if (inverse === undefined) return undefined;
	let text = BOB_UNDO_CHARGE_WORDS;
	if (inverse.kind === "plan") {
		const after = planFor(
			await loadAllPlans(db),
			who.id,
			"planId" in inverse.proposal ? inverse.proposal.planId : "",
		);
		text = describeProposal(inverse.proposal, after);
	}
	const held = await holdDrafts(db, {
		askerId: who.id,
		channel,
		clock,
		drafts: [{ payload: inverse, label: BOB_UNDO_LABEL, text }],
		undoOf: row.id,
	});
	const [choice] = held.choices;
	return choice === undefined ? undefined : { id: choice.id, label: BOB_UNDO_LABEL, text };
}

/** Confirms a held proposal for the person pressing the button. Never throws for what a person can do; every outcome is an answer. */
export async function confirmProposal(
	db: Db,
	clock: Clock,
	who: Viewer,
	channel: BobChannel,
	id: string,
): Promise<BobProposalResult> {
	const row = await find(db, id);
	if (row === undefined) return refuse("gone", BOB_PROPOSAL_GONE_WORDS);
	const problem = whoProblem(row, who, channel);
	if (problem !== undefined) return problem;
	const at = clock.now.toISOString();
	if (row.status === "open") {
		const claimed = await db.run(
			// One claim per group: if another choice of this suggestion is already `done`, this press loses, even before that press has
			// cancelled its siblings (two quick presses on two choices must not start two plans).
			sql`UPDATE bob_proposals SET status = 'done', decided_at = ${at} WHERE id = ${id} AND status = 'open' AND expires_at > ${at} AND asker_id = ${who.id} AND NOT EXISTS (SELECT 1 FROM bob_proposals other WHERE other.group_id = ${row.groupId} AND other.id <> ${id} AND other.status = 'done')`,
		);
		if (claimed.meta.changes === 0) {
			// Another press got there first (or it ran out of time): say what the row now is.
			await expire(db, id, at);
			const now = await find(db, id);
			return now === undefined
				? refuse("gone", BOB_PROPOSAL_GONE_WORDS)
				: now.status === "open"
					? refuse("refused", BOB_PROPOSAL_DONE_ELSEWHERE_WORDS)
					: decidedWords(now);
		}
		// A choice taken: its other choices are off.
		await db.run(
			sql`UPDATE bob_proposals SET status = 'cancelled', decided_at = ${at} WHERE group_id = ${row.groupId} AND id <> ${id} AND status = 'open'`,
		);
	} else if (row.status === "done") {
		const answer = storedResult(row);
		if (answer !== undefined) return answer;
		// Claimed but never answered (a crash between): the write below is idempotent on the row's own request id.
	} else return decidedWords(row);

	const parsed = bobProposalPayloadSchema.safeParse(JSON.parse(row.payload));
	if (!parsed.success) return refuse("refused", BOB_PROPOSAL_GONE_WORDS);
	const payload = parsed.data;
	const before = payload.kind === "plan" ? await loadAllPlans(db) : [];
	const done = await write(db, clock, who, channel, row, payload);
	let answer: BobProposalResult;
	if (!done.saved) answer = refuse("refused", done.message);
	else {
		const undo =
			row.undoOf === null ? await offerUndo(db, clock, who, channel, row, payload, before) : undefined;
		answer = { result: "saved", message: done.message, ...(undo === undefined ? {} : { undo }) };
	}
	await db.run(
		sql`UPDATE bob_proposals SET result = ${JSON.stringify(answer)} WHERE id = ${id} AND result IS NULL`,
	);
	return answer;
}

/** Cancels a held proposal (and its sibling choices). A decided one says what it is. */
export async function cancelProposal(
	db: Db,
	clock: Clock,
	who: Viewer,
	channel: BobChannel,
	id: string,
): Promise<BobProposalResult> {
	const row = await find(db, id);
	if (row === undefined) return refuse("gone", BOB_PROPOSAL_GONE_WORDS);
	const problem = whoProblem(row, who, channel);
	if (problem !== undefined) return problem;
	const at = clock.now.toISOString();
	await db.run(
		sql`UPDATE bob_proposals SET status = 'cancelled', decided_at = ${at} WHERE group_id = ${row.groupId} AND status = 'open' AND asker_id = ${who.id}`,
	);
	const now = await find(db, id);
	if (now?.status === "done") return decidedWords(now);
	return refuse("cancelled", BOB_PROPOSAL_CANCELLED_WORDS);
}
