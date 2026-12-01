import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineProject } from "vitest/config";

// Runs tests inside workerd with the bindings from wrangler.jsonc (a local D1 database, DB). The SQL migrations are
// read here, in Node, and handed to the tests as a binding; test/setup.ts applies them before each test file.
export default defineProject(async () => {
	const migrations = await readD1Migrations(path.join(import.meta.dirname, "migrations"));
	return {
		plugins: [
			cloudflareTest({
				wrangler: { configPath: "./wrangler.jsonc" },
				miniflare: { bindings: { TEST_MIGRATIONS: migrations } },
			}),
		],
		test: { name: "worker", setupFiles: ["./test/setup.ts"] },
	};
});
