/**
 * Bank lines from a plain CSV file, for the one-time reconcile compare. The Sheet keeps no bank transactions (its
 * Accounts tab holds balances only), so the lines come from a second file the household makes from the bank's own
 * download. Columns, in any order, found by their header: `date`, `description`, `amount` and, optionally, `status`
 * (`posted` or `pending`; blank = posted) and `id`.
 */

import { isIsoDate, type IsoDate } from "../dates.ts";
import type { BankItem } from "../reconcile.ts";
import { moneyText } from "./workbook.ts";

export interface BankLinesResult {
	readonly items: BankItem[];
	/** One plain sentence per line that couldn't be read, naming the line number. */
	readonly problems: string[];
}

/** Splits CSV text into rows of fields: quotes, doubled quotes inside them, commas and line breaks in them. */
export function parseCsv(text: string): string[][] {
	return scanCsv(text).rows;
}

/** The rows, and whether the text ends inside a quote that was never closed (the last row then holds the rest). */
function scanCsv(text: string): { rows: string[][]; unterminated: boolean } {
	const rows: string[][] = [];
	let row: string[] = [];
	let field = "";
	let quoted = false;
	const s = text.replace(/^\uFEFF/, "");
	for (let i = 0; i < s.length; i++) {
		const ch = s.charAt(i);
		if (quoted) {
			if (ch === '"' && s.charAt(i + 1) === '"') {
				field += '"';
				i++;
			} else if (ch === '"') quoted = false;
			else field += ch;
		} else if (ch === '"') quoted = true;
		else if (ch === ",") {
			row.push(field);
			field = "";
		} else if (ch === "\n" || ch === "\r") {
			if (ch === "\r" && s.charAt(i + 1) === "\n") i++;
			row.push(field);
			field = "";
			if (row.some((f) => f.trim() !== "")) rows.push(row);
			row = [];
		} else field += ch;
	}
	row.push(field);
	if (row.some((f) => f.trim() !== "")) rows.push(row);
	return { rows, unterminated: quoted };
}

function dayOf(text: string): IsoDate | undefined {
	const t = text.trim();
	if (isIsoDate(t)) return t;
	const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
	if (us) {
		const iso = `${us[3] ?? ""}-${(us[1] ?? "").padStart(2, "0")}-${(us[2] ?? "").padStart(2, "0")}`;
		return isIsoDate(iso) ? iso : undefined;
	}
	return undefined;
}

function centsOf(text: string): number | undefined {
	const money = moneyText(text);
	if (money === undefined) return undefined;
	// eslint-disable-next-line security/detect-unsafe-regex -- anchored and bounded; runs on one short amount
	const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(money.plain);
	if (!m) return undefined;
	const cents = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
	if (!Number.isSafeInteger(cents)) return undefined;
	return money.negative ? -cents : cents;
}

/** Reads the CSV. Lines come out in file order, with ids `bank-1`, `bank-2`, … unless the file has an `id` column. */
export function parseBankLines(text: string): BankLinesResult {
	const scanned = scanCsv(text);
	// A quote that never closes swallows the rest of the file into the last row: that row is not read.
	const rows = scanned.unterminated ? scanned.rows.slice(0, -1) : scanned.rows;
	const header = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
	const col = (name: string): number => header.indexOf(name);
	const [cDate, cDesc, cAmount, cStatus, cId] = [
		col("date"),
		col("description"),
		col("amount"),
		col("status"),
		col("id"),
	];
	if (cDate === -1 || cDesc === -1 || cAmount === -1) {
		return {
			items: [],
			problems: ["The bank lines file needs a header row with date, description and amount."],
		};
	}
	const items: BankItem[] = [];
	const problems: string[] = [];
	const explicit = new Set(
		cId === -1
			? []
			: rows.slice(1).flatMap((r) => ((r.at(cId) ?? "").trim() === "" ? [] : [(r.at(cId) ?? "").trim()])),
	);
	const used = new Set<string>();
	const fallbackFor = (position: number): string => {
		const base = `bank-${String(position)}`;
		let id = base;
		for (let n = 2; used.has(id) || explicit.has(id); n++) id = `${base}-${String(n)}`;
		return id;
	};
	rows.slice(1).forEach((r, i) => {
		const line = i + 2;
		const date = dayOf(r.at(cDate) ?? "");
		const cents = centsOf(r.at(cAmount) ?? "");
		const description = (r.at(cDesc) ?? "").trim();
		const status = (cStatus === -1 ? "" : (r.at(cStatus) ?? "")).trim().toLowerCase();
		const why: string[] = [];
		if (date === undefined)
			why.push(`the date "${(r.at(cDate) ?? "").trim()}" isn't YYYY-MM-DD or MM/DD/YYYY`);
		if (cents === undefined || cents === 0)
			why.push(`the amount "${(r.at(cAmount) ?? "").trim()}" isn't a non-zero number`);
		if (description === "") why.push("no description");
		if (status !== "" && status !== "posted" && status !== "pending")
			why.push(`the status "${status}" isn't posted or pending`);
		if (why.length > 0 || date === undefined || cents === undefined) {
			problems.push(`Bank lines row ${String(line)}: ${why.join("; ")}.`);
			return;
		}
		const wanted = cId === -1 ? "" : (r.at(cId) ?? "").trim();
		const id = wanted !== "" && !used.has(wanted) ? wanted : fallbackFor(i + 1);
		used.add(id);
		const pending = status === "pending";
		items.push({ id, amountCents: cents, description, ...(pending ? {} : { posted: date }), pending });
	});
	if (scanned.unterminated)
		problems.push(
			`Bank lines row ${String(rows.length + 1)}: a quote opened here is never closed, so this row and everything after it was not read.`,
		);
	return { items, problems };
}
