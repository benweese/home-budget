import { describe, expect, it } from "vitest";
import { ENTRY_KINDS, RECURRING_ITEM_KINDS, entryKindOf } from "../src/index.ts";

describe("entryKindOf", () => {
	it("gives each recurring kind its words: both bills are Bill, flex spending is Other", () => {
		const read = (kind: (typeof RECURRING_ITEM_KINDS)[number]) =>
			entryKindOf({ recurringKind: kind, movement: false, amountCents: -100 })?.id;
		expect(RECURRING_ITEM_KINDS.map(read)).toEqual([
			"bill",
			"bill",
			"other",
			"subscription",
			"transfer",
			"income",
			"other",
		]);
	});

	it("puts a recurring item's kind before everything else", () => {
		expect(entryKindOf({ recurringKind: "subscription", movement: true, amountCents: 900 })?.id).toBe(
			"subscription",
		);
		expect(entryKindOf({ recurringKind: "fixed", movement: false, amountCents: 900 })?.id).toBe("bill");
	});

	it("reads a movement as a Transfer, and hand-typed money in (no recurring item) as Money in", () => {
		expect(entryKindOf({ movement: true, amountCents: -500 })).toBe(ENTRY_KINDS.transfer);
		expect(entryKindOf({ movement: true, amountCents: 500 })).toBe(ENTRY_KINDS.transfer);
		expect(entryKindOf({ movement: false, amountCents: 1 })).toBe(ENTRY_KINDS.moneyIn);
		expect(ENTRY_KINDS.moneyIn.label).toBe("Money in");
	});

	it("keeps the word Income for a recurring item of kind income, whatever the line's sign", () => {
		expect(entryKindOf({ recurringKind: "income", movement: false, amountCents: 5_000 })).toBe(
			ENTRY_KINDS.income,
		);
		expect(entryKindOf({ recurringKind: "income", movement: false, amountCents: -5_000 })?.label).toBe(
			"Income",
		);
		// A refund typed in by hand is not income: it is only money that came in.
		expect(entryKindOf({ movement: false, amountCents: 5_000 })?.label).not.toBe("Income");
	});

	it("never guesses: money out with no item and no movement, and a zero line, have no kind", () => {
		expect(entryKindOf({ movement: false, amountCents: -1 })).toBeUndefined();
		expect(entryKindOf({ movement: false, amountCents: 0 })).toBeUndefined();
	});

	it("says its words", () => {
		expect(Object.values(ENTRY_KINDS).map((k) => k.label)).toEqual([
			"Bill",
			"Subscription",
			"Income",
			"Money in",
			"Transfer",
			"Other",
		]);
	});
});
