import { beforeEach, describe, expect, it } from "vitest";
import {
	FLAG_LIMITS,
	bigChargeFlags,
	bigChargeReason,
	bigChargeSeverity,
	flagsFor,
	computeFlags,
	type FlagEntry,
} from "../../src/index.ts";
import { MAX_NAME_LENGTH, shortName } from "../../src/flags/shared.ts";
import { flagsViewSchema } from "../../src/flags/wire.ts";
import { TODAY, ago, charge, d, history, input, resetIds } from "./support.ts";

beforeEach(resetIds);

const run = (entries: FlagEntry[], over = {}) => bigChargeFlags(input({ entries, ...over }), FLAG_LIMITS);

describe("big-charge (MR-240)", () => {
	it("flags a charge far above that store's usual, with the numbers in its reason", () => {
		const entries = [
			...history("Graveside Grocer", [2800, 2900, 3000, 3200]),
			charge(ago(1), 8700, "Graveside Grocer"),
		];
		const [flag] = run(entries);
		expect(flag).toMatchObject({
			rule: "big-charge",
			severity: "low",
			amountCents: -8700,
			date: ago(1),
			name: "Graveside Grocer",
			facts: { rule: "big-charge", chargeCents: 8700, usualCents: 2950, timesTenths: 29, priorCount: 4 },
			subject: { entryIds: [entries.at(-1)?.id] },
		});
		expect(flag?.reason).toBe(
			"This is 2.9x the usual at Graveside Grocer: $87.00, where the usual is $29.50.",
		);
	});

	it("says a whole multiple without a decimal", () => {
		expect(bigChargeReason("Gloom Coffee", 9000, 3000, 30)).toBe(
			"This is 3x the usual at Gloom Coffee: $90.00, where the usual is $30.00.",
		);
		expect(bigChargeReason(undefined, 9000, 3000, 30)).toContain("at this store");
	});

	it("leaves a near miss alone: 2.4 times the usual is not enough", () => {
		const entries = [...history("Gloom Coffee", [3000, 3000, 3000]), charge(ago(1), 7200, "Gloom Coffee")];
		expect(run(entries)).toEqual([]);
	});

	it("is at the boundary at exactly 2.5 times, and not a cent under", () => {
		const base = history("Gloom Coffee", [2900, 3000, 3100]);
		expect(run([...base, charge(ago(1), 7500, "Gloom Coffee")])).toHaveLength(1);
		resetIds();
		expect(
			run([...history("Gloom Coffee", [2900, 3000, 3100]), charge(ago(1), 7499, "Gloom Coffee")]),
		).toEqual([]);
	});

	it("needs at least $20.00 on the charge itself", () => {
		const entries = [...history("Gloom Coffee", [400, 500, 600]), charge(ago(1), 1900, "Gloom Coffee")];
		expect(run(entries)).toEqual([]);
		const exact = [...history("Gloom Coffee", [400, 500, 600]), charge(ago(1), 2000, "Gloom Coffee")];
		expect(run(exact)).toHaveLength(1);
	});

	it("needs three earlier charges: a first or second charge is another rule's business, not this one's", () => {
		for (const amounts of [[], [3000], [3000, 3000]]) {
			resetIds();
			const entries = [...history("Gloom Coffee", amounts), charge(ago(1), 30000, "Gloom Coffee")];
			expect(run(entries), String(amounts.length)).toEqual([]);
		}
	});

	it("reads only the last 90 days of the store's charges: day 90 counts, day 91 does not", () => {
		const charged = ago(1);
		const edge = (daysBack: number): FlagEntry[] => [
			charge(ago(daysBack, charged), 3000, "Gloom Coffee"),
			charge(ago(daysBack - 5, charged), 3000, "Gloom Coffee"),
			charge(ago(daysBack - 10, charged), 3000, "Gloom Coffee"),
			charge(charged, 9000, "Gloom Coffee"),
		];
		expect(run(edge(90))).toHaveLength(1);
		resetIds();
		expect(run(edge(91))).toEqual([]);
	});

	it("only flags a charge from the last 14 days", () => {
		const old = (age: number): FlagEntry[] => [
			...history("Gloom Coffee", [3000, 3000, 3000], ago(age)),
			charge(ago(age), 9000, "Gloom Coffee"),
		];
		expect(run(old(14))).toHaveLength(1);
		resetIds();
		expect(run(old(15))).toEqual([]);
	});

	it("takes the median, so one earlier outlier does not hide a real jump", () => {
		const entries = [
			...history("Gloom Coffee", [3000, 3000, 3000, 30000]),
			charge(ago(1), 9000, "Gloom Coffee"),
		];
		const last = entries.at(-1)?.id;
		// The old $300.00 raised its own flag then; the new $90.00 is judged against the median ($30.00), not the mean.
		expect(run(entries).find((f) => f.subject.entryIds.includes(last ?? ""))?.facts).toMatchObject({
			usualCents: 3000,
			priorCount: 4,
		});
	});

	it("reads the median of an even count as the middle pair's average, rounded down", () => {
		const entries = [
			...history("Gloom Coffee", [3001, 3002, 3003, 3004]),
			charge(ago(1), 20000, "Gloom Coffee"),
		];
		expect(run(entries).at(0)?.facts).toMatchObject({ usualCents: 3002 });
	});

	it("does not read a plan, a refund, money in, a transfer, a fund return or a payment app's word", () => {
		const base = history("Gloom Coffee", [3000, 3000, 3000]);
		const big = (over: Partial<FlagEntry>): FlagEntry[] => [
			...base,
			charge(ago(1), 9000, "Gloom Coffee", over),
		];
		expect(run(big({ status: "planned" }))).toEqual([]);
		expect(run(big({ amountCents: 9000 }))).toEqual([]);
		expect(run(big({ movement: true }))).toEqual([]);
		expect(run(big({ mortgage: "set-aside" }))).toEqual([]);
		expect(run(big({ fundReturn: true }))).toEqual([]);
		resetIds();
		const venmo = [...history("Venmo", [3000, 3000, 3000]), charge(ago(1), 9000, "Venmo")];
		expect(run(venmo)).toEqual([]);
	});

	it("does not read a charge dated after today, and a Planned one does not count toward the usual", () => {
		const entries = [
			...history("Gloom Coffee", [3000, 3000]),
			charge(ago(30), 3000, "Gloom Coffee", { status: "planned" }),
			charge(ago(1), 9000, "Gloom Coffee"),
		];
		expect(run(entries)).toEqual([]);
		resetIds();
		expect(
			run([
				...history("Gloom Coffee", [3000, 3000, 3000]),
				charge("2026-12-04", 9000, "Gloom Coffee", { status: "charged" }),
			]),
		).toEqual([]);
	});

	it("compares the whole charge when it is split across envelopes, and counts fund-tagged ones like any other", () => {
		const split: Partial<FlagEntry> = {
			parts: [
				{ envelopeId: "groceries", cents: 3000 },
				{ envelopeId: "shopping", cents: 6000 },
			],
		};
		expect(
			run([...history("Gloom Coffee", [3000, 3000, 3000]), charge(ago(1), 9000, "Gloom Coffee", split)]),
		).toHaveLength(1);
		resetIds();
		const fund: FlagEntry[] = [
			...history("Gloom Coffee", [3000, 3000, 3000]).map((e) => ({
				...e,
				parts: [{ envelopeId: "gifts", cents: 3000 }],
			})),
			charge(ago(1), 9000, "Gloom Coffee", { parts: [{ envelopeId: "gifts", cents: 9000 }] }),
		];
		expect(run(fund)).toHaveLength(1);
	});

	it("treats different spellings of one canonical merchant as one store, and different merchants as two", () => {
		const entries = [
			charge(ago(40), 3000, "Gloom Cafe #12", { merchant: "Gloom Coffee" }),
			charge(ago(30), 3000, "GLOOM COFFEE 0044", { merchant: "Gloom Coffee" }),
			charge(ago(20), 3000, "gloom coffee", { merchant: "Gloom Coffee" }),
			charge(ago(1), 9000, "Gloom coffee card", { merchant: "Gloom Coffee" }),
			charge(ago(2), 9000, "Raven Eats"),
		];
		const flags = run(entries);
		expect(flags).toHaveLength(1);
		expect(flags[0]?.name).toBe("Gloom Coffee");
	});

	it("reads an unnamed note by its first words without digits and without its #tags", () => {
		const entries = [
			charge(ago(40), 3000, "Gloom Coffee 0412 #eatingout"),
			charge(ago(30), 3000, "Gloom Coffee 0977"),
			charge(ago(20), 3000, "Gloom Coffee #eatingout"),
			charge(ago(1), 9000, "Gloom Coffee 5511"),
		];
		expect(run(entries)).toHaveLength(1);
	});

	it("holds the day-of-week steady across the clock changes: ninety days back is a calendar count", () => {
		// 2026-11-01 the clocks go back; 2026-03-08 they went forward. Calendar days, never hours.
		const today = d("2026-11-02");
		const entries = [
			charge("2026-08-04", 3000, "Gloom Coffee"),
			charge("2026-09-01", 3000, "Gloom Coffee"),
			charge("2026-10-10", 3000, "Gloom Coffee"),
			charge("2026-11-01", 9000, "Gloom Coffee"),
		];
		expect(bigChargeFlags(input({ today, entries }), FLAG_LIMITS)).toHaveLength(1);
		const spring = [
			charge("2026-03-09", 3000, "Gloom Coffee"),
			charge("2026-03-02", 3000, "Gloom Coffee"),
			charge("2026-01-20", 3000, "Gloom Coffee"),
			charge("2026-03-08", 9000, "Gloom Coffee"),
		];
		// The big one (03-08) has only the 01-20 and 03-02 charges before it: 03-09 is after it.
		expect(bigChargeFlags(input({ today: d("2026-03-09"), entries: spring }), FLAG_LIMITS)).toEqual([]);
	});

	it("grades the multiple: 5x is high, 3.5x medium, under that low", () => {
		expect(bigChargeSeverity(50, FLAG_LIMITS)).toBe("high");
		expect(bigChargeSeverity(49, FLAG_LIMITS)).toBe("medium");
		expect(bigChargeSeverity(35, FLAG_LIMITS)).toBe("medium");
		expect(bigChargeSeverity(34, FLAG_LIMITS)).toBe("low");
	});

	it("two big charges the same day are each flagged, one per entry", () => {
		const entries = [
			...history("Gloom Coffee", [3000, 3000, 3000]),
			charge(ago(1), 9000, "Gloom Coffee"),
			charge(ago(1), 9100, "Gloom Coffee"),
		];
		const ids = run(entries).map((f) => f.id);
		expect(new Set(ids).size).toBe(2);
	});

	it("keeps the amount and hides the name of a private purchase from everyone but its owner", () => {
		const entries = [
			...history("Gloom Coffee", [3000, 3000, 3000]),
			charge(ago(1), 9000, "Gloom Coffee", { privateBy: "morticia" }),
		];
		const raw = computeFlags(input({ entries }));
		const other = flagsFor(raw, {
			viewerIsAdmin: true,
			viewerId: "gomez",
			dismissed: new Set(),
			now: new Date("2026-12-03T20:00:00Z"),
			timeZone: "America/New_York",
		});
		expect(other.flags[0]).toMatchObject({ hidden: true, amountCents: -9000 });
		expect(other.flags[0]?.name).toBeUndefined();
		expect(other.flags[0]?.reason).toBe(
			"This is 3x the usual at this store: $90.00, where the usual is $30.00.",
		);
		expect(JSON.stringify(other)).not.toContain("Gloom");
		const owner = flagsFor(raw, {
			viewerIsAdmin: true,
			viewerId: "morticia",
			dismissed: new Set(),
			now: new Date("2026-12-03T20:00:00Z"),
			timeZone: "America/New_York",
		});
		expect(owner.flags[0]).toMatchObject({ hidden: false, name: "Gloom Coffee" });
	});

	it("does not let another person's private charges make the usual: they would say who has been shopping where", () => {
		// Three small private charges of Morticia's at a store, then one ordinary charge of Gomez's there: nothing to compare it to.
		const hers = history("Gloom Coffee", [3000, 3000, 3000]).map((e) => ({ ...e, privateBy: "morticia" }));
		expect(run([...hers, charge(ago(1), 9000, "Gloom Coffee")])).toEqual([]);
		// Her own big charge is compared with her private ones and with the shared ones alike.
		const mixed = [
			...hers.slice(0, 2),
			...history("Gloom Coffee", [3000], ago(40)),
			charge(ago(1), 9000, "Gloom Coffee", { privateBy: "morticia" }),
		];
		expect(run(mixed)).toHaveLength(1);
		// A private charge of hers is never counted in a charge of his, and a private envelope's part makes it hers too.
		const envelopes = [
			{
				id: "secret",
				name: "Secret",
				tag: "secret",
				kind: "budget" as const,
				cadence: { kind: "weekly" as const, amounts: [{ from: d("2026-01-01"), cents: 5000 }] },
				private: true,
				createdBy: "morticia",
				builtIn: false,
			},
		];
		const viaEnvelope = history("Gloom Coffee", [3000, 3000, 3000]).map((e) => ({
			...e,
			parts: [{ envelopeId: "secret", cents: -e.amountCents }],
		}));
		expect(run([...viaEnvelope, charge(ago(1), 9000, "Gloom Coffee")], { envelopes })).toEqual([]);
	});

	it("keeps a very long note short in the reason, so the answer always fits its schema", () => {
		const long = `Gloom Coffee Order ${"with a very long note about it ".repeat(12)}`;
		const entries = [...history("Gloom Coffee Order", [3000, 3000, 3000]), charge(ago(1), 9000, long)];
		const raw = computeFlags(input({ entries }));
		expect(raw[0]?.name?.length).toBeLessThanOrEqual(80);
		expect(raw[0]?.name?.endsWith("…")).toBe(true);
		const view = flagsFor(raw, {
			viewerIsAdmin: true,
			viewerId: "gomez",
			dismissed: new Set(),
			now: new Date("2026-12-03T20:00:00Z"),
			timeZone: "America/New_York",
		});
		expect(() => flagsViewSchema.parse(view)).not.toThrow();
		expect(view.flags[0]?.reason.length).toBeLessThan(300);
	});

	it("cuts a name only past 80 characters", () => {
		expect(shortName("a".repeat(MAX_NAME_LENGTH))).toBe("a".repeat(80));
		expect(shortName("a".repeat(81))).toBe(`${"a".repeat(79)}…`);
	});

	it("a stable id: the same charge gets the same id on every run", () => {
		const entries = [...history("Gloom Coffee", [3000, 3000, 3000]), charge(ago(1), 9000, "Gloom Coffee")];
		const a = run(entries);
		const b = run(entries);
		expect(a.map((f) => f.id)).toEqual(b.map((f) => f.id));
		expect(a[0]?.id).toMatch(/^flag-big-charge-[0-9a-z]{11}$/);
	});

	it("uses the day today is, not the clock", () => {
		expect(TODAY).toBe(d("2026-12-03"));
	});
});
