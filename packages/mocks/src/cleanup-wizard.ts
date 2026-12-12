/**
 * What the merchant cleanup wizard reads for the Addams household (MR-228): bank-sourced entries, worded the way the bank notes
 * them, that the aliases don't name yet, a few that no alias can fix, and one name that is another person's private business (it
 * is flagged `hidden`, so the wizard leaves it out whole). Every name and amount is made up; each call builds a fresh copy.
 */

import { addDays, parseIsoDate, type AccountRow, type WizardLine } from "@home-budget/core";
import { accounts, settings } from "./addams.ts";
import { ALIAS_APPLY_TODAY } from "./aliases.ts";

/** The states the page shows: several names, one name, none, and only names an alias can't fix. */
export type CleanupScenario = "list" | "one" | "empty" | "elsewhere";

let seq = 0;
const at = (date: string, text: string, amountCents: number, hidden = false): WizardLine => ({
	id: `cw-${String(++seq).padStart(3, "0")}`,
	date: parseIsoDate(date),
	text,
	amountCents,
	hidden,
});

/** The lines of a state. */
export function cleanupWizardLines(scenario: CleanupScenario = "list"): WizardLine[] {
	seq = 0;
	const known = [at("2026-12-01", "GRAVESIDE GROCER #12", -8_412), at("2026-11-29", "RAVENS ROOST", -4_206)];
	const cobweb = [
		at("2026-12-01", "COBWEB SUBSCRIPTION BOX #1021", -1_800),
		at("2026-11-01", "COBWEB SUBSCRIPTION BOX #0988", -1_800),
		at("2026-10-01", "COBWEB SUBSCRIPTION BOX #0931", -1_800),
	];
	switch (scenario) {
		case "empty":
			return known;
		case "one":
			return [...known, ...cobweb];
		case "elsewhere":
			return [
				...known,
				at("2026-12-02", "Card", -1_500),
				at("2026-11-20", "Card", -2_300),
				at("2026-11-12", "&", -700),
			];
		default:
			return [
				...known,
				at("2026-12-02", "MOONLIT MARKET #4412", -4_000),
				at("2026-11-26", "MOONLIT MARKET #4398", -5_500),
				at("2026-11-19", "MOONLIT MARKET #4377", -3_120),
				at("2026-11-10", "MOONLIT MARKET #4351", -6_890),
				...cobweb,
				at("2026-12-03", "WITCH HAZEL APOTHECARY", -2_450),
				at("2026-11-15", "WITCH HAZEL APOTHECARY", -1_975),
				at("2026-11-30", "CAULDRON & CO", -3_330),
				at("2026-12-02", "Card", -1_500),
				at("2026-11-12", "&", -700),
				// Another person's private envelope: left out whole, never named, never counted.
				at("2026-12-02", "SECRET SURPRISE BAKERY", -4_800, true),
				at("2026-11-25", "SECRET SURPRISE BAKERY", -4_800, true),
				at("2026-11-18", "SECRET SURPRISE BAKERY", -4_800, true),
			];
	}
}

/** The accounts the wizard reads transfer lines with (the same as reconcile's). */
export const cleanupWizardAccounts = (): AccountRow[] => accounts.map((a) => ({ ...a }));

/** Words for a mortgage set-aside note, as the demo's settings have them. */
export const cleanupMortgageWords = (): string[] => [...settings.mortgageWords];

/** Where the demo's read starts (a year before the demo's today) and that nothing was cut: what the Worker would say of these lines. */
export const cleanupWizardRead = { since: addDays(ALIAS_APPLY_TODAY, -365), truncated: false } as const;
