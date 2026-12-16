import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import {
	FUND_GOAL_ONLY_WORDS,
	ENVELOPE_GONE_WORDS,
	envelopesSnapshotSchema,
	fundGoalResultSchema,
	type FundGoalResult,
} from "@home-budget/core/wire";
import { call, seedApi, NOW, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03. Uncle Fester's gift is a fund (Oct 30 to Jan 31, $250.00 in savings), Morticia's.
let made = 0;
const requestId = (): string => `goal-request-${String(++made).padStart(4, "0")}`;
const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
const sql = (query: string) => env.DB.prepare(query).run();

const setGoal = async (
	as: Who,
	id: string,
	goal: { cents: number; date?: string } | null,
	rid: string = requestId(),
): Promise<{ status: number; result: FundGoalResult }> => {
	const res = await call(`/api/envelope-editor/${id}/goal`, {
		as,
		method: "POST",
		body: { requestId: rid, goal },
		now: NOW,
	});
	const json: unknown = await res.json();
	return {
		status: res.status,
		result: res.status === 200 ? fundGoalResultSchema.parse(json) : { kind: "gone", message: "" },
	};
};
const fester = async (as: Who = "gomez") => {
	const res = await call("/api/envelope-editor", { as, now: NOW });
	const found = envelopesSnapshotSchema.parse(await res.json()).envelopes.find((e) => e.id === "fester");
	if (found === undefined) throw new Error("no fester");
	return found;
};

describe("a fund's goal (MR-320)", () => {
	test("a fund starts with no goal", async () => {
		expect((await fester()).fund?.goal).toBeUndefined();
	});

	test("the Admin sets an amount and a day; both people read it, and one audit line says who", async () => {
		const { status, result } = await setGoal("gomez", "fester", { cents: 60_000, date: "2026-12-20" });
		expect(status).toBe(200);
		expect(result).toEqual({ kind: "saved", message: "The goal is $600.00 by 2026-12-20." });
		for (const who of ["gomez", "morticia"] as const) {
			expect((await fester(who)).fund?.goal).toEqual({ cents: 60_000, date: "2026-12-20" });
		}
		const audit = await rows(
			"SELECT actor_id, action, before, after FROM audit_log WHERE table_name = 'envelopes' AND record_id = 'fester' ORDER BY id DESC LIMIT 1",
		);
		expect(audit).toHaveLength(1);
		expect(audit[0]).toMatchObject({ actor_id: "gomez", action: "update" });
		expect(JSON.parse(String(audit[0]?.after))).toMatchObject({
			goal: { cents: 60_000, date: "2026-12-20" },
		});
		expect(JSON.parse(String(audit[0]?.before))).toEqual({ goal: null });
	});

	test("the Member may change it too (they may edit envelopes), and clear it", async () => {
		expect((await setGoal("morticia", "fester", { cents: 70_000 })).result.kind).toBe("saved");
		expect((await fester("gomez")).fund?.goal).toEqual({ cents: 70_000 });
		expect((await setGoal("morticia", "fester", null)).result).toEqual({
			kind: "saved",
			message: "The goal is cleared.",
		});
		expect((await fester("morticia")).fund?.goal).toBeUndefined();
		const row = await rows("SELECT fund_target_cents, fund_target_date FROM envelopes WHERE id = 'fester'");
		expect(row[0]).toEqual({ fund_target_cents: null, fund_target_date: null });
	});

	test("the same request id writes once and answers the same; another person's repeat is a 409", async () => {
		const rid = requestId();
		const first = await setGoal("gomez", "fester", { cents: 61_000 }, rid);
		const again = await setGoal("gomez", "fester", { cents: 61_000 }, rid);
		expect(again.result).toEqual(first.result);
		const lines = await rows(
			`SELECT id FROM audit_log WHERE table_name = 'envelopes' AND json_extract(after, '$.requestId') = '${rid}'`,
		);
		expect(lines).toHaveLength(1);
		expect((await setGoal("morticia", "fester", { cents: 61_000 }, rid)).status).toBe(409);
	});

	test("refuses an amount of 0, a past day and a day over the limit, with the field's words, and writes nothing", async () => {
		await setGoal("gomez", "fester", { cents: 50_000, date: "2026-12-30" });
		const past = await setGoal("gomez", "fester", { cents: 50_000, date: "2026-12-02" });
		expect(past.result).toEqual({
			kind: "refused",
			errors: { date: "Pick today or a later day." },
			first: "date",
		});
		expect((await setGoal("gomez", "fester", { cents: 50_000, date: "2026-12-03" })).result.kind).toBe(
			"saved",
		);
		expect((await fester()).fund?.goal).toEqual({ cents: 50_000, date: "2026-12-03" });
		// Out of the wire schema's range: a 400, nothing written.
		expect((await setGoal("gomez", "fester", { cents: 0 })).status).toBe(400);
		expect((await setGoal("gomez", "fester", { cents: 50_000, date: "2101-01-01" })).status).toBe(400);
		expect((await setGoal("gomez", "fester", { cents: 5.5 })).status).toBe(400);
		expect((await fester()).fund?.goal).toEqual({ cents: 50_000, date: "2026-12-03" });
	});

	test("a weekly envelope, a budget envelope and an id that is not there take none", async () => {
		const weekly = await setGoal("gomez", "groceries", { cents: 10_000 });
		expect(weekly.result.kind).toBe("blocked");
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('partybudget', 'Party', 'partytag', 'budget', 'custom', '2026-12-01', '2026-12-31', 50000, 0, 0, 'morticia', '2026-12-01T12:00:00Z')`,
		);
		expect((await setGoal("gomez", "partybudget", { cents: 10_000 })).result).toEqual({
			kind: "blocked",
			message: FUND_GOAL_ONLY_WORDS,
		});
		expect((await setGoal("gomez", "nope", { cents: 10_000 })).result).toEqual({
			kind: "gone",
			message: ENVELOPE_GONE_WORDS,
		});
	});

	test("a closed fund takes none", async () => {
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, closed_on, private, built_in, created_by, created_at)
			 VALUES ('closedfund', 'Old fund', 'closedtag', 'fund', 'custom', '2026-10-01', '2026-12-31', 50000, '2026-12-01', 0, 0, 'morticia', '2026-10-01T12:00:00Z')`,
		);
		const closed = await setGoal("gomez", "closedfund", { cents: 10_000 });
		expect(closed.result).toMatchObject({
			kind: "blocked",
			message: "A closed fund takes no goal. Reopen it first.",
		});
	});

	test("the database refuses a goal on a budget envelope and a day with no amount", async () => {
		await expect(
			sql("UPDATE envelopes SET fund_target_cents = 100 WHERE id = 'groceries'"),
		).rejects.toThrow();
		await expect(
			sql("UPDATE envelopes SET fund_target_date = '2026-12-20' WHERE id = 'closedfund'"),
		).rejects.toThrow();
		await expect(
			sql("UPDATE envelopes SET fund_target_cents = 1.5 WHERE id = 'closedfund'"),
		).rejects.toThrow();
	});

	test("saving a fund as a budget envelope drops its goal (a goal is a fund's), and saving it as a fund keeps it", async () => {
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at, fund_target_cents, fund_target_date)
			 VALUES ('turnfund', 'Turn fund', 'turnfundtag', 'fund', 'custom', '2026-12-01', '2026-12-31', 50000, 0, 0, 'morticia', '2026-12-01T12:00:00Z', 90000, '2026-12-30')`,
		);
		const edit = async (kind: "fund" | "budget") => {
			const snap = envelopesSnapshotSchema.parse(
				await (await call("/api/envelope-editor", { as: "morticia", now: NOW })).json(),
			);
			const version = snap.envelopes.find((e) => e.id === "turnfund")?.version ?? 0;
			const res = await call("/api/envelope-editor", {
				as: "morticia",
				method: "POST",
				now: NOW,
				body: {
					requestId: requestId(),
					id: "turnfund",
					version,
					name: "Turn fund",
					tag: "turnfundtag",
					kind,
					start: "2026-12-01",
					end: "2026-12-31",
					cents: 50_000,
					private: false,
				},
			});
			expect(await res.json()).toMatchObject({ kind: "saved" });
		};
		await edit("fund");
		expect(await rows("SELECT fund_target_cents FROM envelopes WHERE id = 'turnfund'")).toEqual([
			{ fund_target_cents: 90_000 },
		]);
		await edit("budget");
		expect(
			await rows("SELECT fund_target_cents, fund_target_date FROM envelopes WHERE id = 'turnfund'"),
		).toEqual([{ fund_target_cents: null, fund_target_date: null }]);
	});
	test("another person's private fund (one saved before funds were shared) is gone to them: no goal can be set, changed or cleared, by its id or its opaque one, and its goal is never read", async () => {
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at, fund_target_cents, fund_target_date)
			 VALUES ('hexfund', 'Hex nest egg', 'hexnest', 'fund', 'custom', '2026-12-01', '2027-03-31', 90000, 1, 0, 'morticia', '2026-12-01T12:00:00Z', 90000, '2027-03-31')`,
		);
		const goalOf = () =>
			rows("SELECT fund_target_cents, fund_target_date FROM envelopes WHERE id = 'hexfund'");
		const untouched = [{ fund_target_cents: 90_000, fund_target_date: "2027-03-31" }];
		// Gomez reads an opaque row: amounts only, no name, kind, dates or goal.
		const snapshot = envelopesSnapshotSchema.parse(
			await (await call("/api/envelope-editor", { as: "gomez", now: NOW })).json(),
		);
		const seen = snapshot.envelopes.find((e) => e.hidden && e.madeBy === "Morticia");
		expect(seen).toMatchObject({ name: null, kind: null, fund: null });
		expect(JSON.stringify(snapshot)).not.toMatch(/Hex nest|hexnest|2027-03-31/);
		const audits = await rows("SELECT COUNT(*) AS n FROM audit_log");
		for (const id of ["hexfund", seen?.id ?? "none"]) {
			for (const goal of [{ cents: 12_300, date: "2027-02-01" }, null]) {
				expect((await setGoal("gomez", id, goal)).result, id).toMatchObject({ kind: "gone" });
			}
		}
		expect(await goalOf()).toEqual(untouched);
		expect(await rows("SELECT COUNT(*) AS n FROM audit_log")).toEqual(audits);
		// Its maker reads and changes it as for any fund of hers.
		const hers = envelopesSnapshotSchema.parse(
			await (await call("/api/envelope-editor", { as: "morticia", now: NOW })).json(),
		);
		expect(hers.envelopes.find((e) => e.id === "hexfund")?.fund?.goal).toEqual({
			cents: 90_000,
			date: "2027-03-31",
		});
		expect((await setGoal("morticia", "hexfund", { cents: 95_000 })).result.kind).toBe("saved");
		expect(await goalOf()).toEqual([{ fund_target_cents: 95_000, fund_target_date: null }]);
	});
});
