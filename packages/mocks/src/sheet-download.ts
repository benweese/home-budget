/**
 * A fictional spreadsheet download of the same shape as the real one: list tabs (Aliases, Recurring, Settings, Cards,
 * Accounts, Envelopes with its three tables), month tabs with a day-per-column grid, amounts with their notes and
 * marks (dark fill = cleared, underline = added by reconcile, yellow = amount changed to the bank's), and the
 * summary rows with their formulas and cached balances. The Addams household; every name and amount is made up.
 *
 * It is a plain `Workbook` value. The import script's builder writes it to a real .xlsx file, so the tests can run
 * the whole read → plan → check → load path on a file nobody typed. `mismatch: true` changes one end-of-day balance
 * so the one-time check has something to catch.
 */

import {
	columnLetters,
	dateToSerial,
	makeSheet,
	type Cell,
	type HouseholdFacts,
	type Sheet,
	type Workbook,
} from "@home-budget/core/import";
import { parseIsoDate } from "@home-budget/core";

const num = (value: number, extra: Partial<Cell> = {}): Cell => ({ kind: "number", value, ...extra });
const txt = (value: string, extra: Partial<Cell> = {}): Cell => ({ kind: "text", value, ...extra });
const day = (iso: string): Cell => ({ kind: "date", value: dateToSerial(parseIsoDate(iso)) });

/** The marks, as a download keeps them. */
export const MARK_COLORS = { dark: "333333", yellow: "FFF176", odd: "B3E5FC" } as const;
type Mark = "dark" | "dark+under" | "under" | "yellow" | "italic" | "odd";

const markCell = (mark: Mark | undefined): Partial<Cell> => {
	switch (mark) {
		case "dark":
			return { fill: MARK_COLORS.dark, fontColor: "FFFFFF" };
		case "dark+under":
			return { fill: MARK_COLORS.dark, fontColor: "FFFFFF", underline: true };
		case "under":
			return { underline: true };
		case "yellow":
			return { fill: MARK_COLORS.yellow };
		case "italic":
			return { italic: true, fontColor: "1155CC" };
		case "odd":
			return { fill: MARK_COLORS.odd };
		default:
			return {};
	}
};

/** One amount on one day of a month tab. `cell` is a text/zero/note-only oddity instead of an amount. */
interface Slot {
	readonly day: number;
	readonly row: number;
	readonly dollars?: number;
	readonly note?: string;
	readonly mark?: Mark;
	readonly cell?: Cell;
}

interface MonthSpec {
	readonly name: string;
	readonly year: number;
	readonly monthIndex: number;
	/** The balance carried over, in dollars (A2). */
	readonly opening: number;
	readonly slots: readonly Slot[];
	/** A cell below the totals (row 13), not counted by the tab's own balances. */
	readonly below?: Slot;
}

const TX_END = 7;
const MARKERS = 8;
const INCOME = 9;
const EXPENSE = 10;
const EOD = 11;

const DAYS: Readonly<Record<string, number>> = { october: 31, november: 30, december: 31 };

const MONTHS: readonly MonthSpec[] = [
	{
		name: "October 2026",
		year: 2026,
		monthIndex: 9,
		opening: 4200,
		slots: [
			{ day: 2, row: 2, dollars: -87.4, note: "Graveside Grocer", mark: "dark" },
			{ day: 2, row: 3, dollars: -42, note: "Hemlock & Co. #groceries:30 #shopping", mark: "dark" },
			{ day: 3, row: 2, dollars: -225, note: "Groceries" },
			{ day: 3, row: 3, dollars: -90, note: "Shopping" },
			{ day: 3, row: 4, dollars: -75, note: "Eating out" },
			{ day: 5, row: 2, dollars: 3100, note: "Gomez's dividends", mark: "dark" },
			{ day: 9, row: 2, dollars: -26.5, note: "The Raven's Roost", mark: "dark+under" },
			{ day: 12, row: 2, dollars: -55, note: "Graveside Grocer #grocries", mark: "dark" },
			{ day: 15, row: 2, dollars: 1450, note: "Morticia's gallery", mark: "dark" },
			{ day: 20, row: 2, dollars: -213.5, note: "Electric (Fester's light bulbs)", mark: "yellow" },
			{ day: 20, row: 3, dollars: -9.99, note: "and", mark: "dark" },
			{ day: 22, row: 2, dollars: -100, note: "Overdraft protection", mark: "dark" },
			{ day: 24, row: 2, dollars: -61.2, note: "Graveside Grocer #gomez #morticia", mark: "dark" },
			{ day: 26, row: 2, dollars: -48, note: "Hemlock & Co. #groceries:80 #shopping:50", mark: "dark" },
			{ day: 28, row: 2, dollars: -35, note: "Thing's manicure", mark: "dark" },
			{ day: 28, row: 3, dollars: -10, note: "Coffin Cash for Pugsley", mark: "dark" },
			{ day: 29, row: 2, cell: txt("TBD") },
			{ day: 29, row: 3, cell: txt("", { note: "remember to ask" }) },
			{ day: 29, row: 4, dollars: 0, note: "nothing" },
			{ day: 31, row: 2, dollars: -98, note: "Crypt insurance", mark: "dark" },
		],
		below: { day: 3, row: 13, dollars: -5, note: "overflow" },
	},
	{
		name: "November 2026",
		year: 2026,
		monthIndex: 10,
		opening: 0,
		slots: [
			{ day: 1, row: 3, dollars: -64.8, note: "Graveside Grocer", mark: "dark" },
			{ day: 6, row: 2, dollars: -19.95, note: "Cryptic Cafe", mark: "dark" },
			{ day: 6, row: 3, dollars: 3100, note: "Gomez's dividends", mark: "dark" },
			{ day: 11, row: 2, dollars: -34.1, note: "The Raven's Roost #eatingout", mark: "dark+under" },
			{ day: 13, row: 2, dollars: 20, note: "Fester loan", mark: "dark" },
			{ day: 15, row: 2, dollars: 1450, note: "Morticia's gallery", mark: "dark" },
			{ day: 20, row: 2, dollars: -221.35, note: "Electric (Fester's light bulbs)", mark: "dark" },
			{ day: 20, row: 3, dollars: -72.5, note: "Graveside Fuel", mark: "odd" },
			{ day: 27, row: 2, dollars: -35, note: "Thing's manicure", mark: "dark" },
			{ day: 30, row: 2, dollars: -98, note: "Crypt insurance", mark: "dark" },
			{ day: 30, row: 3, dollars: -725, note: "Mortgage", mark: "dark" },
		],
	},
	{
		name: "December 2026",
		year: 2026,
		monthIndex: 11,
		opening: 0,
		slots: [
			{ day: 1, row: 3, dollars: -87.4, note: "Graveside Grocer", mark: "dark" },
			{ day: 2, row: 2, dollars: -129, note: "Model Rail Emporium", mark: "dark" },
			{ day: 3, row: 2, dollars: -26.5, note: "The Raven's Roost", mark: "under" },
			{ day: 4, row: 2, dollars: 3100, note: "Gomez's dividends", mark: "italic" },
			{ day: 5, row: 2, dollars: -35, note: "Thing's manicure", mark: "italic" },
			{ day: 15, row: 2, dollars: 1450, note: "Morticia's gallery", mark: "italic" },
			{ day: 20, row: 2, dollars: -221.35, note: "Electric (Fester's light bulbs)", mark: "italic" },
			{ day: 31, row: 2, dollars: -98, note: "Crypt insurance", mark: "italic" },
		],
	},
];

const round2 = (n: number): number => Math.round(n * 100) / 100;

function monthSheet(
	spec: MonthSpec,
	opening: number,
	wrongBalance: boolean,
): { sheet: Sheet; eod: number[] } {
	const days = DAYS[spec.name.split(" ")[0]?.toLowerCase() ?? ""] ?? 30;
	const cells: [number, number, Cell][] = [];
	for (let d = 1; d <= days; d++) cells.push([1, d, num(d)]);
	cells.push([2, 1, num(opening)]);
	for (const s of spec.slots) {
		if (s.cell) cells.push([s.row, s.day, s.cell]);
		else if (s.dollars !== undefined) {
			cells.push([
				s.row,
				s.day,
				num(s.dollars, { ...(s.note === undefined ? {} : { note: s.note }), ...markCell(s.mark) }),
			]);
		}
	}
	if (spec.below?.dollars !== undefined)
		cells.push([spec.below.row, spec.below.day, num(spec.below.dollars, { note: spec.below.note ?? "" })]);
	// Markers row: a few labels.
	cells.push([MARKERS, 1, txt("Weekend")]);
	cells.push([MARKERS, 2, txt("Weekend")]);
	// Summary rows with their formulas and cached values.
	const eod: number[] = [];
	let prev = opening;
	for (let d = 1; d <= days; d++) {
		const col = columnLetters(d);
		const firstRow = d === 1 ? 3 : 2;
		const amounts = spec.slots
			.filter((s) => s.day === d && s.dollars !== undefined && s.row >= firstRow)
			.map((s) => s.dollars ?? 0);
		const income = round2(
			(d === 1 ? opening : prev) + amounts.filter((a) => a > 0).reduce((x, y) => x + y, 0),
		);
		const expense = round2(amounts.filter((a) => a < 0).reduce((x, y) => x + y, 0));
		const end = round2(income + expense);
		eod.push(end);
		prev = end;
		const opener = d === 1 ? `${col}2` : `${columnLetters(d - 1)}${String(EOD)}`;
		cells.push([
			INCOME,
			d,
			num(income, { formula: `${opener}+SUMIF(${col}${String(firstRow)}:${col}${String(TX_END)},">0")` }),
		]);
		cells.push([
			EXPENSE,
			d,
			num(expense, { formula: `SUMIF(${col}${String(firstRow)}:${col}${String(TX_END)},"<0")` }),
		]);
		cells.push([EOD, d, num(end, { formula: `${col}${String(INCOME)}+${col}${String(EXPENSE)}` })]);
	}
	if (wrongBalance && spec.name === "November 2026") {
		// One end-of-day balance that no longer agrees with the amounts above it (a cell typed over by hand).
		const cell = cells.find(([r, c]) => r === EOD && c === 20);
		if (cell) cell[2] = num(round2(Number(cell[2].value) + 12.34), { formula: cell[2].formula ?? "" });
	}
	return { sheet: makeSheet(spec.name, cells), eod };
}

const header = (row: number, labels: readonly string[], firstCol = 1): [number, number, Cell][] =>
	labels.map((l, i) => [row, firstCol + i, txt(l, { bold: true })]);

function rowCells(
	row: number,
	values: readonly (Cell | string | number | undefined)[],
	firstCol = 1,
): [number, number, Cell][] {
	const out: [number, number, Cell][] = [];
	values.forEach((v, i) => {
		if (v === undefined) return;
		out.push([row, firstCol + i, typeof v === "string" ? txt(v) : typeof v === "number" ? num(v) : v]);
	});
	return out;
}

function listSheet(
	name: string,
	headers: readonly string[],
	rows: readonly (readonly (Cell | string | number | undefined)[])[],
	headerRow = 1,
): Sheet {
	const cells = header(headerRow, headers);
	rows.forEach((r, i) => cells.push(...rowCells(headerRow + 1 + i, r)));
	return makeSheet(name, cells);
}

/** The household file that goes with the download: the facts the Sheet keeps in its code. */
export function fakeHousehold(): HouseholdFacts {
	return {
		timeZone: "America/New_York",
		people: [
			{ id: "gomez", name: "Gomez", tag: "gomez", role: "admin" },
			{ id: "morticia", name: "Morticia", tag: "morticia", role: "member" },
			{ id: "pugsley", name: "Pugsley", tag: "pugsley" },
			{ id: "wednesday", name: "Wednesday", tag: "wednesday" },
		],
		virtualCardOwner: "gomez",
		familyLoanOwedCents: 1_300_000,
		mortgageWords: ["mortgage", "mortage"],
		paycheckWords: ["dividends", "gallery", "nightshade holdings"],
		bankLineWords: {
			virtualCard: { start: "VCX", marker: "VCARDCO" },
			debitLeads: ["Purchase authorized on", "Recurring payment authorized on"],
			cardWord: "Card",
			placeCodes: ["NJ", "NY", "PA"],
			transferWords: ["transfer"],
		},
		moneyMovements: [
			{ match: "overdraft protection", moneyIn: "savings in", moneyOut: "savings out" },
			{ match: "Fester loan", moneyIn: "family loan in", moneyOut: "family loan payback" },
			{ match: "Coffin Cash", moneyOut: "allowance", personId: "pugsley" },
			{ match: "to mortgage", moneyOut: "mortgage payback" },
		],
		checkingLast4: "4401",
		tagAliases: { groceries: ["grocery"] },
	};
}

/** The download. `mismatch` changes one balance so the one-time check fails. */
export function fakeSheetDownload(opts: { readonly mismatch?: boolean } = {}): Workbook {
	const sheets: Sheet[] = [];

	sheets.push(
		listSheet(
			"Aliases",
			["Match", "Canonical merchant", "Default envelope", "Default owner", "Notes"],
			[
				["Graveside Grocer", "Graveside Grocer", "envelope_groceries", "Household", "check me"],
				["Graveside Fuel", "Graveside Fuel", "none", undefined, ""],
				["Hemlock & Co", "Hemlock & Co.", "envelope_shopping", undefined, ""],
				["Ravens Roost", "The Raven's Roost", "envelope_eating_out", undefined, ""],
				["Model Rail", "Model Rail Emporium", undefined, "Gomez", ""],
				["Cryptic Cafe", "Cryptic Cafe", "envelope_eating_out", "Morticia", ""],
				["Thing's manicure", "Thing's manicure", "envelope_shopping", undefined, ""],
				["Crypt Insurance", "Crypt Insurance", "none", undefined, ""],
				["Skeleton Pets", "Skeleton Pets", "envelope_pets", undefined, "an envelope the Sheet doesn't have"],
				["Fester Feed", "Fester Feed", undefined, "Fester", "an owner who isn't a person"],
			],
		),
	);

	const rec = (
		name: string,
		amount: number,
		unit: string,
		every: number,
		dayName: string | number,
		shift: string,
		start: string,
		end: string | undefined,
		kind: string,
		paycheck: string,
	): (Cell | string | number | undefined)[] => [
		name,
		amount,
		unit,
		every,
		typeof dayName === "number" ? num(dayName) : dayName,
		shift,
		day(start),
		end === undefined ? undefined : day(end),
		kind,
		paycheck === "" ? undefined : paycheck,
	];
	sheets.push(
		listSheet(
			"Recurring",
			[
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
				"Problems (auto)",
			],
			[
				rec(
					"Gomez's dividends",
					3100,
					"week",
					2,
					"Friday",
					"before",
					"2026-01-02",
					undefined,
					"INCOME",
					"Mortgage paycheck",
				),
				rec(
					"Morticia's gallery",
					1450,
					"month",
					1,
					15,
					"before",
					"2026-01-01",
					undefined,
					"INCOME",
					"Paycheck",
				),
				rec("Mortgage set-aside", -725, "week", 2, "Friday", "before", "2026-01-02", undefined, "FIXED", ""),
				rec(
					"Electric (Fester's light bulbs)",
					-221.35,
					"month",
					1,
					20,
					"none",
					"2026-01-01",
					undefined,
					"VARIABLE BILL",
					"",
				),
				rec("Crypt insurance", -98, "month", 1, "Last", "none", "2026-01-01", undefined, "FIXED", ""),
				rec("Thing's manicure", -35, "week", 3, "Saturday", "none", "2026-01-03", undefined, "FLEX", ""),
				rec("Pugsley's allowance", -10, "week", 1, "Sunday", "none", "2026-01-04", undefined, "TRANSFER", ""),
				rec("Groceries", -225, "week", 1, "Friday", "none", "2026-01-02", undefined, "ENVELOPE", ""),
				rec("Shopping", -90, "week", 1, "Friday", "none", "2026-01-02", undefined, "ENVELOPE", ""),
				rec("Eating out", -75, "week", 1, "Friday", "none", "2026-01-02", undefined, "ENVELOPE", ""),
				rec("Old gym", -30, "fortnight", 1, 5, "none", "2026-01-05", undefined, "FIXED", ""),
				rec("Retired boat loan", -300, "month", 1, 5, "none", "2025-01-05", "2024-01-01", "FIXED", ""),
			],
		),
	);

	const setting = (
		key: string,
		value: string | number,
		label: string,
		from: string,
	): (Cell | string | number | undefined)[] => [
		key,
		typeof value === "number" ? num(value) : txt(value),
		label === "" ? undefined : label,
		day(from),
		undefined,
	];
	sheets.push(
		listSheet(
			"Settings",
			["Key", "Value", "Label", "Effective from", "Notes"],
			[
				setting("cushion", 500, "", "2025-09-01"),
				setting("sanity_cap", 5000, "", "2025-09-01"),
				setting("escrow", 1500, "", "2025-09-01"),
				setting("set_aside", 725, "", "2025-09-01"),
				setting("roll_cap_days", 3, "", "2025-09-01"),
				setting("owner_phone", ["+1", "555", "010", "0199"].join(""), "", "2025-09-01"),
				setting("envelope_groceries", 225, "Groceries", "2025-09-01"),
				setting("envelope_shopping", 90, "Shopping", "2025-09-01"),
				setting("envelope_eating_out", 75, "Eating out", "2025-09-01"),
				setting("envelope_groceries", 240, "Groceries", "2026-11-24"),
				setting("flag_new_merchant_over", 100, "", "2025-09-01"),
				setting("flag_merchant_median_multiple", 2.5, "", "2025-09-01"),
				setting("audit_single_purchase_over", 250, "", "2025-09-01"),
				setting("audit_shop_monthly_over", 800, "", "2025-09-01"),
				setting("quiet_hours_start", "21:00", "", "2025-09-01"),
				setting("quiet_hours_end", "07:00", "", "2025-09-01"),
				setting("reconcile_mode", "live", "", "2025-09-01"),
				setting("savings_last4", "7702", "", "2025-09-01"),
				setting("trust_last4", "9903", "", "2025-09-01"),
				setting("mortgage_paycheck_min", 1000, "", "2025-09-01"),
				setting("cake_budget", 40, "", "2025-09-01"),
			],
		),
	);

	sheets.push(
		listSheet(
			"Cards",
			["Card", "Owner", "Effective from", "Effective to", "Notes", "Problems (auto)"],
			[
				[txt("1313"), "Gomez", undefined, undefined, "", undefined],
				[txt("1031"), "Morticia", day("2026-10-01"), undefined, "replacement", undefined],
			],
		),
	);

	{
		const cells: [number, number, Cell][] = [];
		cells.push([1, 1, txt("Balances from the bank: updated 2026-12-03.", { italic: true })]);
		cells.push(...header(3, ["Account", "Kind", "Balance", "Available", "As of"]));
		cells.push(...rowCells(4, ["Everyday Checking", "Checking", 3412.18, 3380.18, day("2026-12-03")]));
		cells.push(...rowCells(5, ["Vault Savings", "Savings", 10250, 10250, day("2026-12-03")]));
		cells.push(...rowCells(6, ["Vault Savings", "Trust", 4000, 4000, day("2026-12-03")]));
		cells.push(...rowCells(7, ["Crypt Card", "Other", -300, undefined, day("2026-12-03")]));
		sheets.push(makeSheet("Accounts", cells));
	}

	{
		const cells: [number, number, Cell][] = [];
		cells.push([1, 1, txt("Week of 2026-12-01, updated 2026-12-03")]);
		cells.push(...header(3, ["Envelope", "Weekly", "Spent", "Moved", "Left"]));
		cells.push(...rowCells(4, ["Groceries", 240, 87.4, 20, 172.6]));
		cells.push(...rowCells(5, ["Shopping", 90, 0, -20, 70]));
		cells.push(...rowCells(6, ["Eating out", 75, 26.5, 0, 48.5]));
		cells.push([8, 1, txt("Moves: pick From, To and Who, type the Amount.", { italic: true })]);
		cells.push(...header(9, ["Week", "From", "To", "Amount", "Who", "When", "Problems (auto)"]));
		cells.push(...rowCells(10, [day("2026-12-01"), "Shopping", "Groceries", 20, "Gomez", day("2026-12-02")]));
		cells.push(...rowCells(11, [day("2026-12-01"), "Shopping", "Shopping", 5, "Gomez", day("2026-12-02")]));
		cells.push(...header(3, ["Date", "Cell", "Envelope", "Amount", "By", "Note"], 9));
		cells.push(
			...rowCells(
				4,
				[day("2026-12-01"), "December 2026!A3", "Groceries", 87.4, "Household", "Graveside Grocer"],
				9,
			),
		);
		sheets.push(makeSheet("Envelopes", cells));
	}

	sheets.push(listSheet("Reconcile", ["Run", "Mode", "Result"], [["2026-12-03 04:00", "live", "ok"]]));

	let carry = 0;
	MONTHS.forEach((spec, i) => {
		const opening = i === 0 ? spec.opening : carry;
		const built = monthSheet(spec, opening, opts.mismatch === true);
		carry = built.eod.at(-1) ?? 0;
		sheets.push(built.sheet);
	});

	return { sheets, savedAt: "2026-12-03T15:00:00Z" };
}

/** [posted day, description, dollars, pending?] */
const BANK_LINES: readonly (readonly [string, string, number, boolean?])[] = [
	["2026-10-02", "Purchase authorized on 10/01 Graveside Grocer Gloomsville NJ S100000001 Card 1313", -87.4],
	["2026-10-02", "Purchase authorized on 10/02 Hemlock & Co Gloomsville NJ S100000002 Card 1031", -42],
	["2026-10-05", "NIGHTSHADE HOLDINGS DIVIDEND 100526 REF 0001", 3100],
	["2026-10-09", "Purchase authorized on 10/09 Ravens Roost Gloomsville NJ Card 1313", -26.5],
	["2026-10-12", "Purchase authorized on 10/12 Graveside Grocer Gloomsville NJ S100000003 Card 1313", -55],
	["2026-10-15", "NIGHTSHADE HOLDINGS GALLERY PAYOUT 101526 REF 0002", 1450],
	["2026-10-20", "Recurring payment authorized on 10/20 Fester Electric Gloomsville NJ Card 1313", -213.5],
	["2026-10-20", "Purchase authorized on 10/20 Gloomsville Bakery Gloomsville NJ Card 1313", -9.99],
	["2026-10-22", "Online transfer to Vault Savings xxxxxx7702", -100],
	["2026-10-24", "Purchase authorized on 10/24 Graveside Grocer Gloomsville NJ S100000004 Card 1313", -61.2],
	["2026-10-26", "Purchase authorized on 10/26 Hemlock & Co Gloomsville NJ S100000005 Card 1031", -48],
	// The deliberate difference: the Sheet shows the manicure as cleared at $35.00; the bank says $36.00.
	["2026-10-28", "Purchase authorized on 10/28 Thing's Manicure Gloomsville NJ Card 1031", -36],
	["2026-10-28", "Purchase authorized on 10/28 Coffin Cash Gloomsville NJ Card 1313", -10],
	["2026-10-31", "Recurring payment authorized on 10/31 Crypt Insurance Gloomsville NJ Card 1313", -98],
	["2026-11-02", "Purchase authorized on 11/01 Graveside Grocer Gloomsville NJ S100000006 Card 1313", -64.8],
	["2026-11-06", "Purchase authorized on 11/06 Cryptic Cafe Gloomsville NJ Card 1031", -19.95],
	["2026-11-06", "NIGHTSHADE HOLDINGS DIVIDEND 110626 REF 0003", 3100],
	["2026-11-11", "Purchase authorized on 11/11 Ravens Roost Gloomsville NJ Card 1313", -34.1],
	["2026-11-13", "Fester loan repayment", 20],
	["2026-11-15", "NIGHTSHADE HOLDINGS GALLERY PAYOUT 111526 REF 0004", 1450],
	["2026-11-20", "Recurring payment authorized on 11/20 Fester Electric Gloomsville NJ Card 1313", -221.35],
	["2026-11-27", "Purchase authorized on 11/27 Thing's Manicure Gloomsville NJ Card 1031", -35],
	["2026-11-30", "Recurring payment authorized on 11/30 Crypt Insurance Gloomsville NJ Card 1313", -98],
	["2026-11-30", "Online transfer to Vault Savings xxxxxx9903 Mortgage", -725],
	["2026-12-02", "Purchase authorized on 12/01 Graveside Grocer Gloomsville NJ S100000007 Card 1313", -87.4],
	["2026-12-03", "Purchase authorized on 12/02 Model Rail Gloomsville NJ Card 1313", -129],
	["2026-12-03", "Purchase authorized on 12/03 Ravens Roost Gloomsville NJ Card 1313", -26.5, true],
];

/** The bank lines file that goes with the download (CSV: date, description, amount, status), fictional. */
export function fakeBankLinesCsv(): string {
	const field = (s: string): string => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
	const rows = BANK_LINES.map(([date, text, dollars, pending]) =>
		[date, field(text), dollars.toFixed(2), pending === true ? "pending" : "posted"].join(","),
	);
	return ["date,description,amount,status", ...rows].join("\n") + "\n";
}
