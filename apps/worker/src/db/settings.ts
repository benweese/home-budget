/**
 * Reading Settings, which are effective-dated: a key can have several rows, and the one in force on a day is the
 * latest whose `effective_from` is on or before it. Nothing here touches the database (pass the rows in), and
 * nothing guesses: a key with no value in force is an error, never a hidden default.
 */

import {
	DEFAULT_TAX_PLACE,
	HOURS_PER_WEEK_MAX,
	HOURS_PER_WEEK_MIN,
	MAX_SETTING_TEXT,
	parseIsoDate,
	parseTagAliases,
	smsLinkFor,
	taxPlaceFrom,
	type BankLineWords,
	type IsoDate,
	type TagAliases,
} from "@home-budget/core";
import type { settingColumns } from "./schema.ts";

/** One Settings row as every read sees it: never the sealed secret (see `settingColumns`). */
export type SettingRow = {
	readonly [K in keyof typeof settingColumns]: string;
};

/** The row in force for `key` on `day`, or undefined when none has started yet. */
export function settingOn(rows: readonly SettingRow[], key: string, day: IsoDate): SettingRow | undefined {
	let found: SettingRow | undefined;
	for (const row of rows) {
		if (row.key !== key || row.effectiveFrom > day) continue;
		if (found === undefined || row.effectiveFrom > found.effectiveFrom) found = row;
	}
	return found;
}

/**
 * The row in force for an OPTIONAL key, or undefined when none is in force or it was turned off (the Settings editor's "Turn
 * off" stores a blank row). A blank means "none": the same as no row at all. Required keys never read through here.
 */
export function optionalSettingOn(
	rows: readonly SettingRow[],
	key: string,
	day: IsoDate,
): SettingRow | undefined {
	const row = settingOn(rows, key, day);
	return row === undefined || row.value === "" ? undefined : row;
}

function requireSetting(rows: readonly SettingRow[], key: string, day: IsoDate): SettingRow {
	const row = settingOn(rows, key, day);
	if (row === undefined) throw new RangeError(`Setting "${key}" has no value in force on ${day}`);
	return row;
}

/** A money setting: whole cents written as digits (a leading minus is allowed). */
export function settingCents(rows: readonly SettingRow[], key: string, day: IsoDate): number {
	const { value } = requireSetting(rows, key, day);
	if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
		throw new RangeError(`Setting "${key}" must be whole cents, got ${JSON.stringify(value)}`);
	}
	return Number(value);
}

/** Every value a money setting has had, with the day each took effect (oldest first): the forecast reads them all. */
export function settingCentsHistory(
	rows: readonly SettingRow[],
	key: string,
): { readonly from: IsoDate; readonly cents: number }[] {
	return rows
		.filter((row) => row.key === key)
		.sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : a.effectiveFrom > b.effectiveFrom ? 1 : 0))
		.map((row) => {
			if (!/^-?\d+$/.test(row.value) || !Number.isSafeInteger(Number(row.value))) {
				throw new RangeError(`Setting "${key}" must be whole cents, got ${JSON.stringify(row.value)}`);
			}
			return { from: parseIsoDate(row.effectiveFrom), cents: Number(row.value) };
		});
}

/** A whole-number setting, 0 or more (a count of days). */
export function settingCount(rows: readonly SettingRow[], key: string, day: IsoDate): number {
	const { value } = requireSetting(rows, key, day);
	if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
		throw new RangeError(`Setting "${key}" must be a whole number, got ${JSON.stringify(value)}`);
	}
	return Number(value);
}

/** A list setting: a JSON array of strings. */
export function settingList(rows: readonly SettingRow[], key: string, day: IsoDate): string[] {
	const { value } = requireSetting(rows, key, day);
	let parsed: unknown;
	try {
		parsed = JSON.parse(value);
	} catch {
		throw new RangeError(`Setting "${key}" must be a JSON list of words`);
	}
	if (!Array.isArray(parsed) || !parsed.every((word): word is string => typeof word === "string")) {
		throw new RangeError(`Setting "${key}" must be a JSON list of words`);
	}
	return parsed;
}

/** A text setting (a time zone, a person id, a mode). */
export function settingText(rows: readonly SettingRow[], key: string, day: IsoDate): string {
	return requireSetting(rows, key, day).value;
}

/** The setting keys the Worker reads. Ids are stable; labels rename. */
export const SETTING_KEYS = {
	timeZone: "time_zone",
	cushion: "cushion",
	escrow: "escrow",
	familyLoanOwed: "family_loan_owed",
	familyLenderName: "family_lender_name",
	/** Whole hours the household works in a week (1 to 80): Year in review's true hourly cost. Optional. */
	hoursPerWeek: "hours_per_week",
	mortgageWords: "mortgage_words",
	paycheckWords: "paycheck_words",
	virtualCardOwner: "virtual_card_owner",
	reconcileMode: "reconcile_mode",
	sanityCap: "add_sanity_cap",
	lowBalanceFloor: "low_balance_floor",
	salesTaxPlace: "sales_tax_place",
	adminPhone: "admin_phone",
	/** The Discord user ids of the admin and the member (`discord/people.ts`). */
	discordUserAdmin: "discord_user_admin",
	discordUserMember: "discord_user_member",
	tagAliases: "tag_aliases",
	rollCapDays: "roll_cap_days",
	bankVirtualCardStart: "bank_virtual_card_start",
	bankVirtualCardMarker: "bank_virtual_card_marker",
	bankDebitLeads: "bank_debit_leads",
	bankCardWord: "bank_card_word",
	bankPlaceCodes: "bank_place_codes",
	bankTransferWords: "bank_transfer_words",
} as const;

/** `reconcile_mode`: live writes, dry-run only reports, off never runs. */
export const RECONCILE_MODES = ["live", "dry-run", "off"] as const;
export type ReconcileMode = (typeof RECONCILE_MODES)[number];

/** The household settings as the money rules need them, as of one day. */
export interface HouseholdSettings {
	readonly timeZone: string;
	readonly cushionCents: number;
	readonly escrowCents: number;
	readonly familyLoanOwedCents: number;
	/** The optional `family_lender_name` row: who the family loan is owed to (the dashboard's "Owed to <name>"); left out when none. */
	readonly familyLenderName?: string;
	/** The optional `hours_per_week` row: whole hours from 1 to 80; left out when none, turned off or unreadable (the last is also in `settingsProblems`). */
	readonly hoursPerWeek?: number;
	readonly mortgageWords: readonly string[];
	readonly paycheckWords: readonly string[];
	readonly virtualCardOwner: string;
	readonly reconcileMode: ReconcileMode;
	readonly rollCapDays: number;
	/** The optional spending limit for Add it (it refuses at or above it). Optional: a household without the row has no cap here. */
	readonly sanityCapCents?: number;
	/**
	 * The household's default tax place (MR-182): the optional `sales_tax_place` row (a place id from core's table, or `none`
	 * for no tax), or the app's default place when there is none, it is turned off, or the value can't be read (the last is
	 * also in `settingsProblems`).
	 */
	readonly salesTaxPlace: string;
	/**
	 * The ready-made start of the "Text <admin>" link (`sms:<number>?&body=`) made from the `admin_phone` row; left out
	 * when there is no row or it isn't a phone number. The bare number never leaves the Settings row.
	 */
	readonly adminSmsLink?: string;
	/** Other spellings of note tags from the `tag_aliases` row; none when there is no row or it can't be read. */
	readonly tagAliases: TagAliases;
	/** Plain-words problems found while reading the optional rows above (shown to the Admin only). */
	readonly settingsProblems: readonly string[];
	readonly bankLineWords: BankLineWords;
}

/** The default tax place in force on a day (MR-182): the row's value, or the default place; `bad` when the stored value names no place. */
export function salesTaxPlaceOn(
	rows: readonly SettingRow[],
	day: IsoDate,
): { readonly placeId: string; readonly bad?: true } {
	return taxPlaceFrom(optionalSettingOn(rows, SETTING_KEYS.salesTaxPlace, day)?.value);
}

/**
 * The low-balance alert's floor in force on a day, in cents: the optional `low_balance_floor` row. None (no alert) when there is no row, it is
 * turned off (blank), or the stored value isn't whole cents of 0 or more (the alert then uses {@link lowBalanceLevelOn}). Never throws: an alert that can't be read is no alert, and the
 * hourly tick must not fail over it.
 */
export function lowBalanceFloorOn(rows: readonly SettingRow[], day: IsoDate): number | undefined {
	const row = optionalSettingOn(rows, SETTING_KEYS.lowBalanceFloor, day);
	if (row === undefined || !/^\d+$/.test(row.value)) return undefined;
	const cents = Number(row.value);
	return Number.isSafeInteger(cents) ? cents : undefined;
}

/**
 * What the low-balance alert measures against on a day, in cents: the floor when a usable `low_balance_floor` is in force, else the
 * household's cushion, so the alert works without a second number to set. A floor that is blank (turned off) or isn't whole cents of 0
 * or more counts as not set. None only when there is no usable cushion either. Never throws.
 */
export function lowBalanceLevelOn(rows: readonly SettingRow[], day: IsoDate): number | undefined {
	const floor = lowBalanceFloorOn(rows, day);
	if (floor !== undefined) return floor;
	const row = settingOn(rows, SETTING_KEYS.cushion, day);
	if (row === undefined || !/^\d+$/.test(row.value)) return undefined;
	const cents = Number(row.value);
	return Number.isSafeInteger(cents) ? cents : undefined;
}

/** Reads every key the Worker needs as of `day`. Throws (naming the key) when one has no value in force. */
export function householdSettings(rows: readonly SettingRow[], day: IsoDate): HouseholdSettings {
	const mode = settingText(rows, SETTING_KEYS.reconcileMode, day);
	const reconcileMode = RECONCILE_MODES.find((m) => m === mode);
	if (reconcileMode === undefined) {
		throw new RangeError(
			`Setting "${SETTING_KEYS.reconcileMode}" must be live, dry-run or off, got ${JSON.stringify(mode)}`,
		);
	}
	const phone = optionalSettingOn(rows, SETTING_KEYS.adminPhone, day);
	const adminSmsLink = phone === undefined ? undefined : smsLinkFor(phone.value);
	const aliasRow = optionalSettingOn(rows, SETTING_KEYS.tagAliases, day);
	const aliases = aliasRow === undefined ? { aliases: {}, problems: [] } : parseTagAliases(aliasRow.value);
	const taxPlace = salesTaxPlaceOn(rows, day);
	// The editor stops at MAX_SETTING_TEXT characters and the wire schema (core `wire.ts`) holds the snapshot to the same
	// cap, so a longer stored value (written by hand) is left out and said so, never allowed to break the dashboard.
	const typedLender = optionalSettingOn(rows, SETTING_KEYS.familyLenderName, day)?.value.trim();
	const lenderTooLong = typedLender !== undefined && typedLender.length > MAX_SETTING_TEXT;
	const lender = lenderTooLong ? undefined : typedLender;
	const hoursRow = optionalSettingOn(rows, SETTING_KEYS.hoursPerWeek, day)?.value.trim();
	const typedHours = hoursRow !== undefined && /^\d{1,2}$/.test(hoursRow) ? Number(hoursRow) : undefined;
	const hoursPerWeek =
		typedHours !== undefined && typedHours >= HOURS_PER_WEEK_MIN && typedHours <= HOURS_PER_WEEK_MAX
			? typedHours
			: undefined;
	return {
		timeZone: settingText(rows, SETTING_KEYS.timeZone, day),
		cushionCents: settingCents(rows, SETTING_KEYS.cushion, day),
		escrowCents: settingCents(rows, SETTING_KEYS.escrow, day),
		familyLoanOwedCents: settingCents(rows, SETTING_KEYS.familyLoanOwed, day),
		...(lender === undefined || lender === "" ? {} : { familyLenderName: lender }),
		...(hoursPerWeek === undefined ? {} : { hoursPerWeek }),
		mortgageWords: settingList(rows, SETTING_KEYS.mortgageWords, day),
		paycheckWords: settingList(rows, SETTING_KEYS.paycheckWords, day),
		virtualCardOwner: settingText(rows, SETTING_KEYS.virtualCardOwner, day),
		reconcileMode,
		rollCapDays: settingCount(rows, SETTING_KEYS.rollCapDays, day),
		...(optionalSettingOn(rows, SETTING_KEYS.sanityCap, day) === undefined
			? {}
			: { sanityCapCents: settingCents(rows, SETTING_KEYS.sanityCap, day) }),
		salesTaxPlace: taxPlace.placeId,
		...(adminSmsLink === undefined ? {} : { adminSmsLink }),
		tagAliases: aliases.aliases,
		settingsProblems: [
			...(taxPlace.bad === true
				? [
						`The sales tax place in Settings isn't one of the places, so the checks use ${DEFAULT_TAX_PLACE.label}.`,
					]
				: []),
			...(phone !== undefined && adminSmsLink === undefined
				? ["The admin's phone number in Settings isn't a phone number, so there is no Text link."]
				: []),
			...(lenderTooLong
				? [
						`The name of who the family loan is owed to in Settings is longer than ${String(MAX_SETTING_TEXT)} characters, so the dashboard card says "Owed to family".`,
					]
				: []),
			...(hoursRow !== undefined && hoursPerWeek === undefined
				? [
						`The hours a week in Settings isn't a whole number from ${String(HOURS_PER_WEEK_MIN)} to ${String(HOURS_PER_WEEK_MAX)}, so Year in review asks for it again.`,
					]
				: []),
			...aliases.problems,
		],
		bankLineWords: {
			virtualCard: {
				start: settingText(rows, SETTING_KEYS.bankVirtualCardStart, day),
				marker: settingText(rows, SETTING_KEYS.bankVirtualCardMarker, day),
			},
			debitLeads: settingList(rows, SETTING_KEYS.bankDebitLeads, day),
			cardWord: settingText(rows, SETTING_KEYS.bankCardWord, day),
			placeCodes: settingList(rows, SETTING_KEYS.bankPlaceCodes, day),
			transferWords: settingList(rows, SETTING_KEYS.bankTransferWords, day),
		},
	};
}

/**
 * Every other spelling the `tag_aliases` rows have ever listed for each tag, old rows included. Privacy reads this (a
 * spelling of a hidden envelope's tag must be masked wherever it appears, whichever day's list it came from); an
 * unreadable row adds nothing.
 */
export function everyTagAlias(rows: readonly SettingRow[]): TagAliases {
	const merged = new Map<string, string[]>();
	for (const row of rows) {
		if (row.key !== SETTING_KEYS.tagAliases) continue;
		for (const [tag, words] of Object.entries(parseTagAliases(row.value).aliases)) {
			merged.set(tag, [...(merged.get(tag) ?? []), ...words]);
		}
	}
	return Object.fromEntries(merged);
}
