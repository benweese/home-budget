import { defineProject } from "vitest/config";

// The deploy-config generator (scripts/): plain Node code that reads files, so it runs in Node, not in workerd.
// The Worker's own tests are vitest.config.ts.
export default defineProject({
	test: { name: "worker-scripts", environment: "node", include: ["scripts/**/*.test.ts"] },
});
