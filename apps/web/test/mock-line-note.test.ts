import { describe, expect, it } from "vitest";
import { LINE_NOTE_WORDS } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { createMockDataSource } from "../src/data/mock-data-source.ts";

// The mock's own cases for a person's note (MR-270 to MR-272): the shared contract test runs the same promises on any source; this
// covers what only the demo's data has (Morticia's Private gift line, a bank line, a Venmo line).

const source = (as: "admin" | "member") => createMockDataSource({ as, now: demoNow });
let n = 0;
const rid = () => `mock-note-request-${String((n += 1)).padStart(4, "0")}`;

describe("the mock's notes", () => {
	it("refuses a note on someone else's Private line and keeps the Admin's view of it free of notes", async () => {
		const admin = source("admin");
		const snapshot = await admin.ledgerSnapshot();
		const gift = snapshot.ledger.entries.find((e) => e.note === "Private transaction");
		if (gift === undefined) throw new Error("the demo has a Private line the Admin can't read");
		expect(await admin.saveLineNote({ entryId: gift.id, note: "Peek", requestId: rid() })).toEqual({
			ok: false,
			message: LINE_NOTE_WORDS.privateLine,
		});
		expect((await admin.ledgerSnapshot()).entryFacts.find((f) => f.entryId === gift.id)).not.toHaveProperty(
			"userNote",
		);
	});

	it("takes a note on a bank line the Member can read, and the bank line's own name stays", async () => {
		const member = source("member");
		const snapshot = await member.ledgerSnapshot();
		const bank = snapshot.entryFacts.find((f) => f.source === "bank" && f.confirmed);
		if (bank === undefined) throw new Error("the demo has a locked bank line");
		const name = snapshot.ledger.entries.find((e) => e.id === bank.entryId)?.note;
		expect(
			await member.saveLineNote({ entryId: bank.entryId, note: "Mine", requestId: rid() }),
		).toMatchObject({
			ok: true,
			repeat: false,
		});
		const after = await member.ledgerSnapshot();
		expect(after.entryFacts.find((f) => f.entryId === bank.entryId)?.userNote).toBe("Mine");
		expect(after.ledger.entries.find((e) => e.id === bank.entryId)?.note).toBe(name);
	});

	it("a request id is for one kind of write and the broken source can't save", async () => {
		const member = source("member");
		const bank = (await member.ledgerSnapshot()).entryFacts.find((f) => f.source === "bank");
		if (bank === undefined) throw new Error("the demo has a bank line");
		const id = rid();
		expect((await member.saveLineNote({ entryId: bank.entryId, note: "a", requestId: id })).ok).toBe(true);
		await expect(
			member.reorderLedgerDay({ day: "2026-12-03", expected: [], requestId: id }),
		).rejects.toMatchObject({
			status: 409,
		});
		const broken = createMockDataSource({ scenario: "error" });
		await expect(broken.saveLineNote({ entryId: "x", note: "a", requestId: rid() })).rejects.toBeDefined();
	});
});
