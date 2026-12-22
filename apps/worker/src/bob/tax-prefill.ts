/**
 * "Suggest from my spending" on the Taxes page (the AI prefill): the model reads the NAMES of the year's money out and PROPOSES which
 * are childcare, NEST 529 contributions or Nebraska vehicle tax. This file is the Worker's half and only that: core builds what the
 * model is told (`taxPrefillInput`, `taxPrefillMessages`), reads what it answers (`parseTaxPrefill`) and makes every sum; the page
 * puts an amount into a form only when the admin presses "Use this amount", and saves it only when the admin saves the form (through
 * `taxValuesCheck`). The model changes nothing and never sees an amount, a date or a person.
 *
 *   find the year and the prefillable forms on it (none: nothing to ask, no cost) -> no model bound? say so (no cost) -> read the
 *   household's posted money out as nobody sees it (every private envelope and Private charge hidden) -> group it by name (none: no
 *   cost) -> take a place in the day's neuron allowance with `takePlace`, the SAME bookkeeping as Bob's typed questions -> one model
 *   call -> book what it cost -> read the answer
 *
 * It never throws for a model problem and never logs: the audit line keeps counts, never a name or an amount. Nothing is stored.
 */

import {
	parseTaxPrefill,
	stripNoteTags,
	taxPrefillInput,
	taxPrefillMessages,
	taxPrefillTargets,
	type BobModel,
	type TaxPrefillLine,
} from "@home-budget/core";
import {
	TAX_PREFILL_JUNK_WORDS,
	TAX_PREFILL_UNAVAILABLE_WORDS,
	type TaxPrefillBody,
	type TaxPrefillResult,
} from "@home-budget/core/wire";
import type { Bindings, Clock, Viewer } from "../api/env.ts";
import { loadHousehold } from "../api/load.ts";
import { privacyFor } from "../api/privacy.ts";
import { loadTaxItemRows, loadTaxYearRows } from "../api/tax-data.ts";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { modelFrom } from "./ai.ts";
import { takePlace, type RestingWords } from "./ask.ts";
import { canaryGuardFor } from "./canary.ts";
import { CLEANUP_MAX_OUTPUT_TOKENS, CLEANUP_RESERVE_NEURONS, neuronsOfRun } from "./neurons.ts";

/** One call that writes a few lines of JSON, like the tidy-up's. */
export const TAX_PREFILL_TIMEOUT_MS = 45_000;

/** What the prefill says when it rests: the same allowance and limit as Bob's questions, in words that fit this button. */
export const TAX_PREFILL_RESTING: RestingWords = {
	cap: (startsOver) =>
		`I'm resting for now: the model shares a daily allowance, and today's is used up. It starts over at ${startsOver}. You can still type the amounts yourself.`,
	asker:
		"You've used the model a lot today, so I'm resting for you until midnight. You can still type the amounts yourself.",
};

/** What only tests change: a scripted model in place of Workers AI, and a shorter time limit. */
export interface TaxPrefillDeps {
	readonly model?: BobModel;
	readonly timeoutMs?: number;
}

/** Nobody: not a person's id, so `privacyFor` hides EVERY private envelope and every ticked-Private charge, the admin's own included. */
const NOBODY: Viewer = { id: "tax-nobody", name: "Nobody", role: "member" };

/** The year's posted money out as the model may see it: nothing that touches a private envelope or a ticked-Private charge. */
export async function taxPrefillLines(db: Db): Promise<TaxPrefillLine[]> {
	const household = await loadHousehold(db);
	const privacy = privacyFor(household, NOBODY);
	return household.entries.flatMap((entry): TaxPrefillLine[] => {
		if (entry.status !== "posted" || entry.amountCents >= 0) return [];
		if (entry.parts.some((p) => privacy.hides(p.envelopeId)) || privacy.note(entry.note) !== entry.note)
			return [];
		if (privacy.entryHidden(entry.id)) return [];
		const text = stripNoteTags(entry.note);
		return text === "" ? [] : [{ id: entry.id, date: entry.date, text, amountCents: entry.amountCents }];
	});
}

/** One line in the audit log: who asked and how much, never a name or an amount. Best effort: a failed write must not lose a good answer. */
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

/** Asks the model for amounts for one tax year. Admin only (the route checks); never throws for a model problem. */
export async function proposeTaxPrefill(
	env: Bindings,
	who: { readonly db: Db; readonly clock: Clock; readonly viewer: Viewer },
	body: TaxPrefillBody,
	deps: TaxPrefillDeps = {},
): Promise<TaxPrefillResult> {
	const { db, clock, viewer } = who;
	const empty: TaxPrefillResult = {
		kind: "proposal",
		taxYear: body.taxYear,
		proposals: [],
		dropped: 0,
		looked: 0,
		omitted: 0,
	};
	const year = (await loadTaxYearRows(db)).find(
		(row) => row.year === body.taxYear && row.archivedAt === null,
	);
	if (year === undefined) return empty;
	const targets = taxPrefillTargets((await loadTaxItemRows(db, [year.id])).map((row) => row.formKind));
	if (targets.length === 0) return empty;

	const bound =
		deps.model ?? modelFrom(env, deps.timeoutMs ?? TAX_PREFILL_TIMEOUT_MS, CLEANUP_MAX_OUTPUT_TOKENS);
	if (bound === undefined) return { kind: "unavailable", text: TAX_PREFILL_UNAVAILABLE_WORDS };
	// A canary token in what would be sent stops the call (`canary.ts`).
	const guard = canaryGuardFor(env, db, bound, clock.now, "app");
	const model = guard.model;

	const input = taxPrefillInput(await taxPrefillLines(db), body.taxYear);
	// Nothing to name: no model call, no cost.
	if (input.looked === 0) return empty;
	const taken = await takePlace(env, db, clock, clock.now, {
		personKey: viewer.id,
		channel: "app",
		reserve: CLEANUP_RESERVE_NEURONS,
		words: TAX_PREFILL_RESTING,
	});
	if (taken.kind === "resting") return { kind: "resting", text: taken.text, back: taken.resetsAt };

	let reply: Awaited<ReturnType<BobModel["complete"]>>;
	try {
		reply = await model.complete(taxPrefillMessages(input, targets));
	} catch (error) {
		// A call that failed may still have been billed: its worst case stays booked. One a canary token stopped was never made.
		const blocked = guard.tripped();
		const booked = blocked ? 0 : CLEANUP_RESERVE_NEURONS;
		await taken.settle(booked, blocked ? 0 : 1);
		const noText = error instanceof Error && error.message === "no text";
		await audit(db, clock, viewer, {
			outcome: noText ? "junk" : "unavailable",
			looked: input.looked,
			proposals: 0,
			neurons: booked,
		});
		return noText
			? { kind: "junk", text: TAX_PREFILL_JUNK_WORDS }
			: { kind: "unavailable", text: TAX_PREFILL_UNAVAILABLE_WORDS };
	}
	const reported = reply.neurons !== undefined && Number.isFinite(reply.neurons) && reply.neurons >= 0;
	const usage = reply.usage;
	// The service's own count is the cost; else the tokens are priced; with neither, the call costs its worst case.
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

	const read = parseTaxPrefill(reply.text, input, targets);
	if (!read.ok) {
		await audit(db, clock, viewer, { outcome: "junk", looked: input.looked, proposals: 0, neurons });
		return { kind: "junk", text: TAX_PREFILL_JUNK_WORDS };
	}
	await audit(db, clock, viewer, {
		outcome: "proposed",
		looked: input.looked,
		omitted: input.omitted,
		proposals: read.proposals.length,
		dropped: read.dropped,
		neurons,
	});
	return {
		kind: "proposal",
		taxYear: body.taxYear,
		proposals: read.proposals,
		dropped: read.dropped,
		looked: input.looked,
		omitted: input.omitted,
	};
}
