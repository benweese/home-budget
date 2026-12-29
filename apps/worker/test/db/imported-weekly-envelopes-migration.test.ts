import { env } from "cloudflare:workers";
import { setupBannerWords } from "@home-budget/core";
import { beforeAll, describe, expect, test } from "vitest";
import { createApiDataSource } from "../../../web/src/data/api-data-source.ts";
import { stubToken } from "../../../web/src/data/stub-token.ts";
import app from "../../src/index.ts";
import { localBindings, NOW } from "../api/helpers.ts";

// Migration 0067 marks the weekly envelopes that came from the one-time spreadsheet import as the standing ones. The import left
// `built_in` at its default (0), so the app did not count them: setup asked a household with no custom or fund envelope for one, and
// their weekly amount could not be changed. The test DB is already migrated, so the migration's own statements are run again over rows shaped like the
// import's.
const migration = env.TEST_MIGRATIONS.find((m) => m.name.includes("imported_weekly_envelopes"));

const run = async (): Promise<void> => {
	for (const query of migration?.queries ?? []) await env.DB.prepare(query).run();
};
const all = async <T>(sql: string): Promise<T[]> => (await env.DB.prepare(sql).all<T>()).results;

const gomez = () =>
	createApiDataSource({
		base: "http://localhost",
		token: stubToken("dev-gomez"),
		now: new Date(NOW),
		fetch: (input, init) => Promise.resolve(app.request(input, init, localBindings())),
	});

const AT = "2026-01-01T00:00:00.000Z";

beforeAll(async () => {
	await env.DB.batch(
		[
			`INSERT INTO people (id, name, role, tag, access_subject, created_at) VALUES ('gomez', 'Gomez', 'admin', 'gomez', 'dev-gomez', '${AT}')`,
			`INSERT INTO settings (key, effective_from, value, label) VALUES ('time_zone', '2026-01-01', 'America/Chicago', 'Time zone')`,
			// As the import wrote them: no built_in.
			`INSERT INTO envelopes (id, name, tag, kind, cadence, created_by, created_at) VALUES ('imp-groceries', 'Groceries', 'groceries', 'budget', 'weekly', 'gomez', '${AT}')`,
			`INSERT INTO envelopes (id, name, tag, kind, cadence, created_by, created_at) VALUES ('imp-shopping', 'Shopping', 'shopping', 'budget', 'weekly', 'gomez', '${AT}')`,
			`INSERT INTO envelope_weekly_amounts (envelope_id, effective_from, cents) VALUES ('imp-groceries', '2026-01-06', 10000)`,
			`INSERT INTO envelope_weekly_amounts (envelope_id, effective_from, cents) VALUES ('imp-shopping', '2026-01-06', 5000)`,
		].map((q) => env.DB.prepare(q)),
	);
});

const envelopeWords = async () => {
	const source = await gomez();
	return setupBannerWords({
		recurring: undefined,
		envelopes: await source.envelopesEditorSnapshot(),
		settings: await source.settingsSnapshot(),
	});
};

// The other thing the flag gates: the admin changing a weekly envelope's amount.
const changeAmount = async (requestId: string) => {
	const source = await gomez();
	const found = (await source.envelopesEditorSnapshot()).envelopes.find((e) => e.id === "imp-groceries");
	return source.saveWeeklyAmount("imp-groceries", {
		requestId,
		version: found?.version ?? -1,
		cents: 12_000,
		start: "next-week",
	});
};

describe("migration 0067: imported weekly envelopes are the standing ones", () => {
	test("is there", () => {
		expect(migration?.queries.length).toBeGreaterThan(0);
	});

	test("before it, setup asks for an envelope and the amounts are locked", async () => {
		expect((await envelopeWords())?.body).toContain("envelopes");
		expect(await changeAmount("imported-weekly-0001")).toMatchObject({ kind: "blocked" });
	});

	test("after it, nothing is asked for, and running it again changes nothing", async () => {
		await run();
		expect(await envelopeWords()).toBeUndefined();
		const lines = () =>
			all<{ record_id: string; actor_kind: string; action: string; before: string; after: string }>(
				"SELECT record_id, actor_kind, action, before, after FROM audit_log WHERE table_name = 'envelopes' ORDER BY record_id",
			);
		const written = await lines();
		expect(written.map((l) => [l.record_id, l.actor_kind, l.action])).toEqual([
			["imp-groceries", "system", "update"],
			["imp-shopping", "system", "update"],
		]);
		expect(JSON.parse(written[0]?.before ?? "null")).toEqual({ built_in: 0 });
		expect(JSON.parse(written[0]?.after ?? "null")).toEqual({ built_in: 1 });
		await run();
		expect(await lines()).toHaveLength(2);
		expect(await changeAmount("imported-weekly-0002")).toMatchObject({ kind: "saved" });
	});

	test("it leaves custom, closed and archived envelopes alone", async () => {
		await env.DB.batch(
			[
				`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, created_by, created_at) VALUES ('picnic', 'Picnic', 'picnic', 'budget', 'custom', '2026-12-01', '2026-12-31', 5000, 'gomez', '${AT}')`,
				`INSERT INTO envelopes (id, name, tag, kind, cadence, closed_on, created_by, created_at) VALUES ('old-closed', 'Old closed', 'oldclosed', 'budget', 'weekly', '2026-02-01', 'gomez', '${AT}')`,
				`INSERT INTO envelopes (id, name, tag, kind, cadence, archived_at, created_by, created_at) VALUES ('old-archived', 'Old archived', 'oldarchived', 'budget', 'weekly', '${AT}', 'gomez', '${AT}')`,
			].map((q) => env.DB.prepare(q)),
		);
		await run();
		expect(await all("SELECT id FROM envelopes WHERE built_in = 0 ORDER BY id")).toEqual([
			{ id: "old-archived" },
			{ id: "old-closed" },
			{ id: "picnic" },
		]);
	});
});
