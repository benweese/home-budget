// Checks what a stranger finds at the PUBLIC demo's address. All the logic is in public-demo-check-lib.ts.
//   node scripts/public-demo-check.mjs https://demo.example.com
// Sends plain GET requests with no cookie, token or login, follows no redirect, prints PASS or FAIL per check and never a
// response body. Exit 0: every check passed. Exit 1: a check failed. Exit 2: the address or the options were wrong.
// For a site behind Cloudflare Access use security-check.mjs instead. See docs/deploy.md, "Public demo".
// Node 24 runs the TypeScript directly.
import { parseTarget, report } from "./security-check-lib.ts";
import { runPublicChecks } from "./public-demo-check-lib.ts";

const args = process.argv.slice(2);
if (args.length !== 1 || args.some((arg) => arg.startsWith("--"))) {
	console.error("Usage: node scripts/public-demo-check.mjs <https://address>");
	process.exit(2);
}

const target = parseTarget(args.at(0));
if (!target.ok) {
	console.error(target.message);
	process.exit(2);
}

const fetcher = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
const results = await runPublicChecks(target.origin, fetcher);
const { lines, exitCode } = report(results, { strict: true });
for (const line of lines) console.log(line);
process.exitCode = exitCode;
