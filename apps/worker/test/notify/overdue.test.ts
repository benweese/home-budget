import { describe, expect, test } from "vitest";
import { parseIsoDate, type MissedPull } from "@home-budget/core";
import { MAX_NOTICE_CHARS, noticeText, type Notice } from "../../src/notify/discord.ts";
import { joinNotices, overdueNotice } from "../../src/notify/overdue.ts";

const slot: MissedPull = {
	slot: "2026-12-05T09",
	slotDate: parseIsoDate("2026-12-05"),
	slotHour: 9,
	dueAt: new Date("2026-12-05T14:00:00Z"),
};

describe("overdueNotice", () => {
	test("is an error that names the slot's hour and day and says what to check", () => {
		const notice = overdueNotice(slot, 1);
		expect(notice.level).toBe("error");
		expect(notice.text).toBe(
			"The bank pull is overdue: the 09:00 pull on 2026-12-05 hasn't worked. If the hourly trigger has stopped, no job will run until it is turned back on in Cloudflare.",
		);
	});

	test("pads the hour and counts the slots in a row, from two", () => {
		const early = { ...slot, slotHour: 3 };
		expect(overdueNotice(early, 1).text).toContain("the 03:00 pull");
		expect(overdueNotice(early, 1).text).not.toContain("in a row");
		expect(overdueNotice(early, 2).text).toContain("hasn't worked. 2 pulls in a row have been missed. If");
		expect(overdueNotice(early, 60).text).toContain("60 pulls in a row");
	});

	test("fits a message, with room for the mark, and holds no mention", () => {
		const text = noticeText(overdueNotice(slot, 60));
		expect(text.length).toBeLessThan(MAX_NOTICE_CHARS);
		expect(text).not.toContain("@");
		expect(text.startsWith("🚨 ")).toBe(true);
	});
});

describe("joinNotices", () => {
	const ok: Notice = { level: "ok", text: "Job health: fine." };
	const info: Notice = { level: "info", text: "Backup: done." };
	const warn: Notice = { level: "warn", text: "A setting fell back." };
	const error: Notice = { level: "error", text: "Late." };

	test("passes either one through when the other is missing, and nothing for nothing", () => {
		expect(joinNotices(undefined, undefined)).toBeUndefined();
		expect(joinNotices(ok, undefined)).toBe(ok);
		expect(joinNotices(undefined, error)).toBe(error);
	});

	test("keeps both texts, the first on top, one per line", () => {
		expect(joinNotices(info, error)).toEqual({ level: "error", text: "Backup: done.\nLate." });
	});

	test.each([
		[ok, info, "info"],
		[info, ok, "info"],
		[ok, warn, "warn"],
		[warn, info, "warn"],
		[warn, error, "error"],
		[error, ok, "error"],
		[ok, ok, "ok"],
	] as const)("%j and %j make a %s message", (a, b, level) => {
		expect(joinNotices(a, b)?.level).toBe(level);
	});
});
