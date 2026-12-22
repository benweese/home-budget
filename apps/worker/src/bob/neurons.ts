/**
 * What Bob's model costs, in Workers AI neurons, and the daily limits that keep it inside the free allowance.
 * Pure: numbers in, numbers out (the table reads and writes are in `usage.ts`).
 *
 * The maths (Cloudflare's pricing page, checked 2026-12): Workers AI bills $0.011 per 1,000 neurons and gives every
 * account 10,000 free neurons a day. `@cf/qwen/qwen3.8-27b` costs $0.45 per million input tokens and $3.20 per million
 * output tokens, so a million tokens is 0.45 / 0.000011 = 40,909 neurons in and 3.20 / 0.000011 = 290,909 neurons out.
 * (Cached input is cheaper; counting it at the full price only overestimates.)
 *
 * A typical question is two calls: pick a tool (about 700 tokens in, 60 out) and word the facts (about 900 in, 200 out):
 * about 1,600 in and 260 out, so 65 + 76 = roughly 140 neurons. A call whose reply carries no token count is booked at its
 * worst case instead: the longest prompt Bob builds is under 4,000 tokens and `max_tokens` stops the reply at 1,000, so
 * 4,000 x 0.0409 + 1,000 x 0.2909 = 455 neurons.
 *
 * The cap defaults to 8,000 a day: 80% of the free allowance, so the last question to get in (it reserves its worst case, 910
 * neurons, before it runs and may take the day past the cap by less than that) or something else on the account using
 * Workers AI can't push the day past 10,000 and onto the paid rate. The cap's day is the UTC day, because that is when
 * Cloudflare's allowance starts over (00:00 UTC); the per-asker limit follows the household's day instead. That is about 55
 * typical questions, or 17 questions where every call is a worst case. Each person may also use 30 model-backed questions a day,
 * so one person can't spend the household's whole allowance (30 typical questions is about 4,200 neurons).
 */

/** Neurons per million tokens for `@cf/qwen/qwen3.8-27b`: price per million tokens / the price of one neuron. */
export const NEURONS_PER_MILLION_INPUT_TOKENS = 40_909;
export const NEURONS_PER_MILLION_OUTPUT_TOKENS = 290_909;

/** The longest reply a call may make (`max_tokens`): a reasoning model spends tokens thinking before it answers. */
export const BOB_MAX_OUTPUT_TOKENS = 1_000;
/** The most input a call is booked at when the model reports no count. Bob's own prompts are well under it. */
export const BOB_WORST_INPUT_TOKENS = 4_000;

const MILLION = 1_000_000;

/** Neurons for a count of tokens, rounded up (never under-counted). */
export const neuronsForTokens = (inputTokens: number, outputTokens: number): number =>
	Math.ceil(
		(inputTokens * NEURONS_PER_MILLION_INPUT_TOKENS + outputTokens * NEURONS_PER_MILLION_OUTPUT_TOKENS) /
			MILLION,
	);

/** One call booked at its worst case: the longest prompt and the longest reply. */
export const WORST_CASE_CALL_NEURONS = neuronsForTokens(BOB_WORST_INPUT_TOKENS, BOB_MAX_OUTPUT_TOKENS);

/** The most model calls one question makes: pick a tool, then word its facts (`answerQuestion` in core). */
export const MODEL_CALLS_PER_QUESTION = 2;
/** What a question reserves before the model is called: every call at its worst case. The real cost is booked after. */
export const QUESTION_RESERVE_NEURONS = MODEL_CALLS_PER_QUESTION * WORST_CASE_CALL_NEURONS;

/**
 * "Tidy up with Bob" (`cleanup.ts`) is ONE call per batch, so it books one call's worst case: a prompt of at most
 * {@link BOB_WORST_INPUT_TOKENS} (core caps a batch's item text at 7,000 characters, about 2,500 tokens, plus the rules) and a
 * reply of at most {@link CLEANUP_MAX_OUTPUT_TOKENS} (a reasoning model spends part of them thinking): 4,000 x 0.0409 +
 * 2,000 x 0.2909 = 746 neurons, against 910 for a typed question. A batch typically costs about 2,600 tokens in and 600 out.
 */
export const CLEANUP_MAX_OUTPUT_TOKENS = 2_000;
export const CLEANUP_RESERVE_NEURONS = neuronsForTokens(BOB_WORST_INPUT_TOKENS, CLEANUP_MAX_OUTPUT_TOKENS);

/**
 * The tax prefill (`tax-prefill.ts`) is ONE call too: at most 120 merchant names and 6,000 characters of them (about 2,000 tokens
 * with the rules) in, and a short JSON reply (a reasoning model spends part of the limit thinking) out. It is booked at the same
 * worst case as the tidy-up: 4,000 tokens in and 2,000 out = 746 neurons.
 */
export const PREFILL_MAX_OUTPUT_TOKENS = 2_000;
export const PREFILL_RESERVE_NEURONS = neuronsForTokens(BOB_WORST_INPUT_TOKENS, PREFILL_MAX_OUTPUT_TOKENS);

/** The household's daily neuron cap when nothing overrides it: 80% of the 10,000 free neurons. */
export const DEFAULT_DAILY_NEURON_CAP = 8_000;
/** A cap above this is a typo, not a plan: it would spend money. Beyond it the default is used. */
export const MAX_DAILY_NEURON_CAP = 1_000_000;
/** The most model-backed questions one asker may make in a household day. */
export const PER_ASKER_DAILY_LIMIT = 30;

/**
 * The daily cap from the optional `BOB_DAILY_NEURON_CAP` variable: a plain whole number (digits only) from 0 up to
 * {@link MAX_DAILY_NEURON_CAP} (0 turns the model off for free text). Anything else (missing, blank, a decimal, a sign, a
 * unit, a huge number) is the default.
 */
export function dailyNeuronCap(value: string | undefined): number {
	if (value === undefined || !/^\d+$/.test(value)) return DEFAULT_DAILY_NEURON_CAP;
	const cap = Number(value);
	return cap > MAX_DAILY_NEURON_CAP ? DEFAULT_DAILY_NEURON_CAP : cap;
}

/**
 * What a run of the model cost. The service's own neuron counts (`usage.neurons`) are summed over the calls that reported one
 * and rounded up once, on the sum (two calls of 10.4 book 21). Each of the other calls is priced from its tokens when it reported
 * them, and otherwise at the worst case (the larger of the two when some call is unknown).
 */
export function neuronsOfRun(run: {
	readonly modelCalls: number;
	readonly reportedNeurons: number;
	readonly reportedCalls: number;
	readonly usage: { readonly inputTokens: number; readonly outputTokens: number };
	readonly usageComplete: boolean;
}): number {
	const counted = neuronsForTokens(run.usage.inputTokens, run.usage.outputTokens);
	const unreported = Math.max(0, run.modelCalls - run.reportedCalls);
	const rest = run.usageComplete ? counted : Math.max(counted, unreported * WORST_CASE_CALL_NEURONS);
	return Math.ceil(run.reportedNeurons) + rest;
}

/**
 * True when the day's neurons have reached the cap. A question gets a place while they are UNDER it (`reserveAsk` in
 * `usage.ts` asks the same question in SQL, in one statement), so the total can pass the cap by less than one reserve.
 */
export const capReached = (spentToday: number, cap: number): boolean => spentToday >= cap;

/** True when this asker has used their model-backed questions for the day. */
export const askerLimitReached = (askedToday: number, limit: number = PER_ASKER_DAILY_LIMIT): boolean =>
	askedToday >= limit;
