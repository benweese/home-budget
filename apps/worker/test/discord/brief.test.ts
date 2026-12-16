import {
	dashboardHome,
	factsAnswer,
	PRIVATE_DESCRIPTION,
	runBobTool,
	type Envelope,
	type EntryStatus,
	formatDay,
	parseIsoDate,
	type DashboardSnapshot,
	type ForecastEntry,
	weekAhead,
} from "@home-budget/core";
import { beforeAll, describe, expect, test } from "vitest";
import {
	BRIEF_DAYS_AHEAD,
	BRIEF_MAX_CHARS,
	briefText,
	type DueLine,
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
	"Week ahead: 3 bills due this week, $770.00 in all; lowest balance is $4,395.00 on Thu, Dec 3, above the $500.00 cushion.",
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

describe("the week ahead line", () => {
	const weekLine = (text: string): string | undefined =>
		text.split("\n").find((l) => l.startsWith("Week ahead:"));
	const withEntries = async (entries: ForecastEntry[]): Promise<DashboardSnapshot> => {
		const snap = await snapshot();
		return { ...snap, ledger: { ...snap.ledger, entries: [...snap.ledger.entries, ...entries] } };
	};

	test("is core's own sentence, one line after the balance and before the due list", async () => {
		const snap = await snapshot();
		const lines = briefText(snap, undefined, NOW).split("\n");
		const at = lines.findIndex((l) => l.startsWith("Week ahead:"));
		expect(at).toBe(2);
		expect(lines.at(at + 1)).toMatch(/^Coming up/);
		expect(lines.at(at)).toBe(`Week ahead: ${weekAhead(snap, NOW).sentence}`);
	});

	test("reaches a full week, past the due list's four days: a bill on the 9th counts, one on the 10th does not", async () => {
		const text = briefText(
			await withEntries([
				planned("w1", "2026-12-09", "Last day job", -10_000),
				planned("w2", "2026-12-10", "Day eight job", -20_000),
			]),
			undefined,
			NOW,
		);
		expect(weekLine(text)).toContain("4 bills due this week, $870.00 in all");
		// The due list stops at the sixth, so neither bill is named there.
		expect(text).not.toContain("Last day job");
	});

	test("says when the week dips under the cushion, with the day", async () => {
		const text = briefText(
			await withEntries([planned("big", "2026-12-05", "Big bill", -640_000)]),
			undefined,
			NOW,
		);
		expect(weekLine(text)).toContain("under the $500.00 cushion");
	});

	test("never names a private bill: its amount counts, no name, key or id text is anywhere in the brief or Bob's facts", async () => {
		const snap = await snapshot();
		const hush: Envelope = {
			id: "env-zq9",
			name: "Hush fund",
			tag: "hushfund",
			kind: "budget",
			cadence: { kind: "weekly", amounts: [{ from: parseIsoDate("2026-11-24"), cents: 1_000 }] },
			private: true,
			createdBy: "gomez",
			builtIn: false,
		};
		const secrets = [
			// In a private envelope, by an id and a note nobody should read.
			{
				...planned("id-zq9-a", "2026-12-05", "Hush clinic fee", -12_300),
				parts: [{ envelopeId: "env-zq9", cents: -12_300 }],
			},
			// Ticked Private by someone: the note is the whole Private description.
			planned("id-zq9-b", "2026-12-06", PRIVATE_DESCRIPTION, -4_500),
			// A note that still carries the hidden tag.
			planned("id-zq9-c", "2026-12-07", "Hush dentist #private", -600),
		];
		const hidden: DashboardSnapshot = {
			...snap,
			ledger: {
				...snap.ledger,
				envelopes: [...snap.ledger.envelopes, hush],
				entries: [...snap.ledger.entries, ...secrets],
			},
		};
		const text = briefText(hidden, undefined, NOW);
		// Their amounts count (3 seeded bills, $770.00, and these three: $174.00).
		expect(weekLine(text)).toContain("6 bills due this week, $944.00 in all");
		// The Bob tool's facts: the asker is the Discord household, a Member.
		const household = { id: "discord-household", name: "Household", role: "member" as const };
		const result = runBobTool({ tool: "week_ahead" }, { partner: hidden }, NOW, household);
		if (!result.ok) throw new Error(result.reason);
		const facts = JSON.stringify(result.facts);
		const spoken = factsAnswer(result.facts).text;
		expect(spoken).toContain("A private bill, \u2212$123.00");
		for (const where of [text, facts, spoken]) {
			for (const secret of [
				"Hush",
				"clinic",
				"dentist",
				"fee",
				"id-zq9",
				"zq9",
				"env-",
				"#private",
				PRIVATE_DESCRIPTION,
			]) {
				expect(where.toLowerCase()).not.toContain(secret.toLowerCase());
			}
		}
	});

	test("a stale-balance warning still comes first, ahead of the week line", async () => {
		const later = new Date("2026-12-07T13:00:00Z");
		const lines = briefText(await snapshot(), undefined, later).split("\n");
		const stale = lines.findIndex((l) => l.includes("out of date"));
		const week = lines.findIndex((l) => l.startsWith("Week ahead:"));
		expect(stale).toBe(2);
		expect(week).toBe(3);
	});

	test("counts the line once against the length: one character short drops one row, not more", async () => {
		const snap = await snapshot();
		const full = briefText(snap, undefined, NOW);
		const rowsOf = (t: string): number => t.split("\n").filter((l) => l.startsWith("• ")).length;
		const trimmed = briefText(snap, undefined, NOW, full.length - 1);
		expect(rowsOf(full) - rowsOf(trimmed)).toBe(1);
		expect(trimmed.length).toBeLessThanOrEqual(full.length - 1);
		expect(weekLine(trimmed)).toBe(weekLine(full));
		expect(trimmed.split("\n").slice(0, 3)).toEqual(full.split("\n").slice(0, 3));
	});

	test("an overdue bill rolled into today counts in today's week and is worded the same as any bill", async () => {
		const text = briefText(
			await withEntries([planned("late", "2026-12-01", "Late fee", -2_500)]),
			undefined,
			NOW,
		);
		// It lands today, the one bill of the day: 4 bills, one on today's date.
		expect(weekLine(text)).toContain("4 bills due this week, $795.00 in all");
		expect(text).toContain("• overdue: Late fee −$25.00 (was due Tue, Dec 1)");
	});

	test("is left out when no bill is due in the week", async () => {
		const snap = await snapshot();
		const quiet = {
			...snap,
			ledger: {
				...snap.ledger,
				recurring: [],
				entries: snap.ledger.entries.filter((e) => e.status === "posted"),
			},
		};
		expect(weekLine(briefText(quiet, undefined, NOW))).toBeUndefined();
	});

	test("stays in one message with a hundred bills: the head, line included, is never trimmed", async () => {
		const entries = Array.from({ length: 100 }, (_, i) =>
			planned(`wk-${String(i)}`, "2026-12-05", `Sub ${String(i)}`, -(i + 1)),
		);
		const text = briefText(await withEntries(entries), undefined, NOW);
		expect(text.length).toBeLessThanOrEqual(BRIEF_MAX_CHARS);
		expect(weekLine(text)).toContain("103 bills due this week");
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

	test("another person's private envelope over its amount is listed as 'Private' with its amounts, never its name", async () => {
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
		const over = text.split("\n").filter((l) => l.startsWith("• Private"));
		expect(over).toHaveLength(1);
		expect(over).toEqual(["• Private: −$40.00 left (over its amount, of $50.00)"]);
		for (const secret of ["Secret stash", "hush", "Surprise", "private-", "#private"]) {
			expect(text).not.toContain(secret);
		}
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

describe("a private line stays in the due list with its amount and no name", () => {
	const entry = (id: string, date: string, note: string, cents: number, privateBy?: string): string =>
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, private_by, created_at, updated_at)
		 VALUES ('${id}', '${date}', ${String(cents)}, 'planned', 'typed', 0, '${note}', 'gomez', 'gomez', ${privateBy === undefined ? "NULL" : `'${privateBy}'`}, '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`;
	const part = (id: string, envelope: string, cents: number): string =>
		`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('${id}', 0, '${envelope}', ${String(cents)})`;
	const LEAKS = [
		"Private",
		"private transaction",
		"Hush gift",
		"Late hush",
		"Secret errand",
		"Secret hoard",
		"#stash",
		"(paycheck) (was",
	];
	const REDACTED = "a private bill";
	// Only the due list's rows (the lines that start with a bullet).
	const rows = (text: string): string[] => text.split("\n").filter((l) => l.startsWith("• "));
	const redactedRows = (text: string): string[] => rows(text).filter((l) => l.includes(REDACTED));
	// The "Coming up" section alone (a private envelope over its amount may show as "Private" in the next one, with amounts).
	const dueSection = (text: string): string =>
		text.slice(
			text.indexOf("Coming up"),
			text.includes("Envelopes over their amount") ? text.indexOf("Envelopes over their amount") : undefined,
		);
	const noLeaks = (text: string): void => {
		// The words "a private bill" are the redaction itself; nothing else may say Private (the app's own word) or carry a name.
		const due = dueSection(text);
		for (const leak of LEAKS) expect(due).not.toContain(leak);
		expect(due.replaceAll(REDACTED, "")).not.toMatch(/private/i);
		for (const leak of LEAKS.filter((l) => l !== "Private")) expect(text).not.toContain(leak);
	};

	beforeAll(async () => {
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('stash', 'Secret hoard', 'stash', 'budget', 'custom', '2026-12-01', '2026-12-31', 50000, 1, 0, 'gomez', '2026-12-01T00:00:00Z')`,
		);
		// The control: a normal planned bill, due in the window, that must still show.
		await sql(entry("plain", "2026-12-04", "Plumber", -12000));
	});

	const brief = async (): Promise<string> => (await loadBrief(localBindings(), NOW)) ?? "";

	test("a planned entry in another person's private envelope, due in the window, reads as a private bill on its own day (the control shows normally)", async () => {
		await sql(entry("hush-soon", "2026-12-05", "Hush gift #stash", -41723));
		await sql(part("hush-soon", "stash", 41723));
		const text = await brief();
		const list = rows(text);
		expect(list).toContain("• Fri, Dec 4: Plumber −$120.00");
		const mine = "• Sat, Dec 5: a private bill −$417.23";
		expect(redactedRows(text)).toEqual([mine]);
		// In the forecast's own order: on Saturday's lines, before Sunday's.
		const at = list.indexOf(mine);
		expect(list.at(at - 1)).toMatch(/^• (Fri, Dec 4|Sat, Dec 5):/);
		expect(list.at(at + 1)).toBe("• Sun, Dec 6: Pugsley's allowance −$10.00");
		noLeaks(text);
	});

	test("one past due reads as an overdue private bill with the day it was due, at the top of the list", async () => {
		await sql(entry("hush-late", "2026-12-01", "Late hush #stash", -20555));
		await sql(part("hush-late", "stash", 20555));
		const text = await brief();
		expect(rows(text).at(0)).toBe("• overdue: a private bill −$205.55 (was due Tue, Dec 1)");
		expect(rows(text)).toContain("• Fri, Dec 4: Plumber −$120.00");
		noLeaks(text);
	});

	test("an entry someone privately ticked is redacted too, in the window and past due, whatever envelope it is in", async () => {
		await sql(entry("ticked", "2026-12-05", "Secret errand", -9119, "gomez"));
		await sql(entry("ticked-late", "2026-12-01", "Secret errand", -9119, "gomez"));
		const text = await brief();
		expect(redactedRows(text)).toContain("• Sat, Dec 5: a private bill −$91.19");
		expect(redactedRows(text)).toContain("• overdue: a private bill −$91.19 (was due Tue, Dec 1)");
		// With the earlier tests' two (a part in a private envelope), every private line has its own row.
		expect(redactedRows(text)).toHaveLength(4);
		expect(rows(text)).toContain("• Fri, Dec 4: Plumber −$120.00");
		noLeaks(text);
	});

	test("a private line split across a private and an ordinary envelope is one redacted line, whole", async () => {
		const before = redactedRows(await brief()).length;
		await sql(entry("split", "2026-12-05", "Hush gift #stash", -41723));
		await sql(part("split", "stash", 20000));
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) SELECT 'split', 1, id, 21723 FROM envelopes WHERE tag = 'groceries'`,
		);
		const text = await brief();
		expect(redactedRows(text)).toHaveLength(before + 1);
		noLeaks(text);
	});

	test("an ordinary envelope's planned entry is still listed with its name and amount, so only private lines are redacted", async () => {
		await sql(entry("groc", "2026-12-05", "Weekly shop #groceries", -8800));
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) SELECT 'groc', 0, id, 8800 FROM envelopes WHERE tag = 'groceries'`,
		);
		const text = await brief();
		expect(rows(text)).toContain("• Sat, Dec 5: Weekly shop \\#groceries −$88.00");
		expect(rows(text)).toContain("• Sat, Dec 5: Thing's manicure −$35.00");
		expect(rows(text)).toContain("• Fri, Dec 4: Gomez's dividends $3,100.00 (paycheck)");
	});

	describe("the snapshot's own masks decide it (pure)", () => {
		const withEntry = async (e: ForecastEntry, recurring = false): Promise<readonly DueLine[]> => {
			const snap = await snapshot();
			const today = dashboardHome(snap, NOW).today;
			const own = recurring ? snap.ledger.recurring : [];
			return dueSoon({ ...snap, ledger: { ...snap.ledger, recurring: own, entries: [e] } }, today);
		};
		const base = planned("x", "2026-12-04", "Anything", -700);

		test("an ordinary entry is named; a private envelope id, and either private marker on a note, redact it", async () => {
			const snap = await snapshot();
			const hidden = snap.ledger.envelopes.find((e) => e.private);
			expect(hidden?.id).toMatch(/^private-\d+$/);
			const open = await withEntry(base);
			expect(open).toEqual([{ date: "2026-12-04", name: "Anything", amountCents: -700, paycheck: false }]);
			const gone: readonly DueLine[] = [
				{ date: parseIsoDate("2026-12-04"), amountCents: -700, redacted: true },
			];
			expect(await withEntry({ ...base, parts: [{ envelopeId: hidden?.id ?? "", cents: 700 }] })).toEqual(
				gone,
			);
			expect(await withEntry({ ...base, note: "Private transaction" })).toEqual(gone);
			expect(await withEntry({ ...base, note: "Gift #private:7" })).toEqual(gone);
			expect(await withEntry({ ...base, note: "Gift #PRIVATE" })).toEqual(gone);
			expect(await withEntry({ ...base, note: "#private" })).toEqual(gone);
			const near = await withEntry({ ...base, note: "Gift #privateer" });
			expect(near.map((d) => (d.redacted === true ? undefined : d.name))).toEqual(["Gift #privateer"]);
		});

		test("a redacted line carries its amount and day, but no name, note, tag, id or paycheck mark, not even as a key, and keeps its past-due day", async () => {
			const snap = await snapshot();
			const hidden = snap.ledger.envelopes.find((e) => e.private);
			const secret: ForecastEntry = {
				...planned("y", "2026-12-04", "Gift #stash:3", -88101),
				parts: [{ envelopeId: hidden?.id ?? "", cents: 88101 }],
			};
			const [line, ...rest] = await withEntry(secret);
			expect(rest).toEqual([]);
			expect(Object.keys(line ?? {}).sort()).toEqual(["amountCents", "date", "redacted"]);
			expect(line).toEqual({ date: "2026-12-04", amountCents: -88101, redacted: true });
			expect(JSON.stringify(line)).not.toMatch(/Gift|stash|paycheck|name|note|private-|"y"/);
			const [late] = await withEntry({ ...secret, date: parseIsoDate("2026-12-01") });
			expect(late).toEqual({ date: "2026-12-03", amountCents: -88101, wasDue: "2026-12-01", redacted: true });
			expect(Object.keys(late ?? {}).sort()).toEqual(["amountCents", "date", "redacted", "wasDue"]);
		});

		test("money coming in on a private line is worded as private money in, not a bill, with no paycheck marker", async () => {
			const snap = await snapshot();
			const pay = snap.ledger.recurring.find((r) => r.paycheck !== undefined);
			const link = { itemId: pay?.id ?? "", scheduled: parseIsoDate("2026-12-04") };
			const open = await withEntry(
				{ ...planned("z", "2026-12-04", "Dividends", 310000), recurring: link },
				true,
			);
			// The control: the same link on an ordinary note does show the marker.
			expect(open.some((d) => d.redacted !== true && d.paycheck && d.name === "Dividends")).toBe(true);
			const text = briefText(
				{
					...snap,
					ledger: {
						...snap.ledger,
						entries: [{ ...planned("z", "2026-12-04", "Private transaction", 310000), recurring: link }],
					},
				},
				undefined,
				NOW,
			);
			expect(rows(text)).toContain("• Fri, Dec 4: private money in $3,100.00");
			expect(
				rows(text)
					.filter((l) => l.includes("private money in"))
					.join(""),
			).not.toContain("paycheck");
		});

		test("a charged, pending or posted private line is not due at all, so it is not redacted into the list either", async () => {
			for (const status of ["charged", "pending", "posted"] as const)
				expect(await withEntry(planned("s", "2026-12-04", "Private transaction", -700, status))).toEqual([]);
		});
	});

	test("the recurring items carry no envelope, so none can point at a private one", async () => {
		const snap = await snapshot();
		for (const item of snap.ledger.recurring) expect(Object.keys(item)).not.toContain("envelopeId");
	});

	test("a hundred private bills still fit one message: redacted rows are trimmed with the count, nothing leaks, the head stays", async () => {
		const snap = await snapshot();
		const entries = Array.from({ length: 100 }, (_, i) =>
			planned(`hid-${String(i)}`, "2026-12-05", "Private transaction", -(i + 1) * 100),
		);
		const text = briefText(
			{ ...snap, ledger: { ...snap.ledger, entries: [...snap.ledger.entries, ...entries] } },
			undefined,
			NOW,
		);
		expect(text.length).toBeLessThanOrEqual(BRIEF_MAX_CHARS);
		expect(text).toMatch(/\n…and \d+ more\n/);
		expect(text.startsWith("Good morning. Today is Thu, Dec 3.\nChecking today:")).toBe(true);
		expect(redactedRows(text).length).toBeGreaterThan(10);
		noLeaks(text);
		// The whole list, uncut, has one redacted row per private line (the earlier tests' ones too).
		const earlier = redactedRows(briefText(snap, undefined, NOW, 100000)).length;
		const whole = briefText(
			{ ...snap, ledger: { ...snap.ledger, entries: [...snap.ledger.entries, ...entries] } },
			undefined,
			NOW,
			100000,
		);
		expect(redactedRows(whole)).toHaveLength(earlier + 100);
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
