import { describe, expect, it } from "vitest";
import { entry, ledgerOf } from "./ledger-fixture.ts";
import {
	buildForecast,
	checkEnvelope,
	envelopeCovers,
	envelopeReserve,
	envelopeRow,
	envelopesPage,
	envelopesSnapshotOf,
	envelopeSummary,
	envelopeSummaryIn,
	entriesByDate,
	isWeekClosed,
	parseIsoDate,
	pullCandidates,
	weekActionOf,
	weekChangeCheck,
	closedMoveProblems,
	envelopeCharges,
	ALREADY_CLOSED_FOR_WEEK,
	CLOSE_WEEK_NOT_FOR_YOU,
	CLOSED_THAT_WEEK_WORDS,
	CLOSED_WEEK_WORDS,
	NOT_CLOSED_FOR_WEEK,
	ONLY_WEEKLY_CLOSES_FOR_WEEK,
	type Envelope,
	type EnvelopeEntry,
	type EnvelopeMove,
	type EnvelopeFacts,
	type EnvelopeRecord,
	type EnvelopeSummary,
	type EnvelopeViewer,
} from "../src/index.ts";

const d = parseIsoDate;
// Thu Dec 3, 2026: the envelope week runs Tue Dec 1 to Mon Dec 7; the next one starts Tue Dec 8.
const TODAY = d("2026-12-03");
const THIS_WEEK = d("2026-12-01");
const NEXT_WEEK = d("2026-12-08");

const weekly = (id: string, cents: number, over: Partial<Envelope> = {}): Envelope => ({
	id,
	name: id,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents }] },
	private: false,
	createdBy: "pat",
	builtIn: true,
	...over,
});
const shopping = weekly("shopping", 9_000);
const closedShopping = weekly("shopping", 9_000, { closedWeeks: [THIS_WEEK] });
const groceries = weekly("groceries", 22_500);

const spend = (envelopeId: string, cents: number, date = "2026-12-02"): EnvelopeEntry => ({
	date: d(date),
	amountCents: -cents,
	parts: [{ envelopeId, cents }],
});

const summaryOf = (e: Envelope, entries: readonly EnvelopeEntry[] = [], all: readonly Envelope[] = [e]) => {
	const found = envelopeSummary(e, TODAY, TODAY, entries, [], all);
	if (found === undefined) throw new Error("no summary");
	return found;
};

describe("a weekly envelope closed for a week (MR-184)", () => {
	it("is closed only for the weeks it names, and only a weekly envelope can be", () => {
		const period = { start: THIS_WEEK, end: d("2026-12-07") };
		expect(isWeekClosed(closedShopping, period)).toBe(true);
		expect(isWeekClosed(shopping, period)).toBe(false);
		expect(isWeekClosed(closedShopping, { start: NEXT_WEEK, end: d("2026-12-14") })).toBe(false);
		const custom: Envelope = {
			...shopping,
			builtIn: false,
			cadence: { kind: "custom", start: THIS_WEEK, end: d("2026-12-20"), cents: 5_000 },
			closedWeeks: [THIS_WEEK],
		};
		expect(isWeekClosed(custom, period)).toBe(false);
	});

	it("keeps its figures and says it is closed: what was spent still counts and over still shows", () => {
		expect(summaryOf(shopping)).not.toHaveProperty("closed");
		const closed = summaryOf(closedShopping, [spend("shopping", 6_000)]);
		expect(closed).toMatchObject({ budget: 9_000, spent: 6_000, left: 3_000, over: false, closed: true });
		const over = summaryOf(closedShopping, [spend("shopping", 9_500)]);
		expect(over).toMatchObject({ spent: 9_500, left: -500, over: true, closed: true });
	});

	it("the indexed summary reads the same closure", () => {
		const entries = [spend("shopping", 6_000)];
		const index = entriesByDate(entries);
		expect(envelopeSummaryIn(closedShopping, TODAY, TODAY, index, [], [closedShopping])).toEqual(
			summaryOf(closedShopping, entries),
		);
	});

	it("holds nothing back: the reserve is 0 whatever is left, and the open week still holds its left", () => {
		const entries = [spend("shopping", 6_000)];
		expect(envelopeReserve(shopping, summaryOf(shopping, entries), TODAY)).toBe(3_000);
		expect(envelopeReserve(closedShopping, summaryOf(closedShopping, entries), TODAY)).toBe(0);
		expect(envelopeReserve(closedShopping, summaryOf(closedShopping), TODAY)).toBe(0);
	});

	it("opens again by itself: next week's reserve is the full amount", () => {
		const nextWeek = envelopeSummary(closedShopping, NEXT_WEEK, TODAY, [], [], [closedShopping]);
		expect(nextWeek).not.toHaveProperty("closed");
		expect(nextWeek === undefined ? -1 : envelopeReserve(closedShopping, nextWeek, TODAY)).toBe(9_000);
	});

	it("the forecast holds the open week's reserve and nothing for a closed one", () => {
		const base = { today: TODAY, openingCents: 100_000, entries: [], recurring: [], moves: [], setAside: [] };
		const reserves = (envelopes: readonly Envelope[]) =>
			buildForecast({ ...base, envelopes }).days.flatMap((day) =>
				day.lines.filter((l) => l.kind === "reserve" && l.periodStart === THIS_WEEK),
			);
		expect(reserves([shopping, groceries]).map((l) => l.amountCents)).toEqual([-9_000, -22_500]);
		expect(reserves([closedShopping, groceries]).map((l) => l.amountCents)).toEqual([-22_500]);
		const open = buildForecast({ ...base, envelopes: [shopping] });
		const closed = buildForecast({ ...base, envelopes: [closedShopping] });
		// The unspent allowance is simply not held back: from its Friday (Dec 4) every day ends $90.00 higher, and today is the same.
		expect(closed.days.at(0)?.endingCents).toBe(open.days.at(0)?.endingCents);
		expect(closed.days.at(1)?.endingCents).toBe((open.days.at(1)?.endingCents ?? 0) + 9_000);
		expect(closed.days.at(-1)?.endingCents).toBe((open.days.at(-1)?.endingCents ?? 0) + 9_000);
	});

	it("a purchase checked against it goes wholly through cash flow, and it offers no pull", () => {
		const summary = summaryOf(closedShopping, [], [closedShopping, groceries]);
		const check = checkEnvelope(summary, 2_000, TODAY, [summary], [closedShopping, groceries]);
		expect(check).toEqual({ status: "closed", when: "this", envelopeId: "shopping" });
		expect(envelopeCovers(check, 2_000)).toBe(0);
		expect(envelopeCovers(check, 2_000, 1_500)).toBe(0);
		// The same purchase in an open Shopping is covered by what it holds back.
		const open = summaryOf(shopping);
		expect(envelopeCovers(checkEnvelope(open, 2_000, TODAY, [open], [shopping]), 2_000)).toBe(2_000);
	});

	it("is never a source for a pull", () => {
		const closed: EnvelopeSummary = summaryOf(closedShopping, [], [closedShopping, groceries]);
		const other = summaryOf(groceries, [], [closedShopping, groceries]);
		const all = [closedShopping, groceries, weekly("eating", 1_000)];
		const short = envelopeSummary(all[2] ?? groceries, TODAY, TODAY, [], [], all);
		expect(short).toBeDefined();
		expect(pullCandidates("eating", 500, [closed, other], all, TODAY).map((s) => s.envelopeId)).toEqual([
			"groceries",
		]);
	});
});

describe("closing and reopening a week from the Envelopes page (MR-184)", () => {
	const facts = (over: Partial<EnvelopeFacts> = {}): EnvelopeFacts => ({
		id: "shopping",
		name: "Shopping",
		tag: "shopping",
		kind: "budget",
		cadence: "weekly",
		amountCents: 9_000,
		spentCents: 1_200,
		leftCents: 7_800,
		private: false,
		createdBy: "gomez",
		builtIn: true,
		version: 0,
		...over,
	});
	const record = (over: Partial<EnvelopeFacts> = {}): EnvelopeRecord => {
		const found = envelopesSnapshotOf(
			{
				today: TODAY,
				viewerId: "gomez",
				viewerRole: "admin",
				people: [{ id: "gomez", name: "Gomez" }],
				facts: [facts(over)],
				taken: [],
			},
			{ hides: () => false, id: (id) => id },
		).envelopes.at(0);
		if (found === undefined) throw new Error("no record");
		return found;
	};

	it("the snapshot carries the flag only when the week is closed", () => {
		expect(record()).not.toHaveProperty("closedThisWeek");
		expect(record({ closedThisWeek: true }).closedThisWeek).toBe(true);
	});

	it("the admin's row has Close this week, or Reopen once closed; nobody else has a button", () => {
		expect(weekActionOf(record(), "admin")).toBe("close");
		expect(weekActionOf(record({ closedThisWeek: true }), "admin")).toBe("reopen");
		expect(weekActionOf(record(), "member")).toBeUndefined();
		expect(weekActionOf(record({ closedThisWeek: true }), "member")).toBeUndefined();
		const fund = record({ id: "trip", builtIn: false, cadence: "custom", kind: "fund" });
		expect(weekActionOf(fund, "admin")).toBeUndefined();
		expect(envelopeRow(record(), TODAY, "admin").weekAction).toBe("close");
		expect(envelopeRow(record(), TODAY, "member")).not.toHaveProperty("weekAction");
	});

	it("a closed row says so in words: a chip, and when it opens again", () => {
		const open = envelopeRow(record(), TODAY, "admin");
		expect(open.chips).toEqual(["Weekly"]);
		expect(open.status).toBe("Open every week.");
		const closed = envelopeRow(record({ closedThisWeek: true }), TODAY, "member");
		expect(closed.chips).toEqual(["Weekly", CLOSED_WEEK_WORDS]);
		expect(closed.status).toBe(
			"Closed this week. Nothing is held back for it; it opens again on Dec 8, 2026.",
		);
		expect(closed.note).toBe(closed.status);
	});

	it("a closed row that is also over says both", () => {
		const row = envelopeRow(record({ closedThisWeek: true, leftCents: -500 }), TODAY, "admin");
		expect(row.status).toBe(
			"Closed this week. Nothing is held back for it; it opens again on Dec 8, 2026. It is over its amount.",
		);
		expect(row.alerts).toEqual(["Over its amount"]);
	});

	it("the weekly card's rows are listed with their week button, in order", () => {
		const snapshot = {
			today: TODAY,
			envelopes: [record(), record({ id: "groceries", name: "Groceries", closedThisWeek: true })],
			taken: [],
		};
		expect(envelopesPage(snapshot, "admin").weekly.map((r) => r.weekAction)).toEqual(["close", "reopen"]);
		expect(envelopesPage(snapshot, "member").weekly.map((r) => r.weekAction)).toEqual([undefined, undefined]);
	});

	it("a button needs a visible, built-in, weekly envelope: each fact counts on its own", () => {
		const ok = record();
		expect(weekActionOf({ ...ok, hidden: true }, "admin")).toBeUndefined();
		expect(weekActionOf({ ...ok, builtIn: false }, "admin")).toBeUndefined();
		expect(weekActionOf({ ...ok, cadence: "custom" }, "admin")).toBeUndefined();
		expect(weekChangeCheck({ ...ok, hidden: true }, "close", "admin")).toEqual({
			ok: false,
			message: ONLY_WEEKLY_CLOSES_FOR_WEEK,
		});
		expect(weekChangeCheck({ ...ok, builtIn: false }, "close", "admin")).toEqual({
			ok: false,
			message: ONLY_WEEKLY_CLOSES_FOR_WEEK,
		});
		expect(weekChangeCheck({ ...ok, cadence: "custom" }, "close", "admin")).toEqual({
			ok: false,
			message: ONLY_WEEKLY_CLOSES_FOR_WEEK,
		});
	});

	it("a custom envelope never reads as closed for the week, whatever its record says", () => {
		const custom = { ...record({ closedThisWeek: true }), builtIn: false };
		const row = envelopeRow(custom, TODAY, "admin");
		expect(row.chips).not.toContain(CLOSED_WEEK_WORDS);
		expect(row.status).not.toContain(CLOSED_WEEK_WORDS);
	});

	it("refuses what the page could not have asked for, in words", () => {
		const check = (e: EnvelopeRecord, action: "close" | "reopen", who: EnvelopeViewer = "admin") =>
			weekChangeCheck(e, action, who);
		expect(check(record(), "close")).toEqual({ ok: true });
		expect(check(record({ closedThisWeek: true }), "reopen")).toEqual({ ok: true });
		expect(check(record({ closedThisWeek: true }), "close")).toEqual({
			ok: false,
			message: ALREADY_CLOSED_FOR_WEEK,
		});
		expect(check(record(), "reopen")).toEqual({ ok: false, message: NOT_CLOSED_FOR_WEEK });
		expect(check(record(), "close", "member")).toEqual({ ok: false, message: CLOSE_WEEK_NOT_FOR_YOU });
		expect(check(record({ builtIn: false, cadence: "custom" }), "close")).toEqual({
			ok: false,
			message: ONLY_WEEKLY_CLOSES_FOR_WEEK,
		});
	});
});

describe("a closed row's figures say closed, not how much is left (MR-184)", () => {
	const record = (leftCents: number, closedThisWeek: boolean): EnvelopeRecord => {
		const found = envelopesSnapshotOf(
			{
				today: TODAY,
				viewerId: "gomez",
				viewerRole: "admin",
				people: [{ id: "gomez", name: "Gomez" }],
				facts: [
					{
						id: "shopping",
						name: "Shopping",
						tag: "shopping",
						kind: "budget",
						cadence: "weekly",
						amountCents: 9_000,
						spentCents: 9_000 - leftCents,
						leftCents,
						private: false,
						createdBy: "gomez",
						builtIn: true,
						version: 0,
						...(closedThisWeek ? { closedThisWeek: true as const } : {}),
					},
				],
				taken: [],
			},
			{ hides: () => false, id: (id) => id },
		).envelopes.at(0);
		if (found === undefined) throw new Error("no record");
		return found;
	};
	const left = (row: ReturnType<typeof envelopeRow>) => row.facts.find((f) => f.term === "Left");

	it("an open row says how much is left", () => {
		const row = envelopeRow(record(7_800, false), TODAY, "admin");
		expect(left(row)?.text).toBe("$78.00 left");
		expect(row.key.at(0)?.term).toBe("Left");
	});

	it("a closed row has no Left fact and says it is closed, beside the spent and the amount", () => {
		const row = envelopeRow(record(7_800, true), TODAY, "member");
		expect(left(row)).toBeUndefined();
		expect(row.facts.map((f) => f.text)).not.toContain("$78.00 left");
		expect(row.key.at(0)).toEqual({ term: "This week", text: "Closed" });
		expect(row.key.map((f) => f.term)).toEqual(["This week", "Spent", "This week's amount"]);
		expect(row.facts.map((f) => f.term)).toEqual([
			"This week's amount",
			"Spent",
			"This week",
			"Tag",
			"Made by",
		]);
		expect(row.status).toContain("Nothing is held back");
	});

	it("a closed row with exactly nothing left is closed too, and a custom envelope never reads closed", () => {
		const exact = envelopeRow(record(0, true), TODAY, "admin");
		expect(left(exact)).toBeUndefined();
		expect(exact.key.at(0)).toEqual({ term: "This week", text: "Closed" });
		const custom = envelopeRow({ ...record(7_800, true), builtIn: false }, TODAY, "admin");
		expect(left(custom)?.text).toBe("$78.00 left");
	});

	it("a closed row that is over keeps its figure, since that figure is the news", () => {
		const row = envelopeRow(record(-500, true), TODAY, "admin");
		expect(left(row)?.text).toBe("−$5.00 left");
		expect(row.status).toContain("It is over its amount.");
	});
});

describe("another week of an envelope that was closed for a week (MR-184)", () => {
	const WEEK_N = "2026-12-01";
	const WEEK_N_EARLIER = "2026-11-24";
	const closed = weekly("shopping", 9_000, { closedWeeks: [d(WEEK_N)] });
	const spendOn = (date: string, cents: number) => spend("shopping", cents, date);
	const snapshotWith = (entries: readonly EnvelopeEntry[]) =>
		ledgerOf({
			envelopes: [closed],
			entries: entries.map((e) => entry(e.date, e.amountCents, { note: "Corner Grocer", parts: e.parts })),
		});
	const leftIn = (at: string, weekOf?: string): string => {
		const view = envelopeCharges(
			snapshotWith([spendOn("2026-12-02", 1_200), spendOn("2026-11-26", 900)]),
			new Date(at),
			"shopping",
			weekOf === undefined ? undefined : d(weekOf),
		);
		if (view.kind !== "ready") throw new Error("not ready");
		return view.leftText;
	};

	it("says Closed this week only in the week that holds today", () => {
		expect(leftIn("2026-12-03T15:00:00Z")).toBe(CLOSED_WEEK_WORDS);
		expect(leftIn("2026-12-03T15:00:00Z", WEEK_N)).toBe(CLOSED_WEEK_WORDS);
	});

	it("says Closed that week for the closed week once it is past", () => {
		expect(CLOSED_THAT_WEEK_WORDS).toBe("Closed that week");
		// The next week (Dec 9 is its Wednesday): the page opens on it, and the week switcher steps back to the closed one.
		expect(leftIn("2026-12-09T15:00:00Z", WEEK_N)).toBe(CLOSED_THAT_WEEK_WORDS);
	});

	it("shows the normal figure for any other week: the closure is only for the week it names", () => {
		expect(leftIn("2026-12-09T15:00:00Z")).toBe("$90.00 left");
		expect(leftIn("2026-12-09T15:00:00Z", WEEK_N_EARLIER)).toBe("$81.00 left");
		// Viewed from the closed week itself, the week before it is just a week.
		expect(leftIn("2026-12-03T15:00:00Z", WEEK_N_EARLIER)).toBe("$81.00 left");
	});

	it("a closed week that was overspent says over, this week or past", () => {
		const view = (at: string, weekOf?: string) => {
			const found = envelopeCharges(
				snapshotWith([spendOn("2026-12-02", 9_500)]),
				new Date(at),
				"shopping",
				weekOf === undefined ? undefined : d(weekOf),
			);
			if (found.kind !== "ready") throw new Error("not ready");
			return found.leftText;
		};
		expect(view("2026-12-03T15:00:00Z")).toBe("$5.00 over");
		expect(view("2026-12-09T15:00:00Z", WEEK_N)).toBe("$5.00 over");
	});
});

describe("a move into or out of a closed weekly envelope is refused (MR-184)", () => {
	const move = (over: Partial<EnvelopeMove> = {}): EnvelopeMove => ({
		periodStart: THIS_WEEK,
		from: "groceries",
		to: "shopping",
		cents: 1_000,
		by: "gomez",
		madeOn: TODAY,
		...over,
	});
	const all = [closedShopping, groceries];

	it("says which envelope is closed this week, for either end", () => {
		expect(closedMoveProblems(move(), all)).toEqual(["shopping is closed this week"]);
		expect(closedMoveProblems(move({ from: "shopping", to: "groceries" }), all)).toEqual([
			"shopping is closed this week",
		]);
		expect(closedMoveProblems(move(), [shopping, groceries])).toEqual([]);
	});

	it("names each closed one once, and only for the week the closure names", () => {
		const both = [closedShopping, weekly("groceries", 22_500, { closedWeeks: [THIS_WEEK] })];
		expect(closedMoveProblems(move(), both)).toEqual([
			"groceries is closed this week",
			"shopping is closed this week",
		]);
		expect(closedMoveProblems(move({ periodStart: NEXT_WEEK }), all)).toEqual([]);
	});

	it("does not take away a move made before the envelope was closed: the figures keep it", () => {
		const earlier = move({ madeOn: d("2026-12-02") });
		const s = envelopeSummary(closedShopping, TODAY, TODAY, [], [earlier], all);
		expect(s).toMatchObject({ moved: 1_000, left: 10_000, closed: true });
	});
});
