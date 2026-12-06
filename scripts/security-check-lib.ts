/**
 * The logic behind `scripts/security-check.mjs`: what a deployed address says to a visitor who is not signed in.
 * Pure apart from the `fetcher` it is given, so the tests use a fake one and nothing here touches the network.
 *
 * What it can and cannot prove (docs/deploy.md, "Check the deployed site"): with Cloudflare Access in front, every
 * unauthenticated request is answered by Access, not by the Worker. The login checks can pass there, but the
 * Worker's own headers, its 404 for `/api/dev/*` and its refusal of `X-Now` are not visible: those checks say
 * UNSEEN rather than pass. The Worker's tests prove them with a login; this script never has one.
 */

export type Status = "pass" | "fail" | "unseen";

export interface CheckResult {
	readonly name: string;
	readonly status: Status;
	readonly detail: string;
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** A browser is told to use https for at least this long (one year). */
export const MIN_HSTS_SECONDS = 31_536_000;

/** The `Origin` the CORS probe claims to be. Nothing is ever allowed to answer with it. */
export const OTHER_ORIGIN = "https://other.example";

/** A well-formed moment: the Worker must refuse the header whatever the value is. */
const NOW_PROBE = "2026-12-03T15:00:00Z";

const DATA_PATHS = ["/api/me", "/api/entries", "/api/snapshot/dashboard"] as const;
const DEV_PATHS = ["/api/dev/run-jobs", "/api/dev/login"] as const;
const HEALTH_PATH = "/api/health";

// ---------------------------------------------------------------------------------------------------------------
// The address

export type Target =
	{ readonly ok: true; readonly origin: string } | { readonly ok: false; readonly message: string };

const LOCAL_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "[::1]"];

/** The site's origin from what was typed: https (http only for this computer), no login in it, no path. */
export function parseTarget(input: string | undefined): Target {
	if (input === undefined || input.trim() === "") {
		return {
			ok: false,
			message:
				"Give the site's address, for example: node scripts/security-check.mjs https://demo.example.com",
		};
	}
	let url: URL;
	try {
		url = new URL(input.trim());
	} catch {
		return {
			ok: false,
			message: "That isn't a full address. Start it with https://, for example https://demo.example.com",
		};
	}
	if (url.username !== "" || url.password !== "") {
		return {
			ok: false,
			message: "Leave the user name and password out of the address: this check never sends a login.",
		};
	}
	const local = LOCAL_HOSTS.includes(url.hostname);
	if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
		return { ok: false, message: "Use an https:// address (plain http is only allowed for localhost)." };
	}
	if ((url.pathname !== "/" && url.pathname !== "") || url.search !== "" || url.hash !== "") {
		return {
			ok: false,
			message: "Give just the site, with no path, query or #: for example https://demo.example.com",
		};
	}
	return { ok: true, origin: url.origin };
}

// ---------------------------------------------------------------------------------------------------------------
// One request, read into a small answer

type Kind =
	/** Cloudflare Access answered: a redirect to its login, or its login or denial page. */
	| "access"
	/** The Worker's own error answer: JSON `{ "error": { "code", ... } }`. */
	| "app"
	/** The Worker's health answer, exactly `{ "status": "ok" }`. */
	| "health"
	/** A 2xx JSON answer that is not the health one: data. */
	| "data"
	/** Anything else, including a redirect that is not to Access. */
	| "other"
	| "unreachable";

interface Answer {
	readonly path: string;
	readonly status: number | undefined;
	readonly kind: Kind;
	/** The Worker's error code, when it gave one. */
	readonly code: string | undefined;
	readonly headers: Headers | undefined;
	/** One short phrase for a message; never any of the body. */
	readonly note: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const is2xx = (status: number): boolean => status >= 200 && status < 300;

/** True for Access's own hosts, or its login path on the site itself. */
export function isAccessLocation(location: string, origin: string): boolean {
	let url: URL;
	try {
		url = new URL(location, origin);
	} catch {
		return false;
	}
	if (url.protocol === "https:" && url.hostname.endsWith(".cloudflareaccess.com")) return true;
	return url.origin === origin && url.pathname.startsWith("/cdn-cgi/access/");
}

/**
 * Text the server chose never reaches the terminal raw: anything outside printable ASCII becomes "?" (so no escape
 * sequence can move the cursor or recolour the report) and long values are cut.
 */
export function printable(value: string, max = 120): string {
	const clean = value.replace(/[^\x20-\x7e]/g, "?");
	return clean.length > max ? `${clean.slice(0, max)}...` : clean;
}

/** An error code is echoed only in the shape the Worker's own codes have. */
const safeCode = (code: string): string => (/^[a-z_]{1,40}$/.test(code) ? code : "unknown code");

/** A content type is echoed only when it looks like one. */
const safeType = (type: string): string =>
	/^[a-z0-9.+-]{1,40}\/[a-z0-9.+-]{1,40}$/.test(type) ? type : "an unreadable content type";

/**
 * Markers on Access's own denial page. Only a 401 or 403 with them counts as Access: a 2xx page that merely mentions
 * Access is not a login, and it is not data we may call safe. Any `*.cloudflareaccess.com` team is accepted for a
 * redirect (this is a smoke check: it doesn't know which team is yours).
 */
const ACCESS_PAGE = /cloudflare access|cdn-cgi\/access|cloudflareaccess\.com/i;

async function readAnswer(origin: string, path: string, res: Response): Promise<Answer> {
	const { status, headers } = res;
	const base = { path, status, headers };
	if (status >= 300 && status < 400) {
		const location = headers.get("location") ?? "";
		if (isAccessLocation(location, origin)) {
			return {
				...base,
				kind: "access",
				code: undefined,
				note: `a ${String(status)} redirect to the Access login`,
			};
		}
		let host = "nowhere";
		try {
			host = printable(new URL(location, origin).host, 80);
		} catch {
			// an unreadable Location stays "nowhere"
		}
		return {
			...base,
			kind: "other",
			code: undefined,
			note: `a ${String(status)} redirect to ${host}, which is not Access`,
		};
	}
	const type = (headers.get("content-type") ?? "").toLowerCase();
	const text = await res.text();
	if (type.includes("json")) {
		let body: unknown;
		try {
			body = JSON.parse(text);
		} catch {
			body = undefined;
		}
		if (isRecord(body) && isRecord(body.error) && typeof body.error.code === "string") {
			const code = safeCode(body.error.code);
			return { ...base, kind: "app", code, note: `${String(status)} ${code}` };
		}
		if (is2xx(status)) {
			const healthy = isRecord(body) && Object.keys(body).length === 1 && body.status === "ok";
			return healthy
				? { ...base, kind: "health", code: undefined, note: `${String(status)} ok` }
				: { ...base, kind: "data", code: undefined, note: `${String(status)} with JSON data` };
		}
		return { ...base, kind: "other", code: undefined, note: `${String(status)} JSON in an unknown shape` };
	}
	if (type.includes("html") && (status === 401 || status === 403) && ACCESS_PAGE.test(text)) {
		return { ...base, kind: "access", code: undefined, note: `a ${String(status)} Access page` };
	}
	return {
		...base,
		kind: "other",
		code: undefined,
		note: `${String(status)} ${type === "" ? "with no content type" : safeType(type.split(";").at(0)?.trim() ?? "")}`,
	};
}

async function probe(
	origin: string,
	fetcher: Fetcher,
	path: string,
	extra: Record<string, string> = {},
): Promise<Answer> {
	try {
		// No cookies, no Authorization, no Access token: only what is listed here. `manual` stops a redirect being
		// followed (the redirect itself is the evidence), `omit` says again that no credentials go with it.
		const res = await fetcher(`${origin}${path}`, {
			method: "GET",
			redirect: "manual",
			credentials: "omit",
			headers: { Accept: "application/json", ...extra },
		});
		return await readAnswer(origin, path, res);
	} catch (error) {
		const reason = error instanceof Error ? printable(error.message, 80) : "unknown error";
		return {
			path,
			status: undefined,
			kind: "unreachable",
			code: undefined,
			headers: undefined,
			note: `could not reach it (${reason})`,
		};
	}
}

// ---------------------------------------------------------------------------------------------------------------
// The security headers

export type HeaderProblem = string | undefined;

export const tokens = (value: string, separator: string): string[] =>
	value
		.split(separator)
		.map((part) => part.trim().toLowerCase())
		.filter((part) => part !== "");

export function hsts(value: string): HeaderProblem {
	const directives = tokens(value, ";");
	const age = directives
		.map((d) => /^max-age=(\d+)$/.exec(d)?.at(1))
		.find((n): n is string => n !== undefined);
	if (age === undefined) return `no max-age in "${value}"`;
	if (Number(age) < MIN_HSTS_SECONDS) return `max-age ${age} is under a year (${String(MIN_HSTS_SECONDS)})`;
	if (!directives.includes("includesubdomains")) return `no includeSubDomains in "${value}"`;
	return undefined;
}

function csp(value: string): HeaderProblem {
	const directives = tokens(value, ";");
	const own = (name: string): string | undefined =>
		directives.find((d) => d === name || d.startsWith(`${name} `));
	if (own("default-src") !== "default-src 'none'") return `default-src is not 'none' in "${value}"`;
	if (own("frame-ancestors") !== "frame-ancestors 'none'")
		return `frame-ancestors is not 'none' in "${value}"`;
	return undefined;
}

export function permissions(value: string): HeaderProblem {
	const features = tokens(value, ",").map((f) => f.replaceAll(" ", ""));
	for (const feature of ["camera", "microphone", "geolocation"]) {
		if (!features.includes(`${feature}=()`)) return `${feature} is not switched off in "${value}"`;
	}
	return undefined;
}

interface HeaderRule {
	readonly header: string;
	readonly title: string;
	readonly problem: (value: string) => HeaderProblem;
}

const HEADER_RULES: readonly HeaderRule[] = [
	{
		header: "strict-transport-security",
		title: "Strict-Transport-Security: a year or more, includeSubDomains",
		problem: hsts,
	},
	{
		header: "cache-control",
		title: "Cache-Control: no-store",
		problem: (v) => (tokens(v, ",").includes("no-store") ? undefined : `"${v}" does not say no-store`),
	},
	{
		header: "content-security-policy",
		title: "Content-Security-Policy: default-src 'none', frame-ancestors 'none'",
		problem: csp,
	},
	{
		header: "x-frame-options",
		title: "X-Frame-Options: DENY",
		problem: (v) => (v.trim().toLowerCase() === "deny" ? undefined : `"${v}" is not DENY`),
	},
	{
		header: "x-content-type-options",
		title: "X-Content-Type-Options: nosniff",
		problem: (v) => (v.trim().toLowerCase() === "nosniff" ? undefined : `"${v}" is not nosniff`),
	},
	{
		header: "referrer-policy",
		title: "Referrer-Policy: no-referrer",
		problem: (v) => (v.trim().toLowerCase() === "no-referrer" ? undefined : `"${v}" is not no-referrer`),
	},
	{
		header: "permissions-policy",
		title: "Permissions-Policy: camera, microphone, geolocation off",
		problem: permissions,
	},
];

const ACCESS_FIRST = "Access answered first, so the Worker's own answer was not seen";
const NO_WORKER_ANSWER = "no request got an answer from the Worker itself";

/** Why there is nothing to judge: Access in the way, or nothing answered at all. */
const whyUnseen = (answers: readonly Answer[]): string =>
	answers.some((a) => a.kind === "access") ? ACCESS_FIRST : NO_WORKER_ANSWER;

function headerCheck(rule: HeaderRule, workerAnswers: readonly Answer[], why: string): CheckResult {
	if (workerAnswers.length === 0) return { name: rule.title, status: "unseen", detail: why };
	for (const answer of workerAnswers) {
		const value = answer.headers?.get(rule.header) ?? null;
		const problem = value === null ? `${rule.header} is missing` : rule.problem(value);
		if (problem !== undefined)
			return {
				name: rule.title,
				status: "fail",
				detail: `${answer.path} (${answer.note}): ${printable(problem, 160)}`,
			};
	}
	return {
		name: rule.title,
		status: "pass",
		detail: `on all ${String(workerAnswers.length)} answers from the Worker`,
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The checks

const unreached = (answer: Answer): string => answer.note;

function loginCheck(answer: Answer): CheckResult {
	const name = `GET ${answer.path}: a login or a 401/403, never data`;
	const { status } = answer;
	if (answer.kind === "unreachable") return { name, status: "fail", detail: unreached(answer) };
	if (answer.kind === "access") return { name, status: "pass", detail: `Access login (${answer.note})` };
	if (answer.kind === "app" && (status === 401 || status === 403)) {
		return { name, status: "pass", detail: `refused by the Worker (${answer.note})` };
	}
	if (answer.kind === "data" || answer.kind === "health") {
		return { name, status: "fail", detail: `${answer.note} without signing in` };
	}
	return { name, status: "fail", detail: `expected a login or a 401/403, got ${answer.note}` };
}

function healthCheck(answer: Answer): CheckResult {
	const name = `GET ${HEALTH_PATH}: answers only { "status": "ok" }`;
	if (answer.kind === "unreachable") return { name, status: "fail", detail: unreached(answer) };
	if (answer.kind === "access") return { name, status: "unseen", detail: ACCESS_FIRST };
	if (answer.kind === "health") return { name, status: "pass", detail: answer.note };
	return { name, status: "fail", detail: `expected 200 { status: ok }, got ${answer.note}` };
}

function devCheck(answer: Answer): CheckResult {
	const name = `GET ${answer.path}: not served (404)`;
	if (answer.kind === "unreachable") return { name, status: "fail", detail: unreached(answer) };
	if (answer.status === 404 && answer.kind === "app")
		return { name, status: "pass", detail: "404 not_found" };
	if (
		answer.kind === "access" ||
		(answer.kind === "app" && (answer.status === 401 || answer.status === 403))
	) {
		return {
			name,
			status: "unseen",
			detail: `refused before the route was reached (${answer.note}); the 404 itself can only be seen signed in`,
		};
	}
	return { name, status: "fail", detail: `expected 404, got ${answer.note}` };
}

function nowCheck(answer: Answer): CheckResult {
	const name = "X-Now header is refused (400 now_override_not_allowed)";
	if (answer.kind === "unreachable") return { name, status: "fail", detail: unreached(answer) };
	if (answer.kind === "access") return { name, status: "unseen", detail: ACCESS_FIRST };
	if (answer.status === 400 && answer.code === "now_override_not_allowed") {
		return { name, status: "pass", detail: answer.note };
	}
	return { name, status: "fail", detail: `expected 400 now_override_not_allowed, got ${answer.note}` };
}

/**
 * The probes that claim to come from another origin must have been answered by the Worker itself, or this can't pass:
 * Access's answer says nothing about the Worker's CORS. (`Access-Control-Allow-Credentials` is not checked here.)
 */
function corsCheck(answers: readonly Answer[], origined: readonly Answer[], why: string): CheckResult {
	const name =
		"Access-Control-Allow-Origin is never *, null or the caller's origin (Allow-Credentials not checked)";
	// Access's own login redirect carries no data and is not the Worker's setting: Access may add a header of its
	// own to it (it has been seen echoing the caller's origin). Only the Worker's answers are judged.
	for (const answer of answers.filter((a) => a.kind !== "access")) {
		const value = answer.headers?.get("access-control-allow-origin") ?? null;
		if (value === "*" || value === "null" || value === OTHER_ORIGIN) {
			return {
				name,
				status: "fail",
				detail: `${answer.path} (${answer.note}) sends "${printable(value, 60)}"`,
			};
		}
	}
	const fromWorker = (a: Answer): boolean => a.kind === "app" || a.kind === "health";
	if (!origined.every(fromWorker)) return { name, status: "unseen", detail: why };
	return {
		name,
		status: "pass",
		detail: `none of the ${String(origined.length)} answers to a cross-origin request allows another origin`,
	};
}

/** Makes the unauthenticated requests and judges them. Never throws: a request that fails is a failed check. */
export async function runChecks(origin: string, fetcher: Fetcher): Promise<CheckResult[]> {
	const data = [];
	for (const path of DATA_PATHS) data.push(await probe(origin, fetcher, path));
	// The health probe also claims another origin, so the CORS check has two Worker answers to judge.
	const health = await probe(origin, fetcher, HEALTH_PATH, { Origin: OTHER_ORIGIN });
	const dev = [];
	for (const path of DEV_PATHS) dev.push(await probe(origin, fetcher, path));
	const now = await probe(origin, fetcher, "/api/me", { "X-Now": NOW_PROBE });
	const cors = await probe(origin, fetcher, "/api/me", { Origin: OTHER_ORIGIN });

	const all = [...data, health, ...dev, now, cors];
	const workerAnswers = all.filter((a) => a.kind === "app" || a.kind === "health");
	const why = whyUnseen(all);
	return [
		...data.map(loginCheck),
		healthCheck(health),
		...HEADER_RULES.map((rule) => headerCheck(rule, workerAnswers, why)),
		...dev.map(devCheck),
		nowCheck(now),
		corsCheck(all, [health, cors], why),
	];
}

// ---------------------------------------------------------------------------------------------------------------
// The report

const LABEL: Record<Status, string> = { pass: "PASS  ", fail: "FAIL  ", unseen: "UNSEEN" };

export interface Report {
	readonly lines: string[];
	readonly exitCode: 0 | 1;
}

/**
 * One line per check, then a result line. Exit 1 when any check failed. Checks that could not be seen are not a fail,
 * unless `strict`: then they are, because "not seen" is not "proved".
 */
export function report(results: readonly CheckResult[], options: { readonly strict: boolean }): Report {
	const lines = results.map((r) => `${LABEL[r.status]} ${r.name}: ${r.detail}`);
	const failed = results.filter((r) => r.status === "fail").length;
	const unseen = results.filter((r) => r.status === "unseen").length;
	const passed = results.length - failed - unseen;
	if (results.length === 0) return { lines: [...lines, "RESULT: FAIL (no checks ran)"], exitCode: 1 };
	if (failed > 0) {
		return {
			lines: [...lines, `RESULT: FAIL (${String(failed)} of ${String(results.length)} checks failed)`],
			exitCode: 1,
		};
	}
	if (unseen === 0)
		return {
			lines: [...lines, `RESULT: PASS (${String(passed)} of ${String(results.length)} checks)`],
			exitCode: 0,
		};
	if (options.strict) {
		return {
			lines: [...lines, `RESULT: FAIL (strict): ${String(unseen)} checks could not be seen`],
			exitCode: 1,
		};
	}
	return {
		lines: [
			...lines,
			`RESULT: PASS, BUT ${String(unseen)} CHECKS COULD NOT BE SEEN (${String(passed)} passed). Not seen is not proved: see docs/deploy.md.`,
		],
		exitCode: 0,
	};
}
