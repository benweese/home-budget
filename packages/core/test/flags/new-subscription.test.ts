import { beforeEach, describe, expect, it } from "vitest";
import {
	FLAG_LIMITS,
	cadenceOfGap,
	isKnownRecurring,
	newSubscriptionFlags,
	newSubscriptionReason,
	newSubscriptionSeverity,
	type FlagEntry,
} from "../../src/index.ts";
import { TODAY, ago, bill, charge, d, input, resetIds } from "./support.ts";

beforeEach(resetIds);

/** An older anchor so the record reaches back far enough for "new" to mean something. */
const anchor = (): FlagEntry => charge(ago(100), 1234, "Graveside Grocer");
const run = (entries: FlagEntry[], over = {}) =>
	newSubscriptionFlags(input({ entries: [anchor(), ...entries], ...over }), FLAG_LIMITS);

describe("new-subscription (MR-242)", () => {
	it("flags a store whose last charges are the same amount about a month apart", () => {
		const entries = [charge(ago(33), 999, "Crypt Streaming"), charge(ago(2), 999, "Crypt Streaming")];
		const [flag] = run(entries);
		expect(flag).toMatchObject({
			rule: "new-subscription",
			severity: "low",
			amountCents: -999,
			date: ago(2),
			facts: { rule: "new-subscription", chargeCents: 999, every: "month", times: 2 },
		});
		expect(flag?.reason).toBe(
			"Crypt Streaming has charged $9.99 twice, about monthly, since Sat, Oct 31, and it is not on your Recurring list.",
		);
	});

	it("counts at most the last three of a longer weekly run", () => {
		const entries = [22, 15, 8, 1].map((a) => charge(ago(a), 1250, "Moat Cleaning"));
		const [flag] = run(entries);
		expect(flag?.facts).toMatchObject({ every: "week", times: 3 });
	});

	it("needs the newest pair to be on a cadence: an odd last gap hides an older weekly pair", () => {
		const entries = [41, 34, 10].map((a) => charge(ago(a), 1250, "Moat Cleaning"));
		expect(run(entries)).toEqual([]);
	});

	it("flags a weekly run of three", () => {
		const entries = [14, 7, 0].map((a) => charge(ago(a + 1), 1250, "Moat Cleaning"));
		const [flag] = run(entries);
		expect(flag?.facts).toMatchObject({ every: "week", times: 3 });
		expect(flag?.reason).toContain("3 times, about weekly");
	});

	it("flags a yearly run when the record reaches far enough back to see two", () => {
		const entries = [
			charge(ago(366 + 40), 5000, "Anchor Co"),
			charge(ago(40), 5000, "Crypt Club"),
			charge(ago(40 + 365), 5000, "Crypt Club"),
		];
		// Two yearly charges mean the first is over a year old, so it is not "new": the yearly cadence is read, and the rule stays quiet.
		expect(newSubscriptionFlags(input({ entries }), FLAG_LIMITS)).toEqual([]);
		expect(cadenceOfGap(365)).toBe("year");
	});

	it("leaves a near miss: a different amount in the middle, a price that changed, or a gap that fits no cadence", () => {
		expect(run([charge(ago(33), 999, "Crypt Streaming"), charge(ago(2), 1099, "Crypt Streaming")])).toEqual(
			[],
		);
		resetIds();
		expect(run([charge(ago(20), 999, "Crypt Streaming"), charge(ago(2), 999, "Crypt Streaming")])).toEqual(
			[],
		);
		resetIds();
		// A price rise: the last two match each other (a monthly pair), the first one was a different amount.
		const flags = run([
			charge(ago(55), 899, "Crypt Streaming"),
			charge(ago(28), 999, "Crypt Streaming"),
			charge(ago(1), 999, "Crypt Streaming"),
		]);
		expect(flags).toHaveLength(1);
		expect(flags[0]?.facts).toMatchObject({ times: 2 });
	});

	it("needs two charges: one charge is not a pattern", () => {
		expect(run([charge(ago(2), 999, "Crypt Streaming")])).toEqual([]);
	});

	it("reads a first charge up to 60 days old and not 61", () => {
		const pair = (firstAgo: number): FlagEntry[] => [
			charge(ago(firstAgo), 999, "Crypt Streaming"),
			charge(ago(firstAgo - 30), 999, "Crypt Streaming"),
		];
		expect(run(pair(60))).toHaveLength(1);
		resetIds();
		expect(run(pair(61))).toEqual([]);
	});

	it("is not new when the store was charged earlier than 60 days ago, even at another amount", () => {
		const entries = [
			charge(ago(90), 400, "Crypt Streaming"),
			charge(ago(33), 999, "Crypt Streaming"),
			charge(ago(2), 999, "Crypt Streaming"),
		];
		expect(run(entries)).toEqual([]);
	});

	it("says nothing when the record is too short to know what is new: the first charge must come 30 days after the record starts", () => {
		const entries = [charge(ago(33), 999, "Crypt Streaming"), charge(ago(2), 999, "Crypt Streaming")];
		expect(newSubscriptionFlags(input({ entries }), FLAG_LIMITS)).toEqual([]);
		resetIds();
		const edge = (start: number): FlagEntry[] => [
			charge(ago(start), 100, "Anchor Co"),
			charge(ago(33), 999, "Crypt Streaming"),
			charge(ago(2), 999, "Crypt Streaming"),
		];
		expect(newSubscriptionFlags(input({ entries: edge(63) }), FLAG_LIMITS)).toHaveLength(1);
		resetIds();
		expect(newSubscriptionFlags(input({ entries: edge(62) }), FLAG_LIMITS)).toEqual([]);
	});

	it("leaves a store on the Recurring list alone, by name or by one name inside the other, and an entry that stands for an item", () => {
		const entries = [charge(ago(33), 999, "Crypt Streaming"), charge(ago(2), 999, "Crypt Streaming")];
		expect(run(entries, { recurring: [bill("s", "Crypt Streaming", 999)] })).toEqual([]);
		resetIds();
		expect(run(entries, { recurring: [bill("s", "Crypt Streaming and music", 999)] })).toEqual([]);
		resetIds();
		const linked = [
			charge(ago(33), 999, "Crypt Streaming", { recurring: { itemId: "s", scheduled: ago(33) } }),
			charge(ago(2), 999, "Crypt Streaming"),
		];
		expect(run(linked)).toEqual([]);
		expect(isKnownRecurring("gym", [bill("g", "Gymboree", 100)])).toBe(false);
		expect(isKnownRecurring("gymboree", [bill("g", "Gymboree Kids", 100)])).toBe(true);
	});

	it("leaves a run that has gone quiet: a weekly one last charged 15 days ago, a monthly one 41, a yearly one 381", () => {
		const weekly = (last: number): FlagEntry[] => [
			charge(ago(last + 14), 999, "Crypt Streaming"),
			charge(ago(last + 7), 999, "Crypt Streaming"),
			charge(ago(last), 999, "Crypt Streaming"),
		];
		expect(run(weekly(14))).toHaveLength(1);
		resetIds();
		expect(run(weekly(15))).toEqual([]);
		// A month or a year can only be quiet in a record whose "new" window is wider than the usual 60 days.
		const wide = { ...FLAG_LIMITS, newSubscription: { ...FLAG_LIMITS.newSubscription, firstSeenDays: 800 } };
		const long = (gap: number, last: number): FlagEntry[] => [
			charge(ago(last + gap), 999, "Crypt Streaming"),
			charge(ago(last), 999, "Crypt Streaming"),
		];
		const runWide = (entries: FlagEntry[]) =>
			newSubscriptionFlags(input({ entries: [charge(ago(900), 100, "Anchor Co"), ...entries] }), wide);
		resetIds();
		expect(runWide(long(30, 40))).toHaveLength(1);
		resetIds();
		expect(runWide(long(30, 41))).toEqual([]);
		resetIds();
		expect(runWide(long(365, 380))).toHaveLength(1);
		resetIds();
		expect(runWide(long(365, 381))).toEqual([]);
	});

	it("leaves charges under $3.00, plans, refunds and transfers alone", () => {
		expect(run([charge(ago(33), 299, "Crypt Streaming"), charge(ago(2), 299, "Crypt Streaming")])).toEqual(
			[],
		);
		resetIds();
		expect(
			run([charge(ago(33), 300, "Crypt Streaming"), charge(ago(2), 300, "Crypt Streaming")]),
		).toHaveLength(1);
		resetIds();
		expect(
			run([
				charge(ago(33), 999, "Crypt Streaming"),
				charge(ago(2), 999, "Crypt Streaming", { status: "planned" }),
			]),
		).toEqual([]);
		resetIds();
		expect(
			run([
				charge(ago(33), 999, "Crypt Streaming", { movement: true }),
				charge(ago(2), 999, "Crypt Streaming", { movement: true }),
			]),
		).toEqual([]);
	});

	it("grades the amount: $50.00 or more a time is medium", () => {
		expect(newSubscriptionSeverity(4999, FLAG_LIMITS)).toBe("low");
		expect(newSubscriptionSeverity(5000, FLAG_LIMITS)).toBe("medium");
	});

	it("lists the cadences by their gaps, with a little room for a month's length and a closed bank day", () => {
		expect([5, 6, 8, 9].map(cadenceOfGap)).toEqual([undefined, "week", "week", undefined]);
		expect([25, 26, 35, 36].map(cadenceOfGap)).toEqual([undefined, "month", "month", undefined]);
		expect([359, 360, 370, 371].map(cadenceOfGap)).toEqual([undefined, "year", "year", undefined]);
	});

	it("words it without the name for a private one", () => {
		expect(newSubscriptionReason(undefined, 999, "month", 2, d("2026-10-31"))).toBe(
			"This store has charged $9.99 twice, about monthly, since Sat, Oct 31, and it is not on your Recurring list.",
		);
		expect(TODAY).toBe(d("2026-12-03"));
	});

	it("makes its id from the entries, not from the store's name: a name can be looked up from a hash", () => {
		const entries = (name: string): FlagEntry[] => [
			anchor(),
			charge(ago(33), 999, name, { id: "sub-1" }),
			charge(ago(2), 999, name, { id: "sub-2" }),
		];
		const named = run(entries("Crypt Streaming"))[0];
		const other = run(entries("Gloom Music"))[0];
		expect(named?.id).toBe(other?.id);
		expect(named?.id).not.toBe(run(entries("Crypt Streaming").map((e) => ({ ...e, id: `x${e.id}` })))[0]?.id);
	});

	it("needs three charges to call a weekly habit a subscription: two coffees a week apart are not one", () => {
		const two = [8, 1].map((a) => charge(ago(a), 450, "Moat Cleaning"));
		expect(run(two)).toEqual([]);
		const three = [15, 8, 1].map((a) => charge(ago(a), 450, "Moat Cleaning"));
		expect(run(three)).toHaveLength(1);
	});

	it("one flag per store and amount: the id does not change as the run grows", () => {
		const first = run([
			charge(ago(58), 999, "Crypt Streaming", { id: "s1" }),
			charge(ago(28), 999, "Crypt Streaming", { id: "s2" }),
		]);
		const again = newSubscriptionFlags(
			input({
				entries: [
					anchor(),
					charge(ago(58), 999, "Crypt Streaming", { id: "s1" }),
					charge(ago(28), 999, "Crypt Streaming", { id: "s2" }),
					charge(ago(1), 999, "Crypt Streaming", { id: "s3" }),
				],
			}),
			FLAG_LIMITS,
		);
		expect(first).toHaveLength(1);
		expect(again).toHaveLength(1);
		expect(again[0]?.id).toBe(first[0]?.id);
	});
});
