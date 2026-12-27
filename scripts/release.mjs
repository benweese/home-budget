// The deploy workflow's release steps. All the logic is in release-lib.ts; docs/deploy.md says how a deploy runs.
//   node scripts/release.mjs plan --notes <file> [--allow-nothing]
//     The next version and its notes, from the commits since the last release. Needs the full history with tags.
//     Writes `version=1.2.3` to $GITHUB_OUTPUT. Exits 1 when there is nothing to release (with --allow-nothing, a dry
//     run's case, it exits 0 and gives the last version) or when a newer release than this commit exists.
//   node scripts/release.mjs wait
//     Waits until the commit's required checks have passed. Needs GH_TOKEN (checks: read, actions: read).
// Both read SHA and GITHUB_REPOSITORY. Built-in modules only: it runs before `npm ci`. Node 24 runs the TypeScript.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { REQUIRED_CHECKS, latestTag, parseLog, planRelease, waitForChecks } from "./release-lib.ts";

const LIMIT_MS = 60 * 60_000;

const env = (name) => {
	const value = process.env[name];
	if (value === undefined || value === "") throw new Error(`${name} isn't set.`);
	return value;
};
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const write = (file, text) => {
	if (process.env[file]) appendFileSync(process.env[file], text);
};
const fail = (message) => {
	console.error(`::error::${message}`);
	process.exit(1);
};

function plan(args) {
	const notesFile = args[args.indexOf("--notes") + 1];
	if (!args.includes("--notes") || notesFile === undefined) fail("plan needs --notes <file>.");
	const sha = env("SHA");
	const previous = latestTag(git("tag", "--list", "v*").split("\n"));
	if (previous === null) fail("No release tag found. Was the history fetched with its tags?");
	// A re-run of an old run, or a run approved late, must not put older code over a newer release.
	if (spawnSync("git", ["merge-base", "--is-ancestor", `refs/tags/${previous}`, sha]).status !== 0) {
		fail(`${previous} is newer than this run's commit. Start a new deploy run instead.`);
	}
	const log = git("log", "--first-parent", "--format=%H%x00%s%x00%b%x00", `refs/tags/${previous}..${sha}`);
	const result = planRelease(previous, parseLog(log), env("GITHUB_REPOSITORY"));
	if (result.kind === "nothing") {
		if (!args.includes("--allow-nothing")) {
			fail(
				`Nothing new to release. ${result.reason} To put an existing version back, fill in "Redeploy an existing release".`,
			);
		}
		console.log(result.reason);
		write("GITHUB_OUTPUT", `version=${previous.slice(1)}\n`);
		return;
	}
	writeFileSync(notesFile, result.notes);
	const summary = `### Version ${result.version} (after ${result.previous})\n\n${result.notes}`;
	console.log(summary);
	write("GITHUB_STEP_SUMMARY", `${summary}\n`);
	write("GITHUB_OUTPUT", `version=${result.version}\n`);
}

async function wait() {
	const sha = env("SHA");
	const repository = env("GITHUB_REPOSITORY");
	const token = env("GH_TOKEN");
	const get = async (path) => {
		const response = await fetch(`https://api.github.com/repos/${repository}${path}`, {
			headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` },
			signal: AbortSignal.timeout(30_000),
		});
		if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
		return response.json();
	};
	const read = async () => {
		const lists = await Promise.all(
			REQUIRED_CHECKS.map(({ name }) =>
				get(`/commits/${sha}/check-runs?check_name=${name}&filter=all&per_page=100`),
			),
		);
		const { workflow_runs: runs } = await get(`/actions/runs?head_sha=${sha}&per_page=100`);
		return {
			checkRuns: lists.flatMap((list) => list.check_runs).filter((run) => run.app.slug === "github-actions"),
			running: new Set(
				runs.filter((run) => run.status !== "completed").map((run) => run.path.split("/").at(-1)),
			),
		};
	};
	const result = await waitForChecks(
		{
			read,
			sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
			now: () => Date.now(),
			log: (line) => console.log(line),
		},
		LIMIT_MS,
	);
	if (!result.ok) {
		const main = await get("/git/ref/heads/main").catch(() => undefined);
		const moved =
			main !== undefined && main.object.sha !== sha
				? " main has moved since this run started (a newer merge cancels the older run's checks), so a new deploy run may be all it takes."
				: "";
		fail(`${result.message}${moved} Nothing was released or deployed.`);
	}
	console.log("main's checks passed.");
}

const [command, ...args] = process.argv.slice(2);
if (command === "plan") plan(args);
else if (command === "wait") await wait();
else fail("Usage: node scripts/release.mjs plan --notes <file> | wait");
