import { describe, expect, it } from "vitest";
import { parseIsoDate, type NeedsNoteRow, type UpdatedAt } from "@home-budget/core";
import { noteRowLabel, noteRowSaveName, updatedLine } from "../src/pages/spend/words.ts";

const at = (daysAgo: number, hour: number, minute: number): UpdatedAt => ({
	date: parseIsoDate("2026-12-01"),
	weekday: 2,
	hour,
	minute,
	daysAgo,
});

describe("updatedLine", () => {
	it("says today, yesterday, or the day, with a 12-hour time", () => {
		expect(updatedLine(at(0, 9, 2))).toBe("Updated today, 9:02 AM");
		expect(updatedLine(at(1, 18, 30))).toBe("Updated yesterday, 6:30 PM");
		expect(updatedLine(at(2, 0, 5))).toBe("Updated Tue, Dec 1, 12:05 AM");
		expect(updatedLine(at(5, 12, 0))).toBe("Updated Tue, Dec 1, 12:00 PM");
	});

	it("says so when there has never been a live run", () => {
		expect(updatedLine(undefined)).toBe("Not updated yet");
	});
});

const row: NeedsNoteRow = {
	entryId: "e1",
	app: "Venmo",
	date: parseIsoDate("2026-11-28"),
	direction: "sent",
	cents: 2000,
	amountCents: -2000,
};

describe("needs-a-note row words", () => {
	it("names the app, what moved and the day in the visible label", () => {
		expect(noteRowLabel(row)).toBe("What was the Venmo payment for? (sent $20.00 on Sat, Nov 28)");
		expect(noteRowLabel({ ...row, app: "Zelle", direction: "received", cents: 6500 })).toBe(
			"What was the Zelle payment for? (received $65.00 on Sat, Nov 28)",
		);
	});

	it("gives Save a longer name that starts with the visible word", () => {
		expect(noteRowSaveName(row)).toBe("Save note for Venmo, sent $20.00 on Sat, Nov 28");
	});
});
