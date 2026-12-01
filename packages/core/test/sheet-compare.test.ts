import { describe, expect, it } from "vitest";
import {
	compareExitCode,
	compareSheetToApp,
	exportPathProblem,
	formatCompareTable,
	parseCompareArgs,
	parseIsoDate,
	parseSheetSnapshot,
	type CompareResult,
	type CompareRow,
	type SheetSnapshot,
} from "../src/index.ts";

const d = parseIsoDate;
const NOW = new Date("2026-12-03T15:00:00Z"); // 10:00 on Dec 3 in New York

/** A tiny made-up Sheet export: a bank balance, one weekly envelope, one paycheck, nothing else. */
function tinyExport(): SheetSnapshot {
	return {
		schemaVersion: 1,
		generatedAt: "2026-12-03T15:00:00.000Z",
		timeZone: "America/New_York",
		today: d("2026-12-03"),
		sheet: {
			checkingTodayCents: 100_000,
			scariestDay: { date: d("2026-12-03"), cents: 100_000 },
			verdict: { tone: "good", belowZeroDays: 0 },
			nextPayday: null,
			timelineThrough: d("2026-12-31"),
			envelopes: [],
			needsNote: { count: 0, items: [] },
			mortgage: { potCents: 0, escrowCents: null, locked: true, lockedUntil: null },
			jobHealth: { ok: true, text: "Bank: fine" },
		},
		ledger: {
			bank: { checkingPostedCents: 100_000, asOf: "2026-12-03" },
			freshness: {
				mode: "live",
				lastLiveOkAt: NOW.getTime() - 3_600_000,
				lastGoodPullAt: null,
				lastFailedAt: null,
				needsReauth: false,
				bankDate: d("2026-12-02"),
			},
			settings: { cushionCents: 10_000, sanityCapCents: 500_000, setAside: [], escrow: [] },
			entries: [],
			recurring: [],
			envelopes: [],
			moves: [],
			tagVocabulary: { envelopes: [], owners: [] },
			aliases: [],
			excluded: { envelopePlaceholderCells: 0, envelopeRecurringItems: 0 },
		},
		warnings: [],
	};
}

const row = (status: CompareRow["status"], extra: Partial<CompareRow> = {}): CompareRow => ({
	id: "x",
	name: "Thing",
	sheet: "$1.00",
	app: "$1.00",
	status,
	behind: [],
	...extra,
});

describe("parseSheetSnapshot", () => {
	it("accepts a well-formed export", () => {
		expect(parseSheetSnapshot(tinyExport()).schemaVersion).toBe(1);
	});

	it("names the path of what is wrong", () => {
		const bad = { ...tinyExport(), today: "2026-02-30" };
		expect(() => parseSheetSnapshot(bad)).toThrow(/today/);
	});

	it("refuses fractional cents and unknown fields (the schema is the contract)", () => {
		const frac = tinyExport();
		const withExtra = { ...frac, extra: 1 };
		expect(() => parseSheetSnapshot(withExtra)).toThrow(/extra|Unrecognized/);
		const money = { ...frac, sheet: { ...frac.sheet, checkingTodayCents: 12.5 } };
		expect(() => parseSheetSnapshot(money)).toThrow(/checkingTodayCents/);
	});

	it("refuses an entry for $0 and a wrong version", () => {
		const e = tinyExport();
		const zero = {
			...e,
			ledger: {
				...e.ledger,
				entries: [
					{
						id: "a",
						date: "2026-12-03",
						amountCents: 0,
						note: "",
						status: "posted",
						source: "typed",
						confirmed: false,
						amountChanged: false,
						owner: null,
						envelopeParts: [],
						mortgage: null,
					},
				],
			},
		};
		expect(() => parseSheetSnapshot(zero)).toThrow(/amountCents/);
		expect(() => parseSheetSnapshot({ ...e, schemaVersion: 2 })).toThrow(/schemaVersion/);
	});
});

describe("compareSheetToApp", () => {
	it("refuses to compare on another day than the export's", () => {
		expect(() => compareSheetToApp(tinyExport(), new Date("2026-12-04T15:00:00Z"))).toThrow(/2026-12-03/);
	});

	it("passes a plain balance and says N/A, never PASS, without a bank balance", () => {
		const passing = compareSheetToApp(tinyExport(), NOW);
		expect(passing.rows.find((r) => r.id === "checking")?.status).toBe("PASS");
		const e = tinyExport();
		const none = { ...e, ledger: { ...e.ledger, bank: { checkingPostedCents: null, asOf: null } } };
		const result = compareSheetToApp(none, NOW);
		for (const id of ["checking", "scariest-date", "scariest-amount", "verdict", "below-zero"]) {
			expect(result.rows.find((r) => r.id === id)?.status).toBe("N/A");
		}
		expect(compareExitCode(result)).toBe(1);
	});

	it("puts the export's own warnings first, and notes Zelle payments the app doesn't count", () => {
		const e = tinyExport();
		const withZelle: SheetSnapshot = {
			...e,
			warnings: ["Something could not be mapped"],
			sheet: {
				...e.sheet,
				needsNote: { count: 1, items: [{ id: "a", date: d("2026-12-01"), amountCents: -500, app: "Zelle" }] },
			},
		};
		const result = compareSheetToApp(withZelle, NOW);
		expect(result.warnings.at(0)).toBe("Something could not be mapped");
		expect(result.warnings.some((w) => /Zelle/.test(w))).toBe(true);
		expect(result.rows.find((r) => r.id === "needs-note-dashboard")?.sheet).toBe("0");
	});

	it("says what a failing money row is off by, in cents, and lists the day's lines", () => {
		const e = tinyExport();
		const off = { ...e, sheet: { ...e.sheet, checkingTodayCents: 100_250 } };
		const checking = compareSheetToApp(off, NOW).rows.find((r) => r.id === "checking");
		expect(checking?.status).toBe("FAIL");
		expect(checking?.diffCents).toBe(-250);
		expect(checking?.behind.at(0)).toMatch(/bank posted balance \$1,000\.00/);
	});

	it("ignores forecast days past the Sheet's last month tab", () => {
		const e = tinyExport();
		const later: SheetSnapshot = {
			...e,
			sheet: { ...e.sheet, timelineThrough: d("2026-12-05") },
			ledger: {
				...e.ledger,
				entries: [
					{
						id: "far",
						date: d("2026-12-20"),
						amountCents: -900_000,
						note: "A big bill",
						status: "planned",
						source: "typed",
						confirmed: false,
						amountChanged: false,
						owner: null,
						envelopeParts: [],
						mortgage: null,
					},
				],
			},
		};
		const rows = compareSheetToApp(later, NOW).rows;
		expect(rows.find((r) => r.id === "verdict")?.status).toBe("PASS");
		expect(rows.find((r) => r.id === "scariest-amount")?.status).toBe("PASS");
	});

	it("drops an envelope part the export doesn't define, and says so", () => {
		const e = tinyExport();
		const odd: SheetSnapshot = {
			...e,
			ledger: {
				...e.ledger,
				entries: [
					{
						id: "p",
						date: d("2026-12-02"),
						amountCents: -1_000,
						note: "Thing",
						status: "posted",
						source: "typed",
						confirmed: true,
						amountChanged: false,
						owner: null,
						envelopeParts: [{ key: "envelope_missing", cents: 1_000, how: "alias" }],
						mortgage: null,
					},
				],
			},
		};
		expect(compareSheetToApp(odd, NOW).warnings.join(" ")).toMatch(/envelope_missing/);
	});

	it("drops a move that names an unknown envelope, and says so", () => {
		const e = tinyExport();
		const odd: SheetSnapshot = {
			...e,
			ledger: {
				...e.ledger,
				moves: [
					{
						periodStart: d("2026-12-01"),
						from: "a",
						to: "b",
						cents: 500,
						by: "admin",
						madeOn: d("2026-12-02"),
					},
				],
			},
		};
		expect(compareSheetToApp(odd, NOW).warnings.join(" ")).toMatch(/move/i);
	});
});

describe("formatCompareTable and compareExitCode", () => {
	const result = (rows: CompareRow[], warnings: string[] = []): CompareResult => ({ rows, warnings });

	it("exits 0 only when every row passes", () => {
		expect(compareExitCode(result([row("PASS"), row("PASS")]))).toBe(0);
		expect(compareExitCode(result([row("PASS"), row("FAIL")]))).toBe(1);
		expect(compareExitCode(result([row("PASS"), row("N/A")]))).toBe(1);
		expect(compareExitCode(result([]))).toBe(1);
	});

	it("prints the warnings first, then a row each, with the parts behind a failing row only", () => {
		const text = formatCompareTable(
			result(
				[
					row("PASS", { name: "Good", behind: ["hidden"] }),
					row("FAIL", { name: "Bad", app: "$2.00", diffCents: 100, behind: ["entry a -$1.00"] }),
				],
				["unmapped thing"],
			),
		);
		const lines = text.split("\n");
		expect(lines.at(0)).toBe("Not mapped / worth knowing:");
		expect(lines.at(1)).toBe("  - unmapped thing");
		expect(text).toMatch(/Good\s+\$1\.00\s+\$1\.00\s+PASS/);
		expect(text).toMatch(/Bad\s+\$1\.00\s+\$2\.00\s+100\s+FAIL/);
		expect(text).toContain("    behind: entry a -$1.00");
		expect(text).not.toContain("hidden");
		expect(text).toContain("1 of 2 numbers match.");
	});

	it("lines the columns up", () => {
		const text = formatCompareTable(
			result([row("PASS", { name: "A longer name", sheet: "$10.00" }), row("PASS", { name: "Short" })]),
		);
		const lines = text.split("\n");
		const col = (line: string | undefined): number => (line ?? "").indexOf("$");
		expect(col(lines.at(2))).toBe(col(lines.at(3)));
		expect(lines.at(0)?.indexOf("Sheet")).toBe(col(lines.at(2)));
	});

	it("prints no warnings block when there are none", () => {
		expect(formatCompareTable(result([row("PASS")]))).not.toContain("Not mapped");
	});
});

describe("parseCompareArgs", () => {
	it("reads a path and an optional --now", () => {
		expect(parseCompareArgs(["x.json"])).toEqual({ ok: true, path: "x.json" });
		const r = parseCompareArgs(["x.json", "--now", "2026-12-03T15:00:00Z"]);
		expect(r).toEqual({ ok: true, path: "x.json", now: new Date("2026-12-03T15:00:00Z") });
		expect(parseCompareArgs(["--now", "2026-12-03T15:00:00Z", "x.json"]).ok).toBe(true);
	});

	it("explains what is wrong", () => {
		const problem = (argv: string[]): string => {
			const r = parseCompareArgs(argv);
			return r.ok ? "" : r.problem;
		};
		expect(problem([])).toMatch(/Usage/);
		expect(problem(["a.json", "b.json"])).toMatch(/One export/);
		expect(problem(["a.json", "--now"])).toMatch(/--now needs/);
		expect(problem(["a.json", "--now", "soon"])).toMatch(/isn't a moment/);
		expect(problem(["a.json", "--verbose"])).toMatch(/Unknown option --verbose/);
	});
});

describe("exportPathProblem", () => {
	it("allows a file outside every git worktree", () => {
		expect(exportPathProblem(null, false)).toBeUndefined();
	});

	it("allows .private/ only when git ignores it", () => {
		expect(exportPathProblem(".private/x.json", true)).toBeUndefined();
		expect(exportPathProblem(".private/x.json", false)).toMatch(/doesn't ignore/);
	});

	it("refuses any other place in a worktree, ignored or not", () => {
		expect(exportPathProblem("exports/x.json", true)).toMatch(/inside a git worktree/);
		expect(exportPathProblem("docs/x.json", false)).toMatch(/inside a git worktree/);
		expect(exportPathProblem("docs/.private/x.json", true)).toMatch(/inside a git worktree/);
	});
});

// ---------------------------------------------------------------------------------------------------------------
// Tying entries to recurring items, and the rest of the mapping (made-up numbers throughout)

type Entry = SheetSnapshot["ledger"]["entries"][number];
type Item = SheetSnapshot["ledger"]["recurring"][number];

const entryAt = (
	id: string,
	date: string,
	amountCents: number,
	note: string,
	status: Entry["status"] = "planned",
): Entry => ({
	id,
	date: d(date),
	amountCents,
	note,
	status,
	source: "typed",
	confirmed: false,
	amountChanged: false,
	owner: null,
	envelopeParts: [],
	mortgage: null,
});

const monthly = (
	id: string,
	name: string,
	amountCents: number,
	day: number,
	paycheck: Item["paycheck"] = null,
): Item => ({
	id,
	name,
	amountCents,
	kind: "FIXED",
	paycheck,
	setAside: false,
	schedule: { unit: "month", every: 1, start: d("2026-01-01"), end: null, shift: "none", day },
});

/** The tiny export with recurring items and entries; the Sheet's lowest balance is whatever the test says. */
function withLedger(
	items: Item[],
	entries: Entry[],
	lowestCents: number,
	extra: Partial<SheetSnapshot["sheet"]> = {},
): SheetSnapshot {
	const e = tinyExport();
	return {
		...e,
		sheet: { ...e.sheet, scariestDay: { date: d("2026-12-10"), cents: lowestCents }, ...extra },
		ledger: { ...e.ledger, recurring: items, entries },
	};
}

const scariest = (exp: SheetSnapshot): CompareRow => {
	const found = compareSheetToApp(exp, NOW).rows.find((r) => r.id === "scariest-amount");
	if (found === undefined) throw new RangeError("No scariest row");
	return found;
};

describe("entries stand for recurring items by name", () => {
	const crypt = [monthly("crypt", "Crypt insurance", -9_800, 10)];

	it("an entry on the item's day stands for it: the bill counts once", () => {
		const row = scariest(withLedger(crypt, [entryAt("a", "2026-12-10", -9_800, "Crypt insurance")], 90_200));
		expect(row.status).toBe("PASS");
		expect(row.app).toBe("$902.00");
	});

	it("an entry up to a week late still stands for it; a day more and the bill counts twice", () => {
		expect(
			scariest(withLedger(crypt, [entryAt("a", "2026-12-17", -9_800, "Crypt insurance")], 90_200)).app,
		).toBe("$902.00");
		const late = scariest(withLedger(crypt, [entryAt("a", "2026-12-18", -9_800, "Crypt insurance")], 90_200));
		expect(late.app).toBe("$804.00");
		expect(late.status).toBe("FAIL");
		expect(late.diffCents).toBe(-9_800);
	});

	it("an entry the day before the item's day doesn't stand for it", () => {
		expect(
			scariest(withLedger(crypt, [entryAt("a", "2026-12-09", -9_800, "Crypt insurance")], 90_200)).app,
		).toBe("$804.00");
	});

	it("an entry that doesn't name the item, or is money the other way, doesn't stand for it", () => {
		expect(scariest(withLedger(crypt, [entryAt("a", "2026-12-10", -9_800, "Insurance")], 90_200)).app).toBe(
			"$804.00",
		);
		expect(
			scariest(withLedger(crypt, [entryAt("a", "2026-12-10", 5_000, "Crypt insurance refund")], 90_200)).app,
		).toBe("$952.00");
	});

	it("the note's tags and case don't matter", () => {
		expect(
			scariest(withLedger(crypt, [entryAt("a", "2026-12-10", -9_800, "CRYPT  insurance #household")], 90_200))
				.app,
		).toBe("$902.00");
	});

	it("an item takes the longest name first: 'Mortgage set-aside' isn't taken by 'Mortgage'", () => {
		const items = [
			monthly("short", "Mortgage", -5_000, 10),
			monthly("long", "Mortgage set-aside", -72_500, 10),
		];
		const entries = [
			entryAt("a", "2026-12-10", -72_500, "Mortgage set-aside"),
			entryAt("b", "2026-12-10", -5_000, "Mortgage"),
		];
		const row = scariest(withLedger(items, entries, 22_500));
		expect(row.app).toBe("$225.00");
		expect(row.status).toBe("PASS");
	});

	it("two entries for one occurrence: the nearer one is the payday", () => {
		const items = [monthly("pay", "Gallery", 145_000, 10, "paycheck")];
		const entries = [
			entryAt("a", "2026-12-11", 145_000, "Gallery"),
			entryAt("b", "2026-12-10", 145_000, "Gallery"),
		];
		const exp = withLedger(items, entries, 100_000, {
			nextPayday: { date: d("2026-12-10"), cents: 145_000, checks: 1 },
		});
		const rows = compareSheetToApp(exp, NOW).rows;
		expect(rows.find((r) => r.id === "payday-date")?.status).toBe("PASS");
		expect(rows.find((r) => r.id === "payday-amount")?.status).toBe("PASS");
	});

	it("an item with an end date stops counting after it", () => {
		const ended: Item = {
			...monthly("old", "Old subscription", -5_000, 10),
			schedule: {
				unit: "month",
				every: 1,
				start: d("2026-01-01"),
				end: d("2026-12-01"),
				shift: "none",
				day: 10,
			},
		};
		expect(scariest(withLedger([ended], [], 100_000)).app).toBe("$1,000.00");
	});

	it("a weekly item lands on its weekday", () => {
		const weekly: Item = {
			...monthly("w", "Allowance", -1_000, 1),
			schedule: { unit: "week", every: 1, start: d("2026-01-04"), end: null, shift: "none", weekday: 0 },
		};
		// Sundays in December after the 3rd: the 6th, 13th, 20th, 27th.
		expect(scariest(withLedger([weekly], [], 96_000)).app).toBe("$960.00");
	});
});

describe("the Sheet's last day", () => {
	it("counts a bill on the last day itself, and nothing after it", () => {
		const e = tinyExport();
		const big = entryAt("big", "2026-12-05", -900_000, "Big bill");
		const lateBig = entryAt("late", "2026-12-06", -900_000, "Later bill");
		const through = {
			...e.sheet,
			timelineThrough: d("2026-12-05"),
			verdict: { tone: "tight" as const, belowZeroDays: 1 },
			scariestDay: { date: d("2026-12-05"), cents: -800_000 },
		};
		const exp: SheetSnapshot = { ...e, sheet: through, ledger: { ...e.ledger, entries: [big, lateBig] } };
		const rows = compareSheetToApp(exp, NOW).rows;
		expect(rows.find((r) => r.id === "scariest-amount")?.status).toBe("PASS");
		expect(rows.find((r) => r.id === "verdict")?.status).toBe("PASS");
	});

	it("a lock that ends after the Sheet's last day reads as no end date, like the Sheet", () => {
		const items = [monthly("pay", "Dividends", 310_000, 20, "mortgage paycheck")];
		const e = tinyExport();
		const exp: SheetSnapshot = {
			...e,
			sheet: {
				...e.sheet,
				timelineThrough: d("2026-12-15"),
				mortgage: { potCents: 0, escrowCents: null, locked: true, lockedUntil: null },
			},
			ledger: { ...e.ledger, recurring: items },
		};
		const rows = compareSheetToApp(exp, NOW).rows;
		expect(rows.find((r) => r.id === "mortgage-locked")?.status).toBe("PASS");
		expect(rows.find((r) => r.id === "mortgage-until")?.status).toBe("PASS");
		const inside = compareSheetToApp(
			{ ...exp, sheet: { ...exp.sheet, timelineThrough: d("2026-12-31") } },
			NOW,
		).rows;
		expect(inside.find((r) => r.id === "mortgage-until")?.app).toBe("Sun, Dec 20");
	});
});

describe("envelopes and the pot", () => {
	const groceries = {
		key: "g",
		label: "Groceries",
		tag: "groceries",
		weekly: [{ from: d("2026-11-24"), cents: 10_000 }],
	};

	it("an envelope that is over shows as a negative left amount", () => {
		const e = tinyExport();
		const spend: Entry = {
			...entryAt("s", "2026-12-02", -15_000, "Grocer", "posted"),
			envelopeParts: [{ key: "g", cents: 15_000, how: "tag" }],
		};
		const exp: SheetSnapshot = {
			...e,
			sheet: {
				...e.sheet,
				envelopes: [
					{
						key: "g",
						label: "Groceries",
						budgetCents: 10_000,
						spentCents: 15_000,
						movedCents: 0,
						leftCents: -5_000,
					},
				],
			},
			ledger: { ...e.ledger, envelopes: [groceries], entries: [spend] },
		};
		const row = compareSheetToApp(exp, NOW).rows.find((r) => r.id === "envelope-g");
		expect(row?.status).toBe("PASS");
		expect(row?.app).toBe("-$50.00");
		expect(row?.behind.join(" ")).toMatch(/Grocer/);
	});

	it("a failing pot row lists this month's pot entries only", () => {
		const e = tinyExport();
		const pot = (id: string, date: string): Entry => ({
			...entryAt(id, date, -72_500, "Mortgage set-aside", "posted"),
			mortgage: "set-aside",
		});
		const exp: SheetSnapshot = {
			...e,
			sheet: { ...e.sheet, mortgage: { potCents: 1, escrowCents: null, locked: true, lockedUntil: null } },
			ledger: { ...e.ledger, entries: [pot("nov", "2026-11-20"), pot("dec", "2026-12-02")] },
		};
		const row = compareSheetToApp(exp, NOW).rows.find((r) => r.id === "mortgage-pot");
		expect(row?.status).toBe("FAIL");
		expect(row?.app).toBe("$725.00");
		expect(row?.behind).toEqual(["2026-12-02 set-aside -$725.00"]);
	});
});
