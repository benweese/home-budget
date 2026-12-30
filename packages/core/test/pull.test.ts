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

describe("pullReconcile: who a line it adds belongs to (MR-186)", () => {
	const cards = [{ last4: "1031", owner: "morticia" }];
	const own: AliasRow[] = [{ match: "cobweb cafe", merchant: "Cobweb Cafe", owner: "household" }];
	const added = (line: string, rows: readonly AliasRow[] = own) =>
		run([bank("b1", -900, line, "2026-12-04")], [], { cards, aliases: rows }).adds[0]?.owner;

	it("is the card used's, over the alias's usual owner", () => {
		expect(added("Cobweb Cafe Card 1031")).toBe("morticia");
		expect(added("VCX 12/04 Cobweb Cafe VCARDCO")).toBe("gomez");
	});

	it("is the alias's usual owner when the line shows no registered card", () => {
		expect(added("Cobweb Cafe")).toBe("household");
		expect(
			added("Cobweb Cafe Card 4444", [{ match: "cobweb cafe", merchant: "Cobweb Cafe", owner: "gomez" }]),
		).toBe("gomez");
	});

	it("doesn't count a card payment's digits as the card used", () => {
		const pay: AliasRow[] = [
			{ match: "crypt card", merchant: "Crypt Card", cardPayment: true, owner: "gomez" },
		];
		expect(added("Crypt Card payment Card 1031", pay)).toBe("gomez");
	});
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

describe("pullReconcile: the owner of an entry the bank pairs (MR-186)", () => {
	const cards = [
		{ last4: "1313", owner: "gomez" },
		{ last4: "1031", owner: "morticia" },
	];
	/** A Planned bill with no hand-set owner: the household by default, nobody typed it. */
	const planned = (more: Partial<ReconcileEntry> = {}) =>
		entry("e1", "2026-12-05", -900, "Cobweb Cafe", { status: "planned", source: "typed", ...more });
	const household = (more: { madeByPerson?: boolean } = {}) =>
		new Map([["e1", { owner: "household", madeByPerson: more.madeByPerson ?? false }]]);
	const pair = (
		line: string,
		entries: ReconcileEntry[],
		owners = household(),
		more: Partial<PullInput> = {},
	) => run([bank("b1", -900, line, "2026-12-05")], entries, { cards, entryOwners: owners, ...more });

	it("gives a household entry the owner of the card on the bank line it pairs with", () => {
		const r = pair("Cobweb Cafe Card 1031", [planned()]);
		expect(r.updates).toHaveLength(1);
		expect(r.updates[0]?.owner).toBe("morticia");
	});

	it("uses the card's owner on the day, not today", () => {
		const dated = [{ last4: "1031", owner: "morticia", from: d("2026-12-06") }];
		const r = pair("Cobweb Cafe Card 1031", [planned()], household(), { cards: dated });
		expect(r.updates[0]?.owner).toBeUndefined();
	});

	it("reads the card on the day the bank placed the entry, as for a line added new", () => {
		const replaced = [{ last4: "1031", owner: "morticia", from: d("2026-12-05") }];
		const r = pair("Cobweb Cafe Card 1031", [planned({ date: d("2026-12-04") })], household(), {
			cards: replaced,
		});
		expect(r.updates[0]?.after.date).toBe("2026-12-05");
		expect(r.updates[0]?.owner).toBe("morticia");
	});

	it("reads the card on the day a rolled entry ends up on (a pending line moves it up), not the day it came from", () => {
		// The card changed hands on Dec 7. The entry is on Dec 6 and rolls up to Dec 7 behind the bank's posted-through day.
		const handed = [{ last4: "1031", owner: "morticia", from: d("2026-12-07") }];
		const r = run(
			[bank("b0", -100, "Moon Mart", "2026-12-04"), bank("b1", -900, "Cobweb Cafe Card 1031")],
			[entry("e1", "2026-12-06", -900, "Cobweb Cafe", { status: "planned" })],
			{ cards: handed, entryOwners: household() },
		);
		expect(r.moves).toEqual([{ entryId: "e1", to: "2026-12-07", reason: "pending" }]);
		expect(r.updates.find((u) => u.before.id === "e1")?.owner).toBe("morticia");
	});

	it("reads the card on the day it is rolled from when the card changed hands after that day", () => {
		const handed = [{ last4: "1031", owner: "morticia", from: d("2026-12-08") }];
		const r = run(
			[bank("b0", -100, "Moon Mart", "2026-12-04"), bank("b1", -900, "Cobweb Cafe Card 1031")],
			[entry("e1", "2026-12-06", -900, "Cobweb Cafe", { status: "planned" })],
			{ cards: handed, entryOwners: household() },
		);
		expect(r.updates.find((u) => u.before.id === "e1")?.owner).toBeUndefined();
	});

	it("gives it a virtual-card charge's owner too", () => {
		const r = pair("VCX 12/05 Cobweb Cafe VCARDCO", [planned()]);
		expect(r.updates[0]?.owner).toBe("gomez");
	});

	it.each(["gomez", "household"])("lets the card beat an alias whose usual owner is %s", (owner) => {
		const own: AliasRow[] = [{ match: "cobweb cafe", merchant: "Cobweb Cafe", owner }];
		const r = pair("Cobweb Cafe Card 1031", [planned()], household(), { aliases: own });
		expect(r.updates[0]?.owner).toBe("morticia");
	});

	it("fills in the alias's usual owner when the line shows no card", () => {
		const own: AliasRow[] = [{ match: "cobweb cafe", merchant: "Cobweb Cafe", owner: "gomez" }];
		const r = pair("Cobweb Cafe", [planned()], household(), { aliases: own });
		expect(r.updates[0]?.owner).toBe("gomez");
	});

	it("goes by the household for a payment to a household card, even on a person's card digits", () => {
		const pay: AliasRow[] = [{ match: "crypt card", merchant: "Crypt Card", cardPayment: true }];
		const r = pair("Crypt Card payment Card 1031", [planned()], household(), { aliases: pay });
		expect(r.updates[0]?.owner).toBeUndefined();
	});

	it("guesses nothing when two aliases for different merchants tie, and goes by the card", () => {
		const tied: AliasRow[] = [
			{ match: "cobweb", merchant: "Cobweb Cafe", owner: "gomez" },
			{ match: "cobweb", merchant: "Cobweb Cleaners", owner: "gomez" },
		];
		const r = pair("Cobweb Cafe Card 1031", [planned()], household(), { aliases: tied });
		expect(r.updates[0]?.owner).toBe("morticia");
	});

	const typedBy = (owner: string) => new Map([["e1", { owner, madeByPerson: true }]]);

	it("gives an entry a person typed to whoever's card paid for it, whoever it was typed for (MR-186)", () => {
		expect(pair("Cobweb Cafe Card 1031", [planned()], typedBy("gomez")).updates[0]?.owner).toBe("morticia");
		expect(pair("Cobweb Cafe Card 1313", [planned()], typedBy("household")).updates[0]?.owner).toBe("gomez");
	});

	it("does so for a line the bank still shows pending", () => {
		const r = run([bank("b1", -900, "Cobweb Cafe Card 1031")], [planned({ status: "charged" })], {
			cards,
			entryOwners: typedBy("gomez"),
		});
		expect(r.updates[0]?.after.status).toBe("pending");
		expect(r.updates[0]?.owner).toBe("morticia");
	});

	it("lets the card beat a #tag and an alias's usual owner on a typed entry", () => {
		const own: AliasRow[] = [{ match: "cobweb cafe", merchant: "Cobweb Cafe", owner: "gomez" }];
		const tagged = [planned({ note: "Cobweb Cafe #gomez" })];
		const r = pair("Cobweb Cafe Card 1031", tagged, typedBy("gomez"), { aliases: own });
		expect(r.updates[0]?.owner).toBe("morticia");
	});

	it("gives a typed virtual-card charge to the virtual-card owner", () => {
		const r = pair("VCX 12/05 Cobweb Cafe VCARDCO", [planned()], typedBy("morticia"));
		expect(r.updates[0]?.owner).toBe("gomez");
	});

	it("says nothing when the card agrees with who it was typed for", () => {
		const r = pair("Cobweb Cafe Card 1031", [planned()], typedBy("morticia"));
		expect(r.updates[0]?.owner).toBeUndefined();
	});

	it("keeps who it was typed for when no registered card is on the line", () => {
		for (const line of ["Cobweb Cafe", "Cobweb Cafe Card 4444"]) {
			expect(pair(line, [planned()], typedBy("morticia")).updates[0]?.owner).toBeUndefined();
		}
		// An alias's usual owner is not a card used: it doesn't move a typed entry.
		const own: AliasRow[] = [{ match: "cobweb cafe", merchant: "Cobweb Cafe", owner: "gomez" }];
		const r = pair("Cobweb Cafe", [planned()], typedBy("morticia"), { aliases: own });
		expect(r.updates[0]?.owner).toBeUndefined();
	});

	it("keeps who a card payment was typed for", () => {
		const pay: AliasRow[] = [{ match: "crypt card", merchant: "Crypt Card", cardPayment: true }];
		const r = pair("Crypt Card payment Card 1031", [planned()], typedBy("gomez"), { aliases: pay });
		expect(r.updates[0]?.owner).toBeUndefined();
	});

	it("gives a bank line's entry to the card too, even one a person has changed", () => {
		const r = pair("Cobweb Cafe Card 1031", [planned({ source: "bank" })], typedBy("gomez"));
		expect(r.updates[0]?.owner).toBe("morticia");
	});

	it("moves an entry that already has a person to the card used", () => {
		const owned = new Map([["e1", { owner: "gomez", madeByPerson: false }]]);
		expect(pair("Cobweb Cafe Card 1031", [planned()], owned).updates[0]?.owner).toBe("morticia");
		const own: AliasRow[] = [{ match: "cobweb cafe", merchant: "Cobweb Cafe", owner: "morticia" }];
		const r = pair("Cobweb Cafe", [planned()], owned, { aliases: own });
		expect(r.updates[0]?.owner).toBeUndefined();
	});

	it("lets the card beat a #tag, which otherwise keeps the alias off", () => {
		const tagged = [planned({ note: "Cobweb Cafe #household" })];
		expect(pair("Cobweb Cafe Card 1031", tagged).updates[0]?.owner).toBe("morticia");
		const own: AliasRow[] = [{ match: "cobweb cafe", merchant: "Cobweb Cafe", owner: "gomez" }];
		const r = pair("Cobweb Cafe", tagged, household(), { aliases: own });
		expect(r.updates[0]?.owner).toBeUndefined();
	});

	it("leaves the household when the card isn't in the registry", () => {
		const r = pair("Cobweb Cafe Card 4444", [planned()]);
		expect(r.updates[0]?.owner).toBeUndefined();
	});

	it("says nothing about the owner when the run was given no owners", () => {
		const r = run([bank("b1", -900, "Cobweb Cafe Card 1031", "2026-12-05")], [planned()], { cards });
		expect(r.updates[0]?.owner).toBeUndefined();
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
