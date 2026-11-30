import { parseIsoDate } from "@home-budget/core";
import { describe, expect, test } from "vitest";
import {
	DATA_STALE_HOURS,
	JOB_LATE_HOURS,
	jobStatus,
	memberJobStatus,
	type JobStatusInput,
} from "../../src/api/job-health.ts";

const d = parseIsoDate;
// Thu 2026-12-03 15:00 UTC, the last good live run 10 hours before.
const base: JobStatusInput = {
	mode: "live",
	needsRelogin: false,
	lastGoodLiveRunAt: "2026-12-03T05:00:00.000Z",
	checkingBankUpdatedOn: d("2026-12-03"),
	now: new Date("2026-12-03T15:00:00Z"),
	today: d("2026-12-03"),
};
const hoursAgo = (hours: number) => new Date(base.now.getTime() - hours * 3_600_000).toISOString();

describe("jobStatus", () => {
	test("the timing rules are the plan's: stale after 36 hours, a warning after 26", () => {
		expect(DATA_STALE_HOURS).toBe(36);
		expect(JOB_LATE_HOURS).toBe(26);
	});

	test("fresh: a good live run within 26 hours", () => {
		expect(jobStatus(base)).toBe("ok");
		expect(jobStatus({ ...base, lastGoodLiveRunAt: hoursAgo(26) })).toBe("ok");
	});

	test("late: past 26 hours and within 36", () => {
		expect(jobStatus({ ...base, lastGoodLiveRunAt: hoursAgo(26.01) })).toBe("late");
		expect(jobStatus({ ...base, lastGoodLiveRunAt: hoursAgo(36) })).toBe("late");
	});

	test("stale: past 36 hours, or never", () => {
		expect(jobStatus({ ...base, lastGoodLiveRunAt: hoursAgo(36.01) })).toBe("stale");
		expect(jobStatus({ ...base, lastGoodLiveRunAt: undefined })).toBe("stale");
	});

	test("off beats everything, then a bank that needs a new login", () => {
		expect(jobStatus({ ...base, mode: "off", needsRelogin: true, lastGoodLiveRunAt: undefined })).toBe("off");
		expect(jobStatus({ ...base, needsRelogin: true })).toBe("needs-relogin");
		expect(jobStatus({ ...base, needsRelogin: true, lastGoodLiveRunAt: undefined })).toBe("needs-relogin");
	});

	test("a dry-run mode is not off (the last LIVE run is what counts)", () => {
		expect(jobStatus({ ...base, mode: "dry-run" })).toBe("ok");
	});

	test("stale when checking's bank-updated day is before the previous business day", () => {
		// Thursday: the previous business day is Wednesday the 2nd.
		expect(jobStatus({ ...base, checkingBankUpdatedOn: d("2026-12-02") })).toBe("ok");
		expect(jobStatus({ ...base, checkingBankUpdatedOn: d("2026-12-01") })).toBe("stale");
		// Monday: the previous business day is Friday, so Friday's date is fine and Thursday's is not.
		const monday = {
			...base,
			today: d("2026-12-07"),
			now: new Date("2026-12-07T15:00:00Z"),
			lastGoodLiveRunAt: "2026-12-07T05:00:00.000Z",
		};
		expect(jobStatus({ ...monday, checkingBankUpdatedOn: d("2026-12-04") })).toBe("ok");
		expect(jobStatus({ ...monday, checkingBankUpdatedOn: d("2026-12-03") })).toBe("stale");
		// No pull on record: the age alone decides.
		expect(jobStatus({ ...base, checkingBankUpdatedOn: undefined })).toBe("ok");
	});
});

describe("memberJobStatus", () => {
	test("a Member never learns the mode or the bank's login state: both read as stale", () => {
		expect(memberJobStatus("off")).toBe("stale");
		expect(memberJobStatus("needs-relogin")).toBe("stale");
		expect(memberJobStatus("stale")).toBe("stale");
		expect(memberJobStatus("late")).toBe("late");
		expect(memberJobStatus("ok")).toBe("ok");
	});
});
