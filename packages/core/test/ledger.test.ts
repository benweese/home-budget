import { describe, expect, it } from "vitest";
import {
	defaultFacts,
	factsOf,
	isWithheldFrom,
	PRIVATE_DESCRIPTION,
	redactLedgerFor,
	type LedgerEntryFacts,
} from "../src/index.ts";
import { entry, ledgerOf } from "./ledger-fixture.ts";

describe("entry facts", () => {
	it("an entry with none reads as typed, unconfirmed and nobody's secret", () => {
		const e = entry("2026-12-02", -1_000);
		const snapshot = ledgerOf({ entries: [e] });
		expect(factsOf(snapshot, e.id)).toEqual({ entryId: e.id, source: "typed", confirmed: false });
		expect(defaultFacts("x")).toEqual({ entryId: "x", source: "typed", confirmed: false });
	});

	it("finds the facts by entry id", () => {
		const a = entry("2026-12-02", -1_000);
		const b = entry("2026-12-02", -2_000);
		const facts: LedgerEntryFacts[] = [
			{ entryId: a.id, source: "typed", confirmed: false },
			{ entryId: b.id, source: "bank", confirmed: true, ownerId: "morticia" },
		];
		expect(factsOf(ledgerOf({ entries: [a, b], facts }), b.id)).toEqual(facts[1]);
	});
});

describe("who a description is withheld from", () => {
	it("everyone but the person who ticked Private", () => {
		const facts: LedgerEntryFacts = {
			entryId: "x",
			source: "typed",
			confirmed: false,
			privateBy: "morticia",
		};
		expect(isWithheldFrom(facts, "morticia")).toBe(false);
		expect(isWithheldFrom(facts, "gomez")).toBe(true);
	});

	it("nobody, when it isn't private", () => {
		expect(isWithheldFrom(defaultFacts("x"), "gomez")).toBe(false);
	});
});

describe("redactLedgerFor", () => {
	const gift = entry("2026-12-04", -4_800, { note: "Birthday present #shopping", parts: [] });
	const plain = entry("2026-12-04", -900, { note: "Coffee" });
	const snapshot = ledgerOf({
		entries: [gift, plain],
		facts: [
			{ entryId: gift.id, source: "typed", confirmed: false, privateBy: "morticia", createdBy: "morticia" },
			{ entryId: plain.id, source: "typed", confirmed: false },
		],
	});
	const noteOf = (s: typeof snapshot, id: string): string | undefined =>
		s.ledger.entries.find((e) => e.id === id)?.note;

	it("withholds the whole note from the other person and keeps everything else", () => {
		const forGomez = redactLedgerFor(snapshot, "gomez");
		expect(PRIVATE_DESCRIPTION).toBe("Private transaction");
		expect(noteOf(forGomez, gift.id)).toBe("Private transaction");
		const seen = forGomez.ledger.entries.find((e) => e.id === gift.id);
		expect(seen).toMatchObject({ date: "2026-12-04", amountCents: -4_800, status: "charged" });
		expect(noteOf(forGomez, plain.id)).toBe("Coffee");
		expect(forGomez.entryFacts).toEqual(snapshot.entryFacts);
	});

	it("leaves the note with the person who ticked it", () => {
		const forMorticia = redactLedgerFor(snapshot, "morticia");
		expect(noteOf(forMorticia, gift.id)).toBe("Birthday present #shopping");
	});

	it("is the same snapshot when nothing is withheld, and never edits its input", () => {
		const open = ledgerOf({ entries: [plain] });
		expect(redactLedgerFor(open, "gomez")).toBe(open);
		redactLedgerFor(snapshot, "gomez");
		expect(noteOf(snapshot, gift.id)).toBe("Birthday present #shopping");
	});

	it("goes by the person named, not the snapshot's viewer", () => {
		expect(noteOf(redactLedgerFor({ ...snapshot, viewerId: "morticia" }, "gomez"), gift.id)).toBe(
			"Private transaction",
		);
	});
});
