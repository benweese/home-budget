import { defineProject } from "vitest/config";

// The repo-root scripts' pure logic (security-check-lib.ts): plain Node code, fake fetch, no network.
export default defineProject({
	test: { name: "scripts", environment: "node", include: ["*.test.ts"] },
});
