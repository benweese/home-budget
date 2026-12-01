import { defineProject } from "vitest/config";

export default defineProject({
	// node:sqlite is still flagged experimental in Node 24: its warning is noise in the test output.
	test: { name: "import", environment: "node", execArgv: ["--disable-warning=ExperimentalWarning"] },
});
