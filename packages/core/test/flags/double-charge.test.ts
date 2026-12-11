import { beforeEach, describe, expect, it } from "vitest";
import {
	FLAG_LIMITS,
	doubleChargeFlags,
	doubleChargeReason,
	doubleChargeSeverity,
	type FlagEntry,
} from "../../src/index.ts";
import { TODAY, ago, bill, charge, d, input, resetIds } from "./support.ts";

beforeEach(resetIds);
const run = (entries: FlagEntry[], over = {}) => doubleChargeFlags(input({ entries, ...over }), FLAG_LIMITS);

describe("double-charge (MR-241)", () => {
	it("flags the same store and amount twice on one day, naming both entries", () => {
		const entries = [charge(ago(2), 4250, "Raven Eats"), charge(ago(2), 4250, "Raven Eats")];
		const [flag] = run(entries);
		expect(flag).toMatchObject({
			rule: "double-charge",
			severity: "medium",
			amountCents: -4250,
			date: ago(2),
			subject: { entryIds: entries.map((e) => e.id) },
			facts: { rule: "double-charge", chargeCents: 4250, firstDate: ago(2), secondDate: ago(2) },
		});
		expect(flag?.reason).toBe("Raven Eats charged $42.50 twice on Tue, Dec 1.");
	});

	it("also flags the same amount three days apart, and not four", () => {
		expect(run([charge(ago(5), 4250, "Raven Eats"), charge(ago(2), 4250, "Raven Eats")])).toHaveLength(1);
		resetIds();
		expect(run([charge(ago(6), 4250, "Raven Eats"), charge(ago(2), 4250, "Raven Eats")])).toEqual([]);
	});

	it("words two days: 'on Sat, Nov 28 and Tue, Dec 1'", () => {
		expect(doubleChargeReason("Raven Eats", 4250, d("2026-11-28"), d("2026-12-01"))).toBe(
			"Raven Eats charged $42.50 twice, on Sat, Nov 28 and Tue, Dec 1.",
		);
		expect(doubleChargeReason(undefined, 4250, d("2026-12-01"), d("2026-12-01"))).toContain(
			"this store charged",
		);
	});

	it("leaves two similar but different amounts alone", () => {
		expect(run([charge(ago(2), 4250, "Raven Eats"), charge(ago(2), 4251, "Raven Eats")])).toEqual([]);
	});

	it("needs the same store: the same amount at two stores is a coincidence", () => {
		expect(run([charge(ago(2), 4250, "Raven Eats"), charge(ago(2), 4250, "Gloom Coffee")])).toEqual([]);
	});

	it("leaves small charges alone: $9.99 twice is two coffees, $10.00 twice is flagged", () => {
		expect(run([charge(ago(2), 999, "Gloom Coffee"), charge(ago(2), 999, "Gloom Coffee")])).toEqual([]);
		resetIds();
		expect(run([charge(ago(2), 1000, "Gloom Coffee"), charge(ago(2), 1000, "Gloom Coffee")])).toHaveLength(1);
	});

	it("is not read for a plan, money in, a transfer or a payment app", () => {
		const twice = (over: Partial<FlagEntry>): FlagEntry[] => [
			charge(ago(2), 4250, "Raven Eats", over),
			charge(ago(2), 4250, "Raven Eats", over),
		];
		expect(run(twice({ status: "planned" }))).toEqual([]);
		expect(run(twice({ amountCents: 4250 }))).toEqual([]);
		expect(run(twice({ movement: true }))).toEqual([]);
		expect(run([charge(ago(2), 4250, "Venmo"), charge(ago(2), 4250, "Venmo")])).toEqual([]);
	});

	it("is not read for a charge older than 14 days", () => {
		expect(run([charge(ago(15), 4250, "Raven Eats"), charge(ago(14), 4250, "Raven Eats")])).toHaveLength(1);
		resetIds();
		expect(run([charge(ago(16), 4250, "Raven Eats"), charge(ago(15), 4250, "Raven Eats")])).toEqual([]);
	});

	it("leaves an entry split across envelopes alone: a split is deliberate", () => {
		const split: Partial<FlagEntry> = {
			parts: [
				{ envelopeId: "groceries", cents: 2250 },
				{ envelopeId: "shopping", cents: 2000 },
			],
		};
		expect(
			run([charge(ago(2), 4250, "Raven Eats", split), charge(ago(2), 4250, "Raven Eats", split)]),
		).toEqual([]);
	});

	it("still flags a fund-tagged pair", () => {
		const fund: Partial<FlagEntry> = { parts: [{ envelopeId: "gifts", cents: 4250 }] };
		expect(
			run([charge(ago(2), 4250, "Raven Eats", fund), charge(ago(2), 4250, "Raven Eats", fund)]),
		).toHaveLength(1);
	});

	it("is quiet for a recurring item posting twice on its own schedule (two different times the item falls)", () => {
		const link = (scheduled: string): Partial<FlagEntry> => ({
			recurring: { itemId: "water", scheduled: d(scheduled) },
		});
		const entries = [
			charge("2026-12-01", 7800, "Water", link("2026-12-01")),
			charge("2026-12-02", 7800, "Water", link("2026-12-02")),
		];
		expect(run(entries)).toEqual([]);
		resetIds();
		// The same occurrence twice is a double charge, whatever the item.
		const same = [
			charge("2026-12-01", 7800, "Water", link("2026-12-01")),
			charge("2026-12-01", 7800, "Water", link("2026-12-01")),
		];
		expect(run(same)).toHaveLength(1);
		resetIds();
		// A linked entry and an unlinked repeat: the repeat is the double.
		expect(
			run([charge("2026-12-01", 7800, "Water", link("2026-12-01")), charge("2026-12-01", 7800, "Water")]),
		).toHaveLength(1);
	});

	it("is quiet when a Recurring item named like the store falls on both days (a weekly bill and its shift)", () => {
		const weeklyBill = bill("gym", "Gym", 4000, {
			schedule: { unit: "week", every: 1, weekday: 3, start: d("2026-01-07"), shift: "none" },
		});
		// Weekly items fall a week apart, so two days apart is not both on schedule: still flagged.
		expect(
			run([charge("2026-11-30", 4000, "Gym"), charge("2026-12-02", 4000, "Gym")], {
				recurring: [weeklyBill],
			}),
		).toHaveLength(1);
		resetIds();
		const daily = bill("gym", "Gym", 4000, {
			schedule: { unit: "week", every: 1, weekday: 3, start: d("2026-01-07"), shift: "before" },
		});
		const twiceMonthly = [
			{
				...daily,
				id: "gym-a",
				schedule: {
					unit: "month" as const,
					every: 1,
					day: 1,
					start: d("2026-01-01"),
					shift: "none" as const,
				},
			},
			{
				...daily,
				id: "gym-b",
				schedule: {
					unit: "month" as const,
					every: 1,
					day: 3,
					start: d("2026-01-01"),
					shift: "none" as const,
				},
			},
		];
		expect(
			run([charge("2026-12-01", 4000, "Gym"), charge("2026-12-03", 4000, "Gym")], {
				recurring: twiceMonthly,
			}),
		).toEqual([]);
	});

	it("reads a charge a day off its schedule as on schedule (a weekend shift), and two days off as not", () => {
		const first = bill("gym-a", "Gym", 4000, {
			schedule: { unit: "month", every: 1, day: 26, start: d("2026-01-01"), shift: "none" },
		});
		const second = { ...first, id: "gym-b", schedule: { ...first.schedule, day: 28 } };
		expect(
			run([charge("2026-11-27", 4000, "Gym"), charge("2026-11-29", 4000, "Gym")], {
				recurring: [first, second],
			}),
		).toEqual([]);
		resetIds();
		expect(
			run([charge("2026-11-29", 4000, "Gym"), charge("2026-12-01", 4000, "Gym")], {
				recurring: [first],
			}),
		).toHaveLength(1);
	});

	it("a name that only contains the item's name is not the item", () => {
		const item = bill("gym", "Gym", 4000, {
			schedule: { unit: "month", every: 1, day: 1, start: d("2026-01-01"), shift: "none" },
		});
		expect(
			run([charge("2026-11-30", 4000, "Gymboree"), charge("2026-12-01", 4000, "Gymboree")], {
				recurring: [item],
			}),
		).toHaveLength(1);
	});

	it("grades the amount: $100.00 or more is high", () => {
		expect(doubleChargeSeverity(9999, FLAG_LIMITS)).toBe("medium");
		expect(doubleChargeSeverity(10000, FLAG_LIMITS)).toBe("high");
	});

	it("pairs each repeat with the nearest earlier charge; a third one is its own flag", () => {
		const entries = [
			charge(ago(3), 4250, "Raven Eats"),
			charge(ago(2), 4250, "Raven Eats"),
			charge(ago(1), 4250, "Raven Eats"),
		];
		const flags = run(entries);
		expect(flags).toHaveLength(2);
		expect(flags.map((f) => f.subject.entryIds)).toEqual([
			[entries[0]?.id, entries[1]?.id],
			[entries[1]?.id, entries[2]?.id],
		]);
	});

	it("flags across a clock change by calendar days", () => {
		const today = d("2026-11-02");
		const entries = [charge("2026-10-31", 4250, "Raven Eats"), charge("2026-11-01", 4250, "Raven Eats")];
		expect(doubleChargeFlags(input({ today, entries }), FLAG_LIMITS)).toHaveLength(1);
		expect(TODAY).toBe(d("2026-12-03"));
	});
});
