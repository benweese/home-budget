import { describe, expect, it } from "vitest";
import {
	dashboardAddCharge,
	INCOME_ENVELOPE_HINT,
	INCOME_FUND_ONLY,
	INCOME_NO_ENVELOPE,
	incomeEnvelopeOptions,
	ledgerAddCheck,
	ledgerAddForm,
	NOTE_REQUIRED,
	OWNER_TAG_MISMATCH,
	OWNER_UNKNOWN,
	type LedgerAddRequest,
	type LedgerAddResult,
} from "../src/index.ts";
import { base, d, entry, ledgerOf, lockedEntry, now, weekly } from "./ledger-fixture.ts";

const groceries = weekly("groceries", "Groceries", 20_000);
const snapshot = ledgerOf({ envelopes: [groceries] });
const charge = (extra: Partial<LedgerAddRequest> = {}): LedgerAddRequest => ({
	direction: "out",
	amountText: "12.50",
	note: "Coffee",
	date: "2026-12-03",
	private: false,
	...extra,
});
const failed = (r: LedgerAddResult) => {
	if (r.ok) throw new Error("expected a problem");
	return r;
};
const planned = (r: LedgerAddResult) => {
	if (!r.ok) throw new Error(`expected a plan: ${JSON.stringify(r.problems)}`);
	return r.plan;
};

describe("the add form", () => {
	const form = ledgerAddForm(snapshot, now);

	it("has the dashboard's limits, the person adding and the two directions", () => {
		expect(form.title).toBe("Add a transaction");
		expect(form.submitLabel).toBe("Add transaction");
		expect(form.today).toBe("2026-12-03");
		expect(form.defaultDate).toBe("2026-12-03");
		expect(form.pickDay).toEqual({ min: "2026-11-05", max: "2027-04-02" });
		expect(form.noteMaxLength).toBe(100);
		expect(form.ownerId).toBe("gomez");
		expect(form.ownerName).toBe("Gomez");
		expect(form.directions.map((x) => [x.value, x.label, x.envelopeEnabled])).toEqual([
			["out", "Charge (money out)", true],
			["in", "Income (money in)", false],
		]);
		expect(form.directions.at(0)?.amountHint).toBe("Dollars and cents, like 12.50.");
		expect(form.directions.at(1)?.amountHint).toBe("Money in. Dollars and cents, like 1200.00.");
		expect(form.directions.at(0)?.noteHint).toBe("A few words, so you know what it was.");
		expect(form.directions.at(1)?.noteHint).toBe('A few words, like "Paycheck" or "Refund".');
		expect(form.envelopeOptions).toEqual([
			{ value: "", label: "No envelope" },
			{ value: "groceries", label: "Groceries" },
		]);
		expect(form.private.label).toBe("Private");
		expect(form.private.hint).toContain("Only you can undo it.");
	});

	it("opens on the day asked for, held inside the ledger's days", () => {
		expect(ledgerAddForm(snapshot, now, d("2026-12-09")).defaultDate).toBe("2026-12-09");
		expect(ledgerAddForm(snapshot, now, d("2026-01-01")).defaultDate).toBe("2026-11-05");
		expect(ledgerAddForm(snapshot, now, d("2028-01-01")).defaultDate).toBe("2027-04-02");
	});

	it("opens on today when the day asked for is posted and locked", () => {
		const row = lockedEntry("2026-12-01", -8_740);
		const s = ledgerOf({ entries: [row.entry], facts: [row.facts] });
		expect(ledgerAddForm(s, now, d("2026-12-01")).defaultDate).toBe("2026-12-03");
		expect(ledgerAddForm(s, now, d("2026-12-02")).defaultDate).toBe("2026-12-02");
	});

	it("gives the member's own name when she is adding", () => {
		const f = ledgerAddForm(ledgerOf({ viewerId: "morticia" }), now);
		expect([f.ownerId, f.ownerName]).toEqual(["morticia", "Morticia"]);
	});
});

describe("adding a charge", () => {
	it("plans a Charged entry for today, owned by the person adding it", () => {
		const plan = planned(ledgerAddCheck(snapshot, charge(), now));
		expect(plan.entry).toEqual({
			date: "2026-12-03",
			amountCents: -1_250,
			note: "Coffee",
			status: "charged",
			ownerId: "gomez",
			createdBy: "gomez",
			parts: [],
			direction: "out",
			private: false,
		});
		expect(plan.summary).toBe('Add $12.50 for "Coffee" on Thu, Dec 3.');
		expect(plan.confirmation).toBe(
			"Added. Coffee, −$12.50, Thu Dec 3. It is Charged (it has happened; the bank doesn't show it yet).",
		);
	});

	it("is Charged for an earlier day and Planned for a later one", () => {
		expect(planned(ledgerAddCheck(snapshot, charge({ date: "2026-12-02" }), now)).entry.status).toBe(
			"charged",
		);
		const later = planned(ledgerAddCheck(snapshot, charge({ date: "2026-12-04" }), now));
		expect(later.entry.status).toBe("planned");
		expect(later.confirmation).toBe(
			"Added. Coffee, −$12.50, Fri Dec 4. It is Planned (it is in the future).",
		);
	});

	it("draws on the envelope picked", () => {
		const plan = planned(ledgerAddCheck(snapshot, charge({ envelopeId: "groceries" }), now));
		expect(plan.entry.envelopeId).toBe("groceries");
		expect(plan.entry.parts).toEqual([{ envelopeId: "groceries", cents: 1_250 }]);
		expect(plan.summary).toBe('Add $12.50 for "Coffee" on Thu, Dec 3 to Groceries.');
		// No envelope: "" is none.
		expect(planned(ledgerAddCheck(snapshot, charge({ envelopeId: "" }), now)).entry.parts).toEqual([]);
	});

	it("tidies the note's spaces and reads an owner tag", () => {
		const plan = planned(ledgerAddCheck(snapshot, charge({ note: "  Tea   shop #morticia " }), now));
		expect(plan.entry.note).toBe("Tea shop #morticia");
		expect(plan.entry.ownerId).toBe("morticia");
	});

	it("writes the same entry as the dashboard's Add a charge", () => {
		const request = { amountCents: 1_250, note: "Coffee", date: "2026-12-04", envelopeId: "groceries" };
		const dash = dashboardAddCharge(snapshot, request, now);
		const ledger = planned(
			ledgerAddCheck(snapshot, charge({ date: "2026-12-04", envelopeId: "groceries" }), now),
		);
		if (dash.kind !== "write") throw new Error("expected a write");
		expect(ledger.summary).toBe(dash.plan.summary);
		const { direction, private: priv, ...entryFields } = ledger.entry;
		expect([direction, priv]).toEqual(["out", false]);
		expect(entryFields).toEqual(dash.plan.entry);
	});

	it("takes the amount as typed: dollars, a dollar sign and commas", () => {
		expect(planned(ledgerAddCheck(snapshot, charge({ amountText: "$1,200" }), now)).entry.amountCents).toBe(
			-120_000,
		);
		expect(planned(ledgerAddCheck(snapshot, charge({ amountText: "0.05" }), now)).entry.amountCents).toBe(-5);
	});
});

describe("adding income", () => {
	const income = (extra: Partial<LedgerAddRequest> = {}) =>
		charge({ direction: "in", amountText: "1200.00", note: "Paycheck", ...extra });

	it("plans money in, Charged for today, with no envelope", () => {
		const plan = planned(ledgerAddCheck(snapshot, income(), now));
		expect(plan.entry).toMatchObject({
			amountCents: 120_000,
			direction: "in",
			status: "charged",
			ownerId: "gomez",
			parts: [],
			note: "Paycheck",
		});
		expect(plan.entry.envelopeId).toBeUndefined();
		expect(plan.summary).toBe('Add $1,200.00 of income for "Paycheck" on Thu, Dec 3.');
		expect(plan.confirmation).toBe(
			"Added. Paycheck, $1,200.00, Thu Dec 3. It is Charged (it has happened; the bank doesn't show it yet).",
		);
	});

	it("says only once that an envelope isn't there, even a made-up one", () => {
		const r = failed(ledgerAddCheck(snapshot, income({ envelopeId: "nope" }), now));
		expect(r.problems).toEqual([
			{ field: "envelope", message: "Pick one of the envelopes, or No envelope." },
		]);
	});

	it("is Planned for the future", () => {
		expect(planned(ledgerAddCheck(snapshot, income({ date: "2026-12-18" }), now)).entry.status).toBe(
			"planned",
		);
	});

	it("refuses a budget envelope, on the envelope field: only a fund takes money in", () => {
		const r = failed(ledgerAddCheck(snapshot, income({ envelopeId: "groceries" }), now));
		expect(r.problems).toEqual([{ field: "envelope", message: INCOME_FUND_ONLY }]);
		expect(INCOME_FUND_ONLY).toBe("Only a fund takes money in. Pick a fund, or No envelope.");
		expect(INCOME_NO_ENVELOPE).toBe("Income has no envelope.");
		expect(r.firstField).toBe("envelope");
	});

	it("draws on no envelope even when the note's #tag names one", () => {
		const plan = planned(ledgerAddCheck(snapshot, income({ note: "Refund #groceries" }), now));
		expect(plan.entry.parts).toEqual([]);
	});

	it("ignores a note's envelope tags and splits, but still reads its owner tag", () => {
		const split = planned(ledgerAddCheck(snapshot, income({ note: "Refund #groceries:500" }), now));
		expect(split.entry.parts).toEqual([]);
		expect(split.entry.note).toBe("Refund #groceries:500");
		const mismatch = planned(ledgerAddCheck(snapshot, income({ note: "Refund #groceries #shopping" }), now));
		expect(mismatch.entry.parts).toEqual([]);
		const owned = planned(ledgerAddCheck(snapshot, income({ note: "Refund #morticia" }), now));
		expect(owned.entry.ownerId).toBe("morticia");
		const two = failed(ledgerAddCheck(snapshot, income({ note: "Refund #morticia #gomez" }), now));
		expect(two.problems).toEqual([
			{ field: "note", message: "The note's tags: two owners in one note: keep one." },
		]);
	});

	it("is held to the same size cap", () => {
		const r = failed(ledgerAddCheck(snapshot, income({ amountText: "5000" }), now));
		expect(r.problems.at(0)).toEqual({
			field: "amount",
			message: "That's $5,000.00, more than the $5,000.00 limit for the app. Ask Gomez to add it.",
		});
	});
});

describe("Private", () => {
	it("marks the entry private, by the person adding it", () => {
		const plan = planned(ledgerAddCheck(snapshot, charge({ private: true }), now));
		expect(plan.entry).toMatchObject({ private: true, privateBy: "gomez" });
		const mine = planned(ledgerAddCheck(ledgerOf({ viewerId: "morticia" }), charge({ private: true }), now));
		expect(mine.entry.privateBy).toBe("morticia");
	});

	it("leaves who ticked it out when it isn't private", () => {
		expect("privateBy" in planned(ledgerAddCheck(snapshot, charge(), now)).entry).toBe(false);
	});
});

describe("problems, each on its own field", () => {
	const problemsOf = (extra: Partial<LedgerAddRequest>) =>
		failed(ledgerAddCheck(snapshot, charge(extra), now)).problems;

	it("an amount that isn't dollars and cents", () => {
		for (const amountText of ["", "abc", "12.345", "1.2.3", "-5", "12."]) {
			expect(problemsOf({ amountText })).toEqual([
				{ field: "amount", message: "Enter an amount in dollars and cents, like 12.50." },
			]);
		}
	});

	it("an amount of zero", () => {
		for (const amountText of ["0", "0.00"]) {
			expect(problemsOf({ amountText })).toEqual([
				{ field: "amount", message: "Enter an amount greater than zero, like 12.50." },
			]);
		}
	});

	it("an amount at or over the cap", () => {
		const over = problemsOf({ amountText: "5000.00" });
		expect(over.at(0)?.field).toBe("amount");
		expect(planned(ledgerAddCheck(snapshot, charge({ amountText: "4999.99" }), now)).entry.amountCents).toBe(
			-499_999,
		);
	});

	it("a note that is missing, blank, or too long", () => {
		expect(problemsOf({ note: "" })).toEqual([{ field: "note", message: NOTE_REQUIRED }]);
		expect(problemsOf({ note: "   " })).toEqual([{ field: "note", message: NOTE_REQUIRED }]);
		expect(NOTE_REQUIRED).toBe("Add a short note first, so you know what it was.");
		expect(problemsOf({ note: "x".repeat(101) })).toEqual([
			{ field: "note", message: "Keep the note under 100 characters." },
		]);
		expect(planned(ledgerAddCheck(snapshot, charge({ note: "x".repeat(100) }), now)).entry.note).toHaveLength(
			100,
		);
	});

	it("a note whose tags don't agree with the envelope", () => {
		const r = problemsOf({ note: "Shop #shopping", envelopeId: "groceries" });
		expect(r).toEqual([
			{ field: "note", message: "The note's #tag and the envelope you picked don't match. Use just one." },
		]);
	});

	it("a day that isn't a day, is too far back, or too far ahead", () => {
		expect(problemsOf({ date: "" })).toEqual([{ field: "day", message: "Pick a valid day." }]);
		expect(problemsOf({ date: "2026-02-30" })).toEqual([{ field: "day", message: "Pick a valid day." }]);
		expect(problemsOf({ date: "2026-11-04" })).toEqual([
			{ field: "day", message: "That day is too far back to add here." },
		]);
		expect(problemsOf({ date: "2027-04-03" })).toEqual([
			{ field: "day", message: "That day is too far ahead." },
		]);
	});

	it("takes the first and the last day of the range", () => {
		expect(planned(ledgerAddCheck(snapshot, charge({ date: "2026-11-05" }), now)).entry.date).toBe(
			"2026-11-05",
		);
		expect(planned(ledgerAddCheck(snapshot, charge({ date: "2027-04-02" }), now)).entry.date).toBe(
			"2027-04-02",
		);
	});

	it("an envelope that isn't one of the choices", () => {
		expect(problemsOf({ envelopeId: "nonesuch" })).toEqual([
			{ field: "envelope", message: "Pick one of the envelopes, or No envelope." },
		]);
	});

	it("says each in the form's order, and where focus goes first", () => {
		const r = failed(
			ledgerAddCheck(
				snapshot,
				charge({ amountText: "0", note: "", date: "2026-02-30", envelopeId: "nonesuch" }),
				now,
			),
		);
		expect(r.problems.map((p) => p.field)).toEqual(["amount", "note", "day", "envelope"]);
		expect(r.firstField).toBe("amount");
		expect(r.summary).toBe("Nothing was added. Fix the 4 marked fields and try again.");
		const two = failed(ledgerAddCheck(snapshot, charge({ note: "", date: "2026-02-30" }), now));
		expect(two.firstField).toBe("note");
		expect(two.summary).toBe("Nothing was added. Fix the 2 marked fields and try again.");
		const one = failed(ledgerAddCheck(snapshot, charge({ date: "2026-02-30" }), now));
		expect(one.firstField).toBe("day");
		expect(one.summary).toBe("Nothing was added. Fix the 1 marked field and try again.");
	});

	it("counts a field once when it has two problems, and still checks the rest when the amount is bad", () => {
		const r = failed(
			ledgerAddCheck(snapshot, charge({ amountText: "abc", note: "x".repeat(101), date: "2026-02-30" }), now),
		);
		expect(r.problems.map((p) => p.field)).toEqual(["amount", "note", "day"]);
		expect(r.summary).toBe("Nothing was added. Fix the 3 marked fields and try again.");
		const split = failed(
			ledgerAddCheck(snapshot, charge({ note: "Shop #groceries:30 #shopping", envelopeId: "" }), now),
		);
		expect(split.problems.map((p) => p.field)).toEqual(["note"]);
		expect(split.problems.at(0)?.message).toMatch(/^The note's tags: /);
	});
});

describe("a day that is posted and locked", () => {
	const row = lockedEntry("2026-11-27", -11_240);
	const thursday = lockedEntry("2026-11-26", -5_830);
	const s = ledgerOf({ entries: [row.entry, thursday.entry], facts: [row.facts, thursday.facts] });

	it("takes nothing new", () => {
		const r = failed(ledgerAddCheck(s, charge({ date: "2026-11-27" }), now));
		expect(r.problems).toEqual([
			{
				field: "day",
				message: "Fri Nov 27 is posted and locked, so nothing can be added to it. Pick another day.",
			},
		]);
		expect(r.firstField).toBe("day");
	});

	it("says a day out of the ledger's range once, even when the day it names is locked", () => {
		const old = lockedEntry("2026-10-30", -4_000);
		const far = ledgerOf({ entries: [old.entry], facts: [old.facts] });
		const r = failed(ledgerAddCheck(far, charge({ date: "2026-10-30" }), now));
		expect(r.problems.filter((p) => p.field === "day")).toHaveLength(1);
		expect(r.problems.some((p) => p.message.includes("posted and locked"))).toBe(false);
	});

	it("refuses a folded day of a locked column, and says which one", () => {
		const r = failed(ledgerAddCheck(s, charge({ date: "2026-11-26" }), now));
		expect(r.problems.at(0)?.message).toBe(
			"Thu Nov 26 falls on Fri Nov 27, which is posted and locked, so nothing can be added to it. Pick another day.",
		);
	});

	it("refuses income too, and an unlocked neighbour is fine", () => {
		failed(ledgerAddCheck(s, charge({ direction: "in", amountText: "10", date: "2026-11-27" }), now));
		expect(planned(ledgerAddCheck(s, charge({ date: "2026-11-30" }), now)).entry.date).toBe("2026-11-30");
	});

	it("says it once, beside the other problems", () => {
		const r = failed(ledgerAddCheck(s, charge({ amountText: "0", date: "2026-11-27" }), now));
		expect(r.problems.map((p) => p.field)).toEqual(["amount", "day"]);
	});

	it("opens again when one entry isn't confirmed", () => {
		const hand = entry("2026-11-27", -100, { status: "posted" });
		const open = ledgerOf({ entries: [row.entry, hand], facts: [row.facts] });
		expect(planned(ledgerAddCheck(open, charge({ date: "2026-11-27" }), now)).entry.date).toBe("2026-11-27");
	});
});

describe("adding income to a fund (MR-135)", () => {
	// A $1,000.00 fund that sits in savings: money in tagged to it is checking being paid back, never money added to the fund.
	const fund = weekly("gift", "Gift fund", 0, {
		kind: "fund",
		builtIn: false,
		cadence: { kind: "custom", start: d("2026-11-01"), end: d("2027-01-31"), cents: 100_000 },
	});
	const withFund = {
		...ledgerOf({ envelopes: [groceries, fund] }),
		tagVocabulary: {
			...base.tagVocabulary,
			envelopes: [...base.tagVocabulary.envelopes, { tag: "gift", envelopeId: "gift" }],
		},
	};
	const back = (extra: Partial<LedgerAddRequest> = {}) =>
		charge({ direction: "in", amountText: "150.00", note: "From savings", ...extra });

	it("offers money in No envelope and the funds only, and turns the field on", () => {
		const form = ledgerAddForm(withFund, now);
		expect(form.incomeEnvelopeOptions).toEqual([
			{ value: "", label: "No envelope" },
			{ value: "gift", label: "Gift fund", fund: true },
		]);
		expect(form.directions.at(1)?.envelopeEnabled).toBe(true);
		// A charge still takes every envelope; only the fund is marked as one.
		expect(form.envelopeOptions.map((o) => o.value)).toEqual(["", "groceries", "gift"]);
		expect(incomeEnvelopeOptions(form.envelopeOptions)).toEqual(form.incomeEnvelopeOptions);
		expect(INCOME_ENVELOPE_HINT).toContain("never adds to the fund");
	});

	it("turns the field off when the household has no fund", () => {
		const form = ledgerAddForm(snapshot, now);
		expect(form.incomeEnvelopeOptions).toEqual([{ value: "", label: "No envelope" }]);
		expect(form.directions.at(1)?.envelopeEnabled).toBe(false);
	});

	it("writes money in with one part for the fund, for the whole amount", () => {
		const plan = planned(ledgerAddCheck(withFund, back({ envelopeId: "gift" }), now));
		expect(plan.entry).toMatchObject({
			amountCents: 15_000,
			direction: "in",
			envelopeId: "gift",
			parts: [{ envelopeId: "gift", cents: 15_000 }],
		});
		expect(plan.summary).toBe('Add $150.00 of income for "From savings" on Thu, Dec 3 against Gift fund.');
	});

	it("reads the fund's #tag in the note of money in", () => {
		const plan = planned(ledgerAddCheck(withFund, back({ note: "From savings #gift" }), now));
		expect(plan.entry.parts).toEqual([{ envelopeId: "gift", cents: 15_000 }]);
		expect(plan.entry.envelopeId).toBeUndefined();
		// The same tag and the same pick agree; a tag for another envelope next to a fund pick does not.
		expect(
			planned(ledgerAddCheck(withFund, back({ note: "From savings #gift", envelopeId: "gift" }), now)).entry
				.parts,
		).toEqual([{ envelopeId: "gift", cents: 15_000 }]);
	});

	it("still ignores a budget envelope's #tag in money in, even next to a fund", () => {
		expect(planned(ledgerAddCheck(withFund, back({ note: "Refund #groceries" }), now)).entry.parts).toEqual(
			[],
		);
		expect(
			planned(ledgerAddCheck(withFund, back({ note: "Refund #groceries #gift" }), now)).entry.parts,
		).toEqual([]);
	});

	it("refuses a budget envelope picked for money in, fund or no fund in the household", () => {
		const r = failed(ledgerAddCheck(withFund, back({ envelopeId: "groceries" }), now));
		expect(r.problems).toEqual([{ field: "envelope", message: INCOME_FUND_ONLY }]);
	});

	it("refuses a note's #tag that names another fund than the one picked", () => {
		const two = weekly("trip", "Trip fund", 0, {
			kind: "fund",
			builtIn: false,
			cadence: { kind: "custom", start: d("2026-11-01"), end: d("2027-01-31"), cents: 50_000 },
		});
		const s = {
			...withFund,
			ledger: { ...withFund.ledger, envelopes: [...withFund.ledger.envelopes, two] },
			tagVocabulary: {
				...withFund.tagVocabulary,
				envelopes: [...withFund.tagVocabulary.envelopes, { tag: "trip", envelopeId: "trip" }],
			},
		};
		const r = failed(ledgerAddCheck(s, back({ note: "From savings #trip", envelopeId: "gift" }), now));
		expect(r.problems).toEqual([
			{ field: "note", message: "The note's #tag and the envelope you picked don't match. Use just one." },
		]);
	});

	it("only a custom fund takes money in: a weekly envelope marked as a fund does not", () => {
		const odd = weekly("odd", "Odd one", 10_000, { kind: "fund", builtIn: false });
		const s = ledgerOf({ envelopes: [groceries, odd] });
		expect(ledgerAddForm(s, now).incomeEnvelopeOptions).toEqual([{ value: "", label: "No envelope" }]);
		const r = failed(ledgerAddCheck(s, back({ envelopeId: "odd" }), now));
		expect(r.problems).toEqual([{ field: "envelope", message: INCOME_FUND_ONLY }]);
	});

	it("a fund that doesn't cover the day can't take money in on it", () => {
		const r = failed(ledgerAddCheck(withFund, back({ envelopeId: "gift", date: "2026-10-31" }), now));
		expect(r.problems.map((p) => p.field)).toContain("day");
	});
});

describe("whose transaction it is (MR-114)", () => {
	it("offers each person who signs in, then the household", () => {
		expect(ledgerAddForm(snapshot, now).ownerOptions).toEqual([
			{ value: "gomez", label: "Gomez" },
			{ value: "morticia", label: "Morticia" },
			{ value: "household", label: "Household" },
		]);
	});

	it("gives it to the person picked, while the one adding it stays its maker", () => {
		const plan = planned(ledgerAddCheck(snapshot, charge({ ownerId: "morticia" }), now));
		expect(plan.entry.ownerId).toBe("morticia");
		expect(plan.entry.createdBy).toBe("gomez");
		expect(plan.confirmation).toBe(
			"Added. Coffee, −$12.50, Thu Dec 3, for Morticia. It is Charged (it has happened; the bank doesn't show it yet).",
		);
	});

	it("can give it to the household", () => {
		const plan = planned(ledgerAddCheck(snapshot, charge({ ownerId: "household" }), now));
		expect(plan.entry.ownerId).toBe("household");
		expect(plan.confirmation).toContain("Thu Dec 3, for the household. It is Charged");
	});

	it("keeps it the adder's when nobody is picked, and says nothing extra", () => {
		const plan = planned(ledgerAddCheck(snapshot, charge(), now));
		expect(plan.entry.ownerId).toBe("gomez");
		expect(plan.confirmation).toContain("Thu Dec 3. It is Charged");
	});

	it("takes the note's owner tag when nobody is picked, and a pick that agrees with it", () => {
		const tagged = charge({ note: "Coffee #morticia" });
		expect(planned(ledgerAddCheck(snapshot, tagged, now)).entry.ownerId).toBe("morticia");
		const both = ledgerAddCheck(snapshot, { ...tagged, ownerId: "morticia" }, now);
		expect(planned(both).entry.ownerId).toBe("morticia");
	});

	it("refuses a pick that disagrees with the note's owner tag, on the note", () => {
		const r = failed(ledgerAddCheck(snapshot, charge({ note: "Coffee #morticia", ownerId: "gomez" }), now));
		expect(r.problems).toEqual([{ field: "note", message: OWNER_TAG_MISMATCH }]);
		expect(r.firstField).toBe("note");
	});

	it("refuses a person who isn't in the household", () => {
		const r = failed(ledgerAddCheck(snapshot, charge({ ownerId: "lurch" }), now));
		expect(r.problems).toEqual([{ field: "note", message: OWNER_UNKNOWN }]);
		expect(r.summary).toBe("Nothing was added. Fix the 1 marked field and try again.");
	});

	it("says every problem at once, the fields' and the owner's", () => {
		const r = failed(ledgerAddCheck(snapshot, charge({ amountText: "0", ownerId: "lurch" }), now));
		expect(r.problems.map((p) => p.field)).toEqual(["amount", "note"]);
		expect(r.firstField).toBe("amount");
		expect(r.summary).toBe("Nothing was added. Fix the 2 marked fields and try again.");
	});

	it("keeps the form's order: the owner's problem sits at the note, above the day's", () => {
		const r = failed(ledgerAddCheck(snapshot, charge({ date: "2020-01-01", ownerId: "lurch" }), now));
		expect(r.problems.map((p) => p.field)).toEqual(["note", "day"]);
		expect(r.firstField).toBe("note");
	});
});
