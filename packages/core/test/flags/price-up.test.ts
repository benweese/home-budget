import { beforeEach, describe, expect, it } from "vitest";
import {
	FLAG_LIMITS,
	computeFlags,
	flagsFor,
	priceUpFlags,
	priceUpReason,
	priceUpSeverity,
	risePercentOf,
	type FlagEntry,
} from "../../src/index.ts";
import { TODAY, ago, bill, charge, d, input, resetIds } from "./support.ts";

beforeEach(resetIds);

const STORE = "Graveside Streaming";
/** Charges at `store` of the given amounts on the given days ago (oldest first in the list is not needed: the rule sorts). */
const at = (days: readonly number[], cents: readonly number[], store = STORE): FlagEntry[] =>
	days.map((n, i) => charge(ago(n), cents.at(i) ?? 0, store));
const run = (entries: FlagEntry[], over = {}) => priceUpFlags(input({ entries, ...over }), FLAG_LIMITS);
/** A monthly store: two charges at `old`, 31 and 62 days back, then one at `now` yesterday-ish (a 30-day gap). */
const monthly = (old: number, now: number, lastAgo = 1): FlagEntry[] =>
	at([lastAgo + 61, lastAgo + 30, lastAgo], [old, old, now]);

describe("price-up (MR-252)", () => {
	it("flags the first charge at a higher price, in words, with the new charge as its amount", () => {
		const [flag] = run(monthly(999, 1299));
		expect(flag).toMatchObject({
			rule: "price-up",
			title: "A subscription's price went up",
			chip: "Flag: price went up",
			severity: "medium",
			amountCents: -1299,
			date: ago(1),
			name: STORE,
			subject: { entryIds: ["e003"] },
			facts: {
				rule: "price-up",
				chargeCents: 1299,
				oldCents: 999,
				riseCents: 300,
				risePercent: 30,
				every: "month",
				oldTimes: 2,
				lastOldDate: ago(31),
			},
		});
		expect(flag?.reason).toBe("Graveside Streaming went from $9.99 to $12.99 (up $3.00, 30%).");
		expect(flag?.masked.reason).toBe("This store went from $9.99 to $12.99 (up $3.00, 30%).");
	});

	it("reads three old charges as three, and a longer run as the charges since the price last changed", () => {
		const [flag] = run(at([92, 61, 30, 1], [999, 999, 999, 1299]));
		expect(flag?.facts).toMatchObject({ oldTimes: 3 });
		resetIds();
		const [changed] = run(at([123, 92, 61, 30, 1], [799, 999, 999, 999, 1299]));
		expect(changed?.facts).toMatchObject({ oldTimes: 3, oldCents: 999 });
	});

	describe("the rise: $1.00 and 5% of the old amount, both", () => {
		const rise = (old: number, now: number) => run(monthly(old, now));
		it("flags exactly $1.00 when that is exactly 5% or more, in cents", () => {
			expect(rise(2000, 2100)).toHaveLength(1); // exactly $1.00 and exactly 5%
			resetIds();
			expect(rise(1999, 2099)).toHaveLength(1); // $1.00, 5.002%
		});
		it("leaves $0.99 alone", () => {
			expect(rise(500, 599)).toEqual([]); // $0.99, 19.8%: the dollar fails
			resetIds();
			expect(rise(500, 600)).toHaveLength(1); // $1.00, 20%
		});
		it("leaves 4.99% alone, however many dollars", () => {
			expect(rise(4000, 4199)).toEqual([]); // $1.99, 4.975%
			resetIds();
			expect(rise(4000, 4200)).toHaveLength(1); // $2.00, exactly 5%
			resetIds();
			expect(rise(2001, 2101)).toEqual([]); // $1.00, 4.998%: the percent fails by one cent
			resetIds();
			expect(rise(2000, 2099)).toEqual([]); // $0.99, 4.95%
		});
		it("leaves a price that stayed or went down alone", () => {
			expect(rise(1299, 1299)).toEqual([]);
			resetIds();
			expect(rise(1299, 999)).toEqual([]);
			resetIds();
			expect(rise(1299, 1298)).toEqual([]);
		});
	});

	describe("severity: never high, medium at $5.00 or 20%", () => {
		it("is low below both and medium at either, in cents", () => {
			// $1.00 to $4.99 and under 20%: low.
			expect(priceUpSeverity(2000, 2100, FLAG_LIMITS)).toBe("low");
			expect(priceUpSeverity(9000, 9499, FLAG_LIMITS)).toBe("low"); // $4.99
			expect(priceUpSeverity(9000, 9500, FLAG_LIMITS)).toBe("medium"); // exactly $5.00
			expect(priceUpSeverity(1000, 1199, FLAG_LIMITS)).toBe("low"); // 19.9%
			expect(priceUpSeverity(1000, 1200, FLAG_LIMITS)).toBe("medium"); // exactly 20%
			expect(priceUpSeverity(1001, 1201, FLAG_LIMITS)).toBe("low"); // 19.98%, the percent fails by one cent
			expect(priceUpSeverity(1001, 1202, FLAG_LIMITS)).toBe("medium"); // 20.08%
			// Never high, however big.
			expect(priceUpSeverity(1000, 99_000, FLAG_LIMITS)).toBe("medium");
		});
		it("is what the flag carries", () => {
			expect(run(monthly(999, 1099))[0]?.severity).toBe("low");
		});
	});

	describe("the cadence: the same gap before and at the rise", () => {
		const gaps = (before: number, rise: number): FlagEntry[] =>
			at([rise + before + before, rise + before, rise], [999, 999, 1299]);
		it("reads a month as 26 to 35 days, at the rise and before it", () => {
			for (const gap of [26, 30, 35]) {
				resetIds();
				expect(run(gaps(gap, 1)), String(gap)).toHaveLength(1);
			}
			for (const gap of [25, 36]) {
				resetIds();
				expect(run(gaps(gap, 1)), String(gap)).toEqual([]);
			}
			// An odd gap only at the rise (a week after a month-old charge: a second purchase, not the subscription), or only before it.
			resetIds();
			expect(run(at([45, 16, 10], [999, 999, 1299]))).toEqual([]);
			resetIds();
			expect(run(at([64, 40, 5], [999, 999, 1299]))).toEqual([]); // 24 days before, 35 at the rise
		});
		it("reads a week as 6 to 8 days and wants three old charges", () => {
			const weekly = (gap: number, n: number): FlagEntry[] => {
				const days = Array.from({ length: n + 1 }, (_, i) => 1 + (n - i) * gap);
				return at(days, [...Array.from({ length: n }, () => 500), 700]);
			};
			for (const gap of [6, 7, 8]) {
				resetIds();
				expect(run(weekly(gap, 3)), String(gap)).toHaveLength(1);
			}
			for (const gap of [5, 9]) {
				resetIds();
				expect(run(weekly(gap, 3)), String(gap)).toEqual([]);
			}
			resetIds();
			expect(run(weekly(7, 2))).toEqual([]); // two old charges a week apart are an ordinary habit
			resetIds();
			expect(run(weekly(7, 3))[0]?.facts).toMatchObject({ every: "week", oldTimes: 3 });
		});
		it("reads a year as 360 to 370 days, with a wider look than the Worker's 120 days", () => {
			const yearly = (gap: number): FlagEntry[] => at([1 + gap * 2, 1 + gap, 1], [6000, 6000, 7200]);
			for (const gap of [360, 365, 370]) {
				resetIds();
				expect(run(yearly(gap))[0]?.facts, String(gap)).toMatchObject({ every: "year" });
			}
			for (const gap of [359, 371]) {
				resetIds();
				expect(run(yearly(gap)), String(gap)).toEqual([]);
			}
		});
		it("wants the cadence before the rise to be the one at the rise", () => {
			// Weekly before (three), a month at the rise: the old price was a weekly one and the new charge is not a week on.
			expect(run(at([51, 44, 37, 30, 1], [500, 500, 500, 500, 700]))).toEqual([]);
			resetIds();
			// A week then a month between the two old charges: the run is one old charge, which is not enough.
			expect(run(at([38, 31, 1], [999, 999, 1299]))).toEqual([]);
		});
		it("needs two old charges: one earlier charge is not a steady price", () => {
			expect(run(at([30, 1], [999, 1299]))).toEqual([]);
		});
		it("needs the old charges to be one amount, one after the other", () => {
			expect(run(at([61, 30, 1], [999, 1099, 1299]))).toEqual([]);
			resetIds();
			// A different charge in between breaks the run, even though the old amount came before and after it.
			expect(run(at([92, 61, 46, 30, 1], [999, 999, 500, 999, 1299]))).toEqual([]);
		});
	});

	describe("recent: the last 14 days", () => {
		it("reads a charge 14 days old and not 15", () => {
			expect(run(monthly(999, 1299, 14))).toHaveLength(1);
			resetIds();
			expect(run(monthly(999, 1299, 15))).toEqual([]);
			resetIds();
			expect(run(monthly(999, 1299, 0))).toHaveLength(1);
		});
		it("never reads a charge after today", () => {
			expect(run(monthly(999, 1299, -1))).toEqual([]);
		});
	});

	describe("not a rise in price", () => {
		it("leaves a charge a few days after the old one alone: a second purchase or a double charge", () => {
			expect(run(at([61, 30, 3, 0], [999, 999, 999, 1299]))).toEqual([]);
		});
		it("leaves a day with two charges at the store alone", () => {
			const entries = [...monthly(999, 1299), charge(ago(1), 999, STORE)];
			expect(run(entries)).toEqual([]);
		});
		it("leaves a refund, money in and a plan alone", () => {
			const refund = charge(ago(1), 1299, STORE);
			expect(run([...at([61, 30], [999, 999]), { ...refund, amountCents: 1299 }])).toEqual([]);
			resetIds();
			expect(run([...at([61, 30], [999, 999]), charge(ago(1), 1299, STORE, { status: "planned" })])).toEqual(
				[],
			);
			resetIds();
			// A refund of the old amount between two charges does not stand for one.
			const withRefund = [
				...at([92, 61, 30], [999, 999, 999]),
				{ ...charge(ago(20), 999, STORE), amountCents: 999 },
			];
			expect(run([...withRefund, charge(ago(1), 1299, STORE)])).toHaveLength(1);
		});
		it("leaves a transfer or other money movement alone, and a payment app's word", () => {
			const moved = at([61, 30, 1], [999, 999, 1299]).map((e) => ({ ...e, movement: true as const }));
			expect(run(moved)).toEqual([]);
			resetIds();
			expect(run(at([61, 30, 1], [999, 999, 1299], "Venmo"))).toEqual([]);
			resetIds();
			expect(run(at([61, 30, 1], [999, 999, 1299], "ab"))).toEqual([]);
		});
	});

	describe("once the new price repeats it is the new normal", () => {
		it("flags only the first charge at the new price", () => {
			const entries = at([92, 61, 31, 1], [999, 999, 1299, 1299]);
			expect(run(entries)).toEqual([]);
			resetIds();
			const first = at([92, 61, 31], [999, 999, 1299]);
			expect(run(first)).toEqual([]); // 31 days ago: not recent
			resetIds();
			expect(run(monthly(999, 1299, 5))).toHaveLength(1);
		});
		it("does not flag a second rise right after the first, until the new price has been steady", () => {
			expect(run(at([92, 61, 30, 1], [999, 999, 1299, 1499]))).toEqual([]);
			resetIds();
			expect(run(at([123, 92, 61, 30, 1], [999, 999, 1299, 1299, 1499]))).toHaveLength(1);
		});
		it("has an id from the charge and the old amount, so the same rise is the same flag and another old price is another", () => {
			const a = run(monthly(999, 1299))[0];
			resetIds();
			const b = run(monthly(999, 1299))[0];
			expect(a?.id).toBe(b?.id);
			resetIds();
			expect(run(monthly(1000, 1300))[0]?.id).not.toBe(a?.id);
		});
	});

	describe("who sees what", () => {
		it("makes its id from the entry, never the store's name", () => {
			const named = run(monthly(999, 1299))[0];
			resetIds();
			const other = run(at([62, 31, 1], [999, 999, 1299], "Gloom Music"))[0];
			expect(named?.id).toBe(other?.id);
			expect(named?.id).not.toContain("graveside");
		});
		it("keeps a private charge's amount and loses its store's name for the other person", () => {
			const entries = monthly(999, 1299).map((e) => ({ ...e, privateBy: "morticia" }));
			const raw = run(entries);
			const options = {
				dismissed: new Set<string>(),
				now: new Date("2026-12-03T15:00:00Z"),
				timeZone: "America/New_York",
			};
			const gomez = flagsFor(raw, { ...options, viewerId: "gomez" }).flags[0];
			const morticia = flagsFor(raw, { ...options, viewerId: "morticia" }).flags[0];
			expect(gomez).toMatchObject({ hidden: true, amountCents: -1299 });
			expect(gomez?.name).toBeUndefined();
			expect(JSON.stringify(gomez)).not.toContain("Graveside");
			expect(gomez?.reason).toBe("This store went from $9.99 to $12.99 (up $3.00, 30%).");
			expect(morticia?.name).toBe(STORE);
		});
		it("reads no earlier charge that is private to someone the new charge is not private to", () => {
			const entries = monthly(999, 1299).map((e, i) => (i < 2 ? { ...e, privateBy: "morticia" } : e));
			expect(run(entries)).toEqual([]);
			resetIds();
			// The other way round (the new charge is Morticia's own, the old ones are shared) is read.
			const mine = monthly(999, 1299).map((e, i) => (i === 2 ? { ...e, privateBy: "morticia" } : e));
			expect(run(mine)).toHaveLength(1);
		});
	});

	describe("precedence over the other charge rules (MR-253)", () => {
		const names = (entries: FlagEntry[], extra = {}) =>
			computeFlags(input({ entries, ...extra })).map((f) => f.rule);
		it("leaves a charge Bigger than usual to that rule: a 3x jump is one flag, not two", () => {
			// Three old charges and a $30.00 one: 3x the usual and over $20.00.
			const entries = at([85, 57, 29, 1], [999, 999, 999, 3000]);
			expect(names(entries)).toEqual(["big-charge"]);
			expect(run(entries)).toEqual([]);
		});
		it("is the rule that speaks when Bigger than usual cannot: under $20.00, or fewer than three earlier charges", () => {
			expect(names(at([92, 61, 30, 1], [500, 500, 500, 1500]))).toEqual(["price-up"]); // 3x but only $15.00
			resetIds();
			expect(names(monthly(999, 3000))).toEqual(["price-up"]); // two earlier charges: no usual yet
		});
		it("never raises beside a new subscription: the new charge breaks the run that rule reads", () => {
			// First charge 59 days ago (new for MR-242), the price rises at the third: only the rise.
			expect(names(at([59, 30, 1], [999, 999, 1299]).concat([charge(ago(100), 100, "Anchor Co")]))).toEqual([
				"price-up",
			]);
			resetIds();
			// The new price repeating is a new subscription's run for MR-242 and no longer a rise.
			expect(names(at([59, 30, 1], [999, 1299, 1299]).concat([charge(ago(100), 100, "Anchor Co")]))).toEqual([
				"new-subscription",
			]);
		});
		it("still reads a store that is on the Recurring list: its listed amount is stale", () => {
			expect(run(monthly(999, 1299), { recurring: [bill("s", STORE, 999)] })).toHaveLength(1);
		});
	});

	describe("words and numbers", () => {
		it("rounds the percent down, so 'up 20%' is never said of 19.9%", () => {
			expect(risePercentOf(999, 300)).toBe(30);
			expect(risePercentOf(1000, 199)).toBe(19);
			expect(risePercentOf(1000, 200)).toBe(20);
			expect(risePercentOf(3, 1)).toBe(33);
			expect(risePercentOf(0, 100)).toBe(0);
		});
		it("says the old and new amount and the rise", () => {
			expect(priceUpReason("Crypt Gym", 4500, 4900, 400, 8)).toBe(
				"Crypt Gym went from $45.00 to $49.00 (up $4.00, 8%).",
			);
			expect(priceUpReason(undefined, 999, 1099, 100, 10)).toBe(
				"This store went from $9.99 to $10.99 (up $1.00, 10%).",
			);
		});
		it("holds its numbers in one table", () => {
			expect(FLAG_LIMITS.priceUp).toEqual({
				minOldCharges: 2,
				minOldChargesWeekly: 3,
				minRiseCents: 100,
				minRisePercent: 5,
				mediumRiseCents: 500,
				mediumRisePercent: 20,
			});
			expect(TODAY).toBe(d("2026-12-03"));
		});
	});
});
