import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { MAX_DUMP_BYTES } from "../src/backup/format.ts";
import { DUMP_TABLES } from "../src/backup/tables.ts";
import { KEEP_DAILY, KEEP_WEEKLY } from "../src/backup/names.ts";
import { buildConfig } from "./generate-config-lib.ts";

const read = (...parts: string[]) =>
	readFileSync(path.join(import.meta.dirname, "..", "..", "..", ...parts), "utf8");
const UUID = "00000000-0000-4000-8000-000000000000";
const inputs = {
	databaseId: UUID,
	teamDomain: "https://example-team.cloudflareaccess.com",
	policyAud: "a".repeat(64),
} as const;

describe("the restore drill's row count file", () => {
	const sql = read("apps", "worker", "scripts", "backup-counts.sql");

	test("counts every table the backup dumps, once, in the same order, and nothing else", () => {
		const counted = [
			...sql.matchAll(/^SELECT '([a-z_]+)' AS table_name, count\(\*\) AS row_count FROM ([a-z_]+);$/gm),
		];
		expect(counted.map((m) => m[1])).toEqual([...DUMP_TABLES]);
		expect(counted.map((m) => m[2])).toEqual([...DUMP_TABLES]);
		const statements = sql.split("\n").filter((line) => line !== "" && !line.startsWith("--"));
		expect(statements).toHaveLength(DUMP_TABLES.length);
	});

	test("no statement joins several tables (D1 allows only a few terms in one compound SELECT)", () => {
		expect(sql).not.toMatch(/UNION/i);
	});
});

describe("the runbook and the deploy page say what the code does", () => {
	const runbook = read("docs", "ops-runbook.md");
	const deploy = read("docs", "deploy.md");

	test("the bucket names are the generated config's, in both pages", () => {
		for (const mode of ["demo", "production"] as const) {
			const bucket = buildConfig({ mode, ...inputs }).r2_buckets.at(0)?.bucket_name ?? "";
			expect(bucket).not.toBe("");
			expect(runbook, mode).toContain(`\`${bucket}\``);
			expect(deploy, mode).toContain(`\`${bucket}\``);
		}
	});

	test("the keep counts and the size limit match the code", () => {
		expect(runbook).toContain(
			`newest ${String(KEEP_DAILY)} daily copies and the newest ${String(KEEP_WEEKLY)} weekly copies`,
		);
		expect(runbook).toContain(`over ${String(MAX_DUMP_BYTES / 1024 / 1024)} MiB`);
	});

	test("the drill is marked not run on a real account, and the secret is named in the deploy steps", () => {
		expect(runbook).toMatch(/has not been run on a real account/i);
		expect(deploy).toContain("wrangler secret put BACKUP_KEY");
		expect(deploy).toContain("wrangler r2 bucket create");
	});

	test("neither page has a real-looking key, token or account value", () => {
		for (const text of [runbook, deploy]) {
			expect(text).not.toMatch(/[A-Za-z0-9+/]{43}=/);
			expect(text).not.toMatch(/\b[0-9a-f]{32}\b/);
		}
	});
});
