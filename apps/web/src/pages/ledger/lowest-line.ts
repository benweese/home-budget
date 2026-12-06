import { partsText, type MoneyPart } from "@home-budget/core";

/** The pieces of the "Lowest day ahead" line: the label, the one amount (a money part) and the day. */
export interface LowestLine {
	readonly label: string;
	readonly amount: Extract<MoneyPart, object> | undefined;
	readonly day: string;
}

/**
 * Core's "Lowest day ahead: $364.95 on Mon Dec 14" (as parts) in the three pieces the page draws: the label (on a line of
 * its own on a phone), the amount and the day (each kept whole when the line wraps). Parts that don't have that shape (no
 * amount) come back whole as the label, so nothing is ever dropped.
 */
export function lowestLine(parts: readonly MoneyPart[]): LowestLine {
	const at = parts.findIndex((part) => typeof part !== "string");
	const amount = parts.at(at);
	if (at === -1 || amount === undefined || typeof amount === "string") {
		return { label: partsText(parts), amount: undefined, day: "" };
	}
	return {
		label: partsText(parts.slice(0, at)).trim(),
		amount,
		day: partsText(parts.slice(at + 1)).trim(),
	};
}
