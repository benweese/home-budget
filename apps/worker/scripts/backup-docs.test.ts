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

	test("the Cron Trigger the docs name is the one the generator writes, and no page still says it is missing", () => {
		const cron = buildConfig({ mode: "demo", ...inputs }).triggers.crons.at(0) ?? "";
		expect(cron).toBe("0 * * * *");
		expect(buildConfig({ mode: "production", ...inputs }).triggers.crons).toEqual([cron]);
		for (const [name, text] of [
			["deploy", deploy],
			["hourly-jobs", read("docs", "hourly-jobs.md")],
		] as const)
			expect(text, name).toContain(`\`${cron}\``);
		for (const [name, text] of [
			["runbook", runbook],
			["deploy", deploy],
			["hourly-jobs", read("docs", "hourly-jobs.md")],
			["threat-model", read("docs", "security", "threat-model.md")],
			["worker CLAUDE.md", read("apps", "worker", "CLAUDE.md")],
		] as const) {
			expect(text, name).not.toMatch(
				/isn't switched on|not in the generated config yet|doesn't set it yet|is not in any\s+config yet/i,
			);
			expect(text, name).not.toMatch(/failed night is not retried|is not retried that\s+day/i);
		}
	});

	test("the key is set before the first deploy: the key step comes before the deploy step, and the fallback is given", () => {
		const keyAt = deploy.indexOf("wrangler secret put BACKUP_KEY");
		const deployAt = deploy.indexOf("npx wrangler deploy -c wrangler.generated.jsonc");
		expect(keyAt).toBeGreaterThan(0);
		expect(keyAt).toBeLessThan(deployAt);
		expect(deploy).toMatch(/\*\*unconfirmed\*\*[^.]*\.[^]*deploy[^]*straight away/);
		expect(runbook).toContain("before the first deploy");
	});

	test("the drill's clean-up removes the generated file from apps/worker, and git ignores it", () => {
		expect(runbook).toMatch(/cd apps\/worker\s+rm restore-drill\.generated\.jsonc/);
		expect(read(".gitignore")).toMatch(/^\*\.generated\.jsonc$/m);
		expect(read(".gitignore")).toMatch(/^restore-drill\.generated\.jsonc$/m);
	});

	test("the runbook names the gaps: no alert if the backup silently doesn't run, logs that grow, an unmeasured size", () => {
		expect(runbook).toMatch(/Nothing tells you if the backup silently doesn't run/);
		expect(runbook).toMatch(/`audit_log` and `pull_log` (are append-only|grow)/);
		expect(runbook).toMatch(/\*\*Unmeasured:\*\*/);
		expect(runbook).not.toMatch(/far below/i);
		expect(read("docs", "adr", "0019-nightly-encrypted-backup.md")).not.toMatch(/far below/i);
	});

	test("the failure lookup is labelled read-only against the live database, and the plaintext export is still warned about", () => {
		expect(runbook).toMatch(/\*\*read-only\*\* `SELECT` against the \*\*live\*\* database/);
		expect(runbook).toMatch(/d1 export[^]*\*\*plaintext\*\*/);
	});

	test("neither page has a real-looking key, token or account value", () => {
		for (const text of [runbook, deploy]) {
			expect(text).not.toMatch(/[A-Za-z0-9+/]{43}=/);
			expect(text).not.toMatch(/\b[0-9a-f]{32}\b/);
		}
	});
});
