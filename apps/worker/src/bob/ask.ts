/**
 * `askBob`: the one entry point for a question to Bob, from the app (`POST /api/bob`) and from Discord. It never throws:
 * whatever goes wrong, the caller gets an answer of kind `unavailable`.
 *
 *   check the question -> refuse tax / investing / rule-changing -> a suggested question is answered from facts (no model,
 *   no cost, no row) -> no model bound? say so -> over the day's neuron cap or the asker's limit? Bob is resting ->
 *   load the household's data for THIS asker -> core's `answerQuestion` with the model -> book what it cost
 *
 * The data goes through the same code as the pages (`loadHousehold`, `partnerSnapshotOf`, `dashboardSnapshotOf`,
 * `privacyFor`), so another person's private envelope reaches Bob, and so the model, masked as the asker would see it,
 * and a Member gets only what Partner's page shows. Nothing from the question or the answer is logged or stored: the
 * usage log keeps counts only (`usage.ts`).
 *
 * An asker with no row in `people` (the shared Discord id) is a Member with no private envelopes of their own, whatever
 * role they claim: the role comes from the database when there is a row, and is `member` when there is not.
 */

import {
	answerChip,
	answerQuestion,
	bobChipsFor,
	BOB_EMPTY_QUESTION_WORDS,
	BOB_NO_NUMBERS_WORDS,
	BOB_QUESTION_MAX,
	BOB_QUESTION_TOO_LONG_WORDS,
	bobToolSpec,
	dateInZone,
	addDays,
	instantInZone,
	refusalFor,
	type BobAnswer,
	type BobAsker,
	type BobAskInput,
	type BobNeed,
	type BobModel,
	type BobSnapshotLoader,
	type BobSnapshots,
	type PartnerSnapshot,
} from "@home-budget/core";
import { and, eq, isNull } from "drizzle-orm";
import { clockAt } from "../api/clock.ts";
import type { Bindings, Clock, Viewer } from "../api/env.ts";
import { loadHousehold } from "../api/load.ts";
import { loadJobHealth } from "../api/reconcile-data.ts";
import { recurringSnapshotOf } from "../api/recurring-data.ts";
import { dashboardSnapshotOf, partnerSnapshotOf, type SnapshotInput } from "../api/snapshots.ts";
import { settingsOn } from "../api/views.ts";
import { createDb, settingColumns, settings, type Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { SETTING_KEYS } from "../db/settings.ts";
import { modelFrom } from "./ai.ts";
import {
	askerLimitReached,
	capReached,
	dailyNeuronCap,
	neuronsOfRun,
	PER_ASKER_DAILY_LIMIT,
} from "./neurons.ts";
import { recordAsk, usageOn } from "./usage.ts";

/** What only tests change: a scripted model in place of Workers AI, and a shorter time limit. */
export interface AskDeps {
	readonly model?: BobModel;
	readonly timeoutMs?: number;
}

export const BOB_NO_MODEL_WORDS =
	"I can only answer the suggested questions here right now. Pick one from the list.";
export const BOB_RESTING_WORDS =
	"I'm resting for today: I've answered all the typed questions I can for one day. The suggested questions still work, and I'll be back tomorrow.";
export const BOB_ASKER_RESTING_WORDS =
	"You've asked me a lot of typed questions today, so I'm resting for you until tomorrow. The suggested questions still work.";

const squash = (text: string): string => text.replace(/\s+/g, " ").trim();
const sameQuestion = (a: string, b: string): boolean => squash(a).toLowerCase() === squash(b).toLowerCase();

const unavailable = (): BobAnswer => ({ kind: "unavailable", text: BOB_NO_NUMBERS_WORDS });

/** Who is really asking: the role comes from the database, never from the caller. No person row, or no login: a Member. */
async function resolveAsker(
	db: Db,
	asker: BobAsker,
): Promise<{ readonly asker: BobAsker; readonly known: boolean }> {
	const rows = await db
		.select({ name: t.people.name, role: t.people.role })
		.from(t.people)
		.where(and(eq(t.people.id, asker.id), isNull(t.people.archivedAt)));
	const person = rows.at(0);
	if (person?.role === undefined || person.role === null) {
		return { asker: { id: asker.id, name: asker.name, role: "member" }, known: false };
	}
	return { asker: { id: asker.id, name: person.name, role: person.role }, known: true };
}

/** The household's day for `now`, and its clock: the same `clockAt` every request uses. */
async function clockFor(db: Db, now: Date): Promise<Clock> {
	const rows = await db.select(settingColumns).from(settings).where(eq(settings.key, SETTING_KEYS.timeZone));
	return clockAt(now, false, rows);
}

/** Core's tools check the snapshot's viewer is in its own list of people: a Member with no row is put in it, as a Member. */
function withViewerListed<S extends PartnerSnapshot>(snapshot: S, asker: BobAsker): S {
	if (snapshot.people.some((p) => p.id === snapshot.viewerId)) return snapshot;
	return {
		...snapshot,
		people: [...snapshot.people, { id: asker.id, name: asker.name, role: asker.role, avatar: null }],
	};
}

/** Reads the household once, and hands out the asker's own snapshots (built as the pages build them) when core asks. */
async function loaderFor(db: Db, clock: Clock, asker: BobAsker): Promise<BobSnapshotLoader> {
	const [household, jobHealth] = await Promise.all([loadHousehold(db), loadJobHealth(db)]);
	const viewer: Viewer = { id: asker.id, name: asker.name, role: asker.role };
	const input: SnapshotInput = {
		household,
		clock,
		viewer,
		settings: settingsOn(household, clock),
		jobHealth,
	};
	return {
		partner: () => withViewerListed(partnerSnapshotOf(input), asker),
		dashboard: () => withViewerListed(dashboardSnapshotOf(input), asker),
		// The bills list is for the Admin only (core checks the role too); a Member's loader has none.
		...(asker.role === "admin" ? { recurring: () => recurringSnapshotOf(household, clock) } : {}),
	};
}

/** The snapshots a chip's tool reads, built for the asker. Empty when they can't be built (the chip then says it can't read the numbers). */
async function chipSnapshots(loader: BobSnapshotLoader, need: BobNeed): Promise<BobSnapshots> {
	try {
		switch (need) {
			case "partner": {
				const partner = await loader.partner();
				return partner === undefined ? {} : { partner };
			}
			case "dashboard": {
				const dashboard = await loader.dashboard?.();
				return dashboard === undefined ? {} : { dashboard };
			}
			case "recurring": {
				const recurring = await loader.recurring?.();
				return recurring === undefined ? {} : { recurring };
			}
		}
	} catch {
		return {};
	}
}

/** The start of the household's next day, as the UTC instant the resting answer promises Bob wakes up. */
export const nextDayStart = (now: Date, timeZone: string): Date =>
	instantInZone(addDays(dateInZone(now, timeZone), 1), 0, 0, timeZone);

async function ask(env: Bindings, input: BobAskInput, now: Date, deps: AskDeps): Promise<BobAnswer> {
	const question = squash(input.question);
	if (question === "") return { kind: "refused", text: BOB_EMPTY_QUESTION_WORDS };
	if (question.length > BOB_QUESTION_MAX) return { kind: "refused", text: BOB_QUESTION_TOO_LONG_WORDS };
	const refusal = refusalFor(question);
	if (refusal !== undefined) return refusal;

	const db = createDb(env.DB);
	const clock = await clockFor(db, now);
	const { asker } = await resolveAsker(db, input.asker);

	// A suggested question: the app's own words from facts, no model, no cap, no row.
	const chip = bobChipsFor(asker.role).find((candidate) => sameQuestion(candidate.label, question));
	if (chip !== undefined) {
		const loader = await loaderFor(db, clock, asker);
		const snapshots = await chipSnapshots(loader, bobToolSpec(chip.call.tool).need);
		return answerChip(chip.id, snapshots, now, asker);
	}

	const model = deps.model ?? modelFrom(env, deps.timeoutMs);
	if (model === undefined) return { kind: "unavailable", text: BOB_NO_MODEL_WORDS };

	// Resting: the household's neurons for today are spent, or this asker has used their share.
	const usage = await usageOn(db, clock.today, asker.id);
	const resetsAt = nextDayStart(now, clock.timeZone).toISOString();
	if (capReached(usage.neurons, dailyNeuronCap(env.BOB_DAILY_NEURON_CAP))) {
		return { kind: "resting", text: BOB_RESTING_WORDS, resetsAt };
	}
	if (askerLimitReached(usage.asks, PER_ASKER_DAILY_LIMIT)) {
		return { kind: "resting", text: BOB_ASKER_RESTING_WORDS, resetsAt };
	}

	const loader = await loaderFor(db, clock, asker);
	const run = await answerQuestion({ question, asker, snapshotFor: loader, now, model });
	if (run.modelCalls > 0) {
		// Booking is best effort: a failed write must not turn a good answer into an error.
		try {
			await recordAsk(db, {
				day: clock.today,
				at: now,
				personId: asker.id,
				channel: input.channel,
				neurons: neuronsOfRun(run),
				modelCalls: run.modelCalls,
			});
		} catch {
			// Nothing to say: the question and the answer must not reach a log.
		}
	}
	return run.answer;
}

/**
 * Answers a question for the app or Discord. Never throws. `deps` is for tests only (a scripted model, a short time limit).
 */
export async function askBob(
	env: Bindings,
	input: BobAskInput,
	now: Date,
	deps: AskDeps = {},
): Promise<BobAnswer> {
	try {
		return await ask(env, input, now, deps);
	} catch {
		return unavailable();
	}
}
