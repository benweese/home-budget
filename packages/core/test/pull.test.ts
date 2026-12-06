import { describe, expect, it } from "vitest";
import {
	parseIsoDate,
	pullReconcile,
	spendDay,
	type AliasRow,
	type BankItem,
	type BankLineWords,
	type PullInput,
	type ReconcileEntry,
	type RollState,
} from "../src/index.ts";

const d = parseIsoDate;
const words: BankLineWords = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ"],
	transferWords: ["transfer"],
};
const aliases: AliasRow[] = [
	{ match: "moon mart", merchant: "Moon Mart", envelopeId: "env-groceries", owner: "household" },
	{ match: "cobweb cafe", merchant: "Cobweb Cafe" },
];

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
	more: Partial<ReconcileEntry> = {},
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

const run = (
	bankItems: BankItem[],
	entries: ReconcileEntry[],
	more: Partial<PullInput> = {},
	rollState: ReadonlyMap<string, RollState> = new Map(),
) =>
	pullReconcile({
		bankItems,
		entries,
		aliases,
		movements: [],
		words,
		accounts: [],
		cards: [],
		mortgageWords: [],
		paycheckWords: ["payroll"],
		virtualCardOwner: "gomez",
		today: d("2026-12-08"),
		windowFrom: d("2026-11-25"),
		rollState,
		rollCapDays: 3,
		...more,
	});

describe("pullReconcile: lines the record has no entry for", () => {
	it("adds a posted line on its posted day, Posted and confirmed, with the alias's envelope and owner", () => {
		const r = run([bank("b1", -4_250, "MOON MART #12", "2026-12-04")], []);
		expect(r.adds).toHaveLength(1);
		const [add] = r.adds;
		expect(add?.entry).toMatchObject({
			date: "2026-12-04",
			amountCents: -4_250,
			status: "posted",
			source: "bank",
			confirmed: true,
			postedOn: "2026-12-04",
		});
		expect(add?.note).toBe("Moon Mart");
		expect(add?.merchant).toBe("Moon Mart");
		expect(add?.owner).toBe("household");
		expect(add?.parts).toEqual([{ envelopeId: "env-groceries", cents: 4_250 }]);
	});

	it("marks a line that matched no alias and no movement as one that needed a name, and no other", () => {
		const r = run(
			[
				bank("b1", -4_250, "MOON MART #12", "2026-12-04"),
				bank("b2", -1_300, "ZZZ UNKNOWN SHOP 77", "2026-12-04"),
			],
			[],
		);
		const named = r.adds.find((a) => a.bank.id === "b1");
		const unknown = r.adds.find((a) => a.bank.id === "b2");
		expect(named?.neededNote).toBeUndefined();
		expect(unknown?.neededNote).toBe(true);
		expect(unknown?.parts).toEqual([]);
	});

	it("adds a pending line on today as Pending, unconfirmed, with no posted day", () => {
		const r = run([bank("b1", -900, "Cobweb Cafe")], []);
		expect(r.adds[0]?.entry).toMatchObject({ date: "2026-12-08", status: "pending", confirmed: false });
		expect(r.adds[0]?.entry.postedOn).toBeUndefined();
		expect(r.adds[0]?.parts).toEqual([]);
	});

	it("gives money in no envelope part", () => {
		const r = run([bank("b1", 12_000, "Moon Mart refund", "2026-12-07")], []);
		expect(r.adds[0]?.parts).toEqual([]);
	});

	it("reports the counts and the posted-through day", () => {
		const r = run([bank("b1", -900, "Cobweb Cafe", "2026-12-04"), bank("b2", -100, "Moon Mart")], []);
		expect(r.counts).toMatchObject({ missing: 2, matched: 0, pending: 1 });
		expect(r.postedThrough).toBe("2026-12-04");
	});

	it("reaches past today when the bank posted a later day", () => {
		const r = run([bank("b1", -900, "Cobweb Cafe", "2026-12-09")], []);
		expect(r.window).toEqual({ from: "2026-11-25", to: "2026-12-09", today: "2026-12-08" });
	});
});

describe("pullReconcile: entries the bank matches", () => {
	it("moves a Charged entry to Pending while its line is pending, and rolls it up behind the bank", () => {
		const r = run(
			[bank("b1", -900, "Cobweb Cafe"), bank("b2", -100, "Moon Mart", "2026-12-04")],
			[entry("e1", "2026-12-06", -900, "Cobweb Cafe"), entry("e2", "2026-12-04", -100, "Moon Mart")],
		);
		const one = r.updates.find((u) => u.before.id === "e1");
		expect(one?.after.status).toBe("pending");
		expect(r.moves).toEqual([{ entryId: "e1", to: "2026-12-07", reason: "pending" }]);
		const two = r.updates.find((u) => u.before.id === "e2");
		expect(two?.after).toMatchObject({ status: "posted", confirmed: true, postedOn: "2026-12-04" });
	});

	it("sets the bank's amount when a matched entry posts for another amount", () => {
		const r = run(
			[bank("b1", -1_150, "Cobweb Cafe", "2026-12-05")],
			[entry("e1", "2026-12-05", -900, "Cobweb Cafe", { status: "pending" })],
		);
		expect(r.updates[0]?.after).toMatchObject({
			status: "posted",
			amountCents: -1_150,
			previousAmountCents: -900,
			confirmed: false,
		});
	});

	it("leaves a locked entry alone", () => {
		const r = run(
			[bank("b1", -900, "Cobweb Cafe", "2026-12-05")],
			[entry("e1", "2026-12-05", -900, "Cobweb Cafe", { status: "posted", confirmed: true })],
		);
		expect(r.updates).toEqual([]);
		expect(r.adds).toEqual([]);
	});
});

describe("pullReconcile: entries the bank doesn't show", () => {
	it("rolls an unposted entry to the next business day and keeps its state", () => {
		const r = run(
			[bank("b1", -1, "Unrelated", "2026-12-07")],
			[entry("e1", "2026-12-05", -3_500, "manicure")],
		);
		expect(r.moves).toEqual([{ entryId: "e1", to: "2026-12-08", reason: "not posted" }]);
		expect(r.nextRollState.get("e1")).toEqual({ origin: "2026-12-05" });
	});

	it("sends a Pending entry whose line vanished back to Charged and remembers the day", () => {
		const r = run(
			[bank("b1", -1, "Unrelated", "2026-12-07")],
			[entry("e1", "2026-12-05", -3_500, "manicure", { status: "pending" })],
		);
		const back = r.updates.find((u) => u.before.id === "e1");
		expect(back?.why).toBe("vanished");
		expect(back?.after.status).toBe("charged");
		expect(r.nextRollState.get("e1")).toEqual({ vanishedOn: "2026-12-08" });
	});

	it("rolls nothing while the bank has posted nothing", () => {
		const r = run([bank("b1", -1, "Unrelated")], [entry("e1", "2026-12-05", -3_500, "manicure")]);
		expect(r.moves).toEqual([]);
	});
});

describe("pullReconcile: a long record", () => {
	const far = Array.from({ length: 40 }, (_, i) =>
		entry(`far${String(i)}`, i % 2 === 0 ? "2026-03-10" : "2027-02-10", -1_250, "Moon Mart"),
	);
	const near = [
		entry("e1", "2026-12-05", -3_500, "manicure"),
		entry("e2", "2026-12-06", -2_000, "Moon Mart"),
	];
	const lines = [
		bank("b1", -2_000, "MOON MART 123", "2026-12-06"),
		bank("b2", -9_900, "Cobweb Cafe", "2026-12-07"),
	];

	it("gives the same answer with months of far-off entries in the record", () => {
		const alone = run(lines, near);
		const withFar = run(lines, [...far, ...near]);
		expect(withFar).toEqual(alone);
	});

	it("never pairs or rolls an entry dated far from the window", () => {
		const r = run(lines, [...far, ...near]);
		expect(r.updates.map((u) => u.before.id)).not.toContain("far0");
		expect(r.moves.map((m) => m.entryId).filter((id) => id.startsWith("far"))).toEqual([]);
		expect(r.counts.extra).toBe(1);
	});

	it("keeps the roll state of an entry dated far away as it was", () => {
		const old = entry("old", "2026-08-01", -500, "manicure", { status: "pending" });
		const r = run(lines, [...far, ...near, old], {}, new Map([["old", { vanishedOn: d("2026-12-01") }]]));
		expect(r.nextRollState.get("old")).toEqual({ vanishedOn: "2026-12-01" });
		expect(r.updates.some((u) => u.before.id === "old")).toBe(false);
	});
});

describe("pullReconcile: the day a rolled charge was spent, run after run", () => {
	// A Charged line from Fri Dec 4 the bank hasn't shown rolls to Mon Dec 7; the next run finds it pending at the bank.
	const friday = entry("e1", "2026-12-04", -3_500, "manicure");
	const first = run([bank("b0", -1, "Unrelated", "2026-12-06")], [friday], { today: d("2026-12-07") });
	const onMonday = { ...friday, date: d("2026-12-07") };

	it("rolls unmatched, then the day it was spent survives the pending match and counts in the week it was spent", () => {
		expect(first.moves).toEqual([{ entryId: "e1", to: "2026-12-07", reason: "not posted" }]);
		const second = run(
			[bank("b0", -1, "Unrelated", "2026-12-07"), bank("b1", -3_500, "manicure")],
			[onMonday],
			{ today: d("2026-12-08") },
			first.nextRollState,
		);
		expect(second.nextRollState.get("e1")).toEqual({ origin: "2026-12-04" });
		const moved = second.moves.find((m) => m.entryId === "e1");
		expect(moved?.to).toBe("2026-12-08");
		const spentOn = second.nextRollState.get("e1")?.origin;
		expect(spentOn).toBeDefined();
		if (spentOn === undefined) return;
		expect(
			spendDay({ date: d("2026-12-08"), amountCents: -3_500, parts: [], status: "pending", spentOn }),
		).toBe("2026-12-04");
	});

	it("first moved by a pending match: the move records the day it was spent", () => {
		const r = run(
			[bank("b0", -1, "Unrelated", "2026-12-07"), bank("b1", -3_500, "manicure")],
			[entry("e1", "2026-12-05", -3_500, "manicure")],
			{
				today: d("2026-12-08"),
			},
		);
		expect(r.moves.find((m) => m.entryId === "e1")).toMatchObject({ to: "2026-12-08", reason: "pending" });
		expect(r.nextRollState.get("e1")).toEqual({ origin: "2026-12-05" });
	});

	it("posts: the bank's posted match clears the state, and the line counts where the bank put it", () => {
		const r = run(
			[bank("b0", -1, "Unrelated", "2026-12-07"), bank("b1", -3_500, "manicure", "2026-12-07")],
			[onMonday],
			{ today: d("2026-12-08") },
			first.nextRollState,
		);
		expect(r.nextRollState.has("e1")).toBe(false);
	});
});
