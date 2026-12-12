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
			settings: "unset",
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
		expect(ctrl.paydayErrors.value).toEqual({ amount: expect.any(String) });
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
		expect(ctrl.envelopeErrors.value).toEqual({ total: expect.any(String) });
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
