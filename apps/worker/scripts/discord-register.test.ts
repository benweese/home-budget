import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import { COMMAND_DEFINITIONS } from "../src/discord/definitions.ts";
type Send = (input: string, init: RequestInit) => Promise<Response>;
import { describeAnswer, planRegistration, registerCommands } from "./discord-register-lib.ts";

// Made-up values, built from parts: nothing here is a real token or id.
const TOKEN = `tok.${"x".repeat(40)}`;
const APP = "7".repeat(18);
const GUILD = "8".repeat(18);
const env = { DISCORD_BOT_TOKEN: TOKEN, DISCORD_APP_ID: APP, DISCORD_GUILD_ID: GUILD };

describe("planRegistration", () => {
	test("builds one PUT to the server's own commands, with the token only in the Authorization header", () => {
		const plan = planRegistration(env, COMMAND_DEFINITIONS);
		if (!plan.ok) throw new Error("expected a plan");
		expect(plan.url).toBe(`https://discord.com/api/v10/applications/${APP}/guilds/${GUILD}/commands`);
		expect(plan.init.method).toBe("PUT");
		expect(plan.init.headers).toEqual({ "Content-Type": "application/json", Authorization: `Bot ${TOKEN}` });
		expect(JSON.parse(plan.init.body)).toEqual(JSON.parse(JSON.stringify(COMMAND_DEFINITIONS)));
		expect(plan.init.body).not.toContain(TOKEN);
		expect(plan.url).not.toContain(TOKEN);
		expect(plan.names).toEqual(COMMAND_DEFINITIONS.map((d) => d.name));
	});

	test("never registers a global command: the address always has the server in it", () => {
		const plan = planRegistration(env, COMMAND_DEFINITIONS);
		if (!plan.ok) throw new Error("expected a plan");
		expect(plan.url).toMatch(/\/applications\/\d+\/guilds\/\d+\/commands$/);
	});

	test("trims what pasting adds", () => {
		const plan = planRegistration(
			{ DISCORD_BOT_TOKEN: ` ${TOKEN}\n`, DISCORD_APP_ID: ` ${APP} `, DISCORD_GUILD_ID: `${GUILD}\n` },
			COMMAND_DEFINITIONS,
		);
		expect(plan.ok).toBe(true);
	});

	test.each([
		["no token", { ...env, DISCORD_BOT_TOKEN: undefined }, "DISCORD_BOT_TOKEN isn't set"],
		["a blank token", { ...env, DISCORD_BOT_TOKEN: "  " }, "DISCORD_BOT_TOKEN isn't set"],
		[
			"a token with a space inside",
			{ ...env, DISCORD_BOT_TOKEN: `${TOKEN} more` },
			"DISCORD_BOT_TOKEN doesn't look",
		],
		["a quoted token", { ...env, DISCORD_BOT_TOKEN: `"${TOKEN}"` }, "DISCORD_BOT_TOKEN doesn't look"],
		["a short token", { ...env, DISCORD_BOT_TOKEN: "abc" }, "DISCORD_BOT_TOKEN doesn't look"],
		["no app id", { ...env, DISCORD_APP_ID: undefined }, "DISCORD_APP_ID isn't set"],
		["an app id with letters", { ...env, DISCORD_APP_ID: "12345abc67890123" }, "DISCORD_APP_ID should be"],
		[
			"an app id with a slash (path injection)",
			{ ...env, DISCORD_APP_ID: `${APP}/x` },
			"DISCORD_APP_ID should be",
		],
		["no server id", { ...env, DISCORD_GUILD_ID: undefined }, "DISCORD_GUILD_ID isn't set"],
		[
			"a server name instead of an id",
			{ ...env, DISCORD_GUILD_ID: "My Server" },
			"DISCORD_GUILD_ID should be",
		],
		["a short server id", { ...env, DISCORD_GUILD_ID: "1234" }, "DISCORD_GUILD_ID should be"],
	])("%s is refused by name, without echoing the value", (_name, values, problem) => {
		const plan = planRegistration(values, COMMAND_DEFINITIONS);
		if (plan.ok) throw new Error("expected a refusal");
		expect(plan.problems.join(" ")).toContain(problem);
		for (const value of Object.values(values)) {
			if (value !== undefined && value.trim() !== "")
				expect(plan.problems.join(" ")).not.toContain(value.trim());
		}
	});

	test("lists every problem at once", () => {
		const plan = planRegistration({}, COMMAND_DEFINITIONS);
		if (plan.ok) throw new Error("expected a refusal");
		expect(plan.problems).toHaveLength(3);
	});

	test("refuses an empty command list", () => {
		expect(planRegistration(env, []).ok).toBe(false);
	});
});

describe("describeAnswer", () => {
	test("a 200 reports the count and the names", () => {
		expect(describeAnswer(200, ["bob", "help"])).toEqual({
			message: "Registered 2 commands on the server: /bob, /help.",
			exitCode: 0,
		});
		expect(describeAnswer(200, ["bob"]).message).toBe("Registered 1 command on the server: /bob.");
	});

	test.each([
		[401, "bot token"],
		[403, "isn't in that server"],
		[404, "Application ID or Server ID"],
		[429, "slow down"],
		[500, "didn't take the commands"],
	])("%i is a failure with advice", (status, advice) => {
		const result = describeAnswer(status, ["bob"]);
		expect(result.exitCode).toBe(1);
		expect(result.message).toContain(`Discord answered ${String(status)}.`);
		expect(result.message).toContain(advice);
	});
});

describe("registerCommands", () => {
	test("sends the planned request once and prints only the count and names", async () => {
		const send = vi.fn<Send>(() =>
			Promise.resolve(new Response(JSON.stringify([{ id: "9".repeat(18), name: "bob" }]), { status: 200 })),
		);
		const result = await registerCommands(env, COMMAND_DEFINITIONS, send);
		expect(send).toHaveBeenCalledTimes(1);
		const [url, init] = send.mock.calls[0] ?? [];
		expect(url).toBe(`https://discord.com/api/v10/applications/${APP}/guilds/${GUILD}/commands`);
		expect(init).toMatchObject({ method: "PUT", redirect: "error" });
		expect(init?.signal).toBeInstanceOf(AbortSignal);
		expect(result).toEqual({
			message: `Registered ${String(COMMAND_DEFINITIONS.length)} commands on the server: ${COMMAND_DEFINITIONS.map((d) => `/${d.name}`).join(", ")}.`,
			exitCode: 0,
		});
		expect(JSON.stringify(result)).not.toContain(TOKEN);
	});

	test("with bad values nothing is sent", async () => {
		const send = vi.fn<Send>(() => Promise.resolve(new Response(null, { status: 200 })));
		const result = await registerCommands({}, COMMAND_DEFINITIONS, send);
		expect(send).not.toHaveBeenCalled();
		expect(result.exitCode).toBe(1);
		expect(result.message).toContain("Nothing was sent.");
	});

	test("Discord refusing is a plain failure, and its answer is never printed", async () => {
		const send = () => Promise.resolve(new Response(`{"message":"${TOKEN}"}`, { status: 401 }));
		const result = await registerCommands(env, COMMAND_DEFINITIONS, send);
		expect(result.exitCode).toBe(1);
		expect(result.message).toContain("401");
		expect(result.message).not.toContain(TOKEN);
	});

	test("a network failure never throws and never leaks the token", async () => {
		const result = await registerCommands(env, COMMAND_DEFINITIONS, () =>
			Promise.reject(new Error(`failed with ${TOKEN}`)),
		);
		expect(result.exitCode).toBe(1);
		expect(result.message).not.toContain(TOKEN);
	});
});

describe("the deploy workflow", () => {
	// The workflow is plain text here: this guards the wiring that keeps Discord's command list in step with a deploy.
	const workflow = readFileSync(new URL("../../../.github/workflows/deploy.yml", import.meta.url), "utf8");
	// Each job step, from its "- " line to the next one (comment lines above a step land in the step before it, which is harmless here).
	// A job's last step is cut where the next job (or its comment) starts.
	const steps = workflow
		.split(/^(?= {6}- )/m)
		.filter((part) => /^ {6}- /.test(part))
		.map((part) => part.split(/^(?= {2}\S)/m)[0] ?? part);
	const named = (name: string): string => {
		const step = steps.find((part) => part.startsWith(`      - name: ${name}\n`));
		if (step === undefined) throw new Error(`deploy.yml has no step "${name}"`);
		return step;
	};
	const indexOfStep = (name: string): number => steps.indexOf(named(name));
	const secrets = ["DISCORD_BOT_TOKEN", "DISCORD_APP_ID", "DISCORD_GUILD_ID"];

	test("registers the commands once the Worker is deployed, for new releases and redeploys alike", () => {
		const register = named("Register the Discord commands");
		// Only the release job comes after it: a run that fails here leaves no release, so it is simply run again.
		expect(indexOfStep("Register the Discord commands")).toBeLessThan(indexOfStep("Publish the release"));
		expect(workflow.indexOf("- name: Register the Discord commands")).toBeLessThan(
			workflow.indexOf("\n  release:\n"),
		);
		expect(indexOfStep("Register the Discord commands")).toBeGreaterThan(indexOfStep("Deploy the Worker"));
		expect(indexOfStep("Register the Discord commands")).toBeGreaterThan(indexOfStep("Deploy the demo"));
		expect(register).toContain("run: npm run --if-present discord:register -w @home-budget/worker");
		expect(register).toMatch(
			/^ {8}if: env\.DRY_RUN != 'true' && !cancelled\(\) && steps\.deploy_worker\.outcome == 'success'$/m,
		);
		// Nothing about the release or the redeploy tag gates it.
		expect(register).not.toMatch(/RELEASE|redeploy_tag/);
		// The id the condition reads belongs to the Worker deploy.
		expect(named("Deploy the Worker")).toMatch(/^ {8}id: deploy_worker$/m);
		for (const name of secrets) expect(register).toContain(`${name}: \${{ secrets.${name} }}`);
	});

	test("checks the three secrets before anything is released", () => {
		const check = named("Check the Discord secrets are set");
		expect(indexOfStep("Check the Discord secrets are set")).toBeLessThan(
			indexOfStep("Apply the database migrations"),
		);
		expect(check).toMatch(/^ {8}if: inputs\.dry_run != true$/m);
		for (const name of secrets) expect(check).toContain(`${name}: \${{ secrets.${name} }}`);
	});

	test("gives the bot token to those two steps only, never the job or the Worker deploys", () => {
		const holders = steps
			.filter((part) => part.includes("secrets.DISCORD_BOT_TOKEN"))
			.map((part) => part.split("\n")[0]);
		expect(holders).toEqual([
			"      - name: Check the Discord secrets are set",
			"      - name: Register the Discord commands",
		]);
		// No job-level env or comment line ahead of the steps carries it either.
		const head = workflow.slice(0, workflow.indexOf("    steps:", workflow.indexOf("\n  deploy:\n")));
		expect(head.replace(/^\s*#.*$/gm, "")).not.toContain("DISCORD_BOT_TOKEN");
	});
});
