import { describe, expect, it } from "vitest";
import { outcomeOfResult } from "../src/toast/toasts.ts";
import { TOAST_WORDS } from "../src/toast/toast-words.ts";

describe("outcomeOfResult", () => {
	const worked = ["saved", "removed"];

	it("a kind that worked says the page's own words", () => {
		expect(outcomeOfResult({ kind: "saved" }, "Back.", worked)).toEqual({ kind: "undone", message: "Back." });
	});

	it("stale and gone say the shared words", () => {
		expect(outcomeOfResult({ kind: "stale" }, "x", worked)).toEqual({
			kind: "refused",
			message: TOAST_WORDS.changedSince,
		});
		expect(outcomeOfResult({ kind: "gone" }, "x", worked)).toEqual({
			kind: "refused",
			message: TOAST_WORDS.gone,
		});
	});

	it("a refusal says its message, else its first field's words, else the shared words", () => {
		expect(
			outcomeOfResult({ kind: "refused", message: "Too long." } as { kind: string }, "x", worked),
		).toEqual({
			kind: "refused",
			message: "Too long.",
		});
		expect(
			outcomeOfResult(
				{
					kind: "refused",
					errors: { match: "Match is already used.", notes: "Too long." },
					first: "match",
				} as {
					kind: string;
				},
				"x",
				worked,
			),
		).toEqual({ kind: "refused", message: "Match is already used." });
		expect(outcomeOfResult({ kind: "refused" }, "x", worked)).toEqual({
			kind: "refused",
			message: TOAST_WORDS.refused,
		});
	});
});
