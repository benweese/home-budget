/**
 * The Settings editor (MR-121): the admin's page for the household's Settings. Pure: a plain-JSON {@link SettingsSnapshot} comes
 * in, the page's words and checks go out, and a good form comes back as the request to send. Nothing here reads or writes a
 * database; the Worker runs the same check again on its own rows before it writes.
 *
 * **Settings are effective-dated.** A key has one row per change, each from a day; the value in force on a day is the latest row
 * on or before it. A change is therefore always a NEW row from today or a later day, never an edit of an old row, and a day
 * that has already gone by can't be changed (the forecast and old reports were worked out with the old value).
 *
 * **The catalog** ({@link SETTING_SPECS}) is every key the app reads: its name for people, its type, its checks and its help in
 * plain words. A key that isn't in it can't be changed here (the sealed SimpleFIN row included: it never reaches this code).
 * The types: money in cents (typed as dollars), a count, a fixed list, a person, short text, a phone number, one hour, a list
 * of hours, a list of words, a time zone and the tag-spelling list.
 *
 * **Sensitive keys** (the admin's phone number) are masked on the way in ({@link settingRecordOf}): the snapshot carries
 * "A number ending in 99", never the digits, and the form starts empty.
 *
 * **Three more actions.** A row that waits for a day AFTER today (and only that: a row in force or in the past is history) may be
 * **edited** ({@link settingEditCheck}: its value changes, its key and day never do) or **removed** ({@link settingRemoveCheck}:
 * archived, never deleted). An **optional** key (one the app can do without) can be **turned off** ({@link settingOffCheck}): a
 * new row from a day whose value is blank, which every reader of an optional key reads as "none". A required key never offers it.
 */

import { buyerLabel, CHRISTMAS_BUYERS } from "./christmas.ts";
import { CHRISTMAS_NAME_KEY, CHRISTMAS_NAME_MAX, CHRISTMAS_TAG_KEYS } from "./christmas-tags.ts";
import { BACKUP_FUND_TARGET_MAX_CENTS } from "./backup-fund.ts";
import { addDays, daysBetween, isIsoDate, type IsoDate } from "./dates.ts";
import { formatDay, formatMoney, formatTime, parseAmountText } from "./format.ts";
import { DEFAULT_JOB_SCHEDULE, jobScheduleProblems, MAX_PULLS_PER_DAY } from "./job-dispatch.ts";
import { smsLinkFor } from "./partner.ts";
import { TAX_PLACE_CHOICES } from "./sales-tax-places.ts";
import { DEFAULT_ROLL_CAP_DAYS } from "./roll.ts";
import { parseTagAliases, tagKey } from "./tags.ts";
import { tagNameProblem, tidyTagName, wordOwnerText, type TagWord } from "./defined-tags.ts";
import { HOURS_PER_WEEK_MAX, HOURS_PER_WEEK_MIN } from "./year-review/types.ts";

/** The biggest amount a money setting takes: $10,000,000.00 (the same ceiling as every cents number in a request). */
export const MAX_SETTING_CENTS = 1_000_000_000;
/** The most business days the roll cap takes. */
export const MAX_ROLL_CAP_DAYS = 30;
/** The household's hours of work in a week (Year in review's true hourly cost): a whole number from the first to the second. */
export const MIN_HOURS_PER_WEEK = HOURS_PER_WEEK_MIN;
export const MAX_HOURS_PER_WEEK = HOURS_PER_WEEK_MAX;
/** How far ahead a change may start, in days. */
export const MAX_SETTING_AHEAD_DAYS = 366;
/** Longest short-text value, one word in a list, and most words in a list. */
export const MAX_SETTING_TEXT = 80;
export const MAX_SETTING_WORDS = 100;
/** Longest the tag-spelling JSON may be. */
export const MAX_SETTING_JSON = 2000;

/** Settings rows that are never shown or changed here (the SimpleFIN connection is sealed in one). */
export const SEALED_SETTING_KEYS: readonly string[] = ["simplefin_access"];

export type SettingType =
	| "cents"
	| "count"
	| "weekly-hours"
	| "choice"
	| "person"
	| "text"
	| "phone"
	| "discord-user"
	| "hour"
	| "hours"
	| "words"
	| "timezone"
	| "tags"
	| "tag";

export type SettingGroupId = "money" | "bank-jobs" | "people" | "words" | "bank-words" | "household";

/** A choice in a dropdown: the stored value and the name shown. */
export interface SettingChoice {
	readonly value: string;
	readonly label: string;
}

/** One key the app reads. */
export interface SettingSpec {
	readonly key: string;
	/** The name people see (the rows' own label can be renamed from a date; this is what a key with no row is called). */
	readonly label: string;
	readonly group: SettingGroupId;
	/** Shown first, above the groups: the ones changed most. */
	readonly featured: boolean;
	readonly type: SettingType;
	/** The app fails without a value in force (a key that is only optional is left out of the page's "no value" worry). */
	readonly required: boolean;
	/** The value never leaves the Worker (the snapshot masks it, the audit line says only that it changed). */
	readonly sensitive: boolean;
	/** What it is and what it does, in plain words. */
	readonly help: string;
	/** The form field's label and hint. */
	readonly fieldLabel: string;
	readonly fieldHint: string;
	/** A fixed list ("choice" type). */
	readonly choices?: readonly SettingChoice[];
	/** What the app does while the key has no value (optional keys). */
	readonly fallback?: string;
}

export const SETTING_GROUPS: readonly {
	readonly id: SettingGroupId;
	readonly title: string;
	readonly intro: string;
}[] = [
	{ id: "money", title: "Money", intro: "Amounts the dashboard and the checks use." },
	{
		id: "bank-jobs",
		title: "The bank and the hourly jobs",
		intro: "Whether the app reads the bank, and when its daily jobs run.",
	},
	{ id: "people", title: "People", intro: "Who the app texts and who owns what." },
	{
		id: "words",
		title: "Words the app looks for",
		intro: "Words in notes and bank lines that mean something.",
	},
	{
		id: "bank-words",
		title: "How the bank words its lines",
		intro:
			"Changing these changes how every bank line is read. Change one only when the bank changes its wording.",
	},
	{ id: "household", title: "Household", intro: "The household itself." },
];

/** The reconcile mode's fixed list, with what each one means. */
export const RECONCILE_MODE_CHOICES: readonly SettingChoice[] = [
	{ value: "live", label: "Live: the app writes what the bank shows" },
	{ value: "dry-run", label: "Dry run: the app only reports" },
	{ value: "off", label: "Off: the app doesn't read the bank" },
];

const spec = (
	s: Omit<SettingSpec, "required" | "sensitive" | "featured"> & Partial<SettingSpec>,
): SettingSpec => ({
	required: true,
	sensitive: false,
	featured: false,
	...s,
});

/** A Discord user id (a "snowflake"): 17 to 20 digits. */
export const DISCORD_USER_ID = /^\d{17,20}$/;

const WORDS_HINT = "Separate words with commas. Capital letters don't matter.";

/** Every key the app reads, in the order the page shows them inside a group. */
export const SETTING_SPECS: readonly SettingSpec[] = [
	spec({
		key: "cushion",
		label: "Cushion",
		group: "money",
		featured: true,
		type: "cents",
		help: "The balance the app tries to keep your checking account above. The dashboard's verdict, the Danger zone and the Can I spend this? check all count a day as risky when it ends under the cushion.",
		fieldLabel: "Cushion in dollars",
		fieldHint: "Whole dollars or dollars and cents, like 500 or 500.00.",
	}),
	spec({
		key: "escrow",
		label: "Escrow",
		group: "money",
		featured: true,
		type: "cents",
		help: 'The mortgage for one month (the escrow): the target of the mortgage tile on the dashboard, and what the app splits across your paychecks of $2,000 or more as a "Mortgage to trust" transfer on each paycheck\'s day. Money taken out of the trust spreads over the transfers still to come that month.',
		fieldLabel: "Escrow in dollars",
		fieldHint: "Whole dollars or dollars and cents.",
	}),
	spec({
		key: "backup_fund_target",
		label: "Backup fund target",
		group: "money",
		type: "cents",
		required: false,
		help: "How much you want in savings as a backup (not counting money held in funds). The admin's Savings card on the dashboard shows how far savings is from it. It never moves money. Turn it off to hide the progress.",
		fieldLabel: "Target in dollars",
		fieldHint: "More than zero, up to $1,000,000.00. Whole dollars or dollars and cents.",
		fallback: "The Savings card shows no backup fund progress.",
	}),
	spec({
		key: "add_sanity_cap",
		label: "Spending limit for Add it",
		group: "money",
		type: "cents",
		required: false,
		help: "A purchase at or above this amount can't be added from the Add it button: the person is told to ask the admin. Turn it off to have no limit.",
		fieldLabel: "Limit in dollars",
		fieldHint: "More than zero. A purchase at or above it is refused.",
		fallback: "Add it has no spending limit.",
	}),
	spec({
		key: "sales_tax_place",
		label: "Sales tax place",
		group: "money",
		type: "choice",
		choices: TAX_PLACE_CHOICES,
		required: false,
		help: 'The household\'s default place for sales tax. The Can I spend this? check, Bob and the Discord /spend add that place\'s combined sales tax to a price before checking it; the Can I spend page lets the person pick another place for one check. Each check can also say "No sales tax on this". Pick "No sales tax added" for a household that wants no tax in its checks. The rates are in a table in the app, so a rate that changes needs an app update.',
		fieldLabel: "Default place",
		fieldHint: "The place the Can I spend page starts on.",
		fallback: "The checks use the first place on the list.",
	}),
	spec({
		key: "reconcile_mode",
		label: "Reconcile mode",
		group: "bank-jobs",
		featured: true,
		type: "choice",
		choices: RECONCILE_MODE_CHOICES,
		help: "Whether the app reads the bank. Live writes what the bank shows into the record. Dry run reads the bank and only reports what it would do. Off doesn't read the bank at all. The health check and the backup run in every mode.",
		fieldLabel: "Reconcile mode",
		fieldHint: "Going live asks you to confirm first.",
	}),
	spec({
		key: "job_pull_hours",
		label: "Bank pull hours",
		group: "bank-jobs",
		featured: true,
		type: "hours",
		required: false,
		help: `The hours of the day the app pulls the bank, in the household's time zone. One to ${String(MAX_PULLS_PER_DAY)} different hours, 0 to 23 (3 is 3 AM, 15 is 3 PM). A pull is never repeated within its hour, and a missed one is caught up for up to six hours.`,
		fieldLabel: "Pull hours",
		fieldHint: `Hours from 0 to 23, separated by commas, at most ${String(MAX_PULLS_PER_DAY)}. Example: 3, 9, 15, 21.`,
		fallback: `The app pulls at ${DEFAULT_JOB_SCHEDULE.pullHours.map((h) => formatTime(h, 0)).join(", ")}.`,
	}),
	spec({
		key: "job_health_hour",
		label: "Job-health check hour",
		group: "bank-jobs",
		featured: true,
		type: "hour",
		required: false,
		help: "The hour the app checks that its own jobs ran. Put it after the pulls and the backup so it has something to check.",
		fieldLabel: "Check hour",
		fieldHint: "One hour from 0 to 23.",
		fallback: `The app checks at ${formatTime(DEFAULT_JOB_SCHEDULE.jobHealthHour, 0)}.`,
	}),
	spec({
		key: "backup_hour",
		label: "Backup hour",
		group: "bank-jobs",
		featured: true,
		type: "hour",
		required: false,
		help: "The hour the app saves its nightly backup. Put it after the first pull so the backup holds the newest data.",
		fieldLabel: "Backup hour",
		fieldHint: "One hour from 0 to 23.",
		fallback: `The app backs up at ${formatTime(DEFAULT_JOB_SCHEDULE.backupHour, 0)}.`,
	}),
	spec({
		key: "roll_cap_days",
		label: "Roll cap",
		group: "bank-jobs",
		type: "count",
		help: "How many business days an expected item that hasn't posted is moved forward before the app stops and lists it as Didn't post.",
		fieldLabel: "Business days",
		fieldHint: `A whole number from 0 to ${String(MAX_ROLL_CAP_DAYS)}. The usual number is ${String(DEFAULT_ROLL_CAP_DAYS)}.`,
	}),
	spec({
		key: "admin_phone",
		label: "Admin's phone number",
		group: "people",
		featured: true,
		type: "phone",
		required: false,
		sensitive: true,
		help: "The number behind the Text link on Partner's page. It is only used to build that link: it is never shown to anyone else, never written to the activity log and never sent to the page. Here it shows only its last two digits.",
		fieldLabel: "New phone number",
		fieldHint: "7 to 15 digits, with an optional + at the start. Spaces, dashes and brackets are fine.",
		fallback: "Partner's page has no Text link.",
	}),
	spec({
		key: "discord_user_admin",
		label: "Admin's Discord user id",
		group: "people",
		type: "discord-user",
		required: false,
		help: "Who the admin is in Discord, so a button they press there (Confirm on a charge or a savings plan Bob suggested) is saved as them, with the same checks as in the app. It is not a secret: an id alone can't sign in or read anything.",
		fieldLabel: "Discord user id",
		fieldHint: "17 to 20 digits. Discord: Developer Mode on, then right-click the person and Copy User ID.",
		fallback: "The admin can't confirm a suggestion from Discord.",
	}),
	spec({
		key: "discord_user_member",
		label: "Member's Discord user id",
		group: "people",
		type: "discord-user",
		required: false,
		help: "Who the member is in Discord, so a button they press there (Confirm on a charge or a savings plan Bob suggested) is saved as them, with the same checks as in the app. It is not a secret: an id alone can't sign in or read anything.",
		fieldLabel: "Discord user id",
		fieldHint: "17 to 20 digits. Discord: Developer Mode on, then right-click the person and Copy User ID.",
		fallback: "The member can't confirm a suggestion from Discord.",
	}),
	spec({
		key: "virtual_card_owner",
		label: "Virtual card owner",
		group: "people",
		type: "person",
		help: "Who owns a charge made with the household's virtual card.",
		fieldLabel: "Owner",
		fieldHint: "Someone with a login.",
	}),
	spec({
		key: "mortgage_words",
		label: "Mortgage words",
		group: "words",
		type: "words",
		help: "Words in a note or a transfer line that make it mortgage money. Misspellings people actually type belong here too.",
		fieldLabel: "Mortgage words",
		fieldHint: WORDS_HINT,
	}),
	spec({
		key: "paycheck_words",
		label: "Paycheck words",
		group: "words",
		type: "words",
		help: "Words in a bank line that make money in a paycheck. Reconcile keeps a paycheck on the day the bank posted it.",
		fieldLabel: "Paycheck words",
		fieldHint: WORDS_HINT,
	}),
	spec({
		key: "tag_aliases",
		label: "Other spellings of note tags",
		group: "words",
		type: "tags",
		required: false,
		help: "Other ways people type a tag in a note: a tag on the left, its spellings on the right. A spelling the app can't use is skipped with a warning.",
		fieldLabel: "Spellings as JSON",
		fieldHint: 'Like {"groceries": ["grocery", "grocer"]}. Type {} for none.',
		fallback: "No other spellings are read.",
	}),
	spec({
		key: "bank_virtual_card_start",
		label: "Virtual card line starts with",
		group: "bank-words",
		type: "text",
		help: "How the bank's line for a virtual card purchase begins.",
		fieldLabel: "Starts with",
		fieldHint: "The first word of the line.",
	}),
	spec({
		key: "bank_virtual_card_marker",
		label: "Virtual card line marker",
		group: "bank-words",
		type: "text",
		help: "A word the bank puts in a virtual card line.",
		fieldLabel: "Marker",
		fieldHint: "One word.",
	}),
	spec({
		key: "bank_debit_leads",
		label: "Debit line openers",
		group: "bank-words",
		type: "words",
		help: "The words a debit card line opens with, before the merchant.",
		fieldLabel: "Openers",
		fieldHint: WORDS_HINT,
	}),
	spec({
		key: "bank_card_word",
		label: "Word before the card digits",
		group: "bank-words",
		type: "text",
		help: "The word the bank writes just before the last four digits of the card.",
		fieldLabel: "Word",
		fieldHint: "One word.",
	}),
	spec({
		key: "bank_place_codes",
		label: "Place codes",
		group: "bank-words",
		type: "words",
		help: "The short place codes the bank adds after a merchant (a state, for example).",
		fieldLabel: "Place codes",
		fieldHint: WORDS_HINT,
	}),
	spec({
		key: "bank_transfer_words",
		label: "Transfer words",
		group: "bank-words",
		type: "words",
		help: "Words that mark a line as a transfer between accounts.",
		fieldLabel: "Transfer words",
		fieldHint: WORDS_HINT,
	}),
	spec({
		key: "hours_per_week",
		label: "Hours worked in a week",
		group: "household",
		type: "weekly-hours",
		required: false,
		help: "How many hours the household works in a week. Year in review uses it for the true hourly cost: what spending cost in hours of work. It is never used for anything else. Turn it off to have the insight say it needs this.",
		fieldLabel: "Hours a week",
		fieldHint: `A whole number from ${String(MIN_HOURS_PER_WEEK)} to ${String(MAX_HOURS_PER_WEEK)}.`,
		fallback: "Year in review's true hourly cost says an admin needs to set this in Settings.",
	}),
	spec({
		key: "time_zone",
		label: "Household time zone",
		group: "household",
		type: "timezone",
		help: "The household's own time zone. Every page's idea of today, the lock days and the hours of the daily jobs follow it. Change it only if the household really moves.",
		fieldLabel: "Time zone",
		fieldHint: "A name like America/New_York.",
	}),
	spec({
		key: CHRISTMAS_NAME_KEY,
		label: "Christmas: who the Fund buyer is",
		group: "household",
		type: "text",
		required: false,
		help: "The name the Christmas page uses instead of Fund, for everyone. Turn it off to say Fund.",
		fieldLabel: "Name",
		fieldHint: `Up to ${String(CHRISTMAS_NAME_MAX)} characters.`,
		fallback: "The Christmas page says Fund.",
	}),
	...CHRISTMAS_BUYERS.map((buyer) => {
		const who = buyerLabel(buyer);
		return spec({
			key: CHRISTMAS_TAG_KEYS[buyer],
			label: `Christmas: ${who} buyer's tag`,
			group: "household",
			type: "tag",
			required: false,
			help: `Ledger lines with this #tag count as ${who} spending on the Christmas page. It never moves money in an envelope or a fund.`,
			fieldLabel: "Tag",
			fieldHint: "Lowercase letters and hyphens, without the #.",
			fallback: `No Ledger lines count for the ${who} buyer.`,
		});
	}),
];

/** The catalog entry for a key, or undefined for one that isn't changed here (unknown, or sealed). */
export function settingSpec(key: string): SettingSpec | undefined {
	if (SEALED_SETTING_KEYS.includes(key)) return undefined;
	return SETTING_SPECS.find((s) => s.key === key);
}

// ---------------------------------------------------------------------------------------------------------------
// What the page reads
// ---------------------------------------------------------------------------------------------------------------

/** One row of a key: the day it starts, the stored value (masked for a sensitive key) and the label it had. */
export interface SettingRowFact {
	readonly effectiveFrom: IsoDate;
	readonly value: string;
	readonly label: string;
}

/**
 * One key's rows, oldest first. `version` says how many rows there are and the day the newest starts: a save carries the one it
 * was shown, and is refused when the key has changed since (a stale save).
 */
export interface SettingRecord {
	readonly key: string;
	readonly version: string;
	readonly rows: readonly SettingRowFact[];
}

/** Everything the page reads. `settings` has one record for every catalog key, rows or none, in catalog order. */
export interface SettingsSnapshot {
	/** The household's today, from the server's clock. */
	readonly today: IsoDate;
	readonly timeZone: string;
	/** People with a login, for the one key that names a person. */
	readonly people: readonly SettingChoice[];
	readonly settings: readonly SettingRecord[];
	/** The words notes already give a meaning (the viewer's own view of them), for a tag's check. */
	readonly tagWords?: readonly TagWord[];
	/** Keys in the table that this page doesn't change (names only, never values). */
	readonly other: readonly string[];
}

/** The mask a sensitive value is shown as: the last two digits and nothing else. */
export function maskSetting(value: string): string {
	const digits = value.replace(/\D/g, "");
	return digits.length < 2 ? "A number is saved" : `A number ending in ${digits.slice(-2)}`;
}

/** A short, stable fingerprint of a text (FNV-1a, 32 bits, as eight hex digits). Not a secret: it only notices that something changed. */
function fingerprint(text: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < text.length; i += 1) {
		hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
	}
	return hash.toString(16).padStart(8, "0");
}

/**
 * The stamp a save carries: "<number of rows>@<the newest row's day>#<a fingerprint of every day and value>" ("0@none" for a key
 * with no row). The fingerprint is what notices an EDIT of a waiting row (the count and the newest day don't move). A sensitive
 * key's rows are passed already masked, so the fingerprint never holds more than the mask.
 */
export function settingVersion(
	rows: readonly { readonly effectiveFrom: string; readonly value: string }[],
): string {
	if (rows.length === 0) return "0@none";
	const ordered = [...rows].sort((a, b) =>
		a.effectiveFrom < b.effectiveFrom ? -1 : a.effectiveFrom > b.effectiveFrom ? 1 : 0,
	);
	const newest = ordered.at(-1)?.effectiveFrom ?? "none";
	const stamp = ordered.map((r) => `${r.effectiveFrom}=${r.value}`).join("\n");
	return `${String(rows.length)}@${newest}#${fingerprint(stamp)}`;
}

/**
 * What a stored value is shown as: a sensitive key's value is masked, except a blank (a turned-off row) which stays blank so it
 * still reads "Turned off". The one place the old list (`GET /api/settings`) and the editor mask from.
 */
export function maskedSettingValue(key: string, value: string): string {
	return settingSpec(key)?.sensitive === true && value !== "" ? maskSetting(value) : value;
}

/** A key's record from its stored rows (any order). A sensitive key's values are masked here, so nothing past this holds them. */
export function settingRecordOf(
	key: string,
	rows: readonly { readonly effectiveFrom: IsoDate; readonly value: string; readonly label: string }[],
): SettingRecord {
	const ordered = [...rows]
		.sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : a.effectiveFrom > b.effectiveFrom ? 1 : 0))
		.map((r) => ({
			effectiveFrom: r.effectiveFrom,
			value: maskedSettingValue(key, r.value),
			label: r.label,
		}));
	return { key, version: settingVersion(ordered), rows: ordered };
}

/** Keys the app no longer reads: their rows stay in the table (history) but are not listed as "also in the table". */
const RETIRED_SETTING_KEYS: readonly string[] = ["set_aside", "mortgage_monthly", "low_balance_floor"];

/**
 * The page's data from the stored rows. A key in the table that isn't in the catalog is only named (in `other`); a sealed
 * key is dropped without a trace, whatever the caller passed.
 */
export function settingsSnapshotOf(input: {
	readonly today: IsoDate;
	readonly timeZone: string;
	readonly people: readonly SettingChoice[];
	readonly tagWords?: readonly TagWord[];
	readonly rows: readonly {
		readonly key: string;
		readonly effectiveFrom: IsoDate;
		readonly value: string;
		readonly label: string;
	}[];
}): SettingsSnapshot {
	const rows = input.rows.filter((r) => !SEALED_SETTING_KEYS.includes(r.key));
	const known = new Set(SETTING_SPECS.map((s) => s.key));
	return {
		today: input.today,
		timeZone: input.timeZone,
		people: input.people,
		...(input.tagWords === undefined ? {} : { tagWords: input.tagWords }),
		settings: SETTING_SPECS.map((s) =>
			settingRecordOf(
				s.key,
				rows.filter((r) => r.key === s.key),
			),
		),
		other: [
			...new Set(
				rows.map((r) => r.key).filter((key) => !known.has(key) && !RETIRED_SETTING_KEYS.includes(key)),
			),
		].sort(),
	};
}

/** The value in force on a day (the latest row on or before it), or undefined. Rows are in any order. */
export function valueInForce(rows: readonly SettingRowFact[], day: IsoDate): SettingRowFact | undefined {
	let found: SettingRowFact | undefined;
	for (const row of rows) {
		if (row.effectiveFrom <= day && (found === undefined || row.effectiveFrom > found.effectiveFrom))
			found = row;
	}
	return found;
}

// ---------------------------------------------------------------------------------------------------------------
// Reading and showing a stored value
// ---------------------------------------------------------------------------------------------------------------

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** "1,500.00" typed: cents as dollars without a float. */
const dollarsText = (cents: number): string => `${String(Math.floor(cents / 100))}.${pad2(cents % 100)}`;

/** A stored JSON list of strings, or undefined when it isn't one. */
function storedList(value: string): string[] | undefined {
	let parsed: unknown;
	try {
		parsed = JSON.parse(value);
	} catch {
		return undefined;
	}
	return Array.isArray(parsed) && parsed.every((w): w is string => typeof w === "string")
		? parsed
		: undefined;
}

/** A stored list of hours, or undefined. */
function storedHours(value: string): number[] | undefined {
	let parsed: unknown;
	try {
		parsed = JSON.parse(value);
	} catch {
		return undefined;
	}
	return Array.isArray(parsed) && parsed.every((h): h is number => typeof h === "number")
		? parsed
		: undefined;
}

const hourText = (hour: number): string => formatTime(hour, 0);

/** What a turned-off row reads as. */
export const TURNED_OFF = "Turned off";

/** The stored value in words. A sensitive key's stored value is already its mask. A blank is "Turned off". A value the app can't read is said so. */
export function settingValueText(
	s: SettingSpec,
	stored: string,
	people: readonly SettingChoice[] = [],
): string {
	if (stored === "" && !s.required) return TURNED_OFF;
	if (s.sensitive) return stored;
	const unreadable = `Can't be read: "${stored.length > 40 ? `${stored.slice(0, 40)}...` : stored}"`;
	switch (s.type) {
		case "cents": {
			return /^-?\d+$/.test(stored) && Number.isSafeInteger(Number(stored))
				? formatMoney(Number(stored))
				: unreadable;
		}
		case "count": {
			return /^\d+$/.test(stored) ? `${stored} business ${stored === "1" ? "day" : "days"}` : unreadable;
		}
		case "weekly-hours": {
			const hours = Number(stored);
			return /^\d{1,2}$/.test(stored) && hours >= MIN_HOURS_PER_WEEK && hours <= MAX_HOURS_PER_WEEK
				? `${stored} ${stored === "1" ? "hour" : "hours"} a week`
				: unreadable;
		}
		case "choice":
			return s.choices?.find((c) => c.value === stored)?.label ?? unreadable;
		case "person":
			return people.find((p) => p.value === stored)?.label ?? stored;
		case "hour": {
			const hour = Number(stored);
			return /^\d{1,2}$/.test(stored) && hour <= 23 ? hourText(hour) : unreadable;
		}
		case "hours": {
			const hours = storedHours(stored);
			return hours === undefined ? unreadable : hours.map(hourText).join(", ");
		}
		case "words": {
			const words = storedList(stored);
			return words === undefined ? unreadable : words.join(", ");
		}
		case "tags": {
			const { aliases } = parseTagAliases(stored);
			const parts = Object.entries(aliases).map(([tag, spellings]) => `${tag}: ${spellings.join(", ")}`);
			return parts.length === 0 ? "No other spellings" : parts.join("; ");
		}
		case "tag":
			return `#${stored}`;
		case "text":
		case "timezone":
		case "phone":
		case "discord-user":
			return stored;
	}
}

/** What the form starts with for a stored value: the way a person would type it. A sensitive key starts empty. */
export function settingInputText(s: SettingSpec, stored: string): string {
	if (s.sensitive) return "";
	switch (s.type) {
		case "cents":
			return /^\d+$/.test(stored) && Number.isSafeInteger(Number(stored)) ? dollarsText(Number(stored)) : "";
		case "hours": {
			const hours = storedHours(stored);
			return hours === undefined ? "" : hours.join(", ");
		}
		case "words": {
			const words = storedList(stored);
			return words === undefined ? "" : words.join(", ");
		}
		default:
			return stored;
	}
}

// ---------------------------------------------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------------------------------------------

const dayText = (day: IsoDate): string => `${formatDay(day)}, ${day.slice(0, 4)}`;

export interface SettingValueRow {
	readonly fromText: string;
	readonly valueText: string;
	/** The day the row starts (what an edit or a remove names). */
	readonly day: IsoDate;
	/** The row is a "turned off" row (a blank). */
	readonly off: boolean;
}

/** A row that waits for a later day: it can be edited or removed. */
export interface SettingScheduledRow extends SettingValueRow {
	/** "Edit cushion change on Sun, Dec 20, 2026". */
	readonly editLabel: string;
	/** "Remove cushion change on Sun, Dec 20, 2026". */
	readonly removeLabel: string;
}

/** One key in words. */
export interface SettingRowView {
	readonly key: string;
	readonly label: string;
	readonly group: SettingGroupId;
	readonly featured: boolean;
	readonly type: SettingType;
	readonly help: string;
	readonly sensitive: boolean;
	/** The value in force today ("$500.00"), or "Not set". */
	readonly currentText: string;
	/** "Since Thu, Jan 1, 2026." or an empty string. */
	readonly sinceText: string;
	/** True when a value is in force today (a turned-off key has none). */
	readonly inForce: boolean;
	/** The key was turned off: the row in force today is a blank one. */
	readonly off: boolean;
	/** An optional key that isn't already off (or about to be) can be turned off. */
	readonly canTurnOff: boolean;
	/** "Turn off spending limit for add it". */
	readonly turnOffLabel: string;
	/** What the app does while there is no value (an optional key), or an empty string. */
	readonly fallbackText: string;
	/** Rows that start after today, oldest first. */
	readonly scheduled: readonly SettingScheduledRow[];
	/** Rows that have started, newest first (the first one is the value in force). */
	readonly history: readonly SettingValueRow[];
	readonly choices: readonly SettingChoice[];
	/** "Change cushion". */
	readonly changeLabel: string;
}

export interface SettingGroupView {
	readonly id: SettingGroupId;
	readonly title: string;
	readonly intro: string;
	readonly rows: readonly SettingRowView[];
}

export interface SettingsPageView {
	/** The keys changed most, first. */
	readonly featured: readonly SettingRowView[];
	/** The other keys, by group (a group with none left is not listed: the featured keys are above, once). */
	readonly groups: readonly SettingGroupView[];
	/** "22 settings. 1 is waiting for a day." */
	readonly countText: string;
	readonly todayText: string;
	/** Today, and the last day a change may start: the day picker's limits. */
	readonly today: IsoDate;
	readonly lastDay: IsoDate;
	/** Keys in the table that this page doesn't change. */
	readonly otherText: string;
	/** Required keys that have no value in force today (the app fails or warns without them). */
	readonly missing: readonly string[];
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

function rowView(snapshot: SettingsSnapshot, s: SettingSpec): SettingRowView {
	const record = snapshot.settings.find((r) => r.key === s.key);
	const rows = record?.rows ?? [];
	const today = snapshot.today;
	const started = rows.filter((r) => r.effectiveFrom <= today);
	const later = rows.filter((r) => r.effectiveFrom > today);
	const current = valueInForce(rows, today);
	const off = current?.value === "" && !s.required;
	const label = current?.label ?? rows.at(0)?.label ?? s.label;
	const asRow = (r: SettingRowFact): SettingValueRow => ({
		fromText: dayText(r.effectiveFrom),
		valueText: settingValueText(s, r.value, snapshot.people),
		day: r.effectiveFrom,
		off: r.value === "" && !s.required,
	});
	const asScheduled = (r: SettingRowFact): SettingScheduledRow => ({
		...asRow(r),
		editLabel: `Edit ${label.toLowerCase()} change on ${dayText(r.effectiveFrom)}`,
		removeLabel: `Remove ${label.toLowerCase()} change on ${dayText(r.effectiveFrom)}`,
	});
	const newest = rows.at(-1);
	return {
		key: s.key,
		label,
		group: s.group,
		featured: s.featured,
		type: s.type,
		help: s.help,
		sensitive: s.sensitive,
		currentText: current === undefined ? "Not set" : settingValueText(s, current.value, snapshot.people),
		sinceText: current === undefined ? "" : `Since ${dayText(current.effectiveFrom)}.`,
		inForce: current !== undefined && !off,
		off,
		canTurnOff: !s.required && newest !== undefined && newest.value !== "",
		turnOffLabel: `Turn off ${label.toLowerCase()}`,
		fallbackText: current === undefined || off ? (s.fallback ?? "") : "",
		scheduled: later.map(asScheduled),
		history: [...started].reverse().map(asRow),
		choices: s.type === "person" ? snapshot.people : (s.choices ?? []),
		changeLabel: `Change ${(current?.label ?? s.label).toLowerCase()}`,
	};
}

/** The page's words. */
export function settingsPage(snapshot: SettingsSnapshot): SettingsPageView {
	const views = SETTING_SPECS.map((s) => rowView(snapshot, s));
	const waiting = views.filter((v) => v.scheduled.length > 0).length;
	const missing = SETTING_SPECS.filter(
		(s) =>
			s.required &&
			valueInForce(snapshot.settings.find((r) => r.key === s.key)?.rows ?? [], snapshot.today) === undefined,
	).map((s) => s.label);
	return {
		featured: views.filter((v) => v.featured),
		groups: SETTING_GROUPS.map((g) => ({
			...g,
			rows: views.filter((v) => v.group === g.id && !v.featured),
		})).filter((g) => g.rows.length > 0),
		countText: `${plural(views.length, "setting", "settings")}.${waiting === 0 ? "" : ` ${plural(waiting, "has a change", "have changes")} waiting for a day.`}`,
		todayText: `Today is ${dayText(snapshot.today)}.`,
		today: snapshot.today,
		lastDay: lastSettingDay(snapshot.today),
		otherText:
			snapshot.other.length === 0
				? ""
				: `Also in the table, and not changed here: ${snapshot.other.join(", ")}.`,
		missing,
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------------------------------------------

export type SettingFormField = "value" | "effectiveFrom";

/** What is typed: the value as a person writes it, the day it starts, and the stamp the page was shown. */
export interface SettingFormInput {
	readonly key: string;
	readonly value: string;
	readonly effectiveFrom: string;
	readonly expected: string;
}

/** The request to send: the same fields, checked. The Worker runs the check again and decides what is stored. */
export interface SettingSaveRequest {
	readonly key: string;
	readonly value: string;
	readonly effectiveFrom: IsoDate;
	readonly expected: string;
}

/** A question to answer before a save goes through. */
export interface SettingConfirm {
	readonly title: string;
	readonly lines: readonly string[];
}

export type SettingFormCheck =
	| {
			readonly ok: true;
			readonly request: SettingSaveRequest;
			/** The text that is stored (a number in cents, a JSON list ...). Never shown for a sensitive key. */
			readonly stored: string;
			/** The label the new row gets: the key's own, as the latest row has it. */
			readonly label: string;
			/** What the change does, in a sentence. */
			readonly summary: string;
			/** Words that don't block the save. */
			readonly warnings: readonly string[];
			/** Present when the change must be confirmed first. */
			readonly confirm?: SettingConfirm;
	  }
	| {
			readonly ok: false;
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<SettingFormField, string>>>;
			readonly first: SettingFormField;
	  }
	/** Someone changed this key since the form was shown. */
	| { readonly ok: false; readonly kind: "stale"; readonly message: string }
	/** The key isn't one this page changes (unknown or sealed). */
	| { readonly ok: false; readonly kind: "unknown"; readonly message: string };

export const SETTING_STALE_WORDS =
	"This setting was changed by someone else since you opened it. The page has been read again: look at the new value, then change it if you still want to.";
export const SETTING_UNKNOWN_WORDS = "That isn't a setting you can change here.";

/** What the form starts with for a key: today, the stamp the page was shown, and the current value as it is typed. */
export function settingFormStart(snapshot: SettingsSnapshot, key: string): SettingFormInput | undefined {
	const s = settingSpec(key);
	const record = snapshot.settings.find((r) => r.key === key);
	if (s === undefined || record === undefined) return undefined;
	const current = valueInForce(record.rows, snapshot.today);
	return {
		key,
		value: current === undefined ? "" : settingInputText(s, current.value),
		effectiveFrom: snapshot.today,
		expected: record.version,
	};
}

type ValueCheck =
	{ readonly ok: true; readonly stored: string } | { readonly ok: false; readonly error: string };
const bad = (error: string): ValueCheck => ({ ok: false, error });
const good = (stored: string): ValueCheck => ({ ok: true, stored });

const hasControl = (text: string): boolean =>
	Array.from(text).some((char) => {
		const code = char.charCodeAt(0);
		return code < 32 || code === 127;
	});

function checkWords(typed: string, label: string): ValueCheck {
	if (hasControl(typed)) return bad("Use plain words, with no line breaks.");
	const words = typed
		.split(",")
		.map((w) => w.trim())
		.filter((w) => w !== "");
	if (words.length === 0) return bad(`Add at least one word to ${label.toLowerCase()}.`);
	if (words.length > MAX_SETTING_WORDS)
		return bad(`That is too many words: ${String(MAX_SETTING_WORDS)} at most.`);
	const long = words.find((w) => w.length > MAX_SETTING_TEXT);
	if (long !== undefined)
		return bad(`"${long.slice(0, 20)}..." is too long: ${String(MAX_SETTING_TEXT)} characters at most.`);
	const seen = new Set<string>();
	for (const word of words) {
		const key = word.toLowerCase();
		if (seen.has(key)) return bad(`"${word}" is in the list twice. Say each word once.`);
		seen.add(key);
	}
	return good(JSON.stringify(words));
}

/** What a buyer's tag is checked against: the words with a meaning, and the other buyers' tags (in force or waiting). */
export interface SettingTagContext {
	readonly words: readonly TagWord[];
	readonly buyerTags: readonly { readonly tag: string; readonly label: string }[];
}

function tagContextOf(snapshot: SettingsSnapshot, key: string): SettingTagContext {
	const buyerTags = CHRISTMAS_BUYERS.flatMap((buyer) => {
		const other = CHRISTMAS_TAG_KEYS[buyer];
		if (other === key) return [];
		const rows = snapshot.settings.find((r) => r.key === other)?.rows ?? [];
		const now = valueInForce(rows, snapshot.today);
		const live = [
			...(now === undefined ? [] : [now]),
			...rows.filter((r) => r.effectiveFrom > snapshot.today),
		];
		return live.flatMap((r) => (r.value === "" ? [] : [{ tag: r.value, label: buyerLabel(buyer) }]));
	});
	return { words: snapshot.tagWords ?? [], buyerTags };
}

/**
 * A buyer's tag (MR-531): the tag list's shape, and never a person's, a debt's, `#none`, `#private` or another buyer's. An envelope's
 * or a fund's word is allowed, because counting it moves nothing (the save warns).
 */
function checkBuyerTag(typed: string, context: SettingTagContext): ValueCheck {
	const name = tidyTagName(typed);
	const shape = tagNameProblem(name);
	if (shape !== undefined) return bad(shape);
	const same = (tag: string): boolean => tagKey(tag) === tagKey(name);
	if (name === "none" || name === "private")
		return bad(`#${name} already means something. Pick another word.`);
	const word = context.words.find((w) => (w.kind === "owner" || w.kind === "debt") && same(w.tag));
	if (word !== undefined) {
		return bad(`#${name} is already ${wordOwnerText(word.kind)}, and that meaning stays. Pick another word.`);
	}
	const other = context.buyerTags.find((b) => same(b.tag));
	if (other !== undefined)
		return bad(`#${name} is already the ${other.label} buyer's tag. Pick another word.`);
	return good(name);
}

/** Reads the typed value for a key into the text that is stored, or says what is wrong in plain words. */
export function settingValueCheck(
	s: SettingSpec,
	typedRaw: string,
	people: readonly SettingChoice[] = [],
	context: SettingTagContext = { words: [], buyerTags: [] },
): ValueCheck {
	const typed = typedRaw.trim();
	if (typed === "") {
		return bad(
			s.type === "tags"
				? "Type {} for no other spellings."
				: s.type === "choice" || s.type === "person"
					? "Pick one."
					: s.required
						? "Enter a value. A setting always needs one."
						: "Enter a value. To have none, use Turn off.",
		);
	}
	switch (s.type) {
		case "cents": {
			const amount = parseAmountText(typed);
			if ("problem" in amount) return bad(amount.problem);
			if (amount.cents > MAX_SETTING_CENTS) return bad("That amount is too big.");
			if (s.key === "add_sanity_cap" && amount.cents === 0) {
				return bad("The limit has to be more than $0.00, or it would refuse every purchase.");
			}
			if (
				s.key === "backup_fund_target" &&
				(amount.cents === 0 || amount.cents > BACKUP_FUND_TARGET_MAX_CENTS)
			) {
				return bad(
					"The target has to be more than $0.00 and at most $1,000,000.00. To have none, use Turn off.",
				);
			}
			return good(String(amount.cents));
		}
		case "count": {
			if (!/^\d{1,3}$/.test(typed))
				return bad(`Enter a whole number from 0 to ${String(MAX_ROLL_CAP_DAYS)}.`);
			if (Number(typed) > MAX_ROLL_CAP_DAYS)
				return bad(`That is too many: ${String(MAX_ROLL_CAP_DAYS)} at most.`);
			return good(String(Number(typed)));
		}
		case "weekly-hours": {
			const range = `Enter a whole number of hours from ${String(MIN_HOURS_PER_WEEK)} to ${String(MAX_HOURS_PER_WEEK)}.`;
			if (!/^\d{1,3}$/.test(typed)) return bad(range);
			const hours = Number(typed);
			return hours < MIN_HOURS_PER_WEEK || hours > MAX_HOURS_PER_WEEK ? bad(range) : good(String(hours));
		}
		case "choice":
			return s.choices?.some((c) => c.value === typed) === true
				? good(typed)
				: bad("Pick one of the choices.");
		case "person":
			return people.some((p) => p.value === typed) ? good(typed) : bad("Pick one of the people.");
		case "hour": {
			if (!/^\d{1,2}$/.test(typed) || Number(typed) > 23)
				return bad("Enter one hour, a whole number from 0 to 23.");
			return good(String(Number(typed)));
		}
		case "hours": {
			const parts = typed.split(/[\s,]+/).filter((p) => p !== "");
			if (!parts.every((p) => /^\d{1,2}$/.test(p)))
				return bad("Enter hours as whole numbers from 0 to 23, like 3, 9, 15, 21.");
			const hours = parts.map(Number);
			const problems = jobScheduleProblems({ ...DEFAULT_JOB_SCHEDULE, pullHours: hours });
			const first = problems.at(0);
			if (first !== undefined) return bad(first);
			return good(JSON.stringify([...hours].sort((a, b) => a - b)));
		}
		case "words":
			return checkWords(typed, s.label);
		case "tag":
			return checkBuyerTag(typed, context);
		case "text": {
			if (hasControl(typed)) return bad("Use plain text, with no line breaks.");
			if (s.key === CHRISTMAS_NAME_KEY) {
				if (typed.length > CHRISTMAS_NAME_MAX)
					return bad(`That is too long: ${String(CHRISTMAS_NAME_MAX)} characters at most.`);
				const taken = CHRISTMAS_BUYERS.some(
					(b) => b !== "fund" && buyerLabel(b).toLowerCase() === typed.toLowerCase(),
				);
				if (taken) return bad("That is already another buyer's name.");
			}
			if (typed.length > MAX_SETTING_TEXT)
				return bad(`That is too long: ${String(MAX_SETTING_TEXT)} characters at most.`);
			return good(typed);
		}
		case "phone": {
			if (/[a-z]/i.test(typed))
				return bad("A phone number has digits only. Leave out letters and words like ext.");
			const number = typed.replace(/[^\d+]/g, "");
			if (smsLinkFor(number) === undefined) {
				return bad("That isn't a phone number: use 7 to 15 digits, with an optional + at the start.");
			}
			return good(number);
		}
		case "discord-user": {
			if (!DISCORD_USER_ID.test(typed)) {
				return bad(
					"A Discord user id is 17 to 20 digits. In Discord, turn on Developer Mode, then right-click the person and Copy User ID.",
				);
			}
			return good(typed);
		}
		case "timezone": {
			if (!/^[A-Za-z]/.test(typed) || !typed.split("/").every((part) => /^[A-Za-z0-9_+-]+$/.test(part))) {
				return bad("Enter a time zone name like America/New_York.");
			}
			try {
				new Intl.DateTimeFormat("en-CA", { timeZone: typed });
			} catch {
				return bad("That isn't a time zone the app knows. Use a name like America/New_York.");
			}
			return good(typed);
		}
		case "tags": {
			if (typed.length > MAX_SETTING_JSON) return bad("That is too long.");
			let parsed: unknown;
			try {
				parsed = JSON.parse(typed);
			} catch {
				return bad('That isn\'t readable. Write it like {"groceries": ["grocery"]}.');
			}
			if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
				return bad('Write a list of tags like {"groceries": ["grocery"]}.');
			}
			const read = parseTagAliases(typed);
			const problem = read.problems.at(0);
			if (problem !== undefined) return bad(problem);
			return good(JSON.stringify(read.aliases));
		}
	}
}

/** The day checks (a day that is today or later, within the year, and free for this key). */
function dayCheck(
	snapshot: SettingsSnapshot,
	s: SettingSpec,
	rows: readonly SettingRowFact[],
	typed: string,
): string | undefined {
	if (!isIsoDate(typed)) return "Pick the day this starts.";
	if (typed < snapshot.today) {
		return "Pick today or a later day. A change can't start on a day that has already gone by.";
	}
	if (daysBetween(snapshot.today, typed) > MAX_SETTING_AHEAD_DAYS) return "Pick a day within the next year.";
	if (rows.some((r) => r.effectiveFrom === typed)) {
		return "This setting already has a value that starts on that day. Pick another day.";
	}
	if (s.required && valueInForce(rows, snapshot.today) === undefined && typed !== snapshot.today) {
		return "This setting has no value yet, so the first one has to start today.";
	}
	return undefined;
}

/** The warnings a good change carries (it still saves). */
function changeWarnings(
	s: SettingSpec,
	stored: string,
	day: IsoDate,
	today: IsoDate,
	words: readonly TagWord[] = [],
): string[] {
	const out: string[] = [];
	const shared = words.find(
		(w) => (w.kind === "envelope" || w.kind === "fund") && tagKey(w.tag) === tagKey(stored),
	);
	if (s.type === "tag" && shared !== undefined) {
		out.push(
			`#${stored} is also ${wordOwnerText(shared.kind)}. Lines with it still draw on it, and count for this buyer too.`,
		);
	}
	if (s.key === "reconcile_mode" && stored === "off") {
		out.push(
			`The app stops reading the bank ${day === today ? "now" : `from ${dayText(day)}`}, and the dashboard says its bank facts are old.`,
		);
	}
	if (s.key === "reconcile_mode" && stored === "dry-run") {
		out.push("The app keeps reading the bank but writes nothing, so entries stop being matched and locked.");
	}
	if (s.key === "time_zone") {
		out.push("Every day boundary moves with the time zone, so check the dashboard afterwards.");
	}
	return out;
}

/** The question before going live (and any other change that must be confirmed), or none. */
function confirmFor(
	s: SettingSpec,
	stored: string,
	day: IsoDate,
	today: IsoDate,
	rows: readonly SettingRowFact[],
): SettingConfirm | undefined {
	if (s.key !== "reconcile_mode" || stored !== "live") return undefined;
	if (valueInForce(rows, day)?.value === "live") return undefined;
	return {
		title: "Turn on live bank writes?",
		lines: [
			"Live means the app changes the record from the bank: it adds the lines it finds, marks entries that match as Posted and locked, and moves entries that haven't posted to the next day.",
			"Dry run only reports what it would do and writes nothing.",
			"You can go back to dry run any time, but what live has already changed stays changed.",
			day === today ? "It starts at the next bank pull." : `It starts on ${dayText(day)}.`,
		],
	};
}

/** Checks the form against the page's data: the Worker runs exactly this on its own rows. */
export function settingFormCheck(snapshot: SettingsSnapshot, input: SettingFormInput): SettingFormCheck {
	const s = settingSpec(input.key);
	if (s === undefined) return { ok: false, kind: "unknown", message: SETTING_UNKNOWN_WORDS };
	const record = snapshot.settings.find((r) => r.key === s.key);
	const rows = record?.rows ?? [];
	if (input.expected !== (record?.version ?? settingVersion([]))) {
		return { ok: false, kind: "stale", message: SETTING_STALE_WORDS };
	}
	const errors: Partial<Record<SettingFormField, string>> = {};
	const value = settingValueCheck(s, input.value, snapshot.people, tagContextOf(snapshot, s.key));
	if (!value.ok) errors.value = value.error;
	const dayProblem = dayCheck(snapshot, s, rows, input.effectiveFrom);
	if (dayProblem !== undefined) errors.effectiveFrom = dayProblem;
	if (!isIsoDate(input.effectiveFrom) || !value.ok || dayProblem !== undefined) {
		const first: SettingFormField = errors.value !== undefined ? "value" : "effectiveFrom";
		return { ok: false, kind: "refused", errors, first };
	}
	const day = input.effectiveFrom;
	// The same value as the one already in force that day changes nothing (a sensitive key shows only a mask, so it is never compared).
	const same = valueInForce(rows, day);
	if (!s.sensitive && same !== undefined && same.value === value.stored) {
		return {
			ok: false,
			kind: "refused",
			errors: { value: "That is the value already in force from that day. Change it, or cancel." },
			first: "value",
		};
	}
	const confirm = confirmFor(s, value.stored, day, snapshot.today, rows);
	const shown = s.sensitive ? maskSetting(value.stored) : settingValueText(s, value.stored, snapshot.people);
	const label = rows.at(-1)?.label ?? s.label;
	const summary =
		day === snapshot.today
			? `${label} is now ${shown}.`
			: `${label} will be ${shown} from ${dayText(day)}. Until then it stays as it is.`;
	return {
		ok: true,
		request: { key: s.key, value: input.value.trim(), effectiveFrom: day, expected: input.expected },
		stored: value.stored,
		label,
		summary,
		warnings: changeWarnings(s, value.stored, day, snapshot.today, snapshot.tagWords),
		...(confirm === undefined ? {} : { confirm }),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Turn off, edit and remove (rows that wait for a later day)
// ---------------------------------------------------------------------------------------------------------------

export const SETTING_GONE_WORDS =
	"That change isn't there any more. The page has been read again: look at what is there now.";
export const SETTING_STARTED_WORDS =
	"That change has already started, so it can't be edited or removed. Change the setting from today instead.";

/** What is typed to turn a key off: the day it stops, and the stamp the page was shown. */
export interface SettingOffInput {
	readonly key: string;
	readonly effectiveFrom: string;
	readonly expected: string;
}

/**
 * Turning an OPTIONAL key off: a new row from a day whose value is blank, which the app reads as "none" (the Add it limit has no
 * limit, the phone has no Text link, the job hours are the default). It is a save with a blank value, so it answers like one
 * ({@link SettingFormCheck}, `request.value` blank, `stored` blank) and the same day rules apply. A required key can't be turned
 * off, and a key that has no value from that day on has nothing to turn off. Every refusal is on the day field.
 */
export function settingOffCheck(snapshot: SettingsSnapshot, input: SettingOffInput): SettingFormCheck {
	const s = settingSpec(input.key);
	if (s === undefined) return { ok: false, kind: "unknown", message: SETTING_UNKNOWN_WORDS };
	const record = snapshot.settings.find((r) => r.key === s.key);
	const rows = record?.rows ?? [];
	if (input.expected !== (record?.version ?? settingVersion([]))) {
		return { ok: false, kind: "stale", message: SETTING_STALE_WORDS };
	}
	const label = rows.at(-1)?.label ?? s.label;
	const refuse = (message: string): SettingFormCheck => ({
		ok: false,
		kind: "refused",
		errors: { effectiveFrom: message },
		first: "effectiveFrom",
	});
	if (s.required) return refuse(`${label} can't be turned off: the app needs a value for it.`);
	const dayProblem = dayCheck(snapshot, s, rows, input.effectiveFrom);
	if (dayProblem !== undefined || !isIsoDate(input.effectiveFrom)) {
		return refuse(dayProblem ?? "Pick the day this stops.");
	}
	const day = input.effectiveFrom;
	const then = valueInForce(rows, day);
	if (then === undefined || then.value === "") {
		return refuse(
			then === undefined
				? `${label} has no value from that day, so there is nothing to turn off.`
				: `${label} is already turned off from that day.`,
		);
	}
	return {
		ok: true,
		request: { key: s.key, value: "", effectiveFrom: day, expected: input.expected },
		stored: "",
		label,
		summary:
			day === snapshot.today
				? `${label} is now turned off.`
				: `${label} will be turned off from ${dayText(day)}. Until then it stays as it is.`,
		warnings: s.fallback === undefined ? [] : [`While it is off: ${s.fallback}`],
	};
}

/** The key's row that waits for a later day on `day`, or why there is none. */
function waitingRow(
	snapshot: SettingsSnapshot,
	rows: readonly SettingRowFact[],
	day: string,
): { readonly row: SettingRowFact } | { readonly gone: string } {
	const row = rows.find((r) => r.effectiveFrom === day);
	if (row === undefined) return { gone: SETTING_GONE_WORDS };
	if (row.effectiveFrom <= snapshot.today) return { gone: SETTING_STARTED_WORDS };
	return { row };
}

/** What the form starts with to edit the row that waits for `day`: its value as it is typed (a sensitive key starts empty). */
export function settingEditStart(
	snapshot: SettingsSnapshot,
	key: string,
	day: string,
): SettingFormInput | undefined {
	const s = settingSpec(key);
	const record = snapshot.settings.find((r) => r.key === key);
	if (s === undefined || record === undefined) return undefined;
	const found = waitingRow(snapshot, record.rows, day);
	if ("gone" in found) return undefined;
	return {
		key,
		value: settingInputText(s, found.row.value),
		effectiveFrom: found.row.effectiveFrom,
		expected: record.version,
	};
}

/** The answers of an edit or a remove, besides a refusal: the row isn't there to change (gone, or already started). */
export type SettingEditCheck =
	SettingFormCheck | { readonly ok: false; readonly kind: "gone"; readonly message: string };

/**
 * Editing a row that waits for a later day (MR-121): its VALUE changes; its key and day never do (to move it, remove it and
 * change the key from the new day). Only a row strictly after today can be edited: one in force or in the past is history. The
 * value is checked as a save's is; the same value, a stale stamp, an unknown key and a row that isn't waiting are refused.
 * A good edit answers like a save, with `request.effectiveFrom` the row's own day.
 */
export function settingEditCheck(snapshot: SettingsSnapshot, input: SettingFormInput): SettingEditCheck {
	const s = settingSpec(input.key);
	if (s === undefined) return { ok: false, kind: "unknown", message: SETTING_UNKNOWN_WORDS };
	const record = snapshot.settings.find((r) => r.key === s.key);
	const rows = record?.rows ?? [];
	if (input.expected !== (record?.version ?? settingVersion([]))) {
		return { ok: false, kind: "stale", message: SETTING_STALE_WORDS };
	}
	const found = waitingRow(snapshot, rows, input.effectiveFrom);
	if ("gone" in found) return { ok: false, kind: "gone", message: found.gone };
	const value = settingValueCheck(s, input.value, snapshot.people, tagContextOf(snapshot, s.key));
	if (!value.ok) {
		return { ok: false, kind: "refused", errors: { value: value.error }, first: "value" };
	}
	if (!s.sensitive && found.row.value === value.stored) {
		return {
			ok: false,
			kind: "refused",
			errors: { value: "That is the value this change already has. Change it, or cancel." },
			first: "value",
		};
	}
	const day = found.row.effectiveFrom;
	// What was in force before this row: the question about going live is asked against that.
	const before = rows.filter((r) => r.effectiveFrom !== day);
	const confirm = confirmFor(s, value.stored, day, snapshot.today, before);
	const shown = s.sensitive ? maskSetting(value.stored) : settingValueText(s, value.stored, snapshot.people);
	const label = rows.at(-1)?.label ?? s.label;
	return {
		ok: true,
		request: { key: s.key, value: input.value.trim(), effectiveFrom: day, expected: input.expected },
		stored: value.stored,
		label,
		summary: `${label} will be ${shown} from ${dayText(day)}. Until then it stays as it is.`,
		warnings: changeWarnings(s, value.stored, day, snapshot.today, snapshot.tagWords),
		...(confirm === undefined ? {} : { confirm }),
	};
}

/** What is sent to remove a waiting row: its day and the stamp the page was shown. */
export interface SettingRemoveInput {
	readonly key: string;
	readonly effectiveFrom: string;
	readonly expected: string;
}

export type SettingRemoveCheck =
	| {
			readonly ok: true;
			readonly request: { readonly key: string; readonly effectiveFrom: IsoDate; readonly expected: string };
			readonly label: string;
			/** What removing it does, in a sentence (the question's words). */
			readonly summary: string;
			/** The row's value in words (masked for a sensitive key). */
			readonly valueText: string;
	  }
	| { readonly ok: false; readonly kind: "stale"; readonly message: string }
	| { readonly ok: false; readonly kind: "unknown"; readonly message: string }
	| { readonly ok: false; readonly kind: "gone"; readonly message: string };

/**
 * Removing a row that waits for a later day (MR-121): the Worker archives it (never deletes it), so the key carries on as it was
 * and the day is free again. Only a row strictly after today; one in force or in the past is history and stays. A key that is
 * required keeps its value in force today whatever is removed, because only rows after today go.
 */
export function settingRemoveCheck(
	snapshot: SettingsSnapshot,
	input: SettingRemoveInput,
): SettingRemoveCheck {
	const s = settingSpec(input.key);
	if (s === undefined) return { ok: false, kind: "unknown", message: SETTING_UNKNOWN_WORDS };
	const record = snapshot.settings.find((r) => r.key === s.key);
	const rows = record?.rows ?? [];
	if (input.expected !== (record?.version ?? settingVersion([]))) {
		return { ok: false, kind: "stale", message: SETTING_STALE_WORDS };
	}
	const found = waitingRow(snapshot, rows, input.effectiveFrom);
	if ("gone" in found) return { ok: false, kind: "gone", message: found.gone };
	const day = found.row.effectiveFrom;
	const label = rows.at(-1)?.label ?? s.label;
	const valueText = settingValueText(s, found.row.value, snapshot.people);
	return {
		ok: true,
		request: { key: s.key, effectiveFrom: day, expected: input.expected },
		label,
		valueText,
		summary: `Remove the change to ${valueText} on ${dayText(day)}? ${label} stays as it is now.`,
	};
}

/** The last day a change may start, for the day picker. */
export const lastSettingDay = (today: IsoDate): IsoDate => addDays(today, MAX_SETTING_AHEAD_DAYS);
