import { beforeEach, describe, expect, it } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { navCounts } from "../src/nav-counts.ts";
import { PATHS } from "../src/paths.ts";
import { createFlagsController } from "../src/pages/flags/flags-controller.ts";
import { createRemindersController } from "../src/pages/reminders/reminders-controller.ts";
import {
	clearDueReminders,
	readDueReminders,
	readRemindersShared,
} from "../src/pages/reminders/reminders-count.ts";
import { REMINDERS_WORDS as W } from "../src/pages/reminders/reminders-words.ts";

const counter = () => {
	let n = 0;
	return () => `request-${String((n += 1)).padStart(4, "0")}`;
};

beforeEach(() => {
	clearDueReminders();
});

async function ready(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	const mock = createMockDataSource({ as: "admin", reminders: "list", ...options });
	const source = wrap(mock);
	const ctrl = createRemindersController(source, counter());
	await ctrl.start();
	return { ctrl, mock, source };
}
type Ctrl = Awaited<ReturnType<typeof ready>>["ctrl"];

const open = (ctrl: Ctrl): string[] => ctrl.page()?.open.map((r) => r.text) ?? [];
const idOf = (ctrl: Ctrl, text: string): string => {
	const found = [...(ctrl.page()?.open ?? []), ...(ctrl.page()?.done ?? [])].find((r) => r.text === text);
	if (found === undefined) throw new Error(`no reminder ${text}`);
	return found.id;
};

describe("loading", () => {
	it("starts loading, then ready, and tells the sidebar how many are due or overdue", async () => {
		const ctrl = createRemindersController(createMockDataSource({ as: "admin", reminders: "list" }));
		expect(ctrl.load.value.kind).toBe("loading");
		expect(ctrl.page()).toBeUndefined();
		await ctrl.start();
		expect(ctrl.load.value.kind).toBe("ready");
		expect(ctrl.page()?.dueCount).toBe(2);
		expect(navCounts.value[PATHS.reminders]).toBe(2);
	});

	it("a source that can't be read is an error with the source's words, and a retry recovers", async () => {
		const down = await ready({ scenario: "error" });
		expect(down.ctrl.load.value).toEqual({ kind: "error", message: "Can't reach the server right now." });
		expect(navCounts.value[PATHS.reminders]).toBeUndefined();
		const good = createMockDataSource({ as: "admin", reminders: "list" });
		let calls = 0;
		const ctrl = createRemindersController({
			...good,
			reminders: () => (calls++ === 0 ? Promise.reject(new Error("boom")) : good.reminders()),
		});
		await ctrl.start();
		expect(ctrl.load.value).toEqual({ kind: "error", message: W.unreadable });
		await ctrl.start();
		expect(ctrl.load.value.kind).toBe("ready");
	});

	it("the page is built once for the same data", async () => {
		const { ctrl } = await ready();
		expect(ctrl.page()).toBe(ctrl.page());
	});
});

describe("the dashboard's Flags card shares the shell's read (MR-475)", () => {
	it("the shell's read and the card's read are one request, and both get the list", async () => {
		const mock = createMockDataSource({ as: "admin", reminders: "list" });
		let calls = 0;
		const source: DataSource = {
			...mock,
			reminders: () => {
				calls += 1;
				return mock.reminders();
			},
		};
		const flags = createFlagsController(source);
		await Promise.all([readDueReminders(() => Promise.resolve(source)), flags.startReminders()]);
		expect(calls).toBe(1);
		expect(navCounts.value[PATHS.reminders]).toBe(2);
		expect(flags.dueReminders.value?.rows.map((r) => r.statusText)).toEqual([
			"Overdue by 5 days",
			"Due today",
		]);
	});

	it("a person who has gone gets nothing written by a late answer", async () => {
		const mock = createMockDataSource({ as: "admin", reminders: "list" });
		const flags = createFlagsController(mock);
		const pending = flags.startReminders();
		clearDueReminders();
		await pending;
		expect(flags.dueReminders.value).toBeUndefined();
		expect(navCounts.value[PATHS.reminders]).toBeUndefined();
	});
});

describe("the form", () => {
	it("opens blank for an add and filled for a change, and Cancel hands focus back", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		expect(ctrl.form.value?.input).toEqual({ text: "", date: "" });
		expect(ctrl.focusTarget.value.id).toBe("form-heading");
		ctrl.cancel();
		expect(ctrl.form.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("add");
		const id = idOf(ctrl, "Call the crypt insurance guy");
		ctrl.openEdit(id);
		expect(ctrl.form.value?.input).toMatchObject({
			id,
			text: "Call the crypt insurance guy",
			date: "2026-12-03",
		});
		ctrl.cancel();
		expect(ctrl.focusTarget.value.id).toBe(`edit:${id}`);
		ctrl.openEdit("nope");
		expect(ctrl.form.value).toBeUndefined();
	});

	it("a mistake is shown on its field, focus goes to the first, and changing the field clears its mistake", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		await ctrl.save();
		expect(Object.keys(ctrl.form.value?.errors ?? {})).toEqual(["text", "date"]);
		expect(ctrl.focusTarget.value.id).toBe("field:text");
		ctrl.setField("text", "Call the insurance guy");
		expect(Object.keys(ctrl.form.value?.errors ?? {})).toEqual(["date"]);
		ctrl.goToField("date");
		expect(ctrl.focusTarget.value.id).toBe("field:date");
		ctrl.setField("date", "2026-12-08");
		expect(ctrl.form.value?.errors).toEqual({});
	});

	it("a good form saves, closes, says so, and the list shows it in its place", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		ctrl.setField("text", "  Call   the insurance guy ");
		ctrl.setField("date", "2026-12-08");
		await ctrl.save();
		expect(ctrl.form.value).toBeUndefined();
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: W.saved });
		expect(ctrl.saving.value).toBe(false);
		expect(open(ctrl)).toEqual([
			"Cancel the cauldron-polish trial",
			"Call the crypt insurance guy",
			"Call the insurance guy",
			"Renew the hearse parking permit",
		]);
		expect(ctrl.focusTarget.value.id).toBe("status");
	});

	it("a change keeps its place and says nothing changed when nothing did", async () => {
		const { ctrl } = await ready();
		const id = idOf(ctrl, "Renew the hearse parking permit");
		ctrl.openEdit(id);
		await ctrl.save();
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: W.savedSame });
		ctrl.openEdit(id);
		ctrl.setField("text", "Renew the hearse permit");
		await ctrl.save();
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: W.saved });
		expect(open(ctrl)).toContain("Renew the hearse permit");
		expect(open(ctrl)).not.toContain("Renew the hearse parking permit");
	});

	it("a form that is changed while a reminder is edited elsewhere comes back with the source's words", async () => {
		const { ctrl, mock } = await ready();
		const id = idOf(ctrl, "Renew the hearse parking permit");
		ctrl.openEdit(id);
		ctrl.setField("text", "Mine");
		const row = ctrl.rowOf(id);
		if (row?.form.basis === undefined) throw new Error("no basis");
		await mock.saveReminder({
			requestId: "elsewhere",
			id,
			basis: row.form.basis,
			text: "Theirs",
			date: row.date,
		});
		await ctrl.save();
		expect(ctrl.notice.value?.kind).toBe("refused");
		expect(ctrl.notice.value?.title).toMatch(/changed while you had it open/);
		expect(open(ctrl)).toContain("Theirs");
	});

	it("a failed save keeps what was typed, says so, and the retry of the same press reuses its request id", async () => {
		const ids: string[] = [];
		let fail = true;
		const { ctrl } = await ready({}, (source) => ({
			...source,
			saveReminder: (body) => {
				ids.push(body.requestId);
				return fail ? Promise.reject(new Error("boom")) : source.saveReminder(body);
			},
		}));
		ctrl.openAdd();
		ctrl.setField("text", "Once");
		ctrl.setField("date", "2026-12-09");
		await ctrl.save();
		expect(ctrl.notice.value).toEqual({ kind: "problem", title: W.problemSave });
		expect(ctrl.form.value?.input.text).toBe("Once");
		expect(ctrl.saving.value).toBe(false);
		fail = false;
		await ctrl.save();
		expect(ids[1]).toBe(ids[0]);
		expect(open(ctrl).filter((t) => t === "Once")).toHaveLength(1);
	});

	it("a new press after a change of the form gets a new request id", async () => {
		const ids: string[] = [];
		const { ctrl } = await ready({}, (source) => ({
			...source,
			saveReminder: (body) => {
				ids.push(body.requestId);
				return Promise.reject(new DataSourceError("Nope."));
			},
		}));
		ctrl.openAdd();
		ctrl.setField("text", "A");
		ctrl.setField("date", "2026-12-09");
		await ctrl.save();
		ctrl.setField("text", "B");
		await ctrl.save();
		expect(new Set(ids).size).toBe(2);
		expect(ctrl.notice.value).toEqual({ kind: "problem", title: "Nope." });
	});

	it("a full list says so and keeps the form", async () => {
		const { ctrl } = await ready({}, (source) => ({
			...source,
			saveReminder: () =>
				Promise.resolve({ kind: "full", message: "The list holds at most 200 reminders. Remove one first." }),
		}));
		ctrl.openAdd();
		ctrl.setField("text", "Over");
		ctrl.setField("date", "2026-12-09");
		await ctrl.save();
		expect(ctrl.form.value).toBeDefined();
		expect(ctrl.notice.value).toEqual({
			kind: "refused",
			title: "The list holds at most 200 reminders. Remove one first.",
		});
	});

	it("a save does nothing while another is on its way, and the second press is not sent", async () => {
		let sent = 0;
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const { ctrl } = await ready({}, (source) => ({
			...source,
			saveReminder: async (body) => {
				sent += 1;
				await gate;
				return source.saveReminder(body);
			},
		}));
		ctrl.openAdd();
		ctrl.setField("text", "Slow");
		ctrl.setField("date", "2026-12-09");
		const first = ctrl.save();
		expect(ctrl.saving.value).toBe(true);
		expect(ctrl.notice.value).toEqual({ kind: "working", title: W.saving });
		await ctrl.save();
		release();
		await first;
		expect(sent).toBe(1);
	});

	it("when the list can't be read again after a save, it says the list may be out of date, and Read it again clears that", async () => {
		let reads = 0;
		const { ctrl } = await ready({}, (source) => ({
			...source,
			reminders: () => (++reads > 1 ? Promise.reject(new Error("down")) : source.reminders()),
		}));
		ctrl.openAdd();
		ctrl.setField("text", "Saved anyway");
		ctrl.setField("date", "2026-12-09");
		await ctrl.save();
		expect(ctrl.staleList.value).toBe(true);
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: W.saved });
		reads = 0;
		expect(await ctrl.refresh()).toBe(true);
		expect(ctrl.staleList.value).toBe(false);
		expect(open(ctrl)).toContain("Saved anyway");
	});
});

describe("ticking off", () => {
	it("moves a reminder to Done, lowers the count, and puts it back", async () => {
		const { ctrl } = await ready();
		const id = idOf(ctrl, "Call the crypt insurance guy");
		await ctrl.setDone(id, true);
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: W.markedDone });
		expect(ctrl.page()?.done.map((r) => r.text)).toContain("Call the crypt insurance guy");
		expect(ctrl.page()?.dueCount).toBe(1);
		expect(navCounts.value[PATHS.reminders]).toBe(1);
		expect(ctrl.busyId.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("status");
		await ctrl.setDone(id, false);
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: W.markedOpen });
		expect(navCounts.value[PATHS.reminders]).toBe(2);
	});

	it("says it was already so when another person got there first", async () => {
		const { ctrl, mock } = await ready();
		const id = idOf(ctrl, "Call the crypt insurance guy");
		await mock.setReminderDone(id, { requestId: "elsewhere", done: true });
		await ctrl.setDone(id, true);
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: W.alreadyDone });
		const open1 = idOf(ctrl, "Renew the hearse parking permit");
		await ctrl.setDone(open1, false);
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: W.alreadyOpen });
	});

	it("a reminder removed elsewhere is gone, with the source's words, and the list is read again", async () => {
		const { ctrl, mock } = await ready();
		const id = idOf(ctrl, "Call the crypt insurance guy");
		await mock.removeReminder(id, { requestId: "elsewhere" });
		await ctrl.setDone(id, true);
		expect(ctrl.notice.value?.kind).toBe("refused");
		expect(ctrl.notice.value?.title).toMatch(/isn't there any more/);
		expect(open(ctrl)).not.toContain("Call the crypt insurance guy");
	});

	it("a failed tick says so, and the retry reuses its request id; an unknown id sends nothing", async () => {
		const ids: string[] = [];
		let fail = true;
		const { ctrl } = await ready({}, (source) => ({
			...source,
			setReminderDone: (id, body) => {
				ids.push(body.requestId);
				return fail ? Promise.reject(new Error("boom")) : source.setReminderDone(id, body);
			},
		}));
		const id = idOf(ctrl, "Call the crypt insurance guy");
		await ctrl.setDone(id, true);
		expect(ctrl.notice.value).toEqual({ kind: "problem", title: W.problemDone });
		expect(ctrl.busyId.value).toBeUndefined();
		fail = false;
		await ctrl.setDone(id, true);
		expect(ids[1]).toBe(ids[0]);
		await ctrl.setDone("nope", true);
		expect(ids).toHaveLength(2);
	});

	it("a different press gets a different request id", async () => {
		const ids: string[] = [];
		const { ctrl } = await ready({}, (source) => ({
			...source,
			setReminderDone: (id, body) => {
				ids.push(body.requestId);
				return source.setReminderDone(id, body);
			},
		}));
		const id = idOf(ctrl, "Call the crypt insurance guy");
		await ctrl.setDone(id, true);
		await ctrl.setDone(id, false);
		expect(new Set(ids).size).toBe(2);
	});
});

describe("removing", () => {
	it("asks first, Keep it hands focus back, and Yes removes it and lowers the count", async () => {
		const { ctrl } = await ready();
		const id = idOf(ctrl, "Cancel the cauldron-polish trial");
		ctrl.askRemove(id);
		expect(ctrl.confirmingRemove.value).toBe(id);
		expect(ctrl.focusTarget.value.id).toBe(`keep:${id}`);
		ctrl.cancelRemove(id);
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe(`remove:${id}`);
		ctrl.askRemove(id);
		await ctrl.remove(id);
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: W.removed });
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(open(ctrl)).not.toContain("Cancel the cauldron-polish trial");
		expect(navCounts.value[PATHS.reminders]).toBe(1);
		expect(ctrl.busyId.value).toBeUndefined();
	});

	it("one removed elsewhere is gone, and a failure keeps the question and says so", async () => {
		const { ctrl, mock } = await ready();
		const id = idOf(ctrl, "Cancel the cauldron-polish trial");
		await mock.removeReminder(id, { requestId: "elsewhere" });
		await ctrl.remove(id);
		expect(ctrl.notice.value?.kind).toBe("refused");
		const down = await ready({}, (source) => ({
			...source,
			removeReminder: () => Promise.reject(new Error("boom")),
		}));
		const other = idOf(down.ctrl, "Cancel the cauldron-polish trial");
		down.ctrl.askRemove(other);
		await down.ctrl.remove(other);
		expect(down.ctrl.notice.value).toEqual({ kind: "problem", title: W.problemRemove });
		expect(down.ctrl.confirmingRemove.value).toBe(other);
		await down.ctrl.remove("nope");
		expect(down.ctrl.notice.value).toEqual({ kind: "problem", title: W.problemRemove });
	});

	it("does nothing while another write is on its way", async () => {
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		let removes = 0;
		const { ctrl } = await ready({}, (source) => ({
			...source,
			setReminderDone: async (id, body) => {
				await gate;
				return source.setReminderDone(id, body);
			},
			removeReminder: (id, body) => {
				removes += 1;
				return source.removeReminder(id, body);
			},
		}));
		const id = idOf(ctrl, "Call the crypt insurance guy");
		const tick = ctrl.setDone(id, true);
		expect(ctrl.busyId.value).toBe(id);
		await ctrl.remove(id);
		expect(removes).toBe(0);
		release();
		await tick;
	});
});

describe("the sidebar's count", () => {
	it("is read once by the shell, not again once a page has said, and swallows a failure", async () => {
		const mock = createMockDataSource({ as: "admin", reminders: "list" });
		let reads = 0;
		const load = () =>
			Promise.resolve({
				reminders: () => {
					reads += 1;
					return mock.reminders();
				},
			});
		await readDueReminders(load);
		expect(navCounts.value[PATHS.reminders]).toBe(2);
		await readDueReminders(load);
		expect(reads).toBe(1);
		clearDueReminders();
		expect(navCounts.value[PATHS.reminders]).toBeUndefined();
		await readDueReminders(() => Promise.resolve({ reminders: () => Promise.reject(new Error("down")) }));
		expect(navCounts.value[PATHS.reminders]).toBeUndefined();
		await readDueReminders(() => Promise.reject(new Error("no source")));
		expect(navCounts.value[PATHS.reminders]).toBeUndefined();
	});

	it("a read begun for one person is not handed to the next person who signs in on the same source", async () => {
		const mock = createMockDataSource({ as: "admin", reminders: "list" });
		let reads = 0;
		const source = {
			reminders: () => {
				reads += 1;
				return mock.reminders();
			},
		};
		const first = readRemindersShared(source);
		const same = readRemindersShared(source);
		expect(same).toBe(first);
		clearDueReminders();
		const next = readRemindersShared(source);
		expect(next).not.toBe(first);
		expect(reads).toBe(2);
		await Promise.all([first, next]);
	});

	it("an answer that lands after the person changed writes nothing", async () => {
		const mock = createMockDataSource({ as: "admin", reminders: "list" });
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const slow = readDueReminders(() =>
			Promise.resolve({
				reminders: async () => {
					await gate;
					return mock.reminders();
				},
			}),
		);
		clearDueReminders();
		release();
		await slow;
		expect(navCounts.value[PATHS.reminders]).toBeUndefined();
	});

	it("is none to start with when the household has no reminders: a zero draws no badge", async () => {
		await ready({ reminders: "empty" });
		expect(navCounts.value[PATHS.reminders]).toBe(0);
	});
});
