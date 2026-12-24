// The deploy workflow's login guard: stops when TEAM_DOMAIN or POLICY_AUD from GitHub differ from what the live Worker
// has, before anything is released. All the logic is in check-login-settings-lib.ts. See docs/deploy.md.
// Built-in modules only: the workflow runs it before `npm ci`. Node 24 runs the TypeScript sources directly.
// It only sends GETs. The run log is public: the one place a live value is written is GitHub's own `add-mask` command,
// which hides the line and every later copy of the value (so it must come before the messages).
import { checkLoginSettings } from "./check-login-settings-lib.ts";

const get = async (path) => {
	const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
		headers: { Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}` },
		redirect: "error",
		signal: AbortSignal.timeout(30_000),
	});
	return { status: response.status, body: await response.json().catch(() => undefined) };
};

const result = await checkLoginSettings(process.env, get);
for (const value of result.masks) console.log(`::add-mask::${value}`);
for (const message of result.messages) (result.exitCode === 0 ? console.log : console.error)(message);
process.exitCode = result.exitCode;
