import { describe, expect, test } from "vitest";
import { parseIsoDate, type DueJob } from "@home-budget/core";
import type { RanJob, TickResult } from "../../src/jobs/dispatch.ts";
import { tickNotice } from "../../src/notify/tick.ts";

const day = parseIsoDate("2026-12-03");
const job = (kind: DueJob["job"], caughtUp = false): DueJob =>
	kind === "pull"
		? { job: "pull", mode: "live", slot: "2026-12-03T09", slotDate: day, slotHour: 9, caughtUp }
		: { job: kind, slot: "2026-12-03T06", slotDate: day, slotHour: 6, caughtUp };

const tick = (ran: RanJob[], newConfigErrors: string[] = [], configErrors = newConfigErrors): TickResult => ({
	date: "2026-12-03",
	hour: 9,
	timeZone: "America/New_York",
	mode: "live",
	ran,
	taken: [],
	configErrors,
	newConfigErrors,
});

describe("what a tick tells the channel", () => {
	test("a tick that ran nothing says nothing", () => {
		expect(tickNotice(tick([]))).toBeUndefined();
	});

	test("a stub job (it did no work) says nothing", () => {
		expect(
			tickNotice(tick([{ job: job("backup"), action: "would-run", message: "Would write." }])),
		).toBeUndefined();
	});

	test("a good pull is one info line with the pull's own counts", () => {
		const line = "Pulled the bank (live): 12 matched, 1 added, 0 changed, 2 pending.";
		expect(tickNotice(tick([{ job: job("pull"), action: "run", message: line }]))).toEqual({
			level: "info",
			text: `Bank pull: ${line}`,
		});
	});

	test("a pull that asks for a new bank login is a warning", () => {
		const line = "Pulled the bank (live). Crypt Card needs a new login in SimpleFIN Bridge.";
		expect(tickNotice(tick([{ job: job("pull"), action: "run", message: line }]))?.level).toBe("warn");
	});

	test("a dry-run pull counts as real work (it ran)", () => {
		const out = tickNotice(
			tick([{ job: job("pull"), action: "dry-run", message: "Pulled the bank (dry-run)." }]),
		);
		expect(out?.text).toBe("Bank pull: Pulled the bank (dry-run).");
	});

	test("a clean health check is an ok line", () => {
		const out = tickNotice(
			tick([
				{
					job: job("job-health"),
					action: "run",
					message: "Job health is fine: live bank data is fresh, backup is current.",
				},
			]),
		);
		expect(out).toEqual({
			level: "ok",
			text: "Job health: Job health is fine: live bank data is fresh, backup is current.",
		});
	});

	test("a failure is an error with the code, and our own sentence when the error had one", () => {
		const out = tickNotice(
			tick([
				{
					job: job("job-health"),
					action: "failed",
					message: "HealthError",
					detail: "The last backup is more than 25 hours old.",
				},
			]),
		);
		expect(out).toEqual({
			level: "error",
			text: "Job health failed (HealthError). The last backup is more than 25 hours old.",
		});
		const bare = tickNotice(
			tick([{ job: job("backup"), action: "failed", message: "BackupError: key_missing" }]),
		);
		expect(bare?.text).toBe("Backup failed (BackupError: key_missing).");
	});

	test("several jobs are one message, and its level is the worst line's", () => {
		const out = tickNotice(
			tick([
				{ job: job("backup"), action: "run", message: "Backup written for 2026-12-03." },
				{ job: job("pull"), action: "failed", message: "PullError: needs-relogin" },
			]),
		);
		expect(out?.level).toBe("error");
		expect(out?.text.split("\n")).toEqual([
			"Backup: Backup written for 2026-12-03.",
			"Bank pull failed (PullError: needs-relogin).",
		]);
	});

	test("a job that ran late says it caught up", () => {
		const out = tickNotice(tick([{ job: job("pull", true), action: "run", message: "Pulled." }]));
		expect(out?.text).toBe("Bank pull: Pulled. (caught up)");
	});

	test("a Setting that is still bad but was already reported today says nothing", () => {
		expect(tickNotice(tick([], [], ["job_pull_hours"]))).toBeUndefined();
	});

	test("a pull that found no bank connection says nothing (not news four times a day)", () => {
		const out = tickNotice(
			tick([{ job: job("pull"), action: "run", message: "SimpleFIN isn't connected yet: no pull." }]),
		);
		expect(out).toBeUndefined();
	});

	test("a Setting that fell back is a warning that names the key and never a value", () => {
		expect(tickNotice(tick([], ["job_pull_hours"]))).toEqual({
			level: "warn",
			text: `The setting "job_pull_hours" has a value the app can't read, so its default is in use.`,
		});
		const both = tickNotice(tick([{ job: job("backup"), action: "run", message: "ok" }], ["backup_hour"]));
		expect(both?.level).toBe("warn");
	});
});
