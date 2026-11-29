import { describe, expect, it } from "vitest";
import {
	cardRowProblems,
	envelopeProblems,
	envelopeSummary,
	moveProblems,
	readNoteTags,
	resolveOwner,
	resolveSplit,
	scheduleProblems,
	dateInZone,
} from "@home-budget/core";
import {
	cards,
	demoToday,
	entries,
	envelopes,
	mortgageEntries,
	moves,
	ownerSettings,
	people,
	recurring,
	settings,
	tagVocabulary,
} from "../src/index.ts";

const wholeCents = (n: number): boolean => Number.isSafeInteger(n);

describe("the Addams household is valid by the core rules", () => {
	it("has one admin and one member", () => {
		expect(people.filter((p) => p.role === "admin").map((p) => p.id)).toEqual(["gomez"]);
		expect(people.filter((p) => p.role === "member").map((p) => p.id)).toEqual(["morticia"]);
	});

	it("uses a real time zone", () => {
		expect(() => dateInZone(new Date("2026-12-03T12:00:00Z"), settings.timeZone)).not.toThrow();
	});

	it("has no Cards registry, envelope, schedule or move problems", () => {
		expect(cardRowProblems(cards).size).toBe(0);
		expect(envelopeProblems(envelopes).size).toBe(0);
		for (const item of recurring) expect(scheduleProblems(item.schedule)).toEqual([]);
		for (const move of moves) expect(moveProblems(move, envelopes)).toEqual([]);
	});

	it("keeps every amount in whole cents", () => {
		const amounts = [
			...Object.values(settings).filter((v) => typeof v === "number"),
			...recurring.map((r) => r.amountCents),
			...entries.flatMap((e) => [e.amountCents, ...e.parts.map((p) => p.cents)]),
			...moves.map((m) => m.cents),
			...mortgageEntries.map((m) => m.amountCents),
		];
		expect(amounts.every(wholeCents)).toBe(true);
	});

	it("has entries whose parts add up, and whose note tags agree with their parts", () => {
		for (const entry of entries) {
			if (entry.parts.length === 0) continue;
			expect(resolveSplit(entry.amountCents, entry.parts)).toEqual({ parts: entry.parts });
			const tags = readNoteTags(entry.note, entry.amountCents, tagVocabulary);
			if (tags.envelopeParts) expect(tags.envelopeParts).toEqual(entry.parts);
			expect(tags.splitProblems).toEqual([]);
		}
	});

	it("has people, cards and owners that the owner rules know", () => {
		const ids = new Set([...people.map((p) => p.id), "household"]);
		for (const card of cards) expect(ids.has(card.owner)).toBe(true);
		for (const entry of entries) expect(ids.has(entry.owner)).toBe(true);
		const line = { bankLine: { virtualCard: false, cardPayment: false, last4: "1031" } };
		expect(resolveOwner(line, demoToday, cards, ownerSettings).owner).toBe("morticia");
	});

	it("opens the demo week with sensible envelope numbers", () => {
		const groceries = envelopes.find((e) => e.id === "groceries");
		if (!groceries) throw new Error("no groceries envelope");
		expect(envelopeSummary(groceries, demoToday, demoToday, entries, moves, envelopes)).toMatchObject({
			budget: 22_500,
			spent: 11_740,
			moved: 2_000,
			left: 12_760,
			over: false,
		});
	});
});
