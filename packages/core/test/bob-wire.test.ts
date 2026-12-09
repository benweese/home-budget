import { describe, expect, it } from "vitest";
import { BOB_QUESTION_MAX, BOB_TEXT_MAX } from "../src/index.ts";
import { bobAnswerSchema, bobAskBodySchema } from "../src/wire.ts";

describe("bobAskBodySchema", () => {
	it("takes a trimmed question", () => {
		expect(bobAskBodySchema.parse({ question: "  What is left?  " })).toEqual({ question: "What is left?" });
	});

	it("refuses an empty or blank question, one that is too long and anything else in the body", () => {
		for (const body of [
			{ question: "" },
			{ question: "   \n " },
			{ question: "x".repeat(BOB_QUESTION_MAX + 1) },
			{},
			{ question: 5 },
			{ question: "ok", asker: { role: "admin" } },
			{ question: "ok", channel: "discord" },
			"ok",
			null,
		]) {
			expect(bobAskBodySchema.safeParse(body).success).toBe(false);
		}
		expect(bobAskBodySchema.safeParse({ question: "x".repeat(BOB_QUESTION_MAX) }).success).toBe(true);
	});
});

describe("bobAnswerSchema", () => {
	it("takes each of the four answers", () => {
		for (const answer of [
			{ kind: "answer", text: "Hi." },
			{ kind: "refused", text: "No." },
			{ kind: "unavailable", text: "Later." },
			{ kind: "resting", text: "Resting.", resetsAt: "2026-12-04T00:00:00.000Z" },
		]) {
			expect(bobAnswerSchema.parse(answer)).toEqual(answer);
		}
	});

	it("refuses an unknown kind, a missing or odd field, empty or too long text and a bad instant", () => {
		for (const answer of [
			{ kind: "approved", text: "x" },
			{ kind: "answer" },
			{ kind: "answer", text: "" },
			{ kind: "answer", text: "x".repeat(BOB_TEXT_MAX + 1) },
			{ kind: "answer", text: "x", extra: 1 },
			{ kind: "resting", text: "x" },
			{ kind: "resting", text: "x", resetsAt: "tomorrow" },
			{ kind: "answer", text: "x", resetsAt: "2026-12-04T00:00:00.000Z" },
		]) {
			expect(bobAnswerSchema.safeParse(answer).success).toBe(false);
		}
	});
});
