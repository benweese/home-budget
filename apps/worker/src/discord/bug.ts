/**
 * `/bug` in Discord: the same report as the app's page, through the same function (`bug-report/file.ts`). Discord has no logins,
 * so the reporter is the Discord user (their id is only an address) with the role `discord`; the hourly limit counts each Discord
 * user on their own. Never throws; the reply is one plain line, never the report.
 */

import {
	BUG_REPORT_OUTCOME_WORDS,
	BUG_REPORT_PROBLEM_WORDS,
	DISCORD_USER_ID,
	bugLoggedLine,
} from "@home-budget/core";
import type { Bindings } from "../api/env.ts";
import { fileBugReport, type FileDeps } from "../bug-report/file.ts";
import { createDb } from "../db/index.ts";
import { fitToDiscord } from "./ask-bob.ts";

/** The place a Discord user's reports are counted under: their id, or one shared key for a user nobody could read. */
export const discordReporterKey = (userId: string | undefined): string =>
	userId !== undefined && DISCORD_USER_ID.test(userId) ? `discord-${userId}` : "discord";

/** Files a `/bug` report as the Discord user and returns the one line to post. Never throws. */
export async function reportFromDiscord(
	env: Bindings,
	text: string,
	now: Date,
	userId: string | undefined,
	deps: FileDeps = {},
): Promise<string> {
	try {
		const result = await fileBugReport(
			env,
			createDb(env.DB),
			{ key: discordReporterKey(userId), personId: undefined, role: "discord", source: "discord" },
			{ text },
			now,
			deps,
		);
		switch (result.kind) {
			case "logged":
				return fitToDiscord(bugLoggedLine(result.number));
			case "off":
				return BUG_REPORT_OUTCOME_WORDS.off;
			case "refused":
				return fitToDiscord(BUG_REPORT_PROBLEM_WORDS[result.problem]);
			case "limit":
				return BUG_REPORT_OUTCOME_WORDS.limit;
			case "failed":
				return BUG_REPORT_OUTCOME_WORDS.failed;
		}
	} catch {
		return BUG_REPORT_OUTCOME_WORDS.failed;
	}
}
