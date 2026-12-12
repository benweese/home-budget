// How often does a feature get reverted or fixed soon after it lands? Prints, for the last 30 and 90 days, the share of
// `feat` commits on main that a revert or a `fix` on the same files followed within 14 days. All the logic is in
// revert-rate-lib.ts (definitions in its header comment).
//   npm run revert-rate                       (or: node scripts/revert-rate.mjs [--now <ISO date>])
// Reads the git history of the current folder (first parent only); no network, writes nothing. When $GITHUB_STEP_SUMMARY
// is set, the same table is appended to the CI job summary. Needs history: a shallow clone is reported, and its numbers
// are unreliable (CI checks out the full history for this step). Node 24 runs the TypeScript directly.
import { appendFileSync } from "node:fs";
import { FOLLOW_UP_DAYS, WINDOW_DAYS, formatTable, readCommits, revertRates } from "./revert-rate-lib.ts";

const args = process.argv.slice(2);
let now = new Date();
if (args.length > 0) {
	const date = args[0] === "--now" && args.length === 2 ? new Date(args[1] ?? "") : undefined;
	if (date === undefined || Number.isNaN(date.getTime())) {
		console.error("Usage: node scripts/revert-rate.mjs [--now <ISO date>]");
		process.exit(2);
	}
	now = date;
}

const nowSeconds = Math.floor(now.getTime() / 1000);
// The oldest feat in the longest window, and nothing before it: follow-ups come after their feat.
const since = nowSeconds - Math.max(...WINDOW_DAYS) * 86_400;
const { commits, shallow } = readCommits(process.cwd(), since);

const notes = [
	`A feat younger than ${String(FOLLOW_UP_DAYS)} days has not had its full ${String(FOLLOW_UP_DAYS)} days yet, so the newest numbers can still rise.`,
];
if (shallow) {
	notes.push(
		"This clone is shallow: the history is cut short, so the numbers above are unreliable (the oldest commit fetched lists the whole tree as its changed files). Fetch the full history.",
	);
}
const text = `${formatTable(revertRates(commits, nowSeconds), now)}\n\n${notes.map((note) => `_${note}_`).join("\n\n")}\n`;

console.log(text);
const summary = process.env["GITHUB_STEP_SUMMARY"];
if (summary !== undefined && summary !== "") appendFileSync(summary, `${text}\n`);
