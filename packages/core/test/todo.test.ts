import { describe, expect, it } from "vitest";
import {
	bankTodo,
	formatMoment,
	settingsTodo,
	parseIsoDate,
	reminderSnoozeRequest,
	reminderUnsnoozeRequest,
	reminderBasis,
	todoRows,
	TODO_POINTER_TEXT,
	type Flag,
	type FlagsReminderRow,
	type JobHealthLine,
	type TodoBankRow,
} from "../src/index.ts";

const day = parseIsoDate;

const healthy: JobHealthLine = {
	ok: true,
	icon: "check",
	text: "Bank: last good pull today, 9:02 AM",
	warnings: [],
	reconcile: { label: "Bank", enabled: true },
};
const sick: JobHealthLine = {
	...healthy,
	ok: false,
	icon: "alert",
	text: "The latest bank pull failed. The last good pull today, 9:02 AM.",
	warnings: ["The latest bank pull failed."],
	lastGood: { date: day("2026-12-03"), weekday: 4, hour: 9, minute: 2, daysAgo: 0 },
};
const unfilled: JobHealthLine = {
	...healthy,
	ok: false,
	icon: "alert",
	text: "Add the Escrow in Settings.",
	warnings: ["Add the Escrow in Settings."],
	settings: ["Add the Escrow in Settings."],
};

describe("bankTodo (MR-475)", () => {
	it("is nothing when the pulls are healthy and nothing needs the admin", () => {
		expect(bankTodo(healthy, 0, true)).toBeUndefined();
	});

	it("says what is wrong with the pulls, and is the more urgent", () => {
		expect(bankTodo(sick, 0, true)).toEqual({
			title: "Bank",
			severity: "high",
			lines: [`The latest bank pull failed. The last good pull ${formatMoment(sick.lastGood ?? fail())}.`],
			linkText: "Open Bank",
		});
	});

	it("counts the entries waiting for the admin, one in the singular", () => {
		expect(bankTodo(healthy, 1, true)).toMatchObject({
			severity: "medium",
			lines: ["1 item needs you on the Bank page."],
		});
		expect(bankTodo(healthy, 3, true)?.lines).toEqual(["3 items need you on the Bank page."]);
	});

	it("holds both, the warnings first", () => {
		expect(bankTodo(sick, 2, true)).toMatchObject({
			severity: "high",
			lines: [expect.stringContaining("The latest bank pull failed."), "2 items need you on the Bank page."],
		});
	});

	it("takes the page's name from the link, so a renamed page reads right", () => {
		const renamed: JobHealthLine = { ...healthy, reconcile: { label: "Money in", enabled: true } };
		expect(bankTodo(renamed, 2, true)).toMatchObject({
			lines: ["2 items need you on the Money in page."],
			linkText: "Open Money in",
		});
	});

	it("is never a Member's job", () => {
		expect(bankTodo(sick, 4, false)).toBeUndefined();
	});

	it("leaves the Settings warnings out: the bank can't fix them", () => {
		expect(bankTodo(unfilled, 0, true)).toBeUndefined();
		expect(bankTodo(unfilled, 1, true)).toMatchObject({
			severity: "medium",
			lines: ["1 item needs you on the Bank page."],
		});
		const both: JobHealthLine = {
			...unfilled,
			warnings: ["The latest bank pull failed.", ...unfilled.warnings],
		};
		expect(bankTodo(both, 0, true)?.lines).toEqual(["The latest bank pull failed."]);
	});

	it("puts the Settings warnings on a row of their own, the admin's", () => {
		expect(settingsTodo(unfilled, true)).toEqual({
			title: "Settings",
			lines: ["Add the Escrow in Settings."],
		});
		expect(settingsTodo(unfilled, false)).toBeUndefined();
		expect(settingsTodo(healthy, true)).toBeUndefined();
		expect(todoRows({ settings: settingsTodo(unfilled, true), bank }).map((r) => r.key)).toEqual([
			"bank",
			"settings",
		]);
	});

	it("has a pointer for the Bank status card to say instead", () => {
		expect(TODO_POINTER_TEXT).toBe("Something needs a look. It is on the To do list.");
	});
});

const fail = (): never => {
	throw new Error("missing");
};

const flag = (id: string, severity: Flag["severity"]): Flag => ({
	id,
	rule: "big-charge",
	severity,
	title: id,
	chip: id,
	reason: id,
	amountCents: -100,
	date: day("2026-12-01"),
	subject: { entryIds: [] },
	facts: { rule: "big-charge", chargeCents: 100, usualCents: 10, timesTenths: 100, priorCount: 3 },
	hidden: false,
});
const reminder = (id: string): FlagsReminderRow => ({
	id,
	text: id,
	statusText: "Due today",
	date: day("2026-12-03"),
	basis: "b",
});
const bank: TodoBankRow = { title: "Bank", severity: "high", lines: ["x"], linkText: "Open Bank" };

describe("todoRows: one list, most urgent first (MR-475)", () => {
	it("is empty with nothing to do", () => {
		expect(todoRows({})).toEqual([]);
		expect(todoRows({ flags: [], reminders: [], needsNote: "" })).toEqual([]);
	});

	it("orders bank, then Check soon flags, the January ask, reminders, the other flags, then notes", () => {
		const rows = todoRows({
			bank,
			flags: [flag("h1", "high"), flag("h2", "high"), flag("m", "medium"), flag("l", "low")],
			nudge: { title: "Estimates", text: "Pull them." },
			reminders: [reminder("r1"), reminder("r2")],
			needsNote: "1 Venmo payment needs a note.",
		});
		expect(rows.map((r) => r.key)).toEqual([
			"bank",
			"h1",
			"h2",
			"retirement",
			"r1",
			"r2",
			"m",
			"l",
			"needs-note",
		]);
		expect(rows.map((r) => r.kind)).toEqual([
			"bank",
			"flag",
			"flag",
			"retirement",
			"reminder",
			"reminder",
			"flag",
			"flag",
			"needs-note",
		]);
	});
});

describe("a reminder's Remind me in a week, and its Undo", () => {
	const row = reminder("r1");
	const today = day("2026-12-03");

	it("moves it a week on, naming what was read", () => {
		expect(reminderSnoozeRequest(row, today)).toEqual({
			id: "r1",
			basis: "b",
			text: "r1",
			date: "2026-12-10",
		});
	});

	it("undoes to due today (an overdue one too: a day gone by can't be picked), naming the row as it now is", () => {
		const late = { ...row, date: day("2026-12-01") };
		expect(reminderUnsnoozeRequest(late, day("2026-12-10"), today)).toEqual({
			id: "r1",
			basis: reminderBasis({ id: "r1", text: "r1", date: day("2026-12-10"), done: false, createdBy: "" }),
			text: "r1",
			date: "2026-12-03",
		});
	});
});
