import { describe, expect, it } from "vitest";
import {
	needsNoteRows,
	needsPaymentNote,
	paymentAppOf,
	paymentNote,
	parseIsoDate,
	type PaymentCandidate,
	type TagVocabulary,
} from "../src/index.ts";

const d = parseIsoDate;
const vocabulary: TagVocabulary = {
	envelopes: [{ tag: "groceries", envelopeId: "groceries" }],
	owners: [
		{ tag: "gomez", ownerId: "gomez" },
		{ tag: "morticia", ownerId: "morticia" },
	],
};

describe("paymentAppOf", () => {
	it("finds the app by whole word", () => {
		expect(paymentAppOf("Venmo")).toBe("Venmo");
		expect(paymentAppOf("VENMO payment 123")).toBe("Venmo");
		expect(paymentAppOf("Sent via Venmo to the sitter")).toBe("Venmo");
		expect(paymentAppOf("Venmonster")).toBeUndefined();
		expect(paymentAppOf("Hemlock & Co.")).toBeUndefined();
	});

	it("treats any other payment text as ordinary text: Venmo is the only app", () => {
		expect(paymentAppOf("Bank transfer 123")).toBeUndefined();
		expect(paymentAppOf("WIRE")).toBeUndefined();
	});
});

describe("needsPaymentNote", () => {
	it.each([
		"Venmo",
		"Venmo payment",
		"Venmo cashout",
		"Venmo payment from 12345",
		"VENMO #household",
		"venmo - sent",
	])("%j needs one", (note) => {
		expect(needsPaymentNote(note)).toBe(true);
	});
	it.each([
		"Venmo - Wednesday - swim",
		"Venmo rent",
		"Hemlock & Co.",
		"",
		"Venmo for tutor #groceries",
		"Bank transfer",
		"Wire payment from 12345",
	])("%j doesn't", (note) => {
		expect(needsPaymentNote(note)).toBe(false);
	});
});

describe("needsNoteRows", () => {
	const entry = (id: string, date: string, amountCents: number, note: string): PaymentCandidate => ({
		id,
		date: d(date),
		amountCents,
		note,
	});
	const today = d("2026-12-03");

	it("lists the last 45 days through today, both directions, oldest first", () => {
		const rows = needsNoteRows(
			[
				entry("c", "2026-12-03", 500, "Venmo payment"),
				entry("a", "2026-10-19", -900, "Venmo"),
				entry("b", "2026-11-10", -1_000, "Venmo"),
				entry("tomorrow", "2026-12-04", -100, "Venmo"),
				entry("old", "2026-10-18", -100, "Venmo"),
				entry("noted", "2026-11-11", -100, "Venmo - tutor"),
			],
			today,
		);
		expect(rows.map((r) => [r.entryId, r.direction, r.cents, r.amountCents])).toEqual([
			["a", "sent", 900, -900],
			["b", "sent", 1_000, -1_000],
			["c", "received", 500, 500],
		]);
	});

	it("leaves a line that names no payment app out: it is ordinary bank text", () => {
		expect(
			needsNoteRows(
				[entry("z", "2026-12-01", -500, "Wire"), entry("w", "2026-12-01", 500, "Bank transfer")],
				today,
			),
		).toEqual([]);
	});

	it("calls a payment of nothing received", () => {
		expect(needsNoteRows([entry("z", "2026-12-01", 0, "Venmo")], today).map((r) => r.direction)).toEqual([
			"received",
		]);
	});

	it("keeps entries on the same day in the order given", () => {
		const rows = needsNoteRows(
			[entry("x", "2026-12-01", -1, "Venmo"), entry("y", "2026-12-01", -2, "Venmo payment")],
			today,
		);
		expect(rows.map((r) => r.entryId)).toEqual(["x", "y"]);
	});
});

describe("paymentNote", () => {
	it("writes '<App> - <what>' with spaces tidied", () => {
		expect(paymentNote("Venmo", "  swim   lessons ", vocabulary)).toEqual({ note: "Venmo - swim lessons" });
		expect(paymentNote("Venmo payment", "tutor", vocabulary)).toEqual({ note: "Venmo - tutor" });
	});

	it("uses 'Payment' when the old note names no app", () => {
		expect(paymentNote("", "tutor", vocabulary)).toEqual({ note: "Payment - tutor" });
	});

	it("keeps the old tags once, in order, case-insensitively", () => {
		expect(paymentNote("Venmo #groceries:5 #Household", "milk #household", vocabulary)).toEqual({
			note: "Venmo - milk #household #groceries:5",
		});
	});

	it("lets an owner tag in the new text replace the old owner tag, and keeps other tags", () => {
		expect(paymentNote("Venmo #gomez #groceries", "tutor #morticia", vocabulary)).toEqual({
			note: "Venmo - tutor #morticia #groceries",
		});
		expect(paymentNote("Venmo #gomez", "tutor", vocabulary)).toEqual({ note: "Venmo - tutor #gomez" });
	});

	it("asks for a reason, and not a long one", () => {
		expect(paymentNote("Venmo", "   ", vocabulary)).toEqual({ problem: "Type what it was for." });
		expect(paymentNote("Venmo", "x".repeat(100), vocabulary)).toEqual({ note: `Venmo - ${"x".repeat(100)}` });
		expect(paymentNote("Venmo", "x".repeat(101), vocabulary)).toEqual({
			problem: "Keep it under 100 characters.",
		});
	});
});
