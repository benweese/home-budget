import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { configDefaults, defineProject } from "vitest/config";

// Runs tests inside workerd with the bindings from wrangler.jsonc (a local D1 database, DB). The SQL migrations are
// read here, in Node, and handed to the tests as a binding; test/setup.ts applies them before each test file.
export default defineProject(async () => {
	const migrations = await readD1Migrations(path.join(import.meta.dirname, "migrations"));
	return {
		plugins: [
			cloudflareTest({
				wrangler: { configPath: "./wrangler.jsonc" },
				// The stub login and the clock override are on in tests (as in wrangler.jsonc's local vars); the tests that need
				// them off call the app with their own bindings.
				// SCRATCH is a second, empty D1 database for the restore test (test/backup/restore.test.ts); it is not in any config.
				miniflare: {
					bindings: { TEST_MIGRATIONS: migrations, AUTH_MODE: "stub", NOW_OVERRIDE: "allowed" },
					d1Databases: { SCRATCH: "scratch-restore-test" },
				},
			}),
		],
		// scripts/ is plain Node code with its own project (vitest.scripts.config.ts).
		test: {
			name: "worker",
			setupFiles: ["./test/setup.ts"],
			exclude: [...configDefaults.exclude, "scripts/**"],
		},
	};
});
