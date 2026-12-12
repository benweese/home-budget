import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import {
	FOLLOW_UP_DAYS,
	WINDOW_DAYS,
	formatTable,
	isFeat,
	isFix,
	isRevert,
	readCommits,
	revertRates,
	type Commit,
} from "./revert-rate-lib.ts";

const DAY = 86_400;
/** The fixed "today" of every test: 2026-06-30 12:00:00 UTC, as Unix seconds. */
const NOW = Date.UTC(2026, 5, 30, 12, 0, 0) / 1000;

// ---------------------------------------------------------------------------------------------------------------------
// The pure part: commits in, rates out.

function commit(over: Partial<Commit> & Pick<Commit, "sha" | "time">): Commit {
	return { subject: "chore: something", body: "", files: [], ...over };
}

describe("isFeat / isFix / isRevert", () => {
	test("a feat is a Conventional Commit subject that starts with feat, with a scope or a bang", () => {
		expect(isFeat("feat: add a thing")).toBe(true);
		expect(isFeat("feat(core): add a thing")).toBe(true);
		expect(isFeat("feat!: change a thing")).toBe(true);
		expect(isFeat("feat(web)!: change a thing")).toBe(true);
		expect(isFeat("feature: add a thing")).toBe(false);
		expect(isFeat("fix: mention feat in passing")).toBe(false);
		expect(isFeat("chore: feat")).toBe(false);
		expect(isFeat("Feat: capital letter")).toBe(false);
		expect(isFeat("feat add a thing")).toBe(false);
		expect(isFeat("chore: a note about feat: later")).toBe(false);
	});

	test("a fix is a Conventional Commit subject that starts with fix, with a scope or a bang", () => {
		expect(isFix("fix: a bug")).toBe(true);
		expect(isFix("fix(worker): a bug")).toBe(true);
		expect(isFix("fix!: a bug")).toBe(true);
		expect(isFix("fixture: a bug")).toBe(false);
		expect(isFix("feat: fix a bug")).toBe(false);
		expect(isFix("chore: a note about fix: later")).toBe(false);
	});

	test("a revert has a subject starting with revert, in any case, or says This reverts commit <sha> in its body", () => {
		expect(isRevert(commit({ sha: "a".repeat(40), time: 1, subject: "revert: undo the thing" }))).toBe(true);
		expect(isRevert(commit({ sha: "a".repeat(40), time: 1, subject: 'Revert "feat: add a thing"' }))).toBe(
			true,
		);
		expect(
			isRevert(
				commit({
					sha: "a".repeat(40),
					time: 1,
					subject: "Undo it",
					body: `This reverts commit ${"b".repeat(40)}.`,
				}),
			),
		).toBe(true);
		expect(isRevert(commit({ sha: "a".repeat(40), time: 1, subject: "chore: a note about a revert" }))).toBe(
			false,
		);
		expect(
			isRevert(commit({ sha: "a".repeat(40), time: 1, subject: "Undo it", body: "It reverts nothing." })),
		).toBe(false);
	});
});

describe("revertRates", () => {
	const feat = commit({
		sha: "f".repeat(40),
		time: NOW - 10 * DAY,
		subject: "feat: add a thing",
		files: ["a.ts", "b.ts"],
	});

	function rateOf(commits: Commit[], days: number) {
		const rate = revertRates(commits, NOW).find((r) => r.days === days);
		if (rate === undefined) throw new Error(`no ${String(days)}-day window`);
		return rate;
	}

	test("the windows are 30 and 90 days and the follow-up limit is 14 days", () => {
		expect(WINDOW_DAYS).toEqual([30, 90]);
		expect(FOLLOW_UP_DAYS).toBe(14);
	});

	test("a fix that touches one of the feat's files within 14 days counts", () => {
		const fix = commit({
			sha: "1".repeat(40),
			time: feat.time + 3 * DAY,
			subject: "fix: repair it",
			files: ["b.ts", "z.ts"],
		});
		expect(rateOf([feat, fix], 30)).toMatchObject({ feats: 1, followed: 1, share: 100 });
	});

	test("a fix that touches other files does not count", () => {
		const fix = commit({
			sha: "1".repeat(40),
			time: feat.time + 3 * DAY,
			subject: "fix: repair another",
			files: ["z.ts"],
		});
		expect(rateOf([feat, fix], 30)).toMatchObject({ feats: 1, followed: 0, share: 0 });
	});

	test("exactly 14 days later counts, one second later does not", () => {
		const on = commit({
			sha: "1".repeat(40),
			time: feat.time + 14 * DAY,
			subject: "fix: late",
			files: ["a.ts"],
		});
		const after = commit({
			sha: "2".repeat(40),
			time: feat.time + 14 * DAY + 1,
			subject: "fix: later",
			files: ["a.ts"],
		});
		expect(rateOf([feat, on], 30).followed).toBe(1);
		expect(rateOf([feat, after], 30).followed).toBe(0);
	});

	test("a fix that comes before the feat in history does not count, even with the same timestamp", () => {
		const before = commit({ sha: "1".repeat(40), time: feat.time, subject: "fix: earlier", files: ["a.ts"] });
		expect(rateOf([before, feat], 30).followed).toBe(0);
		const after = commit({
			sha: "2".repeat(40),
			time: feat.time,
			subject: "fix: same second",
			files: ["a.ts"],
		});
		expect(rateOf([feat, after], 30).followed).toBe(1);
	});

	test("a later commit whose clock is skewed to before the feat's own time does not count", () => {
		const skewed = commit({
			sha: "1".repeat(40),
			time: feat.time - DAY,
			subject: "fix: clock ran behind",
			files: ["a.ts"],
		});
		expect(rateOf([feat, skewed], 30).followed).toBe(0);
	});

	test("a revert that touches the feat's files counts, whatever its subject", () => {
		const revert = commit({
			sha: "1".repeat(40),
			time: feat.time + DAY,
			subject: "revert: undo it",
			files: ["a.ts"],
		});
		expect(rateOf([feat, revert], 30).followed).toBe(1);
	});

	test("a revert that names the feat's sha in its body counts, even if no file is shared", () => {
		const revert = commit({
			sha: "1".repeat(40),
			time: feat.time + DAY,
			subject: "Take it out again",
			body: `This reverts commit ${feat.sha}.`,
			files: ["z.ts"],
		});
		expect(rateOf([feat, revert], 30).followed).toBe(1);
		const other = commit({ ...revert, body: `This reverts commit ${"c".repeat(40)}.` });
		expect(rateOf([feat, other], 30).followed).toBe(0);
	});

	test("a feat or a chore after the feat does not count, even on the same files", () => {
		const next = commit({
			sha: "1".repeat(40),
			time: feat.time + DAY,
			subject: "feat: more",
			files: ["a.ts"],
		});
		const chore = commit({
			sha: "2".repeat(40),
			time: feat.time + DAY,
			subject: "chore: tidy",
			files: ["a.ts"],
		});
		expect(rateOf([feat, next, chore], 30)).toMatchObject({ feats: 2, followed: 0 });
	});

	test("a feat counts in the window it falls in: 40 days old is in the 90-day window only", () => {
		const old = commit({ ...feat, time: NOW - 40 * DAY });
		expect(rateOf([old], 30)).toMatchObject({ feats: 0, followed: 0, share: null });
		expect(rateOf([old], 90)).toMatchObject({ feats: 1, followed: 0, share: 0 });
	});

	test("the window edge: exactly 30 days old is in, one second older is out", () => {
		const edge = commit({ ...feat, time: NOW - 30 * DAY });
		const outside = commit({ ...feat, sha: "e".repeat(40), time: NOW - 30 * DAY - 1 });
		expect(rateOf([edge], 30).feats).toBe(1);
		expect(rateOf([outside], 30).feats).toBe(0);
		expect(rateOf([outside], 90).feats).toBe(1);
	});

	test("a feat dated after now is in no window", () => {
		const future = commit({ ...feat, time: NOW + DAY });
		expect(rateOf([future], 30).feats).toBe(0);
	});

	test("a feat is never its own follow-up, even if its body mentions a revert", () => {
		const odd = commit({ ...feat, body: `This reverts commit ${"c".repeat(40)}.` });
		expect(rateOf([odd], 30)).toMatchObject({ feats: 1, followed: 0 });
	});

	test("a feat older than 90 days is in no window", () => {
		const ancient = commit({ ...feat, time: NOW - 91 * DAY });
		expect(rateOf([ancient], 90).feats).toBe(0);
	});

	test("no feat commits gives a null share, never NaN", () => {
		const rates = revertRates(
			[commit({ sha: "1".repeat(40), time: NOW - DAY, subject: "fix: x", files: ["a.ts"] })],
			NOW,
		);
		for (const rate of rates) expect(rate).toMatchObject({ feats: 0, followed: 0, share: null });
		expect(revertRates([], NOW).every((r) => r.share === null)).toBe(true);
	});

	test("one fix that follows two feats counts both; one feat with two fixes counts once", () => {
		const second = commit({
			sha: "2".repeat(40),
			time: NOW - 9 * DAY,
			subject: "feat: second",
			files: ["b.ts"],
		});
		const fix = commit({
			sha: "3".repeat(40),
			time: NOW - 8 * DAY,
			subject: "fix: both",
			files: ["a.ts", "b.ts"],
		});
		const fix2 = commit({ sha: "4".repeat(40), time: NOW - 7 * DAY, subject: "fix: again", files: ["a.ts"] });
		expect(rateOf([feat, second, fix, fix2], 30)).toMatchObject({ feats: 2, followed: 2, share: 100 });
	});
});

describe("formatTable", () => {
	test("prints one row per window with the share to one decimal, and n/a for an empty window", () => {
		const text = formatTable(
			[
				{ days: 30, feats: 0, followed: 0, share: null },
				{ days: 90, feats: 9, followed: 4, share: (4 / 9) * 100 },
			],
			new Date(NOW * 1000),
		);
		expect(text).toContain("| Window | Feat commits | Followed by a revert or fix | Share |");
		expect(text).toContain("| Last 30 days | 0 | 0 | n/a |");
		expect(text).toContain("| Last 90 days | 9 | 4 | 44.4% |");
		expect(text).toContain("2026-06-30");
		expect(text).not.toContain("NaN");
	});
});

// ---------------------------------------------------------------------------------------------------------------------
// The git part, on a small fake history built in a temp folder (fictional author, fixed dates, no signing).

const roots: string[] = [];
afterAll(() => {
	for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function git(cwd: string, args: string[], date?: number): string {
	const iso = date === undefined ? undefined : new Date(date * 1000).toISOString();
	return execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], {
		cwd,
		encoding: "utf8",
		env: {
			PATH: process.env["PATH"] ?? "",
			HOME: cwd,
			GIT_CONFIG_GLOBAL: "/dev/null",
			GIT_CONFIG_SYSTEM: "/dev/null",
			GIT_AUTHOR_NAME: "Test Author",
			GIT_AUTHOR_EMAIL: "author@example.com",
			GIT_COMMITTER_NAME: "Test Author",
			GIT_COMMITTER_EMAIL: "author@example.com",
			...(iso === undefined ? {} : { GIT_AUTHOR_DATE: iso, GIT_COMMITTER_DATE: iso }),
		},
	}).trim();
}

function newRepo(): string {
	const dir = mkdtempSync(join(tmpdir(), "revert-rate-"));
	roots.push(dir);
	git(dir, ["init", "-q", "-b", "main"]);
	return dir;
}

let counter = 0;
/** Commits `files` (path to new content) at `time` and returns the new sha. */
function land(dir: string, time: number, subject: string, files: string[], body = ""): string {
	for (const file of files) {
		const path = join(dir, file);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, `${String(++counter)}\n`);
	}
	git(dir, ["add", "--", ...files]);
	git(dir, ["commit", "-q", "-m", subject, ...(body === "" ? [] : ["-m", body])], time);
	return git(dir, ["rev-parse", "HEAD"]);
}

describe("readCommits and revertRates on a fake git history", () => {
	const repo = newRepo();
	// Oldest first. Days are counted back from NOW.
	land(repo, NOW - 100 * DAY, "feat: ancient, in no window", ["old.txt"]);
	land(repo, NOW - 99 * DAY, "fix: fixes the ancient one", ["old.txt"]);
	land(repo, NOW - 70 * DAY, "fix: lands before the feat that follows", ["f3.txt"]);
	land(repo, NOW - 60 * DAY, "feat(core): 90 days only, fixed on day 5", ["f1.txt", "docs/f1.md"]);
	land(repo, NOW - 55 * DAY, "fix(core): same file, day 5", ["f1.txt"]);
	land(repo, NOW - 50 * DAY, "feat: fixed after day 15", ["f2.txt"]);
	land(repo, NOW - 48 * DAY, "feat!: fixed on exactly day 14", ["f2b.txt"]);
	land(repo, NOW - 40 * DAY, "feat: fixed on other files only", ["f3.txt"]);
	land(repo, NOW - 38 * DAY, "fix: a different file", ["elsewhere.txt"]);
	land(repo, NOW - 35 * DAY, "fix: same file, day 15", ["f2.txt"]);
	land(repo, NOW - 34 * DAY, "fix: same file, exactly day 14", ["f2b.txt"]);
	const f4 = land(repo, NOW - 20 * DAY, "feat: reverted by subject", ["f4.txt"]);
	land(repo, NOW - 17 * DAY, `revert: undo ${f4.slice(0, 7)}`, ["f4.txt"]);
	const f5 = land(repo, NOW - 15 * DAY, "feat: reverted by body", ["f5.txt"]);
	land(repo, NOW - 14 * DAY, "Take f5 out again", ["f5.txt"], `This reverts commit ${f5}.`);
	land(repo, NOW - 10 * DAY, "feat: nothing follows", ["f6.txt"]);
	land(repo, NOW - 9 * DAY, "feat(web): also nothing follows", ["f7.txt"]);

	// A side branch: its fix touches f6.txt inside 14 days, but the history here follows the first parent only, and the
	// merge commit's own subject is not a fix.
	git(repo, ["checkout", "-q", "-b", "side"]);
	land(repo, NOW - 8 * DAY, "fix: only on a side branch", ["f6.txt"]);
	git(repo, ["checkout", "-q", "main"]);
	git(repo, ["merge", "-q", "--no-ff", "-m", "Merge branch side", "side"], NOW - 7 * DAY);
	land(repo, NOW - 3 * DAY, "chore: a note", ["notes.txt"]);

	test("reads the first-parent history, oldest first, with each commit's files", () => {
		const { commits, shallow } = readCommits(repo, 0);
		expect(shallow).toBe(false);
		const subjects = commits.map((c) => c.subject);
		expect(subjects[0]).toBe("feat: ancient, in no window");
		expect(subjects.at(-1)).toBe("chore: a note");
		expect(subjects).toContain("Merge branch side");
		expect(subjects).not.toContain("fix: only on a side branch");
		const f1 = commits.find((c) => c.subject.startsWith("feat(core): 90 days only"));
		expect([...(f1?.files ?? [])].sort()).toEqual(["docs/f1.md", "f1.txt"]);
		const byBody = commits.find((c) => c.subject === "Take f5 out again");
		expect(byBody?.body).toContain("This reverts commit");
		expect(commits.find((c) => c.subject === "feat!: fixed on exactly day 14")?.time).toBe(NOW - 48 * DAY);
	});

	test("counts the windows of the fake history", () => {
		const { commits } = readCommits(repo, 0);
		const rates = revertRates(commits, NOW);
		// 30 days: f4 (reverted), f5 (reverted), f6, f7 (nothing follows). The side-branch fix is not on the first parent.
		expect(rates.find((r) => r.days === 30)).toMatchObject({ feats: 4, followed: 2, share: 50 });
		// 90 days adds f1 (fix day 5: counted), f2 (day 15: not), f2b (day 14: counted), f3 (other file: not).
		// The ancient feat (100 days) stays out.
		expect(rates.find((r) => r.days === 90)).toMatchObject({ feats: 8, followed: 4, share: 50 });
	});

	test("an empty window prints n/a", () => {
		const { commits } = readCommits(repo, 0);
		const later = NOW + 400 * DAY;
		const rates = revertRates(commits, later);
		expect(rates.every((r) => r.feats === 0 && r.share === null)).toBe(true);
		expect(formatTable(rates, new Date(later * 1000))).toContain("| Last 90 days | 0 | 0 | n/a |");
	});

	test("an older limit leaves old commits out of what is read", () => {
		const { commits } = readCommits(repo, NOW - 80 * DAY);
		expect(commits.some((c) => c.subject.startsWith("feat: ancient"))).toBe(false);
		expect(commits.some((c) => c.subject.startsWith("feat(core): 90 days only"))).toBe(true);
	});

	test("a shallow clone is reported as shallow", () => {
		const parent = newRepo();
		land(parent, NOW - 5 * DAY, "feat: one", ["a.txt"]);
		land(parent, NOW - 4 * DAY, "fix: two", ["a.txt"]);
		land(parent, NOW - 3 * DAY, "feat: three", ["b.txt"]);
		const clone = mkdtempSync(join(tmpdir(), "revert-rate-clone-"));
		roots.push(clone);
		git(clone, ["clone", "-q", "--depth", "1", `file://${parent}`, join(clone, "c")]);
		const { commits, shallow } = readCommits(join(clone, "c"), 0);
		expect(shallow).toBe(true);
		expect(commits).toHaveLength(1);
	});
});
