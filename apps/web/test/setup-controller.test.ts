import { describe, expect, it } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { mockOptionsFromSearch, type MockOptions } from "../src/data/mock-options.ts";
import { createSetupController } from "../src/pages/setup/setup-controller.ts";
import { SETUP_WORDS as W } from "../src/pages/setup/setup-words.ts";

// Built from parts so no phone-shaped number sits in the source.
const PHONE = ["555", "0142"].join("");

// The wizard, driven the way the page drives it, on the mock household: `?setup=empty` is a brand new one.

const EMPTY: MockOptions = mockOptionsFromSearch("?setup=empty&as=admin", true);

async function ready(options: MockOptions = EMPTY, wrap: (s: DataSource) => DataSource = (s) => s) {
	const mock = createMockDataSource({ as: "admin", ...options });
	const source = wrap(mock);
	let n = 0;
	const ctrl = createSetupController(source, () => `setup-${String((n += 1)).padStart(4, "0")}`);
	await ctrl.start();
	return { ctrl, mock, source };
}

const stateOf = (ctrl: Awaited<ReturnType<typeof ready>>["ctrl"], id: string) =>
	ctrl.progress()?.steps.find((s) => s.id === id)?.state;

describe("the switches", () => {
	it("setup=empty starts a household with nothing set up, and a page switch still wins", () => {
		expect(mockOptionsFromSearch("?setup=empty", true)).toMatchObject({
			recurring: "empty",
			envelopes: "unset",
			settings: "fresh",
		});
		expect(mockOptionsFromSearch("?setup=empty&recurring=list", true)).toMatchObject({ recurring: "list" });
		expect(mockOptionsFromSearch("?setup=partial", true)).toMatchObject({
			simplefin: "connected",
			envelopes: "unset",
			settings: "unset",
		});
		expect(mockOptionsFromSearch("?setup=done", true)).toEqual({ simplefin: "connected" });
		expect(mockOptionsFromSearch("?setup=bogus", true)).toEqual({});
		expect(mockOptionsFromSearch("?setup=empty", false)).toEqual({});
	});
});

describe("loading", () => {
	it("an empty household has one step done and says what is first", async () => {
		const { ctrl } = await ready();
		expect(ctrl.load.value.kind).toBe("ready");
		expect(ctrl.progress()?.doneCount).toBe(1);
		expect(ctrl.progress()?.next).toBe("bank");
		expect(["welcome", "bank", "paydays", "envelopes", "settings"].map((id) => stateOf(ctrl, id))).toEqual([
			"done",
			"todo",
			"todo",
			"todo",
			"todo",
		]);
	});

	it("a household that is done has every step done", async () => {
		const { ctrl } = await ready(mockOptionsFromSearch("?setup=done&as=admin", true));
		await ctrl.bank.start();
		expect(ctrl.progress()?.complete).toBe(true);
	});

	it("says it can't load when a read fails, and starts again on a retry", async () => {
		let down = true;
		const { ctrl } = await ready(EMPTY, (s) => ({
			...s,
			settingsSnapshot: () =>
				down ? Promise.reject(new DataSourceError("Down", { status: 503 })) : s.settingsSnapshot(),
		}));
		expect(ctrl.load.value).toEqual({ kind: "error", message: "Down" });
		down = false;
		await ctrl.start();
		expect(ctrl.load.value.kind).toBe("ready");
	});

	it("a member's reads are refused, so the wizard never shows a member anything", async () => {
		const mock = createMockDataSource({ ...EMPTY, as: "member" });
		const ctrl = createSetupController(mock);
		await ctrl.start();
		expect(ctrl.load.value.kind).toBe("error");
	});
});

describe("walking the steps", () => {
	it("goes next and back, moves focus to the heading and clears the last notice", async () => {
		const { ctrl } = await ready();
		expect(ctrl.step.value).toBe("welcome");
		ctrl.next();
		expect(ctrl.step.value).toBe("bank");
		expect(ctrl.focus.value).toEqual({ id: "heading", seq: 1 });
		ctrl.back();
		expect(ctrl.step.value).toBe("welcome");
		ctrl.back();
		expect(ctrl.step.value).toBe("welcome");
		ctrl.go("done");
		expect(ctrl.step.value).toBe("done");
		ctrl.next();
		expect(ctrl.step.value).toBe("done");
		expect(ctrl.focus.value.seq).toBe(3);
	});
});

describe("the bank", () => {
	it("connects with the Settings page's own token flow and then shows as done", async () => {
		const { ctrl } = await ready();
		expect(stateOf(ctrl, "bank")).toBe("todo");
		ctrl.bank.setToken("aGVsbG8gd29ybGQgdG9rZW4gaGVyZQ");
		await ctrl.bank.connect();
		expect(stateOf(ctrl, "bank")).toBe("done");
		// The pasted token is gone as soon as it was used.
		expect(ctrl.bank.token.value).toBe("");
	});
});

describe("paydays", () => {
	it("adds a paycheck through the Recurring write, then the step is done and the form is ready for the next", async () => {
		const { ctrl, mock } = await ready();
		ctrl.go("paydays");
		const people = ctrl.payday.value.who;
		expect(people).toBe("gomez");
		ctrl.setPayday("next", "2026-12-11");
		ctrl.setPayday("amount", "2100");
		expect(await ctrl.addPayday()).toBe(true);
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.paydayAddedTitle });
		expect(ctrl.focus.value.id).toBe("status");
		expect(stateOf(ctrl, "paydays")).toBe("done");
		expect(ctrl.payday.value).toMatchObject({ who: "gomez", next: "", amount: "" });
		const snapshot = await mock.recurringSnapshot();
		expect(snapshot.items.map((i) => [i.name, i.amountCents, i.paycheck])).toContainEqual([
			"Gomez paycheck",
			210_000,
			"paycheck",
		]);
	});

	it("puts every mistake on its field and focuses the first, or the summary from two", async () => {
		const { ctrl } = await ready();
		ctrl.go("paydays");
		ctrl.setPayday("who", "");
		expect(await ctrl.addPayday()).toBe(false);
		expect(Object.keys(ctrl.paydayErrors.value)).toEqual(["who", "next", "amount"]);
		expect(ctrl.focus.value.id).toBe("summary");
		ctrl.setPayday("who", "gomez");
		ctrl.setPayday("next", "2026-12-11");
		expect(await ctrl.addPayday()).toBe(false);
		expect(Object.keys(ctrl.paydayErrors.value)).toEqual(["amount"]);
		expect(ctrl.focus.value.id).toBe("field:payday-amount");
		// Typing in a field clears its own mistake.
		ctrl.setPayday("amount", "1");
		expect(ctrl.paydayErrors.value).toEqual({});
	});

	it("says a lost connection in words and keeps what was typed, then a retry writes once", async () => {
		let fail = true;
		let sent = 0;
		const { ctrl, mock } = await ready(EMPTY, (s) => ({
			...s,
			saveRecurring: (body) => {
				sent += 1;
				return fail ? Promise.reject(new Error("offline")) : s.saveRecurring(body);
			},
		}));
		ctrl.go("paydays");
		ctrl.setPayday("next", "2026-12-11");
		ctrl.setPayday("amount", "2100");
		expect(await ctrl.addPayday()).toBe(false);
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", lines: [W.unreachable] });
		expect(ctrl.payday.value.amount).toBe("2100");
		expect(ctrl.saving.value).toBe(false);
		fail = false;
		expect(await ctrl.addPayday()).toBe(true);
		expect(sent).toBe(2);
		const snapshot = await mock.recurringSnapshot();
		expect(snapshot.items.filter((i) => i.name === "Gomez paycheck")).toHaveLength(1);
	});

	it("a second paycheck for the same person on the same days is refused in words", async () => {
		const { ctrl } = await ready();
		ctrl.go("paydays");
		ctrl.setPayday("next", "2026-12-11");
		ctrl.setPayday("amount", "2100");
		expect(await ctrl.addPayday()).toBe(true);
		ctrl.setPayday("next", "2026-12-11");
		ctrl.setPayday("amount", "2100");
		expect(await ctrl.addPayday()).toBe(false);
		expect(ctrl.paydayErrors.value.who).toBeDefined();
	});
});

describe("envelopes", () => {
	it("saves the weekly amounts that changed through the weekly write, and skips blanks", async () => {
		const { ctrl } = await ready();
		ctrl.go("envelopes");
		expect(ctrl.weeklyRows().map((r) => [r.id, r.cents])).toEqual([
			["groceries", null],
			["shopping", null],
			["eatingout", null],
		]);
		ctrl.setWeekly("groceries", "225");
		ctrl.setWeekly("shopping", "90.00");
		expect(await ctrl.saveWeekly()).toBe(true);
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.weeklySavedTitle });
		expect(ctrl.weeklyRows().map((r) => r.cents)).toEqual([22_500, 9_000, null]);
		expect(stateOf(ctrl, "envelopes")).toBe("todo");
		ctrl.setWeekly("eatingout", "75");
		expect(await ctrl.saveWeekly()).toBe(true);
		expect(ctrl.weeklyErrors.value).toEqual({});
		// What was saved reads as the household holds it now.
		expect(ctrl.weekly.value["groceries"]).toBe("225.00");
		expect(stateOf(ctrl, "envelopes")).toBe("done");
	});

	it("says when there is nothing new to save", async () => {
		const { ctrl } = await ready();
		ctrl.go("envelopes");
		expect(await ctrl.saveWeekly()).toBe(true);
		expect(ctrl.notice.value).toMatchObject({ kind: "info", title: W.nothingToSave });
	});

	it("puts a weekly mistake on its envelope", async () => {
		const { ctrl } = await ready();
		ctrl.go("envelopes");
		ctrl.setWeekly("shopping", "abc");
		expect(await ctrl.saveWeekly()).toBe(false);
		expect(Object.keys(ctrl.weeklyErrors.value)).toEqual(["shopping"]);
		expect(ctrl.focus.value.id).toBe("field:weekly-shopping");
		ctrl.setWeekly("shopping", "5");
		expect(ctrl.weeklyErrors.value).toEqual({});
	});

	it("adds an envelope of the household's own from an idea, private when asked", async () => {
		const { ctrl, mock } = await ready();
		ctrl.go("envelopes");
		ctrl.useStarter("Summer trip");
		expect(ctrl.envelope.value).toMatchObject({ name: "Summer trip", total: "", last: "2027-12-03" });
		expect(ctrl.focus.value.id).toBe("field:env-total");
		expect(await ctrl.addEnvelope()).toBe(false);
		expect(Object.keys(ctrl.envelopeErrors.value)).toEqual(["total"]);
		ctrl.setEnvelope("total", "500");
		ctrl.setEnvelope("private", true);
		expect(await ctrl.addEnvelope()).toBe(true);
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.customAddedTitle });
		expect(ctrl.envelope.value).toMatchObject({ name: "", total: "" });
		const snapshot = await mock.envelopesEditorSnapshot();
		expect(snapshot.envelopes.find((e) => e.name === "Summer trip")).toMatchObject({ private: true });
	});

	it("ignores an idea that isn't one", async () => {
		const { ctrl } = await ready();
		const before = ctrl.envelope.value;
		ctrl.useStarter("Not an idea");
		expect(ctrl.envelope.value).toBe(before);
	});

	it("refuses a name whose tag is taken, on the name", async () => {
		const { ctrl } = await ready(mockOptionsFromSearch("?setup=done&as=admin", true));
		ctrl.go("envelopes");
		ctrl.setEnvelope("name", "Groceries");
		ctrl.setEnvelope("total", "50");
		expect(await ctrl.addEnvelope()).toBe(false);
		expect(ctrl.envelopeErrors.value.name).toBeDefined();
	});
});

describe("settings", () => {
	it("starts every field on what the household holds now", async () => {
		const { ctrl } = await ready(mockOptionsFromSearch("?setup=done&as=admin", true));
		expect(ctrl.settingsText.value["cushion"]).toBe("500.00");
		expect(ctrl.phone.value).toBe("");
	});

	it("saves the three the app needs, each from today, and then the step is done", async () => {
		const { ctrl } = await ready();
		ctrl.go("settings");
		ctrl.setSetting("time_zone", "America/Chicago");
		ctrl.setSetting("cushion", "500");
		ctrl.setSetting("escrow", "1500");
		expect(await ctrl.saveSettings()).toBe(true);
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.settingsSavedTitle });
		expect(stateOf(ctrl, "settings")).toBe("done");
		expect(ctrl.settingsErrors.value).toEqual({});
	});

	it("saves what is valid and shows what is not, on its own field", async () => {
		const { ctrl } = await ready();
		ctrl.go("settings");
		ctrl.setSetting("time_zone", "Mars/Base");
		ctrl.setSetting("cushion", "500");
		expect(await ctrl.saveSettings()).toBe(false);
		expect(Object.keys(ctrl.settingsErrors.value)).toEqual(["time_zone"]);
		expect(ctrl.focus.value.id).toBe("field:set-time_zone");
		expect(ctrl.notice.value).toBeUndefined();
	});

	it("saves the phone number without keeping it, and never shows it back", async () => {
		const { ctrl, source } = await ready();
		ctrl.setPhone(PHONE);
		expect(await ctrl.savePhone()).toBe(true);
		expect(ctrl.phone.value).toBe("");
		const settings = await source.settingsSnapshot();
		expect(JSON.stringify(settings)).not.toContain(PHONE);
	});

	it("says a phone number that isn't one", async () => {
		const { ctrl } = await ready();
		ctrl.setPhone("12");
		expect(await ctrl.savePhone()).toBe(false);
		expect(ctrl.phoneErrors.value["admin_phone"]).toBeDefined();
		ctrl.setPhone("1234567");
		expect(ctrl.phoneErrors.value).toEqual({});
	});
});

describe("a save that stops part-way", () => {
	it("settings: a lost connection after one key saved reads the household again and says some were saved", async () => {
		let calls = 0;
		const { ctrl } = await ready(EMPTY, (s) => ({
			...s,
			saveSetting: (key, body) => {
				calls += 1;
				return calls === 2 ? Promise.reject(new Error("offline")) : s.saveSetting(key, body);
			},
		}));
		ctrl.go("settings");
		ctrl.setSetting("time_zone", "America/Chicago");
		ctrl.setSetting("cushion", "500");
		expect(await ctrl.saveSettings()).toBe(false);
		// The first key is on the page as saved, not as it was before the press.
		expect(ctrl.facts()?.settingsSet).toContain("time_zone");
		expect(ctrl.facts()?.settingsSet).not.toContain("cushion");
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", title: W.partialTitle });
		expect(ctrl.notice.value?.lines).toEqual([W.unreachable]);
		expect(ctrl.saving.value).toBe(false);
		expect(ctrl.focus.value.id).toBe("status");
	});

	it("settings: a lost connection stops the rest, and the retry sends the key that failed again", async () => {
		let calls = 0;
		const { ctrl } = await ready(EMPTY, (s) => ({
			...s,
			saveSetting: (key, body) => {
				calls += 1;
				return calls === 2 ? Promise.reject(new Error("offline")) : s.saveSetting(key, body);
			},
		}));
		ctrl.go("settings");
		ctrl.setSetting("time_zone", "America/Chicago");
		ctrl.setSetting("cushion", "500");
		ctrl.setSetting("escrow", "1500");
		expect(await ctrl.saveSettings()).toBe(false);
		// The first was sent, the second failed, the third was not tried.
		expect(calls).toBe(2);
		expect(await ctrl.saveSettings()).toBe(true);
		expect(calls).toBe(4);
		expect(ctrl.facts()?.settingsSet).toEqual(expect.arrayContaining(["time_zone", "cushion", "escrow"]));
	});

	it("settings: an answer the page can't use says some were saved after an earlier save, and nothing was saved before one", async () => {
		const answer = { kind: "unknown", message: "Not a setting this page changes." } as const;
		let calls = 0;
		const later = await ready(EMPTY, (s) => ({
			...s,
			saveSetting: (key, body) => {
				calls += 1;
				return calls === 2 ? Promise.resolve(answer) : s.saveSetting(key, body);
			},
		}));
		later.ctrl.go("settings");
		later.ctrl.setSetting("time_zone", "America/Chicago");
		later.ctrl.setSetting("cushion", "500");
		expect(await later.ctrl.saveSettings()).toBe(false);
		expect(later.ctrl.notice.value).toMatchObject({ title: W.partialTitle, lines: [answer.message] });
		const first = await ready(EMPTY, (s) => ({ ...s, saveSetting: () => Promise.resolve(answer) }));
		first.ctrl.go("settings");
		first.ctrl.setSetting("cushion", "500");
		expect(await first.ctrl.saveSettings()).toBe(false);
		expect(first.ctrl.notice.value).toMatchObject({ title: W.problemTitle, lines: [answer.message] });
		const confirm = await ready(EMPTY, (s) => ({
			...s,
			saveSetting: () => Promise.resolve({ kind: "confirm", confirm: { title: "Sure?", lines: [] } }),
		}));
		confirm.ctrl.go("settings");
		confirm.ctrl.setSetting("cushion", "500");
		expect(await confirm.ctrl.saveSettings()).toBe(false);
		expect(confirm.ctrl.notice.value).toMatchObject({ title: W.problemTitle, lines: [W.problemTitle] });
	});

	it("settings: a key that was not saved with nothing saved before it still says nothing was saved", async () => {
		const { ctrl } = await ready(EMPTY, (s) => ({
			...s,
			saveSetting: () => Promise.reject(new Error("offline")),
		}));
		ctrl.go("settings");
		ctrl.setSetting("time_zone", "America/Chicago");
		expect(await ctrl.saveSettings()).toBe(false);
		expect(ctrl.notice.value).toMatchObject({
			kind: "problem",
			title: W.problemTitle,
			lines: [W.unreachable],
		});
	});

	it("settings: a stale answer after an earlier save says some were saved, and carries on to the rest", async () => {
		let calls = 0;
		const { ctrl } = await ready(EMPTY, (s) => ({
			...s,
			saveSetting: (key, body) => {
				calls += 1;
				return calls === 2
					? Promise.resolve({ kind: "stale", message: "Someone changed that setting." })
					: s.saveSetting(key, body);
			},
		}));
		ctrl.go("settings");
		ctrl.setSetting("time_zone", "America/Chicago");
		ctrl.setSetting("cushion", "500");
		ctrl.setSetting("escrow", "1500");
		expect(await ctrl.saveSettings()).toBe(false);
		expect(calls).toBe(3);
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", title: W.staleTitle });
		expect(ctrl.facts()?.settingsSet).toEqual(expect.arrayContaining(["time_zone", "escrow"]));
	});

	it("settings: a refused key after an earlier save says some changes were saved", async () => {
		const { ctrl } = await ready(EMPTY, (s) => ({
			...s,
			saveSetting: (key, body) =>
				key === "cushion"
					? Promise.resolve({ kind: "refused", errors: { value: "Too big." }, first: "value" })
					: s.saveSetting(key, body),
		}));
		ctrl.go("settings");
		ctrl.setSetting("time_zone", "America/Chicago");
		ctrl.setSetting("cushion", "500");
		expect(await ctrl.saveSettings()).toBe(false);
		expect(ctrl.settingsErrors.value).toEqual({ cushion: "Too big." });
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", title: W.partialTitle, lines: [W.someSaved] });
	});

	it("settings: a refusal with nothing saved before it keeps the plain title", async () => {
		const { ctrl } = await ready(EMPTY, (s) => ({
			...s,
			saveSetting: () => Promise.resolve({ kind: "refused", errors: { value: "Too big." }, first: "value" }),
		}));
		ctrl.go("settings");
		ctrl.setSetting("cushion", "500");
		expect(await ctrl.saveSettings()).toBe(false);
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", title: W.problemTitle, lines: [] });
	});

	it("weekly: a lost connection after one amount saved shows it as saved, keeps the other typed, and says some were saved", async () => {
		let calls = 0;
		const { ctrl } = await ready(EMPTY, (s) => ({
			...s,
			saveWeeklyAmount: (id, body) => {
				calls += 1;
				return calls === 2 ? Promise.reject(new Error("offline")) : s.saveWeeklyAmount(id, body);
			},
		}));
		ctrl.go("envelopes");
		ctrl.setWeekly("groceries", "225");
		ctrl.setWeekly("shopping", "90");
		expect(await ctrl.saveWeekly()).toBe(false);
		expect(ctrl.weeklyRows().map((r) => r.cents)).toEqual([22_500, null, null]);
		// The saved one reads as the household holds it, the unsaved one stays as typed.
		expect(ctrl.weekly.value["groceries"]).toBe("225.00");
		expect(ctrl.weekly.value["shopping"]).toBe("90");
		expect(ctrl.weeklyErrors.value).toEqual({ shopping: W.unreachable });
		expect(ctrl.notice.value).toMatchObject({
			kind: "problem",
			title: W.partialTitle,
			lines: [W.weeklySaved(["Groceries"]), W.someSaved],
		});
		expect(ctrl.focus.value.id).toBe("field:weekly-shopping");
		// A retry sends only what is not saved yet.
		calls = 5;
		expect(await ctrl.saveWeekly()).toBe(true);
		expect(ctrl.weeklyRows().map((r) => r.cents)).toEqual([22_500, 9_000, null]);
	});

	it("weekly: a lost connection on the first amount still says nothing was saved", async () => {
		const { ctrl } = await ready(EMPTY, (s) => ({
			...s,
			saveWeeklyAmount: () => Promise.reject(new Error("offline")),
		}));
		ctrl.go("envelopes");
		ctrl.setWeekly("groceries", "225");
		expect(await ctrl.saveWeekly()).toBe(false);
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", title: W.problemTitle, lines: [] });
		expect(ctrl.weeklyErrors.value).toEqual({ groceries: W.unreachable });
	});

	it("weekly: the saved ones are matched by id, so two envelopes with one name are not mixed up", async () => {
		const { ctrl } = await ready(EMPTY, (s) => ({
			...s,
			envelopesEditorSnapshot: async () => {
				const snapshot = await s.envelopesEditorSnapshot();
				return {
					...snapshot,
					envelopes: snapshot.envelopes.map((e) => (e.id === "shopping" ? { ...e, name: "Groceries" } : e)),
				};
			},
			saveWeeklyAmount: (id, body) =>
				id === "shopping"
					? Promise.resolve({ kind: "refused", errors: { amount: "Not that much." }, first: "amount" })
					: s.saveWeeklyAmount(id, body),
		}));
		ctrl.go("envelopes");
		ctrl.setWeekly("groceries", "225");
		ctrl.setWeekly("shopping", "90");
		expect(await ctrl.saveWeekly()).toBe(false);
		expect(ctrl.weekly.value["groceries"]).toBe("225.00");
		// What was refused stays as typed: it was not saved, whatever its name.
		expect(ctrl.weekly.value["shopping"]).toBe("90");
		expect(ctrl.weeklyErrors.value).toEqual({ shopping: "Not that much." });
	});
});

describe("when the wizard is done", () => {
	it("a new database finishes the five steps but is not set up while other required settings have no value", async () => {
		const { ctrl } = await ready();
		ctrl.go("paydays");
		ctrl.setPayday("next", "2026-12-11");
		ctrl.setPayday("amount", "2100");
		await ctrl.addPayday();
		ctrl.go("envelopes");
		ctrl.setWeekly("groceries", "225");
		ctrl.setWeekly("shopping", "90");
		ctrl.setWeekly("eatingout", "75");
		await ctrl.saveWeekly();
		ctrl.go("settings");
		ctrl.setSetting("time_zone", "America/Chicago");
		ctrl.setSetting("cushion", "500");
		ctrl.setSetting("escrow", "1500");
		await ctrl.saveSettings();
		ctrl.bank.setToken("aGVsbG8gd29ybGQgdG9rZW4gaGVyZQ");
		await ctrl.bank.connect();
		const progress = ctrl.progress();
		expect(progress?.words).toBe("5 of 5 steps are done.");
		expect(progress?.tasksDone).toBe(true);
		expect(progress?.otherMissing).toBeGreaterThan(0);
		expect(progress?.complete).toBe(false);
		expect(progress?.steps.at(-1)?.state).toBe("todo");
	});
});

describe("not twice at once", () => {
	it("ignores a second press while a save is on its way", async () => {
		let sent = 0;
		const { ctrl } = await ready(EMPTY, (s) => ({
			...s,
			saveEnvelope: (body) => {
				sent += 1;
				return s.saveEnvelope(body);
			},
		}));
		ctrl.go("envelopes");
		ctrl.setEnvelope("name", "Car repairs");
		ctrl.setEnvelope("total", "300");
		const first = ctrl.addEnvelope();
		const second = ctrl.addEnvelope();
		await Promise.all([first, second]);
		expect(sent).toBe(1);
		expect(ctrl.saving.value).toBe(false);
	});

	it("won't change step while a save is on its way", async () => {
		const { ctrl } = await ready();
		ctrl.go("settings");
		ctrl.setSetting("cushion", "500");
		const saving = ctrl.saveSettings();
		ctrl.go("done");
		expect(ctrl.step.value).toBe("settings");
		await saving;
	});
});
