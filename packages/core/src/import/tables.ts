/**
 * Reading the list tabs of the download (Aliases, Recurring, Settings, Cards, Accounts, Envelopes). Each tab has a
 * header row naming its columns; a table is found by its headers, wherever on the tab they sit, so a moved or
 * re-ordered column is still read right. Every non-blank row ends as a row to load, a row rejected with a reason,
 * or a row skipped on purpose with a reason: nothing disappears.
 */

import { instantInZone, isIsoDate, parseIsoDate, type IsoDate } from "../dates.ts";
import {
	addressOf,
	cellAt,
	isBlank,
	serialToDate,
	sheetExtent,
	textOf,
	exactCents,
	moneyText,
	type Cell,
	type Sheet,
} from "./workbook.ts";

/** A row (or cell) the import did not load, and why. */
export interface Outcome {
	readonly tab: string;
	/** The row number in the tab. */
	readonly row: number;
	/** A short name for the row, to find it by (never a secret: last-4s are left out). */
	readonly label: string;
	readonly reason: string;
}

export interface Parsed<T> {
	readonly rows: readonly T[];
	readonly rejected: readonly Outcome[];
	/** Left out on purpose (derived or retired), with the reason. */
	readonly skipped: readonly Outcome[];
	/** Non-blank rows the file has in this table. */
	readonly dataRows: number;
	/** Set when the table itself wasn't found. */
	readonly missing?: string;
}

/** A found table: the header row and the column of each header (by lower-case name). */
export interface Table {
	readonly headerRow: number;
	readonly columns: ReadonlyMap<string, number>;
	readonly lastRow: number;
}

const norm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Finds a table by its headers: the first row (within the first rows of the tab) where every required header is in
 * one run of columns starting at a cell matching the first header. Rows below run to the first completely blank row.
 */
export function findTable(
	sheet: Sheet,
	headers: readonly string[],
	optional: readonly string[] = [],
	maxHeaderRow = 40,
): Table | undefined {
	const want = headers.map(norm);
	const extent = sheetExtent(sheet);
	for (let row = 1; row <= Math.min(maxHeaderRow, extent.rows); row++) {
		for (let col = 1; col <= extent.cols; col++) {
			if (norm(textOf(cellAt(sheet, row, col))) !== want[0]) continue;
			const columns = new Map<string, number>();
			let width = want.length;
			const found = want.map((h, i) =>
				norm(textOf(cellAt(sheet, row, col + i))) === h ? col + i : undefined,
			);
			if (found.some((c) => c === undefined)) continue;
			want.forEach((h, i) => columns.set(h, found.at(i) ?? col + i));
			for (const extra of optional.map(norm)) {
				if (norm(textOf(cellAt(sheet, row, col + width))) === extra) {
					columns.set(extra, col + width);
					width++;
				}
			}
			let last = row;
			for (let r = row + 1; r <= extent.rows; r++) {
				const blank = [...columns.values()].every((c) => isBlank(cellAt(sheet, r, c)));
				if (blank) break;
				last = r;
			}
			return { headerRow: row, columns, lastRow: last };
		}
	}
	return undefined;
}

/** The cell of a header in a row of a table. */
export function tableCell(sheet: Sheet, table: Table, row: number, header: string): Cell | undefined {
	const col = table.columns.get(norm(header));
	return col === undefined ? undefined : cellAt(sheet, row, col);
}

/** A cell's text (dates as days), trimmed. */
export function cellText(cell: Cell | undefined, dates1904 = false): string {
	return textOf(cell, dates1904);
}

/** A day typed or formatted as a date: a date cell, a serial number, or text like 2026-03-02 or 3/2/2026. */
export function cellDate(cell: Cell | undefined, dates1904 = false): IsoDate | undefined {
	if (cell === undefined || isBlank(cell)) return undefined;
	if (cell.kind === "date" || cell.kind === "number") return serialToDate(Number(cell.value), dates1904);
	const text = String(cell.value).trim();
	if (isIsoDate(text)) return text;
	const head = /^(\d{4}-\d{2}-\d{2})[T ]/.exec(text);
	if (head?.[1] !== undefined && isIsoDate(head[1])) return head[1];
	const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
	if (us) {
		const iso = `${us[3] ?? ""}-${(us[1] ?? "").padStart(2, "0")}-${(us[2] ?? "").padStart(2, "0")}`;
		return isIsoDate(iso) ? iso : undefined;
	}
	return undefined;
}

/** A dollar amount typed or formatted as money, in cents; undefined when it isn't a number. */
export function cellCents(cell: Cell | undefined): number | undefined {
	if (cell === undefined || isBlank(cell)) return undefined;
	if (cell.kind === "number") return exactCents(Number(cell.value));
	if (cell.kind !== "text") return undefined;
	const money = moneyText(String(cell.value));
	if (money === undefined) return undefined;
	const n = exactCents(Number(money.plain));
	return n === undefined ? undefined : money.negative ? -n : n;
}

const outcome = (tab: string, row: number, label: string, reason: string): Outcome => ({
	tab,
	row,
	label,
	reason,
});

// ---------------------------------------------------------------------------------------------------------------
// Who: owner names and tags, as people in the app

/** A person the import can point at. */
export interface PersonRef {
	readonly id: string;
	readonly name: string;
	readonly tag: string;
}

/** What the household file adds: the Sheet's spellings of owners that aren't a person's name or tag. */
export type OwnerNames = Readonly<Record<string, string>>;

export const HOUSEHOLD_OWNER = "household";

/** A person id, `household`, or undefined, for an owner as the Sheet writes it (a name or a tag, any case). */
export function ownerFor(
	raw: string,
	people: readonly PersonRef[],
	names: OwnerNames = {},
): string | undefined {
	const key = raw.trim().replace(/^#/, "").toLowerCase();
	if (key === "") return undefined;
	if (key === HOUSEHOLD_OWNER) return HOUSEHOLD_OWNER;
	const named = Object.entries(names).find(([k]) => k.toLowerCase() === key)?.[1];
	if (named !== undefined)
		return named === HOUSEHOLD_OWNER || people.some((p) => p.id === named) ? named : undefined;
	return people.find(
		(p) => p.name.toLowerCase() === key || p.tag.toLowerCase() === key || p.id.toLowerCase() === key,
	)?.id;
}

// ---------------------------------------------------------------------------------------------------------------
// Aliases

export type AliasEnvelopeKey = "envelope_groceries" | "envelope_shopping" | "envelope_eating_out" | "none";

export interface AliasImport {
	readonly row: number;
	readonly match: string;
	readonly merchant: string;
	/** The Sheet's envelope key (a setting key), `none`, or absent. */
	readonly envelopeKey?: string;
	readonly owner?: string;
	readonly notes: string;
}

export const ALIAS_HEADERS = ["Match", "Canonical merchant", "Default envelope", "Default owner"] as const;

/** Rows of the Aliases tab. Envelope keys are checked later against the envelopes the household has. */
export function parseAliases(
	sheet: Sheet,
	people: readonly PersonRef[],
	names: OwnerNames,
	envelopeKeys: readonly string[],
): Parsed<AliasImport> {
	const table = findTable(sheet, ALIAS_HEADERS, ["Notes"]);
	if (!table) return { rows: [], rejected: [], skipped: [], dataRows: 0, missing: "no Aliases table found" };
	const rows: AliasImport[] = [];
	const rejected: Outcome[] = [];
	const seen = new Map<string, number>();
	let dataRows = 0;
	for (let r = table.headerRow + 1; r <= table.lastRow; r++) {
		const get = (h: string): string => cellText(tableCell(sheet, table, r, h));
		const match = get("Match");
		const merchant = get("Canonical merchant");
		if (match === "" && merchant === "") continue;
		dataRows++;
		const label = match || merchant;
		const problems: string[] = [];
		if (match === "") problems.push("no Match");
		if (merchant === "") problems.push("no canonical merchant");
		const env = get("Default envelope");
		if (env !== "" && env !== "none" && !envelopeKeys.includes(env))
			problems.push(`unknown default envelope "${env}"`);
		const ownerText = get("Default owner");
		const owner = ownerText === "" ? undefined : ownerFor(ownerText, people, names);
		if (ownerText !== "" && owner === undefined)
			problems.push(`owner "${ownerText}" isn't a person in the app yet`);
		const key = match.toLowerCase().replace(/[^a-z0-9]+/g, "");
		const dup = seen.get(key);
		if (key !== "" && dup !== undefined) problems.push(`same Match as row ${String(dup)}`);
		if (problems.length > 0) {
			rejected.push(outcome(sheet.name, r, label, problems.join("; ")));
			continue;
		}
		seen.set(key, r);
		rows.push({
			row: r,
			match,
			merchant,
			...(env === "" ? {} : { envelopeKey: env }),
			...(owner === undefined ? {} : { owner }),
			notes: get("Notes"),
		});
	}
	return { rows, rejected, skipped: [], dataRows };
}

// ---------------------------------------------------------------------------------------------------------------
// Recurring

export type RecurringKindName = "fixed" | "variable bill" | "flex" | "transfer" | "income";

export interface RecurringImport {
	readonly row: number;
	readonly name: string;
	readonly amountCents: number;
	readonly kind: RecurringKindName;
	readonly paycheck?: "paycheck" | "mortgage paycheck";
	readonly unit: "week" | "month" | "year";
	readonly every: number;
	readonly weekday?: number;
	readonly dayOfMonth?: number;
	readonly lastDay: boolean;
	readonly start: IsoDate;
	readonly end?: IsoDate;
	readonly shift: "before" | "after" | "none";
	/** The kind was left blank and was filled in from the amount. */
	readonly kindGuessed: boolean;
}

export const RECURRING_HEADERS = [
	"Name",
	"Amount",
	"Unit",
	"Every",
	"Day",
	"Shift",
	"Start",
	"End",
	"Kind",
	"Paycheck",
] as const;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const KIND_MAP: Readonly<Record<string, RecurringKindName>> = {
	fixed: "fixed",
	"variable bill": "variable bill",
	flex: "flex",
	transfer: "transfer",
	income: "income",
};

/** Names of the Recurring rows that are envelope placeholders (their cells in the month tabs are not entries). */
export interface RecurringResult extends Parsed<RecurringImport> {
	readonly placeholderNames: readonly string[];
}

export function parseRecurring(sheet: Sheet, dates1904 = false): RecurringResult {
	const table = findTable(sheet, RECURRING_HEADERS, ["Problems (auto)"]);
	if (!table) {
		const old = findTable(sheet, ["Day", "Name", "Amount", "Frequency"]);
		if (old) {
			const rejected: Outcome[] = [];
			let n = 0;
			for (let r = old.headerRow + 1; r <= old.lastRow; r++) {
				n++;
				rejected.push(
					outcome(
						sheet.name,
						r,
						cellText(tableCell(sheet, old, r, "Name")),
						"the old Recurring layout isn't supported: convert the tab to the Unit / Every layout first",
					),
				);
			}
			return { rows: [], rejected, skipped: [], dataRows: n, placeholderNames: [] };
		}
		return {
			rows: [],
			rejected: [],
			skipped: [],
			dataRows: 0,
			missing: "no Recurring table found",
			placeholderNames: [],
		};
	}
	const rows: RecurringImport[] = [];
	const rejected: Outcome[] = [];
	const skipped: Outcome[] = [];
	const placeholderNames: string[] = [];
	let dataRows = 0;
	for (let r = table.headerRow + 1; r <= table.lastRow; r++) {
		const cell = (h: string): Cell | undefined => tableCell(sheet, table, r, h);
		const get = (h: string): string => cellText(cell(h), dates1904);
		const name = get("Name");
		if (name === "" && get("Amount") === "" && get("Unit") === "") continue;
		dataRows++;
		const problems: string[] = [];
		if (name === "") problems.push("needs a Name");
		const cents = cellCents(cell("Amount"));
		if (cents === undefined || cents === 0)
			problems.push(`Amount "${get("Amount")}" isn't a non-zero number`);
		const unit = get("Unit").toLowerCase();
		if (unit !== "week" && unit !== "month" && unit !== "year")
			problems.push("Unit must be week, month or year");
		const everyText = get("Every");
		const every = everyText === "" ? 1 : Number(everyText);
		if (!Number.isInteger(every) || every < 1) problems.push("Every must be a whole number of 1 or more");
		const dayText = get("Day").toLowerCase();
		let weekday: number | undefined;
		let dayOfMonth: number | undefined;
		let lastDay = false;
		if (unit === "week") {
			const i = WEEKDAYS.indexOf(dayText);
			if (i === -1) problems.push("Day must be a weekday for a weekly item");
			else weekday = i;
		} else if (unit === "month" || unit === "year") {
			if (dayText === "last") lastDay = true;
			else if (/^\d+$/.test(dayText) && Number(dayText) >= 1 && Number(dayText) <= 31)
				dayOfMonth = Number(dayText);
			else problems.push("Day must be 1–31 or Last");
		}
		const shiftText = get("Shift").toLowerCase();
		const shift = shiftText === "" ? "none" : shiftText;
		if (shift !== "before" && shift !== "after" && shift !== "none")
			problems.push("Shift must be before, after or none");
		const start = cellDate(cell("Start"), dates1904);
		if (start === undefined) problems.push("needs a Start date");
		const endCell = cell("End");
		const end = cellDate(endCell, dates1904);
		if (!isBlank(endCell) && end === undefined) problems.push("End isn't a date");
		if (start !== undefined && end !== undefined && end < start) problems.push("End is before Start");
		const kindText = get("Kind").toLowerCase();
		if (kindText === "envelope") {
			skipped.push(
				outcome(
					sheet.name,
					r,
					name,
					"an envelope placeholder: the app works out the envelope reserve itself",
				),
			);
			placeholderNames.push(name);
			continue;
		}
		if (kindText !== "" && !Object.hasOwn(KIND_MAP, kindText))
			problems.push(`Kind "${get("Kind")}" isn't one the app has`);
		const paycheckText = get("Paycheck").toLowerCase();
		let paycheck: RecurringImport["paycheck"];
		if (paycheckText === "paycheck") paycheck = "paycheck";
		else if (paycheckText === "mortgage paycheck") paycheck = "mortgage paycheck";
		else if (paycheckText !== "") problems.push("Paycheck must be blank, Paycheck or Mortgage paycheck");
		if (
			problems.length > 0 ||
			cents === undefined ||
			start === undefined ||
			(unit !== "week" && unit !== "month" && unit !== "year") ||
			(shift !== "before" && shift !== "after" && shift !== "none")
		) {
			rejected.push(outcome(sheet.name, r, name || `row ${String(r)}`, problems.join("; ")));
			continue;
		}
		const mapped = Object.entries(KIND_MAP).find(([k]) => k === kindText)?.[1];
		const kind: RecurringKindName = mapped ?? (paycheck !== undefined || cents > 0 ? "income" : "fixed");
		rows.push({
			row: r,
			name,
			amountCents: cents,
			kind,
			...(paycheck === undefined ? {} : { paycheck }),
			unit,
			every,
			...(weekday === undefined ? {} : { weekday }),
			...(dayOfMonth === undefined ? {} : { dayOfMonth }),
			lastDay,
			start,
			...(end === undefined ? {} : { end }),
			shift,
			kindGuessed: mapped === undefined,
		});
	}
	return { rows, rejected, skipped, dataRows, placeholderNames };
}

// ---------------------------------------------------------------------------------------------------------------
// Settings

export type SettingType = "money" | "count" | "ratio" | "text" | "time" | "last4" | "mode";

/** What each key of the Settings tab is, and where it goes in the app. `weekly` and `account` keys go elsewhere. */
export const SETTING_MAP: Readonly<
	Record<string, { type: SettingType; to: string; goes?: "setting" | "weekly" | "account" | "mode" }>
> = {
	cushion: { type: "money", to: "cushion" },
	sanity_cap: { type: "money", to: "add_sanity_cap" },
	escrow: { type: "money", to: "escrow" },
	set_aside: { type: "money", to: "set_aside" },
	roll_cap_days: { type: "count", to: "roll_cap_days" },
	envelope_groceries: { type: "money", to: "envelope_groceries", goes: "weekly" },
	envelope_shopping: { type: "money", to: "envelope_shopping", goes: "weekly" },
	envelope_eating_out: { type: "money", to: "envelope_eating_out", goes: "weekly" },
	flag_new_merchant_over: { type: "money", to: "flag_new_merchant_over" },
	flag_merchant_median_multiple: { type: "ratio", to: "flag_merchant_median_multiple" },
	audit_single_purchase_over: { type: "money", to: "audit_single_purchase_over" },
	audit_shop_monthly_over: { type: "money", to: "audit_shop_monthly_over" },
	quiet_hours_start: { type: "time", to: "quiet_hours_start" },
	quiet_hours_end: { type: "time", to: "quiet_hours_end" },
	reconcile_mode: { type: "mode", to: "reconcile_mode", goes: "mode" },
	savings_last4: { type: "last4", to: "savings_last4", goes: "account" },
	trust_last4: { type: "last4", to: "trust_last4", goes: "account" },
};
const RETIRED_SETTINGS = ["mortgage_paycheck_min"];

/** A key of the Settings tab: the table above, or any `<name>_phone` (the owner's number, whatever the name). */
const settingDef = (sheetKey: string): (typeof SETTING_MAP)[string] | undefined =>
	Object.entries(SETTING_MAP).find(([k]) => k === sheetKey)?.[1] ??
	(/^[a-z]+_phone$/.test(sheetKey) ? { type: "text", to: "admin_phone" } : undefined);

export interface SettingImport {
	readonly row: number;
	/** The Sheet's key. */
	readonly sheetKey: string;
	/** The app's key. */
	readonly key: string;
	readonly goes: "setting" | "weekly" | "account" | "mode";
	/** The value as the app stores it: cents as digits, text as typed. */
	readonly value: string;
	readonly label: string;
	readonly from: IsoDate;
	readonly notes: string;
}

export const SETTING_HEADERS = ["Key", "Value", "Label", "Effective from"] as const;

export function parseSettings(sheet: Sheet, dates1904 = false): Parsed<SettingImport> {
	const table = findTable(sheet, SETTING_HEADERS, ["Notes"]);
	if (!table) return { rows: [], rejected: [], skipped: [], dataRows: 0, missing: "no Settings table found" };
	const rows: SettingImport[] = [];
	const rejected: Outcome[] = [];
	const skipped: Outcome[] = [];
	let dataRows = 0;
	for (let r = table.headerRow + 1; r <= table.lastRow; r++) {
		const valueCell = tableCell(sheet, table, r, "Value");
		const keyText = cellText(tableCell(sheet, table, r, "Key"));
		if (keyText === "" && isBlank(valueCell)) continue;
		dataRows++;
		const sheetKey = keyText.toLowerCase();
		const label = cellText(tableCell(sheet, table, r, "Label"));
		if (RETIRED_SETTINGS.includes(sheetKey)) {
			skipped.push(outcome(sheet.name, r, sheetKey, "a retired setting"));
			continue;
		}
		const def = settingDef(sheetKey);
		if (def === undefined) {
			rejected.push(
				outcome(sheet.name, r, sheetKey || `row ${String(r)}`, "a setting key the app doesn't know"),
			);
			continue;
		}
		if (isBlank(valueCell)) {
			skipped.push(outcome(sheet.name, r, sheetKey, "blank: not set yet"));
			continue;
		}
		const from = cellDate(tableCell(sheet, table, r, "Effective from"), dates1904);
		if (from === undefined) {
			rejected.push(outcome(sheet.name, r, sheetKey, "needs an Effective from date"));
			continue;
		}
		let value: string | undefined;
		if (def.type === "money") {
			const c = cellCents(valueCell);
			if (c !== undefined) value = String(c);
		} else if (def.type === "count") {
			const t = cellText(valueCell);
			if (/^\d+$/.test(t)) value = t;
		} else if (def.type === "ratio") {
			const t = cellText(valueCell).replace(/[\s,]/g, "");
			if (/^\d*\.?\d+$/.test(t)) value = String(Number(t));
		} else if (def.type === "time") {
			const t = cellText(valueCell);
			const m = /^(\d{1,2}):(\d{2})$/.exec(t);
			if (m && Number(m[1]) <= 23 && Number(m[2]) <= 59)
				value = `${(m[1] ?? "").padStart(2, "0")}:${m[2] ?? ""}`;
			else if (
				// A cell formatted as a time reads as a date (its number format has hours); its value is a fraction of a day.
				(valueCell?.kind === "number" || valueCell?.kind === "date") &&
				Number(valueCell.value) >= 0 &&
				Number(valueCell.value) < 1
			) {
				const minutes = Math.round(Number(valueCell.value) * 1440);
				value = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
			}
		} else if (def.type === "last4") {
			const t =
				valueCell?.kind === "number"
					? String(Math.trunc(Number(valueCell.value))).padStart(4, "0")
					: cellText(valueCell);
			if (/^\d{4}$/.test(t)) value = t;
		} else if (def.type === "mode") {
			const t = cellText(valueCell).toLowerCase();
			if (t === "live" || t === "dry-run" || t === "off") value = t;
		} else value = cellText(valueCell);
		if (value === undefined || value === "") {
			rejected.push(
				outcome(
					sheet.name,
					r,
					sheetKey,
					`"${def.type === "last4" ? "…" : cellText(valueCell)}" isn't a valid ${def.type} value`,
				),
			);
			continue;
		}
		rows.push({
			row: r,
			sheetKey,
			key: def.to,
			goes: def.goes ?? "setting",
			value,
			label,
			from,
			notes: cellText(tableCell(sheet, table, r, "Notes")),
		});
	}
	return { rows, rejected, skipped, dataRows };
}

// ---------------------------------------------------------------------------------------------------------------
// Cards

export interface CardImport {
	readonly row: number;
	readonly last4: string;
	readonly owner: string;
	readonly from?: IsoDate;
	readonly to?: IsoDate;
	readonly notes: string;
}

export const CARD_HEADERS = ["Card", "Owner", "Effective from", "Effective to"] as const;

export function parseCards(
	sheet: Sheet,
	people: readonly PersonRef[],
	names: OwnerNames,
	dates1904 = false,
): Parsed<CardImport> {
	const table = findTable(sheet, CARD_HEADERS, ["Notes", "Problems (auto)"]);
	if (!table) return { rows: [], rejected: [], skipped: [], dataRows: 0, missing: "no Cards table found" };
	const rows: CardImport[] = [];
	const rejected: Outcome[] = [];
	let dataRows = 0;
	for (let r = table.headerRow + 1; r <= table.lastRow; r++) {
		const cardCell = tableCell(sheet, table, r, "Card");
		if (isBlank(cardCell) && isBlank(tableCell(sheet, table, r, "Owner"))) continue;
		dataRows++;
		const problems: string[] = [];
		const raw =
			cardCell?.kind === "number"
				? String(Math.trunc(Number(cardCell.value))).padStart(4, "0")
				: cellText(cardCell);
		if (!/^\d{4}$/.test(raw)) problems.push("the card must be the last 4 digits");
		const ownerText = cellText(tableCell(sheet, table, r, "Owner"));
		const owner = ownerFor(ownerText, people, names);
		if (owner === undefined || owner === HOUSEHOLD_OWNER)
			problems.push(`owner "${ownerText}" isn't a person in the app yet`);
		const fromCell = tableCell(sheet, table, r, "Effective from");
		const toCell = tableCell(sheet, table, r, "Effective to");
		const from = cellDate(fromCell, dates1904);
		const to = cellDate(toCell, dates1904);
		if (!isBlank(fromCell) && from === undefined) problems.push("Effective from isn't a date");
		if (!isBlank(toCell) && to === undefined) problems.push("Effective to isn't a date");
		if (from !== undefined && to !== undefined && to < from)
			problems.push("Effective to is before Effective from");
		if (problems.length > 0 || owner === undefined) {
			rejected.push(outcome(sheet.name, r, `card row ${String(r)}`, problems.join("; ")));
			continue;
		}
		rows.push({
			row: r,
			last4: raw,
			owner,
			...(from === undefined ? {} : { from }),
			...(to === undefined ? {} : { to }),
			notes: cellText(tableCell(sheet, table, r, "Notes")),
		});
	}
	return { rows, rejected, skipped: [], dataRows };
}

// ---------------------------------------------------------------------------------------------------------------
// Accounts

export interface AccountImport {
	readonly row: number;
	readonly name: string;
	readonly role: "checking" | "savings" | "trust";
	readonly balanceCents?: number;
	readonly availableCents?: number;
	/** The bank's "as of" as an ISO moment, when it could be read. */
	readonly asOf?: string;
}

export const ACCOUNT_HEADERS = ["Account", "Kind", "Balance", "Available", "As of"] as const;

/** A day and a time of day on the household's clock, as the UTC moment the database stores. */
function stampOf(day: IsoDate, hour: number, minute: number, timeZone: string | undefined): string {
	if (timeZone === undefined) {
		const two = (n: number): string => String(n).padStart(2, "0");
		return `${day}T${two(hour)}:${two(minute)}:00Z`;
	}
	return instantInZone(day, hour, minute, timeZone)
		.toISOString()
		.replace(/\.\d{3}Z$/, "Z");
}

/**
 * The bank's "as of" as a UTC moment. A spreadsheet keeps wall-clock time with no zone, so a time of day is read on
 * the household's clock (`timeZone`) and a day with no time becomes noon of that day there: the day never moves.
 * With no time zone to go by the time is read as UTC (a day alone as noon UTC), and the plan says so.
 */
function momentOf(
	cell: Cell | undefined,
	dates1904: boolean,
	timeZone: string | undefined,
): string | undefined {
	if (cell === undefined || isBlank(cell)) return undefined;
	if (cell.kind === "date" || cell.kind === "number") {
		const serial = Number(cell.value);
		const day = serialToDate(serial, dates1904);
		if (day === undefined) return undefined;
		const secs = Math.min(86399, Math.round((serial - Math.floor(serial)) * 86400));
		if (secs === 0) return stampOf(day, 12, 0, timeZone);
		return stampOf(day, Math.floor(secs / 3600), Math.floor((secs % 3600) / 60), timeZone);
	}
	const t = String(cell.value).trim();
	// Only a moment that names its own zone is read as one; anything else is a day (never the computer's zone).
	// eslint-disable-next-line security/detect-unsafe-regex -- anchored and bounded; runs on one short cell
	if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(t)) {
		const d = Date.parse(t.replace(" ", "T"));
		if (!Number.isNaN(d)) return new Date(d).toISOString().replace(/\.\d{3}Z$/, "Z");
	}
	const day = cellDate(cell, dates1904);
	return day === undefined ? undefined : stampOf(day, 12, 0, timeZone);
}

export function parseAccounts(sheet: Sheet, dates1904 = false, timeZone?: string): Parsed<AccountImport> {
	const table = findTable(sheet, ACCOUNT_HEADERS);
	if (!table) return { rows: [], rejected: [], skipped: [], dataRows: 0, missing: "no Accounts table found" };
	const rows: AccountImport[] = [];
	const rejected: Outcome[] = [];
	let dataRows = 0;
	for (let r = table.headerRow + 1; r <= table.lastRow; r++) {
		const name = cellText(tableCell(sheet, table, r, "Account"));
		const kind = cellText(tableCell(sheet, table, r, "Kind")).toLowerCase();
		if (name === "" && kind === "") continue;
		dataRows++;
		const label = kind === "" ? `row ${String(r)}` : kind;
		if (kind !== "checking" && kind !== "savings" && kind !== "trust") {
			rejected.push(
				outcome(sheet.name, r, label, `kind "${kind}": the app tracks checking, savings and the trust`),
			);
			continue;
		}
		const balance = cellCents(tableCell(sheet, table, r, "Balance"));
		const available = cellCents(tableCell(sheet, table, r, "Available"));
		const asOf = momentOf(tableCell(sheet, table, r, "As of"), dates1904, timeZone);
		rows.push({
			row: r,
			name,
			role: kind,
			...(balance === undefined ? {} : { balanceCents: balance }),
			...(available === undefined ? {} : { availableCents: available }),
			...(asOf === undefined ? {} : { asOf }),
		});
	}
	return { rows, rejected, skipped: [], dataRows };
}

// ---------------------------------------------------------------------------------------------------------------
// Envelopes: three tables on one tab

export interface MoveImport {
	readonly row: number;
	readonly week: IsoDate;
	/** The Sheet's envelope names as typed. */
	readonly from: string;
	readonly to: string;
	readonly cents: number;
	readonly who: string;
	readonly madeOn: IsoDate;
}

export interface EnvelopeTotals {
	readonly name: string;
	readonly weeklyCents?: number;
}

export interface EnvelopesResult {
	readonly moves: Parsed<MoveImport>;
	/** Table 1: this week's envelope amounts. Derived: used only to cross-check the settings. */
	readonly totals: Parsed<EnvelopeTotals>;
	/** Table 3: the charges the Sheet counted this week. Derived. */
	readonly counted: Parsed<{ row: number }>;
	readonly missing: readonly string[];
}

export const MOVE_HEADERS = ["Week", "From", "To", "Amount", "Who", "When"] as const;
export const TOTAL_HEADERS = ["Envelope", "Weekly", "Spent", "Moved", "Left"] as const;
export const COUNTED_HEADERS = ["Date", "Cell", "Envelope", "Amount", "By", "Note"] as const;

export function parseEnvelopes(sheet: Sheet, dates1904 = false): EnvelopesResult {
	const missing: string[] = [];
	const empty = <T>(): Parsed<T> => ({ rows: [], rejected: [], skipped: [], dataRows: 0 });

	const movesTable = findTable(sheet, MOVE_HEADERS, ["Problems (auto)"]);
	let moves: Parsed<MoveImport> = empty();
	if (!movesTable) missing.push("the moves table");
	else {
		const rows: MoveImport[] = [];
		const rejected: Outcome[] = [];
		let dataRows = 0;
		for (let r = movesTable.headerRow + 1; r <= movesTable.lastRow; r++) {
			const cell = (h: string): Cell | undefined => tableCell(sheet, movesTable, r, h);
			const text = (h: string): string => cellText(cell(h), dates1904);
			if (["From", "To", "Amount", "Who"].every((h) => text(h) === "")) continue;
			dataRows++;
			const problems: string[] = [];
			const cents = cellCents(cell("Amount"));
			if (cents === undefined || cents <= 0) problems.push("the amount must be more than zero");
			const week = cellDate(cell("Week"), dates1904);
			if (week === undefined) problems.push("Week isn't a date");
			const madeOn = cellDate(cell("When"), dates1904) ?? week;
			if (madeOn === undefined) problems.push("When isn't a date");
			if (text("From") === "" || text("To") === "") problems.push("needs a From and a To");
			else if (text("From").toLowerCase() === text("To").toLowerCase())
				problems.push("From and To are the same envelope");
			if (problems.length > 0 || cents === undefined || week === undefined || madeOn === undefined) {
				rejected.push(outcome(sheet.name, r, `move row ${String(r)}`, problems.join("; ")));
				continue;
			}
			rows.push({ row: r, week, from: text("From"), to: text("To"), cents, who: text("Who"), madeOn });
		}
		moves = { rows, rejected, skipped: [], dataRows };
	}

	const totalsTable = findTable(sheet, TOTAL_HEADERS);
	let totals: Parsed<EnvelopeTotals> = empty();
	if (!totalsTable) missing.push("the envelope totals table");
	else {
		const rows: EnvelopeTotals[] = [];
		const skipped: Outcome[] = [];
		for (let r = totalsTable.headerRow + 1; r <= totalsTable.lastRow; r++) {
			const name = cellText(tableCell(sheet, totalsTable, r, "Envelope"));
			if (name === "") continue;
			const weekly = cellCents(tableCell(sheet, totalsTable, r, "Weekly"));
			rows.push({ name, ...(weekly === undefined ? {} : { weeklyCents: weekly }) });
			skipped.push(
				outcome(
					sheet.name,
					r,
					name,
					"a table the Sheet works out (spent and left): checked against the settings, not loaded",
				),
			);
		}
		totals = { rows, rejected: [], skipped, dataRows: rows.length };
	}

	const countedTable = findTable(sheet, COUNTED_HEADERS);
	let counted: Parsed<{ row: number }> = empty();
	if (!countedTable) missing.push("the counted-charges table");
	else {
		const skipped: Outcome[] = [];
		for (let r = countedTable.headerRow + 1; r <= countedTable.lastRow; r++) {
			skipped.push(
				outcome(
					sheet.name,
					r,
					`counted row ${String(r)}`,
					"a list the Sheet works out from the month tabs: not loaded",
				),
			);
		}
		counted = { rows: [], rejected: [], skipped, dataRows: skipped.length };
	}
	return { moves, totals, counted, missing };
}

export { addressOf, parseIsoDate };
