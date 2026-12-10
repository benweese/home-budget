import { describe, expect, it } from "vitest";
import {
	addDays,
	entriesByDate,
	entryEffect,
	envelopeAmount,
	envelopeNameFor,
	envelopePeriod,
	envelopeProblems,
	envelopeReserve,
	envelopeSummary,
	envelopeSummaryIn,
	isArchived,
	isOpenOn,
	moveProblems,
	parseIsoDate,
	pullCandidates,
	reopenableThrough,
	reserveHoldDay,
	reserveOpenThrough,
	resolveSplit,
	shouldAutoClose,
	type Envelope,
	type EnvelopeEntry,
	type EnvelopeMove,
	type EnvelopeSummary,
} from "../src/index.ts";

const d = parseIsoDate;
const weekly = (id: string, cents: number, o: Partial<Envelope> = {}): Envelope => ({
	id,
	name: id,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents }] },
	private: false,
	createdBy: "pat",
	builtIn: true,
	...o,
});
const snacks = weekly("snacks", 15_000);
const games = weekly("games", 8_000);
const party: Envelope = {
	id: "party",
	name: "Block party",
	tag: "party",
	kind: "budget",
	cadence: { kind: "custom", start: d("2026-12-01"), end: d("2026-12-20"), cents: 30_000 },
	private: false,
	createdBy: "sam",
	builtIn: false,
};
const all = [snacks, games, party];
const charge = (date: string, cents: number, envelopeId: string): EnvelopeEntry => ({
	date: d(date),
	amountCents: -cents,
	parts: [{ envelopeId, cents }],
});
const move = (o: Partial<EnvelopeMove> = {}): EnvelopeMove => ({
	periodStart: d("2026-12-01"),
	from: "games",
	to: "snacks",
	cents: 2_000,
	by: "pat",
	madeOn: d("2026-12-03"),
	...o,
});

describe("periods and amounts", () => {
	it("a weekly envelope's period is the Tue–Mon week", () => {
		expect(envelopePeriod(snacks, d("2026-12-07"))).toEqual({ start: "2026-12-01", end: "2026-12-07" });
	});

	it("a custom envelope's period is its date range, and nothing outside it", () => {
		expect(envelopePeriod(party, d("2026-12-20"))).toEqual({ start: "2026-12-01", end: "2026-12-20" });
		expect(envelopePeriod(party, d("2026-12-21"))).toBeUndefined();
		expect(envelopePeriod(party, d("2026-11-30"))).toBeUndefined();
	});

	it("uses the weekly amount in force on the period's first day: a mid-week change starts next week", () => {
		const changed = weekly("snacks", 15_000, {
			cadence: {
				kind: "weekly",
				amounts: [
					{ from: d("2026-11-24"), cents: 15_000 },
					{ from: d("2026-12-08"), cents: 17_500 },
				],
			},
		});
		expect(envelopeAmount(changed, { start: d("2026-12-01"), end: d("2026-12-07") })).toBe(15_000);
		expect(envelopeAmount(changed, { start: d("2026-12-08"), end: d("2026-12-14") })).toBe(17_500);
		expect(envelopeAmount(changed, { start: d("2026-11-17"), end: d("2026-11-23") })).toBeUndefined();
	});
});

describe("amounts that start the same day", () => {
	it("keeps the first one listed", () => {
		const twice = weekly("snacks", 1, {
			cadence: {
				kind: "weekly",
				amounts: [
					{ from: d("2026-11-24"), cents: 15_000 },
					{ from: d("2026-11-24"), cents: 99_000 },
				],
			},
		});
		expect(envelopeAmount(twice, { start: d("2026-12-01"), end: d("2026-12-07") })).toBe(15_000);
	});
});

describe("resolveSplit", () => {
	it("fills in the part without an amount", () => {
		expect(resolveSplit(-10_000, [{ envelopeId: "snacks", cents: 6_200 }, { envelopeId: "games" }])).toEqual({
			parts: [
				{ envelopeId: "snacks", cents: 6_200 },
				{ envelopeId: "games", cents: 3_800 },
			],
		});
	});

	it("adds parts for the same envelope together", () => {
		expect(
			resolveSplit(-10_000, [
				{ envelopeId: "snacks", cents: 2_000 },
				{ envelopeId: "games", cents: 5_000 },
				{ envelopeId: "snacks" },
			]),
		).toEqual({
			parts: [
				{ envelopeId: "snacks", cents: 5_000 },
				{ envelopeId: "games", cents: 5_000 },
			],
		});
	});

	it("an empty split doesn't add up", () => {
		expect(resolveSplit(-10_000, [])).toEqual({
			problems: ["the parts add up to $0.00 but the entry is $100.00"],
		});
	});

	it("accepts parts that add up to the cent", () => {
		expect("parts" in resolveSplit(-10_001, [{ envelopeId: "snacks", cents: 10_001 }])).toBe(true);
	});

	it.each([
		[
			[
				{ envelopeId: "a", cents: 6_000 },
				{ envelopeId: "b", cents: 3_000 },
			],
			"the parts add up to $90.00 but the entry is $100.00",
		],
		[[{ envelopeId: "a" }, { envelopeId: "b" }], "only one part can leave its amount off and take the rest"],
		[[{ envelopeId: "a", cents: 0 }, { envelopeId: "b" }], "the a part must be more than $0, in whole cents"],
		[
			[{ envelopeId: "a", cents: 12.5 }, { envelopeId: "b" }],
			"the a part must be more than $0, in whole cents",
		],
		[
			[{ envelopeId: "a", cents: 10_000 }, { envelopeId: "b" }],
			"the parts add up to $100.00, leaving nothing for the b part (the entry is $100.00)",
		],
	])("blocks the save: %j", (parts, problem) => {
		expect(resolveSplit(-10_000, parts)).toEqual({ problems: [problem] });
	});
});

describe("envelopeSummary", () => {
	const entries = [
		charge("2026-11-30", 1_000, "snacks"), // last week
		charge("2026-12-01", 4_000, "snacks"),
		charge("2026-12-05", 3_500, "snacks"),
		charge("2026-12-06", 9_999, "snacks"), // after today: not spent yet
		{ date: d("2026-12-02"), amountCents: 2_000, parts: [{ envelopeId: "snacks", cents: 2_000 }] }, // a refund
		{
			date: d("2026-12-03"),
			amountCents: -5_000,
			parts: [
				{ envelopeId: "snacks", cents: 3_000 },
				{ envelopeId: "games", cents: 2_000 },
			],
		},
	];

	it("sums this period's charges up to today, ignoring refunds", () => {
		const s = envelopeSummary(snacks, d("2026-12-05"), d("2026-12-05"), entries, [], all);
		expect(s).toEqual({
			envelopeId: "snacks",
			period: { start: "2026-12-01", end: "2026-12-07" },
			budget: 15_000,
			spent: 10_500,
			moved: 0,
			left: 4_500,
			over: false,
		});
	});

	it("counts each split part in its own envelope", () => {
		expect(envelopeSummary(games, d("2026-12-05"), d("2026-12-05"), entries, [], all)?.spent).toBe(2_000);
	});

	it("adds this week's valid moves and ignores others", () => {
		const moves = [
			move(),
			move({ cents: 0 }),
			move({ periodStart: d("2026-11-24"), madeOn: d("2026-11-26") }),
		];
		const s = envelopeSummary(snacks, d("2026-12-05"), d("2026-12-05"), entries, moves, all);
		expect(s).toMatchObject({ moved: 2_000, left: 6_500 });
		expect(envelopeSummary(games, d("2026-12-05"), d("2026-12-05"), entries, moves, all)).toMatchObject({
			moved: -2_000,
			left: 4_000,
		});
	});

	it("ignores a move dated after today", () => {
		const later = move({ madeOn: d("2026-12-06") });
		expect(envelopeSummary(snacks, d("2026-12-05"), d("2026-12-05"), [], [later], all)?.moved).toBe(0);
	});

	it("is over when left drops below 0", () => {
		const s = envelopeSummary(
			games,
			d("2026-12-05"),
			d("2026-12-05"),
			[charge("2026-12-02", 9_000, "games")],
			[],
			all,
		);
		expect(s).toMatchObject({ left: -1_000, over: true });
	});

	it("has no budget or left when no amount is in force", () => {
		const s = envelopeSummary(snacks, d("2026-11-20"), d("2026-11-20"), [], [], all);
		expect(s).toMatchObject({ budget: undefined, left: undefined, over: false });
	});
});

describe("a Charged or Pending line that rolled forward", () => {
	// Spent on Fri Dec 4 (the original day); the bank pull rolled it to Mon Dec 7. Week: Tue Dec 1 - Mon Dec 7.
	const rolled = (
		status: EnvelopeEntry["status"],
		date: string,
		spentOn: string | undefined,
		cents = 4_000,
		envelopeId = "snacks",
	): EnvelopeEntry => ({
		...charge(date, cents, envelopeId),
		...(status === undefined ? {} : { status }),
		...(spentOn === undefined ? {} : { spentOn: d(spentOn) }),
	});
	const spent = (entry: EnvelopeEntry, week: string, today: string, envelope = snacks): number | undefined =>
		envelopeSummary(envelope, d(week), d(today), [entry], [], all)?.spent;

	it("counts a Charged line in the week of its original day on the Saturday, though its date is Monday", () => {
		const entry = rolled("charged", "2026-12-07", "2026-12-04", 17_000);
		expect(envelopeSummary(snacks, d("2026-12-05"), d("2026-12-05"), [entry], [], all)).toMatchObject({
			spent: 17_000,
			left: -2_000,
			over: true,
		});
		// Without the original day (or with it unknown) the line is after today and counts for nothing yet.
		expect(spent(rolled("charged", "2026-12-07", undefined, 17_000), "2026-12-05", "2026-12-05")).toBe(0);
	});

	it("counts a Pending line that crossed the week boundary in its original week, not the one it sits in", () => {
		const entry = rolled("pending", "2026-12-08", "2026-12-07"); // Mon Dec 7 -> Tue Dec 8
		expect(spent(entry, "2026-12-05", "2026-12-09")).toBe(4_000);
		expect(spent(entry, "2026-12-09", "2026-12-09")).toBe(0);
		// Today is still in the original week: counted there although the line sits after today.
		expect(spent(entry, "2026-12-05", "2026-12-07")).toBe(4_000);
	});

	it("keeps counting it in the original week when its date has caught up with today", () => {
		const entry = rolled("charged", "2026-12-08", "2026-12-04");
		expect(spent(entry, "2026-12-05", "2026-12-08")).toBe(4_000);
		expect(spent(entry, "2026-12-08", "2026-12-08")).toBe(0);
	});

	it("counts nothing before the original day itself has come", () => {
		const entry = rolled("charged", "2026-12-10", "2026-12-08");
		expect(spent(entry, "2026-12-08", "2026-12-05")).toBe(0);
		expect(spent(entry, "2026-12-08", "2026-12-08")).toBe(4_000);
	});

	it("never moves a Planned line: it counts on its own day, up to today only", () => {
		const entry = rolled("planned", "2026-12-07", "2026-12-04");
		expect(spent(entry, "2026-12-05", "2026-12-05")).toBe(0);
		expect(spent(entry, "2026-12-05", "2026-12-07")).toBe(4_000);
		const early = rolled("planned", "2026-12-03", "2026-12-01");
		expect(spent(early, "2026-12-05", "2026-12-05")).toBe(4_000);
		// A Planned line in the next week counts there, from its own date, not in the original week.
		const crossing = rolled("planned", "2026-12-08", "2026-12-07");
		expect(spent(crossing, "2026-12-05", "2026-12-09")).toBe(0);
		expect(spent(crossing, "2026-12-09", "2026-12-09")).toBe(4_000);
	});

	it("never moves a Posted line, or one with no status", () => {
		const posted = rolled("posted", "2026-12-08", "2026-12-04");
		expect(spent(posted, "2026-12-05", "2026-12-09")).toBe(0);
		expect(spent(posted, "2026-12-09", "2026-12-09")).toBe(4_000);
		const bare = rolled(undefined, "2026-12-08", "2026-12-04");
		expect(spent(bare, "2026-12-05", "2026-12-09")).toBe(0);
		expect(spent(bare, "2026-12-09", "2026-12-09")).toBe(4_000);
	});

	it("falls back to the line's own date when the original day isn't before it", () => {
		// Moved earlier by hand after it rolled: the stale original day is ignored.
		const earlier = rolled("charged", "2026-12-03", "2026-12-04");
		expect(spent(earlier, "2026-12-01", "2026-12-03")).toBe(4_000);
		const same = rolled("charged", "2026-12-04", "2026-12-04");
		expect(spent(same, "2026-12-01", "2026-12-04")).toBe(4_000);
		expect(spent(rolled("charged", "2026-12-03", undefined), "2026-12-01", "2026-12-03")).toBe(4_000);
	});

	it("counts each split part, and a refund, by the original day too", () => {
		const split: EnvelopeEntry = {
			date: d("2026-12-07"),
			spentOn: d("2026-12-04"),
			status: "charged",
			amountCents: -5_000,
			parts: [
				{ envelopeId: "snacks", cents: 3_000 },
				{ envelopeId: "games", cents: 2_000 },
			],
		};
		expect(envelopeSummary(games, d("2026-12-05"), d("2026-12-05"), [split], [], all)?.spent).toBe(2_000);
		expect(envelopeSummary(snacks, d("2026-12-05"), d("2026-12-05"), [split], [], all)?.spent).toBe(3_000);
		const refund: EnvelopeEntry = { ...split, amountCents: 5_000 };
		// Weekly envelopes ignore refunds, rolled or not.
		expect(envelopeSummary(snacks, d("2026-12-05"), d("2026-12-05"), [refund], [], all)?.spent).toBe(0);
	});

	it("reads a custom envelope by the original day: before its start is not its charge", () => {
		const late = rolled("charged", "2026-12-02", "2026-11-30", 4_000, "party");
		expect(spent(late, "2026-12-01", "2026-12-02", party)).toBe(0);
		const inside = rolled("charged", "2026-12-22", "2026-12-19", 4_000, "party");
		expect(spent(inside, "2026-12-01", "2026-12-21", party)).toBe(4_000);
		const unknown = rolled("charged", "2026-12-22", undefined, 4_000, "party");
		expect(spent(unknown, "2026-12-01", "2026-12-21", party)).toBe(0);
	});

	it("is the same through the index, whatever the day, week and today", () => {
		const entries = [
			rolled("charged", "2026-12-07", "2026-12-04"),
			rolled("pending", "2026-12-08", "2026-12-07", 1_000),
			rolled("planned", "2026-12-09", "2026-12-04", 700),
			rolled("charged", "2026-12-16", "2026-12-01", 300),
			rolled("charged", "2026-12-03", "2026-12-04", 90),
			charge("2026-12-06", 20, "snacks"),
		];
		const index = entriesByDate(entries);
		for (const date of ["2026-11-30", "2026-12-01", "2026-12-05", "2026-12-08", "2026-12-15"].map(d)) {
			for (const today of ["2026-12-03", "2026-12-05", "2026-12-07", "2026-12-08", "2026-12-20"].map(d)) {
				expect(envelopeSummaryIn(snacks, date, today, index, [], all)).toEqual(
					envelopeSummary(snacks, date, today, entries, [], all),
				);
			}
		}
		// A line dated past the week's end and past today is still found for the original week:
		// 4,000 (rolled from Fri) + 300 (rolled from Tue Dec 1) + 90 (its own day, Dec 3).
		expect(envelopeSummaryIn(snacks, d("2026-12-05"), d("2026-12-05"), index, [], all)?.spent).toBe(4_390);
	});

	it("orders the index by the day each line counts on", () => {
		const entries = [
			rolled("charged", "2026-12-09", "2026-12-02", 100),
			rolled("charged", "2026-12-04", undefined, 200),
			rolled("charged", "2026-12-03", "2026-12-04", 300), // original day not before its date: its date
		];
		expect(entriesByDate(entries).sorted.map((e) => e.parts.at(0)?.cents)).toEqual([100, 300, 200]);
	});
});

describe("envelopeSummaryIn (the indexed read)", () => {
	// A made-up history: charges, refunds, zero amounts and later-dated entries across ten weeks, split between
	// envelopes, on a fixed pseudo-random walk so the test never changes.
	const history = (count: number): EnvelopeEntry[] => {
		const out: EnvelopeEntry[] = [];
		let seed = 12_345;
		const next = (n: number): number => {
			seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
			return seed % n;
		};
		const ids = ["snacks", "games", "party"];
		for (let i = 0; i < count; i++) {
			const cents = 100 + next(9_000);
			const kind = next(10);
			const amountCents = kind === 0 ? cents : kind === 1 ? 0 : -cents;
			const first = ids.at(next(ids.length)) ?? "snacks";
			const split = next(4) === 0;
			out.push({
				date: addDays(d("2026-10-20"), next(70)),
				amountCents,
				parts: split
					? [
							{ envelopeId: first, cents: cents - 50 },
							{ envelopeId: "games", cents: 50 },
						]
					: [{ envelopeId: first, cents }],
			});
		}
		return out;
	};

	it("gives exactly the numbers envelopeSummary does, for every envelope, day and today", () => {
		const entries = history(400);
		const index = entriesByDate(entries);
		const moves = [move(), move({ periodStart: d("2026-12-08"), madeOn: d("2026-12-09") })];
		const closed = weekly("old", 5_000, { closedOn: d("2026-11-10") });
		const envelopes = [...all, closed];
		let checked = 0;
		for (const envelope of envelopes) {
			for (let day = 0; day < 70; day += 3) {
				for (const today of ["2026-11-15", "2026-12-03", "2026-12-20", "2027-01-15"].map(d)) {
					const date = addDays(d("2026-10-20"), day);
					expect(envelopeSummaryIn(envelope, date, today, index, moves, envelopes)).toEqual(
						envelopeSummary(envelope, date, today, entries, moves, envelopes),
					);
					checked++;
				}
			}
		}
		expect(checked).toBe(envelopes.length * 24 * 4);
	});

	it("reads the eight-day bridge week whole, from its Monday to the Monday before the Tuesday weeks", () => {
		const entries = [
			charge("2026-11-15", 100, "snacks"), // the Sunday before the bridge week
			charge("2026-11-16", 200, "snacks"), // its first day
			charge("2026-11-23", 400, "snacks"), // its last day
			charge("2026-11-24", 800, "snacks"), // the first Tuesday week
		];
		const index = entriesByDate(entries);
		expect(envelopeSummaryIn(snacks, d("2026-11-20"), d("2026-12-03"), index, [], all)?.spent).toBe(600);
		expect(envelopeSummary(snacks, d("2026-11-20"), d("2026-12-03"), entries, [], all)?.spent).toBe(600);
	});

	it("counts a move made today but not one made tomorrow", () => {
		const index = entriesByDate([]);
		const made = (madeOn: string) =>
			envelopeSummaryIn(snacks, d("2026-12-03"), d("2026-12-03"), index, [move({ madeOn: d(madeOn) })], all);
		expect(made("2026-12-03")?.moved).toBe(2_000);
		expect(made("2026-12-04")?.moved).toBe(0);
	});

	it("counts an entry of 0 cents as neither a charge nor a refund", () => {
		const free: EnvelopeEntry = {
			date: d("2026-12-02"),
			amountCents: 0,
			parts: [{ envelopeId: "snacks", cents: 700 }],
		};
		for (const [envelope, date] of [
			[snacks, "2026-12-03"],
			[party, "2026-12-01"],
		] as const) {
			expect(
				envelopeSummaryIn(envelope, d(date), d("2026-12-03"), entriesByDate([free]), [], all)?.spent,
			).toBe(0);
			expect(envelopeSummary(envelope, d(date), d("2026-12-03"), [free], [], all)?.spent).toBe(0);
		}
	});

	it("counts entries on the first and last day of a week, and not the day before or after", () => {
		const entries = [
			charge("2026-11-30", 100, "snacks"), // Monday, the day before the week
			charge("2026-12-01", 200, "snacks"), // Tuesday, the first day
			charge("2026-12-07", 400, "snacks"), // Monday, the last day
			charge("2026-12-08", 800, "snacks"), // the day after
		];
		const s = envelopeSummaryIn(snacks, d("2026-12-04"), d("2026-12-20"), entriesByDate(entries), [], all);
		expect(s?.spent).toBe(600);
	});

	it("stops at today even when the week runs on, and counts today itself", () => {
		const entries = [charge("2026-12-03", 200, "snacks"), charge("2026-12-04", 400, "snacks")];
		const s = envelopeSummaryIn(snacks, d("2026-12-03"), d("2026-12-03"), entriesByDate(entries), [], all);
		expect(s?.spent).toBe(200);
	});

	it("reads a custom envelope from its start through today, late charges and refunds included", () => {
		const entries = [
			charge("2026-11-30", 100, "party"), // before the start
			charge("2026-12-01", 200, "party"),
			charge("2026-12-25", 400, "party"), // after the end: stays in its history
			{ date: d("2026-12-26"), amountCents: 150, parts: [{ envelopeId: "party", cents: 150 }] }, // a refund
			charge("2026-12-30", 800, "party"), // after today
		];
		const s = envelopeSummaryIn(party, d("2026-12-01"), d("2026-12-28"), entriesByDate(entries), [], all);
		expect(s?.spent).toBe(450);
	});

	it("keeps the order of entries on one day, and does not touch the caller's list", () => {
		const entries = [
			charge("2026-12-02", 100, "snacks"),
			charge("2026-12-01", 200, "games"),
			charge("2026-12-01", 300, "snacks"),
		];
		const before = structuredClone(entries);
		const index = entriesByDate(entries);
		expect(index.sorted.map((e) => e.parts.at(0)?.cents)).toEqual([200, 300, 100]);
		expect(entries).toEqual(before);
	});

	it("has no summary where there is no period, and throws on a bad amount, as envelopeSummary does", () => {
		const index = entriesByDate([charge("2026-12-03", 100, "snacks")]);
		expect(envelopeSummaryIn(party, d("2026-12-21"), d("2026-12-22"), index, [], all)).toBeUndefined();
		expect(() => entriesByDate([{ date: d("2026-12-03"), amountCents: -1.5, parts: [] }])).toThrow(
			RangeError,
		);
		const badPart: EnvelopeEntry = {
			date: d("2026-12-03"),
			amountCents: -100,
			parts: [{ envelopeId: "snacks", cents: 0.5 }],
		};
		expect(() =>
			envelopeSummaryIn(snacks, d("2026-12-03"), d("2026-12-03"), entriesByDate([badPart]), [], all),
		).toThrow(RangeError);
		expect(() => envelopeSummary(snacks, d("2026-12-03"), d("2026-12-03"), [badPart], [], all)).toThrow(
			RangeError,
		);
	});
});

describe("custom envelope history", () => {
	const entries = [
		charge("2026-11-30", 1_000, "party"), // before its start: not counted
		charge("2026-12-05", 12_000, "party"),
		{ date: d("2026-12-08"), amountCents: 2_500, parts: [{ envelopeId: "party", cents: 2_500 }] }, // a refund
		charge("2026-12-23", 4_000, "party"), // a late charge after its end
	];

	it("counts refunds and late charges after its end", () => {
		const s = envelopeSummary(party, d("2026-12-10"), d("2026-12-28"), entries, [], all);
		expect(s).toMatchObject({ budget: 30_000, spent: 13_500, left: 16_500 });
	});

	it("keeps counting after it's closed", () => {
		const closed = { ...party, closedOn: d("2026-12-21") };
		expect(envelopeSummary(closed, d("2026-12-10"), d("2026-12-28"), entries, [], all)?.spent).toBe(13_500);
		expect(
			shouldAutoClose(closed, {
				envelopeId: "party",
				period: { start: d("2026-12-01"), end: d("2026-12-20") },
				budget: 0,
				spent: 0,
				moved: 0,
				left: 0,
				over: false,
			}),
		).toBe(false);
	});

	it("counts money in carrying a custom part as a refund", () => {
		const moneyIn = {
			date: d("2026-12-04"),
			amountCents: 5_000,
			parts: [{ envelopeId: "party", cents: 5_000 }],
		};
		expect(envelopeSummary(party, d("2026-12-04"), d("2026-12-04"), [moneyIn], [], all)?.spent).toBe(-5_000);
	});

	it("weekly envelopes still ignore refunds", () => {
		const refund = {
			date: d("2026-12-02"),
			amountCents: 1_000,
			parts: [{ envelopeId: "snacks", cents: 1_000 }],
		};
		expect(envelopeSummary(snacks, d("2026-12-02"), d("2026-12-02"), [refund], [], all)?.spent).toBe(0);
	});
});

describe("moveProblems", () => {
	it("accepts a move within the week it's made in", () => {
		expect(moveProblems(move(), all)).toEqual([]);
	});

	it.each<[Partial<EnvelopeMove>, string]>([
		[{ cents: 0 }, "the amount must be more than $0"],
		[{ to: "games" }, "from and to are the same envelope"],
		[{ to: "nope" }, "no envelope nope"],
		[{ to: "party" }, "Block party isn't a weekly envelope"],
		[
			{ periodStart: d("2026-12-08") },
			"a move can only be for the week it's made in (the week of 2026-12-01)",
		],
	])("flags %j", (change, problem) => {
		expect(moveProblems(move(change), all)).toContain(problem);
	});

	it("reports a same-envelope problem once", () => {
		const closed = weekly("games", 8_000, { closedOn: d("2026-12-02") });
		expect(moveProblems(move({ to: "games" }), [closed])).toEqual([
			"from and to are the same envelope",
			"games is closed",
		]);
	});

	it("counts an envelope as closed from its closedOn day", () => {
		const closed = weekly("games", 8_000, { closedOn: d("2026-12-02") });
		expect(isOpenOn(closed, d("2026-12-01"))).toBe(true);
		expect(isOpenOn(closed, d("2026-12-02"))).toBe(false);
	});

	it("refuses a closed envelope", () => {
		const closed = weekly("games", 8_000, { closedOn: d("2026-12-02") });
		expect(moveProblems(move(), [snacks, closed])).toEqual(["games is closed"]);
	});
});

describe("envelopeReserve", () => {
	const summary = (o: Partial<EnvelopeSummary> = {}): EnvelopeSummary => ({
		envelopeId: "snacks",
		period: { start: d("2026-12-01"), end: d("2026-12-07") },
		budget: 15_000,
		spent: 10_500,
		moved: 0,
		left: 4_500,
		over: false,
		...o,
	});

	it("is the full amount before the period starts", () => {
		expect(envelopeReserve(snacks, summary(), d("2026-11-30"))).toBe(15_000);
	});

	it("is what's left while open, 0 when over", () => {
		expect(envelopeReserve(snacks, summary(), d("2026-12-05"))).toBe(4_500);
		expect(envelopeReserve(snacks, summary({ left: -300, over: true }), d("2026-12-05"))).toBe(0);
	});

	it("keeps a weekly period open through the first Wednesday after it ends, then 0", () => {
		expect(reserveOpenThrough({ start: d("2026-12-01"), end: d("2026-12-07") })).toBe("2026-12-09");
		expect(envelopeReserve(snacks, summary(), d("2026-12-09"))).toBe(4_500);
		expect(envelopeReserve(snacks, summary(), d("2026-12-10"))).toBe(0);
	});

	it("is 0 once the envelope is closed, or with no amount", () => {
		expect(envelopeReserve({ ...party, closedOn: d("2026-12-10") }, summary(), d("2026-12-10"))).toBe(0);
		expect(envelopeReserve(snacks, summary({ budget: undefined, left: undefined }), d("2026-11-30"))).toBe(0);
	});

	it("on the first day, holds what's left after spending that day, not the full amount", () => {
		expect(envelopeReserve(snacks, summary(), d("2026-12-01"))).toBe(4_500);
	});

	it("keeps a custom envelope's reserve after its end date until it's closed", () => {
		const s = summary({ envelopeId: "party", period: { start: d("2026-12-01"), end: d("2026-12-20") } });
		expect(envelopeReserve(party, s, d("2026-12-28"))).toBe(4_500);
	});
});

describe("reserveHoldDay: where the forecast puts a period's money", () => {
	const week = (start: string, end: string) => ({ start: d(start), end: d(end) });
	const tue = week("2026-12-01", "2026-12-07");

	it("is the first Friday of a Tuesday week (start + 3), a Monday week (start + 4) and the bridge week", () => {
		expect(reserveHoldDay(snacks, tue, d("2026-11-25"))).toBe("2026-12-04");
		expect(reserveHoldDay(snacks, week("2026-11-09", "2026-11-15"), d("2026-11-01"))).toBe("2026-11-13");
		expect(reserveHoldDay(snacks, week("2026-11-16", "2026-11-23"), d("2026-11-01"))).toBe("2026-11-20");
	});

	it("is the Friday itself for a period that starts on one, and the last day when no Friday falls inside", () => {
		expect(reserveHoldDay(snacks, week("2026-12-04", "2026-12-10"), d("2026-12-01"))).toBe("2026-12-04");
		expect(reserveHoldDay(snacks, week("2026-12-05", "2026-12-06"), d("2026-12-01"))).toBe("2026-12-06");
		expect(reserveHoldDay(snacks, week("2026-12-07", "2026-12-10"), d("2026-12-01"))).toBe("2026-12-10");
		expect(reserveHoldDay(snacks, week("2026-12-05", "2026-12-11"), d("2026-12-01"))).toBe("2026-12-11");
	});

	it("is the Friday through the Friday itself, and nothing from the day after", () => {
		expect(reserveHoldDay(snacks, tue, d("2026-12-03"))).toBe("2026-12-04");
		expect(reserveHoldDay(snacks, tue, d("2026-12-04"))).toBe("2026-12-04");
		expect(reserveHoldDay(snacks, tue, d("2026-12-05"))).toBeUndefined();
		expect(reserveHoldDay(snacks, tue, d("2026-12-30"))).toBeUndefined();
	});

	it("leaves a custom envelope on its start day, or today once that has passed", () => {
		const range = week("2026-12-01", "2026-12-20");
		expect(reserveHoldDay(party, range, d("2026-11-20"))).toBe("2026-12-01");
		expect(reserveHoldDay(party, range, d("2026-12-01"))).toBe("2026-12-01");
		expect(reserveHoldDay(party, range, d("2026-12-05"))).toBe("2026-12-05");
		expect(reserveHoldDay(party, range, d("2027-01-05"))).toBe("2027-01-05");
	});
});

describe("closing, pulls, problems and privacy", () => {
	it("auto-closes a custom envelope at 0 left, never a weekly one", () => {
		const s = envelopeSummary(
			party,
			d("2026-12-10"),
			d("2026-12-10"),
			[charge("2026-12-05", 30_000, "party")],
			[],
			all,
		);
		expect(s && shouldAutoClose(party, s)).toBe(true);
		const w = envelopeSummary(
			snacks,
			d("2026-12-05"),
			d("2026-12-05"),
			[charge("2026-12-02", 15_000, "snacks")],
			[],
			all,
		);
		expect(w && shouldAutoClose(snacks, w)).toBe(false);
	});

	it("offers pulls from other open weekly envelopes that cover the shortfall alone, most left first", () => {
		const fun = weekly("fun", 5_000);
		const summaries = [snacks, games, fun, party].flatMap((e) => {
			const s = envelopeSummary(e, d("2026-12-03"), d("2026-12-03"), [], [], [snacks, games, fun, party]);
			return s ? [s] : [];
		});
		expect(
			pullCandidates("snacks", 6_000, summaries, [snacks, games, fun, party], d("2026-12-03")).map(
				(s) => s.envelopeId,
			),
		).toEqual(["games"]);
		expect(
			pullCandidates("snacks", 4_000, summaries, [snacks, games, fun, party], d("2026-12-03")).map(
				(s) => s.envelopeId,
			),
		).toEqual(["games", "fun"]);
	});

	it("flags a weekly envelope with no amount and two envelopes with the same tag", () => {
		const noAmount = weekly("tea", 0, { cadence: { kind: "weekly", amounts: [] } });
		const twin = weekly("Snacks2", 1_000, { tag: "SNACKS" });
		expect(envelopeProblems([snacks, noAmount, twin])).toEqual(
			new Map([
				["snacks", ["same tag as Snacks2"]],
				["tea", ["no amount"]],
				["Snacks2", ["same tag as snacks"]],
			]),
		);
	});

	it("lets a closed envelope's tag be used again, and flags a custom range that ends before it starts", () => {
		const old = { ...party, id: "old", closedOn: d("2025-12-31") };
		const backwards: Envelope = {
			...party,
			id: "back",
			tag: "back",
			cadence: { kind: "custom", start: d("2026-12-20"), end: d("2026-12-01"), cents: 1_000 },
		};
		expect(envelopeProblems([party, old, backwards])).toEqual(
			new Map([["back", ["end date is before the start date"]]]),
		);
	});

	it("accepts a custom range of a single day", () => {
		const oneDay: Envelope = {
			...party,
			id: "one",
			tag: "one",
			cadence: { kind: "custom", start: d("2026-12-05"), end: d("2026-12-05"), cents: 1_000 },
		};
		expect(envelopeProblems([oneDay])).toEqual(new Map());
	});

	it("offers no pulls for a shortfall of 0 or less", () => {
		const s = envelopeSummary(games, d("2026-12-03"), d("2026-12-03"), [], [], all);
		expect(s && pullCandidates("snacks", 0, [s], all, d("2026-12-03"))).toEqual([]);
	});

	it("shows a private envelope's name only to its creator", () => {
		const secret = { ...party, private: true };
		expect(envelopeNameFor(secret, "sam")).toBe("Block party");
		expect(envelopeNameFor(secret, "pat")).toBeUndefined();
		expect(envelopeNameFor(party, "pat")).toBe("Block party");
	});
});

describe("a fund's corrections (MR-138)", () => {
	const base: Envelope = {
		...party,
		id: "gift",
		name: "Gift fund",
		tag: "gift",
		kind: "fund",
		cadence: { kind: "custom", start: d("2026-12-01"), end: d("2027-01-31"), cents: 100_000 },
	};
	const today = d("2026-12-10");
	const money = (date: string, amountCents: number): EnvelopeEntry => ({
		date: d(date),
		amountCents,
		parts: [{ envelopeId: "gift", cents: Math.abs(amountCents) }],
	});
	// A $1,000.00 fund, a $300.00 charge and $150.00 paid back: $700.00 left, $150.00 owed, as MR-135 has it.
	const history = [money("2026-12-05", -30_000), money("2026-12-08", 15_000)];
	const correction = (id: string, date: string, cents: number) => ({
		id,
		date: d(date),
		cents,
		note: "",
		by: "gomez",
	});
	const read = (corrections: Envelope["corrections"], entries = history) => {
		const fund: Envelope = corrections === undefined ? base : { ...base, corrections };
		return envelopeSummary(fund, d("2026-12-01"), today, entries, [], [fund]);
	};

	it("a fund nobody corrected reads exactly as before, with no adjusted figure at all", () => {
		const summary = read(undefined);
		expect(summary).toMatchObject({ left: 70_000, spent: 30_000 });
		expect(summary?.fund).toEqual({ start: 100_000, spent: 30_000, returned: 0, paidBack: 15_000 });
		expect(read([])?.fund).toEqual({ start: 100_000, spent: 30_000, returned: 0, paidBack: 15_000 });
	});

	it("a correction that takes $50.00 off comes off what is left and adds to what is owed, and moves no entry", () => {
		const summary = read([correction("c1", "2026-12-09", 5_000)]);
		expect(summary).toMatchObject({ budget: 100_000, spent: 35_000, left: 65_000, over: false });
		expect(summary?.fund).toEqual({
			start: 100_000,
			spent: 30_000,
			returned: 0,
			paidBack: 15_000,
			adjusted: 5_000,
		});
	});

	it("a correction that puts $40.00 back raises what is left and lowers what is owed", () => {
		const summary = read([correction("c1", "2026-12-09", -4_000)]);
		expect(summary).toMatchObject({ spent: 26_000, left: 74_000 });
		expect(summary?.fund?.adjusted).toBe(-4_000);
	});

	it("several corrections add up, and a pair that cancels still says the fund was corrected", () => {
		expect(
			read([correction("c1", "2026-12-06", 5_000), correction("c2", "2026-12-09", 2_500)]),
		).toMatchObject({
			left: 62_500,
			fund: { adjusted: 7_500 },
		});
		const cancelled = read([correction("c1", "2026-12-06", 5_000), correction("c2", "2026-12-09", -5_000)]);
		expect(cancelled).toMatchObject({ left: 70_000, fund: { adjusted: 0 } });
	});

	it("counts a correction dated today, and ignores one dated after today or before the fund's first day", () => {
		expect(read([correction("c1", "2026-12-10", 100)])).toMatchObject({
			left: 69_900,
			fund: { adjusted: 100 },
		});
		const ignored = read([correction("c1", "2026-12-11", 100), correction("c2", "2026-11-30", 100)]);
		expect(ignored).toMatchObject({ left: 70_000 });
		expect(ignored?.fund).toEqual({ start: 100_000, spent: 30_000, returned: 0, paidBack: 15_000 });
	});

	it("takes the fund over when it takes off more than is left", () => {
		expect(read([correction("c1", "2026-12-09", 75_000)])).toMatchObject({ left: -5_000, over: true });
	});

	it("only a fund reads corrections: a budget envelope with some is unchanged", () => {
		const budget: Envelope = { ...party, corrections: [correction("c1", "2026-12-09", 5_000)] };
		const plain = envelopeSummary(party, d("2026-12-01"), today, [], [], [party]);
		expect(envelopeSummary(budget, d("2026-12-01"), today, [], [], [budget])).toEqual(plain);
	});

	it("is whole cents only", () => {
		expect(() => read([correction("c1", "2026-12-09", 0.5)])).toThrow(RangeError);
	});

	it("a fund holds nothing back in the forecast, corrected or not", () => {
		const fund: Envelope = { ...base, corrections: [correction("c1", "2026-12-09", 5_000)] };
		const summary = envelopeSummary(fund, d("2026-12-01"), today, history, [], [fund]);
		expect(summary).toBeDefined();
		if (summary !== undefined) expect(envelopeReserve(fund, summary, today)).toBe(0);
	});
});

describe("a fund's tally (MR-135)", () => {
	// A $1,000.00 fund that sits in savings: its start is the form's Total.
	const fund: Envelope = {
		...party,
		id: "gift",
		name: "Gift fund",
		tag: "gift",
		kind: "fund",
		cadence: { kind: "custom", start: d("2026-12-01"), end: d("2027-01-31"), cents: 100_000 },
	};
	const money = (
		date: string,
		amountCents: number,
		cents: number,
		extra: Partial<EnvelopeEntry> = {},
	): EnvelopeEntry => ({
		date: d(date),
		amountCents,
		parts: [{ envelopeId: "gift", cents }],
		...extra,
	});
	const today = d("2026-12-10");
	const tally = (entries: readonly EnvelopeEntry[]) =>
		envelopeSummary(
			fund,
			fund.cadence.kind === "custom" ? fund.cadence.start : today,
			today,
			entries,
			[],
			[fund],
		);

	it("starts with its amount, with nothing spent, given back or paid back", () => {
		expect(tally([])).toMatchObject({
			budget: 100_000,
			spent: 0,
			left: 100_000,
			over: false,
			moved: 0,
			fund: { start: 100_000, spent: 0, returned: 0, paidBack: 0 },
		});
	});

	it("a $300.00 charge leaves $700.00 in the fund and $300.00 owed to checking", () => {
		const s = tally([money("2026-12-05", -30_000, 30_000)]);
		expect(s).toMatchObject({
			budget: 100_000,
			spent: 30_000,
			left: 70_000,
			fund: { start: 100_000, spent: 30_000, returned: 0, paidBack: 0 },
		});
	});

	it("income tagged to the fund pays down what is owed and never raises the fund", () => {
		const s = tally([money("2026-12-05", -30_000, 30_000), money("2026-12-08", 15_000, 15_000)]);
		expect(s).toMatchObject({
			budget: 100_000,
			spent: 30_000,
			left: 70_000,
			over: false,
			fund: { start: 100_000, spent: 30_000, returned: 0, paidBack: 15_000 },
		});
	});

	it("a marked return comes off the fund as well", () => {
		const s = tally([
			money("2026-12-02", -4_000, 4_000),
			money("2026-12-09", -5_000, 5_000, { fundReturn: true }),
		]);
		expect(s).toMatchObject({
			spent: 9_000,
			left: 91_000,
			fund: { start: 100_000, spent: 4_000, returned: 5_000, paidBack: 0 },
		});
	});

	it("counts money dated today, and a single cent", () => {
		expect(tally([money("2026-12-10", -1, 1)])).toMatchObject({
			left: 99_999,
			fund: { spent: 1, paidBack: 0 },
		});
		expect(tally([money("2026-12-10", 1, 1)])).toMatchObject({
			left: 100_000,
			fund: { spent: 0, paidBack: 1 },
		});
		// Tomorrow's is not counted yet.
		expect(tally([money("2026-12-11", -7_000, 7_000), money("2026-12-11", 7_000, 7_000)])).toMatchObject({
			left: 100_000,
			fund: { spent: 0, paidBack: 0 },
		});
	});

	it("is over when more went out than the fund started with", () => {
		expect(tally([money("2026-12-03", -100_001, 100_001)])).toMatchObject({ left: -1, over: true });
		expect(tally([money("2026-12-03", -100_000, 100_000)])).toMatchObject({ left: 0, over: false });
	});

	it("counts only its own part of an entry, and only from its first day up to today", () => {
		const split: EnvelopeEntry = {
			date: d("2026-12-04"),
			amountCents: -3_000,
			parts: [
				{ envelopeId: "gift", cents: 1_000 },
				{ envelopeId: "snacks", cents: 2_000 },
			],
		};
		const s = tally([
			split,
			money("2026-11-30", -9_000, 9_000),
			money("2026-12-11", -7_000, 7_000),
			{ date: d("2026-12-05"), amountCents: 0, parts: [{ envelopeId: "gift", cents: 500 }] },
		]);
		expect(s).toMatchObject({ spent: 1_000, left: 99_000 });
	});

	it("an entry with no part for the fund, like a transfer from savings, leaves it alone", () => {
		const pull: EnvelopeEntry = { date: d("2026-12-06"), amountCents: 6_000, parts: [] };
		expect(tally([money("2026-12-02", -4_000, 4_000), pull])).toMatchObject({
			left: 96_000,
			fund: { paidBack: 0 },
		});
	});

	it("late spending after its last day still counts", () => {
		const late = envelopeSummary(
			fund,
			d("2026-12-01"),
			d("2027-02-10"),
			[money("2027-02-05", -700, 700)],
			[],
			[fund],
		);
		expect(late).toMatchObject({ spent: 700, left: 99_300 });
	});

	it("holds nothing back in the forecast: its money is in savings, not in checking", () => {
		const s = tally([money("2026-12-03", -4_000, 4_000)]);
		if (s === undefined) throw new Error("no summary");
		expect(s.left).toBe(96_000);
		expect(envelopeReserve(fund, s, today)).toBe(0);
		expect(envelopeReserve(fund, s, d("2026-11-20"))).toBe(0);
		const over = tally([money("2026-12-03", -400_000, 400_000)]);
		if (over === undefined) throw new Error("no summary");
		expect(envelopeReserve(fund, over, today)).toBe(0);
		// A budget envelope of the same shape still holds what is left.
		const budget: Envelope = { ...fund, kind: "budget" };
		const b = envelopeSummary(budget, d("2026-12-01"), today, [], [], [budget]);
		if (b === undefined) throw new Error("no summary");
		expect(envelopeReserve(budget, b, today)).toBe(100_000);
	});

	it("never closes by itself, even at 0", () => {
		const s = tally([money("2026-12-03", -100_000, 100_000)]);
		if (s === undefined) throw new Error("no summary");
		expect(s.left).toBe(0);
		expect(shouldAutoClose(fund, s)).toBe(false);
		expect(shouldAutoClose({ ...fund, kind: "budget" }, { ...s, left: 0 })).toBe(true);
	});

	it("the indexed read gives the same numbers", () => {
		const entries = [
			money("2026-12-02", -25_000, 25_000),
			money("2026-12-04", 5_000, 5_000),
			money("2026-12-09", -5_000, 5_000, { fundReturn: true }),
		];
		expect(envelopeSummaryIn(fund, d("2026-12-01"), today, entriesByDate(entries), [], [fund])).toEqual(
			tally(entries),
		);
	});

	it("a return mark on a budget envelope means nothing", () => {
		const s = envelopeSummary(
			party,
			d("2026-12-01"),
			today,
			[charge("2026-12-02", 1_000, "party")].map((e) => ({ ...e, fundReturn: true as const })),
			[],
			all,
		);
		expect(s).toMatchObject({ spent: 1_000 });
		expect(s?.fund).toBeUndefined();
	});
});

describe("archiving a closed envelope when its closing week has passed (MR-136)", () => {
	// Tue 2026-12-01 to Mon 2026-12-07 is one envelope week.
	const closed = (closedOn: string, builtIn = false) => ({ closedOn: d(closedOn), builtIn });

	it("can be reopened through the Monday that ends the week it closed in", () => {
		expect(reopenableThrough(d("2026-12-01"))).toBe("2026-12-07");
		expect(reopenableThrough(d("2026-12-07"))).toBe("2026-12-07");
		expect(reopenableThrough(d("2026-12-08"))).toBe("2026-12-14");
	});

	it("is archived from the day after that Monday, not before", () => {
		expect(isArchived(closed("2026-12-02"), d("2026-12-07"))).toBe(false);
		expect(isArchived(closed("2026-12-02"), d("2026-12-08"))).toBe(true);
		expect(isArchived(closed("2026-12-07"), d("2026-12-07"))).toBe(false);
		expect(isArchived(closed("2026-12-07"), d("2026-12-08"))).toBe(true);
	});

	it("an open envelope and a built-in one are never archived", () => {
		expect(isArchived({ builtIn: false }, d("2027-12-01"))).toBe(false);
		expect(isArchived(closed("2026-01-06", true), d("2027-12-01"))).toBe(false);
	});
});

describe("entryEffect (the one rule the totals and the charge list both read)", () => {
	const week = { start: d("2026-12-01"), end: d("2026-12-07") };
	const today = d("2026-12-03");
	const e = (date: string, cents: number, extra: Partial<EnvelopeEntry> = {}): EnvelopeEntry => ({
		date: d(date),
		amountCents: cents,
		parts: [{ envelopeId: "snacks", cents: Math.abs(cents) }],
		...extra,
	});

	it("counts a charge in the week as spent, summing this envelope's parts", () => {
		expect(entryEffect(snacks, week, today, e("2026-12-02", -500))).toEqual({ kind: "spent", cents: 500 });
		const split = e("2026-12-02", -900, {
			parts: [
				{ envelopeId: "snacks", cents: 300 },
				{ envelopeId: "other", cents: 400 },
				{ envelopeId: "snacks", cents: 200 },
			],
		});
		expect(entryEffect(snacks, week, today, split)).toEqual({ kind: "spent", cents: 500 });
	});

	it("counts nothing outside the week, after today, for nothing, or for another envelope", () => {
		expect(entryEffect(snacks, week, today, e("2026-11-30", -500))).toBeUndefined();
		expect(entryEffect(snacks, week, today, e("2026-12-04", -500))).toBeUndefined();
		expect(entryEffect(snacks, week, today, e("2026-12-08", -500))).toBeUndefined();
		expect(entryEffect(snacks, week, today, e("2026-12-02", 0))).toBeUndefined();
		expect(
			entryEffect(snacks, week, today, e("2026-12-02", -500, { parts: [{ envelopeId: "x", cents: 500 }] })),
		).toBe(undefined);
	});

	it("a weekly envelope ignores a refund, a custom one counts it", () => {
		expect(entryEffect(snacks, week, today, e("2026-12-02", 500))).toBeUndefined();
		const range = { start: d("2026-11-20"), end: d("2026-11-30") };
		const trip = weekly("snacks", 0, { cadence: { kind: "custom", ...range, cents: 10_000 } });
		expect(entryEffect(trip, range, today, e("2026-12-02", 500))).toEqual({ kind: "refund", cents: 500 });
	});

	it("counts a rolled Charged line on the day it was spent", () => {
		const rolled = e("2026-12-02", -500, { status: "charged", spentOn: d("2026-11-30") });
		expect(entryEffect(snacks, week, today, rolled)).toBeUndefined();
		expect(entryEffect(snacks, { start: d("2026-11-24"), end: d("2026-11-30") }, today, rolled)).toEqual({
			kind: "spent",
			cents: 500,
		});
	});

	it("a fund reads money in as paid back, money out as spent, a marked return as given back", () => {
		const fund = weekly("snacks", 0, {
			kind: "fund",
			cadence: { kind: "custom", start: d("2026-11-01"), end: d("2026-12-31"), cents: 10_000 },
		});
		const range = { start: d("2026-11-01"), end: d("2026-12-31") };
		expect(entryEffect(fund, range, today, e("2026-11-05", 700))).toEqual({ kind: "paidBack", cents: 700 });
		expect(entryEffect(fund, range, today, e("2026-11-05", -300))).toEqual({ kind: "spent", cents: 300 });
		expect(entryEffect(fund, range, today, e("2026-11-05", -300, { fundReturn: true }))).toEqual({
			kind: "returned",
			cents: 300,
		});
		expect(entryEffect(fund, range, today, e("2026-10-31", -300))).toBeUndefined();
		// A fund counts a line on its own date, never on the day a rolled line was spent.
		const rolled = e("2026-11-05", -300, { status: "charged", spentOn: d("2026-10-30") });
		expect(entryEffect(fund, range, today, rolled)).toEqual({ kind: "spent", cents: 300 });
		expect(entryEffect(fund, range, today, e("2026-12-04", -300))).toBeUndefined();
	});

	it("refuses a part that isn't whole cents", () => {
		expect(() =>
			entryEffect(
				snacks,
				week,
				today,
				e("2026-12-02", -500, { parts: [{ envelopeId: "snacks", cents: 1.5 }] }),
			),
		).toThrow(RangeError);
	});
});
