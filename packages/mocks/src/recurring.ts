/**
 * What the Recurring items page reads for the Addams household (Gomez, the admin, is the only one who opens it), at the demo's
 * Thursday Dec 3: the household's items with ids, plus states that show the page's edges (none yet, rows that need fixing, a
 * rule that changed once so an old row has ended and a new one has begun). Every name and amount here is made up. Each call builds
 * a fresh copy.
 */

import { parseIsoDate, type RecurringRecord, type RecurringSnapshot } from "@home-budget/core";
import { demoToday, recurring } from "./addams.ts";

const d = parseIsoDate;

/** The states the page shows: the usual list, no items yet, rows with problems, and one with a rule that changed once. */
export type RecurringScenario = "list" | "empty" | "problems" | "history" | "kinds" | "subscriptions";

/** Entries already tied to an item and dated today or later (the page warns before a change leaves them behind). */
const tied: Readonly<Record<string, number>> = { "Thing's manicure": 1, "Mortgage set-aside": 2 };

/** The household's items as the page reads them: `recurring-001` ... in the table's order. */
export function recurringRecords(): RecurringRecord[] {
	return recurring.map((item, i) => ({
		id: `recurring-${String(i + 1).padStart(3, "0")}`,
		name: item.name,
		amountCents: item.amountCents,
		kind: item.kind,
		...(item.paycheck === undefined ? {} : { paycheck: item.paycheck }),
		schedule: item.schedule,
		entriesAhead: tied[item.name] ?? 0,
		...(item.name === "Mortgage set-aside" ? { setAside: true } : {}),
	}));
}

/** The page's data in a state, as plain JSON. */
export function recurringSnapshot(scenario: RecurringScenario = "list"): RecurringSnapshot {
	const items = recurringRecords();
	switch (scenario) {
		case "empty":
			return { today: demoToday, items: [] };
		case "problems":
			return {
				today: demoToday,
				items: [
					...items,
					// A bill that comes in, an item that does nothing, and an end day before the start day.
					{
						id: "recurring-020",
						name: "Cobweb refund",
						amountCents: 2_500,
						kind: "fixed",
						entriesAhead: 0,
						schedule: { unit: "month", every: 1, day: 5, start: d("2026-06-01"), shift: "after" },
					},
					{
						id: "recurring-021",
						name: "Raven feed",
						amountCents: 0,
						kind: "flex",
						entriesAhead: 0,
						schedule: { unit: "week", every: 1, weekday: 1, start: d("2026-06-01"), shift: "none" },
					},
					{
						id: "recurring-022",
						name: "Old gym",
						amountCents: -3_000,
						kind: "fixed",
						entriesAhead: 0,
						schedule: {
							unit: "month",
							every: 1,
							day: 1,
							start: d("2026-06-01"),
							end: d("2026-05-01"),
							shift: "none",
						},
					},
				],
			};
		case "history":
			return {
				today: demoToday,
				items: [
					...items.filter((i) => i.name !== "Electric (Fester's light bulbs)"),
					// The electric bill's rule changed on Nov 1: the old row ended Oct 31 and a new one began the next day.
					{
						id: "recurring-004",
						name: "Electric (Fester's light bulbs)",
						amountCents: -19_800,
						kind: "variable bill",
						entriesAhead: 0,
						schedule: {
							unit: "month",
							every: 1,
							day: 20,
							start: d("2026-01-01"),
							end: d("2026-10-31"),
							shift: "none",
						},
					},
					{
						id: "recurring-012",
						name: "Electric (Fester's light bulbs)",
						amountCents: -21_350,
						kind: "variable bill",
						entriesAhead: 0,
						schedule: { unit: "month", every: 1, day: 20, start: d("2026-11-01"), shift: "none" },
					},
				],
			};
		case "subscriptions":
			return {
				today: demoToday,
				items: [
					// Without the Gargoyle Gazette (the base list's own subscription, for the price flag): these are the audit's four.
					...items.filter((i) => i.name !== "Gargoyle Gazette"),
					// Four running subscriptions, one of which went up on Oct 1 (the old row ended Sep 30 and a new one began the next
					// day), one that went down, and two that have stopped or not begun.
					{
						id: "recurring-040",
						name: "Ghoulflix",
						amountCents: -1_299,
						kind: "subscription",
						entriesAhead: 0,
						schedule: {
							unit: "month",
							every: 1,
							day: 12,
							start: d("2026-01-01"),
							end: d("2026-09-30"),
							shift: "after",
						},
					},
					{
						id: "recurring-041",
						name: "Ghoulflix",
						amountCents: -1_599,
						kind: "subscription",
						entriesAhead: 0,
						schedule: { unit: "month", every: 1, day: 12, start: d("2026-10-01"), shift: "after" },
					},
					{
						id: "recurring-042",
						name: "Spider times",
						amountCents: -9_900,
						kind: "subscription",
						entriesAhead: 0,
						schedule: { unit: "year", every: 1, day: 1, start: d("2026-03-01"), shift: "after" },
					},
					{
						id: "recurring-043",
						name: "Raven feed",
						amountCents: -150,
						kind: "subscription",
						entriesAhead: 0,
						schedule: { unit: "week", every: 1, weekday: 1, start: d("2026-01-05"), shift: "none" },
					},
					{
						id: "recurring-044",
						name: "Cobweb TV",
						amountCents: -1_000,
						kind: "subscription",
						entriesAhead: 0,
						schedule: {
							unit: "month",
							every: 1,
							day: 3,
							start: d("2025-01-01"),
							end: d("2026-02-28"),
							shift: "after",
						},
					},
					{
						id: "recurring-045",
						name: "Cobweb TV",
						amountCents: -800,
						kind: "subscription",
						entriesAhead: 0,
						schedule: { unit: "month", every: 1, day: 3, start: d("2026-03-01"), shift: "after" },
					},
					{
						id: "recurring-046",
						name: "Crypt club",
						amountCents: -2_000,
						kind: "subscription",
						entriesAhead: 0,
						schedule: {
							unit: "month",
							every: 1,
							day: 8,
							start: d("2025-06-01"),
							end: d("2026-08-31"),
							shift: "after",
						},
					},
					{
						id: "recurring-047",
						name: "Moat monitor",
						amountCents: -700,
						kind: "subscription",
						entriesAhead: 0,
						schedule: { unit: "month", every: 1, day: 20, start: d("2027-01-01"), shift: "after" },
					},
				],
			};
		case "kinds":
			return {
				today: demoToday,
				items: [
					...items,
					// Subscriptions (they feed the page's subscriptions line), an Other item, and one bill that falls twice a month,
					// once on each of two paydays: the same name on different days is not a duplicate.
					{
						id: "recurring-030",
						name: "Cobweb TV",
						amountCents: -1_599,
						kind: "subscription",
						entriesAhead: 0,
						schedule: { unit: "month", every: 1, day: 3, start: d("2026-01-01"), shift: "after" },
					},
					{
						id: "recurring-031",
						name: "Spider times",
						amountCents: -9_900,
						kind: "subscription",
						entriesAhead: 0,
						schedule: { unit: "year", every: 1, day: 1, start: d("2026-03-01"), shift: "after" },
					},
					{
						id: "recurring-032",
						name: "Cousin Itt's tip jar",
						amountCents: 2_000,
						kind: "other",
						entriesAhead: 0,
						schedule: { unit: "month", every: 1, day: 10, start: d("2026-06-01"), shift: "after" },
					},
					{
						id: "recurring-033",
						name: "Hearse payment",
						amountCents: -22_500,
						kind: "fixed",
						entriesAhead: 0,
						schedule: { unit: "month", every: 1, day: 1, start: d("2026-01-01"), shift: "after" },
					},
					{
						id: "recurring-034",
						name: "Hearse payment",
						amountCents: -22_500,
						kind: "fixed",
						entriesAhead: 0,
						schedule: { unit: "month", every: 1, day: 15, start: d("2026-01-01"), shift: "before" },
					},
				],
			};
		default:
			return { today: demoToday, items };
	}
}
