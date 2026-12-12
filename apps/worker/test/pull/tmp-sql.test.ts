import { env } from "cloudflare:workers";
import { test } from "vitest";
import { createDb } from "../../src/db/index.ts";
import { undoStatements } from "../../src/api/reconcile-undo.ts";
test("sql", () => {
	const st = undoStatements(createDb(env.DB), { runId: "r", stamp: "s", at: "a", person: "p", requestId: "q" });
	const x = st[2] as unknown as { toSQL: () => { sql: string } };
	console.log("SQLOUT", x.toSQL().sql);
});
