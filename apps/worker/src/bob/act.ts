/**
 * Requests that WRITE, on the way into `askBob` (ADR 0030). Core reads the question (`bobAct`: patterns first, no model), finds the
 * plan or envelope among what THIS person may see and runs its own checks as a dry run; the answer is a proposal the Worker holds
 * (`proposals.ts`), shown with the exact words of what would be saved and a Confirm button. Nothing is written here.
 *
 * Who proposes: in the app, the signed-in person. In Discord, the person the pressing Discord user maps to (`discord/people.ts`),
 * or nobody (then nothing can be proposed and the answer says why). A Discord request is read from the Member's household view
 * (no private envelope names) and a private plan is invisible to it (core's `channel: "discord"`).
 *
 * The model's part (`pickAct`): only when the patterns found nothing and the question looks like a request, it picks one tool,
 * and core's `parseActPick` drops the pick unless every figure, day and name in it is one the question wrote.
 */

import {
	BOB_DISCORD_NO_PERSON_WORDS,
	actPrompt,
	bobAct,
	bobActFor,
	bobLooksLikeAct,
	parseActPick,
	parseBobAct,
	type BobActOutcome,
	type BobAnswer,
	type BobAsker,
	type BobChannel,
	type BobModel,
} from "@home-budget/core";
import { dashboardSnapshotOf } from "../api/snapshots.ts";
import type { Clock, Viewer } from "../api/env.ts";
import { loadPlansSnapshot } from "../api/plans-data.ts";
import { readInput } from "../api/routes/pages.ts";
import type { Db } from "../db/index.ts";
import { holdDrafts, PROPOSAL_LIMIT_WORDS, PROPOSALS_PER_DAY, proposalsOn } from "./proposals.ts";

/** Who is asking and who could confirm, for one question that might write something. */
export interface ActContext {
	readonly db: Db;
	readonly clock: Clock;
	readonly channel: BobChannel;
	/** The household view a charge's envelopes are read from: a Discord request reads the shared (Member, no private) one. */
	readonly reader: Viewer;
	/** The person who would confirm, or none (Discord, a Discord user no person is mapped to). */
	readonly writer: Viewer | undefined;
}

const asViewer = (asker: BobAsker): Viewer => ({ id: asker.id, name: asker.name, role: asker.role });

/** Builds that context from Bob's askers. */
export const actContext = (
	db: Db,
	clock: Clock,
	channel: BobChannel,
	reader: BobAsker,
	writer: BobAsker | undefined,
): ActContext => ({
	db,
	clock,
	channel,
	reader: asViewer(reader),
	writer: writer === undefined ? undefined : asViewer(writer),
});

function inputFor(ctx: ActContext, question: string, now: Date, who: Viewer) {
	return {
		question,
		now,
		today: ctx.clock.today,
		viewerId: who.id,
		channel: ctx.channel,
		plans: () => loadPlansSnapshot(ctx.db, ctx.clock, who),
		charge: async () => dashboardSnapshotOf(await readInput(ctx.db, ctx.clock, ctx.reader)),
	};
}

/** Holds what core proposed and words it as Bob's answer. `undefined` means "not a request: carry on". */
async function answerOf(ctx: ActContext, outcome: BobActOutcome): Promise<BobAnswer | undefined> {
	if (outcome.kind === "none") return undefined;
	if (outcome.kind === "say") return { kind: outcome.tone, text: outcome.text };
	const writer = ctx.writer;
	if (writer === undefined) return { kind: "refused", text: BOB_DISCORD_NO_PERSON_WORDS };
	if ((await proposalsOn(ctx.db, writer.id, ctx.clock.today)) >= PROPOSALS_PER_DAY) {
		return { kind: "refused", text: PROPOSAL_LIMIT_WORDS };
	}
	const held = await holdDrafts(ctx.db, {
		askerId: writer.id,
		channel: ctx.channel,
		clock: ctx.clock,
		drafts: outcome.drafts,
	});
	return { kind: "proposal", text: outcome.intro, choices: held.choices, expiresAt: held.expiresAt };
}

/** Patterns only: free (no model, no neurons). */
export async function proposeFromPatterns(
	ctx: ActContext,
	question: string,
	now: Date,
): Promise<BobAnswer | undefined> {
	const parsed = parseBobAct(question, ctx.clock.today);
	if (parsed === undefined) return undefined;
	// A request nobody can confirm is turned away before anything is read.
	if (ctx.writer === undefined && parsed.ok) return { kind: "refused", text: BOB_DISCORD_NO_PERSON_WORDS };
	return answerOf(ctx, await bobAct(inputFor(ctx, question, now, ctx.writer ?? ctx.reader)));
}

/** Whether the model is worth one call for this question (nothing in the patterns read it, but it sounds like a request). */
export const worthPicking = (ctx: ActContext, question: string): boolean =>
	ctx.writer !== undefined &&
	parseBobAct(question, ctx.clock.today) === undefined &&
	bobLooksLikeAct(question);

/** The outcome of letting the model pick a tool for a request the patterns missed. */
export interface PickResult {
	readonly answer: BobAnswer | undefined;
	/** Model calls started (0 or 1), counted even when the call failed. */
	readonly calls: number;
	/** What the one model call cost, to be booked (the tokens it reported, or that it failed). */
	readonly reply:
		| {
				readonly text: string;
				readonly usage?: { readonly inputTokens: number; readonly outputTokens: number };
				readonly neurons?: number;
		  }
		| undefined;
}

/** One model call to pick a tool; the pick is read back under core's rules, then built and held like any other. */
export async function pickAct(
	ctx: ActContext,
	model: BobModel,
	question: string,
	now: Date,
): Promise<PickResult> {
	const writer = ctx.writer;
	if (writer === undefined) return { answer: undefined, calls: 0, reply: undefined };
	let reply: Awaited<ReturnType<BobModel["complete"]>>;
	try {
		reply = await model.complete(actPrompt(question, ctx.clock.today));
	} catch {
		return { answer: undefined, calls: 1, reply: undefined };
	}
	const act = parseActPick(reply.text, question, ctx.clock.today);
	if (act === undefined) return { answer: undefined, calls: 1, reply };
	return {
		answer: await answerOf(ctx, await bobActFor(act, inputFor(ctx, question, now, writer))),
		calls: 1,
		reply,
	};
}
