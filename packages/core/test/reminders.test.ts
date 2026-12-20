import { describe, expect, it } from "vitest";
import {
	REMINDER_AHEAD_DAYS,
	REMINDER_MAX_ACTIVE,
	REMINDER_PING_MAX_LISTED,
	REMINDER_TEXT_MAX,
	addDays,
	FLAGS_REMINDERS_HEADING,
	FLAGS_REMINDERS_MAX_LISTED,
	FLAGS_EMPTY_WITH_REMINDERS_TEXT,
	dueReminderCount,
	dueRemindersForFlags,
	parseIsoDate,
	reminderBasis,
	reminderDoneCheck,
	reminderFormCheck,
	reminderFormFor,
	reminderPingText,
	reminderRemoveCheck,
	reminderSaveCheck,
	reminderStatus,
	reminderStatusText,
	remindersPage,
	remindersToPing,
	type PingCandidate,
	type Reminder,
	type ReminderFormInput,
} from "../src/index.ts";

const d = parseIsoDate;
const today = d("2026-12-03");

const rem = (over: Partial<Reminder> = {}): Reminder => ({
	id: "r1",
	text: "Cancel the trial",
	date: d("2026-12-10"),
	done: false,
	createdBy: "morticia",
	...over,
});
const form = (over: Partial<ReminderFormInput> = {}): ReminderFormInput => ({
	text: "  Cancel   the trial ",
	date: "2026-12-10",
	...over,
});

describe("reminderStatus", () => {
	it("is done first, whatever the day", () => {
		expect(reminderStatus(rem({ done: true, date: d("2026-12-01") }), today)).toBe("done");
	});
	it("is overdue before today, due on today, upcoming after", () => {
		expect(reminderStatus(rem({ date: d("2026-12-02") }), today)).toBe("overdue");
		expect(reminderStatus(rem({ date: today }), today)).toBe("due");
		expect(reminderStatus(rem({ date: d("2026-12-04") }), today)).toBe("upcoming");
	});
	it("says it in words", () => {
		expect(reminderStatusText(rem({ done: true }), today)).toBe("Done");
		expect(reminderStatusText(rem({ date: today }), today)).toBe("Due today");
		expect(reminderStatusText(rem({ date: d("2026-12-02") }), today)).toBe("Overdue by 1 day");
		expect(reminderStatusText(rem({ date: d("2026-11-28") }), today)).toBe("Overdue by 5 days");
		expect(reminderStatusText(rem({ date: d("2026-12-04") }), today)).toBe("Due tomorrow");
		expect(reminderStatusText(rem({ date: d("2026-12-08") }), today)).toBe("Due in 5 days");
	});
	it("counts across a year end", () => {
		expect(reminderStatusText(rem({ date: d("2026-12-30") }), d("2027-01-02"))).toBe("Overdue by 3 days");
	});
});

describe("reminderFormCheck", () => {
	it("tidies the text and returns the request", () => {
		expect(reminderFormCheck(form(), today)).toEqual({
			ok: true,
			request: { text: "Cancel the trial", date: "2026-12-10" },
		});
	});
	it("keeps id and basis when changing a row", () => {
		const r = reminderFormCheck({ ...form(), id: "r1", basis: "b" }, today);
		expect(r).toMatchObject({ ok: true, request: { id: "r1", basis: "b" } });
	});
	it("refuses empty text, a missing day, in that order", () => {
		const r = reminderFormCheck(form({ text: "   ", date: "" }), today);
		expect(r).toEqual({
			ok: false,
			errors: {
				text: "Enter what to remember, like Cancel the trial.",
				date: "Pick the day it is for.",
			},
			first: "text",
		});
		expect(Object.keys(r.ok ? {} : r.errors)).toEqual(["text", "date"]);
	});
	it("puts the day first when only it is wrong", () => {
		expect(reminderFormCheck(form({ date: "2026-02-30" }), today)).toMatchObject({
			ok: false,
			first: "date",
			errors: { date: "Pick a real day." },
		});
	});
	it("refuses a line break and a long text; accepts exactly the limit", () => {
		// A line break is just a space once tidied; a control character is refused.
		expect(reminderFormCheck(form({ text: "a\nb\u2028c" }), today)).toMatchObject({
			ok: true,
			request: { text: "a b c" },
		});
		expect(reminderFormCheck(form({ text: "a\u0007b" }), today)).toMatchObject({
			errors: { text: "Use plain text." },
		});
		const tooLong = "x".repeat(REMINDER_TEXT_MAX + 1);
		expect(reminderFormCheck(form({ text: tooLong }), today)).toMatchObject({
			errors: { text: "Use at most 200 characters." },
		});
		expect(reminderFormCheck(form({ text: "x".repeat(REMINDER_TEXT_MAX) }), today).ok).toBe(true);
		// A pair of code units is one character.
		expect(reminderFormCheck(form({ text: "😀".repeat(REMINDER_TEXT_MAX) }), today).ok).toBe(true);
	});
	it("refuses a past day unless it is the row's own day", () => {
		expect(reminderFormCheck(form({ date: "2026-12-02" }), today)).toMatchObject({
			errors: { date: "Pick today or a later day." },
		});
		expect(reminderFormCheck(form({ date: "2026-12-03" }), today).ok).toBe(true);
		const old = rem({ date: d("2026-12-01") });
		expect(reminderFormCheck(form({ date: "2026-12-01" }), today, old).ok).toBe(true);
		expect(reminderFormCheck(form({ date: "2026-11-30" }), today, old).ok).toBe(false);
	});
	it("the limits are the numbers the rules write: 200 characters, 730 days, 5 listed, 200 reminders", () => {
		expect([REMINDER_TEXT_MAX, REMINDER_AHEAD_DAYS, REMINDER_PING_MAX_LISTED, REMINDER_MAX_ACTIVE]).toEqual([
			200, 730, 5, 200,
		]);
		expect(reminderFormCheck(form({ date: "2028-12-02" }), today).ok).toBe(true);
		expect(reminderFormCheck(form({ date: "2028-12-03" }), today).ok).toBe(false);
	});
	it("refuses a day more than two years ahead; accepts exactly two", () => {
		const last = addDays(today, REMINDER_AHEAD_DAYS);
		expect(reminderFormCheck(form({ date: last }), today).ok).toBe(true);
		expect(reminderFormCheck(form({ date: addDays(last, 1) }), today)).toMatchObject({
			errors: { date: "Pick a day within two years." },
		});
	});
});

describe("reminderSaveCheck", () => {
	const request = (over = {}) => ({ text: "Call the insurance guy", date: d("2026-12-04"), ...over });
	it("creates a new row", () => {
		expect(reminderSaveCheck([], request(), today)).toEqual({
			ok: true,
			plan: { kind: "create", fields: { text: "Call the insurance guy", date: "2026-12-04" } },
		});
	});
	it("tidies again and refuses a blank text", () => {
		const ok = reminderSaveCheck([], request({ text: "  a   b " }), today);
		expect(ok).toMatchObject({ plan: { fields: { text: "a b" } } });
		expect(reminderSaveCheck([], request({ text: "  " }), today)).toMatchObject({
			ok: false,
			kind: "refused",
			first: "text",
		});
	});
	it("refuses a new row when the list is full, allows one below it", () => {
		const list = (n: number) => Array.from({ length: n }, (_, i) => rem({ id: `r${String(i)}` }));
		expect(reminderSaveCheck(list(REMINDER_MAX_ACTIVE), request(), today)).toMatchObject({
			ok: false,
			kind: "full",
		});
		expect(reminderSaveCheck(list(REMINDER_MAX_ACTIVE - 1), request(), today).ok).toBe(true);
	});
	it("edits a row that is as the page read it", () => {
		const r = rem();
		const checked = reminderSaveCheck([r], request({ id: "r1", basis: reminderBasis(r) }), today);
		expect(checked).toEqual({
			ok: true,
			plan: {
				kind: "edit",
				id: "r1",
				before: { text: "Cancel the trial", date: "2026-12-10" },
				fields: { text: "Call the insurance guy", date: "2026-12-04" },
			},
		});
	});
	it("says gone, stale and same", () => {
		const r = rem();
		expect(reminderSaveCheck([], request({ id: "r1", basis: "x" }), today)).toMatchObject({ kind: "gone" });
		expect(reminderSaveCheck([r], request({ id: "r1", basis: "old" }), today)).toMatchObject({
			kind: "stale",
		});
		expect(
			reminderSaveCheck([r], { id: "r1", basis: reminderBasis(r), text: r.text, date: r.date }, today),
		).toEqual({ ok: true, plan: { kind: "same", id: "r1" } });
		// Same text but a new day is an edit, and so is a new text on the same day.
		expect(
			reminderSaveCheck(
				[r],
				{ id: "r1", basis: reminderBasis(r), text: r.text, date: d("2026-12-11") },
				today,
			),
		).toMatchObject({ plan: { kind: "edit" } });
		expect(
			reminderSaveCheck([r], { id: "r1", basis: reminderBasis(r), text: "Other", date: r.date }, today),
		).toMatchObject({ plan: { kind: "edit" } });
	});
	it("lets either person change any row (the list is shared)", () => {
		const r = rem({ createdBy: "gomez" });
		expect(reminderSaveCheck([r], request({ id: "r1", basis: reminderBasis(r) }), today).ok).toBe(true);
	});
	it("the basis changes with the tick", () => {
		expect(reminderBasis(rem())).not.toBe(reminderBasis(rem({ done: true })));
		expect(reminderBasis(rem())).not.toBe(reminderBasis(rem({ text: "x" })));
		expect(reminderBasis(rem())).not.toBe(reminderBasis(rem({ date: d("2026-12-11") })));
	});
	it("fills a form from a row", () => {
		expect(reminderFormFor(rem())).toEqual({
			id: "r1",
			basis: reminderBasis(rem()),
			text: "Cancel the trial",
			date: "2026-12-10",
		});
	});
});

describe("done and remove checks", () => {
	it("ticks, un-ticks and reports no change", () => {
		const open = rem();
		const done = rem({ done: true });
		expect(reminderDoneCheck([open], { id: "r1", done: true })).toEqual({
			ok: true,
			done: true,
			changed: true,
		});
		expect(reminderDoneCheck([done], { id: "r1", done: false })).toEqual({
			ok: true,
			done: false,
			changed: true,
		});
		expect(reminderDoneCheck([done], { id: "r1", done: true })).toEqual({
			ok: true,
			done: true,
			changed: false,
		});
		expect(reminderDoneCheck([open], { id: "r1", done: false })).toMatchObject({ changed: false });
		expect(reminderDoneCheck([], { id: "r1", done: true })).toMatchObject({ ok: false, kind: "gone" });
	});
	it("removes only what is there", () => {
		expect(reminderRemoveCheck([rem()], "r1")).toEqual({ ok: true });
		expect(reminderRemoveCheck([rem()], "nope")).toMatchObject({ ok: false, kind: "gone" });
	});
});

describe("remindersToPing", () => {
	const c = (over: Partial<PingCandidate> = {}): PingCandidate => ({ ...rem(), notified: false, ...over });
	it("takes open, un-pinged reminders due today or earlier, oldest first", () => {
		const list = [
			c({ id: "a", date: today }),
			c({ id: "b", date: d("2026-11-30") }),
			c({ id: "future", date: d("2026-12-04") }),
			c({ id: "done", date: today, done: true }),
			c({ id: "pinged", date: today, notified: true }),
		];
		expect(remindersToPing(list, today).map((r) => r.id)).toEqual(["b", "a"]);
	});
	it("pings nothing when nothing is due", () => {
		expect(remindersToPing([c({ date: d("2026-12-04") })], today)).toEqual([]);
	});
});

describe("reminderPingText", () => {
	it("is none for none", () => {
		expect(reminderPingText([], today)).toBeUndefined();
	});
	it("says one reminder, and marks one that was for an earlier day", () => {
		expect(reminderPingText([rem({ date: today })], today)).toBe("Reminder for today:\n• Cancel the trial");
		expect(reminderPingText([rem({ date: d("2026-12-01") })], today)).toBe(
			"Reminder for today:\n• Cancel the trial (was Tue, Dec 1)",
		);
	});
	it("counts several and caps the list", () => {
		const many = Array.from({ length: REMINDER_PING_MAX_LISTED + 2 }, (_, i) =>
			rem({ id: `r${String(i)}`, text: `Thing ${String(i).padStart(2, "0")}`, date: today }),
		);
		const text = reminderPingText(many, today) ?? "";
		const lines = text.split("\n");
		expect(lines.at(0)).toBe(`${String(REMINDER_PING_MAX_LISTED + 2)} reminders for today:`);
		expect(lines).toHaveLength(1 + REMINDER_PING_MAX_LISTED + 1);
		expect(lines.at(-1)).toBe("…and 2 more in the app.");
		expect(text).not.toContain(`Thing ${String(REMINDER_PING_MAX_LISTED)}`);
		expect(reminderPingText(many.slice(0, REMINDER_PING_MAX_LISTED), today)).not.toContain("more in the app");
	});
	it("fits a Discord message with the longest texts", () => {
		const long = Array.from({ length: 30 }, (_, i) =>
			rem({ id: `r${String(i)}`, text: "x".repeat(REMINDER_TEXT_MAX), date: d("2026-11-01") }),
		);
		expect((reminderPingText(long, today) ?? "").length).toBeLessThan(1800);
	});
});

describe("remindersPage", () => {
	const list = [
		rem({ id: "up", text: "Later", date: d("2026-12-20") }),
		rem({ id: "today", text: "Today one", date: today }),
		rem({ id: "late", text: "Late one", date: d("2026-11-28") }),
		rem({ id: "d1", text: "Done early", date: d("2026-11-01"), done: true }),
		rem({ id: "d2", text: "Done late", date: d("2026-12-01"), done: true }),
	];
	it("sorts open by day, done newest first, and counts what is due", () => {
		const page = remindersPage(list, today);
		expect(page.open.map((r) => r.id)).toEqual(["late", "today", "up"]);
		expect(page.open.map((r) => r.status)).toEqual(["overdue", "due", "upcoming"]);
		expect(page.done.map((r) => r.id)).toEqual(["d2", "d1"]);
		expect(page.dueCount).toBe(2);
		expect(page.dueText).toBe("2 due or overdue");
		expect(page.countText).toBe("3 open, 2 done.");
		expect(page.open.at(0)).toMatchObject({ dateText: "Sat, Nov 28", statusText: "Overdue by 5 days" });
		expect(page).toMatchObject({ empty: false, canAdd: true, full: false, today });
	});
	it("breaks ties by text then id", () => {
		const page = remindersPage(
			[rem({ id: "b", text: "Same" }), rem({ id: "a", text: "Same" }), rem({ id: "c", text: "Alpha" })],
			today,
		);
		expect(page.open.map((r) => r.id)).toEqual(["c", "a", "b"]);
	});
	it("says nothing is due, and when the list is empty or full", () => {
		expect(remindersPage([], today)).toMatchObject({ empty: true, dueText: "Nothing due", dueCount: 0 });
		const full = Array.from({ length: REMINDER_MAX_ACTIVE }, (_, i) => rem({ id: `r${String(i)}` }));
		expect(remindersPage(full, today)).toMatchObject({ canAdd: false, full: true });
	});
	it("dueReminderCount ignores done ones", () => {
		expect(dueReminderCount(list, today)).toBe(2);
	});
});

describe("dueRemindersForFlags (the dashboard's Flags card)", () => {
	const open = (id: string, date: string, text = id) => rem({ id, text, date: d(date) });
	it("lists nothing when nothing is due, done, or only coming", () => {
		const view = dueRemindersForFlags(
			[open("up", "2026-12-04"), rem({ id: "done", date: d("2026-12-01"), done: true })],
			today,
		);
		expect(view).toEqual({ heading: "Reminders due", rows: [], moreCount: 0, moreText: "" });
		expect(dueRemindersForFlags([], today).rows).toEqual([]);
	});
	it("lists a reminder due today and says so in words", () => {
		const view = dueRemindersForFlags([open("a", "2026-12-03", "Call the crypt insurance guy")], today);
		expect(view.rows).toEqual([{ id: "a", text: "Call the crypt insurance guy", statusText: "Due today" }]);
		expect(view.moreCount).toBe(0);
		expect(view.moreText).toBe("");
	});
	it("says how late an overdue one is, oldest day first, then text, then id", () => {
		const view = dueRemindersForFlags(
			[open("c", "2026-12-03", "Zeta"), open("b", "2026-12-01", "Same"), open("a", "2026-12-01", "Same")],
			today,
		);
		expect(view.rows.map((r) => [r.id, r.statusText])).toEqual([
			["a", "Overdue by 2 days"],
			["b", "Overdue by 2 days"],
			["c", "Due today"],
		]);
		expect(dueRemindersForFlags([open("x", "2026-12-02")], today).rows.at(0)?.statusText).toBe(
			"Overdue by 1 day",
		);
	});
	it("lists at most five and counts the rest", () => {
		const five = Array.from({ length: FLAGS_REMINDERS_MAX_LISTED }, (_, i) =>
			open(`r${String(i)}`, "2026-12-03"),
		);
		const exactly = dueRemindersForFlags(five, today);
		expect(exactly.rows).toHaveLength(5);
		expect(exactly).toMatchObject({ moreCount: 0, moreText: "" });
		const six = dueRemindersForFlags([...five, open("old", "2026-11-20")], today);
		expect(six.rows).toHaveLength(5);
		expect(six.rows.at(0)?.id).toBe("old");
		expect(six).toMatchObject({ moreCount: 1, moreText: "And 1 more in Reminders." });
		const eight = dueRemindersForFlags(
			Array.from({ length: 8 }, (_, i) => open(`r${String(i)}`, "2026-12-03")),
			today,
		);
		expect(eight).toMatchObject({ moreCount: 3, moreText: "And 3 more in Reminders." });
	});
	it("has its words", () => {
		expect(FLAGS_REMINDERS_HEADING).toBe("Reminders due");
		expect(FLAGS_EMPTY_WITH_REMINDERS_TEXT).toBe("No flags to answer.");
	});
});
