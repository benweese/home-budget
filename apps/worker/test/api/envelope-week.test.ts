import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { parseIsoDate, partnerHome, weekChangeCheck, type EnvelopeRecord } from "@home-budget/core";
import { ALREADY_CLOSED_FOR_WEEK, CLOSE_WEEK_NOT_FOR_YOU, NOT_CLOSED_FOR_WEEK } from "@home-budget/core";
import {
	ENVELOPE_ARCHIVED_WORDS,
	ENVELOPE_STALE_WORDS,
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
	over: { requestId?: string; version?: number; now?: string } = {},
	as: Who = "gomez",
): Promise<EnvelopeChangeResult> => {
	const version = over.version ?? (await record(as, id, over.now)).version;
	const res = await press(as, id, action, { requestId: over.requestId ?? requestId(), version }, over.now);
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

	test("a Member sees it closed but may not change it (403 before the body is read)", async () => {
		expect((await record("morticia", "shopping")).closedThisWeek).toBe(true);
		for (const action of ["close", "reopen"] as const) {
			const res = await press("morticia", "shopping", action, { nonsense: true });
			expect(await refused(res)).toMatchObject({ status: 403 });
		}
		expect(await closures("shopping")).toHaveLength(1);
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
		const first = await press("gomez", id, "close", { requestId: rid, version });
		expect(await first.json()).toEqual({ kind: "closed" });
		const lines = await auditLines(id);
		const again = await press("gomez", id, "close", { requestId: rid, version });
		expect(await again.json()).toEqual({ kind: "closed" });
		expect(await auditLines(id)).toBe(lines);
		expect(await closures(id)).toHaveLength(1);
		// The same id for the other button (or another envelope) is not a repeat.
		const reused = await press("gomez", id, "reopen", { requestId: rid, version });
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
		const res = await press("gomez", "fester", "close", { requestId: requestId(), version });
		const answer = envelopeChangeResultSchema.parse(await res.json());
		expect(answer).toMatchObject({ kind: "blocked" });
		expect(await closures("fester")).toEqual([]);
		// An archived envelope (closed, and its week is over) is named as that, not as missing.
		const archived = await press("gomez", "halloween", "close", { requestId: requestId(), version: 0 });
		expect(envelopeChangeResultSchema.parse(await archived.json())).toEqual({
			kind: "blocked",
			message: ENVELOPE_ARCHIVED_WORDS,
		});
		const gone = await press("gomez", "no-such", "close", { requestId: requestId(), version: 0 });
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
