import { describe, expect, test } from "vitest";
import { BackupError } from "../../src/backup/crypto.ts";
import { readManifest, renderDump, sqlLiteral, type TableRows } from "../../src/backup/format.ts";

describe("sqlLiteral (a value as SQL text that loads back as the same value)", () => {
	test("null, whole numbers (cents), decimals and negatives", () => {
		expect(sqlLiteral(null)).toBe("NULL");
		expect(sqlLiteral(0)).toBe("0");
		expect(sqlLiteral(-0)).toBe("0");
		expect(sqlLiteral(12_345)).toBe("12345");
		expect(sqlLiteral(-250)).toBe("-250");
		expect(sqlLiteral(Number.MAX_SAFE_INTEGER)).toBe("9007199254740991");
		expect(sqlLiteral(0.5)).toBe("0.5");
		expect(sqlLiteral(1e21)).toBe("1e+21");
	});

	test("text is quoted with its single quotes doubled", () => {
		expect(sqlLiteral("groceries")).toBe("'groceries'");
		expect(sqlLiteral("")).toBe("''");
		expect(sqlLiteral("Morticia's note")).toBe("'Morticia''s note'");
		expect(sqlLiteral("'; DROP TABLE people; --")).toBe("'''; DROP TABLE people; --'");
		expect(sqlLiteral("emoji 🎃 and accents é")).toBe("'emoji 🎃 and accents é'");
		expect(sqlLiteral("back\\slash")).toBe("'back\\slash'");
	});

	test("text with a line break, tab, NUL or other control character is written as hex, so every statement stays on one line", () => {
		expect(sqlLiteral("a\nb")).toBe("CAST(X'610A62' AS TEXT)");
		expect(sqlLiteral("a\r\nb")).toBe("CAST(X'610D0A62' AS TEXT)");
		expect(sqlLiteral("tab\there")).toBe("CAST(X'7461620968657265' AS TEXT)");
		expect(sqlLiteral("nul\0")).toBe("CAST(X'6E756C00' AS TEXT)");
		expect(sqlLiteral("del\x7f")).toBe("CAST(X'64656C7F' AS TEXT)");
		expect(sqlLiteral("é\n")).toBe("CAST(X'C3A90A' AS TEXT)");
	});

	test("binary data (what D1 hands back for a blob) is hex", () => {
		expect(sqlLiteral([0, 1, 255])).toBe("X'0001FF'");
		expect(sqlLiteral(new Uint8Array([171, 205]).buffer)).toBe("X'ABCD'");
		expect(sqlLiteral([])).toBe("X''");
	});

	test.each([
		undefined,
		true,
		1n,
		Number.NaN,
		Infinity,
		-Infinity,
		{},
		() => 1,
		[1.5],
		[256],
		[-1],
		Symbol("x"),
	])("a value that is not text, a number, null or bytes (%s) throws without printing it", (value) => {
		expect(() => sqlLiteral(value)).toThrow(expect.objectContaining({ code: "unsupported_value" }));
		expect(() => sqlLiteral(value)).toThrow(BackupError);
	});
});

const tables: TableRows[] = [
	{
		name: "people",
		columns: ["id", "name"],
		rows: [
			["p1", "Gomez"],
			["p2", "Morticia's"],
		],
	},
	{ name: "settings", columns: ["key", "value"], rows: [] },
	{ name: "entries", columns: ["id", "cents", "note"], rows: [["e1", -250, null]] },
];
const meta = {
	day: "2026-12-03",
	createdAt: "2026-12-03T09:00:00.000Z",
	migrations: ["0000_schema.sql", "0001_guards.sql"],
};

describe("renderDump", () => {
	const text = renderDump(meta, tables);
	const lines = text.split("\n");

	test("a header with the day, when it was made, the migrations and a row count per table, then the data", () => {
		expect(lines.slice(0, 8)).toEqual([
			"-- home-budget backup v1",
			"-- day: 2026-12-03",
			"-- created: 2026-12-03T09:00:00.000Z",
			"-- migrations: 0000_schema.sql,0001_guards.sql",
			"-- table people 2",
			"-- table settings 0",
			"-- table entries 1",
			"PRAGMA defer_foreign_keys = ON;",
		]);
	});

	test("only settings rows replace what a migration already seeded; every other table is a plain INSERT", () => {
		const seeded = renderDump(meta, [
			{ name: "settings", columns: ["key", "value"], rows: [["k", "v"]] },
			{ name: "job_health", columns: ["id"], rows: [["j"]] },
			{ name: "people", columns: ["id"], rows: [["p"]] },
		]).split("\n");
		expect(seeded).toContain(`INSERT OR REPLACE INTO "settings" ("key", "value") VALUES ('k', 'v');`);
		expect(seeded).toContain(`INSERT INTO "job_health" ("id") VALUES ('j');`);
		expect(seeded).toContain(`INSERT INTO "people" ("id") VALUES ('p');`);
	});

	test("one INSERT per row, one per line, in the tables' order, columns named", () => {
		expect(lines.slice(8)).toEqual([
			`INSERT INTO "people" ("id", "name") VALUES ('p1', 'Gomez');`,
			`INSERT INTO "people" ("id", "name") VALUES ('p2', 'Morticia''s');`,
			`INSERT INTO "entries" ("id", "cents", "note") VALUES ('e1', -250, NULL);`,
			"",
		]);
	});

	test("every line is a comment, the PRAGMA or one whole statement", () => {
		for (const line of lines.filter((l) => l !== "")) {
			expect(line.startsWith("-- ") || line.startsWith("PRAGMA ") || /^INSERT INTO ".+;$/.test(line)).toBe(
				true,
			);
		}
	});

	test("no row's text can add a line to the file", () => {
		const nasty = renderDump(meta, [
			{
				name: "people",
				columns: ["id"],
				rows: [["x'); DROP TABLE people;\n-- table people 99\nINSERT INTO t VALUES ('y"]],
			},
		]);
		expect(nasty.split("\n").filter((l) => l !== "")).toHaveLength(7);
		expect(readManifest(nasty)?.tables).toEqual([{ name: "people", rows: 1 }]);
	});

	test.each(["bad name", 'a"b', "", "1x", "x;y", "a-b"])(
		"a table or column name that isn't plain (%j) throws",
		(name) => {
			expect(() => renderDump(meta, [{ name, columns: ["id"], rows: [["1"]] }])).toThrow(BackupError);
			expect(() => renderDump(meta, [{ name: "people", columns: [name], rows: [["1"]] }])).toThrow(
				BackupError,
			);
		},
	);

	test("a row with a different number of values than columns throws", () => {
		expect(() => renderDump(meta, [{ name: "people", columns: ["id", "name"], rows: [["p1"]] }])).toThrow(
			BackupError,
		);
	});
});

describe("readManifest", () => {
	test("reads back what the header says", () => {
		expect(readManifest(renderDump(meta, tables))).toEqual({
			day: "2026-12-03",
			createdAt: "2026-12-03T09:00:00.000Z",
			migrations: ["0000_schema.sql", "0001_guards.sql"],
			tables: [
				{ name: "people", rows: 2 },
				{ name: "settings", rows: 0 },
				{ name: "entries", rows: 1 },
			],
		});
	});

	test("no migrations is an empty list", () => {
		expect(readManifest(renderDump({ ...meta, migrations: [] }, tables))?.migrations).toEqual([]);
	});

	test.each([
		"",
		"SELECT 1;",
		"-- some other file\n-- day: 2026-12-03",
		"-- home-budget backup v2\n-- day: 2026-12-03",
	])("text that isn't this format (%j) gives nothing", (text) => {
		expect(readManifest(text)).toBeUndefined();
	});

	test("a header with another format line is refused even when every other line is there", () => {
		expect(readManifest(renderDump(meta, tables).replace("backup v1", "backup v2"))).toBeUndefined();
		expect(readManifest(renderDump(meta, tables).replace("-- home-budget", "-- other"))).toBeUndefined();
	});

	test("only the header counts: a table line further down is data, not a count", () => {
		const text = `${renderDump(meta, tables)}-- table people 500\n`;
		expect(readManifest(text)?.tables).toHaveLength(3);
	});
});
