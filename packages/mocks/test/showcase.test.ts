import { cardRowProblems, envelopeProblems, scheduleProblems } from "@home-budget/core";
import { describe, expect, it } from "vitest";
import {
	cards,
	receiptFixtures,
	showcaseEnvelopeFacts,
	showcaseLedgerSnapshot,
	showcaseRecurringRecords,
} from "../src/index.ts";

describe("the public demo's household is valid by the core rules", () => {
	const { ledger } = showcaseLedgerSnapshot("gomez");

	it("has no envelope or schedule problems, and no id twice", () => {
		expect(cardRowProblems(cards).size).toBe(0);
		expect(envelopeProblems(ledger.envelopes).size).toBe(0);
		for (const rule of ledger.recurring) expect(scheduleProblems(rule.schedule)).toEqual([]);
		for (const ids of [ledger.entries, showcaseRecurringRecords()].map((rows) => rows.map((r) => r.id))) {
			expect(new Set(ids).size).toBe(ids.length);
		}
	});

	it("splits every envelope line into whole cents that fit the line", () => {
		for (const entry of ledger.entries) {
			const parts = entry.parts.reduce((sum, p) => sum + p.cents, 0);
			expect(Number.isSafeInteger(entry.amountCents), entry.id).toBe(true);
			expect(parts <= Math.abs(entry.amountCents), entry.id).toBe(true);
		}
	});

	it("draws the reunion down by the line on the Ledger, once", () => {
		const facts = showcaseEnvelopeFacts().filter((f) => f.id === "reunion");
		expect(facts).toHaveLength(1);
		expect(facts[0]).toMatchObject({ amountCents: 60_000, spentCents: 14_550, leftCents: 45_450 });
	});

	it("has the charge behind every attached receipt, for the same money", () => {
		for (const receipt of receiptFixtures("list")) {
			if (receipt.entryId === null) continue;
			const entry = ledger.entries.find((e) => e.id === receipt.entryId);
			expect(entry?.amountCents, receipt.id).toBe(-(receipt.totalCents ?? 0));
		}
	});

	it("keeps Morticia's Private line withheld from Gomez, and Gomez's envelope from Morticia", () => {
		expect(ledger.entries.some((e) => e.note === "Birthday present for Gomez")).toBe(false);
		const hers = showcaseLedgerSnapshot("morticia");
		expect(JSON.stringify(hers)).not.toContain("train set");
	});
});
