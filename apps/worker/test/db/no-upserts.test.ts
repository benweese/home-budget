import { describe, expect, test } from "vitest";

// The REPLACE guards are triggers, but code shouldn't try in the first place. Only `settings` (a setting may be
// replaced) and `job_health` (one row, rewritten each run) may be upserted, and nothing in the Worker does it yet.
// If one of them needs it, name its file here and say why.
// - src/backup/format.ts: a migration seeds a `settings` row, so a restore into a freshly migrated database replaces
//   it (settings only; the dump test proves no other table is written that way).
const MAY_UPSERT: readonly string[] = ["src/backup/format.ts"];

const sources = import.meta.glob("../../src/**/*.ts", { query: "?raw", import: "default", eager: true });

describe("the Worker's source", () => {
	test("reads source files for this check", () => {
		expect(Object.keys(sources).length).toBeGreaterThan(8);
	});

	test("never writes with INSERT OR REPLACE, REPLACE INTO or an upsert (they'd delete or rewrite history)", () => {
		const forbidden =
			/\bOR\s+REPLACE\b|\bREPLACE\s+INTO\b|onConflictDoUpdate|onConflictDoNothing|\bON\s+CONFLICT\b/i;
		const offenders = Object.entries(sources)
			.filter(
				([file, text]) =>
					typeof text === "string" && forbidden.test(text) && !MAY_UPSERT.some((ok) => file.endsWith(ok)),
			)
			.map(([file]) => file);
		expect(offenders).toEqual([]);
	});
});
