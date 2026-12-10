import { describe, expect, test } from "vitest";
import {
	askerLimitReached,
	BOB_MAX_OUTPUT_TOKENS,
	BOB_WORST_INPUT_TOKENS,
	capReached,
	dailyNeuronCap,
	DEFAULT_DAILY_NEURON_CAP,
	MAX_DAILY_NEURON_CAP,
	neuronsForTokens,
	neuronsOfRun,
	PER_ASKER_DAILY_LIMIT,
	WORST_CASE_CALL_NEURONS,
} from "../../src/bob/neurons.ts";

describe("neuronsForTokens", () => {
	test("prices a million tokens at the model's rate, in and out", () => {
		expect(neuronsForTokens(1_000_000, 0)).toBe(40_909);
		expect(neuronsForTokens(0, 1_000_000)).toBe(290_909);
		expect(neuronsForTokens(1_000_000, 1_000_000)).toBe(40_909 + 290_909);
		expect(neuronsForTokens(0, 0)).toBe(0);
	});

	test("rounds up: a single token is a whole neuron, never zero", () => {
		expect(neuronsForTokens(1, 0)).toBe(1);
		expect(neuronsForTokens(0, 1)).toBe(1);
		// 1,600 in + 260 out (a typical question): 65.45 + 75.64 = 141.09
		expect(neuronsForTokens(1_600, 260)).toBe(142);
	});

	test("matches the arithmetic written down in docs/bob.md", () => {
		// $0.45 / M in and $3.20 / M out, at $0.011 per 1,000 neurons.
		expect(Math.round(0.45 / 0.000011)).toBe(40_909);
		expect(Math.round(3.2 / 0.000011)).toBe(290_909);
	});
});

describe("the worst case", () => {
	test("is the longest prompt and the longest reply, 455 neurons", () => {
		expect(BOB_WORST_INPUT_TOKENS).toBe(4_000);
		expect(BOB_MAX_OUTPUT_TOKENS).toBe(1_000);
		expect(WORST_CASE_CALL_NEURONS).toBe(455);
		expect(WORST_CASE_CALL_NEURONS).toBe(neuronsForTokens(4_000, 1_000));
	});
});

describe("neuronsOfRun", () => {
	const usage = { inputTokens: 1_000, outputTokens: 100 };

	test("counts the tokens the model reported when every call reported them", () => {
		expect(
			neuronsOfRun({ modelCalls: 2, reportedNeurons: 0, reportedCalls: 0, usage, usageComplete: true }),
		).toBe(neuronsForTokens(1_000, 100));
	});

	test("books each call at its worst case when a count is missing, unless the tokens already cost more", () => {
		expect(
			neuronsOfRun({ modelCalls: 2, reportedNeurons: 0, reportedCalls: 0, usage, usageComplete: false }),
		).toBe(2 * WORST_CASE_CALL_NEURONS);
		expect(
			neuronsOfRun({
				modelCalls: 1,
				reportedNeurons: 0,
				reportedCalls: 0,
				usage: { inputTokens: 0, outputTokens: 0 },
				usageComplete: false,
			}),
		).toBe(WORST_CASE_CALL_NEURONS);
		const huge = { inputTokens: 100_000, outputTokens: 50_000 };
		expect(
			neuronsOfRun({
				modelCalls: 1,
				reportedNeurons: 0,
				reportedCalls: 0,
				usage: huge,
				usageComplete: false,
			}),
		).toBe(neuronsForTokens(100_000, 50_000));
	});
});

describe("neuronsOfRun with the model's own neuron counts", () => {
	const none = { inputTokens: 0, outputTokens: 0 };

	test("books exactly what the model reported, rounded up, when every call reported", () => {
		expect(
			neuronsOfRun({
				modelCalls: 2,
				reportedNeurons: 141.25,
				reportedCalls: 2,
				usage: none,
				usageComplete: true,
			}),
		).toBe(142);
		expect(
			neuronsOfRun({
				modelCalls: 2,
				reportedNeurons: 90,
				reportedCalls: 2,
				usage: none,
				usageComplete: true,
			}),
		).toBe(90);
	});

	test("adds the token estimate for the calls that reported no count", () => {
		expect(
			neuronsOfRun({
				modelCalls: 2,
				reportedNeurons: 60,
				reportedCalls: 1,
				usage: { inputTokens: 1_000, outputTokens: 100 },
				usageComplete: true,
			}),
		).toBe(60 + neuronsForTokens(1_000, 100));
	});

	test("books a call that reported nothing at its worst case, on top of what the others reported", () => {
		expect(
			neuronsOfRun({
				modelCalls: 2,
				reportedNeurons: 60,
				reportedCalls: 1,
				usage: none,
				usageComplete: false,
			}),
		).toBe(60 + WORST_CASE_CALL_NEURONS);
		// A failed call is in modelCalls but never in reportedCalls: it is booked at the worst case too.
		expect(
			neuronsOfRun({
				modelCalls: 2,
				reportedNeurons: 0,
				reportedCalls: 0,
				usage: none,
				usageComplete: false,
			}),
		).toBe(2 * WORST_CASE_CALL_NEURONS);
	});

	test("a reported count can't make a question look free when it reported nothing", () => {
		expect(
			neuronsOfRun({ modelCalls: 0, reportedNeurons: 0, reportedCalls: 0, usage: none, usageComplete: true }),
		).toBe(0);
	});
});

describe("dailyNeuronCap", () => {
	test("defaults to 8,000: 80% of the 10,000 free neurons", () => {
		expect(DEFAULT_DAILY_NEURON_CAP).toBe(8_000);
		expect(dailyNeuronCap(undefined)).toBe(8_000);
	});

	test("takes a plain whole number, including 0 and the largest allowed", () => {
		expect(dailyNeuronCap("500")).toBe(500);
		expect(dailyNeuronCap("0")).toBe(0);
		expect(dailyNeuronCap("12000")).toBe(12_000);
		expect(dailyNeuronCap(String(MAX_DAILY_NEURON_CAP))).toBe(MAX_DAILY_NEURON_CAP);
	});

	test.each([
		"",
		" ",
		"abc",
		"-1",
		"+5",
		"1.5",
		"1e3",
		"0x10",
		" 100",
		"100 ",
		"1,000",
		"99999999",
		"1000001",
		"9".repeat(400),
	])("falls back to the default for %j", (value) => {
		expect(dailyNeuronCap(value)).toBe(DEFAULT_DAILY_NEURON_CAP);
	});
});

describe("the limits", () => {
	test("the cap is reached AT the cap, not after it", () => {
		expect(capReached(7_999, 8_000)).toBe(false);
		expect(capReached(8_000, 8_000)).toBe(true);
		expect(capReached(8_001, 8_000)).toBe(true);
		expect(capReached(0, 0)).toBe(true);
	});

	test("an asker has 30 model-backed questions a day: the 31st rests", () => {
		expect(PER_ASKER_DAILY_LIMIT).toBe(30);
		expect(askerLimitReached(29)).toBe(false);
		expect(askerLimitReached(30)).toBe(true);
		expect(askerLimitReached(31)).toBe(true);
		expect(askerLimitReached(2, 3)).toBe(false);
		expect(askerLimitReached(3, 3)).toBe(true);
	});

	test("the default cap leaves headroom under the free allowance, and 30 typical questions fit inside it", () => {
		expect(DEFAULT_DAILY_NEURON_CAP).toBeLessThan(10_000);
		expect(PER_ASKER_DAILY_LIMIT * neuronsForTokens(1_600, 260)).toBeLessThan(DEFAULT_DAILY_NEURON_CAP);
	});
});

describe("the cost of one batch of tidying (CLEANUP_*)", () => {
	test("reserves one call's worst case: the longest prompt and the 2,000-token reply, under a typed question's two calls", async () => {
		const { CLEANUP_MAX_OUTPUT_TOKENS, CLEANUP_RESERVE_NEURONS, BOB_WORST_INPUT_TOKENS } =
			await import("../../src/bob/neurons.ts");
		expect(CLEANUP_MAX_OUTPUT_TOKENS).toBe(2_000);
		expect(CLEANUP_RESERVE_NEURONS).toBe(
			Math.ceil((BOB_WORST_INPUT_TOKENS * 40_909 + 2_000 * 290_909) / 1_000_000),
		);
		expect(CLEANUP_RESERVE_NEURONS).toBe(746);
	});
});
