// Writes the local Reconcile demo rows as SQL to .wrangler/demo-reconcile.sql, for `wrangler d1 execute DB --local --file=…`.
// Run from apps/worker (the npm script does), after `db:reset:local`. Local database only: see src/dev/demo-reconcile.ts.
import { mkdirSync, writeFileSync } from "node:fs";
import { demoReconcileSql } from "../src/dev/demo-reconcile.ts";

mkdirSync(".wrangler", { recursive: true });
writeFileSync(".wrangler/demo-reconcile.sql", demoReconcileSql());
console.log("Wrote .wrangler/demo-reconcile.sql");
