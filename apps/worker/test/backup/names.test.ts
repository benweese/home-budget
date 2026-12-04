import { describe, expect, test } from "vitest";
import { parseIsoDate, type IsoDate } from "@home-budget/core";
import {
	DAILY_PREFIX,
	KEEP_DAILY,
	KEEP_WEEKLY,
	WEEKLY_PREFIX,
	backupKey,
	parseBackupKey,
	selectDeletions,
	weeklyDue,
} from "../../src/backup/names.ts";

const d = parseIsoDate;
const daily = (day: string) => `${DAILY_PREFIX}${day}.hbb`;
const weekly = (day: string) => `${WEEKLY_PREFIX}${day}.hbb`;

/** `count` consecutive days ending on `last`, newest first. */
function daysBack(last: IsoDate, count: number): IsoDate[] {
	const out: IsoDate[] = [];
	const ms = Date.parse(`${last}T00:00:00Z`);
	for (let i = 0; i < count; i++) out.push(d(new Date(ms - i * 86_400_000).toISOString().slice(0, 10)));
	return out;
}

describe("names", () => {
	test("a key is a fixed prefix, the kind, the day and .hbb", () => {
		expect(backupKey("daily", d("2026-12-03"))).toBe("backups/daily/2026-12-03.hbb");
		expect(backupKey("weekly", d("2026-11-30"))).toBe("backups/weekly/2026-11-30.hbb");
		expect(DAILY_PREFIX).toBe("backups/daily/");
		expect(WEEKLY_PREFIX).toBe("backups/weekly/");
	});

	test("parseBackupKey reads back exactly what backupKey wrote", () => {
		expect(parseBackupKey("backups/daily/2026-12-03.hbb")).toEqual({ kind: "daily", day: "2026-12-03" });
		expect(parseBackupKey("backups/weekly/2026-11-30.hbb")).toEqual({ kind: "weekly", day: "2026-11-30" });
	});

	test.each([
		"",
		"backups/daily/",
		"backups/daily/2026-12-03",
		"backups/daily/2026-12-03.hbb.bak",
		"backups/daily/2026-12-03.HBB",
		"backups/daily/2026-02-30.hbb",
		"backups/daily/2026-1-3.hbb",
		"backups/daily/x/2026-12-03.hbb",
		"backups/monthly/2026-12-03.hbb",
		"backups/2026-12-03.hbb",
		"/backups/daily/2026-12-03.hbb",
		"other/daily/2026-12-03.hbb",
		"backups/daily/2026-12-03.hbb\n",
		" backups/daily/2026-12-03.hbb",
		"backups/daily/../weekly/2026-12-03.hbb",
	])("%j is not one of ours", (key) => {
		expect(parseBackupKey(key)).toBeUndefined();
	});
});

describe("weeklyDue (the first backup of each Monday-to-Sunday week is also kept as the weekly copy)", () => {
	// 2026-11-30 is a Monday, 2026-12-06 a Sunday.
	test("due when there is no weekly copy in this week", () => {
		expect(weeklyDue(d("2026-12-03"), [])).toBe(true);
		expect(weeklyDue(d("2026-12-03"), [d("2026-11-29")])).toBe(true); // last week's Sunday
		expect(weeklyDue(d("2026-12-03"), [d("2026-11-23")])).toBe(true);
	});

	test("not due when this week already has one (Monday through Sunday)", () => {
		expect(weeklyDue(d("2026-12-03"), [d("2026-11-30")])).toBe(false);
		expect(weeklyDue(d("2026-12-06"), [d("2026-11-30")])).toBe(false);
		expect(weeklyDue(d("2026-12-06"), [d("2026-12-06")])).toBe(false);
		expect(weeklyDue(d("2026-12-03"), [d("2026-12-02")])).toBe(false);
	});

	test("a Monday starts a new week; a Sunday still belongs to the one before", () => {
		expect(weeklyDue(d("2026-12-07"), [d("2026-12-06")])).toBe(true);
		expect(weeklyDue(d("2026-11-30"), [d("2026-11-29")])).toBe(true);
	});

	test("a weekly copy dated after today (a stray) doesn't count", () => {
		expect(weeklyDue(d("2026-12-01"), [d("2026-12-04")])).toBe(true);
	});
});

describe("selectDeletions (what the job may delete: its own names only, oldest beyond the keep counts)", () => {
	const today = d("2026-12-03");

	test("keeps 14 daily and 8 weekly copies", () => {
		expect(KEEP_DAILY).toBe(14);
		expect(KEEP_WEEKLY).toBe(8);
	});

	test("nothing is deleted while there are 14 daily and 8 weekly copies or fewer", () => {
		const dailies = daysBack(today, 14).map(daily);
		const weeklies = [
			"2026-11-30",
			"2026-11-23",
			"2026-11-16",
			"2026-11-09",
			"2026-11-02",
			"2026-10-26",
			"2026-10-19",
			"2026-10-12",
		].map(weekly);
		expect(selectDeletions([...dailies, ...weeklies], today)).toEqual([]);
		expect(selectDeletions([], today)).toEqual([]);
	});

	test("the 15th daily copy and the 9th weekly copy are the first to go, oldest first", () => {
		const dailies = daysBack(today, 16).map(daily);
		const weeklies = [
			"2026-11-30",
			"2026-11-23",
			"2026-11-16",
			"2026-11-09",
			"2026-11-02",
			"2026-10-26",
			"2026-10-19",
			"2026-10-12",
			"2026-10-05",
		].map(weekly);
		expect(selectDeletions([...weeklies, ...dailies], today)).toEqual([
			daily("2026-11-18"),
			daily("2026-11-19"),
			weekly("2026-10-05"),
		]);
	});

	test("order of the listing doesn't matter, and the newest are always the ones kept", () => {
		const dailies = daysBack(today, 20).map(daily);
		const shuffled = [...dailies.slice(7), ...dailies.slice(0, 7).reverse()];
		const gone = selectDeletions(shuffled, today);
		expect(gone).toHaveLength(6);
		for (const day of daysBack(today, 14)) expect(gone).not.toContain(daily(day));
	});

	test("daily and weekly are counted separately: a weekly copy never uses up a daily slot", () => {
		const dailies = daysBack(today, 14).map(daily);
		expect(selectDeletions([...dailies, weekly("2026-11-30"), weekly("2026-11-23")], today)).toEqual([]);
	});

	test("anything that isn't one of its own names is never deleted, however old or odd", () => {
		const odd = [
			"backups/daily/notes.txt",
			"backups/daily/2026-12-03.hbb.bak",
			"backups/other/2020-01-01.hbb",
			"photos/2020-01-01.hbb",
			"backups/daily/2026-02-30.hbb",
			"",
			"backups/",
		];
		const dailies = daysBack(today, 20).map(daily);
		const gone = selectDeletions([...odd, ...dailies], today);
		for (const key of odd) expect(gone).not.toContain(key);
		expect(gone.every((key) => parseBackupKey(key) !== undefined)).toBe(true);
	});

	test("a copy dated after today is neither counted nor deleted (a clock slip can't push real copies out)", () => {
		const future = [daily("2026-12-20"), daily("2027-01-01"), weekly("2026-12-21")];
		const dailies = daysBack(today, 14).map(daily);
		expect(selectDeletions([...future, ...dailies], today)).toEqual([]);
	});

	test("the copy for today is always kept", () => {
		const dailies = daysBack(today, 40).map(daily);
		expect(selectDeletions(dailies, today)).not.toContain(daily(today));
	});

	test("a missed stretch doesn't empty the bucket: counting is by copies, not by age", () => {
		// Three copies, the newest 200 days old, run again today: all three are still the newest we have.
		const old = [daily("2026-05-01"), daily("2026-04-30"), daily("2026-04-29")];
		expect(selectDeletions(old, today)).toEqual([]);
	});
});
