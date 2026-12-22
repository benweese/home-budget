/**
 * "Suggest with Bob" on the Taxes page (MR-488 to MR-490, docs/bob.md "A third use of the model"): the model reads the year's merchant
 * names and PROPOSES which are the worksheet's childcare provider, motor vehicle tax and NEST 529 contributions. This file is the
 * Worker's half and only that: core builds what the model is told (`taxPrefillInput`, `taxPrefillMessages`) and reads what it
 * answers (`parseTaxPrefill`, which adds up the household's own lines: the model never types an amount); the admin's page opens the
 * form with the boxes filled in and the admin saves it through the Taxes page's own save, if the admin approves. The model changes nothing.
 *
 *   no model bound? say so (no cost) -> read the year as nobody sees it (every private line hidden) -> no merchant to offer: nothing
 *   to ask, no cost -> take a place in the day's neuron allowance with `takePlace`, the SAME bookkeeping as Bob's typed questions ->
 *   one model call -> book what it cost -> read the answer
 *
 * It never throws for a model problem and never logs: the audit line keeps counts, never a name or an amount. Nothing is stored.
 */

import {
	parseTaxPrefill,
	taxPrefillInput,
	taxPrefillMessages,
	taxYearDays,
	type BobModel,
	type PrefillEntry,
	type PrefillInput,
} from "@home-budget/core";
import {
	PREFILL_JUNK_WORDS,
	PREFILL_UNAVAILABLE_WORDS,
	type TaxPrefillBody,
	type TaxPrefillResult,
} from "@home-budget/core/wire";
import type { Bindings, Clock, Viewer } from "../api/env.ts";
import { loadHousehold } from "../api/load.ts";
import { privacyFor } from "../api/privacy.ts";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { modelFrom } from "./ai.ts";
import { takePlace, type RestingWords } from "./ask.ts";
import { canaryGuardFor } from "./canary.ts";
import { neuronsOfRun, PREFILL_MAX_OUTPUT_TOKENS, PREFILL_RESERVE_NEURONS } from "./neurons.ts";

/** One short JSON reply: the same patience as the alias tidy-up. */
export const PREFILL_TIMEOUT_MS = 45_000;

/** What the button says when it rests: the same allowance and limit as Bob's questions, in words that fit this button. */
export const PREFILL_RESTING: RestingWords = {
	cap: (startsOver) =>
		`I'm resting for now: the model shares a daily allowance, and today's is used up. It starts over at ${startsOver}.`,
	asker: "You've used the model a lot today, so I'm resting for you until midnight.",
};

/** What only tests change: a scripted model in place of Workers AI, and a shorter time limit. */
export interface TaxPrefillDeps {
	readonly model?: BobModel;
	readonly timeoutMs?: number;
}

/** Nobody: not a person's id, so every private envelope and every ticked-Private charge is hidden, the admin's own included. */
const NOBODY: Viewer = { id: "tax-nobody", name: "Nobody", role: "member" };

/** The year's lines as core reads them, with everything a private line could say left out. */
export async function taxPrefillInputFor(db: Db, taxYear: number): Promise<PrefillInput> {
	const household = await loadHousehold(db, { entriesFrom: taxYearDays(taxYear).first });
	const privacy = privacyFor(household, NOBODY);
	const entries = household.entries.map(
		(entry): PrefillEntry => ({
			date: entry.date,
			amountCents: entry.amountCents,
			status: entry.status,
			...(entry.merchant === undefined ? {} : { merchant: entry.merchant }),
			hidden:
				entry.privateBy !== undefined ||
				privacy.entryHidden(entry.id) ||
				entry.parts.some((part) => privacy.hides(part.envelopeId)),
			notSpending: entry.movementKind !== undefined || entry.fundReturn === true,
		}),
	);
	return taxPrefillInput(entries, taxYear);
}

/** One line in the audit log: who asked and how much, never a name or an amount. Best effort: a failed write must not lose a good proposal. */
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
			tableName: "tax_items",
			recordId: "prefill",
			before: null,
			after: JSON.stringify(what),
		});
	} catch {
		// Nothing to say: no text may reach a log.
	}
}

/** Asks the model for suggestions for one tax year. Admin only (the route checks); never throws for a model problem. */
export async function proposeTaxPrefill(
	env: Bindings,
	who: { readonly db: Db; readonly clock: Clock; readonly viewer: Viewer },
	body: TaxPrefillBody,
	deps: TaxPrefillDeps = {},
): Promise<TaxPrefillResult> {
	const { db, clock, viewer } = who;
	const bound = deps.model ?? modelFrom(env, deps.timeoutMs ?? PREFILL_TIMEOUT_MS, PREFILL_MAX_OUTPUT_TOKENS);
	if (bound === undefined) return { kind: "unavailable", text: PREFILL_UNAVAILABLE_WORDS };
	// A canary token in what would be sent stops the call (`canary.ts`).
	const guard = canaryGuardFor(env, db, bound, clock.now, "app");
	const model = guard.model;

	const input = await taxPrefillInputFor(db, body.taxYear);
	// Nothing to pick from: no model call, no cost.
	if (input.names.length === 0) {
		return { kind: "proposal", proposals: [], dropped: 0, looked: 0, omitted: 0 };
	}
	const taken = await takePlace(env, db, clock, clock.now, {
		personKey: viewer.id,
		channel: "app",
		reserve: PREFILL_RESERVE_NEURONS,
		words: PREFILL_RESTING,
	});
	if (taken.kind === "resting") return { kind: "resting", text: taken.text, back: taken.resetsAt };

	let reply: Awaited<ReturnType<BobModel["complete"]>>;
	try {
		reply = await model.complete(taxPrefillMessages(input));
	} catch (error) {
		// A call that failed may still have been billed: its worst case stays booked. One a canary token stopped was never made.
		const blocked = guard.tripped();
		const booked = blocked ? 0 : PREFILL_RESERVE_NEURONS;
		await taken.settle(booked, blocked ? 0 : 1);
		const empty = error instanceof Error && error.message === "no text";
		await audit(db, clock, viewer, {
			outcome: empty ? "junk" : "unavailable",
			looked: input.names.length,
			proposals: 0,
			neurons: booked,
		});
		return empty
			? { kind: "junk", text: PREFILL_JUNK_WORDS }
			: { kind: "unavailable", text: PREFILL_UNAVAILABLE_WORDS };
	}
	const reported = reply.neurons !== undefined && Number.isFinite(reply.neurons) && reply.neurons >= 0;
	const usage = reply.usage;
	const neurons =
		reported || usage !== undefined
			? neuronsOfRun({
					modelCalls: 1,
					reportedNeurons: reported ? (reply.neurons ?? 0) : 0,
					reportedCalls: reported ? 1 : 0,
					usage: reported || usage === undefined ? { inputTokens: 0, outputTokens: 0 } : usage,
					usageComplete: true,
				})
			: PREFILL_RESERVE_NEURONS;
	await taken.settle(neurons, 1);

	const read = parseTaxPrefill(reply.text, input);
	if (!read.ok) {
		await audit(db, clock, viewer, { outcome: "junk", looked: input.names.length, proposals: 0, neurons });
		return { kind: "junk", text: PREFILL_JUNK_WORDS };
	}
	await audit(db, clock, viewer, {
		outcome: "proposed",
		looked: input.names.length,
		proposals: read.proposals.length,
		dropped: read.dropped,
		omitted: input.omitted,
		neurons,
	});
	return {
		kind: "proposal",
		proposals: read.proposals,
		dropped: read.dropped,
		looked: input.names.length,
		omitted: input.omitted,
	};
}
