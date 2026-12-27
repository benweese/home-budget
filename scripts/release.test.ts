import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
	POLL_MS,
	REQUIRED_CHECKS,
	START_MS,
	judge,
	latestTag,
	parseLog,
	parseTag,
	planRelease,
	readChecks,
	waitForChecks,
	type CheckRun,
	type Commit,
	type CommitChecks,
} from "./release-lib.ts";

const commit = (subject: string, body = "", sha = "abcdef0123456789"): Commit => ({ sha, subject, body });
const plan = (...commits: Commit[]) => planRelease("v1.2.3", commits, "owner/repo");
const version = (...subjects: string[]): string => {
	const result = plan(...subjects.map((s) => commit(s)));
	return result.kind === "release" ? result.version : result.kind;
};

describe("release tags", () => {
	test("only v1.2.3 is a release tag", () => {
		expect(parseTag("v10.0.7")).toEqual([10, 0, 7]);
		for (const tag of ["1.2.3", "v1.2", "v1.2.3-rc1", "xv1.2.3", "v1.2.3 ", "nightly"])
			expect(parseTag(tag), tag).toBeNull();
	});

	test("the latest is the highest by number, whatever the order", () => {
		expect(latestTag(["v1.9.0", "v1.10.0", "v1.2.0", "junk", ""])).toBe("v1.10.0");
		expect(latestTag(["v2.0.0", "v1.99.99"])).toBe("v2.0.0");
		expect(latestTag(["v1.0.10", "v1.0.9"])).toBe("v1.0.10");
		expect(latestTag(["v1.0.9", "v1.0.10"])).toBe("v1.0.10");
		expect(latestTag(["junk"])).toBeNull();
		expect(latestTag([])).toBeNull();
	});
});

describe("the next version", () => {
	test("fix, perf, revert and docs bump the patch", () => {
		for (const type of ["fix", "perf", "revert", "docs"]) expect(version(`${type}: x`), type).toBe("1.2.4");
	});

	test("feat bumps the minor, however many fixes come with it", () => {
		expect(version("fix: a", "feat(web): b", "fix: c")).toBe("1.3.0");
	});

	test("a ! or a BREAKING CHANGE footer bumps the major, also on a hidden type", () => {
		expect(version("feat!: x")).toBe("2.0.0");
		expect(version("chore(api)!: x")).toBe("2.0.0");
		for (const footer of ["BREAKING CHANGE: gone", "why\n\nBREAKING-CHANGE: gone"]) {
			const result = plan(commit("fix: x", footer));
			expect(result.kind === "release" && result.version).toBe("2.0.0");
		}
	});

	test("the words in the middle of a body aren't a footer", () => {
		const result = plan(commit("fix: x", "This is not a BREAKING CHANGE: really"));
		expect(result.kind === "release" && result.version).toBe("1.2.4");
	});

	test("hidden types alone make no release, and say why", () => {
		const result = plan(
			...["refactor", "test", "build", "ci", "chore", "style"].map((t) => commit(`${t}: x`)),
		);
		expect(result).toMatchObject({ kind: "nothing", previous: "v1.2.3" });
		expect(result.kind === "nothing" && result.reason).toContain("Nothing since v1.2.3");
	});

	test("no commits at all, and a subject that isn't a Conventional Commit", () => {
		expect(plan()).toMatchObject({ kind: "nothing", reason: "main is v1.2.3 already." });
		expect(version("Merge branch main", 'Revert "feat: x"')).toBe("nothing");
	});

	test("refuses a previous version that isn't a tag", () => {
		expect(() => planRelease("1.2.3", [], "o/r")).toThrow(/isn't a release tag/);
	});
});

describe("release notes", () => {
	test("sections in order, breaking first, hidden types left out, with a compare link", () => {
		const result = plan(
			commit("docs: d (#4)", "", "4444444444"),
			commit("chore: hidden", "", "5555555555"),
			commit("fix(worker): b (#2)", "", "2222222222"),
			commit("feat(web)!: a (#1)", "", "1111111111"),
			commit("perf: c (#3)", "", "3333333333"),
		);
		expect(result.kind === "release" && result.notes).toBe(
			[
				"### ⚠ Breaking changes\n\n- **web:** a (#1) 1111111",
				"### Features\n\n- **web:** a (#1) 1111111",
				"### Bug fixes\n\n- **worker:** b (#2) 2222222",
				"### Performance\n\n- c (#3) 3333333",
				"### Documentation\n\n- d (#4) 4444444",
				"**Full changelog:** https://github.com/owner/repo/compare/v1.2.3...v2.0.0\n",
			].join("\n\n"),
		);
	});

	test("quotes an @name so publishing doesn't notify anyone", () => {
		const result = plan(commit("fix: bump @types/node (@someone)"));
		expect(result.kind === "release" && result.notes).toContain("bump `@types/node` (`@someone`)");
	});

	test("reads git's log format, bodies with blank lines included", () => {
		const output = "aaa\0fix: one\0line\n\nBREAKING CHANGE: x\n\0\nbbb\0feat: two\0\0\n";
		expect(parseLog(output)).toEqual([
			{ sha: "aaa", subject: "fix: one", body: "line\n\nBREAKING CHANGE: x\n" },
			{ sha: "bbb", subject: "feat: two", body: "" },
		]);
		expect(parseLog("")).toEqual([]);
		expect(parseLog("ccc\0fix: three\0")).toEqual([{ sha: "ccc", subject: "fix: three", body: "" }]);
	});
});

const run = (name: string, conclusion: string | null = "success", id = 1): CheckRun => ({
	id,
	name,
	status: conclusion === null ? "in_progress" : "completed",
	conclusion,
});
const allGreen = REQUIRED_CHECKS.map(({ name }) => run(name));
const checks = (checkRuns: readonly CheckRun[], ...running: string[]): CommitChecks => ({
	checkRuns,
	running: new Set(running),
});
const without = (name: string): CheckRun[] => allGreen.filter((r) => r.name !== name);

describe("did main pass", () => {
	test("requires exactly the ruleset's checks that run on main", () => {
		expect(REQUIRED_CHECKS.map((c) => c.name)).toEqual(["ci", "app", "docs", "e2e", "gitleaks"]);
	});

	test("every required name is a job in the workflow it is mapped to, and that workflow runs on pushes to main", () => {
		for (const { name, workflow } of REQUIRED_CHECKS) {
			const text = readFileSync(join(import.meta.dirname, "..", ".github", "workflows", workflow), "utf8");
			expect(text, name).toMatch(new RegExp(`^ {4}name: ${name}$`, "m"));
			expect(text, workflow).toMatch(/^ {2}push:\n {4}branches: \[main\]$/m);
		}
	});

	test("all green passes", () => {
		expect(judge(checks(allGreen))).toEqual({ state: "passed" });
	});

	test("one red, cancelled or skipped check fails it", () => {
		for (const bad of ["failure", "cancelled", "skipped", "timed_out"]) {
			expect(judge(checks([...without("e2e"), run("e2e", bad)])), bad).toEqual({
				state: "failed",
				failed: ["e2e"],
				missing: [],
			});
		}
		expect(judge(checks([...without("docs"), run("docs", "skipped")])).state).toBe("failed");
	});

	test("the newest run of a name counts, in either direction", () => {
		expect(judge(checks([...without("ci"), run("ci", "failure", 1), run("ci", "success", 2)])).state).toBe(
			"passed",
		);
		expect(judge(checks([...without("ci"), run("ci", "failure", 2), run("ci", "success", 1)])).state).toBe(
			"failed",
		);
	});

	test("waits while a check or its workflow is still running, also on an old red result", () => {
		expect(judge(checks([...without("ci"), run("ci", null)]))).toEqual({ state: "waiting", on: ["ci"] });
		expect(judge(checks(without("e2e"), "e2e.yml"))).toEqual({ state: "waiting", on: ["e2e"] });
		expect(judge(checks([...without("e2e"), run("e2e", "failure")], "e2e.yml")).state).toBe("waiting");
		// Another workflow running doesn't keep it open.
		expect(judge(checks(without("e2e"), "ci.yml"))).toEqual({
			state: "failed",
			failed: [],
			missing: ["e2e"],
		});
	});

	test("a failure is reported at once, even with other checks still running", () => {
		const list = [...without("ci").filter((r) => r.name !== "e2e"), run("ci", "failure")];
		expect(judge(checks(list, "e2e.yml"))).toMatchObject({ state: "failed", failed: ["ci"] });
	});
});

describe("reading GitHub", () => {
	test("counts GitHub Actions' checks only, and names the unfinished workflows by file", async () => {
		const result = await readChecks({
			checkRuns: (name) =>
				Promise.resolve([
					{ ...run(name, "success", 1), app: { slug: "github-actions" } },
					{ ...run(name, "failure", 2), app: { slug: "someone-else" } },
				]),
			workflowRuns: () =>
				Promise.resolve([
					{ path: ".github/workflows/e2e.yml", status: "queued" },
					{ path: ".github/workflows/ci.yml", status: "completed" },
				]),
		});
		expect([...result.running]).toEqual(["e2e.yml"]);
		expect(judge(result)).toEqual({ state: "passed" });
	});
});

describe("waiting for main", () => {
	const wait = async (answers: (CommitChecks | Error)[], limitMs = 60 * 60_000) => {
		let clock = 0;
		let reads = 0;
		const log: string[] = [];
		const result = await waitForChecks(
			{
				read: () => {
					const answer = answers[Math.min(reads, answers.length - 1)];
					reads += 1;
					if (answer === undefined || answer instanceof Error)
						return Promise.reject(answer ?? new Error("none"));
					return Promise.resolve(answer);
				},
				sleep: (ms) => {
					clock += ms;
					return Promise.resolve();
				},
				now: () => clock,
				log: (line) => log.push(line),
			},
			limitMs,
		);
		return { result, reads, log, clock };
	};
	const running = checks(without("ci"), "ci.yml");

	test("returns as soon as everything passed", async () => {
		const { result, reads, log } = await wait([running, running, checks(allGreen)]);
		expect(result).toEqual({ ok: true });
		expect(reads).toBe(3);
		expect(log).toEqual(["Waiting for: ci"]);
	});

	test("stops on a failure, naming the check", async () => {
		const { result, reads } = await wait([checks([...without("app"), run("app", "failure")])]);
		expect(reads).toBe(1);
		expect(result.ok ? "" : result.message).toContain("main didn't pass: app.");
	});

	test("gives a new commit's runs a few minutes to appear before calling a check missing", async () => {
		const none = checks([]);
		const late = await wait([none, checks(allGreen)]);
		expect(late.result).toEqual({ ok: true });
		const never = await wait([none]);
		expect(never.result.ok ? "" : never.result.message).toContain(
			"No result for: ci, app, docs, e2e, gitleaks",
		);
		expect(never.clock).toBe(START_MS);
	});

	test("gives up at the time limit", async () => {
		const { result, clock } = await wait([running], 3 * POLL_MS);
		expect(result.ok ? "" : result.message).toContain("Still waiting for ci after 3 minutes");
		expect(clock).toBe(3 * POLL_MS);
	});

	test("rides out a few failed reads, not five in a row", async () => {
		const down = new Error("GitHub answered 502");
		expect((await wait([down, down, down, down, checks(allGreen)])).result).toEqual({ ok: true });
		const dead = await wait([down]);
		expect(dead.result).toEqual({ ok: false, message: "Couldn't read the checks: GitHub answered 502" });
		expect(dead.reads).toBe(5);
		// The count starts again after a good read.
		const patchy = [down, down, down, down, running, down, down, down, down, checks(allGreen)];
		expect((await wait(patchy)).result).toEqual({ ok: true });
	});
});

describe("release.mjs plan, against a real git history", () => {
	const script = join(import.meta.dirname, "release.mjs");
	let dir = "";
	const git = (...args: string[]): string =>
		execFileSync("git", args, {
			cwd: dir,
			encoding: "utf8",
			env: {
				PATH: process.env["PATH"],
				GIT_CONFIG_GLOBAL: "/dev/null",
				GIT_AUTHOR_NAME: "Test",
				GIT_AUTHOR_EMAIL: "test@example.com",
				GIT_COMMITTER_NAME: "Test",
				GIT_COMMITTER_EMAIL: "test@example.com",
			},
		}).trim();
	const add = (subject: string): string => {
		git("commit", "--allow-empty", "-m", subject);
		return git("rev-parse", "HEAD");
	};
	const planAt = (sha: string, ...extra: string[]) => {
		const notes = join(dir, "notes.md");
		const output = join(dir, "output");
		writeFileSync(output, "");
		const summary = join(dir, "summary");
		writeFileSync(summary, "");
		const result = spawnSync(process.execPath, [script, "plan", "--notes", notes, ...extra], {
			cwd: dir,
			encoding: "utf8",
			env: {
				PATH: process.env["PATH"],
				SHA: sha,
				GITHUB_REPOSITORY: "owner/repo",
				GITHUB_OUTPUT: output,
				GITHUB_STEP_SUMMARY: summary,
			},
		});
		return {
			...result,
			output: readFileSync(output, "utf8"),
			summary: readFileSync(summary, "utf8"),
			notes,
		};
	};

	let released = "";
	let feature = "";
	let chore = "";
	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "release-plan-"));
		git("init", "--quiet", "--initial-branch=main");
		add("feat: the start");
		git("tag", "v0.9.0");
		released = add("chore: release");
		git("tag", "v1.0.0");
		chore = add("chore: tidy");
		feature = add("feat: a new thing (#7)");
	});
	afterAll(() => {
		rmSync(dir, { recursive: true, force: true });
	});

	test("gives the version and writes the notes", () => {
		const result = planAt(feature);
		expect(result.status, result.stderr).toBe(0);
		expect(result.output).toBe("version=1.1.0\n");
		// What the person approving the run reads.
		expect(result.summary).toContain("### Version 1.1.0 (after v1.0.0)");
		expect(readFileSync(result.notes, "utf8")).toContain("a new thing (#7)");
		expect(readFileSync(result.notes, "utf8")).not.toContain("the start");
	});

	test("stops on nothing new, unless it is a dry run", () => {
		for (const sha of [released, chore]) {
			const result = planAt(sha);
			expect(result.status).toBe(1);
			expect(result.stderr).toContain("::error::Nothing new to release.");
		}
		const dry = planAt(chore, "--allow-nothing");
		expect(dry.status).toBe(0);
		expect(dry.output).toBe("version=1.0.0\n");
	});

	test("refuses a commit older than the latest release", () => {
		const old = git("rev-parse", "v0.9.0");
		for (const extra of [[], ["--allow-nothing"]]) {
			const result = planAt(old, ...extra);
			expect(result.status).toBe(1);
			expect(result.stderr).toContain("v1.0.0 is newer than this run's commit");
		}
	});
});

describe("the deploy workflow", () => {
	const workflow = readFileSync(
		join(import.meta.dirname, "..", ".github", "workflows", "deploy.yml"),
		"utf8",
	);
	const job = (name: string, next?: string): string =>
		workflow.slice(
			workflow.indexOf(`\n  ${name}:\n`),
			next === undefined ? undefined : workflow.indexOf(`\n  ${next}:\n`),
		);
	const check = job("check", "deploy");
	const deploy = job("deploy", "release");
	const release = job("release");
	const named = (name: string): string =>
		workflow.split(/^(?= {6}- )/m).find((part) => part.startsWith(`      - name: ${name}\n`)) ?? "";

	test("checks main before anyone is asked to approve, with no secret and no write permission", () => {
		expect(check).toContain("node scripts/release.mjs plan");
		expect(check).toContain("node scripts/release.mjs wait");
		expect(check).not.toMatch(/secrets\.|environment:|: write/);
		expect(deploy).toMatch(/^ {4}needs: check$/m);
		expect(deploy).toMatch(/^ {4}environment: production$/m);
	});

	test("waits for the checks on every real release, never for a redeploy or a dry run", () => {
		expect(check).toContain("if: inputs.redeploy_tag == '' && inputs.dry_run != true\n");
	});

	test("the job that installs and builds gets no write token, the one that writes installs nothing", () => {
		expect(deploy).not.toMatch(/: write/);
		expect(release).toContain("contents: write");
		expect(release).not.toMatch(/npm |npx |secrets\./);
	});

	test("releases only after a whole deploy worked, on the deployed commit, never on a redeploy or dry run", () => {
		expect(release).toMatch(/^ {4}needs: deploy$/m);
		// No status function in the condition, so a failed deploy job skips this one.
		expect(release).toMatch(/^ {4}if: inputs\.redeploy_tag == '' && inputs\.dry_run != true$/m);
		expect(named("Publish the release")).toContain('--target "$GITHUB_SHA"');
		expect(named("Publish the release")).toContain('--notes-file "$RUNNER_TEMP/notes.md"');
	});

	test("a re-run can't deploy an older commit once main has moved", () => {
		const guard = named("Check this run isn't out of date");
		const script = guard.split("        run: |\n")[1]?.split(/^ {0,9}\S/m)[0] ?? "";
		const dir = mkdtempSync(join(tmpdir(), "deploy-guard-"));
		// A stand-in git: main is at MAIN, and the workflow files are the same.
		writeFileSync(join(dir, "git"), '#!/bin/sh\n[ "$1" = rev-parse ] && echo "$MAIN"\nexit 0\n', {
			mode: 0o755,
		});
		const status = (attempt: string, main: string): number | null =>
			spawnSync("bash", ["-e", "-c", script], {
				env: {
					PATH: `${dir}:${process.env["PATH"] ?? ""}`,
					MAIN: main,
					GITHUB_SHA: "aaa",
					GITHUB_RUN_ATTEMPT: attempt,
				},
			}).status;
		expect([status("1", "aaa"), status("2", "aaa"), status("1", "bbb"), status("2", "bbb")]).toEqual([
			0, 0, 0, 1,
		]);
		rmSync(dir, { recursive: true, force: true });
	});

	test("stamps the version before anything is built", () => {
		expect(deploy.indexOf("Stamp the version")).toBeGreaterThan(-1);
		expect(deploy.indexOf("Stamp the version")).toBeLessThan(deploy.indexOf("Build the app for the API"));
		expect(named("Stamp the version")).toContain('npm pkg set version="${VERSION:-${TAG#v}}"');
	});
});
