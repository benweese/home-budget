// Accessibility and security checks for the landing page, served the way it really runs: `wrangler dev` for
// apps/landing's config (Workers Static Assets serves apps/landing/dist with its _headers), then the shared checks
// (scripts/a11y-check.mjs) including the CSP header, then stops wrangler. Run after `npm run landing:build`.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { finish, runA11yChecks } from "./a11y-check.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
// LANDING_A11Y_PORT lets a run sit beside something else that already holds the default port.
const PORT = Number(process.env.LANDING_A11Y_PORT ?? 8797);
const origin = `http://127.0.0.1:${PORT}`;

const wrangler = spawn(
	"npx",
	[
		"--no-install",
		"wrangler",
		"dev",
		"-c",
		"../landing/wrangler.jsonc",
		"--port",
		String(PORT),
		"--ip",
		"127.0.0.1",
		"--log-level",
		"warn",
	],
	{
		// Wrangler is installed with the Worker; its config flag points at the landing page's own config.
		cwd: path.join(root, "apps/worker"),
		env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "true" },
		stdio: "inherit",
	},
);
const stop = () => wrangler.kill("SIGTERM");
process.on("exit", stop);

// Wait up to 60 s for the files to be served.
let ready = false;
for (let i = 0; i < 120 && !ready; i++) {
	try {
		const res = await fetch(`${origin}/`);
		ready = res.ok && (await res.text()).includes("Budget Bob");
	} catch {
		await new Promise((r) => setTimeout(r, 500));
	}
}
if (!ready) {
	console.log("✗ wrangler dev didn't serve the landing page within 60 s");
	stop();
	process.exit(1);
}

/** Extra checks on what a stranger gets, before the browser ones. */
const problems = [];
const home = await fetch(`${origin}/`);
const csp = home.headers.get("content-security-policy") ?? "";
// The one script source is the analytics beacon Cloudflare adds in front of the real site.
const scripts = /script-src[^;]*/.exec(csp)?.[0];
if (
	!csp.includes("default-src 'none'") ||
	scripts !== "script-src https://static.cloudflareinsights.com" ||
	/unsafe-/.test(csp)
)
	problems.push(`the page's CSP isn't the strict one: ${csp.slice(0, 80)}`);
const missing = await fetch(`${origin}/no/such/page`);
const missingBody = await missing.text();
if (missing.status !== 404 || !missingBody.includes("That page isn’t here."))
	problems.push(`an unknown address answered HTTP ${missing.status} without the 404 page`);
const api = await fetch(`${origin}/api/health`);
if (api.status !== 404)
	problems.push(`/api/health answered HTTP ${api.status}: this site should have no API`);
console.log(
	problems.length === 0
		? "✓ strict CSP, a real 404 page and no API (files only)"
		: `✗ ${problems.join("\n  ✗ ")}`,
);

const result = await runA11yChecks({
	origin,
	base: "/",
	pages: ["", "404"],
	forcedPages: [""],
	inlineLinks: "main p, main li, main dd, .site-footer p, .faq div",
	exemptTargets: ".skip",
	textSelector:
		"main h1, main h2, main h3, main p, main li, main dt, main dd, main summary, main strong, .site-footer p",
	chromeSelector: ".site-header *, .site-footer *, .day, .entry, .chip",
	bestPractice: true,
	requireCsp: true,
});
stop();
finish(
	{ failures: result.failures + (problems.length === 0 ? 0 : 1), checks: result.checks + 1 },
	"landing page under wrangler dev × desktop + iPhone widths",
);
