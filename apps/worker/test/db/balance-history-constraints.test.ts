import { describe, expect, test } from "vitest";
import { count, failure, sqlRun } from "./helpers.ts";

type Row = Record<string, string | number | null>;

const AT = "2026-12-04T22:00:00.000Z";

const insert = (over: Row = {}) => {
	const row: Row = {
		kind: "debt",
		item_id: "debt-1",
		day: "2026-12-04",
		cents: 100,
		as_of: "2026-12-04",
		updated_at: AT,
		...over,
	};
	const columns = Object.keys(row);
	return sqlRun(
		`INSERT INTO balance_history (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
		...Object.values(row),
	);
};

describe("a recorded balance (MR-642)", () => {
	test("is one figure for one thing on one day", async () => {
		await insert();
		await insert({ kind: "account", cents: -5 });
		await insert({ kind: "college", day: "2026-12-05" });
		expect(await count("balance_history")).toBe(3);
		expect(await failure(() => insert({ cents: 200 }))).toContain("never replaced");
	});

	test("holds only what the rules allow", async () => {
		const bad: Row[] = [
			{ kind: "retirement" },
			{ item_id: null },
			{ day: "2026-13-01" },
			{ day: null },
			{ cents: 1.5 },
			{ cents: null },
			{ as_of: "December" },
			{ as_of: null },
			{ updated_at: "2026-12-04" },
			{ updated_at: null },
		];
		for (const over of bad) {
			expect(await failure(() => insert({ item_id: "debt-bad", ...over })), JSON.stringify(over)).not.toBe(
				"",
			);
		}
	});

	test("may have its figure rewritten, but not what it is for or its day", async () => {
		await insert({ item_id: "debt-2" });
		await sqlRun("UPDATE balance_history SET cents = 7 WHERE item_id = 'debt-2'");
		for (const change of ["kind = 'college'", "item_id = 'debt-3'", "day = '2026-12-06'"]) {
			expect(
				await failure(() => sqlRun(`UPDATE balance_history SET ${change} WHERE item_id = 'debt-2'`)),
				change,
			).toContain("keeps what it is for");
		}
	});

	test("is never deleted", async () => {
		expect(await failure(() => sqlRun("DELETE FROM balance_history"))).toContain("never deleted");
	});
});
