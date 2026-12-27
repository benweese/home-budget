import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { checkLoginSettings, type ApiAnswer } from "./check-login-settings-lib.ts";

const TEAM = "https://example-team.cloudflareaccess.com";
const OTHER_TEAM = "https://other-team.cloudflareaccess.com";
const AUD = "0123456789abcdef".repeat(4);
const OTHER_AUD = "fedcba9876543210".repeat(4);
const ACCOUNT = "a".repeat(32);
const ENV = {
	D1_DATABASE_ID: "00000000-0000-4000-8000-000000000000",
	TEAM_DOMAIN: TEAM,
	POLICY_AUD: AUD,
	CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
	CLOUDFLARE_API_TOKEN: "made-up-token",
};
const SCRIPT = `/accounts/${ACCOUNT}/workers/scripts/home-budget`;

type Vars = Readonly<Record<string, string>>;

const plain = (vars: Vars) =>
	Object.entries(vars).map(([name, text]) => ({ type: "plain_text", name, text }));

const ok = (result: unknown): ApiAnswer => ({ status: 200, body: { success: true, errors: [], result } });
const failed = (status: number, code: number): ApiAnswer => ({
	status,
	body: { success: false, errors: [{ code, message: "made-up message" }], result: null },
});

/** A fake Cloudflare: the newest deployment holds `versions` (id to its variables), newest deployment first. */
function live(versions: Readonly<Record<string, Vars>>, paths: string[] = []) {
	return (path: string): Promise<ApiAnswer> => {
		paths.push(path);
		if (path === `${SCRIPT}/deployments`)
			return Promise.resolve(
				ok({
					deployments: [
						{ versions: Object.keys(versions).map((id) => ({ version_id: id, percentage: 100 })) },
						{ versions: [{ version_id: "older", percentage: 100 }] },
					],
				}),
			);
		const vars = versions[path.slice(`${SCRIPT}/versions/`.length)];
		if (vars === undefined) return Promise.resolve(failed(404, 10_000));
		const bindings = [{ type: "d1", name: "DB" }, ...plain(vars)];
		return Promise.resolve(ok({ resources: { bindings } }));
	};
}

const same = { TEAM_DOMAIN: TEAM, POLICY_AUD: AUD };

/** No login value, and nothing else from a secret, may ever reach the (public) log. */
function expectNothingPrivate(text: string): void {
	for (const value of ["example-team", "other-team", AUD, OTHER_AUD, ACCOUNT, "made-up-token"])
		expect(text).not.toContain(value);
}

describe("checkLoginSettings", () => {
	test("passes when GitHub's settings match the live Worker, asking only for the newest deployment", async () => {
		const paths: string[] = [];
		const result = await checkLoginSettings(ENV, live({ v1: same }, paths));
		expect(result.exitCode).toBe(0);
		expect(paths).toEqual([`${SCRIPT}/deployments`, `${SCRIPT}/versions/v1`]);
		expectNothingPrivate(result.messages.join("\n"));
	});

	test.each([
		["GitHub has the slash", { TEAM_DOMAIN: `${TEAM}/` }, {}],
		["the live Worker has the slash", {}, { TEAM_DOMAIN: `${TEAM}/` }],
	])("a trailing slash is no difference: %s", async (_what, env, vars) => {
		const result = await checkLoginSettings({ ...ENV, ...env }, live({ v1: { ...same, ...vars } }));
		expect(result.exitCode).toBe(0);
	});

	test.each<[string, Vars, string]>([
		["a stale team domain", { ...same, TEAM_DOMAIN: OTHER_TEAM }, "TEAM_DOMAIN"],
		["a stale audience tag", { ...same, POLICY_AUD: OTHER_AUD }, "POLICY_AUD"],
		["both", { TEAM_DOMAIN: OTHER_TEAM, POLICY_AUD: OTHER_AUD }, "TEAM_DOMAIN and POLICY_AUD"],
		["a live Worker with no team domain", { POLICY_AUD: AUD }, "TEAM_DOMAIN"],
		["a live team domain with two slashes", { ...same, TEAM_DOMAIN: `${TEAM}//` }, "TEAM_DOMAIN"],
	])("stops on %s, naming the setting and no value", async (_what, vars, names) => {
		const result = await checkLoginSettings(ENV, live({ v1: vars }));
		expect(result.exitCode).toBe(1);
		const text = result.messages.join("\n");
		expect(text).toContain(`${names} from GitHub`);
		expect(text).toContain("Nothing was released or deployed");
		expectNothingPrivate(text);
	});

	test("compares every version that is serving traffic", async () => {
		const result = await checkLoginSettings(ENV, live({ v1: same, v2: { ...same, POLICY_AUD: OTHER_AUD } }));
		expect(result.exitCode).toBe(1);
	});

	test("lets a deliberate change through, with a warning", async () => {
		const result = await checkLoginSettings(
			{ ...ENV, LOGIN_CHANGE_OK: "true" },
			live({ v1: { ...same, TEAM_DOMAIN: OTHER_TEAM } }),
		);
		expect(result.exitCode).toBe(0);
		expect(result.messages.join("\n")).toMatch(/^::warning::TEAM_DOMAIN /);
		expectNothingPrivate(result.messages.join("\n"));
	});

	test.each(["false", "", "1", "TRUE"])("LOGIN_CHANGE_OK=%j lets nothing through", async (value) => {
		const result = await checkLoginSettings(
			{ ...ENV, LOGIN_CHANGE_OK: value },
			live({ v1: { ...same, TEAM_DOMAIN: OTHER_TEAM } }),
		);
		expect(result.exitCode).toBe(1);
	});

	test.each([
		["a bad team domain", { TEAM_DOMAIN: "http://example-team.cloudflareaccess.com" }, "TEAM_DOMAIN"],
		["a missing audience tag", { POLICY_AUD: "" }, "POLICY_AUD"],
		["a missing database id", { D1_DATABASE_ID: undefined }, "D1_DATABASE_ID"],
		["no account id", { CLOUDFLARE_ACCOUNT_ID: "" }, "CLOUDFLARE_ACCOUNT_ID"],
		["no token", { CLOUDFLARE_API_TOKEN: undefined }, "CLOUDFLARE_API_TOKEN"],
	])("stops on %s before asking Cloudflare, override or not", async (_what, env, name) => {
		const paths: string[] = [];
		const result = await checkLoginSettings(
			{ ...ENV, ...env, LOGIN_CHANGE_OK: "true" },
			live({ v1: same }, paths),
		);
		expect(result.exitCode).toBe(1);
		expect(result.messages.join("\n")).toContain(name);
		expect(paths).toEqual([]);
		expectNothingPrivate(result.messages.join("\n"));
	});

	test("an empty CUSTOM_DOMAIN (an unset secret) is fine", async () => {
		const result = await checkLoginSettings({ ...ENV, CUSTOM_DOMAIN: "" }, live({ v1: same }));
		expect(result.exitCode).toBe(0);
	});

	test("passes when there is no live Worker yet", async () => {
		const result = await checkLoginSettings(ENV, () => Promise.resolve(failed(404, 10_007)));
		expect(result.exitCode).toBe(0);
		expect(result.messages.join("\n")).toContain("No live Worker yet");
	});

	test.each<[string, () => Promise<ApiAnswer>]>([
		["a refused token", () => Promise.resolve(failed(403, 10_000))],
		["some other 404", () => Promise.resolve(failed(404, 7003))],
		["a server error with no body", () => Promise.resolve({ status: 500, body: undefined })],
		["a network failure", () => Promise.reject(new Error(`no route to ${ACCOUNT}`))],
		["an answer that isn't a success", () => Promise.resolve({ status: 200, body: { success: false } })],
		["no deployments", () => Promise.resolve(ok({ deployments: [] }))],
		["a deployment with no version", () => Promise.resolve(ok({ deployments: [{ versions: [] }] }))],
		[
			"a version with no id",
			() => Promise.resolve(ok({ deployments: [{ versions: [{ percentage: 100 }] }] })),
		],
		[
			"a version with no bindings",
			() => Promise.resolve(ok({ deployments: [{ versions: [{ version_id: "v1" }] }] })),
		],
	])("can't read the live settings (%s): stops, unless a change is allowed", async (_what, get) => {
		const stopped = await checkLoginSettings(ENV, get);
		expect(stopped.exitCode).toBe(1);
		expect(stopped.messages.join("\n")).toContain("Couldn't read the live login settings");
		expectNothingPrivate(stopped.messages.join("\n"));
		const allowed = await checkLoginSettings({ ...ENV, LOGIN_CHANGE_OK: "true" }, get);
		expect(allowed.exitCode).toBe(0);
		expect(allowed.messages.join("\n")).toMatch(/^::warning::Couldn't read/);
	});
});

describe("only a real answer from Cloudflare counts", () => {
	/** A good fake, except that `change` rewrites the answer to the paths ending in `suffix`. */
	const bent = (suffix: string, change: (answer: ApiAnswer) => ApiAnswer) => {
		const good = live({ v1: same });
		return async (path: string): Promise<ApiAnswer> => {
			const answer = await good(path);
			return path.endsWith(suffix) ? change(answer) : answer;
		};
	};

	test.each(["/deployments", "/versions/v1"])(
		"an error status on %s stops, whatever the body",
		async (at) => {
			const result = await checkLoginSettings(
				ENV,
				bent(at, (answer) => ({ ...answer, status: 500 })),
			);
			expect(result.exitCode).toBe(1);
		},
	);

	test.each(["/deployments", "/versions/v1"])(
		"success: false on %s stops, whatever the result",
		async (at) => {
			const get = bent(at, (answer) => ({
				status: 200,
				body: Object.assign({}, answer.body, { success: false }),
			}));
			expect((await checkLoginSettings(ENV, get)).exitCode).toBe(1);
		},
	);

	test("the no-such-Worker code only counts with a 404", async () => {
		const result = await checkLoginSettings(ENV, () => Promise.resolve(failed(500, 10_007)));
		expect(result.exitCode).toBe(1);
	});

	test("a version with no id stops, even if asking for it would answer", async () => {
		const get = (path: string): Promise<ApiAnswer> =>
			Promise.resolve(
				path.endsWith("/deployments")
					? ok({ deployments: [{ versions: [{ percentage: 100 }] }] })
					: ok({ resources: { bindings: plain(same) } }),
			);
		expect((await checkLoginSettings(ENV, get)).exitCode).toBe(1);
	});

	test("only a plain-text variable counts as the live value", async () => {
		const get = bent("/versions/v1", () => {
			const bindings = plain(same).map((binding) => ({ ...binding, type: "secret_text" }));
			return ok({ resources: { bindings } });
		});
		expect((await checkLoginSettings(ENV, get)).exitCode).toBe(1);
	});
});

describe("masking the live values in the run log", () => {
	const onActions = { ...ENV, GITHUB_ACTIONS: "true" };
	const longTeam = "https://a-much-longer-team-name.cloudflareaccess.com";

	test("asks GitHub to hide every live value, whole and as Wrangler cuts it off", async () => {
		const result = await checkLoginSettings(
			onActions,
			live({ v1: { TEAM_DOMAIN: longTeam, POLICY_AUD: OTHER_AUD, OTHER_VAR: "not-a-login-value" } }),
		);
		expect(result.exitCode).toBe(1);
		expect(result.masks).toEqual([longTeam, longTeam.slice(0, 37), OTHER_AUD, OTHER_AUD.slice(0, 37)]);
		expectNothingPrivate(result.messages.join("\n"));
	});

	test("hides the live team domain without its slash too, once each", async () => {
		const result = await checkLoginSettings(
			onActions,
			live({ v1: { TEAM_DOMAIN: `${TEAM}/` }, v2: { TEAM_DOMAIN: TEAM } }),
		);
		// Cut to 37 characters the two forms are the same text, so it is listed once.
		expect(result.masks).toEqual([`${TEAM}/`, TEAM.slice(0, 37), TEAM]);
	});

	test("escapes a value so it stays on one command line", async () => {
		const result = await checkLoginSettings(onActions, live({ v1: { POLICY_AUD: "a%b\r\nc" } }));
		expect(result.masks).toEqual(["a%25b%0D%0Ac"]);
	});

	test("outside GitHub Actions no value is handed out to print", async () => {
		const result = await checkLoginSettings(ENV, live({ v1: same }));
		expect(result.masks).toEqual([]);
	});
});

describe("check-login-settings.mjs", () => {
	const script = fileURLToPath(new URL("check-login-settings.mjs", import.meta.url));

	test("runs on Node alone, and exits 1 with a plain message when a setting is bad", () => {
		const result = spawnSync(process.execPath, [script], {
			env: { ...ENV, TEAM_DOMAIN: "nonsense" },
			encoding: "utf8",
		});
		expect(result.status).toBe(1);
		expect(result.stderr).toContain("::error::TEAM_DOMAIN");
	});
});

describe("the deploy workflow", () => {
	const workflow = readFileSync(new URL("../../../.github/workflows/deploy.yml", import.meta.url), "utf8");
	const steps = workflow.split(/^(?= {6}- )/m).filter((part) => /^ {6}- /.test(part));
	const indexOf = (text: string): number => {
		const index = steps.findIndex((part) => part.includes(text));
		if (index === -1) throw new Error(`deploy.yml has no step with "${text}"`);
		return index;
	};
	const check = indexOf("- name: Check the login settings match the live Worker");

	test("checks before a migration is applied or a release published", () => {
		expect(check).toBeLessThan(indexOf("- name: Apply the database migrations"));
		expect(check).toBeLessThan(indexOf("- name: Publish the release"));
	});

	test("runs for new releases and redeploys, never on a dry run", () => {
		expect(steps[check]).toMatch(/^ {8}if: inputs\.dry_run != true$/m);
		expect(steps[check]).toContain("run: node apps/worker/scripts/check-login-settings.mjs");
	});

	test("hides the values from GitHub in the log on every run, dry runs included, before anything prints them", () => {
		const mask = indexOf("- name: Hide the login values in the log");
		expect(mask).toBeLessThan(check);
		expect(steps[mask]).not.toMatch(/^ {8}if:/m);
		const script = steps[mask]?.split("        run: |\n")[1] ?? "";
		const result = spawnSync("bash", ["-e", "-c", script], {
			env: { TEAM_DOMAIN: `${TEAM}/`, POLICY_AUD: AUD },
			encoding: "utf8",
		});
		expect(result.status).toBe(0);
		expect(result.stdout.trim().split("\n")).toEqual(
			[TEAM, TEAM.slice(0, 37), AUD.slice(0, 37)].map((value) => `::add-mask::${value}`),
		);
	});

	test("has main's script and Node 24 ready, and installs nothing before it", () => {
		// Within its own job: the "check" job ahead of it has no token at all.
		const job = workflow.slice(workflow.indexOf("\n  deploy:\n"));
		const before = job.slice(job.indexOf("    steps:"), job.indexOf("- name: Check the login settings"));
		expect(before).toContain("uses: actions/checkout@");
		expect(before).toContain("uses: actions/setup-node@");
		expect(before).not.toMatch(/npm (ci|install)/);
	});

	test("passes it every setting, and the deliberate-change box", () => {
		for (const name of [
			"D1_DATABASE_ID",
			"TEAM_DOMAIN",
			"POLICY_AUD",
			"CUSTOM_DOMAIN",
			"CLOUDFLARE_API_TOKEN",
			"CLOUDFLARE_ACCOUNT_ID",
		])
			expect(steps[check]).toContain(`${name}: \${{ secrets.${name} }}`);
		expect(steps[check]).toContain("LOGIN_CHANGE_OK: ${{ inputs.login_change == true }}");
		const input = workflow.slice(
			workflow.indexOf("\n      login_change:\n"),
			workflow.indexOf("\n      dry_run:\n"),
		);
		expect(input).toContain("\n        default: false");
	});
});
