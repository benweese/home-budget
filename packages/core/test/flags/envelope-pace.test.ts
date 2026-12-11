import { beforeEach, describe, expect, it } from "vitest";
import {
	FLAG_LIMITS,
	envelopePaceFlags,
	paceReason,
	paceSeverity,
	plannedReason,
	type Envelope,
	type FlagEntry,
	type EnvelopeMove,
} from "../../src/index.ts";
import { charge, d, input, resetIds, weekly } from "./support.ts";

beforeEach(resetIds);

/** The week of Tue Dec 1 runs through Mon Dec 7. Thursday Dec 3 is day 3 of 7. */
const groceries = weekly("groceries", "Groceries", 22500);
const spend = (date: string, cents: number, over: Partial<FlagEntry> = {}): FlagEntry =>
	charge(date, cents, "Graveside Grocer", { parts: [{ envelopeId: "groceries", cents }], ...over });
const run = (
	entries: FlagEntry[],
	envelopes: Envelope[] = [groceries],
	moves: EnvelopeMove[] = [],
	today = d("2026-12-03"),
) => envelopePaceFlags(input({ today, entries, envelopes, moves }), FLAG_LIMITS);

describe("envelope-pace (MR-244)", () => {
	it("flags an envelope on pace to pass its amount, with the numbers in its reason", () => {
		// $150.00 in 3 of 7 days: a straight line ends near $350.00 against $225.00.
		const [flag] = run([spend("2026-12-01", 9000), spend("2026-12-02", 6000)]);
		expect(flag).toMatchObject({
			rule: "envelope-pace",
			severity: "high",
			amountCents: -(35000 - 22500),
			date: d("2026-12-03"),
			name: "Groceries",
			subject: { entryIds: [], envelopeId: "groceries" },
			facts: {
				rule: "envelope-pace",
				basis: "pace",
				spentCents: 15000,
				budgetCents: 22500,
				leftCents: 7500,
				expectedCents: 35000,
				elapsedDays: 3,
				totalDays: 7,
			},
		});
		expect(flag?.reason).toBe(
			"Groceries has used $150.00 of $225.00 in 3 of 7 days. At that pace it ends near $350.00.",
		);
		expect(flag?.id).toMatch(/^flag-envelope-pace-/);
	});

	it("is quiet for spending that fits: $90.00 in 3 days ends near $210.00", () => {
		expect(run([spend("2026-12-01", 9000)])).toEqual([]);
	});

	it("needs more than a 10% overshoot: exactly 10% over is fine, a cent more is flagged", () => {
		// $100.00 a week: spent S in 3 of 7 days projects 7S/3. 10% over is $110.00: S = 4714.28...: use a 7-day total on day 7? Pick numbers that divide.
		const env = weekly("groceries", "Groceries", 21000);
		// 3 days, spent 9900: projected 23100 = exactly 110% of 21000.
		expect(run([spend("2026-12-01", 9900)], [env])).toEqual([]);
		resetIds();
		expect(run([spend("2026-12-01", 9901)], [env])).toHaveLength(1);
	});

	it("waits for three days of the period", () => {
		expect(run([spend("2026-12-01", 20000)], [groceries], [], d("2026-12-02"))).toEqual([]);
		resetIds();
		expect(run([spend("2026-12-01", 20000)], [groceries], [], d("2026-12-03"))).toHaveLength(1);
	});

	it("does not flag on the last day of the period: only 'over' is left to say, and the card says it", () => {
		expect(run([spend("2026-12-01", 20000)], [groceries], [], d("2026-12-07"))).toEqual([]);
	});

	it("does not flag an envelope that is already over its amount: its card says so", () => {
		expect(run([spend("2026-12-01", 23000)])).toEqual([]);
		resetIds();
		// Exactly spent is over (nothing left).
		expect(run([spend("2026-12-01", 22500)])).toEqual([]);
	});

	it("reads moves: money moved in lifts what it holds, money moved out lowers it", () => {
		const into: EnvelopeMove = {
			periodStart: d("2026-12-01"),
			from: "shopping",
			to: "groceries",
			cents: 13500,
			by: "gomez",
			madeOn: d("2026-12-02"),
		};
		expect(
			run(
				[spend("2026-12-01", 9000), spend("2026-12-02", 6000)],
				[groceries, weekly("shopping", "Shopping", 9000)],
				[into],
			),
		).toEqual([]);
		const out: EnvelopeMove = { ...into, from: "groceries", to: "shopping" };
		const [flag] = run([spend("2026-12-01", 5000)], [groceries, weekly("shopping", "Shopping", 9000)], [out]);
		expect(flag?.facts).toMatchObject({ budgetCents: 9000 });
	});

	it("grades the overshoot: 25% over or more is high, less is medium", () => {
		expect(paceSeverity(25, FLAG_LIMITS)).toBe("high");
		expect(paceSeverity(24.9, FLAG_LIMITS)).toBe("medium");
	});

	it("flags an envelope whose left cannot cover what is planned, when the pace itself is fine", () => {
		const calm = weekly("groceries", "Groceries", 30000);
		const plan = (cents: number): FlagEntry =>
			charge("2026-12-05", cents, "Raven Eats", {
				status: "planned",
				parts: [{ envelopeId: "groceries", cents }],
			});
		// $90.00 in 3 days ends near $210.00 of $300.00, and $210.00 is left.
		expect(run([spend("2026-12-01", 9000), plan(21000)], [calm])).toEqual([]);
		const [flag] = run([spend("2026-12-01", 9000), plan(22000)], [calm]);
		expect(flag).toMatchObject({
			severity: "medium",
			amountCents: -1000,
			facts: { basis: "planned", leftCents: 21000, expectedCents: 22000, spentCents: 9000 },
		});
		expect(flag?.reason).toBe(
			"Groceries has $210.00 left, and $220.00 is already planned through Mon, Dec 7.",
		);
	});

	it("words a planned shortfall with the plan and what is left", () => {
		expect(plannedReason("Groceries", 2000, 4500, d("2026-12-07"))).toBe(
			"Groceries has $20.00 left, and $45.00 is already planned through Mon, Dec 7.",
		);
		expect(paceReason(undefined, 100, 200, 3, 7, 233)).toContain("A private envelope has used");
	});

	it("counts only Planned charges after today and inside the period, against this envelope", () => {
		const planned = (date: string, cents: number, env = "groceries"): FlagEntry =>
			charge(date, cents, "Raven Eats", { status: "planned", parts: [{ envelopeId: env, cents }] });
		const tight = weekly("groceries", "Groceries", 30000);
		const base = [spend("2026-12-01", 14000)];
		// Left is $160.00; plans: Dec 4 (counts), Dec 7 (counts, the last day), Dec 8 (next week), today, another envelope, a refund.
		const flags = (entries: FlagEntry[]) =>
			run([...base, ...entries], [tight, weekly("shopping", "Shopping", 9000)]).filter(
				(f) => f.name === "Groceries",
			);
		expect(flags([planned("2026-12-04", 16000)])).toEqual([]);
		expect(flags([planned("2026-12-04", 16001)])).toHaveLength(1);
		expect(flags([planned("2026-12-07", 16001)])).toHaveLength(1);
		expect(flags([planned("2026-12-08", 16001)])).toEqual([]);
		expect(flags([planned("2026-12-03", 16001)])).toEqual([]);
		expect(flags([planned("2026-12-04", 16001, "shopping")])).toEqual([]);
		expect(flags([{ ...planned("2026-12-04", 16001), amountCents: 16001 }])).toEqual([]);
	});

	it("leaves out a fund, a closed envelope, one with no amount, one under $20.00, and a custom envelope outside its dates", () => {
		const fund: Envelope = {
			...groceries,
			kind: "fund",
			cadence: { kind: "custom", start: d("2026-12-01"), end: d("2026-12-31"), cents: 22500 },
		};
		expect(run([spend("2026-12-01", 20000)], [fund])).toEqual([]);
		expect(run([spend("2026-12-01", 20000)], [{ ...groceries, closedOn: d("2026-12-02") }])).toEqual([]);
		expect(run([spend("2026-12-01", 1500)], [weekly("groceries", "Groceries", 1999)])).toEqual([]);
		expect(
			run([spend("2026-12-01", 20000)], [weekly("groceries", "Groceries", 100, [["2026-12-10", 22500]])]),
		).toEqual([]);
		const later: Envelope = {
			...groceries,
			cadence: { kind: "custom", start: d("2026-12-20"), end: d("2026-12-31"), cents: 22500 },
		};
		expect(run([spend("2026-12-01", 20000)], [later])).toEqual([]);
		expect(run([spend("2026-12-01", 1500)], [weekly("groceries", "Groceries", 2000)])).toHaveLength(1);
	});

	it("does not judge a custom envelope that began before the entries read: its spending so far is not all there", () => {
		const trip: Envelope = {
			...groceries,
			id: "trip",
			name: "Trip",
			tag: "trip",
			cadence: { kind: "custom", start: d("2026-11-29"), end: d("2026-12-12"), cents: 50000 },
		};
		const entries = [spend("2026-12-01", 30000, { parts: [{ envelopeId: "trip", cents: 30000 }] })];
		const at = (entriesFrom: string) =>
			envelopePaceFlags(input({ entries, envelopes: [trip], entriesFrom: d(entriesFrom) }), FLAG_LIMITS);
		expect(at("2026-11-29")).toHaveLength(1);
		expect(at("2026-11-30")).toEqual([]);
	});

	it("reads a custom envelope over its own dates", () => {
		const trip: Envelope = {
			...groceries,
			id: "trip",
			name: "Trip",
			tag: "trip",
			cadence: { kind: "custom", start: d("2026-11-29"), end: d("2026-12-12"), cents: 50000 },
		};
		// Day 5 of 14: $300.00 spent projects $840.00.
		const [flag] = run(
			[charge("2026-11-30", 30000, "Crypt Air", { parts: [{ envelopeId: "trip", cents: 30000 }] })],
			[trip],
		);
		expect(flag?.facts).toMatchObject({ elapsedDays: 5, totalDays: 14, expectedCents: 84000 });
		// A custom stretch under a week is not judged.
		const short: Envelope = {
			...trip,
			cadence: { kind: "custom", start: d("2026-12-01"), end: d("2026-12-06"), cents: 50000 },
		};
		expect(
			run(
				[charge("2026-12-01", 40000, "Crypt Air", { parts: [{ envelopeId: "trip", cents: 40000 }] })],
				[short],
			),
		).toEqual([]);
	});

	it("hides a private envelope's name and id from everyone but its maker, and keeps the numbers", () => {
		const secret: Envelope = {
			...groceries,
			id: "gift",
			name: "Birthday surprise",
			tag: "gift",
			private: true,
			createdBy: "morticia",
		};
		const [flag] = run(
			[charge("2026-12-01", 20000, "Crypt Jewellers", { parts: [{ envelopeId: "gift", cents: 20000 }] })],
			[secret],
		);
		expect(flag?.privateOwners).toEqual(["morticia"]);
		expect(flag?.name).toBe("Birthday surprise");
		expect(flag?.masked.reason).toBe(
			"A private envelope has used $200.00 of $225.00 in 3 of 7 days. At that pace it ends near $466.67.",
		);
		expect(flag?.masked.subject).toEqual({ entryIds: [] });
	});

	it("uses the Tue to Mon week, including the eight-day bridge week", () => {
		// The Monday-to-Sunday week of Mon Nov 16 runs eight days, through Mon Nov 23.
		const [flag] = run([spend("2026-11-16", 20000)], [groceries], [], d("2026-11-18"));
		expect(flag?.facts).toMatchObject({ elapsedDays: 3, totalDays: 8 });
	});

	it("ids by envelope and week: the same week keeps its id, the next week has a new one", () => {
		const a = run([spend("2026-12-01", 20000)]).at(0)?.id;
		resetIds();
		const b = run(
			[spend("2026-12-01", 20000), spend("2026-12-02", 100)],
			[groceries],
			[],
			d("2026-12-04"),
		).at(0)?.id;
		expect(a).toBe(b);
		const next = run([spend("2026-12-08", 20000)], [groceries], [], d("2026-12-10")).at(0)?.id;
		expect(next).not.toBe(a);
	});
});
