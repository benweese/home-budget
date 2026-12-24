/**
 * The deploy's login guard: compares the two settings every sign-in depends on (`TEAM_DOMAIN`, `POLICY_AUD`) with what
 * the live Worker has now, before anything is released or changed. A deploy overwrites the live Worker's variables, so
 * a stale value in GitHub would otherwise lock everyone out. Read-only: it sends GETs and nothing else.
 *
 * Pure (no network, no environment): the run takes the environment and a `get` function as parameters.
 * `check-login-settings.mjs` is the thin command line around it. Messages name settings and never hold a value: the
 * run log is public, and GitHub only hides the values it was given, not the live ones. Wrangler does print the live
 * ones later (its remote-and-local diff), so on GitHub the run also returns them as `masks` for the runner to hide.
 */

import { buildConfig, validateInputs } from "./generate-config-lib.ts";

export interface ApiAnswer {
	readonly status: number;
	/** The parsed JSON, or undefined when the answer had none. */
	readonly body: unknown;
}

/** A GET on Cloudflare's API; `path` starts after `/client/v4`. */
export type ApiGet = (path: string) => Promise<ApiAnswer>;

export interface LoginCheckResult {
	readonly exitCode: 0 | 1;
	readonly messages: string[];
	/** Live values for `::add-mask::`, escaped for it; empty outside GitHub Actions. */
	readonly masks: string[];
}

/** Cloudflare's error code for a Worker that doesn't exist. */
const NO_SUCH_WORKER = 10_007;

/** Wrangler's bindings table shows this much of a long value, then "...". */
const WRANGLER_SHOWS = 37;

const NOTHING_CHANGED = "Nothing was released or deployed.";

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const field = (value: unknown, name: string): unknown =>
	isRecord(value) ? new Map(Object.entries(value)).get(name) : undefined;

const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** The live settings couldn't be read. The message holds a status at most, never anything Cloudflare sent. */
class Unreadable extends Error {}

/** The `result` of a successful answer. */
function resultOf(answer: ApiAnswer): unknown {
	if (answer.status !== 200 || field(answer.body, "success") !== true)
		throw new Unreadable(`Cloudflare answered ${String(answer.status)}`);
	return field(answer.body, "result");
}

/**
 * The plain-text variables of every version serving traffic right now (normally one), or `none` when there is no such
 * Worker yet.
 */
async function liveVariables(script: string, get: ApiGet): Promise<Map<string, string>[] | "none"> {
	const deployments = await get(`${script}/deployments`);
	if (
		deployments.status === 404 &&
		list(field(deployments.body, "errors")).some((error) => field(error, "code") === NO_SUCH_WORKER)
	)
		return "none";
	// The first deployment in the list is the one serving traffic.
	const latest = list(field(resultOf(deployments), "deployments"))[0];
	const versions = list(field(latest, "versions"));
	if (versions.length === 0) throw new Unreadable("no live deployment was listed");
	const all: Map<string, string>[] = [];
	for (const version of versions) {
		const id = field(version, "version_id");
		if (typeof id !== "string") throw new Unreadable("a live version has no id");
		const detail = resultOf(await get(`${script}/versions/${encodeURIComponent(id)}`));
		const bindings = field(field(detail, "resources"), "bindings");
		if (!Array.isArray(bindings)) throw new Unreadable("a live version lists no settings");
		const variables = new Map<string, string>();
		for (const binding of list(bindings)) {
			const name = field(binding, "name");
			const text = field(binding, "text");
			if (field(binding, "type") === "plain_text" && typeof name === "string" && typeof text === "string")
				variables.set(name, text);
		}
		all.push(variables);
	}
	return all;
}

const stop = (...messages: string[]): LoginCheckResult => ({ exitCode: 1, messages, masks: [] });
const go = (...messages: string[]): LoginCheckResult => ({ exitCode: 0, messages, masks: [] });

/** Every form of the live login values that a later step could print. */
function masksFor(live: readonly Map<string, string>[]): string[] {
	const values = live
		.flatMap((variables) => [variables.get("TEAM_DOMAIN"), variables.get("POLICY_AUD")])
		.flatMap((value) => (value === undefined ? [] : [value, value.replace(/\/$/, "")]))
		.flatMap((value) => [value, value.slice(0, WRANGLER_SHOWS)])
		.filter((value) => value !== "")
		.map((value) => value.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A"));
	return [...new Set(values)];
}

/** The whole run: the environment and Cloudflare's answers in, pass or stop and plain words out. */
export async function checkLoginSettings(
	env: Readonly<Record<string, string | undefined>>,
	get: ApiGet,
): Promise<LoginCheckResult> {
	// The same checks the config step makes, but before the release. An unset optional secret arrives empty.
	const checked = validateInputs("production", {
		...env,
		CUSTOM_DOMAIN: env["CUSTOM_DOMAIN"] === "" ? undefined : env["CUSTOM_DOMAIN"],
	});
	const account = env["CLOUDFLARE_ACCOUNT_ID"] ?? "";
	const problems = checked.ok ? [] : [...checked.errors];
	if (account === "") problems.push("CLOUDFLARE_ACCOUNT_ID is missing or empty.");
	if ((env["CLOUDFLARE_API_TOKEN"] ?? "") === "") problems.push("CLOUDFLARE_API_TOKEN is missing or empty.");
	if (!checked.ok || problems.length > 0)
		return stop(...problems.map((problem) => `::error::${problem}`), NOTHING_CHANGED);

	const inputs = checked.value;
	const { name, vars } = buildConfig(inputs);
	// The workflow's "Login settings are changing" box: a difference is meant.
	const allowed = env["LOGIN_CHANGE_OK"] === "true";
	let live: Map<string, string>[] | "none";
	try {
		live = await liveVariables(`/accounts/${encodeURIComponent(account)}/workers/scripts/${name}`, get);
	} catch (error) {
		const why = error instanceof Unreadable ? error.message : "the request failed";
		const what = `Couldn't read the live login settings (${why}).`;
		return allowed
			? go(`::warning::${what} Deploying anyway: the box for a deliberate change is ticked.`)
			: stop(
					`::error::${what} ${NOTHING_CHANGED} Run again; if it keeps failing and you are sure of the values in GitHub, run with "Login settings are changing" ticked.`,
				);
	}
	if (live === "none") return go("No live Worker yet, so there are no login settings to compare.");
	const masks = env["GITHUB_ACTIONS"] === "true" ? masksFor(live) : [];

	const wanted: readonly (readonly [string, string])[] = [
		["TEAM_DOMAIN", vars.TEAM_DOMAIN],
		["POLICY_AUD", vars.POLICY_AUD],
	];
	const differing = wanted
		.filter(([setting, value]) =>
			live.some((variables) => {
				const now = variables.get(setting);
				// One trailing slash on the live team domain is no difference: the Worker ignores it.
				return (setting === "TEAM_DOMAIN" ? now?.replace(/\/$/, "") : now) !== value;
			}),
		)
		.map(([setting]) => setting);
	if (differing.length === 0)
		return { ...go("The login settings from GitHub match the live Worker."), masks };

	const names = differing.join(" and ");
	const what = `${names} from GitHub ${differing.length === 1 ? "differs" : "differ"} from what the live Worker has.`;
	const verdict = allowed
		? go(`::warning::${what} Deploying anyway: the box for a deliberate change is ticked.`)
		: stop(
				`::error::${what} ${NOTHING_CHANGED} A deploy would overwrite the live value and could lock everyone out.`,
				"If the app logs in fine now, GitHub is out of date: repository Settings, Environments, production, Environment secrets. Fix it and run again.",
				'If you are changing it on purpose, run again with "Login settings are changing" ticked.',
				"To see the live value: Cloudflare dashboard, Workers & Pages, home-budget, Settings, Variables and Secrets.",
			);
	return { ...verdict, masks };
}
