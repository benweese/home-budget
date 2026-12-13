import { describe, expect, it } from "vitest";
import {
	ledgerCanMove,
	ledgerMoveCheck,
	ledgerView,
	LEDGER_MOVE_HINT,
	LEDGER_MOVE_SHORTCUTS,
	NOT_MOVED,
	NOT_THERE,
	type ForecastEntry,
	type LedgerEntryFacts,
	type LedgerEntryView,
	type LedgerMoveResult,
	type LedgerSnapshot,
} from "../src/index.ts";
import { d, ledgerOf, now, weekly } from "./ledger-fixture.ts";

const groceries = weekly("groceries", "Groceries", 20_000);
const shopping = weekly("shopping", "Shopping", 9_000);

const row = (
	id: string,
	date: string,
	amountCents: number,
	extra: Partial<ForecastEntry> = {},
): ForecastEntry => ({
	id,
	date: d(date),
	amountCents,
	status: "charged",
	note: `Note ${id}`,
	parts: [],
	...extra,
});
const typed = (id: string, extra: Partial<LedgerEntryFacts> = {}): LedgerEntryFacts => ({
	entryId: id,
	source: "typed",
	confirmed: false,
	createdBy: "gomez",
	...extra,
});
const bank = (id: string, extra: Partial<LedgerEntryFacts> = {}): LedgerEntryFacts => ({
	entryId: id,
	source: "bank",
	confirmed: false,
	...extra,
});

const entries: ForecastEntry[] = [
	row("planned", "2026-12-08", -4_500, {
		status: "planned",
		note: "Raven Eats",
		parts: [{ envelopeId: "groceries", cents: 4_500 }],
	}),
	row("charged", "2026-12-03", -3_210, { note: "Lurch Hardware" }),
	row("pending", "2026-12-02", -2_650, {
		status: "pending",
		note: "Roost",
		parts: [{ envelopeId: "shopping", cents: 2_650 }],
	}),
	row("hand", "2026-12-02", -1_875, { status: "posted", note: "Bulbs" }),
	row("income", "2026-12-08", 12_500, { status: "planned", note: "Refund" }),
	row("locked", "2026-12-01", -11_240, { status: "posted", note: "Grocer" }),
	row("mine", "2026-12-09", -2_500, { status: "planned", note: "Surprise" }),
	row("hers", "2026-12-09", -4_800, { status: "planned", note: "Gift" }),
	row("split", "2026-12-09", -6_000, {
		status: "planned",
		note: "Big shop",
		parts: [
			{ envelopeId: "groceries", cents: 4_000 },
			{ envelopeId: "shopping", cents: 2_000 },
		],
	}),
];
const facts: LedgerEntryFacts[] = [
	typed("planned"),
	typed("charged"),
	bank("pending"),
	typed("hand"),
	typed("income"),
	bank("locked", { confirmed: true }),
	typed("mine", { privateBy: "gomez" }),
	typed("hers", { privateBy: "morticia", createdBy: "morticia", ownerId: "morticia" }),
	typed("split"),
];
const snapshot: LedgerSnapshot = ledgerOf({ entries, facts, envelopes: [groceries, shopping] });

const move = (entryId: string, toDate: string): LedgerMoveResult =>
	ledgerMoveCheck(snapshot, { entryId, toDate }, now);
const planOf = (r: LedgerMoveResult) => {
	if (!r.ok) throw new Error(`expected a plan: ${JSON.stringify(r)}`);
	return r.plan;
};
const messageOf = (r: LedgerMoveResult): string => {
	if (r.ok || r.kind !== "refused") throw new Error(`expected a refusal: ${JSON.stringify(r)}`);
	return r.message;
};

describe("who can be picked up", () => {
	const view = (id: string): LedgerEntryView => {
		const date = entries.find((e) => e.id === id)?.date;
		const found = ledgerView(snapshot, now, date)
			.columns.flatMap((c) => c.entries)
			.find((e) => e.id === id);
		if (found === undefined) throw new Error(`no entry ${id}`);
		return found;
	};

	it("lets Planned, Charged, Pending and a hand-set Posted entry move", () => {
		for (const id of ["planned", "charged", "pending", "hand", "income"]) {
			expect(ledgerCanMove(view(id)), id).toBe(true);
		}
	});

	it("keeps a bank-confirmed Posted entry where it is", () => {
		expect(ledgerCanMove(view("locked"))).toBe(false);
	});

	it("moves your own Private entry but not someone else's", () => {
		expect(ledgerCanMove(view("mine"))).toBe(true);
		expect(ledgerCanMove(view("hers"))).toBe(false);
	});

	it("leaves a recurring occurrence with no entry row alone", () => {
		expect(ledgerCanMove({ ...view("charged"), virtual: true })).toBe(false);
	});
});

describe("moving a transaction to another day", () => {
	it("changes only the day and says where it went", () => {
		const plan = planOf(move("planned", "2026-12-10"));
		expect(plan.write).toEqual({
			entryId: "planned",
			date: "2026-12-10",
			amountCents: -4_500,
			note: "Raven Eats",
			status: "planned",
			parts: [{ envelopeId: "groceries", cents: 4_500 }],
			confirmed: false,
			unlocked: false,
			neededNote: false,
		});
		expect(plan.confirmation).toBe("Moved Raven Eats to Thu Dec 10.");
		expect(plan.undoName).toBe("Undo moving Raven Eats");
		expect(plan.undone).toBe("Undone. Raven Eats is back as it was.");
	});

	it("keeps the status, so a Charged one stays Charged and a hand-set Posted one stays unconfirmed", () => {
		expect(planOf(move("charged", "2026-12-04")).write.status).toBe("charged");
		const hand = planOf(move("hand", "2026-12-03")).write;
		expect(hand.status).toBe("posted");
		expect(hand.confirmed).toBe(false);
	});

	it("keeps the bank's amount on a Pending bank charge", () => {
		const write = planOf(move("pending", "2026-12-04")).write;
		expect(write.amountCents).toBe(-2_650);
		expect(write.status).toBe("pending");
	});

	it("keeps income as income and a split as a split", () => {
		expect(planOf(move("income", "2026-12-09")).write.amountCents).toBe(12_500);
		expect(planOf(move("split", "2026-12-10")).write.parts).toEqual([
			{ envelopeId: "groceries", cents: 4_000 },
			{ envelopeId: "shopping", cents: 2_000 },
		]);
	});

	it("keeps your own Private tick", () => {
		expect(planOf(move("mine", "2026-12-10")).write.privateBy).toBe("gomez");
	});

	it("hands back the edit to send: the entry as it is, on the new day", () => {
		const r = move("planned", "2026-12-10");
		if (!r.ok) throw new Error("expected a plan");
		expect(r.request).toEqual({
			entryId: "planned",
			amountText: "45.00",
			note: "Raven Eats",
			date: "2026-12-10",
			envelopeId: "groceries",
			status: "planned",
			private: false,
		});
	});

	it("does nothing when it is already on that day", () => {
		expect(move("planned", "2026-12-08")).toEqual({ ok: false, kind: "same" });
	});
});

describe("a move that is refused says why, after Not moved", () => {
	it("refuses a locked entry", () => {
		expect(messageOf(move("locked", "2026-12-04"))).toBe(
			`${NOT_MOVED} That one is locked: the bank confirmed it. Only Private, the note and a missing envelope can change.`,
		);
	});

	it("refuses someone else's Private entry, naming them", () => {
		expect(messageOf(move("hers", "2026-12-10"))).toBe(
			`${NOT_MOVED} That one is Private. Only Morticia can change it.`,
		);
	});

	it("refuses an entry that is not there, and a recurring occurrence", () => {
		expect(messageOf(move("gone", "2026-12-10"))).toBe(`${NOT_MOVED} ${NOT_THERE}`);
		expect(messageOf(move("recurring:ins:2026-12-10", "2026-12-11"))).toBe(`${NOT_MOVED} ${NOT_THERE}`);
	});

	it("refuses a day outside the ledger's days", () => {
		expect(messageOf(move("planned", "2026-11-04"))).toBe(
			`${NOT_MOVED} That day is too far back to add here.`,
		);
		expect(messageOf(move("planned", "2027-04-03"))).toBe(`${NOT_MOVED} That day is too far ahead.`);
		expect(planOf(move("planned", "2026-11-05")).write.date).toBe("2026-11-05");
		expect(planOf(move("planned", "2027-04-02")).write.date).toBe("2027-04-02");
	});

	it("refuses a day that isn't a day", () => {
		expect(messageOf(move("planned", "soon"))).toBe(`${NOT_MOVED} Pick a valid day.`);
	});

	it("refuses a day that is posted and locked, naming the column when the day folds into it", () => {
		const matched = ledgerOf({
			entries: [
				row("locked", "2026-12-01", -11_240, { status: "posted", note: "Grocer" }),
				row("venmo", "2026-11-30", -1_800, { status: "posted", note: "Venmo - dinner" }),
				row("y", "2026-12-03", -100, { note: "Y" }),
			],
			facts: [bank("locked", { confirmed: true }), bank("venmo", { confirmed: true }), typed("y")],
		});
		const to = (toDate: string) => ledgerMoveCheck(matched, { entryId: "y", toDate }, now);
		expect(messageOf(to("2026-12-01"))).toBe(
			`Not moved. Tue Dec 1 is posted and locked, so nothing can be moved onto it. Pick another day.`,
		);
		expect(messageOf(to("2026-11-29"))).toBe(
			`${NOT_MOVED} Sun Nov 29 falls on Mon Nov 30, which is posted and locked, so nothing can be moved onto it. Pick another day.`,
		);
		expect(planOf(to("2026-12-02")).write.date).toBe("2026-12-02");
	});

	it("refuses a custom envelope's entry moved outside its dates, in the envelope's words", () => {
		const trip = weekly("trip", "Trip", 0, {
			cadence: { kind: "custom", start: d("2026-12-05"), end: d("2026-12-12"), cents: 50_000 },
		});
		const custom = ledgerOf({
			entries: [
				row("fare", "2026-12-06", -2_000, { note: "Fare", parts: [{ envelopeId: "trip", cents: 2_000 }] }),
			],
			facts: [typed("fare")],
			envelopes: [trip],
		});
		const to = (toDate: string) => ledgerMoveCheck(custom, { entryId: "fare", toDate }, now);
		expect(messageOf(to("2026-12-14"))).toBe(`${NOT_MOVED} Trip doesn't cover Mon, Dec 14.`);
		expect(messageOf(to("2026-12-04"))).toBe(`${NOT_MOVED} Trip doesn't cover Fri, Dec 4.`);
		expect(planOf(to("2026-12-12")).write.date).toBe("2026-12-12");
		expect(planOf(to("2026-12-05")).write.date).toBe("2026-12-05");
	});
});

describe("the words", () => {
	it("says how to move a transaction, three ways", () => {
		expect(LEDGER_MOVE_HINT).toContain("drag");
		expect(LEDGER_MOVE_HINT).toContain("Shift");
		expect(LEDGER_MOVE_HINT).toContain("edit form");
		expect(LEDGER_MOVE_SHORTCUTS).toBe("Shift+ArrowLeft Shift+ArrowRight");
	});
});
