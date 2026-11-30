// Writes the Addams seed as SQL to .wrangler/seed.sql, for `wrangler d1 execute DB --local --file=…`.
// Run from apps/worker (the npm script does). Node 24 runs the TypeScript sources directly.
import { mkdirSync, writeFileSync } from "node:fs";
import { seedSql } from "../src/db/seed-sql.ts";
import { devLoginSql } from "../src/dev/logins.ts";

mkdirSync(".wrangler", { recursive: true });
// The seed leaves access_subject empty; the local database adds the stub logins (see `npm run dev:token`).
writeFileSync(".wrangler/seed.sql", seedSql() + devLoginSql());
console.log("Wrote .wrangler/seed.sql");
