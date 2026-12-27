/**
 * The logic behind `scripts/public-demo-check.mjs`: what a stranger finds at the PUBLIC demo's address. Pure apart from
 * the `fetcher` it is given, so the tests use a fake one and nothing here touches the network.
 *
 * `security-check` (security-check-lib.ts) is for a site behind Cloudflare Access: it passes when the visitor gets a login
 * and never data. This is the other question, for the demo that has no login: it is open on purpose, so is it safe to be?
 * The public demo is only the built files (`config:generate --mode public-demo`: no Worker code, database, bucket or secret),
 * so the checks ask for exactly that: the page opens (no Access in front), the headers are strict, no cookie is set, no
 * `/api` address answers with data, and the files carry no address, login or API client.
 *
 * It sends plain GET requests with no cookie or token, follows no redirect, and never prints a body.
 */

import {
	hsts,
	isAccessLocation,
	permissions,
	printable,
	tokens,
	type CheckResult,
	type Fetcher,
	type HeaderProblem,
} from "./security-check-lib.ts";

/** Addresses the demo must not answer with data. With no Worker behind the files they all get the page or a 404. */
export const API_PATHS = [
	"/api/me",
	"/api/entries",
	"/api/snapshot/dashboard",
	"/api/settings",
	"/api/simplefin",
	"/api/dev/login",
	"/api/health",
] as const;

/** The `Origin` the cross-origin probe claims to be. Nothing may answer by allowing it. */
export const OTHER_ORIGIN = "https://other.example";

/** Most files read from one site (the page and the scripts it loads): a bound on the work, not a limit on the app. */
export const MAX_FILES = 24;
/** Most bytes read from one file. The built app is under 1 MB a file. */
export const MAX_FILE_BYTES = 4_000_000;

/** What the demo's own page says about itself, in the script the home page loads (the demo login's words). */
export const DEMO_MARKER = "Demo data";
/** Only the API-backed build has this (the typed client reads the server's clock from it). Its presence means the wrong build. */
export const API_BUILD_MARKER = "X-Server-Now";

// Bounded on purpose: an unbounded `+` before the @ is quadratic on a long run of letters, and the text is a stranger's.
const EMAIL = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}\.[A-Za-z]{2,24}/;
/** What a Cloudflare Access login leaves in a page or a script: its team address, its cookie, its token header. */
const ACCESS_WORDS = /cloudflareaccess\.com|cdn-cgi\/access|CF_Authorization|Cf-Access-Jwt-Assertion/i;

interface Answer {
	readonly path: string;
	readonly status: number | undefined;
	readonly headers: Headers | undefined;
	readonly type: string;
	readonly location: string;
	/** The body, only for the page and its scripts (otherwise ""). */
	readonly text: string;
	readonly error: string | undefined;
}

/** The body as text, but only the first `MAX_FILE_BYTES` of it: the stream is cancelled at the cap, never read to the end. */
async function readCapped(res: Response): Promise<string> {
	if (res.body === null) return "";
	const reader: ReadableStreamDefaultReader<Uint8Array> = res.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (let part = await reader.read(); !part.done; part = await reader.read()) {
		chunks.push(part.value);
		total += part.value.byteLength;
		if (total >= MAX_FILE_BYTES) {
			await reader.cancel();
			break;
		}
	}
	const bytes = new Uint8Array(Math.min(total, MAX_FILE_BYTES));
	let at = 0;
	for (const chunk of chunks) {
		const room = bytes.length - at;
		if (room <= 0) break;
		bytes.set(chunk.subarray(0, room), at);
		at += Math.min(chunk.byteLength, room);
	}
	return new TextDecoder().decode(bytes);
}

async function get(
	origin: string,
	fetcher: Fetcher,
	path: string,
	options: { readonly read: boolean; readonly extra?: Record<string, string> },
): Promise<Answer> {
	try {
		const res = await fetcher(`${origin}${path}`, {
			method: "GET",
			redirect: "manual",
			credentials: "omit",
			headers: { Accept: options.read ? "text/html,*/*" : "application/json", ...options.extra },
		});
		const text = options.read ? await readCapped(res) : "";
		return {
			path,
			status: res.status,
			headers: res.headers,
			type: (res.headers.get("content-type") ?? "").toLowerCase(),
			location: res.headers.get("location") ?? "",
			text,
			error: undefined,
		};
	} catch (error) {
		return {
			path,
			status: undefined,
			headers: undefined,
			type: "",
			location: "",
			text: "",
			error: error instanceof Error ? printable(error.message, 80) : "unknown error",
		};
	}
}

const is2xx = (status: number | undefined): boolean => status !== undefined && status >= 200 && status < 300;
const pass = (name: string, detail: string): CheckResult => ({ name, status: "pass", detail });
const fail = (name: string, detail: string): CheckResult => ({ name, status: "fail", detail });

/** Where Cloudflare's Web Analytics beacon loads from. */
const ANALYTICS_BEACON = "https://static.cloudflareinsights.com";

// ---------------------------------------------------------------------------------------------------------------
// The page's headers (static files: the policy is apps/web/public/_headers)

function csp(value: string): HeaderProblem {
	const directives = tokens(value, ";");
	const own = (name: string): string | undefined =>
		directives.find((d) => d === name || d.startsWith(`${name} `));
	const expected: [string, string][] = [
		["default-src", "default-src 'self'"],
		["style-src", "style-src 'self'"],
		["frame-ancestors", "frame-ancestors 'none'"],
		["object-src", "object-src 'none'"],
		["base-uri", "base-uri 'none'"],
	];
	for (const [name, wanted] of expected) {
		if (own(name) !== wanted) return `${name} is not exactly ${wanted.slice(name.length + 1)}`;
	}
	// The beacon Cloudflare's proxy adds for Web Analytics is the one outside script the demo may allow.
	const scripts = own("script-src");
	if (scripts !== "script-src 'self'" && scripts !== `script-src 'self' ${ANALYTICS_BEACON}`)
		return "script-src is not 'self', with or without the analytics beacon";
	if (/'unsafe-|\*/.test(value.toLowerCase())) return "it allows unsafe-inline, unsafe-eval or a wildcard";
	return undefined;
}

const exactly =
	(wanted: string) =>
	(value: string): HeaderProblem =>
		value.trim().toLowerCase() === wanted ? undefined : `"${printable(value, 60)}" is not ${wanted}`;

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
		header: "content-security-policy",
		title: "Content-Security-Policy: own files only, no inline script or style, no framing",
		problem: csp,
	},
	{ header: "x-frame-options", title: "X-Frame-Options: DENY", problem: exactly("deny") },
	{ header: "x-content-type-options", title: "X-Content-Type-Options: nosniff", problem: exactly("nosniff") },
	{ header: "referrer-policy", title: "Referrer-Policy: no-referrer", problem: exactly("no-referrer") },
	{
		header: "permissions-policy",
		title: "Permissions-Policy: camera, microphone, geolocation off",
		problem: permissions,
	},
	{
		header: "cross-origin-opener-policy",
		title: "Cross-Origin-Opener-Policy: same-origin",
		problem: exactly("same-origin"),
	},
];

function headerCheck(rule: HeaderRule, page: Answer): CheckResult {
	const value = page.headers?.get(rule.header) ?? null;
	if (value === null) return fail(rule.title, `${rule.header} is missing on the home page`);
	const problem = rule.problem(value);
	return problem === undefined
		? pass(rule.title, "on the home page")
		: fail(rule.title, printable(problem, 160));
}

// ---------------------------------------------------------------------------------------------------------------
// The files

/** Same-origin script addresses in some text: `<script src>` and `<link rel=modulepreload>` in a page, `import()` in a script. */
export function scriptPaths(text: string, origin: string): string[] {
	const found = new Set<string>();
	const add = (raw: string | undefined): void => {
		if (raw === undefined) return;
		let url: URL;
		try {
			url = new URL(raw, `${origin}/assets/`);
		} catch {
			return;
		}
		if (url.origin === origin && url.pathname.endsWith(".js")) found.add(url.pathname);
	};
	for (const m of text.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)) add(m[1]);
	for (const m of text.matchAll(/<link[^>]*rel="modulepreload"[^>]*\shref="([^"]+)"/g)) add(m[1]);
	for (const m of text.matchAll(/["'`](\.\/[\w.-]+\.js|\/assets\/[\w.-]+\.js)["'`]/g)) add(m[1]);
	return [...found];
}

/** The page, then every script it reaches (and the scripts those load), up to `MAX_FILES` files. */
async function readSite(origin: string, fetcher: Fetcher, page: Answer): Promise<Answer[]> {
	const files: Answer[] = [];
	const seen = new Set<string>();
	const queue = scriptPaths(page.text, origin);
	for (let path = queue.shift(); path !== undefined && files.length < MAX_FILES; path = queue.shift()) {
		if (seen.has(path)) continue;
		seen.add(path);
		const file = await get(origin, fetcher, path, { read: true });
		files.push(file);
		if (is2xx(file.status)) queue.push(...scriptPaths(file.text, origin));
	}
	return files;
}

// ---------------------------------------------------------------------------------------------------------------
// The checks

/** Makes the requests and judges them. Never throws: a request that fails is a failed check. */
export async function runPublicChecks(origin: string, fetcher: Fetcher): Promise<CheckResult[]> {
	const results: CheckResult[] = [];
	const page = await get(origin, fetcher, "/", { read: true });

	const openName = "GET /: the demo opens for a stranger (no login in front)";
	if (page.error !== undefined) {
		return [fail(openName, `could not reach it (${page.error})`)];
	}
	if (page.status !== undefined && page.status >= 300 && page.status < 400) {
		const toAccess = isAccessLocation(page.location, origin);
		return [
			fail(
				openName,
				toAccess
					? `a ${String(page.status)} redirect to the Access login: Access is still in front, so the demo is not public yet`
					: `a ${String(page.status)} redirect to ${printable(page.location, 80)}, not the page`,
			),
		];
	}
	if (!is2xx(page.status) || !page.type.includes("html")) {
		const accessPage = (page.status === 401 || page.status === 403) && ACCESS_WORDS.test(page.text);
		return [
			fail(
				openName,
				accessPage
					? `a ${String(page.status)} Access page: Access is still in front, so the demo is not public yet`
					: `expected the page (2xx HTML), got ${String(page.status)} ${printable(page.type || "with no content type", 40)}`,
			),
		];
	}
	results.push(pass(openName, `${String(page.status)} HTML`));
	results.push(...HEADER_RULES.map((rule) => headerCheck(rule, page)));

	// No address under /api answers with data. With no Worker behind the files, an address that isn't a file is a 404 (a
	// script's fetch) or the app's home page (a browser's navigation). Anything else, even a 2xx that isn't JSON or a 401,
	// would mean something other than the files is answering.
	const api: Answer[] = [];
	for (const path of API_PATHS) api.push(await get(origin, fetcher, path, { read: false }));
	for (const answer of api) {
		const name = `GET ${answer.path}: no data (the demo has no server behind it)`;
		if (answer.error !== undefined) results.push(fail(name, `could not reach it (${answer.error})`));
		else if (answer.status === 404 && !answer.type.includes("json")) results.push(pass(name, "404, no data"));
		else if (is2xx(answer.status) && answer.type.includes("html") && !answer.type.includes("json"))
			results.push(pass(name, `${String(answer.status)} the home page`));
		else
			results.push(
				fail(
					name,
					`expected a 404 or the home page, got ${String(answer.status)} ${printable(answer.type || "with no content type", 40)}`,
				),
			);
	}

	const cookieName = "No cookie is set, on the page or on any /api address";
	const cookied = [page, ...api].find((a) => a.headers?.get("set-cookie") != null);
	results.push(
		cookied === undefined
			? pass(cookieName, `none of the ${String(api.length + 1)} answers sets one`)
			: fail(cookieName, `${cookied.path} sets a cookie`),
	);

	const cors = [
		page,
		...api,
		await get(origin, fetcher, "/", { read: false, extra: { Origin: OTHER_ORIGIN } }),
	];
	const corsName = "Access-Control-Allow-Origin is never *, null or the caller's origin";
	const open = cors.find((a) => {
		const value = a.headers?.get("access-control-allow-origin") ?? null;
		return value === "*" || value === "null" || value === OTHER_ORIGIN;
	});
	results.push(
		open === undefined
			? pass(corsName, `none of the ${String(cors.length)} answers allows another origin`)
			: fail(corsName, `${open.path} allows another origin`),
	);

	const files = await readSite(origin, fetcher, page);
	const everything = [page, ...files];
	const unread = files.filter((f) => !is2xx(f.status));
	const filesName = "The page's scripts could all be read";
	results.push(
		files.length === 0
			? fail(filesName, "the page loads no script, so there is nothing to check")
			: unread.length > 0
				? fail(filesName, `${unread.map((f) => f.path).join(", ")} did not answer 2xx`)
				: pass(filesName, `${String(files.length)} scripts`),
	);

	const emailName = "No email address in the page or its scripts";
	const withEmail = everything.find((f) => EMAIL.test(f.text));
	results.push(
		withEmail === undefined
			? pass(emailName, `${String(everything.length)} files read`)
			: fail(emailName, `${withEmail.path} holds something shaped like an email address`),
	);

	const accessName = "No Cloudflare Access address, cookie or token header in the page or its scripts";
	const withAccess = everything.find((f) => ACCESS_WORDS.test(f.text));
	results.push(
		withAccess === undefined
			? pass(accessName, `${String(everything.length)} files read`)
			: fail(accessName, `${withAccess.path} names Cloudflare Access`),
	);

	const buildName = "It is the demo build: made-up data in the page, no API client";
	const script = files.map((f) => f.text).join("\n");
	if (script.includes(API_BUILD_MARKER))
		results.push(
			fail(
				buildName,
				"this is the API build (it talks to a server that isn't there): rebuild with `npm run app:build:public-demo`",
			),
		);
	else if (!script.includes(DEMO_MARKER))
		results.push(
			fail(
				buildName,
				`the demo's own words (“${DEMO_MARKER}”) are not in any script: is this the demo build?`,
			),
		);
	else results.push(pass(buildName, "the in-memory demo build"));

	return results;
}
