import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { recapViewSchema } from "@home-budget/core/wire";
import { call, refused, seedApi, sql } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03, so the recap is November's. Everything below is made up.
let made = 0;
/** A charge with one part in an envelope (or none), on a day, owned by a person or the household. */
const charge = async (
	date: string,
	cents: number,
	note: string,
	envelopeId: string | null,
	owner = "gomez",
	privateBy: string | null = null,
): Promise<void> => {
	made += 1;
	const id = `recap-${String(made).padStart(3, "0")}`;
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at, private_by)
		 VALUES ('${id}', '${date}', -${String(cents)}, 'posted', 'typed', 0, '${note}', '${owner}', 'gomez', '${date}T12:00:00Z', '${date}T12:00:00Z', ${privateBy === null ? "NULL" : `'${privateBy}'`})`,
	);
	if (envelopeId !== null) {
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('${id}', 0, '${envelopeId}', ${String(cents)})`,
		);
	}
};
const count = async (table: string): Promise<number> =>
	(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? -1;

const view = async (query = "", as: "gomez" | "morticia" = "gomez", now?: string) => {
	const res = await call(`/api/recap${query}`, { as, ...(now === undefined ? {} : { now }) });
	expect(res.status).toBe(200);
	return recapViewSchema.parse(await res.json());
};

describe("GET /api/recap", () => {
	test("answers both people, refuses nobody signed in, and reads without writing", async () => {
		await charge("2026-11-05", 20_000, "Graveside Grocer", "groceries", "gomez");
		await charge("2026-11-08", 5_000, "Hemlock & Co.", "shopping", "morticia");
		await charge("2026-11-20", 1_500, "Corner Kiosk", null, "household");
		const before = { entries: await count("entries"), audit: await count("audit_log") };
		expect((await call("/api/recap", { as: "morticia" })).status).toBe(200);
		const res = await call("/api/recap", { as: "gomez" });
		expect(res.headers.get("Cache-Control")).toBe("no-store");
		const parsed = recapViewSchema.parse(await res.json());
		expect(parsed).toMatchObject({
			today: "2026-12-03",
			month: "2026-11",
			label: "November 2026",
			current: false,
		});
		expect(parsed.totalCents).toBeGreaterThanOrEqual(26_500);
		expect(parsed.flex.spentCents).toBeGreaterThanOrEqual(1_500);
		const who = Object.fromEntries(parsed.whoSpent.map((o) => [o.ownerId, o.spentCents]));
		expect(who["gomez"]).toBeGreaterThanOrEqual(20_000);
		expect(who["morticia"]).toBeGreaterThanOrEqual(5_000);
		expect(who["household"]).toBeGreaterThanOrEqual(1_500);
		expect(parsed.whoSpent.find((o) => o.ownerId === "gomez")).toMatchObject({ name: "Gomez", person: true });
		expect((await call("/api/recap")).status).toBe(401);
		expect({ entries: await count("entries"), audit: await count("audit_log") }).toEqual(before);
	});

	test("takes the month and the owner from the query", async () => {
		const december = await view("?month=2026-12");
		expect(december).toMatchObject({ month: "2026-12", current: true, days: 3 });
		const hers = await view("?owner=morticia");
		expect(hers).toMatchObject({ ownerId: "morticia", ownerName: "Morticia" });
		expect(hers.whoSpent.map((o) => o.ownerId)).toEqual(["morticia"]);
		const house = await view("?owner=household&month=2026-11");
		expect(house.whoSpent.map((o) => o.ownerId)).toEqual(["household"]);
		// A month before the first entry has no history; the clock moves "last month".
		expect((await view("?month=2020-01")).state).toBe("no-history");
		expect((await view("", "gomez", "2027-02-10T15:00:00Z")).month).toBe("2027-01");
	});

	test("refuses what is not a month, a month that has not started, an unknown person, or any other query", async () => {
		for (const query of [
			"?month=2026-13",
			"?month=2026-1",
			"?month=26-11",
			"?month=",
			"?month=2026-11-01",
			"?owner=",
			"?owner=a%20b",
			"?owner=%3Cscript%3E",
			"?other=1",
		]) {
			expect(await refused(await call(`/api/recap${query}`, { as: "gomez" })), query).toMatchObject({
				status: 400,
				code: "invalid_request",
			});
		}
		const future = await refused(await call("/api/recap?month=2027-01", { as: "morticia" }));
		expect(future).toMatchObject({ status: 400, code: "invalid_request" });
		expect(future.issues?.at(0)).toEqual({ path: "month", message: "Use a month up to 2026-12." });
		const stranger = await refused(await call("/api/recap?owner=nobody-here", { as: "gomez" }));
		expect(stranger).toMatchObject({ status: 400, code: "invalid_request" });
		expect(stranger.issues?.at(0)?.path).toBe("owner");
	});

	test("counts a private envelope and a purchase ticked Private under their owner, and names neither", async () => {
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('recap-secret', 'Fester recap surprise', 'recapsecret', 'budget', 'custom', '2026-11-01', '2026-11-30', 15000, 1, 0, 'morticia', '2026-11-01T00:00:00Z')`,
		);
		await charge("2026-11-10", 31_300, "Cobweb Boutique", "recap-secret", "morticia");
		await charge("2026-11-11", 4_100, "Hush Hush Gifts", "eatingout", "morticia", "morticia");
		const gomez = await view("", "gomez");
		const text = JSON.stringify(gomez);
		expect(text).not.toMatch(/Fester recap|Cobweb|Hush|recapsecret/i);
		expect(gomez.envelopes.find((e) => e.hidden)).toMatchObject({ name: "Private", spentCents: 31_300 });
		expect(gomez.privateStore?.spentCents).toBeGreaterThanOrEqual(35_400);
		expect(gomez.whoSpent.find((o) => o.ownerId === "morticia")?.spentCents).toBeGreaterThanOrEqual(35_400);
		const morticia = await view("", "morticia");
		expect(morticia.envelopes.find((e) => e.id === "recap-secret")).toMatchObject({
			name: "Fester recap surprise",
			hidden: false,
		});
		expect(morticia.stores.some((s) => s.name === "Hush Hush Gifts")).toBe(true);
	});
});
