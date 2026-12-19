import { defineProject } from "vitest/config";

export default defineProject({
	// node:sqlite is still flagged experimental in Node 24: its warning is noise in the test output.
	// Some tests start a local database through wrangler or build a full upload: 6 to 8 seconds on a loaded CI runner, so the
	// 5-second default timed out there. 30 seconds leaves room; a test that really hangs still fails.
	test: {
		name: "import",
		environment: "node",
		execArgv: ["--disable-warning=ExperimentalWarning"],
		testTimeout: 30_000,
	},
});
