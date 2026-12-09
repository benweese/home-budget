import {
	dashboardHome,
	type EntryStatus,
	formatDay,
	parseIsoDate,
	type DashboardSnapshot,
	type ForecastEntry,
} from "@home-budget/core";
import { beforeAll, describe, expect, test } from "vitest";
import {
	BRIEF_DAYS_AHEAD,
	BRIEF_MAX_CHARS,
	briefText,
	dueSoon,
	layout,
	loadBrief,
} from "../../src/discord/brief.ts";
import { dashboardView, envelopesView } from "../../src/discord/household.ts";
import { localBindings, seedApi, sql } from "../api/helpers.ts";
import { NOW, brokenDb } from "./support.ts";

seedApi();

const snapshot = (): Promise<DashboardSnapshot> => dashboardView(localBindings(), NOW);
const planned = (
	id: string,
	date: string,
	note: string,
	cents: number,
	status: EntryStatus = "planned",
): ForecastEntry => ({
	id,
	date: parseIsoDate(date),
	amountCents: cents,
	status,
	note,
	parts: [],
});

// The seeded Thursday, Dec 3 (10:00 household time); the Addams household.
const SEEDED = [
	"Good morning. Today is Thu, Dec 3.",
	"Checking today: $4,395.00. Updated today, 9:00 AM.",
	"Coming up (and overdue) through Sun, Dec 6:",
	"• Fri, Dec 4: Gomez's dividends $3,100.00 (paycheck)",
	"• Fri, Dec 4: Mortgage set-aside −$725.00",
	"• Sat, Dec 5: Thing's manicure −$35.00",
	"• Sun, Dec 6: Pugsley's allowance −$10.00",
].join("\n");

describe("the brief's words", () => {
	test("the seeded household's Thursday, exactly", async () => {
		expect(briefText(await snapshot(), await envelopesView(localBindings(), NOW), NOW)).toBe(SEEDED);
		expect(await loadBrief(localBindings(), NOW)).toBe(SEEDED);
	});

	test("the balance and the updated time are the dashboard's own", async () => {
		const snap = await snapshot();
		const home = dashboardHome(snap, NOW);
		expect(briefText(snap, undefined, NOW)).toContain(
			`Checking today: $${(home.numbers.checkingCents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}.`,
		);
	});

	test("the due list reaches today plus three days, not a fourth", async () => {
		const snap = await snapshot();
		const days = dueSoon(snap, dashboardHome(snap, NOW).today).map((d) => d.date);
		expect(BRIEF_DAYS_AHEAD).toBe(3);
		expect(days.at(-1)).toBe("2026-12-06");
		expect(days.every((d) => d <= "2026-12-06")).toBe(true);
		// The seed has money due on the 7th (the fourth day out): left out.
		const later = dueSoon(snap, parseIsoDate("2026-12-07")).map((d) => d.date);
		expect(later).toContain("2026-12-07");
		expect(briefText(snap, undefined, NOW)).not.toContain("Mon, Dec 7");
	});

	test("today itself is included, from the first line of today", async () => {
		const snap = await snapshot();
		const entry = planned("planned-today", "2026-12-03", "Water bill", -5000);
		const text = briefText(
			{ ...snap, ledger: { ...snap.ledger, entries: [...snap.ledger.entries, entry] } },
			undefined,
			NOW,
		);
		expect(text).toContain("• Thu, Dec 3: Water bill −$50.00");
	});

	test("a planned entry is due; a charged, pending or posted one is not, and nor is a planned one past the window", async () => {
		const snap = await snapshot();
		const entries = [
			planned("p1", "2026-12-05", "Plumber", -12000),
			planned("p2", "2026-12-05", "Card swipe", -1100, "charged"),
			planned("p3", "2026-12-05", "Waiting charge", -1200, "pending"),
			planned("p4", "2026-12-05", "Paid already", -1300, "posted"),
			planned("p5", "2026-12-07", "Next week job", -1400),
		];
		const text = briefText(
			{ ...snap, ledger: { ...snap.ledger, entries: [...snap.ledger.entries, ...entries] } },
			undefined,
			NOW,
		);
		expect(text).toContain("• Sat, Dec 5: Plumber −$120.00");
		for (const gone of ["Card swipe", "Waiting charge", "Paid already", "Next week job"])
			expect(text).not.toContain(gone);
	});

	test("a planned item whose day has passed is called overdue, with its own date, not passed off as today's", async () => {
		const snap = await snapshot();
		const late = planned("late", "2026-12-01", "Water bill", -5000);
		const lateIncome = planned("late2", "2026-11-30", "Side job", 7000);
		const text = briefText(
			{ ...snap, ledger: { ...snap.ledger, entries: [...snap.ledger.entries, late, lateIncome] } },
			undefined,
			NOW,
		);
		expect(text).toContain("• overdue: Water bill −$50.00 (was due Tue, Dec 1)");
		expect(text).toContain("• overdue: Side job $70.00 (was due Mon, Nov 30)");
		expect(text).not.toContain("Thu, Dec 3: Water bill");
		// A planned item due today is not overdue; one that is already posted or charged never shows.
		const today = planned("today", "2026-12-03", "Gas bill", -3000);
		const posted = planned("gone", "2026-12-01", "Paid bill", -1000, "posted");
		const charged = planned("gone2", "2026-12-01", "Swiped bill", -1000, "charged");
		const text2 = briefText(
			{ ...snap, ledger: { ...snap.ledger, entries: [...snap.ledger.entries, today, posted, charged] } },
			undefined,
			NOW,
		);
		expect(text2).toContain("• Thu, Dec 3: Gas bill −$30.00");
		expect(text2).not.toContain("overdue:");
		for (const gone of ["Paid bill", "Swiped bill"]) expect(text2).not.toContain(gone);
	});

	test("a name that is Discord formatting shows as written, never as a ping or a link", async () => {
		const snap = await snapshot();
		const entry = planned("loud", "2026-12-04", "@everyone [x](http://y)", -100);
		const text = briefText(
			{ ...snap, ledger: { ...snap.ledger, entries: [...snap.ledger.entries, entry] } },
			undefined,
			NOW,
		);
		expect(text).toContain("• Fri, Dec 4: \\@everyone \\[x\\]\\(http://y\\) −$1.00");
	});

	test("a recurring paycheck is marked, a recurring bill is not", async () => {
		const snap = await snapshot();
		const item = (id: string, name: string, cents: number, paycheck?: "paycheck") => ({
			id,
			name,
			amountCents: cents,
			...(paycheck === undefined ? {} : { paycheck }),
			schedule: {
				unit: "week" as const,
				every: 1,
				weekday: 4 as const,
				start: parseIsoDate("2026-11-01"),
				shift: "none" as const,
			},
		});
		const text = briefText(
			{
				...snap,
				ledger: {
					...snap.ledger,
					entries: [],
					recurring: [item("r1", "Weekly pay", 100, "paycheck"), item("r2", "Weekly bill", -100)],
				},
			},
			undefined,
			NOW,
		);
		expect(text).toContain("• Thu, Dec 3: Weekly pay $1.00 (paycheck)");
		expect(text).toMatch(/^• Thu, Dec 3: Weekly bill −\$1\.00$/m);
	});

	test("nothing due and nothing wrong: the balance line alone, with the greeting", async () => {
		const snap = await snapshot();
		const quiet = {
			...snap,
			ledger: {
				...snap.ledger,
				recurring: [],
				entries: snap.ledger.entries.filter((e) => e.status === "posted"),
			},
		};
		const lines = briefText(quiet, undefined, NOW).split("\n");
		expect(lines).toHaveLength(2);
		expect(lines.at(1)).toMatch(/^Checking today: \$[\d,.]+\. Updated today, 9:00 AM\.$/);
	});
});

describe("the warnings", () => {
	test("no stale line while the numbers are fresh; the Partner page's own words when they are not", async () => {
		const snap = await snapshot();
		expect(briefText(snap, undefined, NOW)).not.toContain("out of date");
		const later = new Date("2026-12-07T13:00:00Z");
		const text = briefText(snap, undefined, later);
		expect(text).toContain("\nNumbers may be out of date — ask Gomez.\n");
		expect(text).toContain("Updated Thu, Dec 3, 9:00 AM.");
	});

	test("a forecast that dips under the cushion says so, with core's sentence and the lowest day", async () => {
		const snap = await snapshot();
		const lowest = dashboardHome(snap, NOW).numbers.scariest;
		const cushion = lowest.cents + 1;
		const text = briefText({ ...snap, cushionCents: cushion }, undefined, NOW);
		const home = dashboardHome({ ...snap, cushionCents: cushion }, NOW);
		expect(home.verdict.underCushionDays).toBeGreaterThan(0);
		expect(text).toContain(`Heads up: ${home.verdict.reason} Lowest is`);
		expect(text).toContain(` on ${formatDay(lowest.date)}.`);
	});

	test("a cushion exactly at the lowest day is not a dip (under means strictly under)", async () => {
		const snap = await snapshot();
		const lowest = dashboardHome(snap, NOW).numbers.scariest.cents;
		expect(briefText({ ...snap, cushionCents: lowest }, undefined, NOW)).not.toContain("Heads up");
	});

	test("a forecast below zero says so in core's words and does not repeat the lowest day", async () => {
		const snap = await snapshot();
		const entry = planned("big", "2026-12-05", "Roof", -900_000);
		const bad = { ...snap, ledger: { ...snap.ledger, entries: [...snap.ledger.entries, entry] } };
		const home = dashboardHome(bad, NOW);
		expect(home.verdict.belowZeroDays).toBeGreaterThan(0);
		const line = briefText(bad, undefined, NOW)
			.split("\n")
			.find((l) => l.startsWith("Heads up"));
		expect(line).toBe(`Heads up: ${home.verdict.reason}`);
	});

	test("with nothing to judge (no paycheck set up) the cushion is not mentioned", async () => {
		const snap = await snapshot();
		const none = {
			...snap,
			cushionCents: 99_000_000,
			ledger: { ...snap.ledger, recurring: snap.ledger.recurring.filter((r) => r.paycheck === undefined) },
		};
		const home = dashboardHome(none, NOW);
		expect(home.verdict.noVerdict).toBe("no-paycheck");
		expect(home.verdict.underCushionDays).toBeGreaterThan(0);
		expect(briefText(none, undefined, NOW)).not.toContain("Heads up");
	});
});

describe("trimming", () => {
	test("layout drops rows from the longest list first and says how many", () => {
		const row = (c: string, n: number): string => `${c}${String(n)}`.padEnd(20, c);
		const sections = [
			{ title: "A:", rows: [1, 2, 3, 4, 5, 6].map((n) => row("a", n)) },
			{ title: "B:", rows: [1, 2].map((n) => row("b", n)) },
		];
		const whole = layout(["head"], sections, 1000);
		expect(whole.split("\n")).toHaveLength(1 + 1 + 6 + 1 + 2);
		// Exactly the limit fits whole; one under it does not.
		expect(layout(["head"], sections, whole.length)).toBe(whole);
		const text = layout(["head"], sections, whole.length - 1);
		expect(text.length).toBeLessThan(whole.length);
		const lines = text.split("\n");
		expect(lines.slice(0, 2)).toEqual(["head", "A:"]);
		// B is whole and in place; A lost its last rows and says how many.
		expect(lines.slice(-3)).toEqual(["B:", row("b", 1), row("b", 2)]);
		const note = lines.find((l) => l.startsWith("…and "));
		expect(note).toMatch(/^…and [1-5] more$/);
		expect(lines.indexOf(row("a", 1))).toBe(2);
	});

	test("the later section loses a row first on a tie", () => {
		const row = (c: string, n: number): string => `${c}${String(n)}`.padEnd(30, c);
		const sections = [
			{ title: "A:", rows: [row("a", 1), row("a", 2), row("a", 3)] },
			{ title: "B:", rows: [row("b", 1), row("b", 2), row("b", 3)] },
		];
		const whole = layout(["h"], sections, 1000);
		const text = layout(["h"], sections, whole.length - 1);
		expect(text).toContain(row("a", 3));
		expect(text).not.toContain(row("b", 3));
		expect(text).toMatch(/\n…and 1 more$/);
	});

	test("the last-resort cut never splits a character made of two halves (an emoji)", () => {
		const cut = layout(["😀".repeat(30)], [], 10);
		expect(cut).toBe(`${"😀".repeat(4)}…`);
		expect(cut.length).toBeLessThanOrEqual(10);
		expect(layout(["a" + "😀".repeat(30)], [], 10)).toBe(`a${"😀".repeat(4)}…`);
		expect(layout(["😀".repeat(30)], [], 1)).toBe("…");
	});

	test("a section with no rows is left out; the head always stays; a head alone too long is cut", () => {
		expect(layout(["h"], [{ title: "A:", rows: [] }], 10)).toBe("h");
		expect(layout(["x".repeat(30)], [{ title: "A:", rows: ["a"] }], 10)).toBe(`${"x".repeat(9)}…`);
		expect(layout(["h"], [{ title: "A:", rows: ["a1"] }], 1000)).toBe("h\nA:\na1");
	});

	test("a household with a hundred things due still fits one message, with the head and the count", async () => {
		const snap = await snapshot();
		const entries = Array.from({ length: 100 }, (_, i) =>
			planned(
				`many-${String(i)}`,
				"2026-12-05",
				`Subscription number ${String(i)} with a longish name`,
				-(i + 1),
			),
		);
		const text = briefText(
			{ ...snap, ledger: { ...snap.ledger, entries: [...snap.ledger.entries, ...entries] } },
			undefined,
			NOW,
		);
		expect(text.length).toBeLessThanOrEqual(BRIEF_MAX_CHARS);
		expect(BRIEF_MAX_CHARS).toBe(1800);
		expect(text).toMatch(/\n…and \d+ more$/);
		expect(text.startsWith("Good morning. Today is Thu, Dec 3.\nChecking today:")).toBe(true);
	});
});

describe("envelopes and funds, from the Envelopes page's own rows", () => {
	test("an envelope over its amount and a fund that owes checking are listed; private ones are masked", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('b-1', '2026-12-02', -40000, 'charged', 'typed', 0, 'Big shop #groceries', 'morticia', 'morticia', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z'),
			        ('b-2', '2026-12-02', -4000, 'charged', 'typed', 0, 'Gift #festergift', 'morticia', 'morticia', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		);
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) SELECT 'b-1', 0, id, 40000 FROM envelopes WHERE tag = 'groceries'`,
		);
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) SELECT 'b-2', 0, id, 4000 FROM envelopes WHERE kind = 'fund'`,
		);
		const text = (await loadBrief(localBindings(), NOW)) ?? "";
		const lines = text.split("\n");
		expect(lines).toContain("Envelopes over their amount:");
		expect(lines.find((l) => l.startsWith("• Groceries"))).toMatch(/over its amount/);
		expect(lines).toContain("Funds that owe checking:");
		expect(lines).toContain(
			"• Uncle Fester's gift: Started with $250.00, $210.00 left, Owed to checking −$40.00.",
		);
	});

	test("another person's private envelope is left out of the brief, never named, never counted", async () => {
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('hush', 'Secret stash', 'hush', 'budget', 'custom', '2026-12-01', '2026-12-31', 5000, 1, 0, 'gomez', '2026-12-01T00:00:00Z')`,
		);
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('b-3', '2026-12-02', -9000, 'charged', 'typed', 0, 'Surprise #hush', 'gomez', 'gomez', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		);
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('b-3', 0, 'hush', 9000)`,
		);
		const text = (await loadBrief(localBindings(), NOW)) ?? "";
		expect(text).not.toContain("Private");
		for (const secret of ["Secret stash", "hush", "Surprise"]) expect(text).not.toContain(secret);
	});

	test("a fund that is square, or one checking is ahead on, is not listed as owing", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('b-4', '2026-12-02', 4000, 'charged', 'typed', 0, 'Payback #festergift', 'morticia', 'morticia', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z'),
			        ('b-5', '2026-12-02', 1000, 'charged', 'typed', 0, 'More back #festergift', 'morticia', 'morticia', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		);
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) SELECT 'b-4', 0, id, 4000 FROM envelopes WHERE kind = 'fund'`,
		);
		const square = (await loadBrief(localBindings(), NOW)) ?? "";
		expect(square).not.toContain("Funds that owe checking");
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) SELECT 'b-5', 0, id, 1000 FROM envelopes WHERE kind = 'fund'`,
		);
		expect((await loadBrief(localBindings(), NOW)) ?? "").not.toContain("Funds that owe checking");
	});
});

describe("what is due soon never shows a private envelope or a private line", () => {
	const entry = (id: string, date: string, note: string, cents: number, privateBy?: string): string =>
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, private_by, created_at, updated_at)
		 VALUES ('${id}', '${date}', ${String(cents)}, 'planned', 'typed', 0, '${note}', 'gomez', 'gomez', ${privateBy === undefined ? "NULL" : `'${privateBy}'`}, '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`;
	const part = (id: string, envelope: string, cents: number): string =>
		`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('${id}', 0, '${envelope}', ${String(cents)})`;
	const LEAKS = [
		"Private",
		"private",
		"Hush gift",
		"Late hush",
		"Secret errand",
		"#stash",
		"417.23",
		"205.55",
		"91.19",
	];

	beforeAll(async () => {
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('stash', 'Secret hoard', 'stash', 'budget', 'custom', '2026-12-01', '2026-12-31', 50000, 1, 0, 'gomez', '2026-12-01T00:00:00Z')`,
		);
		// The control: a normal planned bill, due in the window, that must still show.
		await sql(entry("plain", "2026-12-04", "Plumber", -12000));
	});

	const brief = async (): Promise<string> => (await loadBrief(localBindings(), NOW)) ?? "";

	test("a planned entry in another person's private envelope, due in the window, is left out (the control still shows)", async () => {
		await sql(entry("hush-soon", "2026-12-05", "Hush gift #stash", -41723));
		await sql(part("hush-soon", "stash", 41723));
		const text = await brief();
		expect(text).toContain("• Fri, Dec 4: Plumber −$120.00");
		for (const leak of LEAKS) expect(text).not.toContain(leak);
	});

	test("one past due is left out too, and is not called overdue", async () => {
		await sql(entry("hush-late", "2026-12-01", "Late hush #stash", -20555));
		await sql(part("hush-late", "stash", 20555));
		const text = await brief();
		expect(text).toContain("• Fri, Dec 4: Plumber −$120.00");
		expect(text).not.toContain("• overdue:");
		for (const leak of LEAKS) expect(text).not.toContain(leak);
	});

	test("an entry someone privately ticked is left out, whatever envelope it is in", async () => {
		await sql(entry("ticked", "2026-12-05", "Secret errand", -9119, "gomez"));
		await sql(entry("ticked-late", "2026-12-01", "Secret errand", -9119, "gomez"));
		const text = await brief();
		expect(text).toContain("• Fri, Dec 4: Plumber −$120.00");
		for (const leak of LEAKS) expect(text).not.toContain(leak);
	});

	test("a private line split across a private and an ordinary envelope is left out whole", async () => {
		await sql(entry("split", "2026-12-05", "Hush gift #stash", -41723));
		await sql(part("split", "stash", 20000));
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) SELECT 'split', 1, id, 21723 FROM envelopes WHERE tag = 'groceries'`,
		);
		const text = await brief();
		for (const leak of LEAKS) expect(text).not.toContain(leak);
	});

	test("an ordinary envelope's planned entry is still listed, so only private lines go", async () => {
		await sql(entry("groc", "2026-12-05", "Weekly shop #groceries", -8800));
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) SELECT 'groc', 0, id, 8800 FROM envelopes WHERE tag = 'groceries'`,
		);
		expect(await brief()).toContain("• Sat, Dec 5: Weekly shop \\#groceries −$88.00");
	});

	test("the snapshot's own masks decide it: a private envelope id, and either private marker on a note, drop the line", async () => {
		const snap = await snapshot();
		const today = dashboardHome(snap, NOW).today;
		const hidden = snap.ledger.envelopes.find((e) => e.private);
		expect(hidden?.id).toMatch(/^private-\d+$/);
		const withEntry = (e: ForecastEntry): readonly string[] =>
			dueSoon({ ...snap, ledger: { ...snap.ledger, recurring: [], entries: [e] } }, today).map((d) => d.name);
		const base = planned("x", "2026-12-04", "Anything", -700);
		expect(withEntry(base)).toEqual(["Anything"]);
		expect(withEntry({ ...base, parts: [{ envelopeId: hidden?.id ?? "", cents: 700 }] })).toEqual([]);
		expect(withEntry({ ...base, note: "Private transaction" })).toEqual([]);
		expect(withEntry({ ...base, note: "Gift #private:7" })).toEqual([]);
		expect(withEntry({ ...base, note: "Gift #PRIVATE" })).toEqual([]);
		expect(withEntry({ ...base, note: "#private" })).toEqual([]);
		expect(withEntry({ ...base, note: "Gift #privateer" })).toEqual(["Gift #privateer"]);
	});

	test("the recurring items carry no envelope, so none can point at a private one", async () => {
		const snap = await snapshot();
		for (const item of snap.ledger.recurring) expect(Object.keys(item)).not.toContain("envelopeId");
	});
});

describe("when the numbers can't be read", () => {
	test("no brief at all when the bank hasn't reported checking, or the database fails; the funds alone failing only leaves them out", async () => {
		expect(await loadBrief({ ...localBindings(), ...brokenDb("boom") }, NOW)).toBeUndefined();
		await sql(`UPDATE accounts SET balance_cents = NULL WHERE role = 'checking'`);
		expect(await loadBrief(localBindings(), NOW)).toBeUndefined();
	});

	test("the Envelopes page failing alone only leaves the funds out", async () => {
		const views = {
			dashboard: dashboardView,
			envelopes: (): never => {
				throw new Error("boom");
			},
		};
		await sql(`UPDATE accounts SET balance_cents = 439500 WHERE role = 'checking'`);
		const text = await loadBrief(localBindings(), NOW, views);
		expect(text).toMatch(/^Good morning\. Today is Thu, Dec 3\.\nChecking today: \$[\d,.]+\. /);
		expect(text).not.toContain("Funds that owe checking");
	});
});
