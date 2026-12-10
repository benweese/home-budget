import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import {
	dateInZone,
	envelopeWeek,
	parseIsoDate,
	partnerHome,
	weekChangeCheck,
	type EnvelopeRecord,
} from "@home-budget/core";
import { ALREADY_CLOSED_FOR_WEEK, CLOSE_WEEK_NOT_FOR_YOU, NOT_CLOSED_FOR_WEEK } from "@home-budget/core";
import {
	ENVELOPE_ARCHIVED_WORDS,
	ENVELOPE_STALE_WORDS,
	WEEK_ROLLED_WORDS,
	envelopeChangeResultSchema,
	envelopesSnapshotSchema,
	partnerSnapshotSchema,
	type EnvelopeChangeResult,
} from "@home-budget/core/wire";
import { persistWeekChange, type WeekChangeWrite } from "../../src/api/envelope-week-writes.ts";
import { createDb } from "../../src/db/index.ts";
import { call, refused, seedApi, NOW, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03: this envelope week started Tue Dec 1 and runs to Mon Dec 7; the next starts Tue Dec 8.
// Shopping holds $90.00 from Nov 24, has $12.00 spent and $20.00 moved out, so $58.00 left (MR-184, MR-185).
let made = 0;
const requestId = (): string => `week-request-${String(++made).padStart(4, "0")}`;

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
const closures = async (id: string): Promise<{ week: unknown; by: unknown; reopened: boolean }[]> =>
	(
		await rows(
			`SELECT week_start, closed_by, reopened_at FROM envelope_closures WHERE envelope_id = '${id}' ORDER BY week_start`,
		)
	).map((r) => ({ week: r["week_start"], by: r["closed_by"], reopened: r["reopened_at"] !== null }));
const auditLines = async (id: string): Promise<number> =>
	(
		await rows(`SELECT COUNT(*) AS n FROM audit_log WHERE table_name = 'envelopes' AND record_id = '${id}'`)
	).at(0)?.["n"] as number;

const record = async (as: Who, id: string, now: string = NOW): Promise<EnvelopeRecord> => {
	const res = await call("/api/envelope-editor", { as, now });
	const found = envelopesSnapshotSchema.parse(await res.json()).envelopes.find((e) => e.id === id);
	if (found === undefined) throw new Error(`no envelope ${id}`);
	return found;
};

const press = (as: Who, id: string, action: "close" | "reopen", body: unknown, now: string = NOW) =>
	call(`/api/envelopes/${id}/${action}-week`, { as, method: "POST", body, now });

const change = async (
	id: string,
	action: "close" | "reopen",
	over: { requestId?: string; version?: number; now?: string; weekStart?: string } = {},
	as: Who = "gomez",
): Promise<EnvelopeChangeResult> => {
	const version = over.version ?? (await record(as, id, over.now)).version;
	// The week the page showed: the one holding the day it was loaded (the page sends it with every press).
	const weekStart =
		over.weekStart ?? envelopeWeek(dateInZone(new Date(over.now ?? NOW), "America/New_York")).start;
	const res = await press(
		as,
		id,
		action,
		{ requestId: over.requestId ?? requestId(), version, weekStart },
		over.now,
	);
	expect(res.status).toBe(200);
	return envelopeChangeResultSchema.parse(await res.json());
};

/** What Partner's page shows for an envelope, read through the same snapshot the app is sent. */
const cardOf = async (as: Who, id: string, now: string = NOW) => {
	const snapshot = partnerSnapshotSchema.parse(
		await (await call("/api/snapshot/partner", { as, now })).json(),
	);
	const home = partnerHome(snapshot, new Date(now));
	return {
		card: [...home.envelopes.cards, ...home.envelopes.more].find((c) => c.id === id),
		open: home.envelopes.openText,
	};
};

describe("POST /api/envelopes/:id/close-week and /reopen-week (the Admin closes a weekly envelope for the week)", () => {
	test("closing writes one closure for this week, one audit line, and the page and Partner's card say so", async () => {
		const before = await record("gomez", "shopping");
		expect(before).toMatchObject({ amountCents: 9_000, spentCents: 1_200, leftCents: 5_800 });
		expect(before).not.toHaveProperty("closedThisWeek");
		expect((await cardOf("morticia", "shopping")).card).toMatchObject({ status: "left", big: "$58.00 left" });
		const lines = await auditLines("shopping");
		expect(await change("shopping", "close")).toEqual({ kind: "closed" });
		expect(await closures("shopping")).toEqual([{ week: "2026-12-01", by: "gomez", reopened: false }]);
		expect(await auditLines("shopping")).toBe(lines + 1);
		const line = (
			await rows(
				`SELECT actor_id, action, before, after FROM audit_log WHERE record_id = 'shopping' ORDER BY id DESC LIMIT 1`,
			)
		).at(0);
		expect(line).toMatchObject({ actor_id: "gomez", action: "close-week" });
		expect(JSON.parse(String(line?.["before"]))).toEqual({ weekClosed: false, week: "2026-12-01" });
		expect(JSON.parse(String(line?.["after"]))).toMatchObject({ weekClosed: true, week: "2026-12-01" });
		// The Envelopes page: closed for this week, figures untouched, one more line in its history.
		const after = await record("morticia", "shopping");
		expect(after).toMatchObject({ closedThisWeek: true, leftCents: 5_800, version: before.version + 1 });
		// Partner's card and the Open total: nothing held back, the $12.00 spent still shows.
		const shown = await cardOf("morticia", "shopping");
		expect(shown.card).toMatchObject({ status: "closed", big: "Closed this week", small: "$12.00 spent" });
	});

	test("GET /api/envelopes says it is closed this week and holds nothing back; another week reads as an ordinary week", async () => {
		const body = async (query = "") =>
			(await call(`/api/envelopes${query}`, { as: "morticia" })).json<{
				envelopes: { id: string; reserveCents: number; closedThisWeek?: true }[];
			}>();
		const today = (await body()).envelopes;
		expect(today.find((e) => e.id === "shopping")).toMatchObject({ closedThisWeek: true, reserveCents: 0 });
		expect(today.find((e) => e.id === "groceries")).not.toHaveProperty("closedThisWeek");
		const earlier = (await body("?date=2026-11-26")).envelopes;
		expect(earlier.find((e) => e.id === "shopping")).not.toHaveProperty("closedThisWeek");
	});

	test("a Member sees it closed but may not change it (403 before the body is read)", async () => {
		expect((await record("morticia", "shopping")).closedThisWeek).toBe(true);
		for (const action of ["close", "reopen"] as const) {
			const res = await press("morticia", "shopping", action, { nonsense: true });
			expect(await refused(res)).toMatchObject({ status: 403 });
		}
		expect(await closures("shopping")).toHaveLength(1);
	});

	test("a move into or out of it is refused in words, even from a page that still shows it open", async () => {
		const moves = async () => (await rows("SELECT COUNT(*) AS n FROM envelope_moves")).at(0)?.["n"];
		const before = await moves();
		for (const [from, to] of [
			["groceries", "shopping"],
			["shopping", "groceries"],
		] as const) {
			const res = await call("/api/envelope-moves", {
				as: "morticia",
				method: "POST",
				body: { fromEnvelopeId: from, toEnvelopeId: to, cents: 500, requestId: requestId() },
			});
			expect(await res.json()).toEqual({ kind: "problem", problems: ["Shopping is closed this week."] });
		}
		expect(await moves()).toBe(before);
	});

	test("closing a week that is already closed is refused in words and writes nothing", async () => {
		const lines = await auditLines("shopping");
		expect(await change("shopping", "close")).toEqual({ kind: "blocked", message: ALREADY_CLOSED_FOR_WEEK });
		expect(await auditLines("shopping")).toBe(lines);
	});

	test("the Open total drops by what was no longer held back, and every other card is as it was", async () => {
		const closed = await cardOf("morticia", "shopping");
		const other = await cardOf("morticia", "groceries");
		expect(other.card).toMatchObject({ status: "left", big: "$127.60 left" });
		expect(closed.open).toBe("$447.10");
	});

	test("a repeat of the same press answers the same and writes once; another person's repeat is a 409", async () => {
		const id = "eatingout";
		const rid = requestId();
		const version = (await record("gomez", id)).version;
		const first = await press("gomez", id, "close", { requestId: rid, version, weekStart: "2026-12-01" });
		expect(await first.json()).toEqual({ kind: "closed" });
		const lines = await auditLines(id);
		const again = await press("gomez", id, "close", { requestId: rid, version, weekStart: "2026-12-01" });
		expect(await again.json()).toEqual({ kind: "closed" });
		expect(await auditLines(id)).toBe(lines);
		expect(await closures(id)).toHaveLength(1);
		// The same id for the other button (or another envelope) is not a repeat.
		const reused = await press("gomez", id, "reopen", { requestId: rid, version, weekStart: "2026-12-01" });
		expect(await refused(reused)).toMatchObject({ status: 409 });
	});

	test("a page that is out of date is told so and writes nothing", async () => {
		const id = "groceries";
		const version = (await record("gomez", id)).version;
		expect(await change(id, "close", { version: version + 1 })).toEqual({
			kind: "stale",
			message: ENVELOPE_STALE_WORDS,
		});
		expect(await closures(id)).toEqual([]);
		// Out of date wins over the state: a closed envelope seen at an older version is stale, not "already closed".
		const shopping = (await record("gomez", "shopping")).version;
		expect(await change("shopping", "close", { version: shopping + 1 })).toMatchObject({ kind: "stale" });
	});

	test("reopening takes the closure back on any day of that week, keeps the row, and holds the money back again", async () => {
		const lines = await auditLines("shopping");
		// Sunday Dec 6 is still this week.
		const sunday = "2026-12-06T15:00:00Z";
		expect((await record("gomez", "shopping", sunday)).closedThisWeek).toBe(true);
		expect(await change("shopping", "reopen", { now: sunday })).toEqual({ kind: "reopened" });
		expect(await closures("shopping")).toEqual([{ week: "2026-12-01", by: "gomez", reopened: true }]);
		expect(await auditLines("shopping")).toBe(lines + 1);
		expect(await record("gomez", "shopping")).not.toHaveProperty("closedThisWeek");
		expect((await cardOf("morticia", "shopping")).card).toMatchObject({ status: "left", big: "$58.00 left" });
		// Eating out ($48.50 left) was closed by the repeat test above, so only it is still not held back.
		expect((await cardOf("morticia", "shopping")).open).toBe("$456.60");
		// Reopening what is not closed is refused in words.
		expect(await change("shopping", "reopen")).toEqual({ kind: "blocked", message: NOT_CLOSED_FOR_WEEK });
	});

	test("closing the same week again after a reopen reuses its row (no second row, nothing deleted)", async () => {
		expect(await change("shopping", "close")).toEqual({ kind: "closed" });
		expect(await closures("shopping")).toEqual([{ week: "2026-12-01", by: "gomez", reopened: false }]);
		expect((await record("gomez", "shopping")).closedThisWeek).toBe(true);
	});

	test("it opens again by itself next week: nothing is closed on Tue Dec 8", async () => {
		const next = "2026-12-08T15:00:00Z";
		expect(await record("gomez", "shopping", next)).not.toHaveProperty("closedThisWeek");
		expect((await cardOf("morticia", "shopping", next)).card).toMatchObject({
			status: "left",
			big: "$90.00 left",
		});
		// And it can be closed for that week: a new row, the old one untouched.
		expect(await change("shopping", "close", { now: next })).toEqual({ kind: "closed" });
		expect((await closures("shopping")).map((c) => c.week)).toEqual(["2026-12-01", "2026-12-08"]);
	});

	test("only a weekly envelope closes for a week; a fund or a custom envelope is blocked in words", async () => {
		const version = (await record("gomez", "fester")).version;
		const res = await press("gomez", "fester", "close", {
			requestId: requestId(),
			version,
			weekStart: "2026-12-01",
		});
		const answer = envelopeChangeResultSchema.parse(await res.json());
		expect(answer).toMatchObject({ kind: "blocked" });
		expect(await closures("fester")).toEqual([]);
		// An archived envelope (closed, and its week is over) is named as that, not as missing.
		const archived = await press("gomez", "halloween", "close", {
			requestId: requestId(),
			version: 0,
			weekStart: "2026-12-01",
		});
		expect(envelopeChangeResultSchema.parse(await archived.json())).toEqual({
			kind: "blocked",
			message: ENVELOPE_ARCHIVED_WORDS,
		});
		const gone = await press("gomez", "no-such", "close", {
			requestId: requestId(),
			version: 0,
			weekStart: "2026-12-01",
		});
		expect(envelopeChangeResultSchema.parse(await gone.json())).toMatchObject({ kind: "gone" });
	});

	test("core and the Worker agree on who may do what", async () => {
		const shopping = await record("morticia", "shopping");
		expect(weekChangeCheck(shopping, "reopen", "member")).toEqual({
			ok: false,
			message: CLOSE_WEEK_NOT_FOR_YOU,
		});
	});
});

describe("the write itself only lands while what core checked still holds (MR-185)", () => {
	const week = parseIsoDate("2026-12-01");
	const at = (iso: string) => ({
		now: new Date(iso),
		today: parseIsoDate(iso.slice(0, 10)),
		timeZone: "America/New_York",
		overridden: true,
	});
	const write = (over: Partial<WeekChangeWrite>): WeekChangeWrite => ({
		requestId: requestId(),
		request: "direct",
		viewer: { id: "gomez", name: "Gomez", role: "admin" },
		clock: at("2026-12-03T15:00:00Z"),
		id: "groceries",
		version: 0,
		action: "close",
		week,
		answer: { kind: "closed" },
		...over,
	});
	const press1 = (over: Partial<WeekChangeWrite>) => persistWeekChange(createDb(env.DB), write(over));
	const closedAt = async (id: string): Promise<unknown[]> =>
		(await rows(`SELECT closed_at FROM envelope_closures WHERE envelope_id = '${id}'`)).map(
			(r) => r["closed_at"],
		);

	test("a stale version, a repeated request id, a custom envelope and a missing one write nothing", async () => {
		const version = (await record("gomez", "groceries")).version;
		await press1({ version: version + 1 });
		expect(await closures("groceries")).toEqual([]);
		const rid = requestId();
		await press1({ requestId: rid, version });
		expect(await closures("groceries")).toHaveLength(1);
		// The same request id again, even for a change that would otherwise land (Shopping is closed), writes nothing.
		const shopping = (await record("gomez", "shopping")).version;
		await press1({ requestId: rid, id: "shopping", action: "reopen", version: shopping });
		expect((await closures("shopping")).map((c) => c.reopened)).toEqual([false, false]);
		const fester = (await record("gomez", "fester")).version;
		await press1({ id: "fester", version: fester });
		expect(await closures("fester")).toEqual([]);
		await press1({ id: "no-such", version: 0 });
		expect(await rows("SELECT 1 FROM envelope_closures WHERE envelope_id = 'no-such'")).toEqual([]);
	});

	test("closing a week again after a reopen takes the row back with the new time and person", async () => {
		const first = await closedAt("groceries");
		await press1({
			action: "reopen",
			version: (await record("gomez", "groceries")).version,
		});
		expect((await closures("groceries")).map((c) => c.reopened)).toEqual([true]);
		await press1({
			clock: at("2026-12-05T16:00:00Z"),
			version: (await record("gomez", "groceries")).version,
		});
		expect(await closures("groceries")).toEqual([{ week: "2026-12-01", by: "gomez", reopened: false }]);
		expect(await closedAt("groceries")).toEqual(["2026-12-05T16:00:00.000Z"]);
		expect(await closedAt("groceries")).not.toEqual(first);
		// Put it back as it was found.
		await press1({ action: "reopen", version: (await record("gomez", "groceries")).version });
	});
});

describe("the week rolls over while a page is open (MR-184)", () => {
	// The household's time zone is America/New_York (EST, UTC-5, in December): its Monday-to-Tuesday midnight is 05:00Z.
	// Mon Dec 7 at 22:30 is still the week of Dec 1; a minute after midnight is the week of Dec 8.
	const LATE_MONDAY = "2026-12-08T03:30:00Z";
	const AFTER_MIDNIGHT = "2026-12-08T05:00:30Z";
	const WEDNESDAY_AFTER = "2026-12-09T15:00:00Z";
	const id = "groceries";

	test("late Monday evening is still the week of Dec 1: closing it with that week lands there", async () => {
		expect(await closures(id)).toEqual([{ week: "2026-12-01", by: "gomez", reopened: true }]);
		expect(await change(id, "close", { now: LATE_MONDAY })).toEqual({ kind: "closed" });
		expect(await closures(id)).toEqual([{ week: "2026-12-01", by: "gomez", reopened: false }]);
		expect((await record("gomez", id, LATE_MONDAY)).closedThisWeek).toBe(true);
	});

	test("a page loaded in the week before is told the week changed, and nothing is written", async () => {
		const lines = await auditLines(id);
		const stale = await change(id, "reopen", { now: LATE_MONDAY, weekStart: "2026-11-24" });
		expect(stale).toEqual({ kind: "stale", message: WEEK_ROLLED_WORDS });
		expect(await closures(id)).toEqual([{ week: "2026-12-01", by: "gomez", reopened: false }]);
		expect(await auditLines(id)).toBe(lines);
	});

	test("the minute after midnight is the new week and it is not closed", async () => {
		const page = await record("gomez", id, AFTER_MIDNIGHT);
		expect(page).not.toHaveProperty("closedThisWeek");
		expect(page).toMatchObject({ amountCents: 22_500, leftCents: 22_500 });
	});

	test("a page left open across the midnight can't close or reopen the new week by pressing for the old one", async () => {
		const lines = await auditLines(id);
		// Still showing the week of Dec 1 (closed): Reopen would fall on the new week, which was never closed. Refused as stale.
		expect(await change(id, "reopen", { now: AFTER_MIDNIGHT, weekStart: "2026-12-01" })).toEqual({
			kind: "stale",
			message: WEEK_ROLLED_WORDS,
		});
		expect(await change(id, "close", { now: AFTER_MIDNIGHT, weekStart: "2026-12-01" })).toEqual({
			kind: "stale",
			message: WEEK_ROLLED_WORDS,
		});
		expect(await auditLines(id)).toBe(lines);
		expect((await closures(id)).map((c) => c.week)).toEqual(["2026-12-01"]);
		// A page read again (it names the new week) closes the new week, as its own row.
		expect(await change(id, "close", { now: AFTER_MIDNIGHT })).toEqual({ kind: "closed" });
		expect((await closures(id)).map((c) => c.week)).toEqual(["2026-12-01", "2026-12-08"]);
	});

	test("the Wednesday after: last week's closure is still on file but the new week is open", async () => {
		// Eating out was closed for the week of Dec 1 only. On Wed Dec 9 that week's late-post window is still open, yet the week
		// holding today (Dec 8 to Dec 14) is a different week, so the envelope is open and holds its amount back again.
		expect((await closures("eatingout")).map((c) => c.week)).toEqual(["2026-12-01"]);
		expect(await record("gomez", "eatingout", WEDNESDAY_AFTER)).not.toHaveProperty("closedThisWeek");
		expect((await cardOf("morticia", "eatingout", WEDNESDAY_AFTER)).card).toMatchObject({ status: "left" });
		// Groceries was closed for the week of Dec 8 above: that one reads closed, and the week after it does not.
		expect((await record("gomez", id, WEDNESDAY_AFTER)).closedThisWeek).toBe(true);
		const later = "2026-12-16T15:00:00Z";
		expect(await record("gomez", id, later)).not.toHaveProperty("closedThisWeek");
		expect((await cardOf("morticia", id, later)).card).toMatchObject({ status: "left", big: "$225.00 left" });
	});

	test("a repeat of a request id for another week is not a repeat (409), and a closed past week is not 'this week'", async () => {
		const rid = requestId();
		const version = (await record("gomez", "eatingout", WEDNESDAY_AFTER)).version;
		const week = "2026-12-08";
		expect(
			await (
				await press(
					"gomez",
					"eatingout",
					"close",
					{ requestId: rid, version, weekStart: week },
					WEDNESDAY_AFTER,
				)
			).json(),
		).toEqual({ kind: "closed" });
		const other = await press(
			"gomez",
			"eatingout",
			"close",
			{ requestId: rid, version, weekStart: "2026-12-01" },
			WEDNESDAY_AFTER,
		);
		expect(await refused(other)).toMatchObject({ status: 409 });
		// Groceries was closed for the week of Dec 1 and is read from Dec 16: asked about Dec 2, that is a past week, not this one.
		const later = "2026-12-16T15:00:00Z";
		const past = await (
			await call("/api/envelopes?date=2026-12-02", { as: "morticia", now: later })
		).json<{ envelopes: { id: string; closedThisWeek?: true }[] }>();
		expect(past.envelopes.find((e) => e.id === id)).not.toHaveProperty("closedThisWeek");
	});

	test("a press with a week that isn't a day, or none, is a 400", async () => {
		const version = (await record("gomez", id)).version;
		for (const body of [
			{ requestId: requestId(), version },
			{ requestId: requestId(), version, weekStart: "next week" },
		]) {
			expect(await refused(await press("gomez", id, "close", body))).toMatchObject({ status: 400 });
		}
	});
});
