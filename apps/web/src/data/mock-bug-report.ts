/**
 * "Report a problem" on the mock data source (the public demo and every test). It sends nothing anywhere: a report is checked and
 * cleaned by core's own `checkBugReport` (so the demo refuses blank words and words that are only numbers and amounts, exactly as
 * the Worker does), and a good one is "logged" under the next number, kept only for the length of the visit. The switch
 * `?bugreport=on|off|limit|fail` puts it in each state the page has to show; with none it is set up.
 */

import { BUG_REPORT_LIMITS, BUG_REPORT_PROBLEM_WORDS, checkBugReport } from "@home-budget/core";
import type { BugReportBody, BugReportStatus } from "@home-budget/core/wire";
import type { BugReportResult } from "./data-source.ts";
import type { MockBugReportStart } from "./mock-options.ts";

/** The "Report a problem" calls of the mock data source. */
export interface MockBugReports {
	bugReportStatus(): Promise<BugReportStatus>;
	sendBugReport(body: BugReportBody): Promise<BugReportResult>;
	/** What the demo "logged", for tests: the number and the cleaned words (the real app keeps neither here). */
	bugReportsLogged(): readonly { readonly number: number; readonly text: string; readonly page: string }[];
}

/** The number the first demo report is logged under. */
export const FIRST_MOCK_REPORT = 101;

/** Builds a reporter that sends nothing, in the state the `?bugreport=` switch names. */
export function createMockBugReports(
	start: MockBugReportStart | undefined,
	fail: () => Promise<never> | undefined,
): MockBugReports {
	const logged: { number: number; text: string; page: string }[] = [];
	let sent = 0;
	return {
		bugReportStatus: () => fail() ?? Promise.resolve({ on: start !== "off" }),
		sendBugReport: (body) => {
			const failed = fail();
			if (failed !== undefined) return failed;
			if (start === "off") return Promise.resolve({ kind: "off" });
			const checked = checkBugReport(body);
			if (!checked.ok)
				return Promise.resolve({ kind: "refused", message: BUG_REPORT_PROBLEM_WORDS[checked.problem] });
			if (start === "limit" || sent >= BUG_REPORT_LIMITS.perPerson) return Promise.resolve({ kind: "limit" });
			sent += 1;
			if (start === "fail") return Promise.resolve({ kind: "failed" });
			const number = FIRST_MOCK_REPORT + logged.length;
			logged.push({ number, text: checked.text, page: checked.page });
			return Promise.resolve({ kind: "logged", number });
		},
		bugReportsLogged: () => logged,
	};
}
