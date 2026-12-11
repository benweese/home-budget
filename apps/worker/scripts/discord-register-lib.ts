// The logic of `npm run discord:register`: checks the three values it needs, builds the one request that tells Discord
// which slash commands the bot has (for ONE server only, never global), and says in plain words how it went. Nothing
// here reads the environment or the network by itself (the script passes them in), and nothing ever prints the bot
// token or an id. Plain Node code: it imports only `definitions.ts`, which imports nothing but core's plain table of tax places.
import { SNOWFLAKE, type CommandDefinition } from "../src/discord/definitions.ts";

export interface RegisterEnv {
	readonly DISCORD_BOT_TOKEN?: string | undefined;
	readonly DISCORD_APP_ID?: string | undefined;
	readonly DISCORD_GUILD_ID?: string | undefined;
}

export type RegisterPlan =
	| {
			readonly ok: true;
			readonly url: string;
			readonly init: {
				readonly method: "PUT";
				readonly headers: Readonly<Record<string, string>>;
				readonly body: string;
			};
			readonly names: readonly string[];
	  }
	| { readonly ok: false; readonly problems: readonly string[] };

export interface RegisterResult {
	readonly message: string;
	readonly exitCode: 0 | 1;
}

/** A bot token: letters, digits, dots, dashes and underscores, no spaces. Checked only for being a plausible single token. */
const TOKEN = /^[A-Za-z0-9._-]{20,200}$/;

export const REGISTER_TIMEOUT_MS = 15000;

/** What to send, or what is wrong with the three values (by name only, never the value). */
export function planRegistration(env: RegisterEnv, definitions: readonly CommandDefinition[]): RegisterPlan {
	const problems: string[] = [];
	const token = env.DISCORD_BOT_TOKEN?.trim();
	const app = env.DISCORD_APP_ID?.trim();
	const guild = env.DISCORD_GUILD_ID?.trim();
	if (token === undefined || token === "") problems.push("DISCORD_BOT_TOKEN isn't set in this shell.");
	else if (!TOKEN.test(token))
		problems.push("DISCORD_BOT_TOKEN doesn't look like a bot token (check for stray spaces or quotes).");
	if (app === undefined || app === "") problems.push("DISCORD_APP_ID isn't set in this shell.");
	else if (!SNOWFLAKE.test(app)) problems.push("DISCORD_APP_ID should be the Application ID: a long number.");
	if (guild === undefined || guild === "") problems.push("DISCORD_GUILD_ID isn't set in this shell.");
	else if (!SNOWFLAKE.test(guild)) problems.push("DISCORD_GUILD_ID should be the Server ID: a long number.");
	if (definitions.length === 0) problems.push("There are no commands to register.");
	if (problems.length > 0 || token === undefined || app === undefined || guild === undefined) {
		return { ok: false, problems };
	}
	return {
		ok: true,
		// Guild commands: they show up at once and only in that server. Global commands are never used.
		url: `https://discord.com/api/v10/applications/${app}/guilds/${guild}/commands`,
		init: {
			method: "PUT",
			headers: { "Content-Type": "application/json", Authorization: `Bot ${token}` },
			body: JSON.stringify(definitions),
		},
		names: definitions.map((definition) => definition.name),
	};
}

/** Plain words for Discord's answer: the status and what to try, never anything Discord echoes back. */
export function describeAnswer(status: number, names: readonly string[]): RegisterResult {
	if (status === 200) {
		const count = String(names.length);
		return {
			message: `Registered ${count} command${names.length === 1 ? "" : "s"} on the server: ${names.map((n) => `/${n}`).join(", ")}.`,
			exitCode: 0,
		};
	}
	const hint =
		status === 401
			? "Discord refused the bot token. Reset it on the Bot tab of the developer page and try again."
			: status === 403
				? "The bot isn't in that server yet (or lacks the applications.commands scope). Open the invite link again and add it."
				: status === 404
					? "Discord doesn't know that Application ID or Server ID. Check DISCORD_APP_ID and DISCORD_GUILD_ID."
					: status === 429
						? "Discord says to slow down. Wait a minute and run it again."
						: "Discord didn't take the commands. Run it again; if it keeps failing, check the app on the developer page.";
	return { message: `Discord answered ${String(status)}. ${hint}`, exitCode: 1 };
}

type Send = (input: string, init: RequestInit) => Promise<Response>;

/** Does the whole job: plan, send, describe. Never throws. */
export async function registerCommands(
	env: RegisterEnv,
	definitions: readonly CommandDefinition[],
	send: Send,
): Promise<RegisterResult> {
	const plan = planRegistration(env, definitions);
	if (!plan.ok)
		return { message: `Nothing was sent.\n${plan.problems.map((p) => `- ${p}`).join("\n")}`, exitCode: 1 };
	try {
		const res = await send(plan.url, {
			...plan.init,
			redirect: "error",
			signal: AbortSignal.timeout(REGISTER_TIMEOUT_MS),
		});
		await res.body?.cancel();
		return describeAnswer(res.status, plan.names);
	} catch {
		return {
			message: "Couldn't reach Discord (no network, or it took too long). Nothing changed.",
			exitCode: 1,
		};
	}
}
