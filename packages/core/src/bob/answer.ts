/**
 * The orchestrator for a question typed in free text. The flow, each step pure apart from the injected model and loader:
 *
 *   refusal check -> the model picks a tool (JSON) -> the tool runs -> the model words the facts -> the validator
 *   -> else the facts' own words
 *
 * A tool whose own words are the answer (the spend check) skips the second model call: Bob never rewords a verdict. If
 * the model fails or its pick can't be read, the tool is guessed from keywords and the answer is the facts. If no tool can
 * be guessed, the answer is "unavailable". Nothing here throws, and no step repeats the question or the model's text in a
 * log field: a run reports codes, counts and the tool.
 *
 * It returns a {@link BobRun}: the answer plus what the Worker needs to count neurons and log (calls made, tokens used,
 * which way the answer was made, why a fallback happened).
 */

import { addDays, dateInZone, isIsoDate, parseIsoDate, type IsoDate } from "../dates.ts";
import { borrowAnswerText, planBorrow } from "../borrow-plan.ts";
import type { PartnerSnapshot } from "../partner.ts";
import { bobName, factsAnswer } from "./facts.ts";
import { envelopeNameFor } from "../envelopes.ts";
import { questionNamesPlace } from "../sales-tax-places.ts";
import { bobMentions, bobQuestionAmounts, bobQuestionSaysDay, guessToolCall } from "./guess.ts";
import { BOB_NO_NUMBERS_WORDS } from "./chips.ts";
import { explainFlagProblem, questionNarrowsFlags } from "./read-question.ts";
import { isPlainBorrowQuestion, parseBorrowQuestion } from "./borrow-question.ts";
import { yearReviewProblem } from "./year-review-question.ts";
import { taxesProblem } from "./tax-tool.ts";
import { buildPrompts, explainPrompt, parseToolCall, bobStripThinking } from "./prompts.ts";
import {
	bobQuestionSaysNoTax,
	bobRefusalFor,
	isPlainSpendQuestion,
	parseSpendQuestion,
} from "./spend-question.ts";
import { BOB_TOOLS, bobRoleMayUse, bobToolSpec, bobToolsForRole, type BobToolSpec } from "./specs.ts";
import { bobVerifiedAsker, runBobTool } from "./tools.ts";
import { mayBeWhatIfQuestion, parseWhatIfQuestion } from "./what-if-question.ts";
import { whatIfAnswer } from "./what-if-answer.ts";
import { validateAnswer } from "./validate.ts";
import {
	BOB_QUESTION_MAX,
	type BobAnswer,
	type BobAsker,
	type BobModel,
	type BobSnapshotLoader,
	type BobSnapshots,
	type BobToolCall,
	type BobToolName,
	type BobRole,
} from "./types.ts";

/** An answer Bob's core can make (the Worker adds "resting"). */
export type BobCoreAnswer = Extract<BobAnswer, { kind: "answer" | "refused" | "unavailable" }>;

/** How the answer was made. */
export type BobSource =
	/** No model call and no tool: a fixed refusal or limit. */
	| "rules"
	/** The tool's facts in the app's own words. */
	| "facts"
	/** The model's wording, which passed the validator. */
	| "model";

/** Why the answer is the facts and not the model's words (absent when nothing went wrong). */
export type BobFallback = "model-error" | "bad-tool-call" | "no-tool" | "invalid-text" | "tool-failed";

/** What a run did, for the Worker to count and log. Holds codes and numbers only, never the question or any text. */
export interface BobRun {
	readonly answer: BobCoreAnswer;
	readonly source: BobSource;
	readonly tool?: BobToolName;
	readonly fallback?: BobFallback;
	/** The validator's reason, or the tool-call problem, when that is why the model's words weren't used. */
	readonly detail?: string;
	/** Model calls started, including one that failed: each may cost neurons. */
	readonly modelCalls: number;
	/** Neurons the model reported, summed over the calls that reported a count (those calls' tokens are left out of `usage`). */
	readonly reportedNeurons: number;
	/** How many calls reported a neuron count. */
	readonly reportedCalls: number;
	/** Tokens summed over the calls that reported no neuron count. */
	readonly usage: { readonly inputTokens: number; readonly outputTokens: number };
	/**
	 * False when a call that reported no neuron count also reported no tokens (or failed), so what is known is a lower bound:
	 * count each such call (`modelCalls - reportedCalls` at most) at a worst case.
	 */
	readonly usageComplete: boolean;
}

/** A typed question and everything answering it needs; the model and snapshots are injected. */
export interface BobQuestionInput {
	readonly question: string;
	readonly asker: BobAsker;
	/** Loads the asker's own snapshots, only the ones a tool reads. */
	readonly snapshotFor: BobSnapshotLoader;
	readonly now: Date;
	readonly model: BobModel;
	/** The tool catalog; only a test passes one (to make a tool the admin's alone). */
	readonly catalog?: readonly BobToolSpec[];
}

/** Refuses a question over the length limit. */
export const BOB_QUESTION_TOO_LONG_WORDS = `Please keep your question under ${String(BOB_QUESTION_MAX)} characters.`;
/** Refuses an empty question. */
export const BOB_EMPTY_QUESTION_WORDS = "Ask me a question about your balances, envelopes, paydays or bills.";
/** Said when neither the model nor the keyword guess picks a tool. */
export const BOB_NO_TOOL_WORDS =
	"I couldn't tell which numbers you meant. Try one of the suggested questions, or ask it another way.";

/** What Bob can look at, for a question he can't map to a tool. */
const ALL_SCOPE =
	"I can look up balances, the tightest day and why, envelopes, funds, paydays, bills, spending insights, warning flags (and why one was raised) and your year in review, and report what the spend check says.";
/** Said to a role that may not use every tool (no tool is the admin's alone today, so nobody hears it yet). */
const SOME_SCOPE =
	"I can look up some of the household's numbers here, and report what the spend check says.";

/** What Bob can look at for a role, for a question he can't map to a tool. */
export const bobScopeWords = (role: BobRole, catalog: readonly BobToolSpec[] = BOB_TOOLS): string =>
	`${bobToolsForRole(role, catalog).length === catalog.length ? ALL_SCOPE : SOME_SCOPE} Try one of the suggested questions.`;

/** What Bob says when the model picked a tool the asker's role may not use (none today: both roles have every tool). */
export const bobNotForYouWords = (): string =>
	"That's not something I can show you here. Try one of the suggested questions.";

interface Tally {
	calls: number;
	input: number;
	output: number;
	neurons: number;
	reported: number;
	complete: boolean;
}

const run = (
	tally: Tally,
	answer: BobCoreAnswer,
	source: BobSource,
	extra: { tool?: BobToolName; fallback?: BobFallback; detail?: string } = {},
): BobRun => ({
	answer,
	source,
	...(extra.tool === undefined ? {} : { tool: extra.tool }),
	...(extra.fallback === undefined ? {} : { fallback: extra.fallback }),
	...(extra.detail === undefined ? {} : { detail: extra.detail }),
	modelCalls: tally.calls,
	reportedNeurons: tally.neurons,
	reportedCalls: tally.reported,
	usage: { inputTokens: tally.input, outputTokens: tally.output },
	usageComplete: tally.complete,
});

/** One model call, counted. Undefined when the model threw. */
async function ask(
	model: BobModel,
	messages: Parameters<BobModel["complete"]>[0],
	tally: Tally,
): Promise<string | undefined> {
	tally.calls += 1;
	try {
		const reply = await model.complete(messages);
		const usage = reply.usage;
		const neurons = reply.neurons;
		// The service's own neuron count is the real cost: take it and don't price the same call's tokens again.
		if (neurons !== undefined && Number.isFinite(neurons) && neurons >= 0) {
			tally.neurons += neurons;
			tally.reported += 1;
		} else if (
			usage !== undefined &&
			Number.isFinite(usage.inputTokens) &&
			Number.isFinite(usage.outputTokens)
		) {
			tally.input += usage.inputTokens;
			tally.output += usage.outputTokens;
		} else tally.complete = false;
		return reply.text;
	} catch {
		tally.complete = false;
		return undefined;
	}
}

async function load<T>(get: (() => T | Promise<T>) | undefined): Promise<T | undefined> {
	if (get === undefined) return undefined;
	try {
		return await get();
	} catch {
		return undefined;
	}
}

/** Why a spend check isn't about what the question says, or nothing when it is (or the call isn't a spend check). */
function spendProblem(call: BobToolCall, question: string, partner: PartnerSnapshot): string | undefined {
	if (call.tool !== "can_i_spend") return undefined;
	if (!bobQuestionAmounts(question).includes(call.amountCents)) return "amount-not-in-question";
	if (call.envelope !== undefined && !envelopeInQuestion(call.envelope, question, partner)) {
		return "envelope-not-in-question";
	}
	if (call.date !== undefined && !bobQuestionSaysDay(question, call.date)) return "date-not-in-question";
	if (call.tax === "none" && !bobQuestionSaysNoTax(question)) return "tax-not-in-question";
	if (call.place !== undefined && !questionNamesPlace(question, call.place)) return "place-not-in-question";
	return undefined;
}

/** Whether the question names the envelope the call picked: by what was picked, or (for an id) by the name the asker sees. */
function envelopeInQuestion(picked: string, question: string, partner: PartnerSnapshot): boolean {
	if (bobMentions(question, picked)) return true;
	const envelope = partner.ledger.envelopes.find((e) => e.id === picked);
	if (envelope === undefined) return false;
	const name = envelopeNameFor(envelope, partner.viewerId);
	return name !== undefined && bobMentions(question, name);
}

/** The snapshots a call reads, loaded now. `partner` is already in hand. */
async function snapshotsFor(
	call: BobToolCall,
	partner: BobSnapshots["partner"],
	loader: BobSnapshotLoader,
): Promise<BobSnapshots> {
	switch (bobToolSpec(call.tool).need) {
		case "partner":
			return partner === undefined ? {} : { partner };
		case "dashboard": {
			const dashboard = await load(loader.dashboard);
			return dashboard === undefined ? {} : { dashboard };
		}
		case "recurring": {
			const recurring = await load(loader.recurring);
			return recurring === undefined ? {} : { recurring };
		}
		case "insights": {
			const insights = await load(loader.insights);
			return insights === undefined ? {} : { insights };
		}
		case "flags": {
			const flags = await load(loader.flags);
			return flags === undefined ? {} : { flags };
		}
		case "year_review": {
			const yearReview = await load(loader.yearReview);
			return yearReview === undefined ? {} : { yearReview };
		}
		case "taxes": {
			const taxes = await load(loader.taxes);
			return taxes === undefined ? {} : { taxes };
		}
	}
}

/**
 * Answers a typed question. See the file's header for the flow. The asker's snapshots come from `snapshotFor` (shaped for
 * them, so what they may not see is already masked); a tool refuses a snapshot that isn't theirs. Never throws.
 */
export async function answerQuestion(input: BobQuestionInput): Promise<BobRun> {
	const tally: Tally = { calls: 0, input: 0, output: 0, neurons: 0, reported: 0, complete: true };
	try {
		return await answerWith(input, tally);
	} catch {
		// Anything unforeseen (a model that returns something that is not text, a snapshot that can't be read): Bob says he
		// can't read the numbers; the question and the error are never carried out.
		tally.complete = false;
		return run(tally, { kind: "unavailable", text: BOB_NO_NUMBERS_WORDS }, "rules", {
			fallback: "tool-failed",
			detail: "error",
		});
	}
}

/**
 * The deterministic route for a plain spend question (MR-182): `parseSpendQuestion` reads it, the spend check runs on the asker's
 * own snapshot and the answer is the check's own words (`factsAnswer`, with the tax line). No model is called. Nothing when the
 * question is not a plain spend check, or names a day or an envelope this can't read: the caller goes on as for any question.
 */
function spendQuestionRun(
	question: string,
	partner: PartnerSnapshot,
	asker: BobAsker,
	now: Date,
	tally: Tally,
): BobRun | undefined {
	if (!bobRoleMayUse(asker.role, "can_i_spend")) return undefined;
	let today: string | undefined;
	try {
		today = dateInZone(now, partner.timeZone);
	} catch {
		return undefined;
	}
	const names = partner.ledger.envelopes.flatMap((e) => {
		const name = envelopeNameFor(e, partner.viewerId);
		return name === undefined ? [] : [bobName(name)];
	});
	const parsed = parseSpendQuestion(question, { names, today: parseIsoDate(today) });
	if (parsed === undefined) return undefined;
	const result = runBobTool(parsed.call, { partner }, now, asker);
	if (!result.ok) {
		return run(tally, { kind: "unavailable", text: BOB_NO_NUMBERS_WORDS }, "rules", {
			tool: "can_i_spend",
			fallback: "tool-failed",
			detail: result.reason,
		});
	}
	return run(tally, factsAnswer(result.facts), "facts", { tool: "can_i_spend" });
}

/** What a Member is told when they ask whether a borrow works: the mortgage pot is the admin's. */
export const BOB_BORROW_ADMIN_WORDS = "Only an admin can plan a borrow from the mortgage pot.";

/**
 * The deterministic route for "can I borrow $150" (MR-285): `parseBorrowQuestion` reads it, core's `planBorrow` works it out
 * on the asker's own snapshot, and the answer is `borrowAnswerText`. Read-only: nothing is ever saved from here. A Member is
 * told it is the admin's. Nothing when the question names a day this can't read.
 */
function borrowQuestionRun(
	question: string,
	partner: PartnerSnapshot,
	asker: BobAsker,
	now: Date,
	tally: Tally,
): BobRun | undefined {
	let today: IsoDate;
	try {
		today = parseIsoDate(dateInZone(now, partner.timeZone));
	} catch {
		return undefined;
	}
	const parsed = parseBorrowQuestion(question, { today });
	if (parsed === undefined) return undefined;
	if (asker.role !== "admin") return run(tally, { kind: "answer", text: BOB_BORROW_ADMIN_WORDS }, "rules");
	const named = parsed.date === undefined || parsed.date === "today" ? today : parsed.date;
	const date = named === "tomorrow" ? addDays(today, 1) : isIsoDate(named) ? named : undefined;
	if (date === undefined) return undefined;
	const plan = planBorrow(partner.ledger, today, partner.cushionCents, { date, cents: parsed.cents });
	return run(tally, { kind: "answer", text: borrowAnswerText(plan) }, "facts");
}

/**
 * A plain spend question answered with no model, or nothing when the question is not one (then it goes the usual way). Loads only
 * Partner's snapshot, and only once the question reads as a spend check. The Worker calls this BEFORE it takes a place in the
 * model's daily allowance, so these questions cost no neurons and never count against it. Never throws.
 */
export async function answerSpendQuestion(
	input: Omit<BobQuestionInput, "model">,
): Promise<BobRun | undefined> {
	const tally: Tally = { calls: 0, input: 0, output: 0, neurons: 0, reported: 0, complete: true };
	try {
		const question = input.question.replace(/\s+/g, " ").trim();
		if (question === "" || question.length > BOB_QUESTION_MAX) return undefined;
		// The grammar first, with any day: most questions stop here and no data is read.
		if (bobRefusalFor(question) !== undefined) return undefined;
		const borrowing = isPlainBorrowQuestion(question);
		if (!borrowing && !isPlainSpendQuestion(question)) return undefined;
		const partner = await load(input.snapshotFor.partner);
		if (partner === undefined) {
			return run(tally, { kind: "unavailable", text: BOB_NO_NUMBERS_WORDS }, "rules", {
				fallback: "tool-failed",
				detail: "no-data",
			});
		}
		const asker = bobVerifiedAsker(input.asker, partner);
		return borrowing
			? borrowQuestionRun(question, partner, asker, input.now, tally)
			: spendQuestionRun(question, partner, asker, input.now, tally);
	} catch {
		return run(tally, { kind: "unavailable", text: BOB_NO_NUMBERS_WORDS }, "rules", {
			fallback: "tool-failed",
			detail: "error",
		});
	}
}

/**
 * The deterministic route for a plain what-if question (MR-302, MR-303): `parseWhatIfQuestion` reads it, core's `whatIf` runs it on the
 * asker's own snapshot (nothing is saved) and the answer is the view's own words. No model is called. Nothing when the question is not
 * a plain what-if.
 */
function whatIfQuestionRun(
	question: string,
	partner: PartnerSnapshot,
	asker: BobAsker,
	now: Date,
	tally: Tally,
): BobRun | undefined {
	let today: string | undefined;
	try {
		today = dateInZone(now, partner.timeZone);
	} catch {
		return undefined;
	}
	const people = partner.people.map((p) => ({ id: p.id, name: p.name }));
	const askerId = people.some((p) => p.id === asker.id) ? asker.id : undefined;
	const parsed = parseWhatIfQuestion(question, { people, ...(askerId === undefined ? {} : { askerId }) });
	if (parsed === undefined) return undefined;
	const day = parseIsoDate(today);
	const answer = whatIfAnswer(
		parsed,
		{ forecast: { ...partner.ledger, today: day }, people },
		day,
		people.at(0)?.name,
	);
	return run(
		tally,
		{ kind: "answer", text: answer.text, ...(answer.link === undefined ? {} : { link: answer.link }) },
		"facts",
	);
}

/**
 * A plain what-if question answered with no model, or nothing when the question is not one (then it goes the usual way). Loads only
 * Partner's snapshot, and only once the question reads as a what-if. Like {@link answerSpendQuestion} the Worker calls it BEFORE it
 * takes a place in the model's daily allowance. Never throws.
 */
export async function answerWhatIfQuestion(
	input: Omit<BobQuestionInput, "model">,
): Promise<BobRun | undefined> {
	const tally: Tally = { calls: 0, input: 0, output: 0, neurons: 0, reported: 0, complete: true };
	try {
		const question = input.question.replace(/\s+/g, " ").trim();
		if (question === "" || question.length > BOB_QUESTION_MAX) return undefined;
		if (bobRefusalFor(question) !== undefined) return undefined;
		// The grammar first, with nobody: most questions stop here and no data is read.
		if (!mayBeWhatIfQuestion(question)) return undefined;
		const partner = await load(input.snapshotFor.partner);
		if (partner === undefined) {
			return run(tally, { kind: "unavailable", text: BOB_NO_NUMBERS_WORDS }, "rules", {
				fallback: "tool-failed",
				detail: "no-data",
			});
		}
		return whatIfQuestionRun(question, partner, bobVerifiedAsker(input.asker, partner), input.now, tally);
	} catch {
		return run(tally, { kind: "unavailable", text: BOB_NO_NUMBERS_WORDS }, "rules", {
			fallback: "tool-failed",
			detail: "error",
		});
	}
}

async function answerWith(input: BobQuestionInput, tally: Tally): Promise<BobRun> {
	const { snapshotFor, now, model } = input;
	const question = input.question.replace(/\s+/g, " ").trim();
	if (question === "") return run(tally, { kind: "refused", text: BOB_EMPTY_QUESTION_WORDS }, "rules");
	if (question.length > BOB_QUESTION_MAX) {
		return run(tally, { kind: "refused", text: BOB_QUESTION_TOO_LONG_WORDS }, "rules");
	}
	const refusal = bobRefusalFor(question);
	if (refusal !== undefined) return run(tally, refusal, "rules", { detail: "refused" });

	const partner = await load(snapshotFor.partner);
	if (partner === undefined) {
		return run(tally, { kind: "unavailable", text: BOB_NO_NUMBERS_WORDS }, "rules", {
			fallback: "tool-failed",
			detail: "no-data",
		});
	}
	// What the asker may do is what the snapshot's own people say, never just the asker's word.
	const asker = bobVerifiedAsker(input.asker, partner);
	// A plain "can I spend $12.50" is the app's own spend check, answered from the facts: no model, no cost.
	const direct = spendQuestionRun(question, partner, asker, now, tally);
	if (direct !== undefined) return direct;
	const borrow = borrowQuestionRun(question, partner, asker, now, tally);
	if (borrow !== undefined) return borrow;
	const whatIfDirect = whatIfQuestionRun(question, partner, asker, now, tally);
	if (whatIfDirect !== undefined) return whatIfDirect;
	let today: string | undefined;
	try {
		today = dateInZone(now, partner.timeZone);
	} catch {
		today = undefined;
	}

	// 1. The model picks a tool.
	const picked = await ask(
		model,
		buildPrompts(question, asker, bobToolsForRole(asker.role, input.catalog), today),
		tally,
	);
	let call: BobToolCall | undefined;
	let fallback: BobFallback | undefined;
	let detail: string | undefined;
	if (picked === undefined) {
		fallback = "model-error";
	} else {
		const parsed = parseToolCall(picked, asker.role, input.catalog);
		if (parsed.ok) {
			// The model may not make up what a spend check is about: it takes the amount, the envelope and the day only
			// when the question itself gave them.
			const problem =
				spendProblem(parsed.call, question, partner) ??
				explainFlagProblem(parsed.call, question) ??
				yearReviewProblem(parsed.call, question) ??
				taxesProblem(parsed.call, question);
			if (problem === undefined) call = parsed.call;
			else {
				fallback = "bad-tool-call";
				detail = problem;
			}
		} else if (parsed.reason === "not-allowed") {
			return run(tally, { kind: "refused", text: bobNotForYouWords() }, "rules", {
				detail: "not-allowed",
				...(parsed.tool === undefined ? {} : { tool: parsed.tool }),
			});
		} else if (parsed.reason === "none") {
			return run(tally, { kind: "refused", text: bobScopeWords(asker.role, input.catalog) }, "rules", {
				detail: "none",
			});
		} else {
			fallback = "bad-tool-call";
			detail = parsed.reason;
		}
	}

	// A guess from keywords stands in when the model's pick is missing or unreadable.
	if (call === undefined) {
		const names = partner.ledger.envelopes.flatMap((e) => (e.private ? [] : [e.name]));
		call = guessToolCall(question, asker.role, names, input.catalog);
		// The guess can't carry a day or a kind, so for a question that names one the list is safer than the wrong flag explained.
		if (call?.tool === "explain_flag" && questionNarrowsFlags(question)) call = { tool: "flags" };
		if (call === undefined) {
			return run(tally, { kind: "unavailable", text: BOB_NO_TOOL_WORDS }, "rules", {
				fallback: fallback ?? "no-tool",
				...(detail === undefined ? {} : { detail }),
			});
		}
	}

	// 2. The tool runs.
	const snapshots = await snapshotsFor(call, partner, snapshotFor);
	const result = runBobTool(call, snapshots, now, asker, input.catalog);
	if (!result.ok) {
		return run(tally, { kind: "unavailable", text: BOB_NO_NUMBERS_WORDS }, "rules", {
			tool: call.tool,
			fallback: "tool-failed",
			detail: result.reason,
		});
	}
	const facts = result.facts;
	const own = factsAnswer(facts);
	const base = {
		tool: call.tool,
		...(fallback === undefined ? {} : { fallback }),
		...(detail === undefined ? {} : { detail }),
	};
	// A verdict is never reworded, and a fallback pick is not worth a second model call.
	if (!bobToolSpec(call.tool).explain || fallback !== undefined) return run(tally, own, "facts", base);

	// 3. The model words the facts; the validator keeps it honest.
	const worded = await ask(model, explainPrompt(question, facts), tally);
	if (worded === undefined) return run(tally, own, "facts", { tool: call.tool, fallback: "model-error" });
	const text = bobStripThinking(worded).replace(/\s+/g, " ").trim();
	const checked = validateAnswer(text, facts);
	if (!checked.ok)
		return run(tally, own, "facts", { tool: call.tool, fallback: "invalid-text", detail: checked.reason });
	return run(tally, { kind: "answer", text }, "model", { tool: call.tool });
}
