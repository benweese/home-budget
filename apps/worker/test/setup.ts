import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

// Every test file starts on a database with all migrations applied (and no rows). Applying is idempotent.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
