/// <reference types="vite/client" />
import type { D1Migration } from "cloudflare:test";

// The migrations vitest.config.ts reads and passes in as a test-only binding.
declare global {
	namespace Cloudflare {
		interface Env {
			TEST_MIGRATIONS: D1Migration[];
			/** An empty second database, for the restore test. */
			SCRATCH: D1Database;
		}
	}
}
