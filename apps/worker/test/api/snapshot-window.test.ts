import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { addDays, dashboardHome, parseIsoDate, partnerHome, type PartnerSnapshot } from "@home-budget/core";
import { dashboardSnapshotSchema, partnerSnapshotSchema } from "@home-budget/core/wire";
import { call, client, NOW, ok, seedApi } from "./helpers.ts";

seedApi();

const now = new Date(NOW);
// Before every window the seed has (its earliest custom envelope starts Oct 1).
const OLD_FROM = parseIsoDate("2025-01-01");

const read = async (path: string, as: "gomez" | "morticia") => {
	const res = await call(path, { as });
	expect(res.status).toBe(200);
	const text = await res.text();
	return { text, json: JSON.parse(text) as unknown };
};

/** A year and a half of old, posted bank lines (each spending from the Groceries envelope), in a few statements. */
async function addOldHistory(): Promise<number> {
	const days = 600;
	const rows: string[] = [];
	const parts: string[] = [];
	for (let i = 0; i < days; i++) {
		const date = addDays(OLD_FROM, i);
		const id = `old-${String(i)}`;
		rows.push(
			`('${id}', '${date}', -1250, 'posted', 'bank', 1, 'Old store ${String(i % 9)}', 'household', '${date}T12:00:00Z', '${date}T12:00:00Z')`,
		);
		parts.push(`('${id}', 0, 'groceries', 1250)`);
	}
	const head = `INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at) VALUES `;
	const partHead = `INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES `;
	for (let at = 0; at < days; at += 200) {
		await env.DB.prepare(head + rows.slice(at, at + 200).join(",")).run();
		await env.DB.prepare(partHead + parts.slice(at, at + 200).join(",")).run();
	}
	return days;
}

describe("the page snapshots carry only the entries the pages can read", () => {
	test("years of old Posted history change no number and send no old entry", async () => {
		const before = {
			partner: await read("/api/snapshot/partner", "morticia"),
			dashboard: await read("/api/snapshot/dashboard", "gomez"),
		};
		const count = await addOldHistory();
		// The old unposted one still counts (it is past due), so it must come along.
		await env.DB.prepare(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
			 VALUES ('old-planned', '2025-02-02', -500, 'planned', 'typed', 0, 'Never posted', 'household', '2025-02-01T00:00:00Z', '2025-02-01T00:00:00Z')`,
		).run();
		const after = {
			partner: await read("/api/snapshot/partner", "morticia"),
			dashboard: await read("/api/snapshot/dashboard", "gomez"),
		};

		const partner = partnerSnapshotSchema.parse(after.partner.json);
		// None of the 600 old Posted lines comes (the seed's earliest custom envelope starts in October); the unposted one does.
		expect(partner.ledger.entries.some((e) => e.id.startsWith("old-") && e.id !== "old-planned")).toBe(false);
		expect(partner.ledger.entries.some((e) => e.id === "old-planned")).toBe(true);
		// So the response is the size it was, plus that one entry: not 600 entries bigger.
		expect(after.partner.text.length - before.partner.text.length).toBeLessThan(400);

		// Same numbers: take away the one unposted entry (it is meant to count) and the snapshots are identical.
		const withoutPlanned = <S extends PartnerSnapshot>(s: S): S => ({
			...s,
			ledger: { ...s.ledger, entries: s.ledger.entries.filter((e) => e.id !== "old-planned") },
		});
		const partnerBefore = partnerSnapshotSchema.parse(before.partner.json);
		const dashBefore = dashboardSnapshotSchema.parse(before.dashboard.json);
		const dashAfter = dashboardSnapshotSchema.parse(after.dashboard.json);
		expect(withoutPlanned(partner)).toEqual(partnerBefore);
		expect(withoutPlanned(dashAfter)).toEqual(dashBefore);
		// And the pages' own view models agree.
		expect(partnerHome(withoutPlanned(partner), now)).toEqual(partnerHome(partnerBefore, now));
		expect(dashboardHome(withoutPlanned(dashAfter), now)).toEqual(dashboardHome(dashBefore, now));
		expect(count).toBe(600);
	});

	// Runs after the test above, which adds the old history to this file's database.
	test("the entries route still reads the old history (only the snapshots are trimmed)", async () => {
		const api = client("gomez");
		const res = await api.api.entries.$get({ query: { from: "2025-03-01", to: "2025-03-31" } });
		const body = ok(res, await res.json());
		expect(body.entries.length).toBeGreaterThan(20);
	});
});
