import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { insightsViewSchema } from "@home-budget/core/wire";
import { call, refused, seedApi, sql } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03. Everything below is made up.
let made = 0;
/** A charge with one part in an envelope (or none), on a day; an extra column list adds a movement kind or a Private tick. */
const charge = async (
	date: string,
	cents: number,
	note: string,
	envelopeId: string | null,
	extra: { readonly movement?: string; readonly privateBy?: string; readonly status?: string } = {},
): Promise<void> => {
	made += 1;
	const id = `insight-${String(made).padStart(3, "0")}`;
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at, movement_kind, private_by)
		 VALUES ('${id}', '${date}', -${String(cents)}, '${extra.status ?? "posted"}', 'typed', 0, '${note}', 'gomez', 'gomez', '${date}T12:00:00Z', '${date}T12:00:00Z', ${extra.movement === undefined ? "NULL" : `'${extra.movement}'`}, ${extra.privateBy === undefined ? "NULL" : `'${extra.privateBy}'`})`,
	);
	if (envelopeId !== null) {
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('${id}', 0, '${envelopeId}', ${String(cents)})`,
		);
	}
};

const count = async (table: string): Promise<number> =>
	(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? -1;

const read = async (query = "", as: "gomez" | "morticia" = "gomez") => {
	const res = await call(`/api/insights${query}`, { as });
	return { res, body: await res.json() };
};

describe("GET /api/insights", () => {
	test("answers a Member as well as the Admin, refuses nobody signed in, and refuses a bad query before anything is read", async () => {
		expect((await call("/api/insights", { as: "morticia" })).status).toBe(200);
		expect((await call("/api/insights", { as: "gomez" })).status).toBe(200);
		expect((await call("/api/insights")).status).toBe(401);
		expect(await refused(await call("/api/insights?months=banana", { as: "morticia" }))).toMatchObject({
			status: 400,
			code: "invalid_request",
		});
	});

	test("answers with a view the page's schema accepts, never stores, and leaves money movements out", async () => {
		await charge("2026-10-05", 8_000, "Graveside Grocer", "groceries");
		await charge("2026-11-05", 9_000, "Graveside Grocer", "groceries");
		await charge("2026-12-02", 12_000, "Graveside Grocer", "groceries");
		await charge("2026-11-20", 99_000, "Transfer to trust", null, { movement: "hobby transfer" });
		const before = { entries: await count("entries"), audit: await count("audit_log") };
		const { res, body } = await read("?months=3");
		expect(res.status).toBe(200);
		expect(res.headers.get("Cache-Control")).toBe("no-store");
		const view = insightsViewSchema.parse(body);
		expect(view.today).toBe("2026-12-03");
		expect(view.months.map((m) => m.month)).toEqual(["2026-10", "2026-11", "2026-12"]);
		expect(view.compare.available).toBe(true);
		expect(view.byStore.find((s) => s.name === "Graveside Grocer")?.thisCents).toBeGreaterThanOrEqual(12_000);
		expect(JSON.stringify(view)).not.toContain("Transfer to trust");
		// November holds the $90.00 grocery run and not the $990.00 transfer.
		expect(view.months.find((m) => m.month === "2026-11")?.totalCents).toBeLessThan(99_000);
		expect({ entries: await count("entries"), audit: await count("audit_log") }).toEqual(before);
	});

	test("reads only the months asked for, but still knows where the history began", async () => {
		await charge("2026-01-15", 77_700, "Old Hardware Co", "shopping");
		const view = insightsViewSchema.parse((await read("?months=3")).body);
		expect(view.history.firstDay).toBe("2026-01-15");
		expect(view.months).toHaveLength(3);
		expect(JSON.stringify(view)).not.toContain("Old Hardware Co");
		const wide = insightsViewSchema.parse((await read("?months=12")).body);
		expect(wide.months.at(0)?.month).toBe("2026-01");
		expect(wide.trend.find((t) => t.id === "shopping")?.totalCents).toBeGreaterThanOrEqual(77_700);
	});

	test("answers the same view for the same months to either role when nothing is private", async () => {
		const gomez = (await read("?months=3", "gomez")).body;
		const morticia = (await read("?months=3", "morticia")).body;
		const strip = (v: unknown): string => JSON.stringify(v);
		// Gomez's private train set is in the seed, so the two differ only in what is hidden: never in the totals.
		const a = insightsViewSchema.parse(gomez);
		const b = insightsViewSchema.parse(morticia);
		expect(strip(a.months)).toBe(strip(b.months));
		expect(strip(a.compare)).toBe(strip(b.compare));
	});

	test("shows another person's private envelope as Private with its amount, to either person, and never names what was bought", async () => {
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('surprise', 'Fester surprise', 'surprise', 'budget', 'custom', '2026-11-01', '2026-12-31', 15000, 1, 0, 'morticia', '2026-11-01T00:00:00Z')`,
		);
		await sql(
			`INSERT INTO aliases (id, match, merchant, envelope_id, created_at)
			 VALUES ('alias-cobweb', 'Cobweb', 'Cobweb Boutique', 'surprise', '2026-11-01T00:00:00Z')`,
		);
		await charge("2026-12-02", 31_300, "Cobweb Boutique #surprise", "surprise");
		await charge("2026-12-02", 2_200, "Cobweb Boutique", null);
		await charge("2026-12-02", 4_100, "Hush Hush Gifts", "eatingout", { privateBy: "morticia" });
		await charge("2026-12-02", 6_500, "Gomez Model Trains Ltd", "trains");

		const gomez = JSON.stringify((await read("?months=3", "gomez")).body);
		expect(gomez).not.toMatch(/Fester surprise|Cobweb|Boutique|Hush|surprise/i);
		const g = insightsViewSchema.parse(JSON.parse(gomez));
		expect(g.byEnvelope.find((r) => r.hidden)).toMatchObject({ name: "Private", thisCents: 31_300 });
		expect(g.byEnvelope.find((r) => r.id === "eatingout")?.thisCents).toBeGreaterThanOrEqual(4_100);
		expect(g.byStore.find((s) => s.hidden)).toMatchObject({ name: "Private purchases" });
		expect(g.trend.some((t) => t.hidden && t.name === "Private")).toBe(true);
		// Gomez's own private envelope is named to him.
		expect(g.byEnvelope.find((r) => r.id === "trains")).toMatchObject({
			name: "Gomez's train set",
			hidden: false,
		});

		// Morticia (a Member) reads her own envelope and purchase by name, and Gomez's as Private.
		const morticia = insightsViewSchema.parse((await read("?months=3", "morticia")).body);
		expect(morticia.byEnvelope.find((r) => r.id === "surprise")).toMatchObject({
			name: "Fester surprise",
			hidden: false,
			thisCents: 31_300,
		});
		// The seed has a $129.00 train-set charge on Dec 2 as well as the $65.00 added here.
		expect(morticia.byEnvelope.find((r) => r.hidden && r.id !== "surprise")).toMatchObject({
			name: "Private",
			thisCents: 12_900 + 6_500,
		});
		expect(JSON.stringify(morticia)).not.toMatch(/train set|Model Rail|Gomez Model/i);
		expect(morticia.byStore.some((s) => s.name === "Hush Hush Gifts")).toBe(true);
	});

	test("tag totals (MR-276): sums this month by defined tag, and counts what the viewer may not read as Private without its tag", async () => {
		const baseline = insightsViewSchema.parse((await read("?months=3", "gomez")).body).tagTotals?.private;
		// A list row whose word is an envelope's keeps the envelope's meaning: it is not counted as the tag.
		await sql(
			`INSERT INTO tags (id, name, label, note, created_at) VALUES ('t-trains', 'trains', 'Trains', '', '2026-11-01T00:00:00Z')`,
		);
		await charge("2026-12-02", 800, "Models #trains", "eatingout");
		await charge("2026-12-01", 1_200, "Power #bill", "eatingout");
		await charge("2026-12-02", 3_000, "Birthday #bill #gift", "eatingout");
		await charge("2026-12-02", 5_400, "Florist #gift", "surprise");
		await charge("2026-12-02", 700, "Hush #gift", "eatingout", { privateBy: "morticia" });
		await charge("2026-11-20", 9_900, "Last month #bill", "eatingout");
		await charge("2026-12-02", 99_000, "Transfer to trust #bill", null, { movement: "hobby transfer" });
		const before = { entries: await count("entries"), audit: await count("audit_log") };

		const gomez = insightsViewSchema.parse((await read("?months=3", "gomez")).body);
		expect(gomez.tagTotals?.rows.map((r) => [r.label, r.count, r.outCents])).toEqual([
			["Bill", 2, 4_200],
			["Gift", 1, 3_000],
		]);
		// Another person's private envelope and a Private purchase: counted, never sorted by tag.
		expect(gomez.tagTotals?.rows.some((r) => r.label === "Trains")).toBe(false);
		// The two new lines (the florist's and the Private purchase) are added to what the seed already hid from him.
		expect(gomez.tagTotals?.private?.count).toBe((baseline?.count ?? 0) + 2);
		expect(gomez.tagTotals?.private?.outCents).toBe((baseline?.outCents ?? 0) + 6_100);
		expect(JSON.stringify(gomez.tagTotals)).not.toMatch(/Florist|Hush|surprise/i);

		const morticia = insightsViewSchema.parse((await read("?months=3", "morticia")).body);
		expect(morticia.tagTotals?.rows.map((r) => [r.label, r.count, r.outCents])).toEqual([
			["Gift", 3, 9_100],
			["Bill", 2, 4_200],
		]);
		// Her own florist and purchase are sorted by tag; only Gomez's private train set is Private to her.
		expect(morticia.tagTotals?.private?.outCents).toBeLessThan(gomez.tagTotals?.private?.outCents ?? 0);
		expect({ entries: await count("entries"), audit: await count("audit_log") }).toEqual(before);
	});

	test("refuses a months value outside 2 to 12, and any other query", async () => {
		for (const query of ["?months=1", "?months=13", "?months=2.5", "?months=", "?months=-3", "?other=1"]) {
			const res = await call(`/api/insights${query}`, { as: "gomez" });
			expect(await refused(res), query).toMatchObject({ status: 400, code: "invalid_request" });
		}
		expect((await call("/api/insights?months=2", { as: "gomez" })).status).toBe(200);
		expect((await call("/api/insights?months=12", { as: "gomez" })).status).toBe(200);
	});
});
