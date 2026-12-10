import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, test } from "vitest";
import {
	envelopeSummary,
	isAmountChanged,
	isLocked,
	parseIsoDate,
	type Envelope,
	type Schedule,
} from "@home-budget/core";
import {
	accounts,
	aliases,
	cards,
	demoToday,
	entries as mockEntries,
	entryRecords,
	envelopes,
	movementRows,
	moves,
	recurring,
} from "@home-budget/mocks";
import {
	accountFromRow,
	accountRow,
	aliasFromRow,
	aliasRow,
	cardFromRow,
	cardRow,
	coreEntry,
	entryFromRows,
	entryRows,
	envelopeFromRows,
	envelopeRows,
	moveFromRow,
	moveRow,
	movementFromRow,
	movementRow,
	recurringFromRow,
	kindColumns,
	kindFromColumns,
	recurringRow,
	rollStateFromRow,
	rollStateRow,
	scheduleColumns,
	scheduleFromRow,
	type RecurringItem,
	type StoredEntry,
} from "../../src/db/map.ts";
import * as t from "../../src/db/schema.ts";
import { seedAddams } from "../../src/db/seed.ts";
import { find, first, testDb } from "./helpers.ts";

const db = testDb();
const NOW = "2026-12-04T09:00:00.000Z";
const d = parseIsoDate;

beforeAll(async () => {
	await seedAddams(db);
});

describe("schedules", () => {
	const schedules: Schedule[] = [
		{ unit: "week", every: 2, weekday: 5, start: d("2026-01-02"), shift: "before" },
		{ unit: "week", every: 1, weekday: 0, start: d("2026-01-04"), end: d("2026-12-27"), shift: "none" },
		{ unit: "month", every: 1, day: 15, start: d("2026-01-01"), shift: "after" },
		{ unit: "month", every: 3, day: "last", start: d("2026-01-31"), end: d("2027-01-31"), shift: "before" },
		{ unit: "year", every: 1, day: 29, start: d("2024-02-29"), shift: "none" },
		{ unit: "year", every: 2, day: "last", start: d("2024-02-29"), shift: "none" },
	];

	test("round-trip through the table, every shape of schedule", async () => {
		for (const [i, schedule] of schedules.entries()) {
			const item: RecurringItem = {
				id: `sched-${String(i)}`,
				name: "Schedule test",
				amountCents: -100,
				kind: "fixed",
				...(i === 0 ? { paycheck: "mortgage paycheck", archivedAt: NOW } : {}),
				schedule,
			};
			await db.insert(t.recurring).values(recurringRow(item, NOW));
			const row = first(await db.select().from(t.recurring).where(eq(t.recurring.id, item.id)));
			expect(scheduleFromRow(row), JSON.stringify(schedule)).toEqual(schedule);
			expect(recurringFromRow(row)).toEqual(item);
		}
	});

	test("a week schedule has a weekday and no day of the month; 'last' is a flag; a number is a day", () => {
		const [weekly, , monthly, last] = schedules;
		expect(scheduleColumns(weekly ?? fail())).toMatchObject({
			unit: "week",
			weekday: 5,
			dayOfMonth: null,
			lastDay: false,
			endDate: null,
		});
		expect(scheduleColumns(last ?? fail())).toMatchObject({
			weekday: null,
			dayOfMonth: null,
			lastDay: true,
			endDate: "2027-01-31",
		});
		expect(scheduleColumns(monthly ?? fail())).toMatchObject({
			weekday: null,
			dayOfMonth: 15,
			lastDay: false,
		});
	});

	test("a corrupt row is refused instead of guessed at", async () => {
		const weekly = find(await db.select().from(t.recurring), (r) => r.unit === "week");
		expect(() => scheduleFromRow({ ...weekly, weekday: 7 })).toThrow(RangeError);
		expect(() => scheduleFromRow({ ...weekly, weekday: null })).toThrow(RangeError);
		expect(() => scheduleFromRow({ ...weekly, startDate: "2026-02-30" })).toThrow(RangeError);
		const monthly = find(await db.select().from(t.recurring), (r) => r.unit === "month" && !r.lastDay);
		expect(() => scheduleFromRow({ ...monthly, dayOfMonth: null })).toThrow(/no day of the month/);
		expect(() => recurringFromRow({ ...weekly, amountCents: 0.5 })).toThrow(/whole cents/);
	});
});

describe("kinds", () => {
	test("Subscription and Other are stored on a kind that behaves the same, and read back as themselves", async () => {
		const base = {
			name: "Cobweb TV",
			amountCents: -1_599,
			schedule: { unit: "month", every: 1, day: 3, start: parseIsoDate("2026-01-01"), shift: "none" },
		} as const;
		expect(kindColumns("subscription")).toEqual({ kind: "fixed", subkind: "subscription" });
		expect(kindColumns("other")).toEqual({ kind: "transfer", subkind: "other" });
		expect(kindColumns("variable bill")).toEqual({ kind: "variable bill", subkind: null });
		for (const kind of [
			"fixed",
			"variable bill",
			"flex",
			"subscription",
			"transfer",
			"income",
			"other",
		] as const) {
			const id = `kind-${kind.replace(" ", "-")}`;
			await db.insert(t.recurring).values(recurringRow({ ...base, id, kind }, NOW));
			const [row] = await db.select().from(t.recurring).where(eq(t.recurring.id, id));
			if (row === undefined) throw new Error("not stored");
			expect(kindFromColumns(row)).toBe(kind);
			expect(recurringFromRow(row).kind).toBe(kind);
		}
	});
});

describe("the Addams household, read back from the database", () => {
	test("recurring items", async () => {
		const read = (await db.select().from(t.recurring).orderBy(t.recurring.id))
			.filter((r) => r.id.startsWith("recurring-"))
			.map(recurringFromRow);
		expect(read).toEqual(
			recurring.map((r, i) => ({
				id: `recurring-${String(i + 1).padStart(3, "0")}`,
				name: r.name,
				amountCents: r.amountCents,
				kind: r.kind,
				...(r.paycheck === undefined ? {} : { paycheck: r.paycheck }),
				schedule: r.schedule,
			})),
		);
	});

	test("envelopes: weekly with dated amounts, custom, closed, private and fund", async () => {
		const rows = await db.select().from(t.envelopes);
		const amounts = await db.select().from(t.envelopeWeeklyAmounts);
		for (const e of envelopes) {
			expect(
				envelopeFromRows(
					find(rows, (r) => r.id === e.id),
					amounts,
				),
				e.id,
			).toEqual(e);
		}
	});

	test("envelope moves", async () => {
		expect((await db.select().from(t.envelopeMoves)).map(moveFromRow)).toEqual(moves);
	});

	test("entries, with their envelope parts in order", async () => {
		const rows = await db.select().from(t.entries);
		const parts = await db.select().from(t.entryParts);
		for (const record of entryRecords) {
			const stored = entryFromRows(
				find(rows, (r) => r.id === record.id),
				parts,
			);
			expect(stored, record.id).toMatchObject({
				date: record.date,
				amountCents: record.amountCents,
				note: record.note,
				owner: record.owner,
				status: record.status,
				source: record.source,
				confirmed: record.confirmed,
				parts: record.parts,
			});
			expect(stored.previousAmountCents, record.id).toBe(record.previousAmountCents);
			expect(stored.expectedFinalCents, record.id).toBe(record.expectedFinalCents);
			expect(stored.movementKind, record.id).toBe(record.movementKind);
			expect(stored.scheduledDate, record.id).toBe(record.scheduledDate);
			expect(stored.postedOn, record.id).toBe(record.postedOn);
		}
	});

	test("an entry's parts come back in position order, and only its own", async () => {
		const rows = await db.select().from(t.entries);
		const parts = (await db.select().from(t.entryParts)).reverse();
		expect(
			entryFromRows(
				find(rows, (r) => r.id === "entry-002"),
				parts,
			).parts,
		).toEqual([
			{ envelopeId: "groceries", cents: 3_000 },
			{ envelopeId: "shopping", cents: 1_200 },
		]);
		expect(
			entryFromRows(
				find(rows, (r) => r.id === "entry-005"),
				parts,
			).parts,
		).toEqual([]);
	});

	test("stored entries feed the lock and amount-changed rules in core", async () => {
		const rows = await db.select().from(t.entries);
		const parts = await db.select().from(t.entryParts);
		const entry = (id: string) =>
			coreEntry(
				entryFromRows(
					find(rows, (r) => r.id === id),
					parts,
				),
			);
		expect(isLocked(entry("entry-001"))).toBe(true);
		expect(isLocked(entry("entry-002"))).toBe(true);
		expect(isAmountChanged(entry("entry-002"))).toBe(true);
		expect(isAmountChanged(entry("entry-001"))).toBe(false);
		expect(isLocked(entry("entry-003"))).toBe(false);
		expect(entry("entry-003")).toEqual({
			date: d("2026-12-02"),
			amountCents: -2_650,
			status: "pending",
			source: "bank",
			confirmed: false,
		});
	});

	test("the envelope numbers are the same from the database as from the mocks", async () => {
		const envelopeRowsRead = await db.select().from(t.envelopes);
		const amounts = await db.select().from(t.envelopeWeeklyAmounts);
		const fromDb = envelopeRowsRead.map((row) => envelopeFromRows(row, amounts));
		const entryRowsRead = await db.select().from(t.entries);
		const partRows = await db.select().from(t.entryParts);
		const entryList = entryRowsRead.map((row) => entryFromRows(row, partRows));
		const moveList = (await db.select().from(t.envelopeMoves)).map(moveFromRow);
		for (const e of envelopes) {
			const mine = find(fromDb, (x) => x.id === e.id);
			expect(envelopeSummary(mine, demoToday, demoToday, entryList, moveList, fromDb), e.id).toEqual(
				envelopeSummary(e, demoToday, demoToday, mockEntries, moves, envelopes),
			);
		}
	});

	test("roll state", async () => {
		const rows = await db.select().from(t.rollState);
		expect(rows.map((r) => [r.entryId, rollStateFromRow(r)])).toEqual([
			["entry-003", { origin: d("2026-12-01") }],
		]);
	});

	test("aliases, money movements, cards and accounts", async () => {
		expect((await db.select().from(t.aliases).orderBy(t.aliases.id)).map(aliasFromRow)).toEqual(aliases);
		expect(
			(await db.select().from(t.moneyMovements).orderBy(t.moneyMovements.id)).map(movementFromRow),
		).toEqual(movementRows);
		expect((await db.select().from(t.cards).orderBy(t.cards.id)).map(cardFromRow)).toEqual(cards);
		const byRole = (a: { role: string }, b: { role: string }) => a.role.localeCompare(b.role);
		expect((await db.select().from(t.accounts)).map(accountFromRow).sort(byRole)).toEqual(
			[...accounts].sort(byRole),
		);
	});
});

describe("writing then reading back", () => {
	test("an entry with every optional field, a pending one with an expected final, and a bare one", async () => {
		const parts = [
			{ envelopeId: "shopping", cents: 1_200 },
			{ envelopeId: "groceries", cents: 3_000 },
		];
		const everything: StoredEntry = {
			id: "rt-1",
			date: d("2026-12-01"),
			amountCents: -4_200,
			previousAmountCents: -4_000,
			status: "posted",
			source: "typed",
			confirmed: true,
			note: "Split",
			owner: "morticia",
			merchant: "Hemlock & Co.",
			movementKind: "allowance",
			recurringId: "recurring-001",
			scheduledDate: d("2026-12-02"),
			postedOn: d("2026-12-03"),
			createdBy: "gomez",
			fundReturn: true,
			parts,
			createdAt: NOW,
			updatedAt: "2026-12-04T10:00:00.000Z",
			archivedAt: "2026-12-05T10:00:00.000Z",
		};
		const pending: StoredEntry = {
			...everything,
			id: "rt-2",
			status: "pending",
			confirmed: false,
			expectedFinalCents: -4_500,
		};
		const bare: StoredEntry = {
			id: "rt-3",
			date: d("2026-12-01"),
			amountCents: 100,
			status: "planned",
			source: "typed",
			confirmed: false,
			note: "",
			owner: "household",
			parts: [],
			createdAt: NOW,
			updatedAt: NOW,
		};
		for (const stored of [everything, pending, bare]) {
			const { entry, parts: partInserts } = entryRows(stored);
			await db.insert(t.entries).values(entry);
			if (partInserts.length > 0) await db.insert(t.entryParts).values(partInserts);
			const row = first(await db.select().from(t.entries).where(eq(t.entries.id, stored.id)));
			expect(entryFromRows(row, await db.select().from(t.entryParts)), stored.id).toEqual(stored);
		}
	});

	test("a weekly envelope's amounts come back in date order, whatever order the rows are in", async () => {
		const weekly: Envelope = {
			id: "rt-env",
			name: "Round trip",
			tag: "roundtrip",
			kind: "fund",
			cadence: {
				kind: "weekly",
				amounts: [
					{ from: d("2026-11-24"), cents: 100 },
					{ from: d("2026-12-08"), cents: 150 },
					{ from: d("2027-01-05"), cents: 200 },
				],
			},
			closedOn: d("2027-02-01"),
			private: true,
			createdBy: "morticia",
			builtIn: false,
		};
		const { envelope, amounts } = envelopeRows(weekly, NOW, "2027-02-02T09:00:00.000Z");
		expect(envelope.archivedAt).toBe("2027-02-02T09:00:00.000Z");
		await db.insert(t.envelopes).values(envelope);
		await db.insert(t.envelopeWeeklyAmounts).values(amounts);
		const row = first(await db.select().from(t.envelopes).where(eq(t.envelopes.id, weekly.id)));
		const stored = (await db.select().from(t.envelopeWeeklyAmounts)).reverse();
		expect(envelopeFromRows(row, stored)).toEqual(weekly);
		expect(envelopeFromRows(row, [])).toEqual({ ...weekly, cadence: { kind: "weekly", amounts: [] } });
	});

	test("an envelope row missing its custom dates or amount, or holding half a cent, is refused", async () => {
		const row = find(await db.select().from(t.envelopes), (r) => r.id === "halloween");
		expect(() => envelopeFromRows({ ...row, customStart: null }, [])).toThrow(/missing its dates or amount/);
		expect(() => envelopeFromRows({ ...row, customEnd: null }, [])).toThrow(/missing its dates or amount/);
		expect(() => envelopeFromRows({ ...row, customCents: null }, [])).toThrow(/missing its dates or amount/);
		expect(() => envelopeFromRows({ ...row, customCents: 12.5 }, [])).toThrow(/whole cents/);
	});

	test("a move", async () => {
		const move = first(moves);
		expect(moveRow(move, "rt-move", NOW, "2026-12-05T09:00:00.000Z").archivedAt).toBe(
			"2026-12-05T09:00:00.000Z",
		);
		expect(moveRow(move, "rt-move", NOW).archivedAt).toBeNull();
		await db.insert(t.envelopeMoves).values(moveRow(move, "rt-move", NOW));
		const row = first(await db.select().from(t.envelopeMoves).where(eq(t.envelopeMoves.id, "rt-move")));
		expect(moveFromRow(row)).toEqual(move);
		expect(() => moveFromRow({ ...row, cents: 0.5 })).toThrow(/whole cents/);
	});

	test("roll state with and without a vanished day", () => {
		expect(rollStateRow("e", {})).toEqual({ entryId: "e", origin: null, vanishedOn: null });
		expect(rollStateFromRow({ entryId: "e", origin: "2026-12-01", vanishedOn: "2026-12-02" })).toEqual({
			origin: d("2026-12-01"),
			vanishedOn: d("2026-12-02"),
		});
		expect(rollStateFromRow({ entryId: "e", origin: null, vanishedOn: null })).toEqual({});
		expect(rollStateRow("e", { origin: d("2026-12-01"), vanishedOn: d("2026-12-02") })).toEqual({
			entryId: "e",
			origin: "2026-12-01",
			vanishedOn: "2026-12-02",
		});
	});

	test("optional fields on aliases, movements, cards and accounts stay absent or present as they were", async () => {
		await db
			.insert(t.aliases)
			.values([
				aliasRow({ match: "bare", merchant: "Bare" }, "rt-alias-1", NOW),
				aliasRow({ match: "chain", merchant: "Chain", varies: true }, "rt-alias-3", NOW),
				aliasRow(
					{ match: "full", merchant: "Full", cardPayment: true, owner: "household", envelopeId: "groceries" },
					"rt-alias-2",
					NOW,
				),
			]);
		const rows = await db.select().from(t.aliases);
		expect(aliasFromRow(find(rows, (r) => r.id === "rt-alias-1"))).toEqual({
			match: "bare",
			merchant: "Bare",
		});
		expect(aliasFromRow(find(rows, (r) => r.id === "rt-alias-3"))).toEqual({
			match: "chain",
			merchant: "Chain",
			varies: true,
		});
		expect(find(rows, (r) => r.id === "rt-alias-1").varies).toBe(false);
		expect(aliasFromRow(find(rows, (r) => r.id === "rt-alias-2"))).toEqual({
			match: "full",
			merchant: "Full",
			cardPayment: true,
			owner: "household",
			envelopeId: "groceries",
		});
		await db
			.insert(t.moneyMovements)
			.values(movementRow({ match: "m", moneyOut: "allowance", personId: "pugsley" }, "rt-mov", NOW));
		const movement = find(await db.select().from(t.moneyMovements), (r) => r.id === "rt-mov");
		expect(movementFromRow(movement)).toEqual({ match: "m", moneyOut: "allowance", personId: "pugsley" });
		await db
			.insert(t.cards)
			.values(cardRow({ last4: "0042", owner: "gomez", to: d("2026-09-30") }, "rt-card", NOW));
		expect(cardFromRow(find(await db.select().from(t.cards), (r) => r.id === "rt-card"))).toEqual({
			last4: "0042",
			owner: "gomez",
			to: d("2026-09-30"),
		});
		expect(accountRow({ role: "checking", last4: "1111", bankAccountId: "b" }, "a", NOW).words).toBe("[]");
		expect(
			accountRow({ role: "trust", last4: "1111", bankAccountId: "b", words: ["trust"] }, "a", NOW).words,
		).toBe('["trust"]');
	});

	test("an archived alias, movement, card and account keep their archived time, and a live one has none", () => {
		const at = "2026-12-05T09:00:00.000Z";
		expect(aliasRow({ match: "m", merchant: "M" }, "a", NOW, at).archivedAt).toBe(at);
		expect(aliasRow({ match: "m", merchant: "M" }, "a", NOW).archivedAt).toBeNull();
		expect(movementRow({ match: "m", moneyIn: "savings in" }, "m", NOW, at).archivedAt).toBe(at);
		expect(movementRow({ match: "m", moneyIn: "savings in" }, "m", NOW).archivedAt).toBeNull();
		expect(cardRow({ last4: "0042", owner: "gomez" }, "c", NOW, at).archivedAt).toBe(at);
		expect(cardRow({ last4: "0042", owner: "gomez" }, "c", NOW).archivedAt).toBeNull();
		expect(accountRow({ role: "checking", last4: "1111", bankAccountId: "b" }, "a", NOW, at).archivedAt).toBe(
			at,
		);
		expect(
			accountRow({ role: "checking", last4: "1111", bankAccountId: "b" }, "a", NOW).archivedAt,
		).toBeNull();
	});

	test("account words that aren't a list of words are refused", async () => {
		const row = find(await db.select().from(t.accounts), (r) => r.role === "trust");
		expect(() => accountFromRow({ ...row, words: "[1]" })).toThrow(/list of words/);
		expect(() => accountFromRow({ ...row, words: "{}" })).toThrow(/list of words/);
		expect(accountFromRow({ ...row, words: "[]" })).toEqual({
			role: "trust",
			last4: row.last4,
			bankAccountId: row.bankAccountId,
		});
	});

	test("an entry amount that isn't whole cents is refused on the way out", async () => {
		const row = first(await db.select().from(t.entries));
		expect(() => entryFromRows({ ...row, amountCents: 1.5 }, [])).toThrow(/whole cents/);
		expect(() => entryFromRows({ ...row, previousAmountCents: 1.5 }, [])).toThrow(/whole cents/);
		expect(() => entryFromRows({ ...row, expectedFinalCents: 1.5 }, [])).toThrow(/whole cents/);
		expect(() => entryFromRows({ ...row, date: "2026-02-30" }, [])).toThrow(RangeError);
		expect(() => entryFromRows({ ...row, scheduledDate: "tomorrow" }, [])).toThrow(RangeError);
		expect(() => entryFromRows({ ...row, postedOn: "2026-02-30" }, [])).toThrow(RangeError);
	});
});

function fail(): never {
	throw new Error("Expected a schedule");
}
