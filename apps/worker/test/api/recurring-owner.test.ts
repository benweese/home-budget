import { beforeAll, describe, expect, test } from "vitest";
import { partnerSnapshotSchema } from "@home-budget/core/wire";
import { call, seedApi, sql } from "./helpers.ts";

seedApi();

// An alias names Morticia as the usual owner of "gallery" lines; another says the household owns "crypt insurance".
beforeAll(async () => {
	await sql(
		`INSERT INTO aliases (id, match, merchant, owner, created_at)
		 VALUES ('alias-gallery', 'gallery', 'Morticia''s Gallery', 'morticia', '2026-12-01T00:00:00Z'),
		        ('alias-crypt', 'crypt insurance', 'Crypt Insurance', 'household', '2026-12-01T00:00:00Z')`,
	);
});

const ledgerRecurring = async (as: "gomez" | "morticia") => {
	const res = await call("/api/snapshot/partner", { as });
	expect(res.status).toBe(200);
	return partnerSnapshotSchema.parse(await res.json()).ledger.recurring;
};

describe("a recurring item's owner in the page snapshots (MR-182)", () => {
	test("is the usual owner of the alias its name fits, for the Admin and for a Member", async () => {
		for (const as of ["gomez", "morticia"] as const) {
			const items = await ledgerRecurring(as);
			const owner = (name: string) => items.find((r) => r.name === name)?.ownerId;
			expect(owner("Morticia's gallery")).toBe("morticia");
			expect(owner("Crypt insurance")).toBe("household");
			// No alias fits: no owner at all, not the household.
			expect(owner("Gomez's dividends")).toBeUndefined();
		}
	});

	test("an archived alias gives nobody's owner", async () => {
		await sql(`UPDATE aliases SET archived_at = '2026-12-02T00:00:00Z' WHERE id = 'alias-gallery'`);
		const items = await ledgerRecurring("gomez");
		expect(items.find((r) => r.name === "Morticia's gallery")?.ownerId).toBeUndefined();
	});
});
