import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { persistAutoEnd } from "../../src/api/recurring-writes.ts";
import { parseIsoDate } from "@home-budget/core";
import { createDb } from "../../src/db/index.ts";
import { endMortgageSetAsides } from "../../src/jobs/mortgage-changeover.ts";
import { localBindings, seedApi, sql } from "../api/helpers.ts";
import app from "../../src/index.ts";
import { keepHealthFresh } from "./fresh-health.ts";
import { beforeAll } from "vitest";

seedApi();
beforeAll(() => keepHealthFresh({ backup: true }));

const NOW = new Date("2026-12-03T15:00:00Z");
const db = () => createDb(env.DB);
const item = async (name: string) =>
	(await env.DB.prepare("SELECT id, end_date, archived_at FROM recurring WHERE name = ?")
		.bind(name)
		.first<{ id: string; end_date: string | null; archived_at: string | null }>()) ?? undefined;
const lines = async (id: string) =>
	(
		await env.DB.prepare(
			"SELECT actor_kind, actor_id, action, before, after FROM audit_log WHERE table_name = 'recurring' AND record_id = ?",
		)
			.bind(id)
			.all<{ actor_kind: string; actor_id: string | null; action: string; before: string; after: string }>()
	).results;

describe("the change-over to the Escrow split", () => {
	test("the hourly tick ends the old mortgage set-aside, once, and writes one system line", async () => {
		const before = await item("Mortgage set-aside");
		expect(before?.end_date).toBeNull();
		await app.scheduled({ scheduledTime: NOW.getTime() }, localBindings());
		const after = await item("Mortgage set-aside");
		expect(after?.end_date).toBe("2026-12-02");
		expect(after?.archived_at).toBeNull();
		const written = await lines(after?.id ?? "");
		expect(written).toHaveLength(1);
		expect(written[0]).toMatchObject({ actor_kind: "system", actor_id: null, action: "update" });
		expect(JSON.parse(written[0]?.before ?? "")).toEqual({ endDate: null });
		expect(JSON.parse(written[0]?.after ?? "")).toEqual({
			endDate: "2026-12-02",
			auto: true,
			why: "mortgage split",
		});
		// A second tick finds nothing to end and writes nothing.
		await app.scheduled({ scheduledTime: NOW.getTime() + 3_600_000 }, localBindings());
		expect(await lines(after?.id ?? "")).toHaveLength(1);
		// The paycheck and the other bills were not touched.
		expect((await item("Gomez's dividends"))?.end_date).toBeNull();
	});

	test("ends nothing when run again directly, and does not touch an item a person already ended earlier", async () => {
		expect(await endMortgageSetAsides(db(), NOW)).toBe(0);
	});

	test("an end that went stale (someone changed the item first) writes nothing", async () => {
		const row = await item("Mortgage set-aside");
		const id = row?.id ?? "";
		const clock = {
			now: new Date(NOW.getTime() + 60_000),
			today: parseIsoDate("2026-12-03"),
			timeZone: "UTC",
			overridden: true,
		};
		await sql(`UPDATE recurring SET end_date = '2026-12-01' WHERE id = '${id}'`);
		const before = (await lines(id)).length;
		// It was read as having no end, but now has one: the write is refused.
		const read = {
			name: "Mortgage set-aside",
			amountCents: -72_500,
			kind: "fixed" as const,
			schedule: {
				unit: "week" as const,
				every: 2,
				weekday: 5 as const,
				start: parseIsoDate("2026-01-02"),
				shift: "before" as const,
			},
		};
		expect(await persistAutoEnd(db(), id, clock.today, read, clock, "mortgage split")).toBe(false);
		expect((await lines(id)).length).toBe(before);
		expect((await item("Mortgage set-aside"))?.end_date).toBe("2026-12-01");
		// Nor does it write when a person changed the amount (a field other than the end day) since it was read.
		await sql(`UPDATE recurring SET end_date = NULL, amount_cents = -1 WHERE id = '${id}'`);
		expect(await persistAutoEnd(db(), id, clock.today, read, clock, "mortgage split")).toBe(false);
		expect((await lines(id)).length).toBe(before);
		// Put it back as the first test left it: ended the day before.
		await sql(`UPDATE recurring SET amount_cents = -72500, end_date = '2026-12-02' WHERE id = '${id}'`);
	});

	test("keeps the set-asides while the Escrow isn't in force", async () => {
		await sql(`INSERT INTO recurring (id, name, amount_cents, kind, paycheck, unit, every, weekday, day_of_month, last_day, start_date, end_date, shift, created_at, archived_at, subkind)
			VALUES ('mortage-two', 'Mortgage set-aside two', -50000, 'fixed', NULL, 'week', 2, 5, NULL, 0, '2026-01-02', NULL, 'before', '2026-12-03T00:00:00.000Z', NULL, NULL)`);
		await sql(
			`INSERT INTO settings (key, effective_from, value, label, notes) VALUES ('escrow', '2026-12-04', '0', 'Escrow', '')`,
		);
		// Today is before the Escrow's change, so it is still in force: the new item is ended.
		expect(await endMortgageSetAsides(db(), NOW)).toBe(1);
		// Later the Escrow is $0: nothing is ended, and a new item stays.
		await sql(`UPDATE recurring SET end_date = NULL WHERE id = 'mortage-two'`);
		expect(await endMortgageSetAsides(db(), new Date("2026-12-10T15:00:00Z"))).toBe(0);
		expect((await item("Mortgage set-aside two"))?.end_date).toBeNull();
	});
});
