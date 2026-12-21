import { describe, expect, it } from "vitest";
import {
	BILL_NOT_FOUND,
	OCCURRENCE_SET_MONTH_WORDS,
	billOccurrenceInMonth,
	nextBillOccurrence,
	RULE_AMOUNT_QUESTION,
	buildForecast,
	occurrenceEditCheck,
	occurrenceForm,
	ruleAmountQuestion,
	ruleAmountRequest,
	recurringBasis,
	type ForecastRecurring,
	type LedgerSnapshot,
	type OccurrenceOverride,
	type RecurringRecord,
	type Schedule,
} from "../src/index.ts";
import { ledgerColumn, ledgerContext } from "../src/ledger-columns.ts";
import { d, ledgerOf, now, today } from "./ledger-fixture.ts";

// A variable bill that follows the last posted charge (MR-255), and the question after a date's amount changes (MR-256).
const monthly: Schedule = { unit: "month", every: 1, day: 20, start: d("2026-01-20"), shift: "none" };
const water = (over: Partial<ForecastRecurring> = {}): ForecastRecurring => ({
	id: "water",
	name: "Water works",
	amountCents: -7_800,
	schedule: monthly,
	kind: "variable bill",
	...over,
});

const lineOf = (item: ForecastRecurring, overrides: readonly OccurrenceOverride[] = []) => {
	const f = buildForecast({
		today,
		openingCents: 100_000,
		entries: [],
		recurring: [item],
		envelopes: [],
		moves: [],
		overrides,
	});
	return f.days.flatMap((day) => day.lines).find((l) => l.kind === "recurring");
};

describe("a variable bill plans the last posted charge (MR-255)", () => {
	it("uses the last charge when it differs from the rule, and says what the rule is", () => {
		const line = lineOf(water({ lastActualCents: -8_450 }));
		expect(line).toMatchObject({ amountCents: -8_450, variable: true, lastCharge: { ruleCents: -7_800 } });
	});

	it("uses the rule when the last charge is the rule's amount or there is none", () => {
		expect(lineOf(water({ lastActualCents: -7_800 }))).toMatchObject({ amountCents: -7_800 });
		expect(lineOf(water())).toMatchObject({ amountCents: -7_800, variable: true });
		expect(lineOf(water({ lastActualCents: -7_800 }))).not.toHaveProperty("lastCharge");
	});

	it("never uses it for a bill that is not variable, or when the sign is the other way", () => {
		const fixed = lineOf(water({ kind: "fixed", lastActualCents: -8_450 }));
		expect(fixed).toMatchObject({ amountCents: -7_800 });
		expect(fixed).not.toHaveProperty("variable");
		expect(fixed).not.toHaveProperty("lastCharge");
		expect(lineOf(water({ lastActualCents: 8_450 }))).toMatchObject({ amountCents: -7_800 });
		expect(lineOf(water({ lastActualCents: 8_450 }))).not.toHaveProperty("lastCharge");
	});

	it("lets a person's change for one date win over the last charge", () => {
		const override: OccurrenceOverride = {
			itemId: "water",
			scheduled: d("2026-12-20"),
			action: "override",
			amountCents: -9_900,
		};
		const line = lineOf(water({ lastActualCents: -8_450 }), [override]);
		expect(line).toMatchObject({ amountCents: -9_900, rule: { amountCents: -7_800 } });
		expect(line).not.toHaveProperty("lastCharge");
		// A change of the name alone keeps the last charge as the amount.
		const renamed = lineOf(water({ lastActualCents: -8_450 }), [
			{ ...override, amountCents: -8_450, name: "H2O" },
		]);
		expect(renamed).toMatchObject({ amountCents: -8_450, name: "H2O" });
	});
});

const snapshotOf = (item: ForecastRecurring): LedgerSnapshot => ledgerOf({ recurring: [item] });
const ref = { itemId: "water", scheduled: d("2026-12-20") };

describe("the Ledger line and form for a variable bill", () => {
	it("says the amount is the last charge, and the form offers to set this month's amount", () => {
		const snapshot = snapshotOf(water({ lastActualCents: -8_450 }));
		const form = occurrenceForm(snapshot, ref, now);
		expect(form).toMatchObject({
			variable: true,
			saveLabel: OCCURRENCE_SET_MONTH_WORDS,
			ruleAmountCents: -7_800,
			values: { amountText: "84.50" },
			lastChargeWords: "Planned at the last charge, −$84.50. The schedule says −$78.00.",
		});
		const entry = ledgerColumn(ledgerContext(snapshot, now), d("2026-12-20")).entries.find(
			(e) => e.occurrence,
		);
		expect(entry?.occurrence).toMatchObject({
			changed: false,
			lastChargeWords: "Planned at the last charge. The schedule says −$78.00.",
		});
	});

	it("keeps Save for this date only on a bill that is not variable, with no last-charge words", () => {
		const form = occurrenceForm(snapshotOf(water({ kind: "fixed" })), ref, now);
		expect(form).toMatchObject({
			variable: false,
			saveLabel: "Save for this date only",
			ruleAmountCents: -7_800,
		});
		expect(form).not.toHaveProperty("lastChargeWords");
	});

	it("compares a typed amount with the rule, not the last charge", () => {
		const snapshot = snapshotOf(water({ lastActualCents: -8_450 }));
		const typedRule = occurrenceEditCheck(
			snapshot,
			{ ...ref, amountText: "78.00", name: "Water works", date: "2026-12-20" },
			now,
		);
		// Typing the rule's amount while the line shows the last charge is a change to nothing: the rule is back.
		expect(typedRule).toMatchObject({ ok: false, kind: "same" });
		const typedOther = occurrenceEditCheck(
			snapshot,
			{ ...ref, amountText: "90.00", name: "Water works", date: "2026-12-20" },
			now,
		);
		expect(typedOther).toMatchObject({ ok: true, plan: { kind: "edit", override: { amountCents: -9_000 } } });
	});
});

describe("Update the recurring amount from now on? (MR-256)", () => {
	const form = () => {
		const f = occurrenceForm(snapshotOf(water()), ref, now);
		if (f === undefined) throw new Error("no form");
		return f;
	};

	it("asks when the saved amount is not the rule's, with the two answers' words", () => {
		const q = ruleAmountQuestion(form(), "90.00");
		expect(q).toMatchObject({
			...ref,
			newCents: 9_000,
			ruleCents: 7_800,
			question: RULE_AMOUNT_QUESTION,
			detail: "This date is now −$90.00. The recurring amount is −$78.00.",
			yesLabel: "Yes, update the recurring amount",
			noLabel: "No, just this time",
		});
		expect(RULE_AMOUNT_QUESTION).toBe("Update the recurring amount from now on?");
	});

	it("does not ask when it is the rule's amount, zero, or not an amount", () => {
		expect(ruleAmountQuestion(form(), "78.00")).toBeUndefined();
		expect(ruleAmountQuestion(form(), "78")).toBeUndefined();
		expect(ruleAmountQuestion(form(), "0")).toBeUndefined();
		expect(ruleAmountQuestion(form(), "abc")).toBeUndefined();
		expect(ruleAmountQuestion(form(), "")).toBeUndefined();
	});

	it("keeps the way the money goes: money in reads without a minus", () => {
		const pay = {
			id: "gig",
			name: "Gig money",
			amountCents: 20_000,
			schedule: monthly,
			kind: "income" as const,
		};
		const f = occurrenceForm(snapshotOf(pay), { itemId: "gig", scheduled: d("2026-12-20") }, now);
		expect(f && ruleAmountQuestion(f, "250")).toMatchObject({
			detail: "This date is now $250.00. The recurring amount is $200.00.",
		});
	});
});

describe("the save that updates the amount from now on (MR-256)", () => {
	const record: RecurringRecord = {
		id: "water",
		name: "Water works",
		amountCents: -7_800,
		kind: "variable bill",
		schedule: monthly,
		entriesAhead: 0,
	};

	it("is the Recurring page's own change: the item's fields, the new size, the day it takes over", () => {
		const request = ruleAmountRequest(record, 9_000, d("2026-12-20"), today);
		expect(request).toEqual({
			id: "water",
			basis: recurringBasis(record),
			name: "Water works",
			amountCents: -9_000,
			kind: "variable bill",
			schedule: { ...monthly, start: d("2026-12-20") },
		});
	});

	it("never starts before today, and keeps money in positive", () => {
		expect(ruleAmountRequest(record, 9_000, d("2026-11-01"), today).schedule.start).toBe(today);
		const income = { ...record, amountCents: 20_000, kind: "income" as const };
		expect(ruleAmountRequest(income, 25_000, d("2026-12-20"), today).amountCents).toBe(25_000);
	});

	it("starts the day after the item's first day when that day is still ahead", () => {
		const ahead = { ...record, schedule: { ...monthly, start: d("2026-12-30") } };
		expect(ruleAmountRequest(ahead, 9_000, d("2026-12-05"), today).schedule.start).toBe(d("2026-12-31"));
	});

	it("keeps a paycheck flag and an end day", () => {
		const paid: RecurringRecord = {
			...record,
			amountCents: 145_000,
			kind: "income",
			paycheck: "paycheck",
			schedule: { ...monthly, end: d("2027-06-20") },
		};
		const request = ruleAmountRequest(paid, 150_000, d("2026-12-20"), today);
		expect(request).toMatchObject({ paycheck: "paycheck", schedule: { end: d("2027-06-20") } });
	});
});

describe("nextBillOccurrence (MR-258)", () => {
	const crypt: ForecastRecurring = {
		id: "crypt",
		name: "Crypt insurance",
		amountCents: -12_000,
		schedule: monthly,
		kind: "fixed",
	};
	const cryptTwo: ForecastRecurring = { ...crypt, id: "crypt-two", name: "Crypt insurance" };
	const gym: ForecastRecurring = {
		id: "gym",
		name: "Cryptic gym",
		amountCents: -4_000,
		schedule: { ...monthly, day: 25 },
		kind: "subscription",
	};
	const pay: ForecastRecurring = {
		id: "pay",
		name: "Gallery pay",
		amountCents: 145_000,
		schedule: monthly,
		paycheck: "paycheck",
		kind: "income",
	};
	const snap = (items: ForecastRecurring[], overrides: OccurrenceOverride[] = []): LedgerSnapshot => {
		const base = ledgerOf({ recurring: items });
		return { ...base, ledger: { ...base.ledger, overrides } };
	};

	it("finds the next planned date by the whole name first, whatever the case or spacing", () => {
		expect(nextBillOccurrence(snap([crypt, gym]), "  CRYPT   insurance ", now)).toEqual({
			ok: true,
			ref: { itemId: "crypt", scheduled: d("2026-12-20") },
			name: "Crypt insurance",
			date: d("2026-12-20"),
			amountCents: -12_000,
		});
	});

	it("skips a date that was skipped, and follows a date that was moved", () => {
		const skipped: OccurrenceOverride = { itemId: "crypt", scheduled: d("2026-12-20"), action: "skip" };
		expect(nextBillOccurrence(snap([crypt], [skipped]), "crypt", now)).toMatchObject({
			ok: true,
			ref: { scheduled: d("2027-01-20") },
		});
		const moved: OccurrenceOverride = {
			itemId: "crypt",
			scheduled: d("2026-12-20"),
			action: "override",
			day: d("2026-12-22"),
			amountCents: -13_000,
		};
		expect(nextBillOccurrence(snap([crypt], [moved]), "crypt", now)).toMatchObject({
			ok: true,
			date: d("2026-12-22"),
			amountCents: -13_000,
		});
	});

	it("matches part of a name only when no whole name does, and asks when two names fit", () => {
		expect(nextBillOccurrence(snap([crypt, gym]), "crypt insurance", now)).toMatchObject({ ok: true });
		expect(nextBillOccurrence(snap([gym]), "gym", now)).toMatchObject({ ok: true, name: "Cryptic gym" });
		expect(nextBillOccurrence(snap([crypt, gym]), "crypt", now)).toEqual({
			ok: false,
			message: 'More than one bill fits "crypt": Crypt insurance, Cryptic gym. Type more of the name.',
		});
	});

	it("takes the earlier date of two items with one name", () => {
		const later: ForecastRecurring = { ...cryptTwo, schedule: { ...monthly, day: 5 } };
		expect(nextBillOccurrence(snap([crypt, later]), "crypt insurance", now)).toMatchObject({
			ok: true,
			ref: { itemId: "crypt-two", scheduled: d("2026-12-05") },
		});
	});

	it("never takes a paycheck or money in, and says so when nothing fits or nothing was typed", () => {
		expect(nextBillOccurrence(snap([pay]), "gallery pay", now)).toEqual({
			ok: false,
			message: BILL_NOT_FOUND("gallery pay"),
		});
		expect(nextBillOccurrence(snap([crypt]), "   ", now)).toEqual({
			ok: false,
			message: "Say which bill, like /bill Water 84.50.",
		});
	});
});

describe("billOccurrenceInMonth (MR-340)", () => {
	const power: ForecastRecurring = {
		id: "power",
		name: "Cobweb Power",
		amountCents: -9_000,
		schedule: { ...monthly, day: 20 },
		kind: "variable bill",
	};
	const snap = (items: ForecastRecurring[], overrides: OccurrenceOverride[] = []): LedgerSnapshot => {
		const base = ledgerOf({ recurring: items });
		return { ...base, ledger: { ...base.ledger, overrides } };
	};

	it("finds the one planned date of that item in that month", () => {
		expect(billOccurrenceInMonth(snap([power]), "power", "2026-12", now)).toEqual({
			ok: true,
			ref: { itemId: "power", scheduled: d("2026-12-20") },
			name: "Cobweb Power",
			date: d("2026-12-20"),
			amountCents: -9_000,
		});
		expect(billOccurrenceInMonth(snap([power]), "power", "2027-01", now)).toMatchObject({
			ok: true,
			ref: { scheduled: d("2027-01-20") },
		});
	});

	it("finds nothing for another month, another item, a skipped date or a date already gone by", () => {
		const skip: OccurrenceOverride = { itemId: "power", scheduled: d("2026-12-20"), action: "skip" };
		expect(billOccurrenceInMonth(snap([power], [skip]), "power", "2026-12", now)).toEqual({
			ok: false,
			reason: "none",
		});
		expect(billOccurrenceInMonth(snap([power]), "water", "2026-12", now)).toEqual({
			ok: false,
			reason: "none",
		});
		expect(billOccurrenceInMonth(snap([power]), "power", "2026-11", now)).toEqual({
			ok: false,
			reason: "none",
		});
	});

	it("keeps the name a person already gave that date, so a rewrite of the amount does not lose it", () => {
		const renamed: OccurrenceOverride = {
			itemId: "power",
			scheduled: d("2026-12-20"),
			action: "override",
			name: "Power (winter)",
		};
		const found = billOccurrenceInMonth(snap([power], [renamed]), "power", "2026-12", now);
		expect(found).toMatchObject({ ok: true, name: "Power (winter)" });
	});

	it("never picks one of exactly two dates in the month", () => {
		const everyOther: ForecastRecurring = {
			...power,
			schedule: { unit: "week", every: 2, weekday: 5, start: d("2026-12-01"), shift: "none" },
		};
		const first = billOccurrenceInMonth(snap([everyOther]), "power", "2026-12", now);
		expect(first).toEqual({ ok: false, reason: "many" });
	});

	it("never picks one of many dates in the month, and never a paycheck", () => {
		const twice: ForecastRecurring = {
			...power,
			schedule: { unit: "week", every: 1, weekday: 5, start: d("2026-12-01"), shift: "none" },
		};
		expect(billOccurrenceInMonth(snap([twice]), "power", "2026-12", now)).toEqual({
			ok: false,
			reason: "many",
		});
		const pay: ForecastRecurring = {
			id: "pay",
			name: "Gallery pay",
			amountCents: 145_000,
			schedule: monthly,
			paycheck: "paycheck",
			kind: "income",
		};
		expect(billOccurrenceInMonth(snap([pay]), "pay", "2026-12", now)).toEqual({ ok: false, reason: "none" });
	});
});
