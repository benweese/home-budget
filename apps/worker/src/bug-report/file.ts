/**
 * "Report a problem": files ONE GitHub issue for a report, from the app's page (`POST /api/bug-report`) and from Discord's
 * `/bug`. One function does both, so a report is checked, limited, cleaned and logged the same way wherever it comes from.
 *
 * Secrets: `BUG_REPORT_TOKEN` (a fine-grained GitHub token with Issues: write on one repository) and `BUG_REPORT_REPO`
 * (`<owner>/<repo>`, which names a private repository, so it is a Worker secret too and never appears in a file here). Both are
 * Worker secrets in `Bindings`, read in this file alone, never logged, never in an answer. Either one missing: the feature is off.
 *
 * Order, so a failure costs as little as possible: set up? -> check and clean the words (core's `checkBugReport`) -> take a
 * place (the per-person limit, one conditional INSERT on the audit log, as Bob's `reserveAsk` does for its cap) -> call GitHub ->
 * note the number -> best-effort line to the Discord channel. The audit lines are content-free: fixed words, the source and the
 * role, and the issue number; never the report. A failed call to GitHub keeps its place (it counts toward the limit), so a
 * broken connection can't be hammered.
 */

import {
	BUG_REPORT_LIMITS,
	bugNoticeLine,
	checkBugReport,
	formatBugIssue,
	type BugReportProblem,
	type BugReportRole,
	type BugReportSource,
} from "@home-budget/core";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { APP_VERSION } from "../app-version.ts";
import type { Bindings } from "../api/env.ts";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { sendNotice } from "../notify/discord.ts";
import type { Fetch } from "../simplefin/client.ts";

/** The audit table name and actions the report writes (fixed words). */
export const REPORT_TABLE = "bug_report";

/** How long GitHub may take before the report is given up as failed. */
export const GITHUB_TIMEOUT_MS = 8000;

/** `<owner>/<repo>`: GitHub's own limits on the two names, and nothing else (no slash, query or path; the repo is never `.` or `..`). */
// eslint-disable-next-line security/detect-unsafe-regex -- anchored and bounded; runs on one short secret
const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;

/** A fine-grained token or a classic one: letters, digits, `_` and `-`, a sensible length, no spaces. */
const TOKEN = /^[A-Za-z0-9_-]{20,255}$/;

/** The two secrets a problem report needs. */
export interface ReportSetup {
	readonly token: string;
	readonly repo: string;
}

/** What the Worker needs to file a report, or undefined when either secret is missing or doesn't look right (the feature is off). */
export function reportSetup(env: Bindings): ReportSetup | undefined {
	const token = env.BUG_REPORT_TOKEN?.trim();
	const repo = env.BUG_REPORT_REPO?.trim();
	if (token === undefined || repo === undefined || !TOKEN.test(token) || !REPO.test(repo)) return undefined;
	return { token, repo };
}

/** Who is filing a report, from the app or from Discord. */
export interface Reporter {
	/** Who the limit counts: a person's id, or `discord-<user id>` (`discord` for a user nobody could read). */
	readonly key: string;
	/** The signed-in person, for the audit line's actor; none from Discord (a system line). */
	readonly personId: string | undefined;
	readonly role: BugReportRole;
	readonly source: BugReportSource;
}

/** How filing a report ended. */
export type FileResult =
	| { readonly kind: "logged"; readonly number: number }
	| { readonly kind: "off" }
	| { readonly kind: "refused"; readonly problem: BugReportProblem }
	| { readonly kind: "limit" }
	| { readonly kind: "failed" };

/** What a test or a route swaps in when filing a report. */
export interface FileDeps {
	readonly fetch?: Fetch;
	/** Keeps the Discord line alive after the answer (the route passes `waitUntil`); with none it is awaited. */
	readonly defer?: ((work: Promise<unknown>) => void) | undefined;
}

const createdSchema = z.object({ number: z.number().int().positive().max(100_000_000) });

/**
 * Takes one of the person's places in the hour: one statement that counts their `reserve` lines in the window and inserts
 * a new one only while there are fewer than the limit, so two reports at once can't both pass a check with room for one.
 * Returns the line's record id, or undefined when they are over.
 */
async function takePlace(db: Db, who: Reporter, now: Date): Promise<string | undefined> {
	const recordId = `${who.key}#${crypto.randomUUID()}`;
	const since = new Date(now.getTime() - BUG_REPORT_LIMITS.windowMinutes * 60_000).toISOString();
	const prefix = `${who.key}#`;
	const after = JSON.stringify({ source: who.source, role: who.role });
	const result = await db.run(sql`
		INSERT INTO audit_log (at, actor_kind, actor_id, action, table_name, record_id, before, after, run_id)
		SELECT ${now.toISOString()}, ${who.personId === undefined ? "system" : "person"}, ${who.personId ?? null},
			'reserve', ${REPORT_TABLE}, ${recordId}, NULL, ${after}, NULL
		WHERE (SELECT count(*) FROM audit_log
			WHERE table_name = ${REPORT_TABLE} AND action = 'reserve' AND instr(record_id, ${prefix}) = 1
				AND julianday(at) > julianday(${since})) < ${BUG_REPORT_LIMITS.perPerson}`);
	return result.meta.changes > 0 ? recordId : undefined;
}

/** Books the issue number against the person's place: a second, content-free line. */
async function noteLogged(db: Db, who: Reporter, recordId: string, number: number, now: Date): Promise<void> {
	await db.insert(t.auditLog).values({
		at: now.toISOString(),
		actorKind: who.personId === undefined ? "system" : "person",
		actorId: who.personId ?? null,
		action: "logged",
		tableName: REPORT_TABLE,
		recordId,
		after: JSON.stringify({ number }),
	});
}

/** Asks GitHub to open the issue. The number, or undefined for any failure (a refusal, a timeout, an odd answer). Never throws, never logs. */
async function openIssue(
	setup: ReportSetup,
	issue: { readonly title: string; readonly body: string; readonly labels: readonly string[] },
	send: Fetch,
): Promise<number | undefined> {
	try {
		const res = await send(`https://api.github.com/repos/${setup.repo}/issues`, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${setup.token}`,
				Accept: "application/vnd.github+json",
				"X-GitHub-Api-Version": "2022-11-28",
				"User-Agent": "budget-bob-bug-report",
				"Content-Type": "application/json",
			},
			body: JSON.stringify(issue),
			redirect: "error",
			signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
		});
		if (res.status !== 201) {
			await res.body?.cancel();
			return undefined;
		}
		const parsed = createdSchema.safeParse(await res.json());
		return parsed.success ? parsed.data.number : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Files a report. Never throws. `now` is the server's moment (the request's clock). What comes back says what happened; only
 * `logged` carries anything (the number). The Discord line is best effort: it can't fail the report.
 */
export async function fileBugReport(
	env: Bindings,
	db: Db,
	who: Reporter,
	input: { readonly text: string; readonly page?: string | undefined },
	now: Date,
	deps: FileDeps = {},
): Promise<FileResult> {
	const setup = reportSetup(env);
	if (setup === undefined) return { kind: "off" };
	const checked = checkBugReport(input);
	if (!checked.ok) return { kind: "refused", problem: checked.problem };
	try {
		const place = await takePlace(db, who, now);
		if (place === undefined) return { kind: "limit" };
		const issue = formatBugIssue({
			text: checked.text,
			page: checked.page,
			version: APP_VERSION,
			role: who.role,
			source: who.source,
			at: now.toISOString(),
		});
		const number = await openIssue(setup, issue, deps.fetch ?? ((url, init) => fetch(url, init)));
		if (number === undefined) return { kind: "failed" };
		const after = async (): Promise<void> => {
			try {
				await noteLogged(db, who, place, number, now);
			} catch {
				// The issue is filed; losing its second line only means the limit saw the first.
			}
			await sendNotice(env.DISCORD_WEBHOOK_URL, { level: "info", text: bugNoticeLine(number, who.source) });
		};
		const work = after();
		if (deps.defer === undefined) await work;
		else deps.defer(work);
		return { kind: "logged", number };
	} catch {
		return { kind: "failed" };
	}
}
