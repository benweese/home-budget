import { describe, expect, it } from "vitest";
import { instantInZone, parseIsoDate } from "../../src/dates.ts";
import {
	buildImportPlan,
	checkText,
	dateToSerial,
	makeSheet,
	moneyText,
	oneTimeCheck,
	parseAccounts,
	type Cell,
	type HouseholdFacts,
	type ImportPlan,
	type Sheet,
	type Workbook,
} from "../../src/import.ts";

const t = (value: string): Cell => ({ kind: "text", value });
const num = (value: number, extra: Partial<Cell> = {}): Cell => ({ kind: "number", value, ...extra });
type Placed = [number, number, Cell];

function monthSheet(name: string, days = 28): Sheet {
	const out: Placed[] = [];
	for (let d = 1; d <= days; d++) {
		out.push([1, d, num(d)]);
		out.push([9, d, num(0, { formula: `A2+SUMIF(A3:A7,">0")` })]);
		out.push([10, d, num(0, { formula: `SUMIF(A3:A7,"<0")` })]);
		out.push([11, d, num(d >= 2 ? -5 : 0, { formula: "A9+A10" })]);
	}
	out.push([3, 2, num(-5)]);
	return makeSheet(name, out);
}

const list = (
	name: string,
	headers: readonly string[],
	rows: readonly (readonly (Cell | undefined)[])[] = [],
): Sheet =>
	makeSheet(name, [
		...headers.map((h, i): Placed => [1, 1 + i, t(h)]),
		...rows.flatMap((r, i) => r.flatMap((c, j): Placed[] => (c === undefined ? [] : [[2 + i, 1 + j, c]]))),
	]);

const SETTINGS = ["Key", "Value", "Label", "Effective from"];
const ALIASES = ["Match", "Canonical merchant", "Default envelope", "Default owner"];
const RECURRING = ["Name", "Amount", "Unit", "Every", "Day", "Shift", "Start", "End", "Kind", "Paycheck"];
const CARDS = ["Card", "Owner", "Effective from", "Effective to"];
const ACCOUNTS = ["Account", "Kind", "Balance", "Available", "As of"];
const MOVES = ["Week", "From", "To", "Amount", "Who", "When"];
const TOTALS = ["Envelope", "Weekly", "Spent", "Moved", "Left"];
const COUNTED = ["Date", "Cell", "Envelope", "Amount", "By", "Note"];

const envelopesSheet = (): Sheet =>
	makeSheet("Envelopes", [
		...MOVES.map((h, i): Placed => [1, 1 + i, t(h)]),
		...TOTALS.map((h, i): Placed => [4, 1 + i, t(h)]),
		...COUNTED.map((h, i): Placed => [8, 1 + i, t(h)]),
	]);

/** Every list tab the import reads, with its table, and no rows. */
const lists = (): Sheet[] => [
	list("Settings", SETTINGS),
	list("Aliases", ALIASES),
	list("Recurring", RECURRING),
	list("Cards", CARDS),
	list("Accounts", ACCOUNTS),
	envelopesSheet(),
];

const household: HouseholdFacts = {
	people: [],
	timeZone: "America/New_York",
	virtualCardOwner: "household",
	familyLoanOwedCents: 0,
	mortgageWords: ["mortgage"],
	paycheckWords: ["payroll"],
	bankLineWords: {
		virtualCard: { start: "Virtual card", marker: "at" },
		debitLeads: ["Purchase"],
		cardWord: "Card",
		placeCodes: ["XX"],
		transferWords: ["Transfer"],
	},
};

const build = (
	sheets: Sheet[],
	over: {
		household?: HouseholdFacts;
		expectedMonths?: { from: string; to: string };
		workbook?: Partial<Workbook>;
	} = {},
): ImportPlan =>
	buildImportPlan({
		workbook: { sheets, ...over.workbook },
		household: over.household ?? household,
		existing: { people: [], envelopes: [] },
		asOf: parseIsoDate("2026-03-20"),
		...(over.expectedMonths === undefined ? {} : { expectedMonths: over.expectedMonths }),
	});

describe("the check cannot pass with list tabs unread", () => {
	it("fails for each list tab that is missing, and says which", () => {
		const r = oneTimeCheck(build([monthSheet("March 2026")]));
		for (const name of ["Settings", "Aliases", "Recurring", "Cards", "Accounts", "Envelopes"])
			expect(r.problems.join(" ")).toContain(`There is no ${name} tab in the file`);
		expect(r.pass).toBe(false);
	});

	it("fails for a list tab whose header row isn't found (a renamed header), naming the tab", () => {
		const renamed = list(
			"Aliases",
			["Matches", "Canonical merchant", "Default envelope", "Default owner"],
			[[t("cafe"), t("Cafe")]],
		);
		const p = build([...lists().filter((s) => s.name !== "Aliases"), renamed, monthSheet("March 2026")]);
		expect(p.listProblems).toContain("Aliases: no Aliases table found, so none of its rows were read.");
		const r = oneTimeCheck(p);
		expect(r.problems).toContain("Aliases: no Aliases table found, so none of its rows were read.");
		expect(r.pass).toBe(false);
	});

	it("fails for an Envelopes tab that lacks one of its tables", () => {
		const onlyMoves = makeSheet(
			"Envelopes",
			MOVES.map((h, i): Placed => [1, 1 + i, t(h)]),
		);
		const p = build([...lists().filter((s) => s.name !== "Envelopes"), onlyMoves, monthSheet("March 2026")]);
		expect(p.listProblems).toEqual([
			"Envelopes: not found: the envelope totals table, the counted-charges table, so none of those rows were read.",
		]);
	});

	it("fails while a setting the app needs is missing, and lists them", () => {
		const p = build([...lists(), monthSheet("March 2026")]);
		expect(p.missingSettings.length).toBeGreaterThan(0);
		const r = oneTimeCheck(p);
		expect(r.problems.join(" ")).toContain(
			"Settings the app needs that neither the file nor the household file gave",
		);
		expect(r.problems.join(" ")).toContain("cushion");
	});

	it("has no list problem when every tab and table is there", () => {
		const p = build([...lists(), monthSheet("March 2026")]);
		expect(p.listProblems).toEqual([]);
	});

	it("words the PASS line to say what was checked, and says when the database was not", () => {
		const p = build([...lists(), monthSheet("February 2026")]);
		const r = oneTimeCheck({ ...p, missingSettings: [] });
		expect(r.problems).toEqual([]);
		const last = checkText(r).at(-1) ?? "";
		expect(last.startsWith("PASS (database not checked): ")).toBe(true);
		expect(last).toContain("7 tabs");
		expect(last).toContain("6 list tabs");
		expect(last).toContain("1 month tab (February 2026)");
		expect(last).not.toContain("every balance agrees");
	});
});

describe("month tab coverage", () => {
	const named = (names: string[], over: Parameters<typeof build>[1] = {}): ImportPlan =>
		build([...lists(), ...names.map((n) => monthSheet(n))], over);

	it.each(["Oct 2025 (old)", "Dec-2026", "12/2026", "March of 2026", "Sept. 2026 copy"])(
		"fails for a tab named %s that looks like a month but isn't read as one",
		(name) => {
			const p = named(["March 2026", name]);
			expect(p.unreadableTabs.map((u) => u.tab)).toEqual([name]);
			expect(p.unreadableTabs[0]?.reason).toContain("looks like a month tab");
			expect(p.notices.join(" ")).not.toContain("holds nothing the app stores");
			expect(p.tabs.find((x) => x.tab === name)).toMatchObject({ kind: "month", loaded: 0 });
			expect(oneTimeCheck(p).problems.join(" ")).toContain(name);
		},
	);

	it("does not take other tabs for months", () => {
		const p = build([
			...lists(),
			monthSheet("March 2026"),
			list("Notes 2026", ["x"]),
			list("Mayhem", ["x"]),
			list("March notes", ["x"]),
		]);
		expect(p.unreadableTabs).toEqual([]);
		expect(p.missingMonths).toEqual([]);
	});

	it("lists the months missing between the first and last tab, and fails", () => {
		const p = named(["January 2026", "April 2026", "Feb 2026"]);
		expect(p.missingMonths).toEqual(["March 2026"]);
		const r = oneTimeCheck(p);
		expect(r.problems).toContain(
			"No tab for March 2026, between the first month tab (January 2026) and the last (April 2026).",
		);
	});

	it("counts across a year end, and finds several gaps", () => {
		const p = named(["November 2025", "February 2026"]);
		expect(p.missingMonths).toEqual(["December 2025", "January 2026"]);
	});

	it("takes the expected range when one is given: every month in it needs a tab, and a tab outside it is said", () => {
		const p = named(["February 2026", "March 2026", "June 2026"], {
			expectedMonths: { from: "2026-01", to: "2026-03" },
		});
		expect(p.missingMonths).toEqual(["January 2026"]);
		expect(p.notices).toContain(
			'The tab "June 2026" is outside the expected months (January 2026 to March 2026).',
		);
		const r = oneTimeCheck(p);
		expect(r.problems.join(" ")).toContain(
			"No tab for January 2026, in the expected months (January 2026 to March 2026).",
		);
	});

	it("finds a missing last month and says tabs on either side of the expected range are outside it", () => {
		const p = named(["December 2025", "January 2026", "February 2026", "June 2026", "May 2026"], {
			expectedMonths: { from: "2026-01", to: "2026-03" },
		});
		expect(p.missingMonths).toEqual(["March 2026"]);
		expect(p.notices.filter((x) => x.includes("outside the expected"))).toEqual([
			'The tab "December 2025" is outside the expected months (January 2026 to March 2026).',
			'The tab "May 2026" is outside the expected months (January 2026 to March 2026).',
			'The tab "June 2026" is outside the expected months (January 2026 to March 2026).',
		]);
		const single = named([], { expectedMonths: { from: "2026-02", to: "2026-02" } });
		expect(single.missingMonths).toEqual(["February 2026"]);
	});

	it("ignores an expected range that runs backwards or is absurdly long, and goes by the tabs", () => {
		expect(
			named(["January 2026", "March 2026"], { expectedMonths: { from: "2026-05", to: "2026-01" } })
				.missingMonths,
		).toEqual(["February 2026"]);
		expect(
			named(["January 2026", "March 2026"], { expectedMonths: { from: "1000-01", to: "2026-01" } })
				.missingMonths,
		).toEqual(["February 2026"]);
		expect(
			named(["January 2026", "March 2026"], { expectedMonths: { from: "nope", to: "2026-01" } })
				.missingMonths,
		).toEqual(["February 2026"]);
	});

	it("has no gap for one month tab, none, or neighbours", () => {
		expect(named(["March 2026"]).missingMonths).toEqual([]);
		expect(named([]).missingMonths).toEqual([]);
		expect(named(["March 2026", "April 2026"]).missingMonths).toEqual([]);
	});
});

describe("account as-of moments are the household's own time", () => {
	const dst = (serial: number, tz?: string) => {
		const s = list("Accounts", ACCOUNTS, [
			[t("Main"), t("checking"), num(5), num(5), { kind: "date", value: serial }],
		]);
		return parseAccounts(s, false, tz).rows[0]?.asOf;
	};
	const serial = (iso: string, fraction = 0): number => dateToSerial(parseIsoDate(iso)) + fraction;

	it("turns a wall-clock time in the household's zone into the UTC moment, either side of a daylight-saving change", () => {
		expect(dst(serial("2026-03-07", 0.5), "America/New_York")).toBe("2026-03-07T17:00:00Z");
		expect(dst(serial("2026-03-09", 0.5), "America/New_York")).toBe("2026-03-09T16:00:00Z");
		expect(dst(serial("2026-11-01", 0.75), "America/New_York")).toBe("2026-11-01T23:00:00Z");
	});

	it("puts a day with no time at noon of that day in the zone, so the day never moves", () => {
		expect(dst(serial("2026-03-09"), "America/New_York")).toBe("2026-03-09T16:00:00Z");
		expect(dst(serial("2026-03-09"), "Pacific/Auckland")).toBe("2026-03-08T23:00:00Z");
	});

	it("keeps the last second of a day inside that day", () => {
		expect(dst(serial("2026-03-09", 0.99999999), "America/New_York")).toBe("2026-03-10T03:59:00Z");
	});

	it("without a zone, takes noon UTC of that day (the plan says so)", () => {
		expect(dst(serial("2026-03-09"))).toBe("2026-03-09T12:00:00Z");
		const sheets = [
			...lists().filter((s) => s.name !== "Accounts"),
			list("Accounts", ACCOUNTS, [
				[t("Main"), t("checking"), num(5), num(5), { kind: "date", value: serial("2026-03-09") }],
			]),
			monthSheet("March 2026"),
		];
		const noZone = build(sheets, { household: { people: [], checkingLast4: "1234" } });
		expect(noZone.notices).toContain(
			'No time zone in the household file: an account\'s "as of" is read as UTC (a day with no time of day as noon).',
		);
		const zoned = build(sheets, {
			household: { people: [], checkingLast4: "1234", timeZone: "America/New_York" },
		});
		expect(zoned.notices.join(" ")).not.toContain("as of");
		expect(zoned.accounts[0]?.asOf).toBe("2026-03-09T16:00:00Z");
	});

	it("keeps a moment that names its own zone as it is", () => {
		const s = list("Accounts", ACCOUNTS, [
			[t("Main"), t("checking"), num(5), num(5), t("2026-03-09T10:00:00-05:00")],
		]);
		expect(parseAccounts(s, false, "Pacific/Auckland").rows[0]?.asOf).toBe("2026-03-09T15:00:00Z");
	});
});

describe("instantInZone", () => {
	it("is the UTC instant of a wall-clock time in a zone", () => {
		expect(instantInZone(parseIsoDate("2026-03-07"), 12, 0, "America/New_York").toISOString()).toBe(
			"2026-03-07T17:00:00.000Z",
		);
		expect(instantInZone(parseIsoDate("2026-03-09"), 12, 30, "America/New_York").toISOString()).toBe(
			"2026-03-09T16:30:00.000Z",
		);
		// Just after the clocks go forward, and just after they go back.
		expect(instantInZone(parseIsoDate("2026-03-08"), 3, 30, "America/New_York").toISOString()).toBe(
			"2026-03-08T07:30:00.000Z",
		);
		expect(instantInZone(parseIsoDate("2026-11-01"), 1, 30, "America/New_York").toISOString()).toBe(
			"2026-11-01T05:30:00.000Z",
		);
		expect(instantInZone(parseIsoDate("2026-06-01"), 0, 0, "Etc/UTC").toISOString()).toBe(
			"2026-06-01T00:00:00.000Z",
		);
		expect(instantInZone(parseIsoDate("2026-06-01"), 9, 15, "Asia/Kolkata").toISOString()).toBe(
			"2026-06-01T03:45:00.000Z",
		);
	});
});

describe("moneyText signs", () => {
	it("takes one minus or one pair of brackets, never two ways of saying negative at once", () => {
		expect(moneyText("-$5")).toEqual({ negative: true, plain: "5" });
		expect(moneyText("$-5")).toEqual({ negative: true, plain: "5" });
		expect(moneyText("(5)")).toEqual({ negative: true, plain: "5" });
		expect(moneyText("($5)")).toEqual({ negative: true, plain: "5" });
		expect(moneyText("5")).toEqual({ negative: false, plain: "5" });
		for (const bad of ["(-5)", "-$-5", "--5", "($-5)", "-(5)"]) expect(moneyText(bad)).toBeUndefined();
	});
});

describe("cells the reader could not place", () => {
	it("says so and fails the check when there are some, and says nothing when there are none", () => {
		const some = build([...lists(), monthSheet("March 2026")], { workbook: { cellsWithoutAddress: 2 } });
		expect(some.notices.join(" ")).toContain("2 cells with no usable address");
		expect(some.listProblems.join(" ")).toContain("2 cells with no usable address");
		expect(oneTimeCheck(some).pass).toBe(false);
		const one = build([...lists(), monthSheet("March 2026")], { workbook: { cellsWithoutAddress: 1 } });
		expect(one.notices.join(" ")).toContain("1 cell with no usable address");
		for (const n of [0, undefined]) {
			const none = build([...lists(), monthSheet("March 2026")], {
				workbook: n === undefined ? {} : { cellsWithoutAddress: n },
			});
			expect(none.notices.join(" ")).not.toContain("no usable address");
			expect(none.listProblems).toEqual([]);
		}
	});
});
