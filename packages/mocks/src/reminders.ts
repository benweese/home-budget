/**
 * The free-form reminders the Addams household has written down (MR-454 to MR-457): one that went by and is still open, one for today,
 * one coming and one already ticked off. The page shows a household with none (`empty`) or these (`list`). Every text is made up; each
 * call builds a fresh copy and nothing is stored. The people are Gomez (admin) and Morticia (member).
 */

import { parseIsoDate, type Reminder } from "@home-budget/core";
import { shiftDay } from "./follow-today.ts";

const d = parseIsoDate;

/** The states the page shows: none yet, and the usual list. */
export type ReminderScenario = "list" | "empty";

/** The reminders of a scenario, their days moved forward by `days` (whole weeks) for the demo that follows today. */
export function reminderFixtures(scenario: ReminderScenario = "list", days = 0): readonly Reminder[] {
	if (scenario === "empty") return [];
	const day = (iso: string) => shiftDay(d(iso), days);
	return [
		{
			id: "reminder-trial",
			text: "Cancel the cauldron-polish trial",
			date: day("2026-11-28"),
			done: false,
			createdBy: "gomez",
		},
		{
			id: "reminder-insurance",
			text: "Call the crypt insurance guy",
			date: day("2026-12-03"),
			done: false,
			createdBy: "morticia",
		},
		{
			id: "reminder-permit",
			text: "Renew the hearse parking permit",
			date: day("2026-12-11"),
			done: false,
			createdBy: "gomez",
		},
		{
			id: "reminder-book",
			text: "Return the library book on poisons",
			date: day("2026-12-01"),
			done: true,
			createdBy: "morticia",
		},
	];
}
