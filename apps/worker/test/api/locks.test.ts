import { beforeAll, describe, expect, test } from "vitest";
import { env } from "cloudflare:workers";
import { client, ok, seedApi } from "./helpers.ts";

seedApi();

const add = async (
	id: string,
	date: string,
	cents: number,
	status: string,
	source: string,
	confirmed: 0 | 1,
) => {
	await env.DB.prepare(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, 'household', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')`,
	)
		.bind(id, date, cents, status, source, confirmed, `note ${id}`)
		.run();
};

const entries = async (from: string, to: string, now?: string) => {
	const res = await client("gomez", now === undefined ? {} : { now }).api.entries.$get({
		query: { from, to },
	});
	return ok(res, await res.json()).entries;
};

describe("locks, computed on the seeded household", () => {
	test("an entry is locked exactly when it is Posted and confirmed", async () => {
		for (const entry of await entries("2026-11-03", "2027-01-02")) {
			expect(entry.locked, entry.id).toBe(entry.status === "posted" && entry.confirmed);
		}
	});

	test("the locks are never stored: the table has no lock column (only the admin's unlock mark, MR-140)", async () => {
		const columns = await env.DB.prepare(`SELECT name FROM pragma_table_info('entries')`).all<{
			name: string;
		}>();
		expect(columns.results.map((c) => c.name).filter((n) => /lock/i.test(n))).toEqual(["unlocked"]);
	});
});

describe("a day locks when every entry is locked and its balance matches the bank's", () => {
	beforeAll(async () => {
		// Nov 30: a Posted, confirmed bank entry. All its day's entries are locked.
		await add("entry-900", "2026-11-30", -1_000, "posted", "bank", 1);
		// Dec 2: a Posted entry typed by hand and never confirmed: it is in the bank's balance (Posted) but isn't one of
		// the bank's own items, so the record and the bank part ways for every day before it.
		await add("entry-901", "2026-12-02", -500, "posted", "typed", 0);
		// A Posted, confirmed entry on a day after today: locked as an entry, but a future day never locks.
		await add("entry-902", "2026-12-10", -700, "posted", "bank", 1);
		// A Posted, confirmed pair on one day, with a not-yet-posted one beside them on another.
		await add("entry-903", "2026-11-25", -300, "posted", "bank", 1);
		await add("entry-904", "2026-11-25", -200, "posted", "typed", 0);
	});

	test("an entry can be locked while its day is not: the balance parts from the bank's", async () => {
		const list = await entries("2026-11-03", "2027-01-02");
		const one = (id: string) => list.find((e) => e.id === id);
		// Dec 1 held two locked entries and was a locked day; entry-901 (a hand-Posted entry after it) breaks it.
		expect(one("entry-001")).toMatchObject({ locked: true, dayLocked: false });
		expect(one("entry-002")).toMatchObject({ locked: true, dayLocked: false });
		expect(one("entry-900")).toMatchObject({ locked: true, dayLocked: false });
	});

	test("a day with an unlocked entry never locks, and neither does a day after today", async () => {
		const list = await entries("2026-11-03", "2027-01-02");
		const one = (id: string) => list.find((e) => e.id === id);
		expect(one("entry-903")).toMatchObject({ locked: true, dayLocked: false });
		expect(one("entry-904")).toMatchObject({ locked: false, dayLocked: false });
		expect(one("entry-901")).toMatchObject({ locked: false, dayLocked: false });
		expect(one("entry-902")).toMatchObject({ locked: true, dayLocked: false });
	});

	test("the day's lock follows the clock: once everything on a later day is the bank's, earlier days lock again", async () => {
		// Pinned to Dec 1, "after today" entries don't count in the bank's balance, so Dec 1 matches.
		const list = await entries("2026-11-25", "2026-12-01", "2026-12-01T15:00:00Z");
		const one = (id: string) => list.find((e) => e.id === id);
		expect(one("entry-001")).toMatchObject({ locked: true });
		expect(one("entry-900")).toMatchObject({ locked: true, dayLocked: true });
		// Dec 1 as "today": Dec 1 itself ends the bank's balance, so its entries' day locks.
		expect(one("entry-001")?.dayLocked).toBe(true);
		// Nov 25 still has entry-904 (not locked): that day stays open.
		expect(one("entry-903")?.dayLocked).toBe(false);
	});
});
