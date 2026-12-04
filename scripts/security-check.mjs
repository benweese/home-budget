// Checks what a deployed address says to someone who is NOT signed in. All the logic is in security-check-lib.ts.
//   node scripts/security-check.mjs https://demo.example.com [--strict]
// It sends a handful of plain GET requests with no cookie, no token and no login, and follows no redirect.
// Prints PASS, FAIL or UNSEEN per check. Exit 0: nothing failed. Exit 1: a check failed (or, with --strict, a check
// could not be seen). Exit 2: the address or the options were wrong. Behind Cloudflare Access the Worker's own headers
// can't be seen from outside; see docs/deploy.md, "Check the deployed site". Node 24 runs the TypeScript directly.
import { parseTarget, report, runChecks } from "./security-check-lib.ts";

const args = process.argv.slice(2);
const strict = args.includes("--strict");
const rest = args.filter((arg) => arg !== "--strict");
const unknown = rest.filter((arg) => arg.startsWith("--"));
if (unknown.length > 0 || rest.length > 1) {
	console.error("Usage: node scripts/security-check.mjs <https://address> [--strict]");
	process.exit(2);
}

const target = parseTarget(rest.at(0));
if (!target.ok) {
	console.error(target.message);
	process.exit(2);
}

const fetcher = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
const results = await runChecks(target.origin, fetcher);
const { lines, exitCode } = report(results, { strict });
for (const line of lines) console.log(line);
process.exitCode = exitCode;
