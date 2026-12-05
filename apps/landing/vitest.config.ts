import { defineProject } from "vitest/config";

// The landing page is static files: its tests read the source and the built output in Node.
export default defineProject({
	test: { name: "landing", environment: "node", include: ["test/*.test.ts"] },
});
