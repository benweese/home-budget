/**
 * The yearly nudge to pull Social Security estimates (MR-548). Worked out from the day and what is entered, never stored: from January 1
 * it shows while anyone with retirement data has no estimate typed in this year, and it goes when they all have one.
 */

import type { RetirementSnapshot } from "./types.ts";

/** The yearly Social Security nudge (MR-548). */
export interface RetirementReminder {
	readonly title: string;
	/** Who is missing one, and where to enter it. */
	readonly text: string;
}

/** The nudge's heading. */
export const RETIREMENT_REMINDER_TITLE = "Pull Social Security estimates from ssa.gov";

/** "Gomez", "Gomez and Morticia", "A, B and C". */
export const namesText = (names: readonly string[]): string =>
	names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;

/** The nudge, while someone with retirement data has no estimate from this year (MR-548); else none. */
export function retirementReminder(snapshot: RetirementSnapshot): RetirementReminder | undefined {
	const year = Number(snapshot.today.slice(0, 4));
	const missing = snapshot.people.filter((person) => {
		const estimates = snapshot.estimates.filter((estimate) => estimate.personId === person.id);
		const hasData =
			person.birthMonth !== undefined ||
			estimates.length > 0 ||
			snapshot.accounts.some((account) => account.personId === person.id);
		return hasData && !estimates.some((estimate) => estimate.enteredYear === year);
	});
	if (missing.length === 0) return undefined;
	const names = namesText(missing.map((person) => person.name));
	return {
		title: RETIREMENT_REMINDER_TITLE,
		text: `No ${String(year)} estimate yet for ${names}. Enter it on the Retirement page.`,
	};
}
