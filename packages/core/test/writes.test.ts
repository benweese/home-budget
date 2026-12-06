import { describe, expect, it } from "vitest";
import {
	parseIsoDate,
	reconcileMatch,
	reconcileNote,
	reconcilePlan,
	type AccountRow,
	type AliasRow,
	type BankItem,
	type BankLineWords,
	type Entry,
	type MatchContext,
	type MovementRow,
	type ReconcileEntry,
} from "../src/index.ts";

const d = parseIsoDate;
const words: BankLineWords = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ"],
	transferWords: ["transfer"],
};
const aliases: AliasRow[] = [{ match: "Graveside", merchant: "Graveside Grocer", envelopeId: "groceries" }];
const movements: MovementRow[] = [{ match: "Coffin Cash", moneyOut: "allowance" }];
const accounts: AccountRow[] = [
	{ role: "savings", last4: "7702", bankAccountId: "acct-sav", words: ["savings"] },
	{ role: "trust", last4: "9903", bankAccountId: "acct-trust", words: ["trust"] },
];
const ctx: MatchContext = { aliases, movements, words, accounts, mortgageWords: ["mortgage"] };
const window = { from: d("2026-12-01"), to: d("2026-12-10"), today: d("2026-12-10") };
const paycheckWords = ["payroll"];

const bank = (id: string, cents: number, description: string, posted?: string): BankItem => ({
	id,
	amountCents: cents,
	description,
	pending: posted === undefined,
	...(posted === undefined ? {} : { posted: d(posted) }),
});
const entry = (
	id: string,
	date: string,
	cents: number,
	note: string,
	more: Partial<Entry> = {},
): ReconcileEntry => ({
	id,
	date: d(date),
	amountCents: cents,
	note,
	status: "charged",
	source: "typed",
	confirmed: false,
	...more,
});
const plan = (items: BankItem[], record: ReconcileEntry[], w = window) =>
	reconcilePlan(items, reconcileMatch(items, record, w, ctx), w, ctx, paycheckWords);

describe("reconcileNote", () => {
	it("writes the alias's merchant, a movement's match, a transfer's kind, else the merchant part", () => {
		const note = (cents: number, line: string) => reconcileNote(bank("b", cents, line, "2026-12-03"), ctx);
		expect(note(-500, "Purchase authorized on 12/02 Graveside Gloomsville NJ Card 1313")).toBe(
			"Graveside Grocer",
		);
		expect(note(-500, "COFFIN CASH 0042")).toBe("Coffin Cash");
		expect(note(10_000, "Online transfer from savings xxxxxx7702")).toBe("Savings in");
		expect(note(-72_000, "Online transfer to trust xxxxxx9903 Mortgage")).toBe("Mortgage set-aside");
		expect(note(-500, "Purchase authorized on 12/02 Ravens Roost Gloomsville NJ Card 1313")).toBe(
			"Ravens Roost Gloomsville",
		);
		expect(note(-500, "  ATM withdrawal  ")).toBe("ATM withdrawal");
	});

	it("is read back as the same merchant next run", () => {
		const lines: [number, string][] = [
			[-500, "Purchase authorized on 12/02 Graveside Gloomsville NJ Card 1313"],
			[-500, "COFFIN CASH 0042"],
			[10_000, "Online transfer from savings xxxxxx7702"],
			[-10_000, "Online transfer to savings xxxxxx7702"],
			[-72_000, "Online transfer to trust xxxxxx9903 Mortgage"],
			[15_000, "Online transfer from trust xxxxxx9903 Mortgage"],
			[-5_000, "Online transfer to trust xxxxxx9903"],
			[2_000, "Online transfer from trust xxxxxx9903"],
			[-500, "Purchase authorized on 12/02 Ravens Roost Gloomsville NJ Card 1313"],
		];
		for (const [cents, line] of lines) {
			const item = bank("b", cents, line, "2026-12-03");
			const r = reconcileMatch(
				[item],
				[entry("e", "2026-12-03", cents, reconcileNote(item, ctx))],
				window,
				ctx,
			);
			expect(r.matched.map((p) => p.how)).toEqual(["exact"]);
		}
	});
});

describe("reconcilePlan: adds", () => {
	it("adds a missing posted item on its placement day, Posted and confirmed, from the bank", () => {
		const r = plan(
			[
				bank("b1", -700, "Tea", "2026-12-07"),
				bank("b2", -800, "Scones", "2026-12-07"),
				bank("b3", -900, "Purchase authorized on 12/02 Graveside Gloomsville NJ Card 1313", "2026-12-03"),
			],
			[],
		);
		expect(r.adds.map((a) => ({ ...a, bank: a.bank.id }))).toEqual([
			{
				bank: "b1",
				note: "Tea",
				entry: {
					date: "2026-12-05",
					amountCents: -700,
					status: "posted",
					source: "bank",
					confirmed: true,
					postedOn: "2026-12-07",
				},
			},
			{
				bank: "b2",
				note: "Scones",
				entry: {
					date: "2026-12-06",
					amountCents: -800,
					status: "posted",
					source: "bank",
					confirmed: true,
					postedOn: "2026-12-07",
				},
			},
			{
				bank: "b3",
				note: "Graveside Grocer",
				entry: {
					date: "2026-12-03",
					amountCents: -900,
					status: "posted",
					source: "bank",
					confirmed: true,
					postedOn: "2026-12-03",
				},
			},
		]);
		expect(r.updates).toEqual([]);
		expect(r.skipped).toEqual([]);
	});

	it("adds a missing pending item on today as Pending, not confirmed", () => {
		const r = plan(
			[bank("b1", -2_650, "Purchase authorized on 12/09 Ravens Roost Gloomsville NJ Card 1313")],
			[],
		);
		expect(r.adds.map((a) => ({ ...a, bank: a.bank.id }))).toEqual([
			{
				bank: "b1",
				note: "Ravens Roost Gloomsville",
				entry: {
					date: "2026-12-10",
					amountCents: -2_650,
					status: "pending",
					source: "bank",
					confirmed: false,
				},
			},
		]);
	});

	it("puts an add whose placement day is before the window on its posted day", () => {
		const w = { from: d("2026-12-07"), to: d("2026-12-10"), today: d("2026-12-10") };
		const r = plan([bank("b1", -700, "Tea", "2026-12-07")], [], w);
		expect(r.adds.map((a) => a.entry.date)).toEqual(["2026-12-07"]);
		const onFirstDay = { from: d("2026-12-05"), to: d("2026-12-10"), today: d("2026-12-10") };
		const first = plan([bank("b1", -700, "Tea", "2026-12-07")], [], onFirstDay);
		expect(first.adds.map((a) => a.entry.date)).toEqual(["2026-12-05"]);
	});

	it("adds a missing pending item on today even when the bank gave it a posted day", () => {
		const r = plan([{ ...bank("b1", -700, "Tea", "2026-12-04"), pending: true }], []);
		expect(r.adds.map((a) => [a.entry.date, a.entry.status])).toEqual([["2026-12-10", "pending"]]);
	});
});

describe("reconcilePlan: the next run finds what it wrote", () => {
	const applied = (r: ReturnType<typeof plan>): ReconcileEntry[] =>
		r.adds.map((a, i) => ({ id: `added-${String(i)}`, note: a.note, ...a.entry }));

	it("a Labor Day weekend: four lines posted Tuesday, one of them bought Thursday, spread over Sat to Tue (not on its purchase day), then found again", () => {
		// Labor Day is Monday Sep 6, 2027: Tuesday's posting covers Sat 4 – Tue 7. The Thursday line posted Tuesday too,
		// so it goes on Tuesday, the bank's posted day, though the envelope week ended Monday.
		const w = { from: d("2027-09-01"), to: d("2027-09-07"), today: d("2027-09-07") };
		const items = ["Sat", "Sun", "Mon", "Thu"].map((when, i) =>
			bank(
				`b${String(i)}`,
				-1_000 - i,
				`Purchase authorized on 09/0${when === "Thu" ? "2" : String(4 + i)} Shop ${when} Gloomsville NJ Card 1313`,
				"2027-09-07",
			),
		);
		const first = plan(items, [], w);
		expect(first.adds.map((a) => a.entry.date)).toEqual([
			"2027-09-04",
			"2027-09-05",
			"2027-09-06",
			"2027-09-07",
		]);
		const again = plan(items, applied(first), w);
		expect(again.adds).toEqual([]);
		expect(again.updates).toEqual([]);
		expect(again.skipped).toEqual([]);
	});

	it("a pending card line added today is still found while pending past the tolerance, and once it posts", () => {
		const line = "Purchase authorized on 12/02 Ravens Roost Gloomsville NJ Card 1313";
		const day = (today: string) => ({ from: d("2026-12-01"), to: d(today), today: d(today) });
		const first = plan([bank("b1", -2_650, line)], [], day("2026-12-02"));
		expect(first.adds.map((a) => a.entry.date)).toEqual(["2026-12-02"]);
		const later = plan([bank("b1", -2_650, line)], applied(first), day("2026-12-08"));
		expect(later.adds).toEqual([]);
		const posted = plan([bank("b2", -3_180, line, "2026-12-08")], applied(first), day("2026-12-08"));
		expect(posted.adds).toEqual([]);
		expect(posted.updates.map((u) => u.after.status)).toEqual(["posted"]);
	});
});

describe("reconcilePlan: the bank's posted day is kept", () => {
	it("an add keeps the day the bank posted it, even when placement put it on another day", () => {
		const r = plan(
			[
				bank("b1", -700, "Tea", "2026-12-07"),
				bank("b2", -800, "Scones", "2026-12-07"),
				bank("b3", -900, "Coffee", "2026-12-03"),
			],
			[],
		);
		expect(r.adds.map((a) => [a.entry.date, a.entry.postedOn])).toEqual([
			["2026-12-05", "2026-12-07"],
			["2026-12-06", "2026-12-07"],
			["2026-12-03", "2026-12-03"],
		]);
	});

	it("a pending add has no posted day yet, even when the bank gave one", () => {
		const r = plan([{ ...bank("b1", -700, "Tea", "2026-12-04"), pending: true }], []);
		expect(r.adds.map((a) => "postedOn" in a.entry)).toEqual([false]);
	});

	it("an entry the bank posts gets the posted day, and a pending match gets none", () => {
		const posted = plan(
			[bank("b1", -500, "Coffee", "2026-12-07")],
			[entry("e1", "2026-12-07", -500, "Coffee")],
		);
		expect(posted.updates.map((u) => u.after.postedOn)).toEqual(["2026-12-07"]);
		const pending = plan([bank("b1", -500, "Coffee")], [entry("e1", "2026-12-07", -500, "Coffee")]);
		expect(pending.updates.map((u) => "postedOn" in u.after)).toEqual([false]);
	});

	it("an entry whose amount the bank changed keeps the posted day too", () => {
		const r = plan([bank("b1", -650, "Coffee", "2026-12-08")], [entry("e1", "2026-12-08", -500, "Coffee")]);
		expect(r.updates.map((u) => [u.after.amountCents, u.after.postedOn])).toEqual([[-650, "2026-12-08"]]);
	});

	it("a hand-posted entry that only needs confirming gets the day, so the update is not dropped as a no-op", () => {
		const r = plan(
			[bank("b1", -500, "Coffee", "2026-12-09")],
			[entry("e1", "2026-12-09", -500, "Coffee", { status: "posted" })],
		);
		expect(r.updates.map((u) => u.after.postedOn)).toEqual(["2026-12-09"]);
	});

	it("a split gets its first matched part's posted day", () => {
		const r = plan(
			[
				bank("s1", 200_000, "NIGHTSHADE DIVIDEND", "2026-12-07"),
				bank("s2", 100_000, "NIGHTSHADE DIVIDEND", "2026-12-08"),
			],
			[entry("e1", "2026-12-07", 300_000, "dividends", { status: "planned" })],
		);
		expect(r.updates.map((u) => u.after.postedOn)).toEqual(["2026-12-07"]);
	});

	it("a locked entry is left alone, with or without a posted day", () => {
		const locked = entry("e1", "2026-12-09", -500, "Coffee", { status: "posted", confirmed: true });
		expect(plan([bank("b1", -500, "Coffee", "2026-12-09")], [locked]).updates).toEqual([]);
	});

	it("writes nothing again for an entry that already has the bank's posted day", () => {
		const done = entry("e1", "2026-12-07", -3_180, "Ravens Roost", {
			status: "posted",
			previousAmountCents: -2_650,
			postedOn: d("2026-12-07"),
		});
		expect(plan([bank("b1", -3_180, "Ravens Roost", "2026-12-07")], [done]).updates).toEqual([]);
	});

	it("updates an entry whose kept posted day is not the bank's", () => {
		const stale = entry("e1", "2026-12-07", -3_180, "Ravens Roost", {
			status: "posted",
			previousAmountCents: -2_650,
			postedOn: d("2026-12-05"),
		});
		const r = plan([bank("b1", -3_180, "Ravens Roost", "2026-12-07")], [stale]);
		expect(r.updates.map((u) => u.after.postedOn)).toEqual(["2026-12-07"]);
	});

	it("keeps a posted day an entry already has when the bank item is still pending", () => {
		const r = plan(
			[bank("b1", -500, "Coffee")],
			[entry("e1", "2026-12-09", -500, "Coffee", { status: "posted", postedOn: d("2026-12-09") })],
		);
		expect(r.skipped.map((s) => s.entry.id)).toEqual(["e1"]);
		expect(r.updates).toEqual([]);
	});
});

describe("reconcilePlan: updates", () => {
	const only = (r: ReturnType<typeof plan>) => {
		expect(r.updates).toHaveLength(1);
		const u = r.updates.at(0);
		if (!u) throw new Error("no update");
		return u;
	};

	it("posts and confirms a Charged or Planned entry the bank posted, moving it to its placement day", () => {
		const r = plan(
			[bank("b1", -500, "Coffee", "2026-12-07"), bank("b2", -600, "Tea", "2026-12-07")],
			[
				entry("e1", "2026-12-07", -500, "Coffee"),
				entry("e2", "2026-12-07", -600, "Tea", { status: "planned" }),
			],
		);
		expect(r.updates.map((u) => [u.before.id, u.bank.id, u.after])).toEqual([
			[
				"e1",
				"b1",
				{
					date: "2026-12-05",
					amountCents: -500,
					status: "posted",
					source: "typed",
					confirmed: true,
					postedOn: "2026-12-07",
				},
			],
			[
				"e2",
				"b2",
				{
					date: "2026-12-06",
					amountCents: -600,
					status: "posted",
					source: "typed",
					confirmed: true,
					postedOn: "2026-12-07",
				},
			],
		]);
	});

	it("a pending match moves the entry to Pending only: same amount, same day, not confirmed", () => {
		const r = plan(
			[bank("b1", -3_180, "Ravens Roost")],
			[entry("e1", "2026-12-08", -2_650, "Ravens Roost", { status: "planned" })],
		);
		expect(only(r).after).toEqual({
			date: "2026-12-08",
			amountCents: -2_650,
			status: "pending",
			source: "typed",
			confirmed: false,
		});
		const already = plan(
			[bank("b1", -3_180, "Ravens Roost")],
			[entry("e1", "2026-12-08", -2_650, "Ravens Roost", { status: "pending" })],
		);
		expect(already.updates).toEqual([]);
		expect(already.skipped).toEqual([]);
	});

	it("amount differs on a posted item: the bank's amount, was the typed one, Posted, moved, not confirmed", () => {
		const r = plan(
			[bank("b0", -100, "Cake", "2026-12-07"), bank("b1", -3_180, "Ravens Roost", "2026-12-07")],
			[
				entry("e0", "2026-12-07", -100, "Cake"),
				entry("e1", "2026-12-07", -2_650, "Ravens Roost", { status: "pending" }),
			],
		);
		expect(r.updates.map((u) => [u.before.id, u.after])).toEqual([
			[
				"e0",
				{
					date: "2026-12-05",
					amountCents: -100,
					status: "posted",
					source: "typed",
					confirmed: true,
					postedOn: "2026-12-07",
				},
			],
			[
				"e1",
				{
					date: "2026-12-06",
					amountCents: -3_180,
					previousAmountCents: -2_650,
					status: "posted",
					source: "typed",
					confirmed: false,
					postedOn: "2026-12-07",
				},
			],
		]);
	});

	it("never re-places a locked or amount-changed entry", () => {
		const locked = plan(
			[bank("b1", -500, "Coffee", "2026-12-07")],
			[entry("e1", "2026-12-07", -500, "Coffee", { status: "posted", confirmed: true })],
		);
		expect(locked.updates).toEqual([]);
		expect(locked.skipped).toEqual([]);
		const changed = plan(
			[bank("b1", -3_180, "Ravens Roost", "2026-12-07")],
			[
				entry("e1", "2026-12-07", -3_180, "Ravens Roost", {
					status: "posted",
					previousAmountCents: -2_650,
				}),
			],
		);
		// Nothing moves or confirms; the only change is the bank's posted day, kept as a fact.
		expect(changed.updates.map((u) => [u.after.date, u.after.confirmed, u.after.postedOn])).toEqual([
			["2026-12-07", false, "2026-12-07"],
		]);
	});

	it("a third bank amount keeps the typed one as was, without moving or confirming", () => {
		const r = plan(
			[bank("b1", -3_500, "Ravens Roost", "2026-12-07")],
			[
				entry("e1", "2026-12-07", -3_180, "Ravens Roost", {
					status: "posted",
					previousAmountCents: -2_650,
				}),
			],
		);
		expect(only(r).after).toEqual({
			date: "2026-12-07",
			amountCents: -3_500,
			previousAmountCents: -2_650,
			status: "posted",
			source: "typed",
			confirmed: false,
			postedOn: "2026-12-07",
		});
	});

	it("a bank amount back at the typed one clears the mark and confirms, without moving", () => {
		const r = plan(
			[bank("b1", -2_650, "Ravens Roost", "2026-12-07")],
			[
				entry("e1", "2026-12-07", -3_180, "Ravens Roost", {
					status: "posted",
					previousAmountCents: -2_650,
				}),
			],
		);
		expect(only(r).after).toEqual({
			date: "2026-12-07",
			amountCents: -2_650,
			status: "posted",
			source: "typed",
			confirmed: true,
			postedOn: "2026-12-07",
		});
	});

	it("skips, with the reason, what the entry rules refuse", () => {
		const r = plan(
			[bank("b1", -3_180, "Ravens Roost", "2026-12-08"), bank("b2", -900, "Coffee")],
			[
				entry("e1", "2026-12-08", -2_650, "Ravens Roost", { status: "posted", confirmed: true }),
				entry("e2", "2026-12-09", -900, "Coffee", { status: "posted" }),
			],
		);
		expect(r.updates).toEqual([]);
		expect(r.skipped.map((s) => [s.entry.id, s.bank.id, s.reason])).toEqual([
			["e2", "b2", "posted → pending happens only by hand"],
			["e1", "b1", "The entry is locked"],
		]);
	});

	it("a split updates its entry once, on its own day; Pending while any part is pending", () => {
		const posted = plan(
			[
				bank("s1", 200_000, "NIGHTSHADE DIVIDEND", "2026-12-07"),
				bank("s2", 100_000, "NIGHTSHADE DIVIDEND", "2026-12-07"),
			],
			[entry("e1", "2026-12-07", 300_000, "dividends", { status: "planned" })],
		);
		expect(only(posted).after).toEqual({
			date: "2026-12-07",
			amountCents: 300_000,
			status: "posted",
			source: "typed",
			confirmed: true,
			postedOn: "2026-12-07",
		});
		const half = plan(
			[bank("s1", 200_000, "NIGHTSHADE DIVIDEND", "2026-12-07"), bank("s2", 100_000, "NIGHTSHADE DIVIDEND")],
			[entry("e1", "2026-12-07", 300_000, "dividends", { status: "planned" })],
		);
		expect(only(half).after.status).toBe("pending");
		expect(only(half).bank.id).toBe("s1");
	});

	it("confirms a hand-posted entry already on its day, changing nothing else", () => {
		const r = plan(
			[bank("b1", -500, "Coffee", "2026-12-09")],
			[entry("e1", "2026-12-09", -500, "Coffee", { status: "posted" })],
		);
		expect(only(r).after).toEqual({
			date: "2026-12-09",
			amountCents: -500,
			status: "posted",
			source: "typed",
			confirmed: true,
			postedOn: "2026-12-09",
		});
	});

	it("never moves a split's entry, even to the parts' posted day", () => {
		const r = plan(
			[
				bank("s1", 200_000, "NIGHTSHADE DIVIDEND", "2026-12-07"),
				bank("s2", 100_000, "NIGHTSHADE DIVIDEND", "2026-12-07"),
			],
			[entry("e1", "2026-12-04", 300_000, "dividends")],
		);
		expect(only(r).after).toMatchObject({ date: "2026-12-04", status: "posted", confirmed: true });
	});

	it("skips a locked entry whose bank item shows pending", () => {
		const r = plan(
			[bank("b1", -500, "Coffee")],
			[entry("e1", "2026-12-09", -500, "Coffee", { status: "posted", confirmed: true })],
		);
		expect(r.skipped.map((s) => [s.entry.id, s.reason])).toEqual([["e1", "The entry is locked"]]);
	});

	it("never moves an entry before the window start", () => {
		const w = { from: d("2026-12-07"), to: d("2026-12-10"), today: d("2026-12-10") };
		const r = plan(
			[bank("b1", -500, "Coffee", "2026-12-07")],
			[entry("e1", "2026-12-07", -500, "Coffee")],
			w,
		);
		expect(only(r).after.date).toBe("2026-12-07");
	});
});

describe("an entry the admin unlocked (MR-140)", () => {
	const grocerEntry = (more: Partial<Entry> = {}): ReconcileEntry =>
		entry("u", "2026-12-04", -4_250, "Graveside Grocer", {
			status: "posted",
			source: "bank",
			postedOn: d("2026-12-05"),
			...more,
		});
	const unlockedGrocer = (more: Partial<Entry> = {}): ReconcileEntry =>
		grocerEntry({ unlocked: true, ...more });
	const grocerLine = bank(
		"b1",
		-4_250,
		"Purchase authorized on 12/04 Graveside Gloomsville NJ Card 1313",
		"2026-12-05",
	);

	it("is locked again where it sits: the day is kept even though the bank's day differs, and nothing is added", () => {
		const got = plan([grocerLine], [unlockedGrocer()]);
		expect(got.adds).toEqual([]);
		expect(got.skipped).toEqual([]);
		expect(got.updates).toHaveLength(1);
		const after = got.updates.at(0)?.after;
		expect(after).toEqual({
			date: d("2026-12-04"),
			amountCents: -4_250,
			status: "posted",
			source: "bank",
			confirmed: true,
			postedOn: d("2026-12-05"),
		});
		expect(after?.unlocked).toBeUndefined();
	});

	it("is moved to its placement day when it was never unlocked (the same entry, hand-posted)", () => {
		const got = plan([grocerLine], [grocerEntry({ source: "typed" })]);
		expect(got.updates.at(0)?.after.date).toBe("2026-12-05");
		expect(got.updates.at(0)?.after.confirmed).toBe(true);
	});

	it("keeps the note the admin edited: only the bank's facts are written", () => {
		const got = plan([grocerLine], [{ ...unlockedGrocer(), note: "Graveside Grocer - birthday" }]);
		expect(got.adds).toEqual([]);
		expect(got.updates.at(0)?.after.confirmed).toBe(true);
	});

	it("takes the bank's amount when it differs, flags it, and does not lock it", () => {
		const line = bank(
			"b1",
			-4_900,
			"Purchase authorized on 12/04 Graveside Gloomsville NJ Card 1313",
			"2026-12-05",
		);
		const got = plan([line], [unlockedGrocer()]);
		expect(got.adds).toEqual([]);
		const after = got.updates.at(0)?.after;
		expect(after).toMatchObject({ amountCents: -4_900, previousAmountCents: -4_250, confirmed: false });
		expect(after?.unlocked).toBeUndefined();
	});

	it("leaves a locked entry alone: no write for an entry already as the bank says", () => {
		const already = plan([grocerLine], [grocerEntry({ confirmed: true })]);
		expect(already.updates).toEqual([]);
	});
});
