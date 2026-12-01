import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { addamsSeedRows } from "../../src/db/seed.ts";
import { seedSql, sqlLiteral } from "../../src/db/seed-sql.ts";
import { expectSeeded, testDb } from "./helpers.ts";

describe("the seed as SQL (the local database script)", () => {
	test("is one statement per line, so `wrangler d1 execute --file` and D1's exec read it the same way", () => {
		const lines = seedSql()
			.split("\n")
			.filter((l) => !l.startsWith("--") && l !== "");
		expect(lines.length).toBeGreaterThan(80);
		for (const line of lines) expect(line).toMatch(/^INSERT INTO "[a-z_]+" \(.+\) VALUES \(.+\);$/);
	});

	test("fills an empty migrated database with exactly what the Drizzle seed holds", async () => {
		await env.DB.exec(seedSql());
		await expectSeeded(testDb(), addamsSeedRows());
	});

	test("never writes a delete, a drop or an update", () => {
		expect(seedSql()).not.toMatch(/\b(DELETE|DROP|UPDATE|ALTER)\b/);
	});
});

describe("sqlLiteral", () => {
	test("writes text with doubled quotes, whole numbers, booleans and NULL", () => {
		expect(sqlLiteral("O'Hara")).toBe("'O''Hara'");
		expect(sqlLiteral(-4200)).toBe("-4200");
		expect(sqlLiteral(true)).toBe("1");
		expect(sqlLiteral(false)).toBe("0");
		expect(sqlLiteral(null)).toBe("NULL");
	});

	test("refuses a fraction, a non-number-or-text value and a newline in text", () => {
		expect(() => sqlLiteral(12.5)).toThrow(RangeError);
		expect(() => sqlLiteral(Number.NaN)).toThrow(RangeError);
		expect(() => sqlLiteral({})).toThrow(TypeError);
		expect(() => sqlLiteral("two\nlines")).toThrow(RangeError);
	});
});
