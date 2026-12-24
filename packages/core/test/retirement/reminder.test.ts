import { describe, expect, it } from "vitest";
import { parseIsoDate } from "../../src/dates.ts";
import { retirementReminder } from "../../src/retirement/reminder.ts";
import { retirementPage } from "../../src/retirement/page.ts";
import { snapshot, workplace } from "./snapshot.ts";

const estimate = (personId: string, enteredYear: number) => ({
	personId,
	enteredYear,
	at62Cents: 1,
	at67Cents: 2,
	at70Cents: 3,
});

describe("the reminder to pull Social Security estimates", () => {
	it("names each person with retirement data and no estimate for this year", () => {
		expect(retirementReminder(snapshot())).toEqual({
			title: "Pull Social Security estimates from ssa.gov",
			text: "No 2026 estimate yet for Morticia. Enter it on the Retirement page.",
		});
		expect(retirementReminder(snapshot({ estimates: [] }))?.text).toBe(
			"No 2026 estimate yet for Gomez and Morticia. Enter it on the Retirement page.",
		);
	});

	it("goes away once this year's is in for everyone", () => {
		const done = snapshot({ estimates: [estimate("gomez", 2026), estimate("morticia", 2026)] });
		expect(retirementReminder(done)).toBeUndefined();
	});

	it("comes back from January 1 and stays until entered", () => {
		const done = { estimates: [estimate("gomez", 2026), estimate("morticia", 2026)] };
		expect(retirementReminder(snapshot({ ...done, today: parseIsoDate("2026-12-31") }))).toBeUndefined();
		expect(retirementReminder(snapshot({ ...done, today: parseIsoDate("2027-01-01") }))?.text).toContain(
			"2027",
		);
		expect(retirementReminder(snapshot({ ...done, today: parseIsoDate("2027-06-15") }))).toBeDefined();
	});

	it("counts a birth month, an account or an old estimate as retirement data", () => {
		const nobody = [{ id: "morticia", name: "Morticia", targetAge: 65 }];
		const none = { people: nobody, accounts: [], estimates: [] };
		expect(retirementReminder(snapshot(none))).toBeUndefined();
		expect(
			retirementReminder(snapshot({ ...none, people: nobody.map((p) => ({ ...p, birthMonth: "1982-10" })) })),
		).toBeDefined();
		expect(
			retirementReminder(snapshot({ ...none, accounts: [workplace({ personId: "morticia" })] })),
		).toBeDefined();
		expect(retirementReminder(snapshot({ ...none, estimates: [estimate("morticia", 2025)] }))).toBeDefined();
		expect(
			retirementReminder(snapshot({ ...none, accounts: [workplace({ personId: "gomez" })] })),
		).toBeUndefined();
	});

	it("is on the page for the admin only", () => {
		expect(retirementPage(snapshot(), "admin").reminder).toEqual(retirementReminder(snapshot()));
		expect(retirementPage(snapshot(), "member").reminder).toBeUndefined();
	});
});
