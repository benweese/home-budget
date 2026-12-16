import { describe, expect, it } from "vitest";
import { BOB_QUESTION_MAX, BOB_TEXT_MAX } from "../src/index.ts";
import { isWhatIfLinkPath } from "../src/bob/wire.ts";
import {
	bobAnswerSchema,
	bobAskBodySchema,
	bobProposalIdSchema,
	bobProposalPayloadSchema,
	bobProposalResultSchema,
} from "../src/wire.ts";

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

describe("an answer's link", () => {
	const link = (path: string) => ({ kind: "answer", text: "x", link: { label: "Open", path } });

	it("takes the What if page, alone or with a plain query", () => {
		for (const path of ["/what-if", "/what-if?", "/what-if?raise=5", "/what-if?cut=a_b-c.d,50&skip=x%20y"]) {
			expect(bobAnswerSchema.safeParse(link(path)).success).toBe(true);
		}
	});

	it("refuses anything else: another page, a path under it, a fragment, whitespace or other characters", () => {
		for (const path of [
			"/what-iffy",
			"/what-if/../x",
			"/what-if#frag",
			"/what-if?a=1#frag",
			"/what-if?a=b c",
			"/what-if?a=\n",
			"/what-if?a=<b>",
			"/what-if?a=/x",
			"//evil.example.com",
			"https://example.com/what-if",
			"/other",
		]) {
			expect(bobAnswerSchema.safeParse(link(path)).success).toBe(false);
		}
	});

	it("reads a very long query in one pass", () => {
		expect(isWhatIfLinkPath(`/what-if?${"a".repeat(2_000)}!`)).toBe(false);
	});
});

describe("held proposals on the wire", () => {
	const id = "bp_abcdefghijklmnopqrstuv";
	const choice = { id, label: "Add the charge", text: "Add $1.00." };
	const proposal = {
		kind: "proposal",
		text: "Here it is.",
		choices: [choice],
		expiresAt: "2026-12-03T15:15:00.000Z",
	};

	it("a proposal answer takes one or more choices with real ids, and nothing odd", () => {
		expect(bobAnswerSchema.parse(proposal)).toEqual(proposal);
		for (const bad of [
			{ ...proposal, choices: [] },
			{ ...proposal, choices: [{ ...choice, id: "bp_short" }] },
			{ ...proposal, choices: [{ ...choice, id: "xx_abcdefghijklmnopqrstuv" }] },
			{ ...proposal, choices: [{ ...choice, extra: 1 }] },
			{ ...proposal, expiresAt: "soon" },
			{ ...proposal, extra: 1 },
		]) {
			expect(bobAnswerSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
		}
	});

	it("an id is 'bp_' and 22 URL-safe characters", () => {
		expect(bobProposalIdSchema.safeParse(id).success).toBe(true);
		for (const bad of [
			"",
			"bp_",
			`${id}x`,
			"bp_abcdefghijklmnopqrstu!",
			"BP_abcdefghijklmnopqrstuv",
			"bp_abcdefghijklmnopqrstu ",
		]) {
			expect(bobProposalIdSchema.safeParse(bad).success, bad).toBe(false);
		}
	});

	it("a press answer is saved (with an optional Undo) or one of the refusals, each with words", () => {
		const undo = { id, label: "Undo", text: "Take it back." };
		expect(bobProposalResultSchema.parse({ result: "saved", message: "Done." })).toEqual({
			result: "saved",
			message: "Done.",
		});
		expect(bobProposalResultSchema.parse({ result: "saved", message: "Done.", undo })).toMatchObject({
			undo,
		});
		for (const result of ["refused", "expired", "cancelled", "not-yours", "gone"]) {
			expect(bobProposalResultSchema.safeParse({ result, message: "Words." }).success, result).toBe(true);
			expect(bobProposalResultSchema.safeParse({ result, undo }).success, result).toBe(false);
		}
		expect(bobProposalResultSchema.safeParse({ result: "approved", message: "x" }).success).toBe(false);
	});

	it("a stored payload is a plan write, a charge or an undo of a charge, and no model-made key gets through", () => {
		const charge = { kind: "charge", request: { amountCents: 100, note: "Cafe", date: "2026-12-03" } };
		expect(bobProposalPayloadSchema.safeParse(charge).success).toBe(true);
		expect(bobProposalPayloadSchema.safeParse({ kind: "undo-charge", entryId: "entry-bob-x" }).success).toBe(
			true,
		);
		for (const bad of [
			{ kind: "charge", request: { amountCents: 1.5, note: "Cafe", date: "2026-12-03" } },
			{ kind: "charge", request: { amountCents: -1, note: "Cafe", date: "2026-12-03" } },
			{ kind: "charge", request: { amountCents: 100, note: "Cafe", date: "2026-12-03", ownerId: "gomez" } },
			{ kind: "charge", request: { amountCents: 100, note: "Cafe", date: "tomorrow" } },
			{ kind: "transfer", request: {} },
		]) {
			expect(bobProposalPayloadSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
		}
	});
});
