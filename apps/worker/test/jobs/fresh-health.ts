import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";

const LINE_ID = "pull-fresh-health-test";

/**
 * The seeded job-health row and pull log date from the seed's own December, so a real health check run at a later moment
 * (these tests tick through 2027) would, rightly, say the bank data is old. Tests about something else call this first:
 * the pull is "fresh" until a far-off moment, checking's bank day is that moment's, with no error and no re-login.
 * `backup: true` also records a backup that worked at that moment (for tests whose backup is a stub).
 */
export async function keepHealthFresh(options: { backup?: boolean } = {}): Promise<void> {
	const db = createDb(env.DB);
	const stamp = "2099-01-01T00:00:00.000Z";
	await db.update(t.jobHealth).set({
		lastGoodPullAt: stamp,
		lastGoodLiveRunAt: stamp,
		lastError: null,
		lastErrorAt: null,
		needsRelogin: false,
		updatedAt: stamp,
	});
	if (options.backup === true) {
		await db.insert(t.auditLog).values({
			at: stamp,
			actorKind: "system",
			action: "run",
			tableName: "scheduled_job",
			recordId: "backup@2099-01-01T04",
			after: "{}",
		});
	}
	const existing = await db.select({ id: t.pullLog.id }).from(t.pullLog).where(eq(t.pullLog.id, LINE_ID));
	if (existing.length > 0) return;
	const [run] = await db.select({ id: t.reconcileRuns.id }).from(t.reconcileRuns).limit(1);
	const [checking] = await db
		.select({ id: t.accounts.id })
		.from(t.accounts)
		.where(eq(t.accounts.role, "checking"))
		.limit(1);
	if (run === undefined || checking === undefined) throw new Error("the seed has no run or checking account");
	await db.insert(t.pullLog).values({
		id: LINE_ID,
		runId: run.id,
		accountId: checking.id,
		pulledAt: stamp,
		ok: true,
		itemCount: 0,
		pendingCount: 0,
		bankUpdatedOn: "2099-01-01",
	});
}
