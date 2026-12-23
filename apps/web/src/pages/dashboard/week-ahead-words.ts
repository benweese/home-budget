/** The "This week" card's fixed words. Every sentence with a day or a figure in it comes from core's `weekAheadCard`. */

export const WEEK_WORDS = {
	nothingDue: "No bills due this week.",
	dueInAll: "Due this week:",
	lowest: "Lowest balance",
	more: (n: number): string => `and ${String(n)} more ${n === 1 ? "bill" : "bills"}, on the Bill calendar`,
} as const;
