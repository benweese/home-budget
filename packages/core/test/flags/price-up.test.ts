import { beforeEach, describe, expect, it } from "vitest";
import {
	FLAG_LIMITS,
	chargeStandsForItem,
	computeFlags,
	flagForViewer,
	isPriceWatched,
	priceUpFlags,
	priceUpReason,
	priceUpSeverity,
	risePercentOf,
	type FlagEntry,
	type FlagRecurring,
} from "../../src/index.ts";
import { chargesOf } from "../../src/flags/shared.ts";
import { TODAY, ago, bill, charge, d, input, resetIds, weekly } from "./support.ts";

beforeEach(resetIds);

const ITEM = "gazette";
const gazette = (over: Partial<FlagRecurring> = {}): FlagRecurring =>
	bill(ITEM, "Gargoyle Gazette", 999, { kind: "subscription", ...over });
/** A posted charge standing for the item, `days` days before today. */
const paid = (days: number, cents: number, over: Partial<FlagEntry> = {}): FlagEntry =>
	charge(ago(days), cents, "Gargoyle Gazette", {
		recurring: { itemId: ITEM, scheduled: ago(days) },
		...over,
	});
const run = (entries: FlagEntry[], recurring: FlagRecurring[] = [gazette()], over = {}) =>
	priceUpFlags(input({ entries, recurring, ...over }), FLAG_LIMITS);
/** The old charge a month ago and a new one on `cents` two days ago. */
const rise = (oldCents: number, newCents: number) => run([paid(33, oldCents), paid(2, newCents)]);

describe("price-up (MR-280)", () => {
	it("flags the first charge at a higher price, with the numbers and a sentence built from them", () => {
		const [flag] = rise(999, 1299);
		expect(flag).toMatchObject({
			rule: "price-up",
			severity: "medium",
			amountCents: -1299,
			date: ago(2),
			name: "Gargoyle Gazette",
			subject: { recurringId: ITEM },
			facts: {
				rule: "price-up",
				recurringId: ITEM,
				chargeCents: 1299,
				oldCents: 999,
				riseCents: 300,
				risePercent: 30,
				previousDate: ago(33),
			},
		});
		expect(flag?.title).toBe("The price went up");
		expect(flag?.chip).toBe("Flag: price went up");
		expect(flag?.reason).toBe(
			"Gargoyle Gazette went from $9.99 to $12.99 (up $3.00, 30%), compared with the charge on Sat, Oct 31.",
		);
		expect(flag?.id).toMatch(/^flag-price-up-[0-9a-z]{11}$/);
	});

	describe("the $1.00 and 5% limits", () => {
		it("flags a rise of exactly $1.00 that is also at least 5% (and not one cent less)", () => {
			expect(rise(2000, 2100)).toHaveLength(1);
			expect(rise(2000, 2099)).toHaveLength(0);
		});

		it("does not flag a rise of 99 cents even when it is over 5%", () => {
			expect(rise(1000, 1099)).toHaveLength(0);
			expect(rise(1000, 1100)).toHaveLength(1);
		});

		it("does not flag a $1.00 rise that is under 5%", () => {
			expect(rise(2100, 2200)).toHaveLength(0);
			expect(rise(2100, 2206)).toHaveLength(1);
		});

		it("flags a rise of exactly 5% that is at least $1.00 (and not a cent less)", () => {
			expect(rise(10_000, 10_500)).toHaveLength(1);
			expect(rise(10_000, 10_499)).toHaveLength(0);
		});

		it("does not flag a 5% rise that is under $1.00", () => {
			expect(rise(1500, 1575)).toHaveLength(0);
			expect(rise(1900, 2000)).toHaveLength(1);
		});

		it("never flags the same price, a lower price, or a refund", () => {
			expect(rise(999, 999)).toHaveLength(0);
			expect(rise(1299, 999)).toHaveLength(0);
			expect(run([paid(33, 999), paid(2, 1299, { amountCents: 1299 })])).toHaveLength(0);
			// A refund before it is no earlier price.
			expect(run([paid(33, 999, { amountCents: 999 }), paid(2, 1299)])).toHaveLength(0);
		});
	});

	describe("severity", () => {
		it("is medium at a rise of exactly $5.00, low a cent under (when it is under 20%)", () => {
			expect(rise(5000, 5500)[0]?.severity).toBe("medium");
			expect(rise(5000, 5499)[0]?.severity).toBe("low");
		});

		it("is medium at exactly 20%, low a cent under (when the rise is under $5.00)", () => {
			expect(rise(1000, 1200)[0]?.severity).toBe("medium");
			expect(rise(1000, 1199)[0]?.severity).toBe("low");
		});

		it("is never high", () => {
			expect(rise(100, 100_000)[0]?.severity).toBe("medium");
		});

		it("is pure integer maths", () => {
			expect(priceUpSeverity(1000, 1200, FLAG_LIMITS)).toBe("medium");
			expect(priceUpSeverity(1000, 1199, FLAG_LIMITS)).toBe("low");
			expect(risePercentOf(1000, 199)).toBe(19);
			expect(risePercentOf(1000, 200)).toBe(20);
			expect(risePercentOf(0, 200)).toBe(0);
			expect(priceUpReason(undefined, 999, 1299, 300, 30, d("2026-11-03"))).toContain("This item went from");
		});
	});

	describe("which charges and items count", () => {
		it("compares against the previous posted charge, not a planned one or one for another item", () => {
			const entries = [
				paid(70, 999),
				paid(33, 999, { status: "planned" }),
				charge(ago(20), 5000, "Other store", { recurring: { itemId: "other", scheduled: ago(20) } }),
				paid(2, 1299),
			];
			expect(run(entries)[0]?.facts).toMatchObject({ oldCents: 999, previousDate: ago(70) });
		});

		it("counts a bank line at the item's store that is linked to no item, and never one linked to another", () => {
			const unlinked = (days: number, cents: number) => charge(ago(days), cents, "Gargoyle Gazette");
			const [flag] = run([paid(33, 999), unlinked(2, 1299)]);
			expect(flag?.facts).toMatchObject({ recurringId: ITEM, chargeCents: 1299, oldCents: 999 });
			expect(run([unlinked(33, 999), unlinked(2, 1299)])).toHaveLength(1);
			const other = charge(ago(2), 1299, "Gargoyle Gazette", {
				recurring: { itemId: "other", scheduled: ago(2) },
			});
			expect(run([paid(33, 999), other])).toEqual([]);
			expect(run([paid(33, 999), charge(ago(2), 1299, "Elsewhere")])).toEqual([]);
		});

		it("reads a planned or pending new charge as no charge yet", () => {
			expect(run([paid(33, 999), paid(2, 1299, { status: "planned" })])).toEqual([]);
			expect(run([paid(33, 999), paid(2, 1299, { status: "charged" })])).toEqual([]);
		});

		it("needs two charges: a first charge is never a rise", () => {
			expect(run([paid(2, 1299)])).toEqual([]);
		});

		it("only flags a charge from the last 14 days (14 is in, 15 is out)", () => {
			expect(run([paid(50, 999), paid(14, 1299)])).toHaveLength(1);
			expect(run([paid(50, 999), paid(15, 1299)])).toEqual([]);
		});

		it("stops when the new price has repeated: the next charge is no rise", () => {
			expect(run([paid(63, 999), paid(33, 1299), paid(3, 1299)])).toEqual([]);
		});

		it("reads fixed bills and subscriptions, and leaves out variable bills, income, flex and a varying item", () => {
			const entries = [paid(33, 999), paid(2, 1299)];
			expect(run(entries, [gazette({ kind: "fixed" })])).toHaveLength(1);
			for (const kind of ["variable bill", "income", "transfer", "flex", "other"] as const) {
				expect(run(entries, [gazette({ kind })]), kind).toEqual([]);
			}
			expect(run(entries, [gazette({ varies: true })])).toEqual([]);
			// An item with no kind at all is not read either.
			const { id, name, amountCents, schedule } = gazette();
			expect(run(entries, [{ id, name, amountCents, schedule }])).toEqual([]);
			expect(isPriceWatched(gazette())).toBe(true);
			expect(isPriceWatched(gazette({ amountCents: 999 }))).toBe(false);
		});

		it("leaves out movements, mortgage entries and a fund's money back", () => {
			expect(run([paid(33, 999), paid(2, 1299, { movement: true })])).toEqual([]);
			expect(run([paid(33, 999), paid(2, 1299, { mortgage: "set-aside" })])).toEqual([]);
			expect(run([paid(33, 999), paid(2, 1299, { fundReturn: true })])).toEqual([]);
		});

		it("does not read two charges for one item on one day as a price", () => {
			expect(run([paid(33, 999), paid(2, 1299), paid(2, 1599)])).toEqual([]);
		});

		it("flags each recent rise, one per charge", () => {
			const flags = run([paid(40, 999), paid(12, 1299), paid(2, 1599)]);
			expect(flags.map((f) => f.facts)).toMatchObject([
				{ oldCents: 999, chargeCents: 1299 },
				{ oldCents: 1299, chargeCents: 1599 },
			]);
			expect(new Set(flags.map((f) => f.id)).size).toBe(2);
		});

		it("raises a new flag (a new id) when the earlier charge it was compared with is different", () => {
			const a = run([paid(33, 999), paid(2, 1299)])[0]?.id;
			resetIds();
			const b = run([paid(33, 1099), paid(2, 1299)])[0]?.id;
			expect(a).toBeDefined();
			expect(b).toBeDefined();
			expect(a).not.toBe(b);
		});

		it("gives the same flag the same id every time", () => {
			const entries = [paid(33, 999), paid(2, 1299)];
			expect(run(entries)[0]?.id).toBe(run(entries)[0]?.id);
		});
	});

	describe("what is private", () => {
		it("withholds the name from a person the charge is private to someone else from", () => {
			const entries = [paid(33, 999, { privateBy: "morticia" }), paid(2, 1299, { privateBy: "morticia" })];
			const [flag] = run(entries);
			if (flag === undefined) throw new Error("no flag");
			expect(flag.privateOwners).toEqual(["morticia"]);
			const seen = flagForViewer(flag, "gomez");
			expect(seen.hidden).toBe(true);
			expect(seen.name).toBeUndefined();
			expect(seen.reason).toContain("This item went from");
			expect(seen.reason).not.toContain("Gargoyle");
			expect(flagForViewer(flag, "morticia").name).toBe("Gargoyle Gazette");
		});

		it("does not read an earlier charge that is private to someone the new one is not private to", () => {
			expect(run([paid(33, 999, { privateBy: "morticia" }), paid(2, 1299)])).toEqual([]);
			// The other way round is fine: a private newer charge may be compared with a public earlier one.
			expect(run([paid(33, 999), paid(2, 1299, { privateBy: "morticia" })])).toHaveLength(1);
		});

		it("treats a charge on a private envelope as private to its maker", () => {
			const parts = [{ envelopeId: "secret", cents: 1299 }];
			const envelopes = [{ ...weekly("secret", "Secret", 5000), private: true, createdBy: "morticia" }];
			const [flag] = run([paid(33, 999, { parts }), paid(2, 1299, { parts })], [gazette()], { envelopes });
			expect(flag?.privateOwners).toEqual(["morticia"]);
		});

		it("keeps the id free of the item's name", () => {
			expect(run([paid(33, 999), paid(2, 1299)])[0]?.id).not.toMatch(/gazette|gargoyle/i);
		});
	});

	describe("with the other rules (MR-281)", () => {
		it("leaves a charge Bigger than usual to that rule", () => {
			const history = [60, 50, 40, 30].map((a) =>
				charge(ago(a), 2000, "Gargoyle Gazette", {
					recurring: { itemId: ITEM, scheduled: ago(a) },
				}),
			);
			const entries = [...history, paid(2, 9000)];
			const flags = computeFlags(input({ entries, recurring: [gazette()] }));
			expect(flags.map((f) => f.rule)).toEqual(["big-charge"]);
		});

		it("shows up in computeFlags beside the others, sorted with them", () => {
			const flags = computeFlags(input({ entries: [paid(33, 999), paid(2, 1299)], recurring: [gazette()] }));
			expect(flags.map((f) => f.rule)).toEqual(["price-up"]);
		});
	});

	it("TODAY is the household's Thursday", () => {
		expect(TODAY).toBe("2026-12-03");
	});
});

describe("the most specific item wins a charge", () => {
	const one = (entry: FlagEntry) => {
		const [c] = chargesOf([entry], [], TODAY);
		if (c === undefined) throw new Error("no charge");
		return c;
	};
	const items = [
		{ id: "plain", name: "Gargoyle" },
		{ id: "plus", name: "Gargoyle Plus" },
		{ id: "kids", name: "Gargoyle Kids" },
	];
	const owner = (store: string, list = items) =>
		list
			.filter((item) => chargeStandsForItem(item, one(charge(ago(3), 999, store)), list))
			.map((item) => item.id);

	it("gives a charge to the longest name it contains, and the plain name only when nothing longer fits", () => {
		expect(owner("Gargoyle Plus")).toEqual(["plus"]);
		expect(owner("Gargoyle Kids")).toEqual(["kids"]);
		expect(owner("Gargoyle")).toEqual(["plain"]);
		expect(owner("Gargoyle Plus Annual")).toEqual(["plus"]);
	});

	it("falls back to the plain item for a charge with a different second word", () => {
		expect(owner("Gargoyle Books")).toEqual(["plain"]);
	});

	it("does not guess when a short charge fits two longer items and no plain one", () => {
		expect(owner("Gargoyle", items.slice(1))).toEqual([]);
	});

	it("never gives a plain charge to a longer-named item, so ordinary purchases at that store raise no price flag", () => {
		const only = [{ id: "plus", name: "Gargoyle Plus" }];
		expect(owner("Gargoyle", only)).toEqual([]);
		const flags = run(
			[charge(ago(33), 535, "Gargoyle"), charge(ago(2), 9537, "Gargoyle")],
			[bill("plus", "Gargoyle Plus", 999, { kind: "subscription" })],
		);
		expect(flags).toEqual([]);
	});

	it("still takes a charge cut to the first words of a longer note-style item name", () => {
		const long = [{ id: "bulbs", name: "Electric (Fester's light bulbs)" }];
		expect(owner("Electric Festers Light", long)).toEqual(["bulbs"]);
	});

	it("keeps a short name (Gym) from matching inside a longer store name, and a three-word item from matching a shorter note", () => {
		expect(owner("Gymnasium Annual", [{ id: "gym", name: "Gym" }])).toEqual([]);
		expect(owner("Alpha Beta", [{ id: "abg", name: "Alpha Beta Gamma" }])).toEqual([]);
	});

	it("keeps a plain one-word store from matching a long item name that merely starts with it", () => {
		expect(owner("Gargoyle", [{ id: "long", name: "Gargoyle Plus Kids Annual" }])).toEqual([]);
		expect(owner("Gargo", [{ id: "long", name: "Gargoyle Plus Kids Annual" }])).toEqual([]);
	});

	it("prefers a name inside the charge over a longer name that holds the charge", () => {
		const list = [
			{ id: "plain", name: "Gargoyle" },
			{ id: "extra", name: "Gargoyle Plus Extra" },
		];
		expect(owner("Gargoyle Plus", list)).toEqual(["plain"]);
	});

	it("does not guess between two different names the charge contains equally", () => {
		const list = [
			{ id: "ab", name: "Alpha Beta" },
			{ id: "bg", name: "Beta Gamma" },
		];
		expect(owner("Alpha Beta Gamma", list)).toEqual([]);
	});

	it("keeps same-named items together (the Recurring page allows them)", () => {
		const twins = [
			{ id: "a", name: "Gargoyle" },
			{ id: "b", name: "Gargoyle" },
		];
		expect(owner("Gargoyle", twins)).toEqual(["a", "b"]);
	});

	it("raises one price flag for a charge even when two items share its name", () => {
		const twins = [
			bill("a", "Gargoyle", 999, { kind: "subscription" }),
			bill("b", "Gargoyle", 999, { kind: "subscription" }),
		];
		const flags = run([charge(ago(33), 999, "Gargoyle"), charge(ago(2), 1299, "Gargoyle")], twins);
		expect(flags).toHaveLength(1);
		expect(new Set(flags.map((f) => f.id)).size).toBe(1);
	});

	it("raises one price flag for a charge, not one per item", () => {
		const list = [
			bill("plain", "Gargoyle", 500, { kind: "subscription" }),
			bill("plus", "Gargoyle Plus", 999, { kind: "subscription" }),
		];
		const flags = run([charge(ago(33), 999, "Gargoyle Plus"), charge(ago(2), 1299, "Gargoyle Plus")], list);
		expect(flags.map((f) => f.subject.recurringId)).toEqual(["plus"]);
	});
});

describe("chargeStandsForItem (MR-280)", () => {
	const item = { id: ITEM, name: "Gargoyle Gazette" };
	const one = (entry: FlagEntry) => {
		const [c] = chargesOf([entry], [], TODAY);
		if (c === undefined) throw new Error("no charge");
		return c;
	};

	it("takes a charge linked to the item, whatever store it names", () => {
		expect(chargeStandsForItem(item, one(paid(3, 999, { merchant: "Some other words" })))).toBe(true);
	});

	it("takes a charge linked to no item when its store has the item's name", () => {
		expect(chargeStandsForItem(item, one(charge(ago(3), 999, "Gargoyle Gazette")))).toBe(true);
		expect(chargeStandsForItem(item, one(charge(ago(3), 999, "Gargoyle Gazette Inc")))).toBe(true);
	});

	it("never takes a charge linked to another item, or one at another store", () => {
		const other = charge(ago(3), 999, "Gargoyle Gazette", { recurring: { itemId: "x", scheduled: ago(3) } });
		expect(chargeStandsForItem(item, one(other))).toBe(false);
		expect(chargeStandsForItem(item, one(charge(ago(3), 999, "Hearse payment")))).toBe(false);
	});
});
