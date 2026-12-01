// Writes the Addams seed as SQL to .wrangler/seed.sql, for `wrangler d1 execute DB --local --file=…`.
// Run from apps/worker (the npm script does). Node 24 runs the TypeScript sources directly.
import { mkdirSync, writeFileSync } from "node:fs";
import { seedSql } from "../src/db/seed-sql.ts";

mkdirSync(".wrangler", { recursive: true });
writeFileSync(".wrangler/seed.sql", seedSql());
console.log("Wrote .wrangler/seed.sql");
