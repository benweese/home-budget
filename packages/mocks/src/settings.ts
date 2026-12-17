/**
 * What the Settings editor reads for the Addams household (Gomez, the admin, is the only one who opens it): every key the app
 * reads, as its stored rows. The admin's number is made up and built from parts; the snapshot core builds from these rows masks
 * it, so the digits are only ever in the rows. Each call builds a fresh copy.
 */

import {
	parseIsoDate,
	settingsSnapshotOf,
	SETTING_SPECS,
	type SettingChoice,
	type SettingsSnapshot,
} from "@home-budget/core";
import { bankLineWords, demoToday, ownerSettings, people, settings } from "./addams.ts";

/**
 * The states the page shows: the usual rows, a household that has only the required ones, one with changes waiting, and one
 * whose Add it limit has been turned off (a blank row in force).
 */
export type SettingsScenario = "list" | "bare" | "scheduled" | "off" | "floor" | "unset" | "fresh";

/** One stored row, as the Worker holds it (a day, the stored text and the label it had). */
export interface SettingRowRecord {
	readonly key: string;
	readonly effectiveFrom: ReturnType<typeof parseIsoDate>;
	readonly value: string;
	readonly label: string;
}

const FROM = parseIsoDate("2026-01-01");

const labelOf = (key: string): string => SETTING_SPECS.find((s) => s.key === key)?.label ?? key;

const row = (key: string, value: string, from = FROM, label = labelOf(key)): SettingRowRecord => ({
	key,
	effectiveFrom: from,
	value,
	label,
});

/** The rows a household that has set only what the app needs has. */
function requiredRows(): SettingRowRecord[] {
	return [
		row("time_zone", settings.timeZone),
		row("cushion", String(settings.cushionCents)),
		row("escrow", String(settings.escrowCents)),
		row("family_loan_owed", String(settings.familyLoanOwedCents)),
		row("mortgage_words", JSON.stringify(settings.mortgageWords)),
		row("paycheck_words", JSON.stringify(settings.paycheckWords)),
		row("virtual_card_owner", ownerSettings.virtualCardOwner),
		row("reconcile_mode", "dry-run"),
		row("roll_cap_days", "3"),
		row("bank_virtual_card_start", bankLineWords.virtualCard.start),
		row("bank_virtual_card_marker", bankLineWords.virtualCard.marker),
		row("bank_debit_leads", JSON.stringify(bankLineWords.debitLeads)),
		row("bank_card_word", bankLineWords.cardWord),
		row("bank_place_codes", JSON.stringify(bankLineWords.placeCodes)),
		row("bank_transfer_words", JSON.stringify(bankLineWords.transferWords)),
	];
}

/** The stored rows in a state. The cushion has a history; "scheduled" also has changes waiting for a day. */
export function settingRows(scenario: SettingsScenario = "list"): SettingRowRecord[] {
	if (scenario === "bare") return requiredRows();
	// A new household: the time zone, cushion and escrow (what the setup wizard asks for) have no value yet.
	// A brand new database: no setting has a value at all (the wizard only asks for some of them).
	if (scenario === "fresh") return [];
	if (scenario === "unset") {
		return requiredRows().filter((r) => !["time_zone", "cushion", "escrow"].includes(r.key));
	}
	const rows = [
		row("cushion", "40000", parseIsoDate("2025-09-01")),
		...requiredRows(),
		row("add_sanity_cap", "10000000"),
		row("family_lender_name", settings.familyLenderName),
		row("hours_per_week", String(settings.hoursPerWeek)),
		row("admin_phone", settings.adminPhone),
		row("tag_aliases", JSON.stringify(settings.tagAliases)),
	];
	if (scenario === "off") rows.push(row("add_sanity_cap", "", parseIsoDate("2026-12-01")));
	// The low-balance alert measures against the cushion unless the household sets a floor: "floor" has one ($300.00).
	if (scenario === "floor") rows.push(row("low_balance_floor", "30000"));
	if (scenario === "scheduled") {
		rows.push(
			row("cushion", "60000", parseIsoDate("2026-12-20")),
			row("job_pull_hours", "[3,9,15,21]", parseIsoDate("2026-12-10")),
			row("reconcile_mode", "live", parseIsoDate("2027-01-04")),
		);
	}
	return rows;
}

/** People with a login (a child has none): who the one key that names a person may name. */
export const settingPersonChoices = (): SettingChoice[] =>
	people.filter((p) => p.role !== "kid").map((p) => ({ value: p.id, label: p.name }));

/** The page's data in a state, as plain JSON (the admin's number already masked). */
export function settingsSnapshot(scenario: SettingsScenario = "list"): SettingsSnapshot {
	return settingsSnapshotOf({
		today: demoToday,
		timeZone: settings.timeZone,
		people: settingPersonChoices(),
		rows: settingRows(scenario),
	});
}
