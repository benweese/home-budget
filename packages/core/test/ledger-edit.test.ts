import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	applyLedgerWrite,
	parseIsoDate,
	canChangePrivate,
	canRemoveStatus,
	INCOME_ENVELOPE_HINT,
	INCOME_FUND_ONLY,
	INCOME_NO_ENVELOPE,
	ledgerAddCheck,
	ledgerEditCheck,
	ledgerEditForm as rawEditForm,
	ledgerEntryState,
	ENVELOPE_LOCKED,
	envelopeOptionsOn,
	OWNER_TAG_LOCKED,
	OWNER_CARD_DECIDES,
	OWNER_HINT,
	OWNER_TAG_MISMATCH,
	OWNER_UNKNOWN,
	TAG_ENVELOPE_MISMATCH,
	ENVELOPE_NOT_AVAILABLE,
	ledgerPrivateCheck as rawPrivateCheck,
	ledgerView,
	ledgerRemoveCheck,
	LEDGER_AUDIT_NOTES,
	ledgerRelockCheck,
	ledgerUnlockCheck,
	ALREADY_UNLOCKED,
	NOT_LOCKED,
	NOT_UNLOCKED,
	NOT_THERE,
	onlyAdminWords,
	RELOCK_HINT,
	UNLOCK_NO,
	UNLOCK_QUESTION,
	UNLOCK_YES,
	UNLOCKED_AMOUNT_HINT,
	UNLOCKED_DAY_HINT,
	UNLOCKED_DAY_REFUSED,
	UNLOCKED_STATUS_HINT,
	REMOVE_LOCKED,
	SPLIT_HINT,
	REMOVE_NOT_OFFERED,
	redactLedgerFor,
	entryEffect,
	type Envelope,
	type EnvelopePart,
	type ForecastEntry,
	type LedgerEditRequest,
	type LedgerEditResult,
	type LedgerEntryFacts,
	type LedgerPrivateRequest,
	type LedgerSnapshot,
	ONLY_BANK_POSTS,
} from "../src/index.ts";
import { d, ledgerOf, now, today, weekly } from "./ledger-fixture.ts";

/**
 * The member's rules (MR-116) on the same household: while a describe turns this on, Gomez, the signed-in person of every
 * fixture, is a member and Morticia the admin. The admin's own rules (MR-141) have their describes further down.
 */
let asMember = false;
const swapRoles = (s: LedgerSnapshot): LedgerSnapshot =>
	asMember
		? { ...s, people: s.people.map((p) => ({ ...p, role: p.id === s.viewerId ? "member" : "admin" })) }
		: s;
const useMemberRules = (): void => {
	beforeEach(() => {
		asMember = true;
	});
	afterEach(() => {
		asMember = false;
	});
};
const ledgerEditForm = (s: LedgerSnapshot, id: string, at: Date) => rawEditForm(swapRoles(s), id, at);
/** Runs `check` with Gomez as a member (and Morticia the admin), then puts the roles back. */
const useMemberRulesOnce = (check: () => void): void => {
	asMember = true;
	try {
		check();
	} finally {
		asMember = false;
	}
};
const privateCheck = (s: LedgerSnapshot, request: LedgerPrivateRequest, at: Date): LedgerEditResult =>
	rawPrivateCheck(swapRoles(s), request, at);

/** The Private check at the fixture's clock. */
const ledgerPrivateCheck = (snapshot: LedgerSnapshot, request: LedgerPrivateRequest): LedgerEditResult =>
	privateCheck(snapshot, request, now);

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
	// Dec 1: every entry on it is Posted and confirmed, so the day is locked.
	row("locked", "2026-12-01", -11_240, { status: "posted", note: "Grocer" }),
	// Nov 30: a Venmo with no note, and one that was filled in (both locked, neither the day).
	row("venmo", "2026-11-30", -1_800, { status: "posted", note: "Venmo" }),
	row("filled", "2026-11-30", -2_000, { status: "posted", note: "Venmo - dinner" }),
	row("plain", "2026-11-30", -900, { status: "posted", note: "Pharmacy" }),
	row("open-venmo", "2026-12-03", -500, { note: "Venmo" }),
	// Nov 29: locked bank lines that differ in what an envelope may do: one is labelled, one is money in, one is split.
	row("labelled", "2026-11-29", -700, {
		status: "posted",
		note: "Corner Shop",
		parts: [{ envelopeId: "groceries", cents: 700 }],
	}),
	// A bank line someone else made Private, and a typed line the bank later confirmed: neither lets the viewer pick an envelope.
	row("hidden", "2026-11-29", -800, { status: "posted", note: "Secret" }),
	row("typed-locked", "2026-11-29", -600, { status: "posted", note: "Typed then matched" }),
	row("transfer", "2026-11-29", -2_500, { status: "posted", note: "Savings out" }),
	row("locked-in", "2026-11-29", 5_000, { status: "posted", note: "Gift card" }),
	row("locked-split", "2026-11-29", -3_000, {
		status: "posted",
		note: "Warehouse",
		parts: [
			{ envelopeId: "groceries", cents: 2_000 },
			{ envelopeId: "shopping", cents: 1_000 },
		],
	}),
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
	row("recurring", "2026-12-10", -23_000, {
		status: "planned",
		note: "Insurance",
		recurring: { itemId: "ins", scheduled: d("2026-12-10") },
	}),
	row("shopped", "2026-12-04", -1_000, {
		status: "planned",
		note: "Bits",
		parts: [{ envelopeId: "shopping", cents: 1_000 }],
	}),
	row("later", "2026-12-09", -700, { status: "planned", note: "Later" }),
];
const facts: LedgerEntryFacts[] = [
	typed("planned"),
	typed("charged"),
	bank("pending"),
	typed("hand"),
	typed("income"),
	bank("locked", { confirmed: true }),
	bank("venmo", { confirmed: true }),
	bank("filled", { confirmed: true, neededNote: true }),
	bank("plain", { confirmed: true }),
	bank("labelled", { confirmed: true }),
	bank("hidden", { confirmed: true, privateBy: "morticia", ownerId: "morticia" }),
	typed("typed-locked", { confirmed: true }),
	bank("transfer", { confirmed: true, movement: true }),
	bank("locked-in", { confirmed: true }),
	bank("locked-split", { confirmed: true }),
	typed("open-venmo"),
	typed("mine", { privateBy: "gomez" }),
	typed("hers", { privateBy: "morticia", createdBy: "morticia", ownerId: "morticia" }),
	typed("split"),
	typed("recurring"),
	typed("shopped"),
	typed("later"),
];
const snapshot: LedgerSnapshot = {
	...ledgerOf({ entries, facts, envelopes: [groceries, shopping] }),
	ledger: {
		...ledgerOf({ entries, facts, envelopes: [groceries, shopping] }).ledger,
		recurring: [
			{
				id: "ins",
				name: "Insurance",
				amountCents: -23_000,
				schedule: { unit: "month", every: 1, day: 10, start: d("2026-01-01"), shift: "none" },
			},
		],
	},
};
const asMorticia: LedgerSnapshot = { ...snapshot, viewerId: "morticia" };

const edit = (id: string, extra: Partial<LedgerEditRequest> = {}): LedgerEditRequest => {
	const entryRow = entries.find((e) => e.id === id);
	if (entryRow === undefined) throw new Error(id);
	const cents = Math.abs(entryRow.amountCents);
	return {
		entryId: id,
		amountText: `${String(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, "0")}`,
		note: entryRow.note,
		date: entryRow.date,
		envelopeId: entryRow.parts.length === 1 ? (entryRow.parts.at(0)?.envelopeId ?? "") : "",
		status: entryRow.status,
		private: facts.find((f) => f.entryId === id)?.privateBy !== undefined,
		...extra,
	};
};
/** The snapshot with one entry's facts changed. */
const withFacts = (id: string, change: Partial<LedgerEntryFacts>): LedgerSnapshot => ({
	...snapshot,
	entryFacts: snapshot.entryFacts.map((f) => (f.entryId === id ? { ...f, ...change } : f)),
});

/** The snapshot with one entry's note changed. */
const withNote = (id: string, note: string, base: LedgerSnapshot = snapshot): LedgerSnapshot => ({
	...base,
	ledger: { ...base.ledger, entries: base.ledger.entries.map((e) => (e.id === id ? { ...e, note } : e)) },
});
/** The snapshot with one entry's envelope parts changed. */
const withParts = (id: string, parts: readonly EnvelopePart[]): LedgerSnapshot => ({
	...snapshot,
	ledger: {
		...snapshot.ledger,
		entries: snapshot.ledger.entries.map((e) => (e.id === id ? { ...e, parts } : e)),
	},
});

const form = (id: string, s: LedgerSnapshot = snapshot) => {
	const f = ledgerEditForm(s, id, now);
	if (f === undefined) throw new Error(`no form for ${id}`);
	return f;
};
const saved = (r: LedgerEditResult) => {
	if (!r.ok) throw new Error(`expected a plan: ${JSON.stringify(r)}`);
	return r.plan;
};
const fields = (r: LedgerEditResult) => {
	if (r.ok || r.kind !== "fields") throw new Error("expected field problems");
	return r;
};
const refused = (r: LedgerEditResult) => {
	if (r.ok || r.kind !== "refused") throw new Error("expected a refusal");
	return r.message;
};

describe("who may do what", () => {
	it("lets anyone tick Private and only the person who ticked it untick it", () => {
		expect(canChangePrivate(typed("x"), "gomez")).toBe(true);
		expect(canChangePrivate(typed("x", { privateBy: "gomez" }), "gomez")).toBe(true);
		expect(canChangePrivate(typed("x", { privateBy: "gomez" }), "morticia")).toBe(false);
	});

	it("removes anything that hasn't posted", () => {
		expect(canRemoveStatus("planned")).toBe(true);
		expect(canRemoveStatus("charged")).toBe(true);
		expect(canRemoveStatus("pending")).toBe(true);
		expect(canRemoveStatus("posted")).toBe(false);
	});
});

describe("the edit form: a Planned charge", () => {
	const f = form("planned");

	it("opens every field, titled with the name", () => {
		expect(f.mode).toBe("open");
		expect(f.title).toBe("Edit transaction: Raven Eats");
		expect(f.direction).toBe("out");
		expect(f.facts).toEqual([]);
		expect(f.banner).toBeUndefined();
		expect(f.values).toEqual({
			amountText: "45.00",
			note: "Raven Eats",
			date: "2026-12-08",
			envelopeId: "groceries",
			status: "planned",
			private: false,
			ownerId: "household",
		});
		expect([
			f.amount.editable,
			f.note.editable,
			f.day.editable,
			f.envelope.editable,
			f.status.editable,
		]).toEqual([true, true, true, true, true]);
		expect(f.amount.hint).toBe("Dollars and cents, like 12.50.");
		expect(f.note.hint).toBe("A few words, so you know what it was.");
		expect(f.note.maxLength).toBe(100);
		expect(f.day).toMatchObject({ min: "2026-11-05", max: "2027-04-02" });
		expect(f.envelope.hint).toBeUndefined();
		expect(f.envelope.options.map((o) => o.value)).toEqual(["", "groceries", "shopping"]);
	});

	it("offers Planned, Charged and Pending by hand, and says only the bank posts a line", () => {
		expect(f.status.options).toEqual([
			{ value: "planned", label: "Planned" },
			{ value: "charged", label: "Charged" },
			{ value: "pending", label: "Pending" },
		]);
		expect(f.status.hint).toBe(
			"You can set Planned, Charged or Pending by hand. Only the bank's check moves a line to Posted, and it locks once the bank confirms it.",
		);
	});

	it("lists Posted only on a line that already is Posted (an old hand-set one)", () => {
		expect(form("hand").status.options.map((o) => o.value)).toEqual([
			"planned",
			"charged",
			"pending",
			"posted",
		]);
	});

	it("has Save changes, Close and a Remove with its confirm words", () => {
		expect(f.saveLabel).toBe("Save changes");
		expect(f.closeLabel).toBe("Close");
		expect(f.private).toMatchObject({ label: "Private" });
		expect(f.remove).toMatchObject({
			available: true,
			label: "Remove this transaction",
			question: "Remove Raven Eats, −$45.00?",
			yesLabel: "Yes, remove it",
			noLabel: "Keep it",
		});
		expect(f.remove.reason).toBeUndefined();
		expect(f.remove.consequence).toBe(
			"It leaves the balance and its envelope, and it is deleted for good. You can undo this right after, but not later.",
		);
	});
});

describe("the edit form: other states", () => {
	it("a Charged one can be removed", () => {
		expect(form("charged").remove.available).toBe(true);
		expect(form("charged").values.envelopeId).toBe("");
	});

	it("a Pending one from the bank opens its amount and Remove, and says what posting does", () => {
		const f = form("pending");
		expect(f.remove.available).toBe(true);
		expect(f.remove.reason).toBeUndefined();
		expect(f.remove.consequence).toBe(
			"It leaves the balance and its envelope, and it is deleted for good. You can undo this right after, but not later. The bank's pending line isn't added again. If the bank posts it, it shows up then.",
		);
		expect(f.amount).toEqual({
			editable: true,
			hint: "The bank sent this amount. You can change it until it posts, and then the bank's amount wins.",
		});
		expect(f.status.hint).toContain("If it drops off the bank's feed, the bank moves it back to Charged.");
		expect(f.day.editable).toBe(true);
		expect(f.envelope.editable).toBe(true);
	});

	it("a typed Pending one doesn't mention the bank's feed", () => {
		const s = ledgerOf({
			entries: [row("p", "2026-12-02", -100, { status: "pending", note: "X" })],
			facts: [typed("p")],
		});
		expect(form("p", s).status.hint).not.toContain("feed");
		expect(form("p", s).amount.editable).toBe(true);
		expect(form("p", s).amount.hint).toBe("Dollars and cents, like 12.50.");
		expect(form("p", s).remove.consequence).toMatch(/If the bank posts it, it shows up then\.$/);
		expect(form("p", s).remove.consequence).not.toContain("pending line");
	});

	it("a Charged one the bank brought in (its pending line went away) opens its amount too", () => {
		const s = ledgerOf({
			entries: [row("c", "2026-12-02", -100, { note: "X" })],
			facts: [bank("c")],
		});
		expect(form("c", s).amount.editable).toBe(true);
		expect(form("c", s).remove.consequence).toContain("The bank's pending line isn't added again.");
	});

	it("a bank line that posted and was set back to Charged says it comes straight back", () => {
		const s = ledgerOf({
			entries: [row("c", "2026-12-02", -100, { note: "X" })],
			facts: [bank("c", { postedOn: d("2026-12-02") })],
		});
		expect(form("c", s).remove.consequence).toContain(
			"The bank has already posted it, so the next bank check adds it again.",
		);
		expect(form("c", s).remove.consequence).not.toContain("pending line");
	});

	it("a Posted line the bank sent but hasn't confirmed keeps the bank's amount, with no Remove", () => {
		const s = ledgerOf({
			entries: [row("p", "2026-12-02", -100, { status: "posted", note: "X" })],
			facts: [bank("p")],
		});
		expect(form("p", s).amount).toEqual({ editable: false, hint: "The bank sets this amount." });
		expect(form("p", s).remove.available).toBe(false);
		expect(form("p", s).remove.reason).toBe(REMOVE_NOT_OFFERED);
		const request = {
			...edit("charged"),
			entryId: "p",
			amountText: "9",
			note: "X",
			date: d("2026-12-02"),
			status: "posted" as const,
		};
		expect(saved(ledgerEditCheck(s, request, now)).write.amountCents).toBe(-100);
	});

	it("a Posted one set by hand is still open, with no Remove", () => {
		const f = form("hand");
		expect(f.mode).toBe("open");
		expect(f.remove.available).toBe(false);
		expect(f.remove.reason).toBe(REMOVE_NOT_OFFERED);
		expect(f.status.editable).toBe(true);
	});

	it("income: no envelope (with its reason), Which day and Status open, same title", () => {
		const f = form("income");
		expect(f.direction).toBe("in");
		expect(f.title).toBe("Edit transaction: Refund");
		expect(f.envelope.editable).toBe(false);
		expect(f.envelope.hint).toBe(INCOME_NO_ENVELOPE);
		expect(f.amount.hint).toBe("Money in. Dollars and cents, like 1200.00.");
		expect(f.note.hint).toBe('A few words, like "Paycheck" or "Refund".');
		expect(f.remove.available).toBe(true);
		expect(f.remove.consequence).toBe(
			"It leaves the balance, and it is deleted for good. You can undo this right after, but not later.",
		);
		expect(f.values.amountText).toBe("125.00");
	});

	it("a recurring item's entry says it changes that one entry only", () => {
		const f = form("recurring");
		expect(f.note.hint).toBe("Changes this one entry only, not the recurring item.");
		expect(f.remove.consequence).toContain(
			"The recurring item stays, so this day shows it as planned again.",
		);
	});

	it("an entry split across envelopes keeps its split: amount and envelope are read-only", () => {
		const f = form("split");
		expect(f.amount.editable).toBe(false);
		expect(f.envelope.editable).toBe(false);
		expect(f.envelope.hint).toBe("This one is split across envelopes, which isn't changed on this page.");
		expect(f.amount.hint).toBe("This one is split across envelopes, which isn't changed on this page.");
		expect(f.values.envelopeId).toBe("");
	});

	it("keeps an entry's own envelope among the options when the viewer couldn't pick it today", () => {
		const s = ledgerOf({
			entries: [row("o", "2026-12-02", -100, { note: "X", parts: [{ envelopeId: "gone", cents: 100 }] })],
			facts: [typed("o")],
			envelopes: [groceries],
		});
		const options = form("o", s).envelope.options;
		expect(options.at(-1)).toEqual({ value: "gone", label: "Private" });
		expect(form("planned").envelope.options).toHaveLength(3);
	});

	it("has no form for an entry that isn't there or a recurring occurrence", () => {
		expect(ledgerEditForm(snapshot, "nope", now)).toBeUndefined();
		expect(ledgerEditForm(snapshot, "recurring:ins:2026-12-10", now)).toBeUndefined();
	});
});

describe("the edit form: a locked entry", () => {
	useMemberRules();
	it("opens read-only with the reason, the facts and a Private checkbox with its own Save", () => {
		const f = form("locked");
		expect(f.mode).toBe("locked");
		expect(f.title).toBe("Grocer");
		expect(f.facts).toEqual([
			{ label: "Amount", value: "−$112.40" },
			{ label: "Day", value: "Tue Dec 1" },
			{ label: "Status", value: "Posted, locked" },
			{ label: "Envelope", value: "None" },
			{ label: "From", value: "The bank" },
		]);
		expect(f.banner).toEqual({
			icon: "lock",
			lead: "Locked.",
			text: "The bank confirmed it as posted, so the amount, day, status and note can't change and it can't be removed. The envelope stays open: it only labels the spending, it does not move money. Only Morticia can unlock it. Private is always available.",
		});
		expect([
			f.amount.editable,
			f.note.editable,
			f.day.editable,
			f.envelope.editable,
			f.status.editable,
		]).toEqual([false, false, false, true, false]);
		expect(f.envelope.hint).toBe("The bank confirmed it, but you can still say which envelope it was for.");
		expect(f.private).toBeDefined();
		expect(f.saveLabel).toBe("Save");
		expect(f.remove.available).toBe(false);
		expect(f.remove.reason).toBeUndefined();
	});

	it("opens the note on one that needed a note, with a hint for the empty one", () => {
		const f = form("venmo");
		expect(f.note.editable).toBe(true);
		expect(f.note.hint).toBe('Add a few words about what it was, like "Venmo - dinner".');
		expect(f.banner?.text).toContain(
			"so the amount, day and status can't change and it can't be removed. The note stays open because it needed one, in case you get it wrong. The envelope stays open",
		);
		expect(f.banner?.text).not.toContain("and note");
		expect(f.amount.editable).toBe(false);
	});

	it("keeps the note open after it is filled in", () => {
		const f = form("filled");
		expect(f.note.editable).toBe(true);
		expect(f.note.hint).toBe("You can still fix the note if you got it wrong.");
	});

	it("has no note on any other locked entry", () => {
		expect(form("plain").note.editable).toBe(false);
	});

	it("says a typed locked entry was typed by hand", () => {
		const s = ledgerOf({
			entries: [row("t", "2026-12-01", -100, { status: "posted", note: "T" })],
			facts: [typed("t", { confirmed: true })],
		});
		expect(form("t", s).facts.at(4)).toEqual({ label: "From", value: "Typed by hand" });
	});

	it("names the envelope in the facts", () => {
		const s = ledgerOf({
			entries: [
				row("g", "2026-12-01", -100, {
					status: "posted",
					note: "G",
					parts: [{ envelopeId: "groceries", cents: 100 }],
				}),
			],
			facts: [bank("g", { confirmed: true })],
			envelopes: [groceries],
		});
		expect(form("g", s).facts.at(3)).toEqual({ label: "Envelope", value: "Groceries" });
	});
});

describe("the day the bank posted it, in the form", () => {
	const dated = (postedOn?: string): LedgerSnapshot =>
		ledgerOf({
			entries: [row("fri", "2026-11-27", -11_240, { status: "posted", note: "Grocer" })],
			facts: [
				{ ...bank("fri", { confirmed: true }), ...(postedOn === undefined ? {} : { postedOn: d(postedOn) }) },
			],
		});
	const facts = (s: LedgerSnapshot) => form("fri", s).facts;

	it("a locked bank entry says when the bank posted it, beside the day it sits on", () => {
		expect(facts(dated("2026-12-02"))).toContainEqual({ label: "Bank posted it", value: "Wed Dec 2" });
		expect(facts(dated("2026-12-02")).find((f) => f.label === "Day")).toEqual({
			label: "Day",
			value: "Fri Nov 27",
		});
	});

	it("says nothing when the bank posted it on the day it sits on, or when there is no posted day", () => {
		expect(facts(dated("2026-11-27")).some((f) => f.label === "Bank posted it")).toBe(false);
		expect(facts(dated()).some((f) => f.label === "Bank posted it")).toBe(false);
	});

	it("says nothing for a typed entry that carries a posted day", () => {
		const s = ledgerOf({
			entries: [row("fri", "2026-11-27", -11_240, { status: "posted", note: "Grocer" })],
			facts: [{ ...typed("fri"), confirmed: true, postedOn: d("2026-12-02") }],
		});
		expect(facts(s).some((f) => f.label === "Bank posted it")).toBe(false);
	});

	it("says a posted day before the day it sits on as it is (no guard)", () => {
		expect(facts(dated("2026-11-25"))).toContainEqual({ label: "Bank posted it", value: "Wed Nov 25" });
	});

	it("stays on another person's Private entry, which is a date only", () => {
		const s = ledgerOf({
			entries: [row("fri", "2026-11-27", -11_240, { status: "posted", note: "Grocer" })],
			facts: [{ ...bank("fri", { confirmed: true }), privateBy: "morticia", postedOn: d("2026-12-02") }],
		});
		const f = form("fri", redactLedgerFor(s, "gomez"));
		expect(f.mode).toBe("withheld");
		expect(f.facts).toContainEqual({ label: "Bank posted it", value: "Wed Dec 2" });
	});

	it("is kept when the entry is written again (Private, Undo)", () => {
		const s = dated("2026-12-02");
		const before = ledgerEntryState(s, "fri");
		if (before === undefined) throw new Error("no state");
		const after = applyLedgerWrite(
			before,
			saved(ledgerPrivateCheck(s, { entryId: "fri", private: true })).write,
		);
		expect(after.facts.postedOn).toBe("2026-12-02");
		const bare = applyLedgerWrite(
			{ ...before, facts: bank("fri", { confirmed: true }) },
			saved(ledgerPrivateCheck(dated(), { entryId: "fri", private: true })).write,
		);
		expect("postedOn" in bare.facts).toBe(false);
	});
});

describe("the edit form: Private", () => {
	it("opens the viewer's own Private entry with the box ticked and the description", () => {
		const f = form("mine");
		expect(f.mode).toBe("open");
		expect(f.values.private).toBe(true);
		expect(f.values.note).toBe("Surprise");
		expect(f.private).toBeDefined();
	});

	it("opens another person's Private entry read-only as Private, saying only they can undo it", () => {
		const f = form("hers"); // the viewer is Gomez; Morticia ticked it
		expect(f.mode).toBe("withheld");
		expect(f.title).toBe("Private transaction");
		expect(f.facts).toEqual([
			{ label: "Amount", value: "−$48.00" },
			{ label: "Day", value: "Wed Dec 9" },
			{ label: "Status", value: "Planned" },
			{ label: "Envelope", value: "None" },
			{ label: "Made by", value: "Morticia" },
		]);
		expect(f.banner).toEqual({
			icon: "eye-off",
			lead: "Private.",
			text: "Morticia hid what this transaction was. You can see the amount, the day and the envelope. Only Morticia can undo it.",
		});
		expect(f.private).toBeUndefined();
		expect(f.saveLabel).toBeUndefined();
		expect(f.closeLabel).toBe("Close");
		expect(f.remove.available).toBe(false);
		expect(f.remove.reason).toBeUndefined();
		expect([f.amount.editable, f.note.editable, f.day.editable, f.status.editable]).toEqual([
			false,
			false,
			false,
			false,
		]);
	});

	it("shows the same entry as the owner's own to the person who ticked it", () => {
		expect(form("hers", asMorticia).mode).toBe("open");
	});

	it("falls back to the owner, or nothing, when nobody made it", () => {
		const s = ledgerOf({
			entries: [row("w", "2026-12-09", -100, { status: "planned", note: "W" })],
			facts: [{ entryId: "w", source: "bank", confirmed: false, privateBy: "morticia", ownerId: "morticia" }],
		});
		expect(form("w", s).facts.at(4)).toEqual({ label: "Made by", value: "Morticia" });
		const t = ledgerOf({
			entries: [row("w", "2026-12-09", -100, { status: "planned", note: "W" })],
			facts: [{ entryId: "w", source: "bank", confirmed: false, privateBy: "morticia" }],
		});
		expect(form("w", t).facts).toHaveLength(4);
	});

	it("names an unknown person generically", () => {
		const s = ledgerOf({
			entries: [row("w", "2026-12-09", -100, { status: "planned", note: "W" })],
			facts: [{ entryId: "w", source: "typed", confirmed: false, privateBy: "nobody" }],
		});
		expect(form("w", s).banner?.text).toBe(
			"Another person hid what this transaction was. You can see the amount, the day and the envelope. Only Another person can undo it.",
		);
	});
});

describe("saving an edit", () => {
	it("writes the new amount, note, day, envelope and status", () => {
		const plan = saved(
			ledgerEditCheck(
				snapshot,
				edit("planned", {
					amountText: "52.25",
					note: "  Raven   Eats  late ",
					date: "2026-12-04",
					envelopeId: "shopping",
					status: "charged",
				}),
				now,
			),
		);
		expect(plan.write).toEqual({
			entryId: "planned",
			date: "2026-12-04",
			amountCents: -5_225,
			note: "Raven Eats late",
			status: "charged",
			parts: [{ envelopeId: "shopping", cents: 5_225 }],
			confirmed: false,
			unlocked: false,
			neededNote: false,
		});
		expect(plan.confirmation).toBe("Saved. Raven Eats late, −$52.25, Charged. Moved to Fri Dec 4.");
		expect(plan.undone).toBe("Undone. Raven Eats is back as it was.");
		expect(plan.undoName).toBe("Undo editing Raven Eats");
	});

	it("signs a one-cent income with a plus", () => {
		expect(saved(ledgerEditCheck(snapshot, edit("income", { amountText: "0.01" }), now)).confirmation).toBe(
			"Saved. Refund, $0.01, Planned.",
		);
	});

	it("writes nothing different when nothing changed, and says no move", () => {
		const plan = saved(ledgerEditCheck(snapshot, edit("planned"), now));
		expect(plan.write).toMatchObject({ amountCents: -4_500, date: "2026-12-08", status: "planned" });
		expect(plan.confirmation).toBe("Saved. Raven Eats, −$45.00, Planned.");
	});

	it("keeps income positive, and takes no budget envelope", () => {
		const plan = saved(ledgerEditCheck(snapshot, edit("income", { amountText: "130" }), now));
		expect(plan.write).toMatchObject({ amountCents: 13_000, parts: [] });
		expect(plan.confirmation).toBe("Saved. Refund, $130.00, Planned.");
		expect(
			fields(ledgerEditCheck(snapshot, edit("income", { envelopeId: "groceries" }), now)).problems,
		).toEqual([{ field: "envelope", message: INCOME_FUND_ONLY }]);
	});

	it("never changes which way the money goes", () => {
		const out = saved(ledgerEditCheck(snapshot, edit("charged", { amountText: "5" }), now));
		expect(out.write.amountCents).toBe(-500);
	});

	it("saves a new amount over the bank's on a Pending line, envelope part and all", () => {
		const plan = saved(ledgerEditCheck(snapshot, edit("pending", { amountText: "31.00" }), now));
		expect(plan.write.amountCents).toBe(-3_100);
		expect(plan.write.parts).toEqual([{ envelopeId: "shopping", cents: 3_100 }]);
		expect(plan.write.status).toBe("pending");
		// The bank's line is now checked like any amount: a blank one is a problem.
		expect(fields(ledgerEditCheck(snapshot, edit("pending", { amountText: "" }), now)).firstField).toBe(
			"amount",
		);
	});

	it("keeps a split as it is", () => {
		const plan = saved(
			ledgerEditCheck(snapshot, edit("split", { amountText: "1", note: "Big shop 2" }), now),
		);
		expect(plan.write.amountCents).toBe(-6_000);
		expect(plan.write.parts).toEqual([
			{ envelopeId: "groceries", cents: 4_000 },
			{ envelopeId: "shopping", cents: 2_000 },
		]);
		expect(plan.write.note).toBe("Big shop 2");
	});

	it("keeps an envelope the viewer could no longer pick, and rescales its one part with the amount", () => {
		const s = ledgerOf({
			entries: [
				row("o", "2026-12-08", -100, {
					status: "planned",
					note: "X",
					parts: [{ envelopeId: "gone", cents: 100 }],
				}),
			],
			facts: [typed("o")],
			envelopes: [groceries],
		});
		const plan = saved(
			ledgerEditCheck(
				s,
				{
					entryId: "o",
					amountText: "2.00",
					note: "X",
					date: "2026-12-08",
					envelopeId: "gone",
					status: "planned",
					private: false,
				},
				now,
			),
		);
		expect(plan.write.amountCents).toBe(-200);
		expect(plan.write.parts).toEqual([{ envelopeId: "gone", cents: 200 }]);
		// Picking a different one is read the usual way.
		const other = saved(
			ledgerEditCheck(
				s,
				{
					entryId: "o",
					amountText: "2.00",
					note: "X",
					date: "2026-12-08",
					envelopeId: "groceries",
					status: "planned",
					private: false,
				},
				now,
			),
		);
		expect(other.write.parts).toEqual([{ envelopeId: "groceries", cents: 200 }]);
	});

	it("moves a transaction to the note's envelope tag when none is picked", () => {
		const plan = saved(ledgerEditCheck(snapshot, edit("charged", { note: "Milk #groceries" }), now));
		expect(plan.write.parts).toEqual([{ envelopeId: "groceries", cents: 3_210 }]);
	});

	it("keeps who it belongs to and who made it (an edit changes neither)", () => {
		const state = ledgerEntryState(snapshot, "planned");
		if (state === undefined) throw new Error("no state");
		const plan = saved(ledgerEditCheck(snapshot, edit("planned", { note: "New #morticia" }), now));
		const after = applyLedgerWrite(state, plan.write);
		expect(after.facts).toMatchObject({ createdBy: "gomez", source: "typed" });
		expect(after.facts.ownerId).toBeUndefined();
	});
});

describe("a status moved by hand", () => {
	it.each(["charged", "pending"] as const)("takes a Planned one to %s", (status) => {
		const plan = saved(ledgerEditCheck(snapshot, edit("planned", { status }), now));
		expect(plan.write.status).toBe(status);
		expect(plan.write.confirmed).toBe(false);
	});

	it.each(["planned", "charged", "pending"])("refuses a move of a %s line to Posted by hand", (id) => {
		const result = ledgerEditCheck(snapshot, edit(id, { status: "posted" }), now);
		expect(result).toMatchObject({ ok: false, message: ONLY_BANK_POSTS });
	});

	it("moves a Pending bank charge back to Charged by hand", () => {
		expect(saved(ledgerEditCheck(snapshot, edit("pending", { status: "charged" }), now)).write.status).toBe(
			"charged",
		);
	});

	it("moves a hand-set Posted back to Charged and on to Pending", () => {
		expect(saved(ledgerEditCheck(snapshot, edit("hand", { status: "charged" }), now)).write.status).toBe(
			"charged",
		);
		expect(saved(ledgerEditCheck(snapshot, edit("hand", { status: "pending" }), now)).write.status).toBe(
			"pending",
		);
	});

	it("saves an old hand-set Posted line with its status unchanged, and still lets it go back to Charged", () => {
		expect(
			saved(ledgerEditCheck(snapshot, edit("hand", { status: "posted", amountText: "20" }), now)).write
				.status,
		).toBe("posted");
		expect(saved(ledgerEditCheck(snapshot, edit("hand", { status: "charged" }), now)).write.status).toBe(
			"charged",
		);
	});

	it("says a Posted entry that is still unconfirmed locks once the bank confirms it", () => {
		expect(saved(ledgerEditCheck(snapshot, edit("hand"), now)).confirmation).toContain(
			"It locks once the bank confirms it.",
		);
	});
});

describe("the size limit on an edit", () => {
	// The cap is $5,000.00 here. A big bank charge (or one that is split) must stay editable.
	const big = [
		row("big-bank", "2026-12-02", -600_000, { status: "pending", note: "Roof" }),
		row("big-typed", "2026-12-04", -500_000, { status: "planned", note: "Car" }),
		row("big-split", "2026-12-09", -700_000, {
			status: "planned",
			note: "Remodel",
			parts: [
				{ envelopeId: "groceries", cents: 400_000 },
				{ envelopeId: "shopping", cents: 300_000 },
			],
		}),
	];
	const bigSnapshot: LedgerSnapshot = ledgerOf({
		entries: big,
		facts: [bank("big-bank"), typed("big-typed"), typed("big-split")],
		envelopes: [groceries, shopping],
	});
	const bigEdit = (id: string, extra: Partial<LedgerEditRequest> = {}): LedgerEditRequest => {
		const e = big.find((r) => r.id === id);
		if (e === undefined) throw new Error(id);
		const cents = Math.abs(e.amountCents);
		return {
			entryId: id,
			amountText: `${String(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, "0")}`,
			note: e.note,
			date: e.date,
			envelopeId: e.parts.length === 1 ? (e.parts.at(0)?.envelopeId ?? "") : "",
			status: e.status,
			private: false,
			...extra,
		};
	};

	it("lets a bank charge over the limit have its status, note and Private changed (its amount is the bank's)", () => {
		const plan = saved(
			ledgerEditCheck(
				bigSnapshot,
				bigEdit("big-bank", { status: "charged", note: "Roof deposit", private: true }),
				now,
			),
		);
		expect(plan.write).toMatchObject({
			amountCents: -600_000,
			status: "charged",
			note: "Roof deposit",
			privateBy: "gomez",
		});
	});

	it("lets a split entry over the limit be saved with its amount as it was", () => {
		const plan = saved(ledgerEditCheck(bigSnapshot, bigEdit("big-split", { note: "Remodel, phase 2" }), now));
		expect(plan.write.amountCents).toBe(-700_000);
	});

	it("lets a typed entry exactly at the limit be saved when its amount is left alone", () => {
		const plan = saved(ledgerEditCheck(bigSnapshot, bigEdit("big-typed", { status: "charged" }), now));
		expect(plan.write.amountCents).toBe(-500_000);
	});

	it("still refuses a typed entry whose amount is changed to the limit or over it", () => {
		const over = fields(ledgerEditCheck(bigSnapshot, bigEdit("big-typed", { amountText: "5000.01" }), now));
		expect(over.problems).toEqual([
			{
				field: "amount",
				message: "That's $5,000.01, more than the $5,000.00 limit for the app. Ask Gomez to add it.",
			},
		]);
		const at = fields(ledgerEditCheck(snapshot, edit("planned", { amountText: "5000.00" }), now));
		expect(at.firstField).toBe("amount");
	});

	it("still refuses a small typed entry that is raised over the limit", () => {
		expect(fields(ledgerEditCheck(snapshot, edit("charged", { amountText: "9000" }), now)).firstField).toBe(
			"amount",
		);
	});

	it("keeps the limit on the Add form", () => {
		expect(
			ledgerAddCheck(
				snapshot,
				{ direction: "out", amountText: "5000.00", note: "Car", date: "2026-12-03", private: false },
				now,
			).ok,
		).toBe(false);
	});
});

describe("mistakes on the edit form", () => {
	it("puts each on its own field, in the form's order, with a summary", () => {
		const r = fields(
			ledgerEditCheck(
				snapshot,
				edit("planned", { amountText: "0", note: "  ", date: "2020-01-01", envelopeId: "nope" }),
				now,
			),
		);
		expect(r.problems.map((p) => p.field)).toEqual(["amount", "note", "day", "envelope"]);
		expect(r.firstField).toBe("amount");
		expect(r.summary).toBe("Nothing was saved. Fix the 4 marked fields and try again.");
	});

	it("says one field in the singular and focuses it", () => {
		const r = fields(ledgerEditCheck(snapshot, edit("planned", { note: "" }), now));
		expect(r.summary).toBe("Nothing was saved. Fix the 1 marked field and try again.");
		expect(r.firstField).toBe("note");
		expect(r.problems.at(0)?.message).toBe("Add a short note first, so you know what it was.");
	});

	it("has words for an amount that isn't one, and one over the limit", () => {
		expect(
			fields(ledgerEditCheck(snapshot, edit("planned", { amountText: "twelve" }), now)).problems.at(0)?.field,
		).toBe("amount");
		expect(
			fields(ledgerEditCheck(snapshot, edit("planned", { amountText: "5000.00" }), now)).problems.at(0)
				?.message,
		).toContain("limit for the app");
	});

	it("refuses a day outside 28 days back to 120 ahead", () => {
		expect(fields(ledgerEditCheck(snapshot, edit("planned", { date: "2026-11-04" }), now)).problems).toEqual([
			{ field: "day", message: "That day is too far back to add here." },
		]);
		expect(fields(ledgerEditCheck(snapshot, edit("planned", { date: "2027-04-03" }), now)).problems).toEqual([
			{ field: "day", message: "That day is too far ahead." },
		]);
		expect(saved(ledgerEditCheck(snapshot, edit("planned", { date: "2026-11-05" }), now)).write.date).toBe(
			"2026-11-05",
		);
		expect(saved(ledgerEditCheck(snapshot, edit("planned", { date: "2027-04-02" }), now)).write.date).toBe(
			"2027-04-02",
		);
		expect(
			fields(ledgerEditCheck(snapshot, edit("planned", { date: "soon" }), now)).problems.at(0)?.message,
		).toBe("Pick a valid day.");
	});

	// A day locks only when its entries are all Posted and confirmed AND the record's balance equals the bank's, so
	// these two use a household whose record has nothing the bank doesn't (the shared one has a hand-set Posted entry).
	const bankMatched = ledgerOf({
		entries: [
			row("locked", "2026-12-01", -11_240, { status: "posted", note: "Grocer" }),
			row("venmo", "2026-11-30", -1_800, { status: "posted", note: "Venmo" }),
			row("y", "2026-12-03", -100, { note: "Y" }),
		],
		facts: [bank("locked", { confirmed: true }), bank("venmo", { confirmed: true }), typed("y")],
	});
	const moveY = (date: string) => ({
		entryId: "y",
		amountText: "1.00",
		note: "Y",
		date: d(date),
		status: "charged" as const,
		private: false,
	});

	it("refuses moving onto a day that is posted and locked", () => {
		expect(fields(ledgerEditCheck(bankMatched, moveY("2026-12-01"), now)).problems).toEqual([
			{
				field: "day",
				message: "Tue Dec 1 is posted and locked, so nothing can be moved onto it. Pick another day.",
			},
		]);
	});

	it("names the locked column when the day folds into it", () => {
		// Sun Nov 29 folds into Mon Nov 30, whose entries are all bank-confirmed and whose balance matches the bank's.
		const r = fields(ledgerEditCheck(bankMatched, moveY("2026-11-29"), now));
		expect(r.problems.at(0)?.message).toBe(
			"Sun Nov 29 falls on Mon Nov 30, which is posted and locked, so nothing can be moved onto it. Pick another day.",
		);
	});

	it("doesn't lock a day whose balance the bank doesn't match", () => {
		// A hand-set Posted entry after Dec 1 isn't the bank's own, so the record and the bank part ways.
		const apart = ledgerOf({
			entries: [
				row("locked", "2026-12-01", -11_240, { status: "posted", note: "Grocer" }),
				row("hand", "2026-12-02", -1_875, { status: "posted", note: "Bulbs" }),
				row("y", "2026-12-03", -100, { note: "Y" }),
			],
			facts: [bank("locked", { confirmed: true }), typed("hand"), typed("y")],
		});
		expect(saved(ledgerEditCheck(apart, moveY("2026-12-01"), now)).write.date).toBe("2026-12-01");
	});

	it("refuses an envelope that doesn't cover the day and tags that disagree", () => {
		expect(
			fields(
				ledgerEditCheck(snapshot, edit("charged", { note: "Milk #shopping", envelopeId: "groceries" }), now),
			).problems.at(0)?.field,
		).toBe("note");
	});
});

describe("refusals", () => {
	it("says an entry isn't there", () => {
		expect(refused(ledgerEditCheck(snapshot, edit("planned", { entryId: "nope" }), now))).toBe(NOT_THERE);
		expect(
			refused(ledgerEditCheck(snapshot, { ...edit("planned"), entryId: "recurring:ins:2026-12-10" }, now)),
		).toBe(NOT_THERE);
	});

	it("refuses a locked entry", () => {
		expect(refused(ledgerEditCheck(snapshot, edit("locked", { note: "x" }), now))).toBe(
			"That one is locked: the bank confirmed it. Only Private, and a note that was needed, can change.",
		);
	});

	it("refuses another person's Private entry, naming who can change it", () => {
		expect(refused(ledgerEditCheck(snapshot, edit("hers", { note: "x" }), now))).toBe(
			"That one is Private. Only Morticia can change it.",
		);
		expect(refused(ledgerEditCheck(snapshot, edit("hers", { note: "x" }), now))).toContain("Morticia");
	});
});

describe("the Private tick on an edit", () => {
	it("ticks it for the person editing", () => {
		const plan = saved(ledgerEditCheck(snapshot, edit("planned", { private: true }), now));
		expect(plan.write.privateBy).toBe("gomez");
	});

	it("lets the person who ticked it untick it", () => {
		const plan = saved(ledgerEditCheck(snapshot, edit("mine", { private: false }), now));
		expect(plan.write.privateBy).toBeUndefined();
	});

	it("keeps it when still ticked", () => {
		expect(saved(ledgerEditCheck(snapshot, edit("mine"), now)).write.privateBy).toBe("gomez");
	});

	it("keeps the person who ticked it, whoever saves", () => {
		expect(saved(ledgerEditCheck(asMorticia, edit("hers"), now)).write.privateBy).toBe("morticia");
	});

	it("hides only the description: the write still has the note for the one who ticked it", () => {
		expect(saved(ledgerEditCheck(snapshot, edit("mine", { note: "Surprise 2" }), now)).write.note).toBe(
			"Surprise 2",
		);
	});
});

describe("a note that needed one stays open", () => {
	it("remembers an open entry whose note was bare, so the note stays open once it locks", () => {
		const plan = saved(ledgerEditCheck(snapshot, edit("open-venmo", { note: "Venmo - dinner" }), now));
		expect(plan.write.neededNote).toBe(true);
	});

	it("keeps the mark on an open entry whose note is already filled in", () => {
		const marked: LedgerSnapshot = {
			...snapshot,
			entryFacts: snapshot.entryFacts.map((f) => (f.entryId === "planned" ? { ...f, neededNote: true } : f)),
		};
		expect(saved(ledgerEditCheck(marked, edit("planned"), now)).write.neededNote).toBe(true);
	});

	it("keeps the mark when a locked entry's filled-in note is changed again", () => {
		const plan = saved(
			ledgerPrivateCheck(snapshot, { entryId: "filled", private: false, note: "Venmo - dinner out" }),
		);
		expect(plan.write.note).toBe("Venmo - dinner out");
		expect(plan.write.neededNote).toBe(true);
	});

	it("doesn't mark an ordinary entry", () => {
		expect(saved(ledgerEditCheck(snapshot, edit("planned"), now)).write.neededNote).toBe(false);
	});
});

describe("the envelope on a locked bank line", () => {
	useMemberRules();
	it("keeps the envelope closed once it has one, and the old banner words", () => {
		const f = form("labelled");
		expect(f.mode).toBe("locked");
		expect(f.envelope.editable).toBe(false);
		expect(f.envelope.hint).toBeUndefined();
		expect(f.banner?.text).toContain("so the amount, day, envelope, status and note can't change");
		expect(f.banner?.text).not.toContain("The envelope stays open");
	});

	it("keeps it closed on someone else's Private line", () => {
		expect(form("hidden")).toMatchObject({ mode: "withheld", envelope: { editable: false } });
		expect(form("hidden").banner?.text).not.toContain("envelope stays open");
	});

	it("opens it on a typed line the bank confirmed that has none, and keeps it closed once it has one", () => {
		const f = form("typed-locked");
		expect(f).toMatchObject({ mode: "locked", envelope: { editable: true } });
		expect(f.banner?.text).toContain("The envelope stays open");
		const labelled = withParts("typed-locked", [{ envelopeId: "groceries", cents: 600 }]);
		expect(form("typed-locked", labelled).envelope.editable).toBe(false);
		expect(
			refused(
				privateCheck(labelled, { entryId: "typed-locked", private: false, envelopeId: "shopping" }, now),
			),
		).toBe(ENVELOPE_LOCKED);
		const plan = saved(
			ledgerPrivateCheck(snapshot, { entryId: "typed-locked", private: false, envelopeId: "shopping" }),
		);
		expect(plan.write.parts).toEqual([{ envelopeId: "shopping", cents: 600 }]);
		expect(plan.write.neededNote).toBe(true);
	});

	it("keeps it closed on a typed line that stands for a recurring item, unless it was flagged", () => {
		const recurringLine: LedgerSnapshot = {
			...snapshot,
			ledger: {
				...snapshot.ledger,
				entries: snapshot.ledger.entries.map((e) =>
					e.id === "typed-locked" ? { ...e, recurring: { itemId: "ins", scheduled: d("2026-11-29") } } : e,
				),
			},
		};
		expect(form("typed-locked", recurringLine).envelope.editable).toBe(false);
		expect(
			refused(
				privateCheck(recurringLine, { entryId: "typed-locked", private: false, envelopeId: "shopping" }, now),
			),
		).toBe(ENVELOPE_LOCKED);
		const flagged = {
			...recurringLine,
			entryFacts: withFacts("typed-locked", { neededNote: true }).entryFacts,
		};
		expect(form("typed-locked", flagged).envelope.editable).toBe(true);
		// A bank line the recurring item was matched to may still be labelled.
		const bankRecurring = {
			...recurringLine,
			entryFacts: withFacts("typed-locked", { source: "bank" }).entryFacts,
		};
		expect(form("typed-locked", bankRecurring).envelope.editable).toBe(true);
	});

	it("keeps it closed on a typed money movement", () => {
		const s = withFacts("typed-locked", { movement: true });
		expect(form("typed-locked", s).envelope.editable).toBe(false);
		expect(
			refused(privateCheck(s, { entryId: "typed-locked", private: false, envelopeId: "shopping" }, now)),
		).toBe(ENVELOPE_LOCKED);
	});

	it("keeps it closed on a money movement, which never draws on an envelope", () => {
		expect(form("transfer").envelope.editable).toBe(false);
		expect(
			refused(ledgerPrivateCheck(snapshot, { entryId: "transfer", private: false, envelopeId: "shopping" })),
		).toBe(ENVELOPE_LOCKED);
		// Even once flagged as one that needed filling in.
		expect(
			ledgerEditForm(withFacts("transfer", { neededNote: true }), "transfer", now)?.envelope.editable,
		).toBe(false);
	});

	it("keeps it closed on money in and on a split", () => {
		expect(form("locked-in").envelope).toMatchObject({ editable: false, hint: "Income has no envelope." });
		expect(form("locked-split").envelope).toMatchObject({ editable: false, hint: SPLIT_HINT });
	});

	it("keeps it open after it was filled in here, like a note that needed one", () => {
		const s = withFacts("labelled", { neededNote: true });
		expect(ledgerEditForm(s, "labelled", now)?.envelope.editable).toBe(true);
	});

	it("keeps it closed on an open entry's own rules, not the locked one", () => {
		expect(form("planned").envelope.editable).toBe(true);
		expect(form("planned").envelope.hint).toBeUndefined();
	});

	it("puts a picked envelope on a locked line with none, and changes nothing else", () => {
		const plan = saved(
			ledgerPrivateCheck(snapshot, { entryId: "locked", private: false, envelopeId: "groceries" }),
		);
		expect(plan.write).toEqual({
			entryId: "locked",
			date: "2026-12-01",
			amountCents: -11_240,
			note: "Grocer",
			status: "posted",
			parts: [{ envelopeId: "groceries", cents: 11_240 }],
			confirmed: true,
			unlocked: false,
			neededNote: true,
		});
		expect(plan.confirmation).toBe("Saved. Grocer, in Groceries.");
		expect(plan.undone).toBe("Undone. Grocer is back as it was.");
	});

	it("does the envelope with the note and Private in one save", () => {
		const plan = saved(
			ledgerPrivateCheck(snapshot, {
				entryId: "venmo",
				private: true,
				note: "Venmo - lunch",
				envelopeId: "shopping",
			}),
		);
		expect(plan.write).toMatchObject({
			note: "Venmo - lunch",
			privateBy: "gomez",
			parts: [{ envelopeId: "shopping", cents: 1_800 }],
		});
		expect(plan.confirmation).toBe("Saved. Venmo - lunch, private, in Shopping. It no longer needs a note.");
	});

	it("leaves the parts alone when the envelope is the one it has or is not sent", () => {
		const same = saved(
			ledgerPrivateCheck(snapshot, { entryId: "labelled", private: true, envelopeId: "groceries" }),
		);
		expect(same.write.parts).toEqual([{ envelopeId: "groceries", cents: 700 }]);
		expect(same.write.neededNote).toBe(false);
		expect(same.confirmation).toBe("Saved. Corner Shop, private.");
		const none = saved(ledgerPrivateCheck(snapshot, { entryId: "locked", private: true }));
		expect(none.write.parts).toEqual([]);
		expect(none.write.neededNote).toBe(false);
	});

	it("refuses an envelope that is not on the list, and 'no envelope' once one is set", () => {
		const unknown = ledgerPrivateCheck(snapshot, { entryId: "locked", private: false, envelopeId: "nope" });
		expect(fields(unknown).problems).toEqual([{ field: "envelope", message: ENVELOPE_NOT_AVAILABLE }]);
		const open = withFacts("labelled", { neededNote: true });
		const cleared = privateCheck(open, { entryId: "labelled", private: false, envelopeId: "" }, now);
		expect(fields(cleared).problems).toEqual([{ field: "envelope", message: ENVELOPE_NOT_AVAILABLE }]);
		const moved = privateCheck(open, { entryId: "labelled", private: false, envelopeId: "shopping" }, now);
		expect(saved(moved).write.parts).toEqual([{ envelopeId: "shopping", cents: 700 }]);
	});

	it("refuses to change an envelope that is closed: one it has, money in, a split", () => {
		for (const id of ["labelled", "locked-in", "locked-split"]) {
			expect(
				refused(ledgerPrivateCheck(snapshot, { entryId: id, private: false, envelopeId: "shopping" })),
			).toBe(ENVELOPE_LOCKED);
		}
	});

	it("refuses an envelope on an entry that is not locked (the edit form saves it)", () => {
		expect(
			refused(ledgerPrivateCheck(snapshot, { entryId: "planned", private: false, envelopeId: "shopping" })),
		).toBe("Use Save changes on the edit form to change the envelope.");
	});

	it("refuses the whole save when the envelope is refused: nothing is half done", () => {
		const result = ledgerPrivateCheck(snapshot, {
			entryId: "labelled",
			private: true,
			envelopeId: "shopping",
		});
		expect(result.ok).toBe(false);
	});
});

describe("a locked line with no name", () => {
	useMemberRules();
	const nameless = (id: string) => withNote(id, "");

	it("opens the note and the envelope on a typed money-out line, with the hint for an empty note", () => {
		const f = form("typed-locked", nameless("typed-locked"));
		expect(f.mode).toBe("locked");
		expect(f.note.editable).toBe(true);
		expect(f.envelope.editable).toBe(true);
		expect(f.amount.editable).toBe(false);
		expect(f.day.editable).toBe(false);
		expect(f.status.editable).toBe(false);
		expect(f.banner?.text).toContain("The note stays open because it needed one");
	});

	it("opens the note, not the envelope, on money in", () => {
		const f = form("locked-in", nameless("locked-in"));
		expect(f.note.editable).toBe(true);
		expect(f.envelope).toMatchObject({ editable: false, hint: "Income has no envelope." });
	});

	it("opens the note on a bank line and on a money movement with none", () => {
		expect(form("plain", nameless("plain")).note.editable).toBe(true);
		expect(form("transfer", nameless("transfer")).note.editable).toBe(true);
		expect(form("transfer", nameless("transfer")).envelope.editable).toBe(false);
	});

	it("treats a note of only spaces as none", () => {
		expect(form("plain", withNote("plain", "   ")).note.editable).toBe(true);
	});

	it("keeps the note closed on a locked line that has a name", () => {
		expect(form("typed-locked").note.editable).toBe(false);
	});

	it("saves a name and an envelope on a typed line, and keeps them open to fix again", () => {
		const s = nameless("typed-locked");
		const plan = saved(
			privateCheck(
				s,
				{ entryId: "typed-locked", private: false, note: " Gloom Coffee ", envelopeId: "shopping" },
				now,
			),
		);
		expect(plan.write).toMatchObject({
			note: "Gloom Coffee",
			parts: [{ envelopeId: "shopping", cents: 600 }],
			confirmed: true,
			unlocked: false,
			status: "posted",
			neededNote: true,
		});
		expect(plan.confirmation).toBe("Saved. Gloom Coffee, in Shopping.");
	});

	it("saves a name on money in, and keeps it open to fix again", () => {
		const plan = saved(
			privateCheck(nameless("locked-in"), { entryId: "locked-in", private: false, note: "Gift card" }, now),
		);
		expect(plan.write).toMatchObject({ note: "Gift card", amountCents: 5_000, neededNote: true });
		expect(plan.confirmation).toBe("Saved. Gift card.");
	});

	it("lets the envelope be given while the note stays empty, and refuses a #tag change", () => {
		const s = nameless("typed-locked");
		const only = saved(
			privateCheck(s, { entryId: "typed-locked", private: false, note: "", envelopeId: "shopping" }, now),
		);
		expect(only.write).toMatchObject({ note: "", parts: [{ envelopeId: "shopping", cents: 600 }] });
		expect(
			fields(privateCheck(s, { entryId: "typed-locked", private: false, note: "Lunch #xmas" }, now)).problems,
		).toEqual([
			{ field: "note", message: "A locked transaction's #tags can't change. Keep the tags as they are." },
		]);
	});

	it("does not mark an open entry with an empty note as one that needed filling in", () => {
		const s = withNote("hand", "");
		const plan = saved(privateCheck(s, { entryId: "hand", private: true }, now));
		expect(plan.write.neededNote).toBe(false);
	});

	it("keeps the note closed on someone else's Private line", () => {
		const s = withNote("hidden", "");
		expect(form("hidden", s).mode).toBe("withheld");
		expect(refused(privateCheck(s, { entryId: "hidden", private: true, note: "Gift" }, now))).toContain(
			"Private",
		);
	});
});

describe("Private (and the note) on a locked entry", () => {
	useMemberRules();
	it("ticks Private on a locked entry and changes nothing else", () => {
		const plan = saved(ledgerPrivateCheck(snapshot, { entryId: "locked", private: true }));
		expect(plan.write).toEqual({
			entryId: "locked",
			date: "2026-12-01",
			amountCents: -11_240,
			note: "Grocer",
			status: "posted",
			parts: [],
			confirmed: true,
			unlocked: false,
			privateBy: "gomez",
			neededNote: false,
		});
		expect(plan.confirmation).toBe("Saved. Grocer, private.");
		expect(plan.undone).toBe("Undone. Grocer is back as it was.");
		expect(plan.undoName).toBe("Undo saving Grocer");
	});

	it("unticks it for the person who ticked it", () => {
		const s = ledgerOf({
			entries: [row("t", "2026-12-01", -100, { status: "posted", note: "T" })],
			facts: [bank("t", { confirmed: true, privateBy: "gomez" })],
		});
		const plan = saved(ledgerPrivateCheck(s, { entryId: "t", private: false }));
		expect(plan.write.privateBy).toBeUndefined();
		expect(plan.confirmation).toBe("Saved. T.");
	});

	it("refuses another person's untick or tick", () => {
		expect(refused(ledgerPrivateCheck(snapshot, { entryId: "hers", private: false }))).toBe(
			"That one is Private. Only Morticia can change it.",
		);
	});

	it("fills in a note that was needed, and then it no longer needs one", () => {
		const plan = saved(
			ledgerPrivateCheck(snapshot, { entryId: "venmo", private: false, note: "  Venmo - dinner " }),
		);
		expect(plan.write.note).toBe("Venmo - dinner");
		expect(plan.write.neededNote).toBe(true);
		expect(plan.confirmation).toBe("Saved. Venmo - dinner. It no longer needs a note.");
	});

	it("lets a filled-in note be fixed again", () => {
		const plan = saved(
			ledgerPrivateCheck(snapshot, { entryId: "filled", private: false, note: "Venmo - lunch" }),
		);
		expect(plan.write.note).toBe("Venmo - lunch");
		expect(plan.confirmation).toBe("Saved. Venmo - lunch.");
	});

	it("says no to a note that still says nothing, a blank one and one that is too long", () => {
		const bare = fields(
			ledgerPrivateCheck(snapshot, { entryId: "venmo", private: false, note: "Venmo payment" }),
		);
		expect(bare.problems).toEqual([
			{
				field: "note",
				message: 'That still doesn\'t say what it was. Add a few words, like "Venmo - dinner".',
			},
		]);
		expect(bare.firstField).toBe("note");
		expect(bare.summary).toBe("Nothing was saved. Fix the 1 marked field and try again.");
		expect(
			fields(ledgerPrivateCheck(snapshot, { entryId: "venmo", private: false, note: "   " })).problems.at(0)
				?.message,
		).toBe("Add a short note first, so you know what it was.");
		expect(
			fields(
				ledgerPrivateCheck(snapshot, { entryId: "venmo", private: false, note: `Venmo ${"x".repeat(100)}` }),
			).problems.at(0)?.message,
		).toBe("Keep the note under 100 characters.");
		expect(
			saved(
				ledgerPrivateCheck(snapshot, { entryId: "venmo", private: false, note: `Venmo ${"x".repeat(94)}` }),
			).write.note.length,
		).toBe(100);
	});

	it("doesn't ask for a new note when the note is left as it is", () => {
		const plan = saved(ledgerPrivateCheck(snapshot, { entryId: "venmo", private: true, note: "Venmo" }));
		expect(plan.write.note).toBe("Venmo");
		expect(plan.write.neededNote).toBe(true);
		expect(plan.write.privateBy).toBe("gomez");
		expect(plan.confirmation).toBe("Saved. Venmo, private.");
	});

	it("refuses a note on a locked entry that didn't need one", () => {
		expect(refused(ledgerPrivateCheck(snapshot, { entryId: "plain", private: false, note: "Chemist" }))).toBe(
			"The note can't change on a locked transaction, because it didn't need one.",
		);
		// The same note (as it is) is fine.
		expect(
			saved(ledgerPrivateCheck(snapshot, { entryId: "plain", private: true, note: "Pharmacy" })).write.note,
		).toBe("Pharmacy");
	});

	it("sends an open entry's note to the edit form", () => {
		expect(refused(ledgerPrivateCheck(snapshot, { entryId: "planned", private: false, note: "x" }))).toBe(
			"Use Save changes on the edit form to change the note.",
		);
		expect(saved(ledgerPrivateCheck(snapshot, { entryId: "planned", private: true })).write.privateBy).toBe(
			"gomez",
		);
	});

	it("keeps a locked note's #tags as they are", () => {
		const s = ledgerOf({
			entries: [row("t", "2026-12-01", -100, { status: "posted", note: "Venmo #groceries" })],
			facts: [bank("t", { confirmed: true })],
			envelopes: [groceries],
		});
		const keep = saved(
			ledgerPrivateCheck(s, { entryId: "t", private: false, note: "Venmo - milk #groceries" }),
		);
		expect(keep.write.note).toBe("Venmo - milk #groceries");
		expect(
			fields(
				ledgerPrivateCheck(s, { entryId: "t", private: false, note: "Venmo - milk #shopping" }),
			).problems.at(0)?.message,
		).toBe("A locked transaction's #tags can't change. Keep the tags as they are.");
		expect(
			fields(ledgerPrivateCheck(s, { entryId: "t", private: false, note: "Venmo - milk" })).problems.at(0)
				?.field,
		).toBe("note");
	});

	it("says an entry isn't there", () => {
		expect(refused(ledgerPrivateCheck(snapshot, { entryId: "nope", private: true }))).toBe(NOT_THERE);
	});
});

describe("removing", () => {
	it("plans the removal of a Planned or Charged transaction", () => {
		const plan = ledgerRemoveCheck(snapshot, "planned");
		expect(plan).toEqual({
			ok: true,
			plan: {
				entryId: "planned",
				confirmation: "Removed. Raven Eats is out of the balance. It is deleted for good.",
				undoName: "Undo removing Raven Eats",
				undone: "Undone. Raven Eats is back.",
			},
		});
		expect(ledgerRemoveCheck(snapshot, "charged").ok).toBe(true);
		expect(ledgerRemoveCheck(snapshot, "income").ok).toBe(true);
	});

	it("refuses a Pending or Posted one, telling the person to set it back to Charged", () => {
		expect(ledgerRemoveCheck(snapshot, "pending").ok).toBe(true);
		expect(ledgerRemoveCheck(snapshot, "hand")).toEqual({ ok: false, message: REMOVE_NOT_OFFERED });
		expect(REMOVE_NOT_OFFERED).toBe(
			"Posted transactions can't be removed. To remove one, set it back to Charged first.",
		);
	});

	it("never removes a bank-confirmed Posted one", () => {
		expect(ledgerRemoveCheck(snapshot, "locked")).toEqual({ ok: false, message: REMOVE_LOCKED });
	});

	it("never removes another person's Private one", () => {
		expect(ledgerRemoveCheck(snapshot, "hers")).toEqual({
			ok: false,
			message: "That one is Private. Only Morticia can change it.",
		});
		expect(ledgerRemoveCheck(asMorticia, "hers").ok).toBe(true);
	});

	it("says an entry isn't there", () => {
		expect(ledgerRemoveCheck(snapshot, "nope")).toEqual({ ok: false, message: NOT_THERE });
	});
});

describe("applying a write and putting it back", () => {
	it("applies a write to the entry and its facts, and Undo is the state as it was", () => {
		const before = ledgerEntryState(snapshot, "planned");
		if (before === undefined) throw new Error("no state");
		const plan = saved(
			ledgerEditCheck(snapshot, edit("planned", { amountText: "50", private: true, status: "pending" }), now),
		);
		const after = applyLedgerWrite(before, plan.write);
		expect(after.entry).toMatchObject({
			id: "planned",
			amountCents: -5_000,
			status: "pending",
			parts: [{ envelopeId: "groceries", cents: 5_000 }],
		});
		expect(after.facts).toMatchObject({ entryId: "planned", privateBy: "gomez", confirmed: false });
		// The state before is untouched (plain values), so Undo can put it back as it was.
		expect(before.entry.amountCents).toBe(-4_500);
		expect(before.facts.privateBy).toBeUndefined();
	});

	it("drops a Private tick that was cleared and keeps one that stays", () => {
		const before = ledgerEntryState(snapshot, "mine");
		if (before === undefined) throw new Error("no state");
		const cleared = applyLedgerWrite(
			before,
			saved(ledgerEditCheck(snapshot, edit("mine", { private: false }), now)).write,
		);
		expect("privateBy" in cleared.facts).toBe(false);
		const kept = applyLedgerWrite(before, saved(ledgerEditCheck(snapshot, edit("mine"), now)).write);
		expect(kept.facts.privateBy).toBe("gomez");
	});

	it("records that a note was needed", () => {
		const before = ledgerEntryState(snapshot, "venmo");
		if (before === undefined) throw new Error("no state");
		const after = applyLedgerWrite(
			before,
			saved(ledgerPrivateCheck(snapshot, { entryId: "venmo", private: false, note: "Venmo - dinner" })).write,
		);
		expect(after.facts).toMatchObject({ neededNote: true, confirmed: true });
		const plain = applyLedgerWrite(
			ledgerEntryState(snapshot, "planned") ?? before,
			saved(ledgerEditCheck(snapshot, edit("planned"), now)).write,
		);
		expect("neededNote" in plain.facts).toBe(false);
	});

	it("keeps what a write doesn't touch: the amount the bank changed, the owner and who made it", () => {
		const before = ledgerEntryState(snapshot, "planned");
		if (before === undefined) throw new Error("no state");
		const write = saved(ledgerEditCheck(snapshot, edit("planned"), now)).write;
		const kept = applyLedgerWrite(
			{ ...before, facts: { ...before.facts, previousAmountCents: -4_000, ownerId: "morticia" } },
			write,
		);
		expect(kept.facts).toMatchObject({
			previousAmountCents: -4_000,
			ownerId: "morticia",
			createdBy: "gomez",
		});
		// Nothing is invented when there was nothing: no keys at all, not undefined ones.
		const bare = applyLedgerWrite({ ...before, facts: bank("planned") }, write);
		expect(Object.keys(bare.facts).sort()).toEqual(["confirmed", "entryId", "source"]);
	});

	it("has no state for an entry that isn't there", () => {
		expect(ledgerEntryState(snapshot, "nope")).toBeUndefined();
	});
});

describe("the audit notes", () => {
	it("say what kind of change and nothing about what it held", () => {
		expect(Object.values(LEDGER_AUDIT_NOTES).every((n) => !/\d|\$/.test(n))).toBe(true);
		expect(LEDGER_AUDIT_NOTES.remove).toBe("Deleted on the Lynx Ledger.");
	});
});

describe("the page reads the same entry the form does", () => {
	it("a day-locked entry is read-only and the form says so", () => {
		expect(form("locked").mode).toBe("locked");
	});
});

// ---------------------------------------------------------------------------------------------------------------
// MR-140: unlock and lock again

const unlockedOf = (id: string, s: LedgerSnapshot = snapshot): LedgerSnapshot => ({
	...s,
	entryFacts: s.entryFacts.map((f) => (f.entryId === id ? { ...f, confirmed: false, unlocked: true } : f)),
});
const lockOk = (r: ReturnType<typeof ledgerUnlockCheck>) => {
	if (!r.ok) throw new Error(`expected a plan: ${r.message}`);
	return r.plan;
};
const lockMessage = (r: ReturnType<typeof ledgerUnlockCheck>) => {
	if (r.ok) throw new Error("expected a refusal");
	return r.message;
};

describe("the lock banner names who can unlock", () => {
	it("tells the admin the button is there, and a Member the admin's own name", () => {
		expect(form("locked").banner?.text).toContain(
			" Unlock it with the button below only to change its amount or day. Private is always available.",
		);
		expect(form("locked", asMorticia).banner?.text).toContain(
			" Only Gomez can unlock it. Private is always available.",
		);
	});

	it("takes the name from the people the page has, never from code", () => {
		const renamed: LedgerSnapshot = {
			...asMorticia,
			people: asMorticia.people.map((p) => (p.role === "admin" ? { ...p, name: "  Fester  " } : p)),
		};
		expect(form("locked", renamed).banner?.text).toContain("Only Fester can unlock it.");
	});

	it("says 'the admin' when the snapshot names none", () => {
		const nobody: LedgerSnapshot = {
			...asMorticia,
			people: asMorticia.people.map((p) => ({ ...p, role: "member" as const })),
		};
		expect(lockMessage(ledgerUnlockCheck(nobody, "locked"))).toBe("Only the admin can do that.");
	});
});

describe("the admin's lock controls on the form", () => {
	it("offers Unlock this line on a locked line, with the question, what changes and both buttons", () => {
		const lock = form("locked").lock;
		expect(lock).toEqual({
			kind: "unlock",
			label: "Unlock this line",
			question: UNLOCK_QUESTION,
			consequence:
				"Grocer, −$112.40, opens for editing: its note, envelope, status and Private. Its amount and day stay the bank's, and the day stops counting as posted and locked. The next bank check locks it again if it still sees this line; an older line stays unlocked until you lock it again here. The audit log records who unlocked it.",
			yesLabel: UNLOCK_YES,
			noLabel: UNLOCK_NO,
		});
		expect(UNLOCK_QUESTION).toBe("Unlock this line?");
	});

	it("offers nothing to a Member, on a locked line or an unlocked one", () => {
		expect(form("locked", asMorticia).lock).toBeUndefined();
		expect(form("locked", unlockedOf("locked", asMorticia)).lock).toBeUndefined();
	});

	it("offers nothing on an open line, or on someone else's Private one", () => {
		expect(form("charged").lock).toBeUndefined();
		expect(form("hand").lock).toBeUndefined();
		expect(form("hidden").mode).toBe("withheld");
		expect(form("hidden").lock).toBeUndefined();
	});

	it("offers Lock it again on an unlocked line, with the note about saving first", () => {
		expect(form("locked", unlockedOf("locked")).lock).toEqual({
			kind: "relock",
			label: "Lock it again",
			hint: RELOCK_HINT,
		});
	});
});

describe("an unlocked line's form", () => {
	const f = form("locked", unlockedOf("locked"));

	it("is open like any other, with a banner that says it is the bank's still", () => {
		expect(f.mode).toBe("open");
		expect(f.title).toBe("Edit transaction: Grocer");
		expect(f.facts).toEqual([]);
		expect(f.banner).toEqual({
			icon: "unlock",
			lead: "Unlocked.",
			text: "The bank confirmed this line, then the admin unlocked it. It is still the bank's line, so its amount and day stay. The next bank check locks it again if it still sees this line; an older one stays unlocked until it is locked again here. Lock it again below puts the lock back now.",
		});
		expect(form("locked", unlockedOf("locked", asMorticia)).banner?.text).not.toContain("below");
	});

	it("opens the note, envelope, status and Private, and keeps the amount and the day", () => {
		expect([f.note.editable, f.envelope.editable, f.status.editable, f.private !== undefined]).toEqual([
			true,
			true,
			true,
			true,
		]);
		expect([f.amount.editable, f.day.editable]).toEqual([false, false]);
		expect(f.amount.hint).toBe(UNLOCKED_AMOUNT_HINT);
		expect(f.day.hint).toBe(UNLOCKED_DAY_HINT);
		expect(f.status.hint).toBe(UNLOCKED_STATUS_HINT);
	});

	it("keeps a typed line's amount too, and has no Remove (it is Posted)", () => {
		const typedLine = form("typed-locked", unlockedOf("typed-locked"));
		expect(typedLine.amount.editable).toBe(false);
		expect(typedLine.remove.available).toBe(false);
	});
});

describe("saving an unlocked line", () => {
	const snap = unlockedOf("locked");
	const request = (extra: Partial<LedgerEditRequest> = {}): LedgerEditRequest => edit("locked", { ...extra });

	it("saves a new note and envelope, keeps it unlocked, and says when it locks again", () => {
		const plan = saved(
			ledgerEditCheck(snap, request({ note: "Grocer - party", envelopeId: "groceries" }), now),
		);
		expect(plan.write).toMatchObject({
			entryId: "locked",
			note: "Grocer - party",
			amountCents: -11_240,
			date: "2026-12-01",
			status: "posted",
			confirmed: false,
			unlocked: true,
			parts: [{ envelopeId: "groceries", cents: 11_240 }],
		});
		expect(plan.confirmation).toBe(
			"Saved. Grocer - party, −$112.40, Posted. It stays unlocked until a bank check sees it again, or until it is locked again.",
		);
	});

	it("an old line (past the days an add reaches back) still saves a note: its own day, kept, isn't held to the range", () => {
		const old = {
			...snap,
			ledger: {
				...snap.ledger,
				entries: snap.ledger.entries.map((e) =>
					e.id === "locked" ? { ...e, date: parseIsoDate("2026-09-01") } : e,
				),
			},
		};
		const plan = saved(ledgerEditCheck(old, request({ date: "2026-09-01", note: "Grocer - late" }), now));
		expect(plan.write).toMatchObject({ note: "Grocer - late", date: "2026-09-01", unlocked: true });
		// Another old day is still refused as too far back; only the line's own is kept.
		const other = fields(ledgerEditCheck(old, request({ date: "2026-09-02" }), now));
		expect(other.problems).toEqual([{ field: "day", message: UNLOCKED_DAY_REFUSED }]);
	});

	it("ignores an amount typed over the bank's", () => {
		const plan = saved(ledgerEditCheck(snap, request({ amountText: "1.00" }), now));
		expect(plan.write.amountCents).toBe(-11_240);
	});

	it("ignores an amount typed over a typed line's too, once it is unlocked (it is still the bank's amount)", () => {
		const typed = unlockedOf("typed-locked");
		const plan = saved(ledgerEditCheck(typed, edit("typed-locked", { amountText: "1.00" }), now));
		expect(plan.write.amountCents).toBe(
			typed.ledger.entries.find((e) => e.id === "typed-locked")?.amountCents,
		);
		expect(plan.write.unlocked).toBe(true);
	});

	it("refuses another day on the day field, in words", () => {
		const problems = fields(ledgerEditCheck(snap, request({ date: "2026-12-02" }), now));
		expect(problems.firstField).toBe("day");
		expect(problems.problems).toEqual([{ field: "day", message: UNLOCKED_DAY_REFUSED }]);
	});

	it("setting the status to Charged ends the unlock: it is a typed Charged line, with no mark", () => {
		const plan = saved(ledgerEditCheck(snap, request({ status: "charged" }), now));
		expect(plan.write).toMatchObject({ status: "charged", confirmed: false, unlocked: false });
		const after = applyLedgerWrite(ledgerEntryState(snap, "locked") ?? fail(), plan.write);
		expect(after.facts.unlocked).toBeUndefined();
	});

	it("a Private tick keeps it unlocked", () => {
		const plan = saved(ledgerEditCheck(snap, request({ private: true }), now));
		expect(plan.write.unlocked).toBe(true);
		expect(plan.write.privateBy).toBe("gomez");
	});

	it("the Private check on an unlocked line keeps the lock state as it is", () => {
		const plan = saved(ledgerPrivateCheck(snap, { entryId: "locked", private: true }));
		expect(plan.write).toMatchObject({ confirmed: false, unlocked: true });
	});

	it("a drag can't move it (nothing to pick up) and a keyed move is refused with the day's reason", () => {
		const moved = ledgerEditCheck(snap, request({ date: "2026-12-03" }), now);
		expect(moved.ok).toBe(false);
	});
});

const fail = (): never => {
	throw new Error("no state");
};

describe("ledgerUnlockCheck", () => {
	it("plans the unlock of a locked line: only the lock changes", () => {
		const plan = lockOk(ledgerUnlockCheck(snapshot, "locked"));
		expect(plan.kind).toBe("unlock");
		expect(plan.write).toEqual({
			entryId: "locked",
			date: "2026-12-01",
			amountCents: -11_240,
			note: "Grocer",
			status: "posted",
			parts: [],
			confirmed: false,
			unlocked: true,
			neededNote: false,
		});
		expect(plan.confirmation).toBe(
			"Unlocked. Grocer, −$112.40 is open to edit. Its amount and day stay the bank's. A bank check locks it again if it still sees this line; an older line stays open until you lock it again.",
		);
	});

	it("keeps Private, the envelope and what needed a note", () => {
		const own: LedgerSnapshot = withFacts("filled", { privateBy: "gomez" });
		const plan = lockOk(ledgerUnlockCheck(own, "filled"));
		expect(plan.write).toMatchObject({ neededNote: true, privateBy: "gomez", note: "Venmo - dinner" });
		const labelled = lockOk(ledgerUnlockCheck(snapshot, "labelled"));
		expect(labelled.write.parts).toEqual([{ envelopeId: "groceries", cents: 700 }]);
	});

	it("is for the admin only, and names the admin to anyone else", () => {
		expect(lockMessage(ledgerUnlockCheck(asMorticia, "locked"))).toBe(onlyAdminWords("Gomez"));
		expect(onlyAdminWords("Gomez")).toBe("Only Gomez can do that.");
	});

	it("refuses a line that isn't locked, one that is unlocked already, and one that isn't there", () => {
		expect(lockMessage(ledgerUnlockCheck(snapshot, "hand"))).toBe(NOT_LOCKED);
		expect(lockMessage(ledgerUnlockCheck(snapshot, "charged"))).toBe(NOT_LOCKED);
		expect(lockMessage(ledgerUnlockCheck(unlockedOf("locked"), "locked"))).toBe(ALREADY_UNLOCKED);
		expect(lockMessage(ledgerUnlockCheck(snapshot, "nope"))).toBe(NOT_THERE);
	});

	it("refuses someone else's Private line, in the words everything else uses", () => {
		expect(lockMessage(ledgerUnlockCheck(snapshot, "hidden"))).toBe(
			"That one is Private. Only Morticia can change it.",
		);
	});
});

describe("ledgerRelockCheck", () => {
	const unlockedSnap = unlockedOf("locked");

	it("plans the lock again of an unlocked line: confirmed, no mark, nothing else changed", () => {
		const plan = lockOk(ledgerRelockCheck(unlockedSnap, "locked"));
		expect(plan.kind).toBe("relock");
		expect(plan.write).toMatchObject({
			entryId: "locked",
			amountCents: -11_240,
			date: "2026-12-01",
			status: "posted",
			confirmed: true,
			unlocked: false,
		});
		expect(plan.confirmation).toBe("Locked again. Grocer, −$112.40 is the bank's and fixed once more.");
		const after = applyLedgerWrite(ledgerEntryState(unlockedSnap, "locked") ?? fail(), plan.write);
		expect(after.facts.confirmed).toBe(true);
		expect(after.facts.unlocked).toBeUndefined();
	});

	it("is for the admin only", () => {
		expect(lockMessage(ledgerRelockCheck(unlockedOf("locked", asMorticia), "locked"))).toBe(
			onlyAdminWords("Gomez"),
		);
	});

	it("refuses a line that was never unlocked: only the bank confirms a line", () => {
		expect(lockMessage(ledgerRelockCheck(snapshot, "locked"))).toBe(NOT_UNLOCKED);
		expect(lockMessage(ledgerRelockCheck(snapshot, "hand"))).toBe(NOT_UNLOCKED);
		expect(lockMessage(ledgerRelockCheck(snapshot, "nope"))).toBe(NOT_THERE);
	});

	it("refuses a line the admin unlocked and then moved off Posted", () => {
		const moved: LedgerSnapshot = {
			...unlockedSnap,
			ledger: {
				...unlockedSnap.ledger,
				entries: unlockedSnap.ledger.entries.map((e) =>
					e.id === "locked" ? { ...e, status: "charged" as const } : e,
				),
			},
		};
		expect(lockMessage(ledgerRelockCheck(moved, "locked"))).toBe(NOT_UNLOCKED);
	});
});

describe("unlocking changes how the line reads", () => {
	it("the lock mark goes and the line reads Unlocked, not Awaiting the bank", () => {
		const view = ledgerView(unlockedOf("locked"), now, d("2026-12-01"));
		const all = view.columns.flatMap((day) => day.entries);
		const found = all.find((e) => e.id === "locked");
		expect(found).toMatchObject({ lock: false, unlocked: true, awaitingBank: false });
		const hand = all.find((e) => e.id === "hand");
		expect(hand).toMatchObject({ unlocked: false, awaitingBank: true });
	});
});

// ---------------------------------------------------------------------------------------------------------------
// MR-141: the admin fixes a locked line's envelope and note directly

const custom = (
	id: string,
	name: string,
	start: string,
	end: string,
	extra: Partial<Envelope> = {},
): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "custom", start: d(start), end: d(end), cents: 30_000 },
	private: false,
	createdBy: "gomez",
	builtIn: false,
	...extra,
});
// Closed on Dec 2 but not archived yet (its week runs to Mon Dec 7); Halloween's week ended long ago (archived); the last one
// starts after the lines below.
const xmas = custom("xmas", "Christmas", "2026-11-20", "2026-12-31", { closedOn: d("2026-12-02") });
const halloween = custom("halloween", "Halloween", "2026-10-01", "2026-11-02", { closedOn: d("2026-11-02") });
const laterFund = custom("later-fund", "Later fund", "2026-12-10", "2026-12-31");
const mixed: LedgerSnapshot = {
	...snapshot,
	tagVocabulary: {
		...snapshot.tagVocabulary,
		envelopes: [...snapshot.tagVocabulary.envelopes, { tag: "xmas", envelopeId: "xmas" }],
	},
	ledger: { ...snapshot.ledger, envelopes: [groceries, shopping, xmas, halloween, laterFund] },
};
const fix = (id: string, extra: Partial<LedgerPrivateRequest> = {}, s: LedgerSnapshot = mixed) =>
	ledgerEditPrivate(s, { entryId: id, private: false, ...extra });
const ledgerEditPrivate = (s: LedgerSnapshot, request: LedgerPrivateRequest): LedgerEditResult =>
	privateCheck(s, request, now);

describe("the admin's form on a locked line (MR-141)", () => {
	it("opens the envelope and the note even on a line that has both, and keeps the amount, day and status the bank's", () => {
		const f = form("labelled", mixed);
		expect(f.mode).toBe("locked");
		expect([
			f.amount.editable,
			f.note.editable,
			f.day.editable,
			f.envelope.editable,
			f.status.editable,
		]).toEqual([false, true, false, true, false]);
		expect(f.saveLabel).toBe("Save");
		expect(f.envelope.hint).toBe(
			"Lists the envelopes that covered this day. Changing it only relabels the spending: no balance or day changes.",
		);
		expect(f.note.hint).toBe(
			"Fix the words if they are wrong. A #tag in the note has to agree with the envelope. Tags with amounts split the charge: #bfund #xmas:30.",
		);
		expect(f.banner?.text).toBe(
			"The bank confirmed it as posted, so its amount, day and status can't change and it can't be removed. You can still fix its envelope and note here and press Save: that only relabels the spending, so no balance, day or lock changes. Unlock it with the button below only to change its amount or day. Private is always available.",
		);
		expect(f.lock).toMatchObject({ kind: "unlock" });
	});

	it("says the note is open and the envelope is not, on a line that takes no envelope", () => {
		for (const id of ["transfer", "locked-in", "locked-split"]) {
			const f = form(id, mixed);
			expect(f.note.editable).toBe(true);
			expect(f.envelope.editable).toBe(false);
			expect(f.banner?.text).toContain("You can still fix its note here and press Save");
			expect(f.banner?.text).not.toContain("envelope and note");
		}
	});

	it("keeps a typed recurring line's envelope closed unless it was flagged, as for a member", () => {
		const recurringLine: LedgerSnapshot = {
			...mixed,
			ledger: {
				...mixed.ledger,
				entries: mixed.ledger.entries.map((e) =>
					e.id === "typed-locked" ? { ...e, recurring: { itemId: "ins", scheduled: d("2026-11-29") } } : e,
				),
			},
		};
		expect(form("typed-locked", recurringLine).envelope.editable).toBe(false);
	});

	it("lists the envelopes that covered the line's own day: closed ones too, archived and not-yet-started ones not", () => {
		const labels = (id: string) => form(id, mixed).envelope.options.map((o) => o.label);
		// Nov 30 (a locked line): Christmas started Nov 20 and is closed but not archived; Halloween is archived; the last has not started.
		expect(labels("plain")).toEqual(["No envelope", "Groceries", "Shopping", "Christmas"]);
		expect(form("plain", mixed).envelope.options.map((o) => o.value)).toEqual([
			"",
			"groceries",
			"shopping",
			"xmas",
		]);
		// An open line is offered today's open envelopes, as before.
		expect(form("planned", mixed).envelope.options.map((o) => o.label)).toEqual([
			"No envelope",
			"Groceries",
			"Shopping",
			"Later fund",
		]);
	});

	it("keeps the line's own envelope on the list when it is one no list offers any more", () => {
		const archivedLine: LedgerSnapshot = {
			...mixed,
			ledger: {
				...mixed.ledger,
				entries: mixed.ledger.entries.map((e) =>
					e.id === "labelled" ? { ...e, parts: [{ envelopeId: "halloween", cents: 700 }] } : e,
				),
			},
		};
		expect(form("labelled", archivedLine).envelope.options.map((o) => o.value)).toContain("halloween");
	});

	it("gives a member none of it: the envelope stays closed once it has one and the note when it had a name", () => {
		asMember = true;
		try {
			const f = form("labelled", mixed);
			expect([f.note.editable, f.envelope.editable]).toEqual([false, false]);
			expect(f.banner?.text).toContain("Only Morticia can unlock it.");
			expect(refused(fix("labelled", { envelopeId: "shopping" }))).toBe(ENVELOPE_LOCKED);
		} finally {
			asMember = false;
		}
	});
});

describe("the admin saves a locked line's envelope and note (MR-141)", () => {
	it("changes only the envelope: the parts follow, the amount, day, status and lock are kept", () => {
		const plan = saved(fix("labelled", { envelopeId: "xmas" }));
		expect(plan.write).toEqual({
			entryId: "labelled",
			date: "2026-11-29",
			amountCents: -700,
			note: "Corner Shop",
			status: "posted",
			parts: [{ envelopeId: "xmas", cents: 700 }],
			confirmed: true,
			unlocked: false,
			neededNote: false,
		});
		expect(plan.confirmation).toBe("Saved. Corner Shop, in Christmas.");
		expect(plan.undone).toBe("Undone. Corner Shop is back as it was.");
	});

	it("changes only the note, and the line stays one a member cannot touch", () => {
		const plan = saved(fix("plain", { note: "  Pharmacy   - cough syrup " }));
		expect(plan.write).toMatchObject({
			note: "Pharmacy - cough syrup",
			amountCents: -900,
			parts: [],
			confirmed: true,
			neededNote: false,
		});
		expect(plan.confirmation).toBe("Saved. Pharmacy - cough syrup.");
	});

	it("does both in one save, with Private", () => {
		const plan = saved(fix("labelled", { note: "Corner Shop - gift", envelopeId: "xmas", private: true }));
		expect(plan.write).toMatchObject({
			note: "Corner Shop - gift",
			parts: [{ envelopeId: "xmas", cents: 700 }],
			privateBy: "gomez",
			confirmed: true,
		});
		expect(plan.confirmation).toBe("Saved. Corner Shop - gift, private, in Christmas.");
	});

	it("takes the envelope off again", () => {
		const plan = saved(fix("labelled", { envelopeId: "" }));
		expect(plan.write.parts).toEqual([]);
		expect(plan.confirmation).toBe("Saved. Corner Shop, no envelope.");
	});

	it("saves nothing different when nothing is changed", () => {
		const plan = saved(fix("labelled", { note: "Corner Shop", envelopeId: "groceries" }));
		expect(plan.write.parts).toEqual([{ envelopeId: "groceries", cents: 700 }]);
		expect(plan.write.note).toBe("Corner Shop");
		expect(plan.confirmation).toBe("Saved. Corner Shop.");
	});

	it("refuses an envelope that was archived or had not started on the line's day, and one that does not exist", () => {
		for (const envelopeId of ["halloween", "later-fund", "nope"]) {
			expect(fields(fix("plain", { envelopeId })).problems).toEqual([
				{ field: "envelope", message: ENVELOPE_NOT_AVAILABLE },
			]);
		}
	});

	it("refuses an envelope on money in, a split and a money movement", () => {
		for (const id of ["locked-in", "locked-split", "transfer"]) {
			expect(refused(fix(id, { envelopeId: "shopping" }))).toBe(ENVELOPE_LOCKED);
		}
	});

	it("holds the note to the usual words: not blank, not too long, not a bare Venmo", () => {
		expect(fields(fix("plain", { note: "   " })).problems).toEqual([
			{ field: "note", message: "Add a short note first, so you know what it was." },
		]);
		expect(fields(fix("plain", { note: "x".repeat(101) })).problems.at(0)?.message).toContain("under");
		expect(fields(fix("plain", { note: "Venmo" })).problems.at(0)?.field).toBe("note");
	});

	it("lets the note's #tag change when it agrees with the envelope, and the line follows both", () => {
		const plan = saved(fix("plain", { note: "Gift wrap #xmas", envelopeId: "xmas" }));
		expect(plan.write).toMatchObject({
			note: "Gift wrap #xmas",
			parts: [{ envelopeId: "xmas", cents: 900 }],
		});
		// A tag with no envelope picked at all is read with the envelope the line has: none, so it is refused.
		expect(fields(fix("plain", { note: "Gift wrap #xmas" })).problems).toEqual([
			{ field: "note", message: TAG_ENVELOPE_MISMATCH },
		]);
	});

	it("refuses a #tag that names another envelope than the one picked, on the envelope", () => {
		expect(fields(fix("plain", { note: "Gift wrap #xmas", envelopeId: "shopping" })).problems).toEqual([
			{ field: "envelope", message: TAG_ENVELOPE_MISMATCH },
		]);
		// Changing only the envelope of a line whose note names another one is the same mismatch.
		const tagged = withNote("plain", "Pharmacy #groceries", mixed);
		expect(fields(fix("plain", { envelopeId: "xmas" }, tagged)).problems).toEqual([
			{ field: "envelope", message: TAG_ENVELOPE_MISMATCH },
		]);
		expect(saved(fix("plain", { envelopeId: "groceries" }, tagged)).write.parts).toEqual([
			{ envelopeId: "groceries", cents: 900 },
		]);
	});

	it("lets a tag be taken out, and leaves an old mismatch alone when neither the tags nor the envelope change", () => {
		const tagged = withNote("labelled", "Corner Shop #xmas", mixed);
		expect(saved(fix("labelled", { note: "Corner Shop", envelopeId: "groceries" }, tagged)).write.note).toBe(
			"Corner Shop",
		);
		// The stored note says #xmas and the parts say Groceries: fixing a word is not held up by it.
		expect(saved(fix("labelled", { note: "Corner Shop #xmas again" }, tagged)).write.note).toBe(
			"Corner Shop #xmas again",
		);
	});

	it("refuses a note whose tags don't work out, and a changed owner tag", () => {
		expect(
			fields(fix("plain", { note: "Lunch #xmas:abc", envelopeId: "xmas" })).problems.at(0),
		).toMatchObject({
			field: "note",
		});
		expect(fields(fix("plain", { note: "Lunch #morticia" })).problems).toEqual([
			{ field: "note", message: OWNER_TAG_LOCKED },
		]);
	});

	it("keeps the Private rules: someone else's Private line is refused whatever is sent", () => {
		expect(refused(fix("hidden", { note: "Peek", envelopeId: "xmas" }))).toContain("Private");
	});

	it("holds only the admin to the tag rule: a member filling in an envelope is not asked about the note's tags", () => {
		const tagged = withNote("locked", "Grocer #xmas", mixed);
		asMember = true;
		try {
			expect(saved(fix("locked", { envelopeId: "shopping" }, tagged)).write.parts).toEqual([
				{ envelopeId: "shopping", cents: 11_240 },
			]);
		} finally {
			asMember = false;
		}
		expect(fields(fix("locked", { envelopeId: "shopping" }, tagged)).problems).toEqual([
			{ field: "envelope", message: TAG_ENVELOPE_MISMATCH },
		]);
	});

	it("opens the line to a member afterwards only when a member could have filled it in", () => {
		// "locked" has no envelope and no name worth fixing: a member could have given it one, so it stays fixable.
		expect(saved(fix("locked", { envelopeId: "xmas" })).write.neededNote).toBe(true);
		// "labelled" already had one: only the admin could change it, so it stays the admin's.
		expect(saved(fix("labelled", { envelopeId: "xmas" })).write.neededNote).toBe(false);
	});
});

describe("an unlocked line takes the envelopes of its own day (MR-141)", () => {
	const unlocked = unlockedOf("plain", mixed);
	it("offers them and accepts a closed one that covered the day", () => {
		expect(form("plain", unlocked).envelope.options.map((o) => o.value)).toEqual([
			"",
			"groceries",
			"shopping",
			"xmas",
		]);
		const plan = saved(ledgerEditCheck(unlocked, edit("plain", { envelopeId: "xmas" }), now));
		expect(plan.write).toMatchObject({ parts: [{ envelopeId: "xmas", cents: 900 }], unlocked: true });
	});

	it("still refuses one that was archived or had not started", () => {
		for (const envelopeId of ["halloween", "later-fund"]) {
			expect(
				fields(ledgerEditCheck(unlocked, edit("plain", { envelopeId }), now)).problems.at(0),
			).toMatchObject({
				field: "envelope",
			});
		}
	});

	it("holds an open line to today's open envelopes, as before", () => {
		const open = ledgerEditCheck(mixed, edit("charged", { envelopeId: "xmas" }), now);
		expect(fields(open).problems.at(0)).toMatchObject({ field: "envelope" });
	});
});

describe("a note's tags split one charge across envelopes", () => {
	// Two funds and a budget envelope: "#bfund #gift:4" puts $4.00 in the gift fund and the rest in the baby fund.
	const funded: LedgerSnapshot = {
		...mixed,
		tagVocabulary: {
			...mixed.tagVocabulary,
			envelopes: [
				...mixed.tagVocabulary.envelopes,
				{ tag: "bfund", envelopeId: "bfund" },
				{ tag: "gift", envelopeId: "giftfund" },
				{ tag: "later", envelopeId: "later-fund" },
			],
		},
		ledger: {
			...mixed.ledger,
			envelopes: [
				...mixed.ledger.envelopes,
				custom("bfund", "Baby fund", "2026-11-01", "2027-03-01", { kind: "fund" }),
				custom("giftfund", "Gift fund", "2026-11-01", "2027-03-01", { kind: "fund" }),
			],
		},
	};
	const ids = (parts: readonly EnvelopePart[]) =>
		Object.fromEntries(
			[...parts].sort((a, b) => a.envelopeId.localeCompare(b.envelopeId)).map((p) => [p.envelopeId, p.cents]),
		);

	describe("on a locked line (the admin's fix)", () => {
		it("splits it: the tag with an amount takes that, the bare one takes the rest", () => {
			const plan = saved(fix("plain", { note: "Pharmacy #bfund #gift:4" }, funded));
			expect(ids(plan.write.parts)).toEqual({ bfund: 500, giftfund: 400 });
			expect(plan.write).toMatchObject({
				note: "Pharmacy #bfund #gift:4",
				amountCents: -900,
				status: "posted",
				confirmed: true,
				unlocked: false,
				// It had no envelope, so a member could have filled it in: it stays fixable.
				neededNote: true,
			});
			expect(plan.confirmation).toBe("Saved. Pharmacy #bfund #gift:4, split across 2 envelopes.");
		});

		it("reads the same whichever tag comes first, and the parts always add up to the charge", () => {
			const plan = saved(fix("plain", { note: "Pharmacy #gift:4 #bfund" }, funded));
			expect(ids(plan.write.parts)).toEqual({ bfund: 500, giftfund: 400 });
			expect(plan.write.parts.reduce((sum, p) => sum + p.cents, 0)).toBe(900);
		});

		it("wins over the envelope the line already had, which the form sends back unchanged", () => {
			const plan = saved(
				fix("labelled", { note: "Corner Shop #bfund #gift:4", envelopeId: "groceries" }, funded),
			);
			expect(ids(plan.write.parts)).toEqual({ bfund: 300, giftfund: 400 });
			// Only the admin could change an envelope that was already there, so the line stays the admin's.
			expect(plan.write.neededNote).toBe(false);
		});

		it("re-splits a line that was already split", () => {
			const plan = saved(fix("locked-split", { note: "Warehouse #groceries:10 #bfund" }, funded));
			expect(ids(plan.write.parts)).toEqual({ bfund: 2_000, groceries: 1_000 });
		});

		it("counts against each fund: spent by its part only, the amount and day unchanged", () => {
			const plan = saved(fix("plain", { note: "Pharmacy #bfund #gift:4" }, funded));
			const entry = { date: d("2026-11-30"), amountCents: -900, parts: plan.write.parts };
			const effect = (id: string) => {
				const envelope = funded.ledger.envelopes.find((e) => e.id === id);
				if (envelope === undefined) throw new Error(id);
				return entryEffect(envelope, { start: d("2026-11-01"), end: d("2027-03-01") }, today, entry);
			};
			expect(effect("bfund")).toEqual({ kind: "spent", cents: 500 });
			expect(effect("giftfund")).toEqual({ kind: "spent", cents: 400 });
		});

		it("says what is wrong with parts that don't work out, on the note, and saves nothing", () => {
			const over = fields(fix("plain", { note: "Pharmacy #bfund #gift:20" }, funded)).problems;
			expect(over).toHaveLength(1);
			expect(over.at(0)?.field).toBe("note");
			const both = fields(fix("plain", { note: "Pharmacy #bfund #gift" }, funded)).problems;
			expect(both.at(0)?.field).toBe("note");
			const short = fields(fix("plain", { note: "Pharmacy #bfund:2 #gift:4" }, funded)).problems;
			expect(short.at(0)?.field).toBe("note");
		});

		it("refuses a part for an envelope that didn't cover the line's day", () => {
			expect(fields(fix("plain", { note: "Pharmacy #bfund #later:4" }, funded)).problems).toEqual([
				{ field: "note", message: ENVELOPE_NOT_AVAILABLE },
			]);
		});

		it("refuses it when the envelope is picked differently in the same save", () => {
			expect(
				fields(fix("plain", { note: "Pharmacy #bfund #gift:4", envelopeId: "shopping" }, funded)).problems,
			).toEqual([{ field: "envelope", message: TAG_ENVELOPE_MISMATCH }]);
		});

		it("lets #none take part of the charge out of the envelopes: the parts then total less than the charge", () => {
			const plan = saved(fix("plain", { note: "Pharmacy #none:2 #bfund:3 #gift" }, funded));
			expect(ids(plan.write.parts)).toEqual({ bfund: 300, giftfund: 400 });
			const open = saved(
				ledgerEditCheck(funded, edit("charged", { note: "Lurch #none:2 #bfund:3 #gift" }), now),
			);
			expect(ids(open.write.parts)).toEqual({ bfund: 300, giftfund: 2_710 });
		});

		it("on money in, splits only across funds (each is paid back its part), and refuses a money movement", () => {
			const plan = saved(fix("locked-in", { note: "Gift card #bfund #gift:4" }, funded));
			expect(ids(plan.write.parts)).toEqual({ bfund: 4_600, giftfund: 400 });
			expect(fields(fix("locked-in", { note: "Gift card #groceries #gift:4" }, funded)).problems).toEqual([
				{ field: "note", message: TAG_ENVELOPE_MISMATCH },
			]);
			expect(refused(fix("transfer", { note: "Savings out #bfund #gift:4" }, funded))).toBe(ENVELOPE_LOCKED);
		});

		it("doesn't re-split when the tags haven't changed, even in another order", () => {
			const old = withNote("labelled", "Corner Shop #bfund #gift:4", funded);
			const kept = [{ envelopeId: "groceries", cents: 700 }];
			expect(saved(fix("labelled", { note: "Corner Shop #gift:4 #bfund" }, old)).write.parts).toEqual(kept);
			expect(saved(fix("labelled", { note: "Corner Shop #bfund #gift:4 again" }, old)).write.parts).toEqual(
				kept,
			);
		});

		it("keeps a split when the tags are taken out of the note", () => {
			const tagged = withNote("locked-split", "Warehouse #groceries:20 #shopping", funded);
			expect(saved(fix("locked-split", { note: "Warehouse run" }, tagged)).write.parts).toEqual(
				tagged.ledger.entries.find((e) => e.id === "locked-split")?.parts,
			);
		});

		it("leaves it to the admin: a member can't add tags to a locked line", () => {
			asMember = true;
			try {
				expect(
					fields(fix("filled", { note: "Venmo - dinner #bfund #gift:4" }, funded)).problems.at(0),
				).toMatchObject({
					field: "note",
				});
			} finally {
				asMember = false;
			}
		});
	});

	describe("on an open line", () => {
		it("splits it, and wins over the envelope the line already has", () => {
			const plan = saved(ledgerEditCheck(funded, edit("planned", { note: "Raven #bfund #gift:4" }), now));
			expect(ids(plan.write.parts)).toEqual({ bfund: 4_100, giftfund: 400 });
			expect(plan.write.amountCents).toBe(-4_500);
		});

		it("splits a line that had no envelope, and one whose amount is edited in the same save", () => {
			const plain = saved(ledgerEditCheck(funded, edit("charged", { note: "Lurch #bfund #gift:4" }), now));
			expect(ids(plain.write.parts)).toEqual({ bfund: 2_810, giftfund: 400 });
			const bigger = saved(
				ledgerEditCheck(funded, edit("charged", { note: "Lurch #bfund #gift:4", amountText: "50.00" }), now),
			);
			expect(ids(bigger.write.parts)).toEqual({ bfund: 4_600, giftfund: 400 });
		});

		it("still refuses an envelope picked in the same save that the tags don't match", () => {
			const result = fields(
				ledgerEditCheck(
					funded,
					edit("planned", { note: "Raven #bfund #gift:4", envelopeId: "shopping" }),
					now,
				),
			);
			expect(result.problems).toEqual([
				{ field: "note", message: "The note's #tag and the envelope you picked don't match. Use just one." },
			]);
		});

		it("re-splits a line that was already split, and keeps its split when the tags go", () => {
			const retagged = saved(
				ledgerEditCheck(funded, edit("split", { note: "Big shop #shopping:10 #groceries" }), now),
			);
			expect(ids(retagged.write.parts)).toEqual({ groceries: 5_000, shopping: 1_000 });
			const untagged = saved(ledgerEditCheck(funded, edit("split", { note: "Big shop run" }), now));
			expect(ids(untagged.write.parts)).toEqual({ groceries: 4_000, shopping: 2_000 });
		});

		it("keeps a split on the bank's amount: an unlocked bank line takes the split with its amount as it is", () => {
			const open = unlockedOf("plain", funded);
			const plan = saved(
				ledgerEditCheck(open, edit("plain", { note: "Pharmacy #bfund #gift:4", amountText: "99.00" }), now),
			);
			expect(ids(plan.write.parts)).toEqual({ bfund: 500, giftfund: 400 });
			expect(plan.write.amountCents).toBe(-900);
		});

		it("on money in keeps the fund it was paid back to unless the split is all funds", () => {
			const paid = (id: string, parts: readonly EnvelopePart[]): LedgerSnapshot => ({
				...funded,
				ledger: {
					...funded.ledger,
					entries: funded.ledger.entries.map((e) => (e.id === id ? { ...e, parts } : e)),
				},
			});
			const fundPart = [{ envelopeId: "bfund", cents: 12_500 }];
			const kept = paid("income", fundPart);
			// A budget envelope in the split: money in takes only funds, so the note's tags are ignored and the fund part stays.
			const mixedTags = saved(
				ledgerEditCheck(
					kept,
					edit("income", { note: "Refund #groceries:5 #gift", envelopeId: "bfund" }),
					now,
				),
			);
			expect(mixedTags.write.parts).toEqual(fundPart);
			// Only funds: the payback is split between them.
			const funds = saved(
				ledgerEditCheck(kept, edit("income", { note: "Refund #bfund:25 #gift", envelopeId: "bfund" }), now),
			);
			expect(ids(funds.write.parts)).toEqual({ bfund: 2_500, giftfund: 10_000 });
		});

		it("leaves an old mismatch alone when the tags haven't changed", () => {
			// The stored note already says #bfund #gift:4 but the parts say Groceries: only changed tags re-split.
			const old = withNote("planned", "Raven #bfund #gift:4", funded);
			expect(
				fields(ledgerEditCheck(old, edit("planned", { note: "Raven #bfund #gift:4" }), now)).problems.at(0)
					?.field,
			).toBe("note");
		});

		it("leaves a single tag as it was: it still has to agree with the envelope", () => {
			const result = fields(ledgerEditCheck(funded, edit("planned", { note: "Raven #gift" }), now));
			expect(result.problems.at(0)?.field).toBe("note");
		});
	});
});

describe("envelopeOptionsOn", () => {
	it("is the list for any day, with No envelope first and weekly ones before custom", () => {
		expect(envelopeOptionsOn(mixed, d("2026-12-15"), now).map((o) => o.value)).toEqual([
			"",
			"groceries",
			"shopping",
			"xmas",
			"later-fund",
		]);
		expect(envelopeOptionsOn(mixed, d("2026-10-15"), now).map((o) => o.value)).toEqual([
			"",
			"groceries",
			"shopping",
		]);
	});

	it("never offers another person's private envelope, and names none for them", () => {
		const secret = custom("secret", "Surprise", "2026-11-01", "2026-12-31", {
			private: true,
			createdBy: "morticia",
		});
		const withSecret: LedgerSnapshot = {
			...mixed,
			ledger: { ...mixed.ledger, envelopes: [...mixed.ledger.envelopes, secret] },
		};
		expect(envelopeOptionsOn(withSecret, d("2026-11-30"), now).map((o) => o.value)).not.toContain("secret");
		expect(
			envelopeOptionsOn({ ...withSecret, viewerId: "morticia" }, d("2026-11-30"), now).map((o) => o.label),
		).toContain("Surprise");
	});
});

describe("money in tagged to a fund (MR-135)", () => {
	// A $1,000.00 fund in savings: money in against it is checking being paid back, never money added to the fund.
	const gift = custom("gift", "Gift fund", "2026-11-01", "2027-01-31", {
		kind: "fund",
		cadence: { kind: "custom", start: d("2026-11-01"), end: d("2027-01-31"), cents: 100_000 },
	});
	const fundRows = [
		row("gift-open", "2026-12-08", 15_000, { status: "planned", note: "From savings" }),
		row("gift-locked", "2026-11-29", 15_000, { status: "posted", note: "Transfer in" }),
		row("gift-moved", "2026-11-29", 9_000, { status: "posted", note: "Savings in" }),
		row("gift-tagged", "2026-11-29", 4_000, {
			status: "posted",
			note: "Back",
			parts: [{ envelopeId: "gift", cents: 4_000 }],
		}),
		row("gift-spent", "2026-11-29", -4_000, { status: "posted", note: "Spent" }),
	];
	const fundFacts = [
		typed("gift-open"),
		bank("gift-locked", { confirmed: true }),
		bank("gift-moved", { confirmed: true, movement: true }),
		bank("gift-tagged", { confirmed: true }),
		bank("gift-spent", { confirmed: true }),
	];
	const withFund: LedgerSnapshot = {
		...mixed,
		tagVocabulary: {
			...mixed.tagVocabulary,
			envelopes: [...mixed.tagVocabulary.envelopes, { tag: "gift", envelopeId: "gift" }],
		},
		ledger: {
			...mixed.ledger,
			entries: [...mixed.ledger.entries, ...fundRows],
			envelopes: [...mixed.ledger.envelopes, gift],
		},
		entryFacts: [...mixed.entryFacts, ...fundFacts],
	};
	const giftOptions = [
		{ value: "", label: "No envelope" },
		{ value: "gift", label: "Gift fund", fund: true },
	];

	it("an open income line offers No envelope and the funds, and may be saved against one", () => {
		const f = form("gift-open", withFund);
		expect(f.envelope.editable).toBe(true);
		expect(f.envelope.options).toEqual(giftOptions);
		expect(f.envelope.hint).toBe(INCOME_ENVELOPE_HINT);
		const request: LedgerEditRequest = {
			entryId: "gift-open",
			amountText: "150.00",
			note: "From savings",
			date: "2026-12-08",
			status: "planned",
			private: false,
			envelopeId: "gift",
		};
		expect(saved(ledgerEditCheck(withFund, request, now)).write).toMatchObject({
			amountCents: 15_000,
			parts: [{ envelopeId: "gift", cents: 15_000 }],
		});
		expect(fields(ledgerEditCheck(withFund, { ...request, envelopeId: "groceries" }, now)).problems).toEqual([
			{ field: "envelope", message: INCOME_FUND_ONLY },
		]);
	});

	it("an income line stays closed to envelopes when the household has no fund", () => {
		const f = form("income");
		expect(f.envelope.editable).toBe(false);
		expect(f.envelope.hint).toBe(INCOME_NO_ENVELOPE);
	});

	it("the admin may tag a locked income line to a fund, and take it off again", () => {
		const f = form("gift-locked", withFund);
		expect(f.mode).toBe("locked");
		expect(f.envelope.editable).toBe(true);
		expect(f.envelope.options).toEqual(giftOptions);
		const plan = saved(fix("gift-locked", { envelopeId: "gift" }, withFund));
		expect(plan.write).toMatchObject({
			amountCents: 15_000,
			status: "posted",
			confirmed: true,
			parts: [{ envelopeId: "gift", cents: 15_000 }],
		});
		expect(plan.confirmation).toBe("Saved. Transfer in, in Gift fund.");
		expect(saved(fix("gift-tagged", { envelopeId: "" }, withFund)).write.parts).toEqual([]);
	});

	it("a transfer from savings (a money movement) can be tagged to a fund when it is money in", () => {
		expect(form("gift-moved", withFund).envelope.editable).toBe(true);
		expect(saved(fix("gift-moved", { envelopeId: "gift" }, withFund)).write.parts).toEqual([
			{ envelopeId: "gift", cents: 9_000 },
		]);
	});

	it("a budget envelope can't be put on locked income, and a charge's movement flag still shuts it", () => {
		expect(fields(fix("gift-locked", { envelopeId: "groceries" }, withFund)).problems).toEqual([
			{ field: "envelope", message: ENVELOPE_NOT_AVAILABLE },
		]);
		expect(form("transfer", withFund).envelope.editable).toBe(false);
		expect(refused(fix("transfer", { envelopeId: "groceries" }, withFund))).toBe(ENVELOPE_LOCKED);
	});

	it("a locked charge still offers every envelope, the fund too", () => {
		const f = form("gift-spent", withFund);
		const values = f.envelope.options.map((o) => o.value);
		expect(values).toEqual(expect.arrayContaining(["", "groceries", "shopping", "gift"]));
		expect(f.envelope.options.find((o) => o.value === "gift")).toMatchObject({ fund: true });
		expect(f.envelope.options.find((o) => o.value === "groceries")?.fund).toBeUndefined();
	});

	describe("for a member", () => {
		useMemberRules();

		it("may tag a locked income line that has no envelope, but not change one that has", () => {
			expect(form("gift-locked", withFund).envelope.editable).toBe(true);
			expect(saved(fix("gift-locked", { envelopeId: "gift" }, withFund)).write.parts).toEqual([
				{ envelopeId: "gift", cents: 15_000 },
			]);
			expect(form("gift-tagged", withFund).envelope.editable).toBe(false);
			expect(refused(fix("gift-tagged", { envelopeId: "" }, withFund))).toBe(ENVELOPE_LOCKED);
		});
	});
});

describe("the name the bank gave, for the rename offer (MR-202)", () => {
	it("is the admin's on a bank line whose note is open: an open one, and a locked one the admin fixes", () => {
		expect(form("pending").renameFrom).toBe("Roost");
		expect(form("labelled", mixed).renameFrom).toBe("Corner Shop");
		expect(form("locked").renameFrom).toBe("Grocer");
	});

	it("is the note without its tags", () => {
		expect(form("labelled", withNote("labelled", "Corner Shop #groceries", mixed)).renameFrom).toBe(
			"Corner Shop",
		);
	});

	it("is not offered on a line the person typed, or one with no name", () => {
		expect(form("planned").renameFrom).toBeUndefined();
		expect(form("charged").renameFrom).toBeUndefined();
		expect(form("labelled", withNote("labelled", "#groceries", mixed)).renameFrom).toBeUndefined();
	});

	it("is not offered to a Member, who can only fix a note that needed one", () => {
		useMemberRulesOnce(() => {
			expect(form("pending").renameFrom).toBeUndefined();
			expect(form("labelled", mixed).renameFrom).toBeUndefined();
		});
	});

	it("is not offered on someone else's Private line, whose name the admin never sees", () => {
		expect(form("hidden").renameFrom).toBeUndefined();
	});
});

describe("the edit form: whose it is (MR-115)", () => {
	const options = [
		{ value: "gomez", label: "Gomez" },
		{ value: "morticia", label: "Morticia" },
		{ value: "household", label: "Household" },
	];
	const check = (id: string, extra: Partial<LedgerEditRequest> = {}) =>
		ledgerEditCheck(snapshot, edit(id, extra), now);

	it.each(["planned", "charged"])("can be changed on a %s line", (id) => {
		expect(form(id).owner).toEqual({ editable: true, options, hint: OWNER_HINT });
		expect(saved(check(id, { ownerId: "morticia" })).write.ownerId).toBe("morticia");
	});

	it("starts on who it belongs to, the household when nobody", () => {
		expect(form("charged").values.ownerId).toBe("household");
		expect(rawEditForm(asMorticia, "hers", now)?.values.ownerId).toBe("morticia");
	});

	it.each(["pending", "hand"])("is closed on the pending or posted line %s: the card decides", (id) => {
		expect(form(id).owner).toEqual({ editable: false, options, hint: OWNER_CARD_DECIDES });
		const r = check(id, { ownerId: "morticia" });
		expect(r).toEqual({ ok: false, kind: "refused", message: OWNER_CARD_DECIDES });
	});

	it("saves a pending line's other fields when the owner is sent unchanged", () => {
		expect("ownerId" in saved(check("pending", { ownerId: "household" })).write).toBe(false);
	});

	it("isn't offered on a locked or withheld line", () => {
		expect(form("locked").owner).toBeUndefined();
		expect(form("hers").owner).toBeUndefined();
	});

	it("writes no owner when it isn't sent or doesn't change", () => {
		expect("ownerId" in saved(check("charged")).write).toBe(false);
		expect("ownerId" in saved(check("charged", { ownerId: "household" })).write).toBe(false);
	});

	it("says whose it is now", () => {
		expect(saved(check("charged", { ownerId: "morticia" })).confirmation).toBe(
			"Saved. Lurch Hardware, −$32.10, Charged. It is Morticia's now.",
		);
	});

	it("says it is the household's now", () => {
		const s = ledgerOf({
			entries: [row("mine-then", "2026-12-03", -100, { note: "Gum" })],
			facts: [typed("mine-then", { ownerId: "gomez" })],
		});
		const r = ledgerEditCheck(
			s,
			{
				entryId: "mine-then",
				amountText: "1.00",
				note: "Gum",
				date: "2026-12-03",
				status: "charged",
				private: false,
				ownerId: "household",
			},
			now,
		);
		expect(saved(r).confirmation).toBe("Saved. Gum, −$1.00, Charged. It is the household's now.");
	});

	it("refuses a person who isn't in the household", () => {
		expect(check("charged", { ownerId: "lurch" })).toEqual({
			ok: false,
			kind: "refused",
			message: OWNER_UNKNOWN,
		});
	});

	it("refuses an owner that disagrees with the note's owner tag, on the note", () => {
		const r = check("charged", { note: "Lurch Hardware #gomez", ownerId: "morticia" });
		expect(r).toMatchObject({
			ok: false,
			kind: "fields",
			problems: [{ field: "note", message: OWNER_TAG_MISMATCH }],
		});
		const ok = check("charged", { note: "Lurch Hardware #morticia", ownerId: "morticia" });
		expect(saved(ok).write.ownerId).toBe("morticia");
	});

	it("is kept by the write that everyone applies, the household as no owner at all", () => {
		const entryRow = row("x", "2026-12-03", -100);
		const state = { entry: entryRow, facts: typed("x", { ownerId: "gomez" }) };
		const write = {
			entryId: "x",
			date: entryRow.date,
			amountCents: -100,
			note: "Note x",
			status: "charged" as const,
			parts: [],
			confirmed: false,
			unlocked: false,
			neededNote: false,
		};
		expect(applyLedgerWrite(state, write).facts.ownerId).toBe("gomez");
		expect(applyLedgerWrite(state, { ...write, ownerId: "morticia" }).facts.ownerId).toBe("morticia");
		expect("ownerId" in applyLedgerWrite(state, { ...write, ownerId: "household" }).facts).toBe(false);
	});
});

describe("the edit form: whose a line from the bank is (MR-115, MR-186)", () => {
	const give = (s: LedgerSnapshot) => ledgerEditCheck(s, edit("charged", { ownerId: "morticia" }), now);

	it("stays closed on a line from the bank, even put back to Charged by hand", () => {
		const s = withFacts("charged", { source: "bank" });
		expect(form("charged", s).owner).toMatchObject({ editable: false, hint: OWNER_CARD_DECIDES });
		expect(give(s)).toEqual({ ok: false, kind: "refused", message: OWNER_CARD_DECIDES });
	});

	it("keeps a private line private to whoever made it so, when it is given to the other person", () => {
		const r = ledgerEditCheck(snapshot, edit("charged", { private: true, ownerId: "morticia" }), now);
		expect(saved(r).write).toMatchObject({ ownerId: "morticia", privateBy: "gomez" });
	});
});

describe("the edit form: an owner who can't be picked (MR-115)", () => {
	it("keeps them on the list, so saving doesn't quietly give the line away", () => {
		const s = ledgerOf({
			entries: [row("kid", "2026-12-03", -100)],
			facts: [typed("kid", { ownerId: "pugsley" })],
		});
		const f = ledgerEditForm(s, "kid", now);
		expect(f?.values.ownerId).toBe("pugsley");
		expect(f?.owner?.options.at(-1)).toEqual({ value: "pugsley", label: "Someone else" });
	});
});
