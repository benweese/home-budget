/**
 * The logic behind `scripts/revert-rate.mjs`: of the `feat` commits that landed on main in the last 30 and 90 days,
 * what share was followed within 14 days by a revert or a `fix` that touches one of the same files.
 *
 * `revertRates` is pure (commits in, rates out). `readCommits` is the only part that runs git, and it reads the
 * first-parent history only: the repo squash-merges, so every commit on main is one pull request.
 *
 * The definitions, so a number can be argued with:
 * - A feat is a commit whose subject starts with `feat`, `feat(scope)` or `feat!` followed by a colon.
 * - A fix is the same for `fix`. A revert is a subject starting with `revert` (any case, so GitHub's `Revert "..."`
 *   counts) or a body that says `This reverts commit <sha>`.
 * - "The same files": the fix's or revert's changed paths share at least one path with the feat's. A revert whose body
 *   names the feat's own sha counts even without a shared path.
 * - "Followed within 14 days": a later commit in history whose commit time is at most 14 days (inclusive) after the
 *   feat's commit time, and not before it (a commit with a skewed clock that sorts earlier does not count). The feat
 *   itself decides the window: it is in "the last 30 days" when its commit time is no more than 30 days before `now`.
 */
import { execFileSync } from "node:child_process";

export interface Commit {
	readonly sha: string;
	/** Commit time, Unix seconds. */
	readonly time: number;
	readonly subject: string;
	readonly body: string;
	/** Paths changed against the first parent. */
	readonly files: readonly string[];
}

export interface WindowRate {
	readonly days: number;
	readonly feats: number;
	readonly followed: number;
	/** Percent, 0 to 100; null when the window holds no feat commit. */
	readonly share: number | null;
}

export const WINDOW_DAYS: readonly number[] = [30, 90];
export const FOLLOW_UP_DAYS = 14;

const DAY_SECONDS = 86_400;

/** The Conventional Commit type of a subject (`feat` for `feat(core)!: ...`), or null when it has no `type: `. */
function commitType(subject: string): string | null {
	const colon = subject.indexOf(":");
	if (colon < 0) return null;
	let header = subject.slice(0, colon);
	if (header.endsWith("!")) header = header.slice(0, -1);
	if (header.endsWith(")")) {
		const open = header.indexOf("(");
		if (open < 1) return null;
		header = header.slice(0, open);
	}
	return header;
}

export function isFeat(subject: string): boolean {
	return commitType(subject) === "feat";
}

export function isFix(subject: string): boolean {
	return commitType(subject) === "fix";
}

/** The shas a commit says it reverts ("This reverts commit <sha>"), as written (7 to 40 hex digits). */
function revertedShas(body: string): string[] {
	return [...body.matchAll(/This reverts commit ([0-9a-f]{7,40})/gi)].map((match) =>
		(match[1] ?? "").toLowerCase(),
	);
}

export function isRevert(commit: Commit): boolean {
	return /^revert/i.test(commit.subject) || revertedShas(commit.body).length > 0;
}

function sharesAFile(a: readonly string[], b: readonly string[]): boolean {
	const paths = new Set(a);
	return b.some((path) => paths.has(path));
}

/** Does `later` count as a revert or fix that follows `feat` (time and order are checked by the caller)? */
function followsUp(feat: Commit, later: Commit): boolean {
	if (isRevert(later) && revertedShas(later.body).some((sha) => feat.sha.toLowerCase().startsWith(sha)))
		return true;
	if (!isFix(later.subject) && !isRevert(later)) return false;
	return sharesAFile(feat.files, later.files);
}

/** Is `feat`, at `index`, followed later in history and within the limit by a revert or a fix on its files? */
function isFollowedUp(commits: readonly Commit[], feat: Commit, index: number): boolean {
	const deadline = feat.time + FOLLOW_UP_DAYS * DAY_SECONDS;
	return commits
		.slice(index + 1)
		.some((later) => later.time >= feat.time && later.time <= deadline && followsUp(feat, later));
}

/**
 * `commits` oldest first (history order). `now` is Unix seconds. One entry per window of `WINDOW_DAYS`, in that order.
 */
export function revertRates(commits: readonly Commit[], now: number): WindowRate[] {
	return WINDOW_DAYS.map((days) => {
		let feats = 0;
		let count = 0;
		commits.forEach((commit, index) => {
			if (!isFeat(commit.subject)) return;
			if (commit.time > now || commit.time < now - days * DAY_SECONDS) return;
			feats += 1;
			if (isFollowedUp(commits, commit, index)) count += 1;
		});
		return { days, feats, followed: count, share: feats === 0 ? null : (count / feats) * 100 };
	});
}

/** The Markdown table the script prints and, in CI, appends to the job summary. */
export function formatTable(rates: readonly WindowRate[], now: Date): string {
	const rows = rates.map(
		(rate) =>
			`| Last ${String(rate.days)} days | ${String(rate.feats)} | ${String(rate.followed)} | ${
				rate.share === null ? "n/a" : `${rate.share.toFixed(1)}%`
			} |`,
	);
	return [
		`### Revert rate (as of ${now.toISOString().slice(0, 10)})`,
		"",
		`Share of \`feat\` commits on main followed within ${String(FOLLOW_UP_DAYS)} days by a revert or a \`fix\` on the same files.`,
		"",
		"| Window | Feat commits | Followed by a revert or fix | Share |",
		"| --- | ---: | ---: | ---: |",
		...rows,
	].join("\n");
}

const RECORD = "\u001e";
const FIELD = "\u001f";

/**
 * The first-parent history of HEAD in `cwd`, oldest first, from commits made at or after `sinceSeconds` (Unix; 0 for
 * all of it). `shallow` says the clone is shallow, so the history may be cut short.
 */
export function readCommits(cwd: string, sinceSeconds: number): { commits: Commit[]; shallow: boolean } {
	const git = (args: string[]): string =>
		execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
	const shallow = git(["rev-parse", "--is-shallow-repository"]).trim() === "true";
	const out = git([
		"log",
		// `--since` can stop early where commit dates are not monotonic along the history: fine for a squash-only repo.
		"--first-parent",
		"--no-renames",
		`--since=${new Date(sinceSeconds * 1000).toISOString()}`,
		`--format=${RECORD}%H${FIELD}%ct${FIELD}%s${FIELD}%b${FIELD}`,
		"--name-only",
	]);
	const commits: Commit[] = [];
	for (const record of out.split(RECORD)) {
		if (record.trim() === "") continue;
		const [sha = "", time = "0", subject = "", body = "", filesText = ""] = record.split(FIELD);
		commits.push({
			sha,
			time: Number(time),
			subject,
			body,
			files: filesText.split("\n").filter((line) => line !== ""),
		});
	}
	return { commits: commits.reverse(), shallow };
}
