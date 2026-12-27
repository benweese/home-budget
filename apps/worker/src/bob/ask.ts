/**
 * `askBob`: the one entry point for a question to Bob, from the app (`POST /api/bob`) and from Discord. It never throws:
 * whatever goes wrong, the caller gets an answer of kind `unavailable`.
 *
 *   check the question -> refuse tax / investing / rule-changing -> a suggested question is answered from facts (no model,
 *   no cost, no row) -> no model bound? say so -> reserve a place (the day's neuron cap and the asker's limit are checked and
 *   the question's worst case is booked in ONE statement; no place = Bob is resting) -> load the household's data for THIS
 *   asker -> core's `answerQuestion` with the model -> book what it really cost
 *
 * The data goes through the same code as the pages (`loadHousehold`, `partnerSnapshotOf`, `dashboardSnapshotOf`,
 * `privacyFor`), so another person's private envelope reaches Bob, and so the model, masked as the asker would see it,
 * and a Member gets only what Partner's page shows. Nothing from the question or the answer is logged or stored: the
 * usage log keeps counts only (`usage.ts`).
 *
 * An asker with no active row in `people` (the shared Discord id, a child with no login, an archived person, a stranger) is
 * ONE guest: a Member with no private envelopes, whatever id, name or role they claim. They are read, counted and booked
 * under the single id `GUEST_ID`, never the id they sent, so an archived person's id can't unmask their private envelopes
 * and many made-up ids can't each have a daily allowance. Their name is cleaned (`cleanAskerName`) before it goes anywhere.
 */

import {
	answerChip,
	answerQuestion,
	answerReadQuestion,
	answerSpendQuestion,
	answerWhatIfQuestion,
	mayBeWhatIfQuestion,
	answerYearReviewQuestion,
	bobChipFor,
	bobChipTool,
	bobRefusalFor,
	BOB_EMPTY_QUESTION_WORDS,
	BOB_NO_NUMBERS_WORDS,
	BOB_QUESTION_MAX,
	BOB_QUESTION_TOO_LONG_WORDS,
	bobToolSpec,
	dateInZone,
	addDays,
	instantInZone,
	isPlainBorrowQuestion,
	isPlainSpendQuestion,
	momentInZone,
	parseReadQuestion,
	parseYearReviewQuestion,
	type BobAnswer,
	type BobChannel,
	type BobAsker,
	type BobAskInput,
	type BobNeed,
	type BobModel,
	type BobSnapshotLoader,
	type BobSnapshots,
} from "@home-budget/core";
import { and, eq, isNull } from "drizzle-orm";
import { clockAt } from "../api/clock.ts";
import type { Bindings, Clock, Viewer } from "../api/env.ts";
import { flagsViewFor } from "../api/flags-data.ts";
import { loadInsights } from "../api/insights-data.ts";
import { loadHousehold } from "../api/load.ts";
import { loadJobHealth } from "../api/reconcile-data.ts";
import { recurringSnapshotOf } from "../api/recurring-data.ts";
import { dashboardSnapshotOf, partnerSnapshotOf, type SnapshotInput } from "../api/snapshots.ts";
import { settingsOn } from "../api/views.ts";
import { loadYearReview } from "../api/year-review-data.ts";
import { loadTaxesResponse } from "../api/tax-data.ts";
import { createDb, settingColumns, settings, type Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { SETTING_KEYS } from "../db/settings.ts";
import { actContext, pickAct, proposeFromPatterns, worthPicking, type ActContext } from "./act.ts";
import { modelFrom } from "./ai.ts";
import { canaryGuardFor } from "./canary.ts";
import {
	askerLimitReached,
	capReached,
	dailyNeuronCap,
	neuronsForTokens,
	neuronsOfRun,
	PER_ASKER_DAILY_LIMIT,
	QUESTION_RESERVE_NEURONS,
	WORST_CASE_CALL_NEURONS,
} from "./neurons.ts";
import {
	DIRECT_ASKS_PER_DAY,
	nextUtcMidnight,
	reserveAsk,
	reserveDirectAsk,
	settleAsk,
	usageOn,
	type AskPlace,
} from "./usage.ts";

/** What only tests change: a scripted model in place of Workers AI, and a shorter time limit. */
export interface AskDeps {
	readonly model?: BobModel;
	readonly timeoutMs?: number;
}

/** Said to a typed question where no model is bound. */
export const BOB_NO_MODEL_WORDS =
	"I can only answer the suggested questions here right now. Pick one from the list.";
/** Said when a person has used up the day's Can I spend questions. */
export const BOB_DIRECT_LIMIT_WORDS =
	"You've asked me a lot of Can I spend questions today, so I'm resting for you until midnight. The suggested questions still work.";
/** The same limit, when the question that hit it was a what-if. */
export const BOB_WHAT_IF_LIMIT_WORDS =
	"You've asked me a lot of what-if and Can I spend questions today, so I'm resting for you until midnight. The suggested questions still work.";
/** Said when a person has used up their own daily share of model-backed questions. */
export const BOB_ASKER_RESTING_WORDS =
	"You've asked me a lot of typed questions today, so I'm resting for you until midnight. The suggested questions still work.";

/** The id every asker with no active person row is read, counted and booked as. */
export const GUEST_ID = "guest";
/** The longest name taken from a caller with no person row. */
const GUEST_NAME_MAX = 40;

/** What Bob says when he rests: the words for the shared allowance (given the moment it starts over) and for one person's limit. */
export interface RestingWords {
	readonly cap: (startsOver: string) => string;
	readonly asker: string;
}

/** Bob's own words, for a typed question. Another use of the model (the tidy-up) brings its own. */
export const BOB_RESTING: RestingWords = {
	cap: (startsOver) =>
		`I'm resting for now: the typed questions share a daily allowance, and today's is used up. It starts over at ${startsOver}. The suggested questions still work.`,
	asker: BOB_ASKER_RESTING_WORDS,
};

/**
 * When the shared allowance starts over, in the household's own clock ("7:00 PM today"): Cloudflare's free
 * allowance resets at 00:00 UTC, which is the evening in the Americas and the morning in Asia, so the words say the local time.
 */
export function bobRestingWords(
	resetsAt: Date,
	timeZone: string,
	now: Date,
	words: RestingWords = BOB_RESTING,
): string {
	const local = momentInZone(resetsAt, timeZone);
	const hour12 = local.hour % 12 === 0 ? 12 : local.hour % 12;
	const time = `${String(hour12)}:${String(local.minute).padStart(2, "0")} ${local.hour < 12 ? "AM" : "PM"}`;
	const when = dateInZone(resetsAt, timeZone) === dateInZone(now, timeZone) ? "today" : "tomorrow";
	return words.cap(`${time} ${when}`);
}

/** A name from a caller with no person row, made safe: control, format and line-break characters become spaces, 40 characters at most. */
export function cleanAskerName(name: string): string {
	const cleaned = name
		.replace(/[\p{Cc}\p{Cf}]/gu, " ")
		.replace(/\s+/g, " ")
		.trim();
	const clipped = Array.from(cleaned).slice(0, GUEST_NAME_MAX).join("").trim();
	return clipped === "" ? "Guest" : clipped;
}

const squash = (text: string): string => text.replace(/\s+/g, " ").trim();

const unavailable = (): BobAnswer => ({ kind: "unavailable", text: BOB_NO_NUMBERS_WORDS });

/**
 * Who is really asking: the role comes from the database, never from the caller. An id with no active person row, or a
 * person with no login, is the one guest: a Member with the fixed id `GUEST_ID` and a cleaned name.
 */
export async function resolveAsker(db: Db, asker: BobAsker): Promise<BobAsker> {
	const rows = await db
		.select({ name: t.people.name, role: t.people.role })
		.from(t.people)
		.where(and(eq(t.people.id, asker.id), isNull(t.people.archivedAt)));
	const person = rows.at(0);
	if (person?.role === undefined || person.role === null) {
		return { id: GUEST_ID, name: cleanAskerName(asker.name), role: "member" };
	}
	return { id: asker.id, name: person.name, role: person.role };
}

/** The household's day for `now`, and its clock: the same `clockAt` every request uses. */
async function clockFor(db: Db, now: Date): Promise<Clock> {
	const rows = await db.select(settingColumns).from(settings).where(eq(settings.key, SETTING_KEYS.timeZone));
	return clockAt(now, false, rows);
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
		partner: () => partnerSnapshotOf(input),
		dashboard: () => dashboardSnapshotOf(input),
		// The bills list is for both people (the owner's rule). It holds only what a Member's own snapshot already carries
		// (`ledger.recurring`: each item's name, amount and schedule), nothing private, and Bob reads only those three from it.
		recurring: () => recurringSnapshotOf(household, clock),
		// Insights and the flags are read for the asker as their pages read them (private things masked), each with the id it was
		// built for, so a tool can check it is the asker's. Only read when a question needs them.
		insights: async () => ({ viewerId: viewer.id, view: await loadInsights(db, clock, viewer) }),
		flags: async () => ({ viewerId: viewer.id, view: await flagsViewFor(db, clock, viewer) }),
		// The year in review is read for the asker as the page reads it (private things masked), with the id it was built for, so a
		// tool can check it is the asker's. Only read when a question needs it.
		yearReview: async () => ({ viewerId: viewer.id, view: await loadYearReview(db, clock, viewer) }),
		// The Taxes page for the newest year, built for the asker as the page is (a Member's has no worksheet). The worksheet is
		// dropped here too, so no number from a form is ever in Bob's hands, whoever asks.
		taxes: async () => {
			const { page } = await loadTaxesResponse(db, clock, viewer);
			return { viewerId: viewer.id, view: { ...page, worksheet: null } };
		},
	};
}

/**
 * The asker's place for one no-model question (a plain spend check, an insights or flags question, a year in review question): one
 * counted line of 0 neurons.
 * Nothing when it was booked, or the resting answer when they have used up the day's number (`DIRECT_ASKS_PER_DAY`).
 */
async function takeDirectPlace(
	db: Db,
	clock: Clock,
	now: Date,
	asker: BobAsker,
	channel: BobChannel,
): Promise<BobAnswer | undefined> {
	const placed = await reserveDirectAsk(db, {
		day: clock.today,
		at: now,
		personKey: asker.id,
		channel,
		limit: DIRECT_ASKS_PER_DAY,
	});
	if (placed) return undefined;
	return {
		kind: "resting",
		text: BOB_DIRECT_LIMIT_WORDS,
		resetsAt: nextDayStart(now, clock.timeZone).toISOString(),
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
			case "insights": {
				const insights = await loader.insights?.();
				return insights === undefined ? {} : { insights };
			}
			case "flags": {
				const flags = await loader.flags?.();
				return flags === undefined ? {} : { flags };
			}
			case "year_review": {
				const yearReview = await loader.yearReview?.();
				return yearReview === undefined ? {} : { yearReview };
			}
			case "taxes": {
				const taxes = await loader.taxes?.();
				return taxes === undefined ? {} : { taxes };
			}
		}
	} catch {
		return {};
	}
}

/**
 * The start of the household's next day, as the UTC instant the asker's "resting until midnight" promises. Most days that
 * is 00:00 local time; where the clocks go forward AT midnight (Cairo, Beirut, Havana) 00:00 doesn't exist that night, and
 * the day starts at the first moment that is on it, which is what core's `instantInZone` gives for a time in a skipped hour.
 */
export function nextDayStart(now: Date, timeZone: string): Date {
	return instantInZone(addDays(dateInZone(now, timeZone), 1), 0, 0, timeZone);
}

/** What a taker of a place says it is for. */
export interface PlaceFor {
	/** Who it is booked and counted under: a person's id, or the one guest key. */
	readonly personKey: string;
	readonly channel: BobChannel;
	/** The worst case, reserved up front. */
	readonly reserve: number;
	/** What is said when there is no place (Bob's own words when left out). */
	readonly words?: RestingWords;
}

/** A booked use of the model (call `settle` once), or why Bob is resting and until when. */
export type TakenPlace =
	| {
			readonly kind: "placed";
			/** Books what it really cost against the reserve (best effort: a failed write leaves the worst case booked). */
			readonly settle: (actual: number, modelCalls: number) => Promise<void>;
	  }
	| { readonly kind: "resting"; readonly text: string; readonly resetsAt: string };

/**
 * Takes a place in the day's neuron allowance for ONE use of the model, the one way every model use is booked (a typed question
 * here, "Tidy up with Bob" in `cleanup.ts`): the cap and the person's daily limit are checked and `reserve` is booked in one
 * statement. No place is "resting", with the words and the moment Bob is back; the limit's own words when only the person's share
 * is used up. Whoever gets a place must call `settle` once, with 0 calls when the model was never reached.
 */
export async function takePlace(
	env: Bindings,
	db: Db,
	clock: Clock,
	now: Date,
	use: PlaceFor,
): Promise<TakenPlace> {
	const cap = dailyNeuronCap(env.BOB_DAILY_NEURON_CAP);
	const place: AskPlace = {
		day: clock.today,
		at: now,
		personKey: use.personKey,
		channel: use.channel,
		reserve: use.reserve,
		cap,
		limit: PER_ASKER_DAILY_LIMIT,
	};
	if (!(await reserveAsk(db, place))) {
		const usage = await usageOn(db, { day: clock.today, now, personKey: use.personKey });
		// The allowance is Cloudflare's, and it starts over at 00:00 UTC; an asker's limit starts over at the household's midnight.
		if (askerLimitReached(usage.asks) && !capReached(usage.neurons, cap)) {
			return {
				kind: "resting",
				text: (use.words ?? BOB_RESTING).asker,
				resetsAt: nextDayStart(now, clock.timeZone).toISOString(),
			};
		}
		const wakes = nextUtcMidnight(now);
		return {
			kind: "resting",
			text: bobRestingWords(wakes, clock.timeZone, now, use.words),
			resetsAt: wakes.toISOString(),
		};
	}
	return {
		kind: "placed",
		settle: async (actual, modelCalls) => {
			try {
				await settleAsk(db, { ...place, reserved: place.reserve, actual, modelCalls });
			} catch {
				// Nothing to say: the question and the answer must not reach a log.
			}
		},
	};
}

/** What the model-pick call cost: its own count, its tokens, or (it failed, or said nothing) the worst case. */
function neuronsOfPick(pick: Awaited<ReturnType<typeof pickAct>>): number {
	const { reply } = pick;
	if (reply?.neurons !== undefined && Number.isFinite(reply.neurons) && reply.neurons >= 0) {
		return Math.ceil(reply.neurons);
	}
	if (reply?.usage !== undefined) return neuronsForTokens(reply.usage.inputTokens, reply.usage.outputTokens);
	return pick.calls === 0 ? 0 : WORST_CASE_CALL_NEURONS;
}

/** Who a request that writes is for: the app's person; in Discord, the person the Discord user maps to (if any). */
function actingFor(db: Db, clock: Clock, input: BobAskInput, asker: BobAsker): ActContext {
	if (input.channel === "app")
		return actContext(db, clock, "app", asker, asker.id === GUEST_ID ? undefined : asker);
	// Discord reads the shared household view (the guest: a Member, no private envelopes) and writes as the mapped person.
	return actContext(db, clock, "discord", asker, input.proposeAs === undefined ? undefined : input.proposeAs);
}

async function ask(env: Bindings, input: BobAskInput, now: Date, deps: AskDeps): Promise<BobAnswer> {
	const question = squash(input.question);
	if (question === "") return { kind: "refused", text: BOB_EMPTY_QUESTION_WORDS };
	if (question.length > BOB_QUESTION_MAX) return { kind: "refused", text: BOB_QUESTION_TOO_LONG_WORDS };
	// A plain spend question may say "no tax"; every other question that talks tax is refused. The one way past is a whole question
	// that is one of the taxes chips' own wordings (MR-490): it is answered from the Taxes page with no model, so nothing else (no
	// advice, no other tool, no write) can ride on a question with a tax word in it.
	const wording = bobChipFor(question, input.asker.role);
	const refusal =
		wording !== undefined && bobChipTool(wording) === "taxes" ? undefined : bobRefusalFor(question);
	if (refusal !== undefined) return refusal;

	const db = createDb(env.DB);
	const clock = await clockFor(db, now);
	const asker = await resolveAsker(db, input.asker);

	// A suggested question: the app's own words from facts, no model, no cap, no row.
	// A question that is one of a chip's own wordings ("when do we get paid?") is the chip: same answer, still no model.
	const chip = bobChipFor(question, asker.role);
	if (chip !== undefined) {
		const tool = bobChipTool(chip);
		// A chip that only says its words reads nothing.
		const snapshots =
			tool === undefined
				? {}
				: await chipSnapshots(await loaderFor(db, clock, asker), bobToolSpec(tool).need);
		return answerChip(chip.id, snapshots, now, asker);
	}

	// The two grammars never overlap (a spend question opens with can/is/do/..., a request to write never does: core's
	// `bob-grammar-order` test), so the order only decides which one is tried first. The spend check goes first because it is counted.
	// A plain "Can I borrow $150?" is read the same way (MR-285): read-only, never saved.
	// A plain "Can I spend $12.50?" (with or without "no tax"): the app's own spend check, worded from the facts. No model, no
	// neurons, and not one of the asker's typed-question places, so it works while Bob is resting or no model is bound. It does
	// leave one counted line, so a loop of them can't run up the database (`reserveDirectAsk`).
	if (isPlainSpendQuestion(question) || isPlainBorrowQuestion(question)) {
		const stopped = await takeDirectPlace(db, clock, now, asker, input.channel);
		if (stopped !== undefined) return stopped;
		const direct = await answerSpendQuestion({
			question,
			asker,
			snapshotFor: await loaderFor(db, clock, asker),
			now,
		});
		if (direct !== undefined) return direct.answer;
	}

	// A plain what-if ("what if we get a 5% raise?", "how long would we last?"): core's what-if view on the asker's own snapshot, worded
	// from its numbers. No model, no neurons, nothing saved, and not one of the typed-question places. It shares the direct questions'
	// daily count with the spend check, so a loop of them can't run up the database.
	if (mayBeWhatIfQuestion(question)) {
		const placed = await reserveDirectAsk(db, {
			day: clock.today,
			at: now,
			personKey: asker.id,
			channel: input.channel,
			limit: DIRECT_ASKS_PER_DAY,
		});
		if (!placed) {
			return {
				kind: "resting",
				text: BOB_WHAT_IF_LIMIT_WORDS,
				resetsAt: nextDayStart(now, clock.timeZone).toISOString(),
			};
		}
		const direct = await answerWhatIfQuestion({
			question,
			asker,
			snapshotFor: await loaderFor(db, clock, asker),
			now,
		});
		if (direct !== undefined) return direct.answer;
	}

	// "What are my insights?", "any flags?", "why is there a flag on Dec 3?": read by core's own patterns and answered from the
	// Insights and Flags views, worded from facts. No model, no neurons and no place in the asker's typed-question allowance, so it
	// works while Bob rests or no model is bound. Nothing is written. Like the spend check it leaves one counted line, so a loop of
	// these can't run up the database: each one loads the household and then the view.
	if (parseReadQuestion(question) !== undefined) {
		const stopped = await takeDirectPlace(db, clock, now, asker, input.channel);
		if (stopped !== undefined) return stopped;
		const read = await answerReadQuestion({
			question,
			asker,
			snapshotFor: await loaderFor(db, clock, asker),
			now,
		});
		if (read !== undefined) return read.answer;
	}

	// "How many hours did eating out cost?", "what are my small leaks?", "did my raise go to savings?": read by core's own patterns and
	// answered with the Year in review's own sentences. No model, no neurons and no place in the asker's typed-question allowance, so
	// it works while Bob rests or no model is bound (in Discord too: the same question, the same words). Nothing is written. Like the
	// spend check it leaves one counted line, so a loop of these can't run up the database (each one builds the whole review).
	if (parseYearReviewQuestion(question) !== undefined) {
		const stopped = await takeDirectPlace(db, clock, now, asker, input.channel);
		if (stopped !== undefined) return stopped;
		const read = await answerYearReviewQuestion({
			question,
			asker,
			snapshotFor: await loaderFor(db, clock, asker),
			now,
		});
		if (read !== undefined) return read.answer;
	}

	// A request that writes ("add a charge of ...", "I want to buy ..."): read by patterns, no model, no neurons. The answer is a
	// proposal to confirm, or words about what is missing; nothing is saved here (`act.ts`).
	const acting = actingFor(db, clock, input, asker);
	const proposed = await proposeFromPatterns(acting, question, now);
	if (proposed !== undefined) return proposed;

	const bound = deps.model ?? modelFrom(env, deps.timeoutMs);
	if (bound === undefined) return { kind: "unavailable", text: BOB_NO_MODEL_WORDS };
	// Every use of the model goes through the canary guard: a token in what would be sent stops the call (`canary.ts`).
	const guard = canaryGuardFor(env, db, bound, now, input.channel);
	const model = guard.model;

	// A place: the day's neurons are under the cap and this asker is under their limit, or Bob is resting. The check and the
	// booking of the question's worst case are one statement, so questions at the same moment can't all pass one check.
	const taken = await takePlace(env, db, clock, now, {
		personKey: asker.id,
		channel: input.channel,
		reserve: QUESTION_RESERVE_NEURONS,
	});
	if (taken.kind === "resting") return { kind: "resting", text: taken.text, resetsAt: taken.resetsAt };
	const { settle } = taken;

	let loader: BobSnapshotLoader;
	try {
		loader = await loaderFor(db, clock, asker);
	} catch (error) {
		// Nothing reached the model: give the place back, then let the caller see "unavailable".
		await settle(0, 0);
		throw error;
	}
	// Patterns found no request, but it may be one in other words: one model call picks a tool, under core's checks (`act.ts`).
	let pick: Awaited<ReturnType<typeof pickAct>> | undefined;
	if (worthPicking(acting, question)) {
		pick = await pickAct(acting, model, question, now);
		// A canary token stopped the call: nothing reached the model, so nothing was spent. Give the place back.
		if (guard.tripped()) {
			await settle(0, 0);
			return unavailable();
		}
		if (pick.answer !== undefined) {
			await settle(neuronsOfPick(pick), pick.calls);
			return pick.answer;
		}
	}
	const run = await answerQuestion({ question, asker, snapshotFor: loader, now, model });
	// A token can also turn up in what the model is asked last (the facts, which hold names from the household). The call it stopped
	// was never made; the ones before it were, and are booked as usual. If the very first call was stopped, only the pick costs.
	const stopped = guard.tripped();
	const neverReached = stopped && run.modelCalls <= 1;
	await settle(
		(neverReached ? 0 : neuronsOfRun(run)) + (pick === undefined ? 0 : neuronsOfPick(pick)),
		(neverReached ? 0 : run.modelCalls) + (pick?.calls ?? 0),
	);
	return stopped ? unavailable() : run.answer;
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
