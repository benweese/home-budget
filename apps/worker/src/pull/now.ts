/**
 * "Pull now": the Reconcile page's button. It runs the same pull and reconcile as the scheduled job (`runPull`), at the
 * moment of the press, in the mode Settings say (`reconcile_mode`): a dry-run pull records the run and writes nothing
 * else, a live one writes. Off means no pull at all, the same as the schedule.
 *
 * - **One at a time.** A press first claims a line in the audit log (`manual_pull`, one per press) with a conditional
 *   INSERT: it goes in only when no manual pull and no scheduled pull claimed a line in the last two minutes. A double click,
 *   two admins, or a press while the scheduled pull is starting finds it taken and is told so; nothing runs twice. The
 *   claim is append-only (like the dispatcher's) and holds only who pressed and when.
 * - **Failures are answers, not errors.** A pull that fails is saved as a failed run by `runPull` (the page's history
 *   shows it, and the job-health row hears about it) and the press answers `failed` with its plain sentence. No bank text
 *   or credential is ever in an answer; a failed read may add the HTTP status and, for a redirect, the plain host name it named.
 */

import { type IsoDate } from "@home-budget/core";
import { pullNowRefusal, pullNowDoneWords, type PullNowResult } from "@home-budget/core/wire";
import { sql } from "drizzle-orm";
import { clockAt } from "../api/clock.ts";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { RECONCILE_MODES, SETTING_KEYS, settingOn } from "../db/settings.ts";
import { JOB_RECORD_TABLE } from "../jobs/dispatch.ts";
import type { Fetch } from "../simplefin/client.ts";
import { loadSealed } from "../simplefin/store.ts";
import { cooldownStart, MANUAL_PULL_TABLE } from "./guard.ts";
import { NOT_CONNECTED_LINE, PullError, runPull } from "./run.ts";

const UNFINISHED = "The pull didn't finish, so nothing changed. Read the page again, then try once more.";

const refused = pullNowRefusal;

/**
 * Claims the right to pull now. True when this call wrote the claim line: no manual pull and no scheduled pull
 * (`pull@<slot>`) claimed one in the cooldown before `now`.
 */
async function claim(db: Db, personId: string, now: Date): Promise<boolean> {
	const at = now.toISOString();
	const since = cooldownStart(now);
	const inserted = await db
		.insert(t.auditLog)
		.select(
			sql`SELECT NULL, ${at}, 'person', ${personId}, 'pull-now', ${MANUAL_PULL_TABLE}, ${`pull-now@${at}`}, NULL, NULL, NULL
				WHERE NOT EXISTS (
					SELECT 1 FROM audit_log
					WHERE at > ${since}
						AND ((table_name = ${MANUAL_PULL_TABLE})
							OR (table_name = ${JOB_RECORD_TABLE} AND record_id LIKE 'pull@%'))
				)`,
		)
		.returning({ id: t.auditLog.id });
	return inserted.length > 0;
}

/** The mode in force on `day`, or `off` when it is missing or isn't one of live / dry-run / off. */
function modeIn(rows: Parameters<typeof settingOn>[0], day: IsoDate): "live" | "dry-run" | "off" {
	const value = settingOn(rows, SETTING_KEYS.reconcileMode, day)?.value;
	return RECONCILE_MODES.find((m) => m === value) ?? "off";
}

/** What "Pull now" needs from the Worker, and the network call a test replaces. */
export interface PullNowDeps {
	readonly settingsKey: string | undefined;
	readonly send?: Fetch;
}

/** One press of "Pull now" by the person `personId` at `now`. */
export async function pullNow(
	db: Db,
	personId: string,
	now: Date,
	deps: PullNowDeps,
): Promise<PullNowResult> {
	const rows = await db.select(t.settingColumns).from(t.settings);
	const { today } = clockAt(now, false, rows);
	const mode = modeIn(rows, today);
	if (mode === "off") return refused("off");
	// Nothing saved to pull from: say so without claiming, so connecting and pressing again works at once.
	if ((await loadSealed(db)) === null) return refused("not-connected");
	if (!(await claim(db, personId, now))) return refused("busy");
	try {
		const line = await runPull(db, mode, now, {
			settingsKey: deps.settingsKey,
			...(deps.send === undefined ? {} : { send: deps.send }),
		});
		if (line === NOT_CONNECTED_LINE) return refused("not-connected");
		return { kind: "done", mode, message: pullNowDoneWords(mode, line) };
	} catch (error) {
		// A PullError was saved as a failed run before it was thrown; its message is a fixed plain sentence.
		if (error instanceof PullError) return { kind: "failed", message: error.message };
		return { kind: "failed", message: UNFINISHED };
	}
}
