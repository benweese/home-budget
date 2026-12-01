import { describe, expect, it } from "vitest";
import {
	cellCents,
	cellDate,
	cellText,
	dateToSerial,
	findTable,
	makeSheet,
	ownerFor,
	parseAccounts,
	parseAliases,
	parseCards,
	parseEnvelopes,
	parseRecurring,
	parseSettings,
	tableCell,
	type Cell,
	type Sheet,
} from "../../src/import.ts";
import { parseIsoDate } from "../../src/dates.ts";

const t = (value: string, extra: Partial<Cell> = {}): Cell => ({ kind: "text", value, ...extra });
const n = (value: number): Cell => ({ kind: "number", value });
const d = (iso: string): Cell => ({ kind: "date", value: dateToSerial(parseIsoDate(iso)) });
type V = Cell | string | number | undefined;

function sheet(
	name: string,
	headers: readonly string[],
	rows: readonly (readonly V[])[],
	at = { row: 1, col: 1 },
): Sheet {
	const cells: [number, number, Cell][] = headers.map((h, i) => [at.row, at.col + i, t(h)]);
	rows.forEach((r, i) => {
		r.forEach((v, j) => {
			if (v !== undefined)
				cells.push([
					at.row + 1 + i,
					at.col + j,
					typeof v === "string" ? t(v) : typeof v === "number" ? n(v) : v,
				]);
		});
	});
	return makeSheet(name, cells);
}

// A made-up number from the range reserved for fiction, built from parts so no number sits in the file as a literal.
const PHONE = ["+1", "555", "010", "0000"].join("");

const people = [
	{ id: "gomez", name: "Gomez", tag: "gomez" },
	{ id: "morticia", name: "Morticia", tag: "tish" },
];

describe("findTable and cells", () => {
	it("finds a table by its headers wherever it sits and stops at the first blank row", () => {
		const s = sheet(
			"X",
			["Alpha", "Beta"],
			[
				["a", "b"],
				["c", "d"],
				[undefined, undefined],
				["e", "f"],
			],
			{ row: 3, col: 2 },
		);
		const table = findTable(s, ["alpha", "BETA"]);
		expect(table).toMatchObject({ headerRow: 3, lastRow: 5 });
		expect(tableCell(s, table ?? { headerRow: 0, columns: new Map(), lastRow: 0 }, 4, "Beta")?.value).toBe(
			"b",
		);
		expect(findTable(s, ["alpha", "gamma"])).toBeUndefined();
		expect(findTable(s, ["beta", "alpha"])).toBeUndefined();
	});
	it("takes optional headers that follow the required ones", () => {
		const s = sheet("X", ["A", "B", "Notes"], [["1", "2", "n"]]);
		expect(findTable(s, ["A", "B"], ["Notes"])?.columns.get("notes")).toBe(3);
		expect(findTable(s, ["A", "B"])?.columns.has("notes")).toBe(false);
	});
	it("reads days: date cells, serials, ISO and US text, and refuses nonsense", () => {
		expect(cellDate(d("2026-03-02"))).toBe("2026-03-02");
		expect(cellDate(n(46083))).toBe("2026-03-02");
		expect(cellDate(t("2026-03-02"))).toBe("2026-03-02");
		expect(cellDate(t("2026-03-02 10:00"))).toBe("2026-03-02");
		expect(cellDate(t("3/2/2026"))).toBe("2026-03-02");
		expect(cellDate(t("13/45/2026"))).toBeUndefined();
		expect(cellDate(t("soon"))).toBeUndefined();
		expect(cellDate(undefined)).toBeUndefined();
		expect(cellDate(t(" "))).toBeUndefined();
	});
	it("reads money: numbers, text with $ and commas, parentheses, and refuses nonsense", () => {
		expect(cellCents(n(12.34))).toBe(1234);
		expect(cellCents(t("$1,200.50"))).toBe(120050);
		expect(cellCents(t("(20)"))).toBe(-2000);
		expect(cellCents(t("-3.5"))).toBe(-350);
		expect(cellCents(t("abc"))).toBeUndefined();
		expect(cellCents(t(""))).toBeUndefined();
		expect(cellCents({ kind: "bool", value: 1 })).toBeUndefined();
	});
	it("reads thousands separators only where they belong, and refuses a comma that is something else", () => {
		expect(cellCents(t("1,234"))).toBe(123400);
		expect(cellCents(t("-$1,234.50"))).toBe(-123450);
		expect(cellCents(t("$-1,234.50"))).toBe(-123450);
		expect(cellCents(t("(1,234.00)"))).toBe(-123400);
		expect(cellCents(t("12,345,678.90"))).toBe(1234567890);
		expect(cellCents(t("  12.5  "))).toBe(1250);
		// "12,50" is a decimal comma, "1,2,3" is a list: neither is an amount, and nothing is guessed.
		expect(cellCents(t("12,50"))).toBeUndefined();
		expect(cellCents(t("1,2,3"))).toBeUndefined();
		expect(cellCents(t("1,23,456"))).toBeUndefined();
		expect(cellCents(t(",500"))).toBeUndefined();
		expect(cellCents(t("1234,567"))).toBeUndefined();
		expect(cellCents(t("(-5)"))).toBeUndefined();
		expect(cellCents(t("1 2"))).toBeUndefined();
		expect(cellCents(t(".5"))).toBeUndefined();
		expect(cellCents(t("5."))).toBeUndefined();
	});
	it("finds an owner by id, name, tag or the household file's spelling, in any case, with or without #", () => {
		expect(ownerFor("Gomez", people)).toBe("gomez");
		expect(ownerFor("#TISH", people)).toBe("morticia");
		expect(ownerFor("Household", people)).toBe("household");
		expect(ownerFor("Mr G", people, { "mr g": "gomez" })).toBe("gomez");
		expect(ownerFor("Mr G", people, { "mr g": "nobody" })).toBeUndefined();
		expect(ownerFor("Nobody", people)).toBeUndefined();
		expect(ownerFor("  ", people)).toBeUndefined();
	});
});

describe("parseAliases", () => {
	const H = ["Match", "Canonical merchant", "Default envelope", "Default owner", "Notes"];
	it("reads rows and rejects what it can't, with the row number and the reason", () => {
		const s = sheet("Aliases", H, [
			["Cafe", "Cryptic Cafe", "envelope_eating_out", "Gomez", "n"],
			["", "No match", undefined, undefined],
			["Shop", "", undefined, undefined],
			["Pets", "Pets", "envelope_pets", undefined],
			["Cafe!", "Again", undefined, undefined],
			["Pal", "Pal", "none", "Nobody"],
			["Plain", "Plain", undefined, undefined],
		]);
		const r = parseAliases(s, people, {}, ["envelope_eating_out"]);
		expect(r.dataRows).toBe(7);
		expect(r.rows.map((x) => [x.row, x.match, x.envelopeKey, x.owner, x.notes])).toEqual([
			[2, "Cafe", "envelope_eating_out", "gomez", "n"],
			[8, "Plain", undefined, undefined, ""],
		]);
		expect(r.rejected.map((x) => [x.row, x.reason])).toEqual([
			[3, "no Match"],
			[4, "no canonical merchant"],
			[5, 'unknown default envelope "envelope_pets"'],
			[6, "same Match as row 2"],
			[7, 'owner "Nobody" isn\'t a person in the app yet'],
		]);
	});
	it("says when the table isn't there", () => {
		expect(parseAliases(sheet("Aliases", ["x"], []), people, {}, []).missing).toBe("no Aliases table found");
	});
});

describe("parseRecurring", () => {
	const H = ["Name", "Amount", "Unit", "Every", "Day", "Shift", "Start", "End", "Kind", "Paycheck"];
	const row = (over: Partial<Record<(typeof H)[number], V>> = {}): V[] => {
		const base: Record<string, V> = {
			Name: "Rent",
			Amount: -1000,
			Unit: "month",
			Every: 1,
			Day: 5,
			Shift: "after",
			Start: d("2026-01-05"),
			End: undefined,
			Kind: "fixed",
			Paycheck: undefined,
		};
		return H.map((h) => (h in over ? over[h] : base[h]));
	};
	const parse = (...rows: V[][]) => parseRecurring(sheet("Recurring", H, rows));

	it("reads monthly, weekly, last-day and yearly items, with kind and paycheck", () => {
		const r = parse(
			row(),
			row({
				Name: "Pay",
				Amount: 2000,
				Unit: "week",
				Every: 2,
				Day: "Friday",
				Shift: "before",
				Kind: "INCOME",
				Paycheck: "Mortgage paycheck",
			}),
			row({ Name: "End", Day: "Last", Shift: "", Kind: "" }),
			row({ Name: "Year", Unit: "year", Day: 31, Amount: "$99.00", End: d("2027-01-01") }),
		);
		expect(r.rejected).toEqual([]);
		expect(
			r.rows.map((x) => [
				x.name,
				x.amountCents,
				x.unit,
				x.every,
				x.weekday,
				x.dayOfMonth,
				x.lastDay,
				x.shift,
				x.kind,
				x.paycheck,
				x.kindGuessed,
			]),
		).toEqual([
			["Rent", -100000, "month", 1, undefined, 5, false, "after", "fixed", undefined, false],
			["Pay", 200000, "week", 2, 5, undefined, false, "before", "income", "mortgage paycheck", false],
			["End", -100000, "month", 1, undefined, undefined, true, "none", "fixed", undefined, true],
			["Year", 9900, "year", 1, undefined, 31, false, "after", "fixed", undefined, false],
		]);
		expect(r.rows[3]?.end).toBe("2027-01-01");
	});
	it("guesses a blank kind from the sign and the paycheck flag", () => {
		const r = parse(
			row({ Kind: "", Amount: 50 }),
			row({ Name: "b", Kind: "", Amount: -5, Paycheck: "Paycheck" }),
			row({ Name: "c", Kind: "", Amount: -5 }),
		);
		expect(r.rows.map((x) => x.kind)).toEqual(["income", "income", "fixed"]);
		expect(r.rows.every((x) => x.kindGuessed)).toBe(true);
	});
	it("leaves envelope rows out on purpose and remembers their names", () => {
		const r = parse(row({ Name: "Groceries", Kind: "ENVELOPE", Unit: "week", Day: "Friday" }));
		expect(r.rows).toEqual([]);
		expect(r.skipped).toHaveLength(1);
		expect(r.placeholderNames).toEqual(["Groceries"]);
		expect(r.dataRows).toBe(1);
	});
	it("rejects each problem with its own words", () => {
		const why = (over: Partial<Record<string, V>>): string => parse(row(over)).rejected[0]?.reason ?? "";
		expect(why({ Name: "", Amount: -1, Unit: "month" })).toBe("needs a Name");
		expect(why({ Amount: 0 })).toBe('Amount "0" isn\'t a non-zero number');
		expect(why({ Amount: "lots" })).toBe('Amount "lots" isn\'t a non-zero number');
		expect(why({ Unit: "fortnight" })).toContain("Unit must be week, month or year");
		expect(why({ Every: 0 })).toBe("Every must be a whole number of 1 or more");
		expect(why({ Every: "x" })).toBe("Every must be a whole number of 1 or more");
		expect(why({ Unit: "week", Day: "Funday" })).toBe("Day must be a weekday for a weekly item");
		expect(why({ Day: 32 })).toBe("Day must be 1–31 or Last");
		expect(why({ Day: 0 })).toBe("Day must be 1–31 or Last");
		expect(why({ Shift: "sideways" })).toBe("Shift must be before, after or none");
		expect(why({ Start: undefined })).toBe("needs a Start date");
		expect(why({ End: t("later") })).toBe("End isn't a date");
		expect(why({ End: d("2025-01-01") })).toBe("End is before Start");
		expect(why({ Kind: "weird" })).toBe('Kind "weird" isn\'t one the app has');
		expect(why({ Paycheck: "bonus" })).toBe("Paycheck must be blank, Paycheck or Mortgage paycheck");
		expect(why({ Kind: "constructor" })).toBe('Kind "constructor" isn\'t one the app has');
	});
	it("refuses the old layout in words and says when there is no table", () => {
		const old = parseRecurring(
			sheet("Recurring", ["Day", "Name", "Amount", "Frequency"], [[1, "Rent", -5, "monthly"]]),
		);
		expect(old.rows).toEqual([]);
		expect(old.rejected[0]?.reason).toContain("old Recurring layout");
		expect(parseRecurring(sheet("Recurring", ["x"], [])).missing).toBe("no Recurring table found");
	});
});

describe("parseSettings", () => {
	const H = ["Key", "Value", "Label", "Effective from", "Notes"];
	const parse = (...rows: V[][]) => parseSettings(sheet("Settings", H, rows));
	const one = (key: string, value: V, from: V = d("2025-09-01")): ReturnType<typeof parse> =>
		parse([key, value, undefined, from, undefined]);

	it("reads each kind of value as the app stores it", () => {
		const r = parse(
			["cushion", 500, "Cushion", d("2025-09-01"), "n"],
			["roll_cap_days", 3, undefined, d("2025-09-01"), undefined],
			["flag_merchant_median_multiple", "2.50", undefined, d("2025-09-01"), undefined],
			["quiet_hours_start", "9:05", undefined, d("2025-09-01"), undefined],
			["quiet_hours_end", n(0.25), undefined, d("2025-09-01"), undefined],
			["savings_last4", n(702), undefined, d("2025-09-01"), undefined],
			["trust_last4", "9903", undefined, d("2025-09-01"), undefined],
			["reconcile_mode", "Dry-Run", undefined, d("2025-09-01"), undefined],
			["owner_phone", PHONE, undefined, d("2025-09-01"), undefined],
		);
		expect(r.rejected).toEqual([]);
		expect(r.rows.map((x) => [x.sheetKey, x.key, x.goes, x.value])).toEqual([
			["cushion", "cushion", "setting", "50000"],
			["roll_cap_days", "roll_cap_days", "setting", "3"],
			["flag_merchant_median_multiple", "flag_merchant_median_multiple", "setting", "2.5"],
			["quiet_hours_start", "quiet_hours_start", "setting", "09:05"],
			["quiet_hours_end", "quiet_hours_end", "setting", "06:00"],
			["savings_last4", "savings_last4", "account", "0702"],
			["trust_last4", "trust_last4", "account", "9903"],
			["reconcile_mode", "reconcile_mode", "mode", "dry-run"],
			["owner_phone", "admin_phone", "setting", PHONE],
		]);
		expect(r.rows[0]).toMatchObject({ label: "Cushion", notes: "n", from: "2025-09-01" });
	});
	it("rejects values that aren't valid for their kind, and keys it doesn't know", () => {
		expect(one("cushion", "lots").rejected[0]?.reason).toBe('"lots" isn\'t a valid money value');
		expect(one("roll_cap_days", "-1").rejected).toHaveLength(1);
		expect(one("flag_merchant_median_multiple", "x").rejected).toHaveLength(1);
		expect(one("quiet_hours_start", "25:00").rejected).toHaveLength(1);
		expect(one("quiet_hours_start", "9:61").rejected).toHaveLength(1);
		expect(one("quiet_hours_end", n(1.5)).rejected).toHaveLength(1);
		expect(one("savings_last4", "77").rejected[0]?.reason).toBe('"…" isn\'t a valid last4 value');
		expect(one("reconcile_mode", "sometimes").rejected).toHaveLength(1);
		expect(one("cake_budget", 1).rejected[0]?.reason).toBe("a setting key the app doesn't know");
		expect(one("constructor", 1).rejected[0]?.reason).toBe("a setting key the app doesn't know");
		expect(one("cushion", 5, "").rejected[0]?.reason).toBe("needs an Effective from date");
	});
	it("leaves out a retired key and a blank value, with a reason", () => {
		const r = parse(
			["mortgage_paycheck_min", 1, undefined, d("2025-09-01"), undefined],
			["cushion", undefined, undefined, d("2025-09-01"), undefined],
		);
		expect(r.skipped.map((s) => s.reason)).toEqual(["a retired setting", "blank: not set yet"]);
		expect(r.rows).toEqual([]);
		expect(r.dataRows).toBe(2);
	});
	it("says when the table isn't there", () => {
		expect(parseSettings(sheet("Settings", ["x"], [])).missing).toBe("no Settings table found");
	});
});

describe("parseCards and parseAccounts", () => {
	it("reads cards and rejects an overlapping or bad row in words", () => {
		const H = ["Card", "Owner", "Effective from", "Effective to", "Notes"];
		const r = parseCards(
			sheet("Cards", H, [
				["1111", "Gomez", undefined, undefined, ""],
				[n(22), "Morticia", d("2026-01-01"), d("2026-06-30"), "short"],
				["3333", "Nobody", undefined, undefined, ""],
				["4444", "Gomez", d("2026-02-02"), d("2026-01-01"), ""],
			]),
			people,
			{},
		);
		expect(r.rows.map((c) => [c.last4, c.owner, c.from, c.to])).toEqual([
			["1111", "gomez", undefined, undefined],
			["0022", "morticia", "2026-01-01", "2026-06-30"],
		]);
		expect(r.rejected).toHaveLength(2);
		expect(r.rejected.every((x) => !x.label.includes("3333") && !x.reason.includes("3333"))).toBe(true);
	});
	it("reads accounts by kind and moment, and rejects what isn't checking, savings or the trust", () => {
		const s = sheet(
			"Accounts",
			["Account", "Kind", "Balance", "Available", "As of"],
			[
				["Main", "Checking", 100.5, 90, d("2026-03-02")],
				[
					"Save",
					"savings",
					"$2,000.00",
					undefined,
					{ kind: "date", value: dateToSerial(parseIsoDate("2026-03-02")) + 0.5 },
				],
				["Vault", "Trust", -5, -5, t("not a date")],
				["Card", "Credit", 1, 1, undefined],
			],
		);
		const r = parseAccounts(s);
		expect(r.rows.map((a) => [a.role, a.balanceCents, a.availableCents, a.asOf])).toEqual([
			["checking", 10050, 9000, "2026-03-02T12:00:00Z"],
			["savings", 200000, undefined, "2026-03-02T12:00:00Z"],
			["trust", -500, -500, undefined],
		]);
		expect(r.rejected[0]?.reason).toContain('kind "credit"');
	});
});

describe("parseEnvelopes", () => {
	it("finds the moves table and leaves the Sheet's derived tables out, with counts", () => {
		const cells: [number, number, Cell][] = [];
		["Envelope", "Weekly", "Spent", "Moved", "Left"].forEach((h, i) => cells.push([3, 1 + i, t(h)]));
		cells.push([4, 1, t("Groceries")], [4, 2, n(240)]);
		["Week", "From", "To", "Amount", "Who", "When"].forEach((h, i) => cells.push([9, 1 + i, t(h)]));
		cells.push(
			[10, 1, d("2026-12-01")],
			[10, 2, t("Shopping")],
			[10, 3, t("Groceries")],
			[10, 4, n(20)],
			[10, 5, t("Gomez")],
			[10, 6, d("2026-12-02")],
		);
		cells.push(
			[11, 1, d("2026-12-01")],
			[11, 2, t("Shopping")],
			[11, 3, t("Groceries")],
			[11, 4, n(0)],
			[11, 5, t("Gomez")],
			[11, 6, d("2026-12-02")],
		);
		["Date", "Cell", "Envelope", "Amount", "By", "Note"].forEach((h, i) => cells.push([3, 9 + i, t(h)]));
		cells.push([4, 9, d("2026-12-01")], [4, 10, t("X")], [4, 11, t("Groceries")], [4, 12, n(5)]);
		const r = parseEnvelopes(makeSheet("Envelopes", cells));
		expect(r.moves.rows.map((m) => [m.row, m.from, m.to, m.cents, m.who, m.week, m.madeOn])).toEqual([
			[10, "Shopping", "Groceries", 2000, "Gomez", "2026-12-01", "2026-12-02"],
		]);
		expect(r.moves.rejected).toHaveLength(1);
		expect(r.totals.rows).toEqual([{ name: "Groceries", weeklyCents: 24000 }]);
		expect(r.counted.skipped).toHaveLength(1);
		expect(r.missing).toEqual([]);
		expect(parseEnvelopes(makeSheet("Envelopes", [])).missing.length).toBeGreaterThan(0);
	});
});

describe("edges: finding tables", () => {
	it("finds a header in the last row and the last column, and only within the first 40 rows", () => {
		expect(
			findTable(
				makeSheet("X", [
					[1, 1, t("A")],
					[1, 2, t("B")],
				]),
				["A", "B"],
			),
		).toMatchObject({ headerRow: 1, lastRow: 1 });
		expect(
			findTable(
				makeSheet("X", [
					[1, 1, t("z")],
					[1, 3, t("A")],
				]),
				["A"],
			)?.columns.get("a"),
		).toBe(3);
		expect(findTable(makeSheet("X", [[40, 1, t("A")]]), ["A"])?.headerRow).toBe(40);
		expect(findTable(makeSheet("X", [[41, 1, t("A")]]), ["A"])).toBeUndefined();
		expect(findTable(makeSheet("X", [[41, 1, t("A")]]), ["A"], [], 41)?.headerRow).toBe(41);
	});
	it("reads a date cell as its day when asked for text", () => {
		expect(cellText(d("2026-03-02"))).toBe("2026-03-02");
	});
	it("says no table and no rows, for every list tab that has none", () => {
		const none = (missing: string) => ({ rows: [], rejected: [], skipped: [], dataRows: 0, missing });
		const empty = makeSheet("X", []);
		expect(parseAliases(empty, people, {}, [])).toEqual(none("no Aliases table found"));
		expect(parseSettings(empty)).toEqual(none("no Settings table found"));
		expect(parseCards(empty, people, {})).toEqual(none("no Cards table found"));
		expect(parseAccounts(empty)).toEqual(none("no Accounts table found"));
		expect(parseRecurring(empty)).toEqual({ ...none("no Recurring table found"), placeholderNames: [] });
		const env = parseEnvelopes(empty);
		expect([env.moves.dataRows, env.totals.dataRows, env.counted.dataRows]).toEqual([0, 0, 0]);
	});
});

describe("edges: aliases and recurring", () => {
	it("names a rejected alias by its match, or its merchant when there is no match", () => {
		const s = sheet(
			"Aliases",
			["Match", "Canonical merchant", "Default envelope", "Default owner"],
			[
				["", "Only merchant", undefined, undefined],
				["Only match", "", undefined, undefined],
			],
		);
		expect(parseAliases(s, people, {}, []).rejected.map((r) => r.label)).toEqual([
			"Only merchant",
			"Only match",
		]);
	});
	it("counts the rows of the old Recurring layout", () => {
		const r = parseRecurring(
			sheet(
				"Recurring",
				["Day", "Name", "Amount", "Frequency"],
				[
					[1, "A", -1, "m"],
					[2, "B", -1, "m"],
				],
			),
		);
		expect(r.dataRows).toBe(2);
		expect(r.rejected.map((x) => x.label)).toEqual(["A", "B"]);
	});

	const H = ["Name", "Amount", "Unit", "Every", "Day", "Shift", "Start", "End", "Kind", "Paycheck"];
	const item = (over: Record<string, V>): V[] => {
		const base: Record<string, V> = {
			Name: "Rent",
			Amount: -10,
			Unit: "month",
			Every: 1,
			Day: 5,
			Shift: "none",
			Start: d("2026-01-05"),
			End: undefined,
			Kind: "fixed",
			Paycheck: undefined,
		};
		return H.map((h) => (h in over ? over[h] : base[h]));
	};
	const parse = (...rows: V[][]) => parseRecurring(sheet("Recurring", H, rows));

	it("rejects a row that has a Name and nothing else, rather than skipping it", () => {
		const r = parse(item({ Amount: "", Unit: "" }));
		expect(r.dataRows).toBe(1);
		expect(r.rejected).toHaveLength(1);
	});
	it("ends the table at a wholly blank row, and keeps a row with only an amount or only a unit", () => {
		const r = parse(
			item({ Name: "", Unit: "" }),
			item({ Name: "", Amount: "", Unit: "month" }),
			item({ Unit: "" }),
			item({ Name: "", Amount: "", Unit: "", Every: "", Day: "", Shift: "", Start: undefined, Kind: "" }),
		);
		expect(r.dataRows).toBe(3);
		expect(r.rejected.map((x) => x.reason.split(";")[0])).toEqual([
			"needs a Name",
			"needs a Name",
			"Unit must be week, month or year",
		]);
	});
	it("takes a blank Every as 1, a Day of 1 and 31, an End on the Start day, and names an unnamed row by its row", () => {
		const r = parse(
			item({ Every: "", Day: 1 }),
			item({ Name: "b", Day: 31, End: d("2026-01-05") }),
			item({ Name: "", Day: 99 }),
		);
		expect(r.rows.map((x) => [x.every, x.dayOfMonth])).toEqual([
			[1, 1],
			[1, 31],
		]);
		expect(r.rejected[0]?.label).toBe("row 4");
	});
	it("guesses income from any positive amount, even one cent", () => {
		expect(parse(item({ Kind: "", Amount: 0.01 })).rows[0]?.kind).toBe("income");
		expect(parse(item({ Kind: "", Amount: -0.01 })).rows[0]?.kind).toBe("fixed");
	});
});

describe("edges: settings", () => {
	const H = ["Key", "Value", "Label", "Effective from"];
	const one = (key: string, value: V) =>
		parseSettings(sheet("Settings", H, [[key, value, undefined, d("2025-09-01")]]));
	it("reads times of day from text and from a fraction of a day, to the minute", () => {
		const time = (v: V): string | undefined => one("quiet_hours_start", v).rows[0]?.value;
		expect(time("23:59")).toBe("23:59");
		expect(time("00:00")).toBe("00:00");
		expect(time("24:00")).toBeUndefined();
		expect(time("23:60")).toBeUndefined();
		expect(time(n(0))).toBe("00:00");
		expect(time(n(0.9993))).toBe("23:59");
		expect(time(n(0.5))).toBe("12:00");
		expect(time(n(1))).toBeUndefined();
		expect(time(n(-0.1))).toBeUndefined();
	});
	it("reads a time-formatted cell (the file reader calls it a date) as a time of day", () => {
		const time = (v: V): string | undefined => one("quiet_hours_start", v).rows[0]?.value;
		expect(time({ kind: "date", value: 0.25 })).toBe("06:00");
		expect(time({ kind: "date", value: 0.9993 })).toBe("23:59");
		expect(time({ kind: "date", value: 0 })).toBe("00:00");
		// A real date (a whole day or more) is not a time of day.
		expect(time({ kind: "date", value: 45000.5 })).toBeUndefined();
		expect(time({ kind: "date", value: 1 })).toBeUndefined();
		expect(time({ kind: "date", value: -0.5 })).toBeUndefined();
	});
	it("names a row with no key by its row", () => {
		expect(one("", n(5)).rejected[0]?.label).toBe("row 2");
		expect(one("zzz", n(5)).rejected[0]?.label).toBe("zzz");
	});
});

describe("edges: cards, accounts and envelope moves", () => {
	const cards = (...rows: V[][]) =>
		parseCards(sheet("Cards", ["Card", "Owner", "Effective from", "Effective to"], rows), people, {});
	it("rejects a card with no owner and an owner with no card, and the household as an owner, but takes a one-day card", () => {
		const r = cards(
			["1111", "", undefined, undefined],
			["", "Gomez", undefined, undefined],
			["2222", "Household", undefined, undefined],
			["3333", "Gomez", d("2026-01-01"), d("2026-01-01")],
			[undefined, undefined, undefined, undefined],
		);
		expect(r.dataRows).toBe(4);
		expect(r.rows.map((c) => c.last4)).toEqual(["3333"]);
		expect(r.rejected.map((x) => x.row)).toEqual([2, 3, 4]);
		expect(r.rejected[1]?.reason).toContain("the card must be the last 4 digits");
		expect(r.rejected[2]?.reason).toBe('owner "Household" isn\'t a person in the app yet');
	});
	it("rejects a card whose dates aren't dates", () => {
		expect(cards(["1111", "Gomez", t("soon"), t("later")]).rejected[0]?.reason).toBe(
			"Effective from isn't a date; Effective to isn't a date",
		);
	});

	const accounts = (...asOf: V[]) =>
		parseAccounts(
			sheet(
				"Accounts",
				["Account", "Kind", "Balance", "Available", "As of"],
				asOf.map((v) => ["A", "Checking", 1, 1, v]),
			),
		);
	it("reads the bank's moment from a day plus a time of day, or from text that names its zone, never the computer's", () => {
		const day = dateToSerial(parseIsoDate("2026-03-02"));
		const at = (v: V): string | undefined => accounts(v).rows[0]?.asOf;
		expect(at({ kind: "date", value: day + 0.75 })).toBe("2026-03-02T18:00:00Z");
		expect(at({ kind: "date", value: day + 0.5 + 30 / 1440 })).toBe("2026-03-02T12:30:00Z");
		expect(at(t("2026-03-02T10:15:00-05:00"))).toBe("2026-03-02T15:15:00Z");
		expect(at(t("2026-03-02 10:15:00Z"))).toBe("2026-03-02T10:15:00Z");
		expect(at(t("2026-03-02T10:15:00.250Z"))).toBe("2026-03-02T10:15:00Z");
		// A day alone (no time, no zone) is noon of that day, so the day can't move whatever zone is read in later.
		expect(at(t("2026-03-02"))).toBe("2026-03-02T12:00:00Z");
		expect(at(t("2026-03-02T10:15:00"))).toBe("2026-03-02T12:00:00Z");
		expect(at(t("March 2, 2026"))).toBeUndefined();
		expect(at(undefined)).toBeUndefined();
		expect(at(n(0))).toBeUndefined();
	});
	it("takes a row with a name and no kind as a rejected row named by its row, and a row with a kind and no name as a row", () => {
		const r = parseAccounts(
			sheet(
				"Accounts",
				["Account", "Kind", "Balance", "Available", "As of"],
				[
					["Named", "", 1, 1, undefined],
					["", "Savings", 2, undefined, undefined],
					[undefined, undefined, undefined, undefined, undefined],
				],
			),
		);
		expect(r.dataRows).toBe(2);
		expect(r.rejected.map((x) => x.label)).toEqual(["row 2"]);
		expect(r.rows.map((a) => [a.role, a.name, a.balanceCents, a.availableCents])).toEqual([
			["savings", "", 200, undefined],
		]);
	});

	const moves = (...rows: V[][]) => {
		const cells: [number, number, Cell][] = ["Week", "From", "To", "Amount", "Who", "When"].map((h, i) => [
			1,
			i + 1,
			t(h),
		]);
		rows.forEach((r, i) => {
			r.forEach((v, j) => {
				if (v !== undefined)
					cells.push([2 + i, 1 + j, typeof v === "string" ? t(v) : typeof v === "number" ? n(v) : v]);
			});
		});
		return parseEnvelopes(makeSheet("Envelopes", cells)).moves;
	};
	it("takes a one-cent move, and needs a From and a To (each)", () => {
		const r = moves(
			[d("2026-12-01"), "A", "B", 0.01, "G", d("2026-12-02")],
			[d("2026-12-01"), "", "B", 5, "G", d("2026-12-02")],
			[d("2026-12-01"), "A", "", 5, "G", d("2026-12-02")],
			[d("2026-12-01"), "A", "B", 0, "G", d("2026-12-02")],
		);
		expect(r.rows.map((m) => m.cents)).toEqual([1]);
		expect(r.rejected.map((x) => x.reason)).toEqual([
			"needs a From and a To",
			"needs a From and a To",
			"the amount must be more than zero",
		]);
	});
});
