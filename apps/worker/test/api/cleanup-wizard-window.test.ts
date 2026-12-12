import { describe, expect, test } from "vitest";
import { WIZARD_LINE_LIMIT } from "@home-budget/core";
import { cleanupWizardSnapshotSchema } from "@home-budget/core/wire";
import { call, seedApi, sql } from "./helpers.ts";

seedApi();

/** `count` bank lines on one day, one name each (numbered), made by the database itself. */
const lines = (count: number, day: string, name: string) =>
	sql(
		`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${String(count)})
		 INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
		 SELECT '${name}-' || i, '${day}', -100, 'posted', 'bank', 0, '${name} ' || i, 'household', '2026-12-01T12:00:00Z', '2026-12-01T12:00:00Z' FROM n`,
	);

const read = async () => {
	const res = await call("/api/aliases/cleanup-wizard", { as: "gomez" });
	expect(res.status).toBe(200);
	return cleanupWizardSnapshotSchema.parse(await res.json());
};

describe("the wizard's read when the year holds more lines than it takes", () => {
	test("3000 lines are all read and nothing is said to be cut", async () => {
		// The seeded household already has some bank lines: top up to exactly the limit, the oldest on its own day.
		const seeded = (await read()).looked;
		await lines(WIZARD_LINE_LIMIT - seeded - 1, "2026-11-10", "NEWER");
		await lines(1, "2026-11-09", "OLDEST");
		const snap = await read();
		expect(snap.looked).toBe(WIZARD_LINE_LIMIT);
		expect(snap).toMatchObject({ truncated: false, since: "2025-12-03" });
	});

	test("one more line cuts the oldest, says so, and starts the read at the oldest line kept", async () => {
		await lines(1, "2026-02-01", "TOOOLD");
		const snap = await read();
		expect(snap.truncated).toBe(true);
		expect(snap.looked).toBe(WIZARD_LINE_LIMIT);
		// The oldest kept day, not a year back.
		expect(snap.since).toBe("2026-11-09");
		expect(JSON.stringify(snap)).not.toContain("TOOOLD");
	});
});
