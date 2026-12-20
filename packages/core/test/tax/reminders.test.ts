import { describe, expect, it } from "vitest";
import { parseIsoDate, remindersFor, type TaxItem } from "../../src/index.ts";

const d = parseIsoDate;
const item = (id: string, status: TaxItem["status"], label = id): TaxItem => ({
	id,
	formKind: "w2",
	label,
	holder: "household",
	status,
	whereItLives: "",
	carriedFrom: false,
});
const items = [
	item("a", "expected", "Example Works"),
	item("b", "received", "Sample Bakery"),
	item("c", "entered", "Example Savings"),
];
const on = (today: string, list: readonly TaxItem[] = items, appointment?: string) =>
	remindersFor(2025, d(today), list, appointment === undefined ? undefined : d(appointment));

describe("remindersFor (MR-450)", () => {
	it("is quiet before nothing is left to ask for", () => {
		expect(on("2026-01-02", [item("c", "entered"), item("b", "received")])).toEqual([]);
		expect(on("2026-01-02", [])).toEqual([]);
	});

	it("starts with the kickoff on Jan 2 of the filing year, listing what is still expected", () => {
		expect(on("2025-12-03").map((r) => [r.id, r.state])).toEqual([
			["kickoff", "upcoming"],
			["missing_docs", "upcoming"],
		]);
		const [kickoff] = on("2026-01-02");
		expect(kickoff).toEqual({
			id: "kickoff",
			date: "2026-01-02",
			state: "due",
			itemIds: ["a"],
			title: "Tax season kickoff",
			text: "Due Fri, Jan 2. Tax season is starting: ask for the forms. Still expected (1 form): Example Works.",
		});
	});

	it("is upcoming the day before, due on the day and six days after, overdue from the seventh", () => {
		const state = (today: string) => on(today).find((r) => r.id === "kickoff")?.state;
		expect(state("2026-01-01")).toBe("upcoming");
		expect(state("2026-01-02")).toBe("due");
		expect(state("2026-01-08")).toBe("due");
		expect(state("2026-01-09")).toBe("overdue");
		expect(on("2026-01-09").find((r) => r.id === "kickoff")?.text).toMatch(/^Overdue since Fri, Jan 2\./);
		expect(on("2026-01-01").find((r) => r.id === "kickoff")?.text).toMatch(/^Coming up Fri, Jan 2\./);
	});

	it("hands the kickoff over to the missing-forms check on Feb 15", () => {
		expect(on("2026-02-14").map((r) => r.id)).toEqual(["kickoff", "missing_docs"]);
		expect(on("2026-02-14").find((r) => r.id === "missing_docs")?.state).toBe("upcoming");
		expect(on("2026-02-15").map((r) => r.id)).toEqual(["missing_docs"]);
		const [missing] = on("2026-02-15");
		expect(missing).toMatchObject({
			state: "due",
			itemIds: ["a"],
			text: "Due Sun, Feb 15. Time to chase the missing forms. Still expected (1 form): Example Works.",
		});
		expect(on("2026-02-22")[0]?.state).toBe("overdue");
		expect(on("2026-02-21")[0]?.state).toBe("due");
	});

	it("words several forms", () => {
		const list = [item("a", "expected", "One"), item("b", "expected", "Two")];
		expect(on("2026-02-15", list)[0]?.text).toBe(
			"Due Sun, Feb 15. Time to chase the missing forms. Still expected (2 forms): One, Two.",
		);
	});

	it("reminds a week before the appointment about every form not yet entered, until the day is over", () => {
		expect(on("2026-03-01", items, "2026-03-14").find((r) => r.id === "appointment")?.state).toBe("upcoming");
		expect(on("2026-03-01", items).some((r) => r.id === "appointment")).toBe(false);
		const upcoming = on("2026-03-06", items, "2026-03-14").find((r) => r.id === "appointment");
		expect(upcoming).toMatchObject({ state: "upcoming", date: "2026-03-07", itemIds: ["a", "b"] });
		const due = on("2026-03-07", items, "2026-03-14").find((r) => r.id === "appointment");
		expect(due?.state).toBe("due");
		expect(due?.text).toBe(
			"Due Sat, Mar 7. The appointment is Sat, Mar 14. Not entered yet (2 forms): Example Works, Sample Bakery.",
		);
		expect(on("2026-03-13", items, "2026-03-14").find((r) => r.id === "appointment")?.state).toBe("due");
		// On the appointment day itself it is still "due", never "overdue".
		expect(on("2026-03-14", items, "2026-03-14").find((r) => r.id === "appointment")?.state).toBe("due");
		expect(on("2026-03-15", items, "2026-03-14").some((r) => r.id === "appointment")).toBe(false);
		expect(on("2026-03-10", [item("c", "entered")], "2026-03-14")).toEqual([]);
	});

	it("puts the most pressing first and gives nothing once the filing year is over", () => {
		const all = on("2026-03-05", items, "2026-03-10");
		expect(all.map((r) => [r.id, r.state])).toEqual([
			["missing_docs", "overdue"],
			["appointment", "due"],
		]);
		expect(on("2026-12-31", items).map((r) => r.id)).toEqual(["missing_docs"]);
		expect(on("2027-01-01", items, "2026-12-30")).toEqual([]);
		expect(remindersFor(2026, d("2026-12-03"), items).map((r) => [r.id, r.state])).toEqual([
			["kickoff", "upcoming"],
			["missing_docs", "upcoming"],
		]);
	});

	it("sorts an overdue reminder before a due one even when the due one has the earlier day", () => {
		// Appointment on Feb 22: its reminder falls on Feb 15, the same day as the missing-forms check, which is overdue by Feb 22.
		const result = on("2026-02-22", items, "2026-02-22");
		expect(result.map((r) => [r.id, r.state])).toEqual([
			["missing_docs", "overdue"],
			["appointment", "due"],
		]);
	});

	it("sorts two reminders in the same state by their day, not their name", () => {
		// Both due on Jan 6: the kickoff's day is Jan 2, the appointment's is Jan 5 (appointment Jan 12).
		expect(on("2026-01-06", items, "2026-01-12").map((r) => [r.id, r.state])).toEqual([
			["kickoff", "due"],
			["appointment", "due"],
			["missing_docs", "upcoming"],
		]);
	});

	it("never holds a number from a form", () => {
		const withValues: TaxItem = {
			...item("a", "received", "Example Works"),
			values: { kind: "nest-529", accountOwnerLabel: "Morticia", amountCents: 987_654 },
		};
		for (const r of on("2026-03-07", [withValues], "2026-03-14")) expect(r.text).not.toMatch(/9876|\$/);
	});
});
