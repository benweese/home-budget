import { describe, expect, it } from "vitest";
import { parseIsoDate } from "../../src/dates.ts";
import {
	buildImportPlan,
	cellDate,
	dateToSerial,
	linkRecurring,
	makeSheet,
	type Cell,
	type HouseholdFacts,
	type ImportPlan,
	type PlanEntry,
	type RecurringImport,
	type Sheet,
	type Workbook,
} from "../../src/import.ts";
import { readNoteTags } from "../../src/tags.ts";
import { resolveMerchant } from "../../src/merchants.ts";

const t = (value: string): Cell => ({ kind: "text", value });
const n = (value: number): Cell => ({ kind: "number", value });
const d = (iso: string): Cell => ({ kind: "date", value: dateToSerial(parseIsoDate(iso)) });
type V = Cell | string | number | undefined;
type Placed = [number, number, Cell];

/** The cells of one table: a header row and rows below it, from a given row. */
function table(headers: readonly string[], rows: readonly (readonly V[])[], row = 1): Placed[] {
	const out: Placed[] = headers.map((h, i) => [row, 1 + i, t(h)]);
	rows.forEach((r, i) => {
		r.forEach((v, j) => {
			if (v !== undefined)
				out.push([row + 1 + i, 1 + j, typeof v === "string" ? t(v) : typeof v === "number" ? n(v) : v]);
		});
	});
	return out;
}
const sheet = (name: string, ...tables: Placed[][]): Sheet => makeSheet(name, tables.flat());

const people = [
	{ id: "gomez", name: "Gomez", tag: "gomez" },
	{ id: "morticia", name: "Morticia", tag: "tish" },
];
const plan = (
	sheets: Sheet[],
	over: {
		household?: HouseholdFacts;
		existing?: Partial<Parameters<typeof buildImportPlan>[0]["existing"]>;
		workbook?: Partial<Workbook>;
	} = {},
): ImportPlan =>
	buildImportPlan({
		workbook: { sheets, ...over.workbook },
		household: over.household ?? { people },
		existing: { people: [], envelopes: [], ...over.existing },
		asOf: parseIsoDate("2026-03-20"),
	});

const RH = ["Name", "Amount", "Unit", "Every", "Day", "Shift", "Start", "End", "Kind", "Paycheck"];
const SH = ["Key", "Value", "Label", "Effective from"];

describe("formulas without saved values", () => {
	const notice = (n: number | undefined): string[] =>
		plan([], { workbook: n === undefined ? {} : { formulasWithoutValues: n } }).notices.filter((x) =>
			x.startsWith("The file has formulas"),
		);
	it("is said once, with the count, only when there are some", () => {
		expect(notice(undefined)).toEqual([]);
		expect(notice(0)).toEqual([]);
		expect(notice(1)).toEqual([
			"The file has formulas without saved values (1 cell): open and re-save it, or the balances can't be read.",
		]);
		expect(notice(5)[0]).toContain("(5 cells)");
	});
});

describe("people", () => {
	it("adds a person the database has no one of the same id or the same tag for, and keeps one that matches either", () => {
		const hh: HouseholdFacts = {
			people: [
				{ id: "a", name: "A", tag: "aa" },
				{ id: "b", name: "B", tag: "bb" },
				{ id: "c", name: "C", tag: "cc" },
				{ id: "d", name: "D", tag: "dd" },
			],
		};
		const p = plan([], {
			household: hh,
			existing: {
				people: [
					{ id: "a", name: "Old A", tag: "other" },
					{ id: "zz", name: "Old B", tag: "bb" },
				],
			},
		});
		expect(p.peopleToAdd.map((x) => x.id)).toEqual(["c", "d"]);
		expect(p.people.map((x) => x.id)).toEqual(["a", "zz", "c", "d"]);
	});
});

describe("dates in the 1904 system", () => {
	it("reads a date cell by the system the workbook says it uses", () => {
		const rows = [["Rent", -100, "month", 1, 5, "none", d("2026-01-05"), undefined, "fixed", undefined]];
		const s = sheet("Recurring", table(RH, rows));
		const normal = plan([s]);
		const old = plan([s], { workbook: { dates1904: true } });
		expect(normal.recurring[0]?.start).toBe("2026-01-05");
		expect(old.recurring[0]?.start).toBe(cellDate(d("2026-01-05"), true));
		expect(old.recurring[0]?.start).not.toBe("2026-01-05");
	});
});

describe("weekly recurring items", () => {
	it("gives each weekday its number when linking entries to the schedule", () => {
		const names = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
		const parsed = plan([
			sheet(
				"Recurring",
				table(
					RH,
					names.map((nm) => [
						`Pay ${nm}`,
						100,
						"week",
						1,
						nm,
						"none",
						d("2026-01-04"),
						undefined,
						"income",
						undefined,
					]),
				),
			),
		]);
		expect(parsed.recurring.map((r) => r.weekday)).toEqual([0, 1, 2, 3, 4, 5, 6]);
		// A matching entry lands within a week of the schedule, so every weekday links to its own item.
		const entries = names.map((nm, i) => entry(i, `2026-01-${String(4 + i).padStart(2, "0")}`, `Pay ${nm}`));
		const linked = linkRecurring(entries, parsed.recurring);
		expect(linked.map((e) => e.scheduledDate)).toEqual([
			"2026-01-04",
			"2026-01-05",
			"2026-01-06",
			"2026-01-07",
			"2026-01-08",
			"2026-01-09",
			"2026-01-10",
		]);
	});
});

describe("envelopes named in Settings", () => {
	const settings = (rows: V[][]): Sheet => sheet("Settings", table(SH, rows));
	it("names an envelope by the Settings label, or by its key when there is none", () => {
		const p = plan([
			settings([
				["envelope_groceries", 100, "Food", d("2026-01-01")],
				["envelope_shopping", 100, undefined, d("2026-01-01")],
			]),
		]);
		expect(p.envelopes.map((e) => [e.sheetKey, e.name])).toEqual([
			["envelope_groceries", "Food"],
			["envelope_shopping", "Shopping"],
			["envelope_eating_out", "Eating out"],
		]);
	});

	const MH = ["Week", "From", "To", "Amount", "Who", "When"];
	const TH = ["Envelope", "Weekly", "Spent", "Moved", "Left"];
	const move = (from: string, to: string, who: string): V[] => [
		d("2026-03-03"),
		from,
		to,
		5,
		who,
		d("2026-03-04"),
	];
	const withMoves = (...rows: V[][]): ImportPlan =>
		plan(
			[settings([["envelope_groceries", 100, "Food", d("2026-01-01")]]), sheet("Envelopes", table(MH, rows))],
			{ existing: { envelopes: [{ id: "e1", tag: "groceries", name: "Groceries" }] } },
		);

	it("finds an envelope in a move by the Settings label, even when the database names it otherwise", () => {
		const p = withMoves(move("Food", "Shopping", "gomez"));
		expect(p.moves.map((m) => [m.fromKey, m.toKey, m.by])).toEqual([
			["envelope_groceries", "envelope_shopping", "gomez"],
		]);
	});

	it("rejects a move with each problem named, together", () => {
		const p = withMoves(
			move("Nope", "Shopping", "gomez"),
			move("Food", "Nada", "gomez"),
			move("Food", "Shopping", "nobody"),
			move("Food", "Shopping", "household"),
			move("Nope", "Nada", "nobody"),
			move("Food", "Groceries", "gomez"),
		);
		expect(p.moves).toEqual([]);
		expect(p.rejected.map((r) => r.reason)).toEqual([
			`From "Nope" isn't an envelope`,
			`To "Nada" isn't an envelope`,
			`Who "nobody" isn't a person in the app yet`,
			`Who "household" isn't a person in the app yet`,
			`From "Nope" isn't an envelope; To "Nada" isn't an envelope; Who "nobody" isn't a person in the app yet`,
			"From and To are the same envelope",
		]);
		expect(p.rejected.map((r) => r.label)).toEqual([
			"move row 2",
			"move row 3",
			"move row 4",
			"move row 5",
			"move row 6",
			"move row 7",
		]);
	});

	it("says when the Envelopes table's weekly amount is not the latest one in Settings, and not when it is", () => {
		const build = (weekly: number | undefined, rows: V[][] = []): ImportPlan =>
			plan([
				settings([
					["envelope_groceries", 50, undefined, d("2025-01-01")],
					["envelope_groceries", 60, undefined, d("2026-01-01")],
					["envelope_groceries", 40, undefined, d("2024-01-01")],
					...rows,
				]),
				sheet("Envelopes", table(TH, [["Groceries", weekly, 0, 0, 0]], 1)),
			]);
		const says = (p: ImportPlan): string[] => p.notices.filter((x) => x.startsWith("Envelopes table"));
		expect(says(build(60))).toEqual([]);
		expect(says(build(50))).toEqual([
			`Envelopes table: "Groceries" says a weekly amount of 5000 cents but Settings says 6000.`,
		]);
		expect(says(build(40))).toHaveLength(1);
		expect(says(build(undefined))).toEqual([]);
		const unknown = plan([
			settings([["envelope_groceries", 50, undefined, d("2025-01-01")]]),
			sheet("Envelopes", table(TH, [["Mystery", 100, 0, 0, 0]])),
		]);
		expect(says(unknown)).toEqual([]);
		const noWeekly = plan([settings([]), sheet("Envelopes", table(TH, [["Groceries", 100, 0, 0, 0]]))]);
		expect(says(noWeekly)).toEqual([]);
	});
});

describe("household file movements", () => {
	it("rejects a movement row that has problems, by its place in the household file", () => {
		const p = plan([], {
			household: {
				people,
				moneyMovements: [{ match: "Good", moneyIn: "savings in" }, { match: "Bad" }],
			},
		});
		expect(p.movements.map((m) => m.match)).toEqual(["Good"]);
		expect(p.rejected).toEqual([
			{ tab: "household file", row: 2, label: "Bad", reason: "needs a kind for money in or money out" },
		]);
	});
});

describe("accounts", () => {
	const AH = ["Account", "Kind", "Balance", "Available", "As of"];
	const accounts = (rows: V[][]): Sheet => sheet("Accounts", table(AH, rows));
	it("says where each missing last 4 should have come from", () => {
		const p = plan([
			accounts([
				["Main", "checking"],
				["Rainy", "savings"],
				["Family", "trust"],
			]),
		]);
		expect(p.accounts).toEqual([]);
		expect(p.rejected.map((r) => [r.row, r.label, r.reason])).toEqual([
			[2, "checking", "the checking account's last 4 digits aren't in the household file"],
			[3, "savings", "the savings account's last 4 digits aren't in the Settings tab"],
			[4, "trust", "the trust account's last 4 digits aren't in the Settings tab"],
		]);
	});

	it("leaves out the balance, the available amount and the day when the tab has none, and keeps them when it has", () => {
		const p = plan(
			[
				accounts([
					["Main", "checking"],
					["Rainy", "savings", 1000, 900, d("2026-03-01")],
				]),
				sheet("Settings", table(SH, [["savings_last4", "5678", undefined, d("2026-01-01")]])),
			],
			{ household: { people, checkingLast4: "1234" } },
		);
		expect(p.accounts.map((a) => Object.keys(a).sort())).toEqual([
			["last4", "name", "role", "words"],
			["asOf", "availableCents", "balanceCents", "last4", "name", "role", "words"],
		]);
	});

	it("rejects an account whose last 4 another account already has, at row 0, and loads the other", () => {
		const p = plan(
			[
				accounts([
					["Main", "checking"],
					["Rainy", "savings"],
				]),
				sheet("Settings", table(SH, [["savings_last4", "1234", undefined, d("2026-01-01")]])),
			],
			{ household: { people, checkingLast4: "1234" } },
		);
		expect(p.accounts).toHaveLength(1);
		const r = p.rejected.filter((x) => x.row === 0);
		expect(r).toHaveLength(1);
		expect(r[0]?.tab).toBe("Accounts");
	});
});

describe("tabs", () => {
	it("counts a month tab it can't read as one row at least, with row 0 and why", () => {
		const p = plan([sheet("January 2026", [[1, 1, t("x")]])]);
		expect(p.tabs).toEqual([
			{ tab: "January 2026", kind: "month", inFile: 1, loaded: 0, rejected: 1, skipped: 0 },
		]);
		expect(p.rejected).toHaveLength(1);
		expect(p.rejected[0]).toMatchObject({ tab: "January 2026", row: 0, label: "January 2026" });
		const empty = plan([sheet("February 2026", [])]);
		expect(empty.tabs[0]).toMatchObject({ inFile: 1, rejected: 1 });
	});

	it("rejects a second tab for the same month, naming the first, and loads the first only", () => {
		const month = (name: string): Sheet => {
			const cells: Placed[] = [];
			for (let day = 1; day <= 28; day++) {
				cells.push([1, day, n(day)]);
				cells.push([9, day, { kind: "number", value: 0, formula: 'B2+SUMIF(B3:B7,">0")' }]);
				cells.push([10, day, { kind: "number", value: 0, formula: 'SUMIF(B3:B7,"<0")' }]);
				cells.push([11, day, n(0)]);
			}
			cells.push([2, 1, n(0)], [3, 2, { kind: "number", value: -5, note: "x" }]);
			return makeSheet(name, cells);
		};
		const p = plan([month("February 2026"), month("Feb 2026")]);
		expect(p.monthTabs.map((x) => x.tab)).toEqual(["February 2026"]);
		expect(p.unreadableTabs).toEqual([
			{
				tab: "Feb 2026",
				reason: `the file already has a tab for this month ("February 2026"), and two would load twice`,
			},
		]);
		expect(p.rejected[0]).toMatchObject({ tab: "Feb 2026", row: 0 });
		expect(p.entries).toHaveLength(1);
	});

	it("counts the rows of a list tab with nothing rejected or left out as zero of each", () => {
		const p = plan([
			sheet(
				"Recurring",
				table(RH, [["Rent", -100, "month", 1, 5, "none", d("2026-01-05"), undefined, "fixed", undefined]]),
			),
			sheet("Settings", table(SH, [["cushion", 5000, undefined, d("2026-01-01")]])),
		]);
		expect(p.tabs).toContainEqual({
			tab: "Settings",
			kind: "settings",
			inFile: 1,
			loaded: 1,
			rejected: 0,
			skipped: 0,
		});
		expect(p.tabs).toContainEqual({
			tab: "Recurring",
			kind: "recurring",
			inFile: 1,
			loaded: 1,
			rejected: 0,
			skipped: 0,
		});
	});

	it("says in words why it does not read the Reconcile, Dashboard and report tabs, and any other", () => {
		const p = plan([
			sheet("Reconcile", [[1, 1, t("x")]]),
			sheet("Dashboard", [[1, 1, t("x")]]),
			sheet("Weekly Report", [[1, 1, t("x")]]),
			sheet("Scratch", [[1, 1, t("x")]]),
		]);
		expect(p.notices).toEqual([
			"There is no Settings tab in the file.",
			"There is no Aliases tab in the file.",
			"There is no Recurring tab in the file.",
			`The tab "Reconcile" (1 row) isn't one the import reads: it is the Sheet's own run report, which the app keeps in its own tables.`,
			`The tab "Dashboard" (1 row) isn't one the import reads: it is a page of numbers the app works out.`,
			`The tab "Weekly Report" (1 row) isn't one the import reads: it is a report the Sheet writes.`,
			`The tab "Scratch" (1 row) isn't one the import reads: it holds nothing the app stores.`,
		]);
	});
});

describe("settings from the household file", () => {
	it("dates them from the first of the first month tab's month, or the day of the download when there are none", () => {
		const p = plan([], { household: { people, timeZone: "America/Los_Angeles" } });
		expect(p.settings.find((s) => s.key === "time_zone")).toMatchObject({
			from: "2026-03-20",
			source: "household file",
		});
	});
});

function entry(seq: number, date: string, note: string, over: Partial<PlanEntry> = {}): PlanEntry {
	const words = {
		virtualCard: { start: "", marker: "" },
		debitLeads: [],
		cardWord: "",
		placeCodes: [],
		transferWords: [],
	};
	return {
		seq,
		tab: "T",
		address: `A${String(seq)}`,
		row: seq,
		date: parseIsoDate(date),
		cents: -100,
		note,
		status: "charged",
		source: "typed",
		confirmed: false,
		owner: "gomez",
		parts: [],
		marks: { fill: "none", underline: false, italic: false },
		tags: readNoteTags(note, -100, { envelopes: [], owners: [{ tag: "gomez", ownerId: "gomez" }] }),
		resolution: resolveMerchant(note, [], [], { amountCents: -100, words }),
		...over,
	};
}

const item = (over: Partial<RecurringImport> = {}): RecurringImport => ({
	row: 2,
	name: "Rent",
	amountCents: -100,
	kind: "fixed",
	every: 1,
	start: parseIsoDate("2026-01-05"),
	shift: "none",
	kindGuessed: false,
	unit: "month",
	dayOfMonth: 5,
	lastDay: false,
	...over,
});

describe("linkRecurring edges", () => {
	it("starts its window a week before the earliest entry, so an entry may sit a week before the schedule", () => {
		const e = entry(0, "2026-03-01", "Rent");
		const linked = linkRecurring([e], [item({ dayOfMonth: 5 })]);
		expect(linked[0]?.scheduledDate).toBe("2026-03-05");
		const far = linkRecurring(
			[entry(0, "2026-02-26", "Rent"), entry(1, "2026-03-20", "Other")],
			[item({ dayOfMonth: 5 })],
		);
		expect(far[0]?.scheduledDate).toBe("2026-03-05");
	});

	it("takes the entry nearer the schedule, and the first of two the same distance away", () => {
		const near = linkRecurring([entry(0, "2026-03-03", "Rent"), entry(1, "2026-03-04", "Rent")], [item()]);
		expect(near.map((e) => e.scheduledDate)).toEqual([undefined, "2026-03-05"]);
		const tie = linkRecurring([entry(0, "2026-03-04", "Rent"), entry(1, "2026-03-06", "Rent")], [item()]);
		expect(tie.map((e) => e.scheduledDate)).toEqual(["2026-03-05", undefined]);
	});

	it("keeps the owner of an entry whose note carries an owner tag, and the household for one with no owner of its own", () => {
		const own = entry(0, "2026-03-05", "Rent #gomez", { owner: "gomez" });
		const none = entry(1, "2026-03-05", "Rent", { owner: "gomez" });
		const [a] = linkRecurring([own], [item()]);
		const [b] = linkRecurring([none], [item()]);
		expect(a?.owner).toBe("gomez");
		expect(b?.owner).toBe("household");
	});

	it("keeps the owner an alias gives an entry, and gives the household an entry whose alias names none", () => {
		const words = {
			virtualCard: { start: "", marker: "" },
			debitLeads: [],
			cardWord: "",
			placeCodes: [],
			transferWords: [],
		};
		const viaAlias = (owner: boolean): PlanEntry =>
			entry(0, "2026-03-05", "Rent", {
				owner: "morticia",
				resolution: resolveMerchant(
					"Rent",
					[{ match: "Rent", merchant: "Rent", ...(owner ? { owner: "morticia" } : {}) }],
					[],
					{ amountCents: -100, words },
				),
			});
		expect(linkRecurring([viaAlias(true)], [item()])[0]?.owner).toBe("morticia");
		expect(linkRecurring([viaAlias(false)], [item()])[0]?.owner).toBe("household");
	});

	it("reads the day of the month as 1 when the item has none", () => {
		const noDay: RecurringImport = {
			row: 2,
			name: "Rent",
			amountCents: -100,
			kind: "fixed",
			every: 1,
			start: parseIsoDate("2026-01-05"),
			shift: "none",
			kindGuessed: false,
			unit: "month",
			lastDay: false,
		};
		const [e] = linkRecurring([entry(0, "2026-03-01", "Rent")], [noDay]);
		expect(e?.scheduledDate).toBe("2026-03-01");
	});
});
