/**
 * "Report a problem": what a report may hold, how its words are cleaned, and the one GitHub issue it becomes. Pure: no
 * network, no clock, no ids. The app's page, the Worker's route and the Discord `/bug` command all go through these
 * functions, so a report is cleaned the same way wherever it comes from.
 *
 * The rule that matters: a report never carries household data. The page says "Don't type account numbers or amounts",
 * and {@link scrubReportText} backs that up on the server: it replaces anything that looks like an amount, an email, a
 * link, a secret or a long number before anything leaves the Worker. It is a safety net, not a promise (it can't know a
 * name), which is why the words in the issue are fenced as a quote and the issue is filed in a private repository.
 */

/** Everything about a report that is a number, so the page, the Worker and Discord agree. */
export const BUG_REPORT_LIMITS = {
	/** The most characters of "What went wrong?" (counted in code points after cleaning; the page's textarea stops here). */
	maxChars: 1000,
	/** Reports one person may send in {@link BUG_REPORT_LIMITS.windowMinutes}. */
	perPerson: 5,
	/** The window the per-person limit counts over, in minutes. */
	windowMinutes: 60,
	/** The longest page name kept (a first path segment such as `/ledger`). */
	maxPageChars: 40,
	/** The longest issue title (GitHub allows 256; a short one reads better in a list). */
	maxTitleChars: 70,
} as const;

/** The labels every report carries. They must exist on the repository (the setup steps say so). */
export const BUG_REPORT_LABELS = ["bug", "from-app"] as const;

/** Where a report came from: the app's page or Discord's `/bug`. */
export type BugReportSource = "app" | "discord";

/** Who sent it, as a role and never a name: the app's two roles, or the shared Discord surface. */
export type BugReportRole = "admin" | "member" | "discord";

/** The marks that replace what was cleaned out, so a reader can see something was there. */
export const REDACTED = {
	link: "[link]",
	email: "[email]",
	secret: "[secret]",
	amount: "[amount]",
	number: "[number]",
} as const;

/** What a report says about what was left out: a fixed sentence, shown on the page and in Discord. */
export const BUG_REPORT_PRIVACY_NOTE = "Don't type account numbers or amounts.";

// Zero-width and direction-changing characters can hide words from a reader; they are dropped.
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/gu;
// Control characters other than a new line and a tab become spaces.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/gu;
// A link runs to the next space; the full stop, comma or bracket that ends a sentence around it is not part of it.
const URL_LIKE =
	/\b(?:https?|ftp|wss?):\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]]|\bwww\.[^\s<>"']*[^\s<>"'.,;:!?)\]]/giu;
const LABELLED_SECRET =
	/\b(?:token|secret|password|passwd|pwd|api[_-]?key|apikey|auth|bearer|authorization)\b\s*[:=]?\s*\S+/giu;
const EMAIL = /[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu;
const LONG_TOKEN = /\b[A-Za-z0-9_-]{24,}\b/gu;
const PREFIXED_SECRET = /\b(?:ghp|gho|ghu|ghs|ghr|github_pat|sk|pk|xox[abpr])[_-][A-Za-z0-9_-]{8,}/gu;
// eslint-disable-next-line security/detect-unsafe-regex -- one optional group, bounded input (4000 characters)
const CURRENCY_AMOUNT = /(?:[$€£¥]|\bUSD|\bUS\$)\s?\d[\d,]*(?:\.\d+)?|\$\s?\.\d+/giu;
// eslint-disable-next-line security/detect-unsafe-regex -- one optional group, bounded input (4000 characters)
const WORDED_AMOUNT = /\b\d[\d,]*(?:\.\d+)?\s?(?:dollars?|bucks|usd|cents?)\b/giu;
// eslint-disable-next-line security/detect-unsafe-regex -- one optional group, bounded input (4000 characters)
const GROUPED_AMOUNT = /\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b/gu;
const DECIMAL_AMOUNT = /\b\d+\.\d{2}\b/gu;
// Six or more digits, even when spaces, dots, dashes, slashes or brackets sit between them (a phone, a card, an id, a date).
// eslint-disable-next-line security/detect-unsafe-regex -- separators at most 2 wide between digits, bounded input (4000 characters)
const DIGIT_RUN = /\d(?:[\s.\-\u2013/()]{0,2}\d){5,}/gu;

/** Input longer than this is cut before cleaning, so a huge paste can't make the cleaning slow. */
const MAX_INPUT_CHARS = BUG_REPORT_LIMITS.maxChars * 4;

/** The text cut to `max` characters at a whole character (never half of an emoji), with "…" where it was cut. */
export function cutTo(text: string, max: number): string {
	const chars = Array.from(text);
	return chars.length <= max ? text : `${chars.slice(0, Math.max(0, max - 1)).join("")}…`;
}

/**
 * The words of a report with everything that could carry household data or a secret replaced, in this order: links, labelled
 * secrets (`token: abc`), keys with a known prefix, emails, long unbroken tokens, amounts (`$12`, `12 dollars`, `1,250`,
 * `12.50`), then any run of six or more digits (a number may have spaces, dots, dashes or slashes between its digits).
 * Invisible and control characters go, a backtick becomes an apostrophe (the issue fences the words), blank lines are
 * squeezed, and the result is cut to {@link BUG_REPORT_LIMITS.maxChars}. The same words in give the same words out.
 */
export function scrubReportText(text: string): string {
	const cleaned = text
		.slice(0, MAX_INPUT_CHARS)
		.normalize("NFC")
		.replace(INVISIBLE, "")
		.replace(CONTROL, " ")
		.replace(/`/gu, "'")
		.replace(URL_LIKE, REDACTED.link)
		.replace(LABELLED_SECRET, REDACTED.secret)
		.replace(PREFIXED_SECRET, REDACTED.secret)
		.replace(EMAIL, REDACTED.email)
		.replace(LONG_TOKEN, REDACTED.secret)
		.replace(CURRENCY_AMOUNT, REDACTED.amount)
		.replace(WORDED_AMOUNT, REDACTED.amount)
		.replace(GROUPED_AMOUNT, REDACTED.amount)
		.replace(DECIMAL_AMOUNT, REDACTED.amount)
		.replace(DIGIT_RUN, REDACTED.number)
		.split("\n")
		.map((line) => line.replace(/[ \t]+/gu, " ").trim())
		.join("\n")
		.replace(/\n{3,}/gu, "\n\n")
		.trim();
	return cutTo(cleaned, BUG_REPORT_LIMITS.maxChars);
}

/**
 * The page a report is about, as its first path segment (`/ledger`), or `unknown`. Only the part before a `?` or `#` and
 * only the first segment are kept, so an envelope's id in `/envelopes/<id>` or anything in an address never travels.
 */
export function scrubReportPage(page: string | undefined): string {
	const path = (page ?? "").trim().split(/[?#]/u)[0] ?? "";
	const first = /^\/([a-z][a-z0-9-]{0,30})(?:\/|$)/u.exec(path)?.[1];
	return first === undefined ? "unknown" : cutTo(`/${first}`, BUG_REPORT_LIMITS.maxPageChars);
}

/** What a report is refused for, in the words a person can act on. */
export type BugReportProblem = "empty" | "nothing-left";

export const BUG_REPORT_PROBLEM_WORDS: Readonly<Record<BugReportProblem, string>> = {
	empty: "Say what went wrong first.",
	"nothing-left":
		"Nothing was left once account numbers, amounts, links and emails were taken out. Say what went wrong in other words.",
};

export type BugReportCheck =
	| { readonly ok: true; readonly text: string; readonly page: string }
	| { readonly ok: false; readonly problem: BugReportProblem };

/**
 * Checks a report and cleans it: no words at all is `empty`; words that were all cleaned away (only a number, say) are
 * `nothing-left`. The page is reduced to its first path segment. What comes back is all that may leave the Worker.
 */
export function checkBugReport(input: {
	readonly text: string;
	readonly page?: string | undefined;
}): BugReportCheck {
	if (input.text.trim() === "") return { ok: false, problem: "empty" };
	const text = scrubReportText(input.text);
	const wordsLeft = text
		.replace(/\[(?:link|email|secret|amount|number)\]/gu, " ")
		.replace(/[^\p{L}]+/gu, " ")
		.trim();
	if (wordsLeft === "") return { ok: false, problem: "nothing-left" };
	return { ok: true, text, page: scrubReportPage(input.page) };
}

export interface BugIssueInput {
	/** Already cleaned by {@link checkBugReport}. */
	readonly text: string;
	/** Already reduced by {@link checkBugReport}. */
	readonly page: string;
	/** The app's version (`1.1.0`); anything that isn't a plain version is shown as `unknown`. */
	readonly version: string;
	readonly role: BugReportRole;
	readonly source: BugReportSource;
	/** The moment it was sent (an ISO timestamp from the server's clock). */
	readonly at: string;
}

export interface BugIssue {
	readonly title: string;
	readonly body: string;
	readonly labels: readonly string[];
}

// eslint-disable-next-line security/detect-unsafe-regex -- short anchored version string
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]{1,20})?$/u;

/** A fence of backticks longer than any run inside `text` (the text has none after cleaning, but the fence never relies on it). */
function fenceFor(text: string): string {
	const longest = Math.max(0, ...(text.match(/`+/gu) ?? []).map((run) => run.length));
	return "`".repeat(Math.max(3, longest + 1));
}

/**
 * The GitHub issue a report becomes: a short title from the first words, a body of fixed facts (page, version, role,
 * where it came from, when) and the words fenced as code so nothing in them can mention a person, link another issue or
 * draw markup. Labels are {@link BUG_REPORT_LABELS}. No name, no household data, no id of a person.
 */
export function formatBugIssue(input: BugIssueInput): BugIssue {
	const firstLine = input.text.split("\n").find((line) => line.trim() !== "") ?? "";
	const title = cutTo(`Problem reported: ${firstLine.replace(/@/gu, "")}`, BUG_REPORT_LIMITS.maxTitleChars);
	const fence = fenceFor(input.text);
	const version = VERSION.test(input.version) ? input.version : "unknown";
	const body = [
		"A problem reported from the app. The words below were cleaned of numbers, amounts, emails and links before sending.",
		"",
		`- **Page:** ${input.page}`,
		`- **App version:** ${version}`,
		`- **Role:** ${input.role}`,
		`- **Sent from:** ${input.source === "app" ? "the app's Report a problem page" : "Discord /bug"}`,
		`- **Sent at:** ${input.at}`,
		"",
		"**What went wrong**",
		"",
		fence,
		input.text,
		fence,
	].join("\n");
	return { title, body, labels: [...BUG_REPORT_LABELS] };
}

/** The one line the Discord channel gets when a report is logged: fixed words and the number, never the report. */
export const bugNoticeLine = (number: number, source: BugReportSource): string =>
	`Problem report #${String(number)} logged (${source === "app" ? "from the app" : "from Discord"}).`;

/** What a person is told when the report is logged. */
export const bugLoggedLine = (number: number): string =>
	`Thanks. It is logged as #${String(number)}. Nobody is notified straight away, so it may take a while.`;

/** What a person is told when reporting isn't possible, by the reason. */
export const BUG_REPORT_OUTCOME_WORDS = {
	off: "Reporting a problem isn't set up yet.",
	limit: "You've sent a few reports already. Try again in about an hour.",
	failed: "The report couldn't be logged just now. Nothing was saved. Try again in a bit.",
} as const;
