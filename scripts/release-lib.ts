/**
 * The logic behind `scripts/release.mjs`, which the deploy workflow runs: what the next version and its release notes
 * are (from the squash titles on main since the last release), and whether main's commit has passed its checks.
 *
 * Everything here is pure or takes its I/O as arguments. Built-in modules only: the workflow runs it before `npm ci`.
 */

/** One commit on main: every one is a squash-merged pull request, so the subject is its Conventional Commit title. */
export interface Commit {
	readonly sha: string;
	readonly subject: string;
	readonly body: string;
}

export type Version = readonly [major: number, minor: number, patch: number];

export type Plan =
	| { readonly kind: "release"; readonly version: string; readonly previous: string; readonly notes: string }
	| { readonly kind: "nothing"; readonly previous: string; readonly reason: string };

const TAG = /^v(\d+)\.(\d+)\.(\d+)$/;
// eslint-disable-next-line security/detect-unsafe-regex -- anchored, with no repetition inside a repetition: linear
const TITLE = /^([a-z]+)(?:\(([a-z0-9-]+)\))?(!)?: (.+)$/;
const BREAKING_FOOTER = /^BREAKING[ -]CHANGE:/m;

/** The types that are listed in the notes, in order. A `main` with none of them (and nothing breaking) isn't released. */
const SECTIONS: readonly (readonly [type: string, heading: string])[] = [
	["feat", "Features"],
	["fix", "Bug fixes"],
	["perf", "Performance"],
	["revert", "Reverts"],
	["docs", "Documentation"],
];

export function parseTag(tag: string): Version | null {
	const match = TAG.exec(tag);
	return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** The highest release tag by version number (not by date or alphabet). Other tags are ignored. */
export function latestTag(tags: readonly string[]): string | null {
	let best: { tag: string; version: Version } | null = null;
	for (const tag of tags) {
		const version = parseTag(tag);
		if (version === null) continue;
		if (best === null || compare(version, best.version) > 0) best = { tag, version };
	}
	return best?.tag ?? null;
}

function compare(a: Version, b: Version): number {
	return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

interface Change {
	readonly type: string;
	readonly breaking: boolean;
	readonly line: string;
}

function change(commit: Commit): Change | null {
	const match = TITLE.exec(commit.subject);
	if (match === null) return null;
	const [, type = "", scope, bang, summary = ""] = match;
	// An "@name" in a release's text notifies that account, so package names and the like are quoted.
	const quoted = summary.replace(/(^|[\s(])(@[\w./-]+)/g, "$1`$2`");
	return {
		type,
		breaking: bang === "!" || BREAKING_FOOTER.test(commit.body),
		line: `- ${scope === undefined ? "" : `**${scope}:** `}${quoted} ${commit.sha.slice(0, 7)}`,
	};
}

/**
 * The next release after `previous`, from the commits since it: a breaking change bumps the major version, else a `feat`
 * the minor, else the patch.
 */
export function planRelease(previous: string, commits: readonly Commit[], repository: string): Plan {
	const last = parseTag(previous);
	if (last === null) throw new Error(`"${previous}" isn't a release tag like v1.2.3.`);
	const changes = commits.map(change).filter((c) => c !== null);
	const listed = changes.filter((c) => c.breaking || SECTIONS.some(([type]) => type === c.type));
	if (listed.length === 0) {
		const reason =
			commits.length === 0
				? `main is ${previous} already.`
				: `Nothing since ${previous} makes a release: only feat, fix, perf, revert and docs titles (or a breaking change) do.`;
		return { kind: "nothing", previous, reason };
	}

	const [major, minor, patch] = last;
	let next: Version = [major, minor, patch + 1];
	if (listed.some((c) => c.type === "feat")) next = [major, minor + 1, 0];
	if (listed.some((c) => c.breaking)) next = [major + 1, 0, 0];
	const version = next.join(".");

	const parts: string[] = [];
	const add = (heading: string, lines: readonly Change[]): void => {
		if (lines.length > 0) parts.push(`### ${heading}\n\n${lines.map((c) => c.line).join("\n")}`);
	};
	add(
		"⚠ Breaking changes",
		listed.filter((c) => c.breaking),
	);
	for (const [type, heading] of SECTIONS)
		add(
			heading,
			listed.filter((c) => c.type === type),
		);
	parts.push(`**Full changelog:** https://github.com/${repository}/compare/${previous}...v${version}`);
	return { kind: "release", version, previous, notes: `${parts.join("\n\n")}\n` };
}

/** `git log --format=%H%x00%s%x00%b%x00` output. */
export function parseLog(output: string): Commit[] {
	const fields = output.split("\0");
	const commits: Commit[] = [];
	for (let i = 0; i + 2 < fields.length; i += 3) {
		commits.push({
			sha: (fields.at(i) ?? "").trim(),
			subject: fields.at(i + 1) ?? "",
			body: fields.at(i + 2) ?? "",
		});
	}
	return commits;
}

// ---------------------------------------------------------------------------------------------------------------------
// Has main's commit passed?

/** The checks a commit on main must have passed, and the workflow that makes each. `pr-title` runs on pull requests only. */
export const REQUIRED_CHECKS: readonly { readonly name: string; readonly workflow: string }[] = [
	{ name: "ci", workflow: "ci.yml" },
	{ name: "app", workflow: "ci.yml" },
	{ name: "docs", workflow: "ci.yml" },
	{ name: "e2e", workflow: "e2e.yml" },
	{ name: "gitleaks", workflow: "gitleaks.yml" },
];

export interface CheckRun {
	readonly id: number;
	readonly name: string;
	readonly status: string;
	readonly conclusion: string | null;
}

export interface CommitChecks {
	/** Every GitHub Actions check run on the commit with a required name. */
	readonly checkRuns: readonly CheckRun[];
	/** The file names (`ci.yml`) of workflows with a run on the commit that hasn't finished. */
	readonly running: ReadonlySet<string>;
}

export type Verdict =
	| { readonly state: "passed" }
	| { readonly state: "waiting"; readonly on: readonly string[] }
	| { readonly state: "failed"; readonly failed: readonly string[]; readonly missing: readonly string[] };

export function judge({ checkRuns, running }: CommitChecks): Verdict {
	const waiting: string[] = [];
	const failed: string[] = [];
	const missing: string[] = [];
	for (const { name, workflow } of REQUIRED_CHECKS) {
		// The newest run of that name: a re-run or a run started by hand replaces an earlier result.
		const newest = checkRuns
			.filter((run) => run.name === name)
			.reduce<CheckRun | undefined>((a, b) => (a === undefined || b.id > a.id ? b : a), undefined);
		if (newest?.status === "completed" && newest.conclusion === "success") continue;
		// While its workflow runs, a result can still appear or be replaced (a re-run keeps the old one until then).
		if (running.has(workflow) || (newest !== undefined && newest.status !== "completed")) waiting.push(name);
		else if (newest === undefined) missing.push(name);
		else failed.push(name);
	}
	if (failed.length > 0) return { state: "failed", failed, missing };
	if (waiting.length > 0) return { state: "waiting", on: waiting };
	if (missing.length > 0) return { state: "failed", failed, missing };
	return { state: "passed" };
}

interface ApiCheckRun extends CheckRun {
	readonly app: { readonly slug: string };
}
interface ApiRun {
	readonly path: string;
	readonly status: string;
}
export interface ChecksApi {
	readonly checkRuns: (name: string) => Promise<readonly ApiCheckRun[]>;
	readonly workflowRuns: () => Promise<readonly ApiRun[]>;
}

/** What GitHub says about one commit. Only GitHub Actions' own checks count: any app can post a check named `ci`. */
export async function readChecks(api: ChecksApi): Promise<CommitChecks> {
	const lists = await Promise.all(REQUIRED_CHECKS.map(({ name }) => api.checkRuns(name)));
	const runs = await api.workflowRuns();
	return {
		checkRuns: lists.flat().filter((run) => run.app.slug === "github-actions"),
		running: new Set(
			runs.filter((run) => run.status !== "completed").map((run) => run.path.split("/").at(-1) ?? ""),
		),
	};
}

export interface WaitDeps {
	readonly read: () => Promise<CommitChecks>;
	readonly sleep: (ms: number) => Promise<void>;
	readonly now: () => number;
	readonly log: (line: string) => void;
}

export const POLL_MS = 60_000;
/** Right after a merge GitHub may not list the runs yet. */
export const START_MS = 3 * 60_000;
const MAX_READ_ERRORS = 5;

export type WaitResult = { readonly ok: true } | { readonly ok: false; readonly message: string };

/** Polls until the checks pass, one fails, or `limitMs` is up. */
export async function waitForChecks(deps: WaitDeps, limitMs: number): Promise<WaitResult> {
	const started = deps.now();
	let errors = 0;
	let waitingOn = "";
	for (;;) {
		let verdict: Verdict | undefined;
		try {
			verdict = judge(await deps.read());
			errors = 0;
		} catch (error) {
			errors += 1;
			const why = error instanceof Error ? error.message : String(error);
			if (errors >= MAX_READ_ERRORS) return { ok: false, message: `Couldn't read the checks: ${why}` };
			deps.log(`Couldn't read the checks (${why}); trying again.`);
		}
		const elapsed = deps.now() - started;
		if (verdict !== undefined) {
			if (verdict.state === "passed") return { ok: true };
			const onlyMissing = verdict.state === "failed" && verdict.failed.length === 0;
			if (verdict.state === "failed" && !(onlyMissing && elapsed < START_MS))
				return { ok: false, message: failure(verdict.failed, verdict.missing) };
			const on = verdict.state === "waiting" ? verdict.on : verdict.missing;
			if (on.join(", ") !== waitingOn) {
				waitingOn = on.join(", ");
				deps.log(`Waiting for: ${waitingOn}`);
			}
		}
		if (elapsed >= limitMs) {
			return {
				ok: false,
				message: `Still waiting for ${waitingOn || "the checks"} after ${String(Math.round(limitMs / 60_000))} minutes. Run deploy again when they have finished.`,
			};
		}
		await deps.sleep(POLL_MS);
	}
}

function failure(failed: readonly string[], missing: readonly string[]): string {
	const parts: string[] = [];
	if (failed.length > 0) {
		parts.push(
			`main didn't pass: ${failed.join(", ")}. Open the commit's checks, fix it or use "Re-run all jobs", then run deploy again.`,
		);
	}
	if (missing.length > 0) {
		parts.push(
			`No result for: ${missing.join(", ")}. Start that workflow by hand (Actions, Run workflow, on main), then run deploy again.`,
		);
	}
	return parts.join(" ");
}
