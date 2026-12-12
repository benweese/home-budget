/**
 * "Report a problem" on the wire: the request (the words and the page they are about; never a person, a role or a version,
 * which the Worker knows), what asking "is it set up?" answers, and what a logged report answers. The failures
 * (not set up, too many reports, GitHub didn't take it) are HTTP errors in the API's one error shape, not answers here.
 */

import { z } from "zod";
import { BUG_REPORT_LIMITS } from "./bug-report.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

export interface BugReportBody {
	readonly text: string;
	readonly page?: string;
}

export const bugReportBodySchema: z.ZodType<BugReportBody> = z
	.object({
		text: z.string().min(1).max(BUG_REPORT_LIMITS.maxChars),
		page: z.exactOptional(z.string().max(200)),
	})
	.strict();

export interface BugReportStatus {
	/** True when the Worker has what it needs to log a report (the secret is set). */
	readonly on: boolean;
}

export const bugReportStatusSchema: z.ZodType<BugReportStatus> = z.object({ on: z.boolean() }).strict();

export interface BugReportLogged {
	/** The number the report was logged under. */
	readonly number: number;
}

export const bugReportLoggedSchema: z.ZodType<BugReportLogged> = z
	.object({ number: z.number().int().positive().max(100_000_000) })
	.strict();
