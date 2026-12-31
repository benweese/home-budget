/**
 * What the hourly tick tells the channel. Most ticks run nothing and say nothing. A tick that ran something sends ONE
 * message (one post, so the channel's rate limit is never an issue): a line per job that really ran, and a line for each
 * Setting that had to fall back (once a day: only when it is newly recorded). The lines hold job names, codes and counts only: the pull's own line is counts, the
 * backup's is counts and sizes, a failure is the error's class and code (and, for our three plain-sentence errors, that
 * sentence: it names what is late or failed, never a value). A pull that wants a bank login renewed names the connection
 * and is a warning.
 */

import type { RanJob, TickResult } from "../jobs/dispatch.ts";
import { NEW_LOGIN_WORDS, NOT_CONNECTED_LINE } from "../pull/run.ts";
import type { Notice, NoticeLevel } from "./discord.ts";

const JOB_NAMES = { pull: "Bank pull", "job-health": "Job health", backup: "Backup" } as const;

function lineOf(ran: RanJob): { level: NoticeLevel; line: string } {
	const name = JOB_NAMES[ran.job.job];
	if (ran.action === "failed") {
		const detail = ran.detail === undefined ? "" : ` ${ran.detail}`;
		return { level: "error", line: `${name} failed (${ran.message}).${detail}` };
	}
	const line = `${name}: ${ran.message}`;
	if (ran.message.includes(NEW_LOGIN_WORDS)) return { level: "warn", line };
	return { level: ran.job.job === "job-health" ? "ok" : "info", line };
}

/**
 * The notice for a tick, or nothing when there is nothing to say. A stub job (`would-run`) says nothing: it did no work.
 * The level is the worst line's. A caught-up job says so, because a late pull is itself news.
 */
export function tickNotice(tick: TickResult): Notice | undefined {
	const lines: string[] = [];
	const levels: NoticeLevel[] = [];
	for (const ran of tick.ran) {
		if (ran.action === "would-run") continue;
		// A household that hasn't connected the bank yet would hear this four times a day: not news.
		if (ran.job.job === "pull" && ran.message === NOT_CONNECTED_LINE) continue;
		const { level, line } = lineOf(ran);
		levels.push(level);
		lines.push(ran.job.caughtUp && ran.action !== "failed" ? `${line} (caught up)` : line);
	}
	for (const key of tick.newConfigErrors) {
		levels.push("warn");
		lines.push(`The setting "${key}" has a value the app can't read, so its default is in use.`);
	}
	if (lines.length === 0) return undefined;
	const level: NoticeLevel = levels.includes("error")
		? "error"
		: levels.includes("warn")
			? "warn"
			: levels.includes("info")
				? "info"
				: "ok";
	return { level, text: lines.join("\n") };
}
