/**
 * "Tidy up with Bob" (MR-212 to MR-214, docs/bob.md "The second use of the model"): the model reads the aliases' names and the bank
 * names no alias catches yet and PROPOSES which are one place. This file is the Worker's half and only that: core builds what the
 * model is told (`aliasCleanupInput`, `aliasCleanupMessages`) and reads what it answers (`parseAliasProposal`); the admin's page
 * applies a group, if the admin approves it, through the Aliases page's own merge and save routes. The model changes nothing.
 *
 *   no model bound? say so (no cost) -> read the household as nobody sees it (every private envelope hidden) -> build one batch
 *   (fewer than two items: nothing to ask, no cost) -> take a place in the day's neuron allowance with `takePlace`, the SAME
 *   bookkeeping as Bob's typed questions (resting when it is spent, in words that fit this button) -> one model call -> book what it cost -> read the answer
 *
 * It never throws for a model problem and never logs: the audit line keeps counts, never a name. Nothing about a proposal is stored.
 */

import {
	aliasCleanupBankNames,
	aliasCleanupInput,
	aliasCleanupMessages,
	parseAliasProposal,
	type BobModel,
	type CleanupInput,
} from "@home-budget/core";
import {
	CLEANUP_JUNK_WORDS,
	CLEANUP_UNAVAILABLE_WORDS,
	type AliasCleanupBody,
	type AliasCleanupResult,
} from "@home-budget/core/wire";
import { aliasesSnapshotOf, loadAliasRecords, loadPersonEditedIds } from "../api/aliases-data.ts";
import type { Bindings, Clock, Viewer } from "../api/env.ts";
import { loadHousehold } from "../api/load.ts";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { modelFrom } from "./ai.ts";
import { canaryGuardFor } from "./canary.ts";
import { takePlace, type RestingWords } from "./ask.ts";
import { CLEANUP_MAX_OUTPUT_TOKENS, CLEANUP_RESERVE_NEURONS, neuronsOfRun } from "./neurons.ts";

/** A batch is one call that writes a few hundred tokens of JSON: longer than a typed question's 20 seconds. */
export const CLEANUP_TIMEOUT_MS = 45_000;

/** What the tidy-up says when it rests: the same allowance and limit as Bob's questions, in words that fit this button. */
export const CLEANUP_RESTING: RestingWords = {
	cap: (startsOver) =>
		`I'm resting for now: the model shares a daily allowance, and today's is used up. It starts over at ${startsOver}.`,
	asker: "You've used the model a lot today, so I'm resting for you until midnight.",
};

/** What only tests change: a scripted model in place of Workers AI, and a shorter time limit. */
export interface CleanupDeps {
	readonly model?: BobModel;
	readonly timeoutMs?: number;
}

/** Nobody: not a person's id, so `privacyFor` hides EVERY private envelope and every ticked-Private charge, the admin's own included. */
const NOBODY: Viewer = { id: "tidy-nobody", name: "Nobody", role: "member" };

/** The household as the model may see it: aliases not tied to a private envelope (of anyone), and the bank names no alias catches. */
export async function cleanupInputFor(db: Db, clock: Clock, body: AliasCleanupBody): Promise<CleanupInput> {
	const [household, aliases, edited] = await Promise.all([
		loadHousehold(db),
		loadAliasRecords(db),
		loadPersonEditedIds(db),
	]);
	const privateIds = new Set(household.everyEnvelope.filter((e) => e.private).map((e) => e.id));
	// Lines are read as nobody would read them: a line that touches a private envelope, or a ticked-Private charge, is not in them.
	// A bank line a person has changed (renamed in the Ledger, say) keeps its source but its note may now hold typed words, so it
	// is not used either: only names the bank itself wrote are offered (an alias apply is not a person's change).
	const shown = aliasesSnapshotOf(household, aliases, clock, NOBODY, false, edited);
	// An alias tied to a private (or closed) envelope is not "in use" on a list that doesn't offer that envelope, so it would catch
	// nothing and its bank names would be offered. Here every envelope is known (matching only: no label is ever sent), so the
	// name only a private alias catches stays out.
	const known = new Set(shown.envelopes.map((e) => e.value));
	const snapshot = {
		...shown,
		envelopes: [
			...shown.envelopes,
			...household.everyEnvelope.filter((e) => !known.has(e.id)).map((e) => ({ value: e.id, label: e.name })),
		],
	};
	return aliasCleanupInput(
		aliases,
		aliasCleanupBankNames(snapshot),
		body.cursor === undefined ? {} : { after: body.cursor },
		privateIds,
	);
}

/** One line in the audit log: who asked and how much, never a name. Best effort: a failed write must not lose a good proposal. */
async function audit(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	what: Readonly<Record<string, number | string>>,
): Promise<void> {
	try {
		await db.insert(t.auditLog).values({
			at: clock.now.toISOString(),
			actorKind: "person",
			actorId: viewer.id,
			action: "ai-proposal",
			tableName: "aliases",
			recordId: "tidy",
			before: null,
			after: JSON.stringify(what),
		});
	} catch {
		// Nothing to say: no text may reach a log.
	}
}

/** Asks the model for one batch of proposals. Admin only (the route checks); never throws for a model problem. */
export async function proposeAliasCleanup(
	env: Bindings,
	who: { readonly db: Db; readonly clock: Clock; readonly viewer: Viewer },
	body: AliasCleanupBody,
	deps: CleanupDeps = {},
): Promise<AliasCleanupResult> {
	const { db, clock, viewer } = who;
	const bound = deps.model ?? modelFrom(env, deps.timeoutMs ?? CLEANUP_TIMEOUT_MS, CLEANUP_MAX_OUTPUT_TOKENS);
	if (bound === undefined) return { kind: "unavailable", text: CLEANUP_UNAVAILABLE_WORDS };
	// A canary token in what would be sent stops the call (`canary.ts`).
	const guard = canaryGuardFor(env, db, bound, clock.now, "app");
	const model = guard.model;

	const input = await cleanupInputFor(db, clock, body);
	// Nothing to compare: no model call, no cost.
	if (input.items.length < 2) {
		return { kind: "proposal", groups: [], dropped: 0, looked: input.items.length, remaining: 0 };
	}
	const taken = await takePlace(env, db, clock, clock.now, {
		personKey: viewer.id,
		channel: "app",
		reserve: CLEANUP_RESERVE_NEURONS,
		words: CLEANUP_RESTING,
	});
	if (taken.kind === "resting") return { kind: "resting", text: taken.text, back: taken.resetsAt };

	let reply: Awaited<ReturnType<BobModel["complete"]>>;
	try {
		reply = await model.complete(aliasCleanupMessages(input));
	} catch (error) {
		// A call that failed may still have been billed: its worst case stays booked (the reserve, unchanged). One a canary token
		// stopped was never made: its place is given back.
		const blocked = guard.tripped();
		const booked = blocked ? 0 : CLEANUP_RESERVE_NEURONS;
		await taken.settle(booked, blocked ? 0 : 1);
		const empty = error instanceof Error && error.message === "no text";
		await audit(db, clock, viewer, {
			outcome: empty ? "junk" : "unavailable",
			looked: input.items.length,
			groups: 0,
			neurons: booked,
		});
		return empty
			? { kind: "junk", text: CLEANUP_JUNK_WORDS }
			: { kind: "unavailable", text: CLEANUP_UNAVAILABLE_WORDS };
	}
	const reported = reply.neurons !== undefined && Number.isFinite(reply.neurons) && reply.neurons >= 0;
	const usage = reply.usage;
	// The service's own count is the cost; else the tokens are priced; with neither, the call costs its worst case (THIS call's:
	// its prompt and its longer reply, not a typed question's).
	const neurons =
		reported || usage !== undefined
			? neuronsOfRun({
					modelCalls: 1,
					reportedNeurons: reported ? (reply.neurons ?? 0) : 0,
					reportedCalls: reported ? 1 : 0,
					usage: reported || usage === undefined ? { inputTokens: 0, outputTokens: 0 } : usage,
					usageComplete: true,
				})
			: CLEANUP_RESERVE_NEURONS;
	await taken.settle(neurons, 1);

	const read = parseAliasProposal(reply.text, input);
	if (!read.ok) {
		await audit(db, clock, viewer, { outcome: "junk", looked: input.items.length, groups: 0, neurons });
		return { kind: "junk", text: CLEANUP_JUNK_WORDS };
	}
	await audit(db, clock, viewer, {
		outcome: "proposed",
		looked: input.items.length,
		groups: read.groups.length,
		dropped: read.dropped,
		remaining: input.remaining,
		neurons,
	});
	return {
		kind: "proposal",
		groups: read.groups,
		dropped: read.dropped,
		looked: input.items.length,
		remaining: input.remaining,
		...(input.next === undefined ? {} : { next: input.next }),
	};
}
