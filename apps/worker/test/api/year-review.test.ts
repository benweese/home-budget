import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { partnerHome } from "@home-budget/core";
import { partnerSnapshotSchema, yearReviewViewSchema } from "@home-budget/core/wire";
import { call, NOW, refused, seedApi, sql } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03. Everything below is made up.
let made = 0;
/** A charge with one part in an envelope (or none), on a day. */
const charge = async (
	date: string,
	cents: number,
	note: string,
	envelopeId: string | null,
	extra: { readonly privateBy?: string } = {},
): Promise<void> => {
	made += 1;
	const id = `year-${String(made).padStart(3, "0")}`;
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at, private_by)
		 VALUES ('${id}', '${date}', -${String(cents)}, 'posted', 'typed', 0, '${note}', 'gomez', 'gomez', '${date}T12:00:00Z', '${date}T12:00:00Z', ${extra.privateBy === undefined ? "NULL" : `'${extra.privateBy}'`})`,
	);
	if (envelopeId !== null) {
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('${id}', 0, '${envelopeId}', ${String(cents)})`,
		);
	}
};

const count = async (table: string): Promise<number> =>
	(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? -1;

const read = async (query = "", as: "gomez" | "morticia" = "gomez", now?: string) => {
	const res = await call(`/api/year-review${query}`, { as, ...(now === undefined ? {} : { now }) });
	return { res, body: await res.json() };
};
const view = async (query = "", as: "gomez" | "morticia" = "gomez", now?: string) =>
	yearReviewViewSchema.parse((await read(query, as, now)).body);

describe("GET /api/year-review", () => {
	test("answers a Member as well as the Admin, refuses nobody signed in, and reads without writing", async () => {
		await charge("2026-11-05", 9_000, "Graveside Grocer", "groceries");
		await charge("2026-12-02", 12_000, "Graveside Grocer", "groceries");
		const before = { entries: await count("entries"), audit: await count("audit_log") };
		expect((await call("/api/year-review", { as: "morticia" })).status).toBe(200);
		const { res, body } = await read();
		expect(res.status).toBe(200);
		expect(res.headers.get("Cache-Control")).toBe("no-store");
		const parsed = yearReviewViewSchema.parse(body);
		expect(parsed.today).toBe("2026-12-03");
		expect(parsed.period).toMatchObject({ year: 2026, start: "2026-01-01", end: "2026-12-03", toDate: true });
		expect(parsed.insights.map((i) => i.id)).toHaveLength(7);
		expect(parsed.byEnvelope.find((r) => r.id === "groceries")?.cents).toBeGreaterThanOrEqual(21_000);
		expect((await call("/api/year-review")).status).toBe(401);
		expect({ entries: await count("entries"), audit: await count("audit_log") }).toEqual(before);
	});

	test("takes today from the request's clock: a new year starts a new review", async () => {
		const next = await view("", "gomez", "2027-02-10T15:00:00Z");
		expect(next.period).toMatchObject({ year: 2027, end: "2027-02-10", toDate: true });
		expect(next.history.state).toBe("empty");
		// The year before is a whole year, with what the seed and the charges above put in it.
		const last = await view("?year=2026", "gomez", "2027-02-10T15:00:00Z");
		expect(last.period).toMatchObject({ year: 2026, end: "2026-12-31", toDate: false });
		expect(last.totalCents).toBeGreaterThan(0);
	});

	test("lets the runway look back across New Year: January still averages December's spending", async () => {
		await charge("2026-12-20", 9_100, "Graveside Grocer", "groceries");
		const january = await view("", "gomez", "2027-01-10T15:00:00Z");
		const runway = january.insights.find((i) => i.id === "runway");
		expect(january.totalCents).toBe(0);
		expect(
			runway?.figures && "weeklySpendCents" in runway.figures ? runway.figures.weeklySpendCents : 0,
		).toBeGreaterThan(0);
	});

	test("refuses a year that is not four digits, before 2000, not yet started, or any other query", async () => {
		const wrong = [
			"?year=26",
			"?year=20266",
			"?year=abc",
			"?year=",
			"?year=-2026",
			"?year=2026.5",
			"?other=1",
		];
		for (const query of wrong) {
			expect(await refused(await call(`/api/year-review${query}`, { as: "gomez" })), query).toMatchObject({
				status: 400,
				code: "invalid_request",
			});
		}
		for (const query of ["?year=1999", "?year=0000", "?year=2027"]) {
			const out = await refused(await call(`/api/year-review${query}`, { as: "morticia" }));
			expect(out, query).toMatchObject({ status: 400, code: "invalid_request" });
			expect(out.issues?.at(0)).toEqual({ path: "year", message: "Use a year from 2000 to 2026." });
		}
		for (const ok of ["?year=2000", "?year=2025", "?year=2026"]) {
			expect((await call(`/api/year-review${ok}`, { as: "gomez" })).status, ok).toBe(200);
		}
	});

	test("answers an empty year with an empty history, no made-up figures, and every insight in a state", async () => {
		const empty = await view("?year=2001");
		expect(empty.history.state).toBe("empty");
		expect(empty).toMatchObject({ totalCents: 0, count: 0, byEnvelope: [] });
		expect(empty.merchants.rows).toEqual([]);
		// What looks back over the year has nothing to say; the subscriptions and the runway read the household as it is today.
		const quiet = ["leak-finder", "paycheck-drift", "envelope-honesty", "best-and-worst-weeks"];
		for (const insight of empty.insights.filter((i) => quiet.includes(i.id))) {
			expect(insight, insight.id).toMatchObject({ state: "not-enough-history" });
			expect(insight).not.toHaveProperty("figures");
		}
	});

	test("asks for the hours a week until Settings has whole hours from 1 to 80", async () => {
		const hours = async () => (await view()).insights.find((i) => i.id === "true-hourly-cost");
		expect((await hours())?.state).toBe("needs-setting");
		for (const bad of ["0", "81", "40.5", "forty"]) {
			await sql(
				`INSERT INTO settings (key, effective_from, value, label) VALUES ('hours_per_week', '2026-12-03', '${bad}', 'Hours worked in a week')
				 ON CONFLICT (key, effective_from) DO UPDATE SET value = excluded.value`,
			);
			expect((await hours())?.state, bad).toBe("needs-setting");
		}
		await sql(
			`INSERT INTO settings (key, effective_from, value, label) VALUES ('hours_per_week', '2026-12-03', '40', 'Hours worked in a week')
			 ON CONFLICT (key, effective_from) DO UPDATE SET value = excluded.value`,
		);
		expect((await hours())?.state).not.toBe("needs-setting");
		// A change from a later day does not apply yet (Settings are effective-dated).
		await sql(
			`INSERT INTO settings (key, effective_from, value, label) VALUES ('hours_per_week', '2026-12-20', '', 'Hours worked in a week')`,
		);
		expect((await hours())?.state).not.toBe("needs-setting");
		expect(
			(await view("", "morticia", "2026-12-21T15:00:00Z")).insights.find((i) => i.id === "true-hourly-cost")
				?.state,
		).toBe("needs-setting");
	});

	test("starts the runway from the same checking and held-back money Can I spend this? shows", async () => {
		const { body } = await read("", "gomez");
		const parsed = yearReviewViewSchema.parse(body);
		const snapshotRes = await call("/api/snapshot/partner", { as: "gomez" });
		const home = partnerHome(partnerSnapshotSchema.parse(await snapshotRes.json()), new Date(NOW));
		const spendable = Math.max(0, home.checkingCents - home.envelopes.openCents);
		const runway = parsed.insights.find((i) => i.id === "runway");
		expect(runway?.state).toBe("figures");
		expect(runway?.figures).toMatchObject({ spendableCents: spendable });
		expect(home.envelopes.openCents).toBeGreaterThan(0);
	});

	test("says the runway can't be worked out while the bank has not reported checking", async () => {
		await sql(`UPDATE accounts SET balance_cents = NULL, available_cents = NULL WHERE role = 'checking'`);
		const runway = (await view()).insights.find((i) => i.id === "runway");
		expect(runway).toMatchObject({ state: "not-enough-history" });
		expect(runway?.sentence).toContain("balances are not known");
	});

	test("reads the reason written on a Savings in line, and only names a Private one to the person who ticked it", async () => {
		const savingsIn = async (id: string, cents: number, note: string | null, privateBy?: string) =>
			sql(
				`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at, movement_kind, user_note, private_by)
				 VALUES ('${id}', '2026-11-20', ${String(cents)}, 'posted', 'typed', 0, 'Transfer from savings', 'gomez', 'gomez', '2026-11-20T12:00:00Z', '2026-11-20T12:00:00Z', 'savings in', ${note === null ? "NULL" : `'${note}'`}, ${privateBy === undefined ? "NULL" : `'${privateBy}'`})`,
			);
		await savingsIn("why-1", 40_000, "Furnace repair");
		await savingsIn("why-2", 10_000, null);
		await savingsIn("why-3", 7_000, "Surprise gift", "gomez");
		const admin = (await view()).savingsReasons;
		expect(admin.rows.map((r) => [r.reason, r.cents])).toEqual([
			["Furnace repair", 40_000],
			["Surprise gift", 7_000],
		]);
		expect(admin).toMatchObject({ noReasonCount: 1, privateCount: 0, totalCents: 57_000 });
		const reasons = (await view("", "morticia")).savingsReasons;
		expect(JSON.stringify(reasons)).not.toContain("Surprise gift");
		expect(reasons).toMatchObject({ privateCount: 1, privateCents: 7_000, totalCents: 57_000 });
	});
});
