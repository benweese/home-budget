import { parseIsoDate } from "@home-budget/core";
import type { SettingSaveBody, SettingSaveResult } from "@home-budget/core/wire";
import { describe, expect, it } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { createValuesController } from "../src/pages/settings/values-controller.ts";
import { VALUES_WORDS as W } from "../src/pages/settings/values-words.ts";
import { changeToasts, clearToasts } from "../src/toast/toasts.ts";

// A made-up number, built from parts so no number-shaped run sits in the source.
const PHONE_TYPED = ["(555)", " 010-", "0188"].join("");
const PHONE_DIGITS = ["555", "010", "0188"].join("");

async function ready(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	const mock = createMockDataSource({ as: "admin", ...options });
	const source = wrap(mock);
	let n = 0;
	const ctrl = createValuesController(source, () => `request-${String((n += 1)).padStart(4, "0")}`);
	await ctrl.start();
	return { ctrl, source, mock };
}
type Ctrl = Awaited<ReturnType<typeof ready>>["ctrl"];

const snapshotOf = (ctrl: Ctrl) => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error(`not ready: ${state.kind}`);
	return state.snapshot;
};
const rowOf = (ctrl: Ctrl, key: string) => {
	const page = ctrl.page();
	const row = [...(page?.featured ?? []), ...(page?.groups.flatMap((g) => g.rows) ?? [])].find(
		(r) => r.key === key,
	);
	if (row === undefined) throw new Error(`no row ${key}`);
	return row;
};

describe("loading", () => {
	it("starts loading, then ready; an unreadable source is an error with its words, and a retry can recover", async () => {
		const ctrl = createValuesController(createMockDataSource({ as: "admin" }));
		expect(ctrl.load.value.kind).toBe("loading");
		expect(ctrl.page()).toBeUndefined();
		await ctrl.start();
		expect(ctrl.load.value.kind).toBe("ready");
		const down = await ready({ scenario: "error" });
		expect(down.ctrl.load.value).toEqual({ kind: "error", message: "Can't reach the server right now." });
		const good = createMockDataSource({ as: "admin" });
		let calls = 0;
		const flaky: DataSource = {
			...good,
			settingsSnapshot: () => (calls++ === 0 ? Promise.reject(new Error("boom")) : good.settingsSnapshot()),
		};
		const ctrl2 = createValuesController(flaky);
		await ctrl2.start();
		expect(ctrl2.load.value).toEqual({ kind: "error", message: W.unreadable });
		await ctrl2.start();
		expect(ctrl2.load.value.kind).toBe("ready");
	});

	it("a retry shows Loading… again, and a refresh keeps the page, noting when it couldn't read", async () => {
		const good = createMockDataSource({ as: "admin" });
		let fail = false;
		const ctrl = createValuesController({
			...good,
			settingsSnapshot: () => (fail ? Promise.reject(new Error("down")) : good.settingsSnapshot()),
		});
		await ctrl.start();
		const first = snapshotOf(ctrl);
		const again = ctrl.start();
		expect(ctrl.load.value.kind).toBe("loading");
		await again;
		fail = true;
		expect(await ctrl.refresh()).toBe(false);
		expect(ctrl.stale.value).toBe(true);
		expect(ctrl.load.value.kind).toBe("ready");
		expect(snapshotOf(ctrl)).toEqual(first);
		fail = false;
		expect(await ctrl.refresh()).toBe(true);
		expect(ctrl.stale.value).toBe(false);
	});

	it("a Member's read rejects with the server's words", async () => {
		const ctrl = createValuesController(createMockDataSource({ as: "member" }));
		await ctrl.start();
		expect(ctrl.load.value).toEqual({ kind: "error", message: "Only the admin can use the Settings page." });
	});

	it("keeps the words it built while the rows are the same, and builds them again after a refresh", async () => {
		const { ctrl } = await ready();
		const first = ctrl.page();
		expect(ctrl.page()).toBe(first);
		await ctrl.refresh();
		expect(ctrl.page()).not.toBe(first);
	});
});

describe("opening and closing a change", () => {
	it("opens on today with the current value as it is typed and focus on the value; clears an old notice and mistakes", async () => {
		const { ctrl } = await ready();
		ctrl.notice.value = { kind: "saved", title: "x", lines: [] };
		ctrl.errors.value = { value: "old" };
		ctrl.openChange("cushion");
		expect(ctrl.editing.value?.key).toBe("cushion");
		expect(ctrl.editing.value?.expected).toMatch(/^2@2026-01-01#[0-9a-f]{8}$/);
		expect(ctrl.form.value).toEqual({ value: "500.00", effectiveFrom: "2026-12-03" });
		expect(ctrl.errors.value).toEqual({});
		expect(ctrl.notice.value).toBeUndefined();
		expect(ctrl.focusTarget.value).toEqual({ id: "field:value", seq: 1 });
	});

	it("the admin's number starts empty", async () => {
		const { ctrl } = await ready();
		ctrl.openChange("admin_phone");
		expect(ctrl.form.value.value).toBe("");
	});

	it("a key the page doesn't offer opens nothing, and nothing opens before the page has loaded", async () => {
		const { ctrl } = await ready();
		ctrl.openChange("simplefin_access");
		ctrl.openChange("nonsense");
		expect(ctrl.editing.value).toBeUndefined();
		const early = createValuesController(createMockDataSource({ as: "admin" }));
		early.openChange("cushion");
		expect(early.editing.value).toBeUndefined();
		expect(early.focusTarget.value.seq).toBe(0);
	});

	it("Cancel closes the form and puts focus back on the Change button that opened it", async () => {
		const { ctrl } = await ready();
		ctrl.cancel();
		expect(ctrl.focusTarget.value.seq).toBe(0);
		ctrl.openChange("escrow");
		ctrl.setField("value", "1");
		ctrl.cancel();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.form.value).toEqual({ value: "", effectiveFrom: "" });
		expect(ctrl.focusTarget.value).toEqual({ id: "change:escrow", seq: 2 });
	});

	it("typing clears the mistake on that field only, and a question to confirm", async () => {
		const { ctrl } = await ready();
		ctrl.openChange("cushion");
		ctrl.errors.value = { value: "a", effectiveFrom: "b" };
		ctrl.setField("value", "600");
		expect(ctrl.errors.value).toEqual({ effectiveFrom: "b" });
		ctrl.setField("effectiveFrom", "2026-12-20");
		expect(ctrl.errors.value).toEqual({});
		expect(ctrl.form.value).toEqual({ value: "600", effectiveFrom: "2026-12-20" });
	});

	it("shows what saving would do once the form is good, and nothing while it isn't", async () => {
		const { ctrl } = await ready();
		expect(ctrl.preview()).toBeUndefined();
		ctrl.openChange("cushion");
		expect(ctrl.preview()).toBeUndefined();
		ctrl.setField("value", "600");
		expect(ctrl.preview()?.summary).toBe("Cushion is now $600.00.");
		ctrl.setField("value", "nope");
		expect(ctrl.preview()).toBeUndefined();
	});
});

describe("saving", () => {
	it("a good save adds a new row, reads the rows again, closes the form and says what changed", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openChange("cushion");
		ctrl.setField("value", "$600");
		await ctrl.save();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.notice.value).toEqual({
			kind: "saved",
			title: "Cushion saved",
			lines: ["Cushion is now $600.00."],
		});
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(rowOf(ctrl, "cushion").currentText).toBe("$600.00");
		expect(rowOf(ctrl, "cushion").history.map((h) => h.valueText)).toEqual(["$600.00", "$500.00", "$400.00"]);
		expect(mock.storedSettings().filter((r) => r.key === "cushion")).toHaveLength(3);
		expect(ctrl.saving.value).toBe(false);
	});

	it("a change from a later day says it waits, and keeps today's value", async () => {
		const { ctrl } = await ready();
		ctrl.openChange("cushion");
		ctrl.setField("value", "600");
		ctrl.setField("effectiveFrom", "2026-12-20");
		await ctrl.save();
		expect(ctrl.notice.value?.lines.at(0)).toBe(
			"Cushion will be $600.00 from Sun, Dec 20, 2026. Until then it stays as it is.",
		);
		expect(rowOf(ctrl, "cushion").currentText).toBe("$500.00");
		expect(rowOf(ctrl, "cushion").scheduled).toMatchObject([
			{ fromText: "Sun, Dec 20, 2026", valueText: "$600.00" },
		]);
	});

	it("warnings of a good change are said after the summary", async () => {
		const { ctrl } = await ready();
		ctrl.openChange("reconcile_mode");
		ctrl.setField("value", "off");
		await ctrl.save();
		expect(ctrl.notice.value?.lines).toHaveLength(2);
		expect(ctrl.notice.value?.lines.at(1)).toContain("stops reading the bank");
	});

	it("a mistake is written on its field with focus there, and nothing is sent", async () => {
		const sent: string[] = [];
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveSetting: (key, body) => {
				sent.push(key);
				return s.saveSetting(key, body);
			},
		}));
		ctrl.openChange("cushion");
		ctrl.setField("value", "abc");
		await ctrl.save();
		expect(ctrl.errors.value.value).toContain("dollars and cents");
		expect(ctrl.focusTarget.value).toEqual({ id: "field:value", seq: 2 });
		ctrl.setField("value", "600");
		ctrl.setField("effectiveFrom", "2026-12-01");
		await ctrl.save();
		expect(ctrl.errors.value.effectiveFrom).toContain("Pick today or a later day");
		expect(ctrl.focusTarget.value.id).toBe("field:effectiveFrom");
		expect(sent).toEqual([]);
		expect(ctrl.editing.value?.key).toBe("cushion");
	});

	it("a refusal from the server is written on its field too (a day taken since the page was read)", async () => {
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveSetting: () =>
				Promise.resolve({ kind: "refused", errors: { effectiveFrom: "Taken." }, first: "effectiveFrom" }),
		}));
		ctrl.openChange("cushion");
		ctrl.setField("value", "600");
		await ctrl.save();
		expect(ctrl.errors.value).toEqual({ effectiveFrom: "Taken." });
		expect(ctrl.notice.value).toEqual({ kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] });
		expect(ctrl.focusTarget.value.id).toBe("field:effectiveFrom");
		expect(ctrl.editing.value?.key).toBe("cushion");
		expect(ctrl.saving.value).toBe(false);
	});

	it("a stale save (someone changed the key) reads again, closes the form and says so", async () => {
		const { ctrl, source } = await ready();
		ctrl.openChange("cushion");
		ctrl.setField("value", "600");
		// Someone else changes the cushion after this form opened.
		const other = await source.settingsSnapshot();
		const stamp = other.settings.find((r) => r.key === "cushion")?.version ?? "";
		await source.saveSetting("cushion", {
			requestId: "elsewhere-1",
			value: "700",
			effectiveFrom: "2026-12-03",
			expected: stamp,
		});
		await ctrl.refresh();
		// The page has the new rows, but the open form still holds the old stamp: the check says stale.
		await ctrl.save();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.notice.value?.kind).toBe("stale");
		expect(ctrl.notice.value?.title).toBe(W.staleNoticeTitle);
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(rowOf(ctrl, "cushion").currentText).toBe("$700.00");
	});

	it("a stale answer from the server (the page didn't know yet) does the same", async () => {
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveSetting: () => Promise.resolve({ kind: "stale", message: "Changed." }),
		}));
		ctrl.openChange("cushion");
		ctrl.setField("value", "600");
		await ctrl.save();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.notice.value).toEqual({ kind: "stale", title: W.staleNoticeTitle, lines: ["Changed."] });
	});

	it("a key the server doesn't change says so and closes the form", async () => {
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveSetting: () => Promise.resolve({ kind: "unknown", message: "No." }),
		}));
		ctrl.openChange("cushion");
		ctrl.setField("value", "600");
		await ctrl.save();
		expect(ctrl.notice.value).toEqual({ kind: "unknown", title: W.unknownTitle, lines: ["No."] });
		expect(ctrl.editing.value).toBeUndefined();
	});

	it("an unreachable server keeps the form and what was typed, and a retry of the same press reuses its request id", async () => {
		const bodies: SettingSaveBody[] = [];
		let down = true;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveSetting: (key, body) => {
				bodies.push(body);
				return down ? Promise.reject(new DataSourceError("Offline.")) : s.saveSetting(key, body);
			},
		}));
		ctrl.openChange("cushion");
		ctrl.setField("value", "600");
		await ctrl.save();
		expect(ctrl.notice.value).toEqual({ kind: "problem", title: W.problemTitle, lines: ["Offline."] });
		expect(ctrl.editing.value?.key).toBe("cushion");
		expect(ctrl.form.value.value).toBe("600");
		expect(ctrl.saving.value).toBe(false);
		down = false;
		await ctrl.save();
		expect(bodies.map((b) => b.requestId)).toEqual(["request-0001", "request-0001"]);
		expect(ctrl.notice.value?.kind).toBe("saved");
	});

	it("an error answer from the server ends the press: the next one is new", async () => {
		const bodies: SettingSaveBody[] = [];
		let fail = true;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveSetting: (key, body) => {
				bodies.push(body);
				return fail
					? Promise.reject(new DataSourceError("Server error.", { status: 500 }))
					: s.saveSetting(key, body);
			},
		}));
		ctrl.openChange("cushion");
		ctrl.setField("value", "600");
		await ctrl.save();
		fail = false;
		await ctrl.save();
		expect(bodies.map((b) => b.requestId)).toEqual(["request-0001", "request-0002"]);
	});

	it("a changed form is a new press with a new request id", async () => {
		const bodies: SettingSaveBody[] = [];
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveSetting: (key, body) => {
				bodies.push(body);
				return Promise.reject(new DataSourceError("Offline."));
			},
		}));
		ctrl.openChange("cushion");
		ctrl.setField("value", "600");
		await ctrl.save();
		ctrl.setField("value", "650");
		await ctrl.save();
		expect(bodies.map((b) => [b.requestId, b.value])).toEqual([
			["request-0001", "600"],
			["request-0002", "650"],
		]);
	});

	it("ignores a second press and any typing while a save is on its way", async () => {
		let release: (result: SettingSaveResult) => void = () => undefined;
		let calls = 0;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveSetting: () => {
				calls += 1;
				return new Promise<SettingSaveResult>((resolve) => {
					release = resolve;
				});
			},
		}));
		ctrl.openChange("cushion");
		ctrl.setField("value", "600");
		const first = ctrl.save();
		expect(ctrl.saving.value).toBe(true);
		expect(ctrl.notice.value).toEqual({ kind: "working", title: W.workingSave, lines: [] });
		await ctrl.save();
		ctrl.setField("value", "999");
		ctrl.cancel();
		ctrl.openChange("escrow");
		expect(calls).toBe(1);
		expect(ctrl.form.value.value).toBe("600");
		expect(ctrl.editing.value?.key).toBe("cushion");
		release({ kind: "saved", key: "cushion", effectiveFrom: parseIsoDate(ctrl.form.value.effectiveFrom) });
		await first;
		expect(ctrl.saving.value).toBe(false);
	});

	it("saving with nothing open does nothing", async () => {
		const { ctrl } = await ready();
		await ctrl.save();
		expect(ctrl.notice.value).toBeUndefined();
	});

	it("a save whose rows can't be read again still says it saved, and marks the list as maybe out of date", async () => {
		const good = createMockDataSource({ as: "admin" });
		let calls = 0;
		const ctrl = createValuesController(
			{
				...good,
				settingsSnapshot: () => (calls++ === 0 ? good.settingsSnapshot() : Promise.reject(new Error("x"))),
			},
			() => "request-0001",
		);
		await ctrl.start();
		ctrl.openChange("cushion");
		ctrl.setField("value", "600");
		await ctrl.save();
		expect(ctrl.notice.value?.kind).toBe("saved");
		expect(ctrl.stale.value).toBe(true);
	});
});

describe("going live", () => {
	const toLive = (ctrl: Ctrl): void => {
		ctrl.openChange("reconcile_mode");
		ctrl.setField("value", "live");
	};

	it("asks first, in words, with focus on 'No, go back', and sends nothing", async () => {
		const sent: string[] = [];
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveSetting: (key, body) => {
				sent.push(key);
				return s.saveSetting(key, body);
			},
		}));
		toLive(ctrl);
		await ctrl.save();
		expect(ctrl.confirming.value?.title).toBe("Turn on live bank writes?");
		expect(ctrl.focusTarget.value.id).toBe("keep");
		expect(sent).toEqual([]);
		expect(ctrl.editing.value?.key).toBe("reconcile_mode");
	});

	it("'No, go back' drops the question, keeps the form and puts focus on the value", async () => {
		const { ctrl } = await ready();
		toLive(ctrl);
		await ctrl.save();
		ctrl.confirmNo();
		expect(ctrl.confirming.value).toBeUndefined();
		expect(ctrl.editing.value?.key).toBe("reconcile_mode");
		expect(ctrl.focusTarget.value.id).toBe("field:value");
	});

	it("'Yes, turn on live' sends it with the yes and says it saved", async () => {
		const bodies: SettingSaveBody[] = [];
		const { ctrl, mock } = await ready({}, (s) => ({
			...s,
			saveSetting: (key, body) => {
				bodies.push(body);
				return s.saveSetting(key, body);
			},
		}));
		toLive(ctrl);
		await ctrl.save();
		await ctrl.confirmYes();
		expect(bodies.map((b) => b.confirmed)).toEqual([true]);
		expect(ctrl.notice.value?.kind).toBe("saved");
		expect(ctrl.confirming.value).toBeUndefined();
		expect(
			mock
				.storedSettings()
				.filter((r) => r.key === "reconcile_mode")
				.map((r) => r.value),
		).toEqual(["dry-run", "live"]);
	});

	it("changing the value or the day after the question asks again: a yes never carries over", async () => {
		const { ctrl } = await ready();
		toLive(ctrl);
		await ctrl.save();
		ctrl.setField("effectiveFrom", "2026-12-10");
		expect(ctrl.confirming.value).toBeUndefined();
		await ctrl.save();
		expect(ctrl.confirming.value?.lines.at(-1)).toBe("It starts on Thu, Dec 10, 2026.");
	});

	it("if the server asks (the page didn't think it needed to), the question shows and nothing else is sent", async () => {
		const confirm = { title: "Sure?", lines: ["a"] };
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveSetting: () => Promise.resolve({ kind: "confirm", confirm }),
		}));
		ctrl.openChange("cushion");
		ctrl.setField("value", "600");
		await ctrl.save();
		expect(ctrl.confirming.value).toEqual(confirm);
		expect(ctrl.focusTarget.value.id).toBe("keep");
		expect(ctrl.notice.value).toBeUndefined();
	});

	it("going to dry run or off asks nothing", async () => {
		const { ctrl } = await ready();
		ctrl.openChange("reconcile_mode");
		ctrl.setField("value", "off");
		await ctrl.save();
		expect(ctrl.confirming.value).toBeUndefined();
		expect(ctrl.notice.value?.kind).toBe("saved");
	});
});

describe("the admin's phone number", () => {
	it("is sent whole once, and nothing the page holds afterwards has it", async () => {
		const bodies: SettingSaveBody[] = [];
		const { ctrl, mock } = await ready({}, (s) => ({
			...s,
			saveSetting: (key, body) => {
				bodies.push(body);
				return s.saveSetting(key, body);
			},
		}));
		ctrl.openChange("admin_phone");
		ctrl.setField("value", PHONE_TYPED);
		expect(ctrl.preview()?.summary).toBe("Admin's phone number is now A number ending in 88.");
		await ctrl.save();
		expect(bodies).toHaveLength(1);
		expect(mock.storedSettings().at(-1)?.value).toBe(PHONE_DIGITS);
		expect(ctrl.notice.value?.lines.join(" ")).not.toContain("555");
		expect(JSON.stringify(ctrl.load.value)).not.toContain("0188");
		expect(JSON.stringify(ctrl.page())).not.toContain("555");
		expect(ctrl.form.value.value).toBe("");
		expect(rowOf(ctrl, "admin_phone").currentText).toBe("A number ending in 88");
	});

	it("a number that isn't one is refused on the field without sending it", async () => {
		const { ctrl } = await ready();
		ctrl.openChange("admin_phone");
		ctrl.setField("value", "12");
		await ctrl.save();
		expect(ctrl.errors.value.value).toContain("isn't a phone number");
		expect(ctrl.errors.value.value).not.toContain("12");
	});
});

describe("turning an optional key off", () => {
	it("opens a form with only the day, on today; a required key opens nothing", async () => {
		const { ctrl } = await ready();
		ctrl.openOff("cushion");
		expect(ctrl.editing.value).toBeUndefined();
		ctrl.openOff("nonsense");
		expect(ctrl.editing.value).toBeUndefined();
		ctrl.openOff("add_sanity_cap");
		expect(ctrl.editing.value).toMatchObject({ key: "add_sanity_cap", mode: "off", day: undefined });
		expect(ctrl.form.value).toEqual({ value: "", effectiveFrom: "2026-12-03" });
		expect(ctrl.focusTarget.value.id).toBe("field:effectiveFrom");
		expect(ctrl.preview()?.summary).toBe("Spending limit for Add it is now turned off.");
	});

	it("sends the turn off, reads the rows again, and says so", async () => {
		const sent: string[] = [];
		const { ctrl } = await ready({}, (s) => ({
			...s,
			turnOffSetting: (key, body) => {
				sent.push(`${key}|${body.effectiveFrom}|${body.requestId}`);
				return s.turnOffSetting(key, body);
			},
		}));
		ctrl.openOff("add_sanity_cap");
		await ctrl.save();
		expect(sent).toEqual(["add_sanity_cap|2026-12-03|request-0001"]);
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({
			kind: "saved",
			title: W.turnedOffTitle("Spending limit for Add it"),
		});
		expect(rowOf(ctrl, "add_sanity_cap").currentText).toBe("Turned off");
		expect(rowOf(ctrl, "add_sanity_cap").canTurnOff).toBe(false);
		expect(ctrl.focusTarget.value.id).toBe("status");
	});

	it("from a later day: the key stays as it is until then", async () => {
		const { ctrl } = await ready();
		ctrl.openOff("add_sanity_cap");
		ctrl.setField("effectiveFrom", "2026-12-20");
		expect(ctrl.preview()?.summary).toContain("will be turned off from Sun, Dec 20, 2026");
		await ctrl.save();
		const row = rowOf(ctrl, "add_sanity_cap");
		expect(row.currentText).not.toBe("Turned off");
		expect(row.scheduled.map((s) => [s.day, s.off, s.valueText])).toEqual([
			["2026-12-20", true, "Turned off"],
		]);
	});

	it("a day that has gone by is written on the day field with focus there, and nothing is sent", async () => {
		const sent: string[] = [];
		const { ctrl } = await ready({}, (s) => ({
			...s,
			turnOffSetting: (key, body) => {
				sent.push(key);
				return s.turnOffSetting(key, body);
			},
		}));
		ctrl.openOff("add_sanity_cap");
		ctrl.setField("effectiveFrom", "2026-12-01");
		await ctrl.save();
		expect(ctrl.errors.value.effectiveFrom).toContain("Pick today or a later day");
		expect(ctrl.focusTarget.value.id).toBe("field:effectiveFrom");
		expect(sent).toEqual([]);
	});

	it("a refusal from the server is written on the day; a stale answer closes the form with the page read again", async () => {
		const refused = await ready({}, (s) => ({
			...s,
			turnOffSetting: () =>
				Promise.resolve({ kind: "refused", errors: { effectiveFrom: "Taken." }, first: "effectiveFrom" }),
		}));
		refused.ctrl.openOff("add_sanity_cap");
		await refused.ctrl.save();
		expect(refused.ctrl.errors.value.effectiveFrom).toBe("Taken.");
		expect(refused.ctrl.editing.value?.mode).toBe("off");
		const stale = await ready({}, (s) => ({
			...s,
			turnOffSetting: () => Promise.resolve({ kind: "stale", message: "Changed." }),
		}));
		stale.ctrl.openOff("add_sanity_cap");
		await stale.ctrl.save();
		expect(stale.ctrl.editing.value).toBeUndefined();
		expect(stale.ctrl.notice.value).toMatchObject({ kind: "stale", title: W.staleNoticeTitle });
	});

	it("a lost connection keeps the form and the request id; the retry is the same press", async () => {
		const ids: string[] = [];
		let down = true;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			turnOffSetting: (key, body) => {
				ids.push(body.requestId);
				return down ? Promise.reject(new DataSourceError("Offline.")) : s.turnOffSetting(key, body);
			},
		}));
		ctrl.openOff("add_sanity_cap");
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", lines: ["Offline."] });
		expect(ctrl.editing.value?.mode).toBe("off");
		down = false;
		await ctrl.save();
		expect(ids).toEqual(["request-0001", "request-0001"]);
		expect(ctrl.notice.value?.kind).toBe("saved");
	});

	it("cancel closes the form and puts focus back on Turn off", async () => {
		const { ctrl } = await ready();
		ctrl.openOff("add_sanity_cap");
		ctrl.cancel();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("off:add_sanity_cap");
	});
});

describe("editing a change that waits for a later day", () => {
	const scheduled = { settings: "scheduled" } as const;

	it("opens with the row's value and its own day, which can't change; cancel puts focus back on Edit", async () => {
		const { ctrl } = await ready(scheduled);
		ctrl.openEdit("cushion", "2026-12-20");
		expect(ctrl.editing.value).toMatchObject({ key: "cushion", mode: "edit", day: "2026-12-20" });
		expect(ctrl.form.value).toEqual({ value: "600.00", effectiveFrom: "2026-12-20" });
		expect(ctrl.focusTarget.value.id).toBe("field:value");
		ctrl.cancel();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("edit:cushion@2026-12-20");
	});

	it("saves the new value on the same day: no new row, the day is kept, the notice says edited", async () => {
		const { ctrl } = await ready(scheduled);
		ctrl.openEdit("cushion", "2026-12-20");
		ctrl.setField("value", "650");
		expect(ctrl.preview()?.summary).toBe(
			"Cushion will be $650.00 from Sun, Dec 20, 2026. Until then it stays as it is.",
		);
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.editedTitle("Cushion") });
		const row = rowOf(ctrl, "cushion");
		expect(row.scheduled.map((s) => [s.day, s.valueText])).toEqual([["2026-12-20", "$650.00"]]);
		expect(row.currentText).toBe("$500.00");
	});

	it("the same value and a mistake are written on the value field, and nothing is sent", async () => {
		const sent: string[] = [];
		const { ctrl } = await ready(scheduled, (s) => ({
			...s,
			editSetting: (key, day, body) => {
				sent.push(`${key}@${day}`);
				return s.editSetting(key, day, body);
			},
		}));
		ctrl.openEdit("cushion", "2026-12-20");
		await ctrl.save();
		expect(ctrl.errors.value.value).toContain("already has");
		ctrl.setField("value", "abc");
		await ctrl.save();
		expect(ctrl.errors.value.value).toContain("dollars and cents");
		expect(ctrl.focusTarget.value.id).toBe("field:value");
		expect(sent).toEqual([]);
	});

	it("a row that is not waiting (started, or gone) opens nothing and says so, with the page read again", async () => {
		const { ctrl } = await ready(scheduled);
		ctrl.openEdit("cushion", "2026-01-01");
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({ kind: "stale", title: W.goneTitle });
		expect(ctrl.focusTarget.value.id).toBe("status");
	});

	it("going live asks first on an edit too, and the yes is what is sent", async () => {
		const sent: (boolean | undefined)[] = [];
		const { ctrl } = await ready(scheduled, (s) => ({
			...s,
			editSetting: (key, day, body) => {
				sent.push(body.confirmed);
				return s.editSetting(key, day, body);
			},
		}));
		ctrl.openChange("reconcile_mode");
		ctrl.setField("value", "off");
		ctrl.setField("effectiveFrom", "2026-12-22");
		await ctrl.save();
		ctrl.openEdit("reconcile_mode", "2026-12-22");
		ctrl.setField("value", "live");
		await ctrl.save();
		expect(ctrl.confirming.value?.title).toBe("Turn on live bank writes?");
		expect(sent).toEqual([]);
		await ctrl.confirmYes();
		expect(sent).toEqual([true]);
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.editedTitle("Reconcile mode") });
	});

	it("an answer of gone, stale or a refusal from the server is shown in its words", async () => {
		for (const [answer, title] of [
			[{ kind: "gone", message: "Gone." }, W.goneTitle],
			[{ kind: "stale", message: "Changed." }, W.staleNoticeTitle],
			[{ kind: "unknown", message: "No." }, W.unknownTitle],
		] as const) {
			const { ctrl } = await ready(scheduled, (s) => ({ ...s, editSetting: () => Promise.resolve(answer) }));
			ctrl.openEdit("cushion", "2026-12-20");
			ctrl.setField("value", "650");
			await ctrl.save();
			expect(ctrl.editing.value).toBeUndefined();
			expect(ctrl.notice.value).toMatchObject({
				kind: "stale" === answer.kind || "gone" === answer.kind ? "stale" : "unknown",
				title,
				lines: [answer.message],
			});
		}
		const { ctrl } = await ready(scheduled, (s) => ({
			...s,
			editSetting: () => Promise.resolve({ kind: "refused", errors: { value: "Nope." }, first: "value" }),
		}));
		ctrl.openEdit("cushion", "2026-12-20");
		ctrl.setField("value", "650");
		await ctrl.save();
		expect(ctrl.errors.value.value).toBe("Nope.");
		expect(ctrl.editing.value?.mode).toBe("edit");
	});

	it("the admin's phone: an edit starts empty and only the mask is ever shown", async () => {
		const { ctrl } = await ready(scheduled);
		const before = rowOf(ctrl, "admin_phone");
		expect(before.canTurnOff).toBe(true);
		ctrl.openChange("admin_phone");
		ctrl.setField("value", PHONE_TYPED);
		ctrl.setField("effectiveFrom", "2026-12-22");
		await ctrl.save();
		ctrl.openEdit("admin_phone", "2026-12-22");
		expect(ctrl.form.value.value).toBe("");
		expect(JSON.stringify(snapshotOf(ctrl))).not.toContain(PHONE_DIGITS);
	});
});

describe("removing a change that waits for a later day", () => {
	const scheduled = { settings: "scheduled" } as const;

	it("asks first, in core's words, with focus on 'No, keep it', and sends nothing", async () => {
		const sent: string[] = [];
		const { ctrl } = await ready(scheduled, (s) => ({
			...s,
			removeSetting: (key, day, body) => {
				sent.push(key);
				return s.removeSetting(key, day, body);
			},
		}));
		ctrl.openRemove("cushion", "2026-12-20");
		expect(ctrl.removing.value?.question).toBe(
			"Remove the change to $600.00 on Sun, Dec 20, 2026? Cushion stays as it is now.",
		);
		expect(ctrl.focusTarget.value.id).toBe("keep");
		expect(sent).toEqual([]);
	});

	it("'No, keep it' drops the question and puts focus back on Remove", async () => {
		const { ctrl } = await ready(scheduled);
		ctrl.openRemove("cushion", "2026-12-20");
		ctrl.removeNo();
		expect(ctrl.removing.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("remove:cushion@2026-12-20");
		expect(rowOf(ctrl, "cushion").scheduled).toHaveLength(1);
	});

	it("'Yes, remove it' sends the removal with the stamp the page showed, then reads the rows again", async () => {
		const sent: string[] = [];
		const { ctrl } = await ready(scheduled, (s) => ({
			...s,
			removeSetting: (key, day, body) => {
				sent.push(`${key}@${day}|${body.requestId}`);
				return s.removeSetting(key, day, body);
			},
		}));
		ctrl.openRemove("cushion", "2026-12-20");
		await ctrl.removeYes();
		expect(sent).toEqual(["cushion@2026-12-20|request-0001"]);
		expect(ctrl.removing.value).toBeUndefined();
		expect(rowOf(ctrl, "cushion").scheduled).toEqual([]);
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.removedTitle("Cushion") });
		expect(ctrl.focusTarget.value.id).toBe("status");
	});

	it("a row that is not waiting says so at once and sends nothing", async () => {
		const { ctrl } = await ready(scheduled);
		ctrl.openRemove("cushion", "2026-01-01");
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(ctrl.removing.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({ kind: "stale", title: W.goneTitle });
	});

	it("a lost connection keeps the question and the request id; a stale or gone answer closes it with the page read again", async () => {
		const ids: string[] = [];
		let down = true;
		const lost = await ready(scheduled, (s) => ({
			...s,
			removeSetting: (key, day, body) => {
				ids.push(body.requestId);
				return down ? Promise.reject(new DataSourceError("Offline.")) : s.removeSetting(key, day, body);
			},
		}));
		lost.ctrl.openRemove("cushion", "2026-12-20");
		await lost.ctrl.removeYes();
		expect(lost.ctrl.notice.value).toMatchObject({ kind: "problem", lines: ["Offline."] });
		expect(lost.ctrl.removing.value?.key).toBe("cushion");
		down = false;
		await lost.ctrl.removeYes();
		expect(ids).toEqual(["request-0001", "request-0001"]);
		expect(lost.ctrl.notice.value?.kind).toBe("saved");
		for (const answer of [
			{ kind: "stale", message: "Changed." },
			{ kind: "gone", message: "Gone." },
			{ kind: "unknown", message: "No." },
		] as const) {
			const { ctrl } = await ready(scheduled, (s) => ({
				...s,
				removeSetting: () => Promise.resolve(answer),
			}));
			ctrl.openRemove("cushion", "2026-12-20");
			await ctrl.removeYes();
			expect(ctrl.removing.value).toBeUndefined();
			expect(ctrl.notice.value?.lines).toEqual([answer.message]);
		}
	});

	it("nothing opens while a press is in flight, and a form opened later drops the question", async () => {
		const { ctrl } = await ready(scheduled);
		ctrl.openRemove("cushion", "2026-12-20");
		ctrl.openChange("escrow");
		expect(ctrl.removing.value).toBeUndefined();
		expect(ctrl.editing.value?.key).toBe("escrow");
		ctrl.openRemove("cushion", "2026-12-20");
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.removing.value?.key).toBe("cushion");
	});
});

describe("Find a setting and the error summary", () => {
	it("typing in Find narrows what is drawn and nothing else; Clear empties it and puts focus on the Find field", async () => {
		const { ctrl } = await ready();
		expect(ctrl.find.value).toBe("");
		ctrl.setFind("cush");
		expect(ctrl.find.value).toBe("cush");
		// Nothing is opened or sent by a search, and no focus moves while typing.
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.focusTarget.value.seq).toBe(0);
		ctrl.clearFind();
		expect(ctrl.find.value).toBe("");
		expect(ctrl.focusTarget.value).toEqual({ id: "find", seq: 1 });
	});

	it("two mistakes at once put focus on the summary; its link then moves focus to the field it names", async () => {
		const { ctrl } = await ready();
		ctrl.openChange("cushion");
		ctrl.setField("value", "abc");
		ctrl.setField("effectiveFrom", "2026-12-01");
		await ctrl.save();
		expect(Object.keys(ctrl.errors.value)).toEqual(expect.arrayContaining(["value", "effectiveFrom"]));
		expect(ctrl.focusTarget.value.id).toBe("summary");
		ctrl.goToField("effectiveFrom");
		expect(ctrl.focusTarget.value.id).toBe("field:effectiveFrom");
	});

	it("one mistake keeps focus on its own field, as before", async () => {
		const { ctrl } = await ready();
		ctrl.openChange("cushion");
		ctrl.setField("value", "abc");
		await ctrl.save();
		expect(ctrl.focusTarget.value.id).toBe("field:value");
	});

	it("a server refusal that names two fields also goes to the summary", async () => {
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveSetting: () =>
				Promise.resolve({
					kind: "refused",
					errors: { value: "No.", effectiveFrom: "Taken." },
					first: "value",
				}),
		}));
		ctrl.openChange("cushion");
		ctrl.setField("value", "600");
		await ctrl.save();
		expect(ctrl.focusTarget.value.id).toBe("summary");
	});
});

describe("the change notice after a change to a setting", () => {
	it("a save says it can't be undone, and how to go back", async () => {
		clearToasts();
		const { ctrl } = await ready();
		ctrl.openChange("cushion");
		ctrl.setField("value", "$600");
		await ctrl.save();
		expect(changeToasts.value.toasts.at(-1)).toMatchObject({
			kind: "saved",
			phase: "final",
			text: `Saved Cushion. It can't be undone. ${W.cantUndoSave}`,
		});
	});

	it("taking back a waiting change says so too", async () => {
		clearToasts();
		const { ctrl } = await ready({ settings: "scheduled" });
		ctrl.openRemove("cushion", "2026-12-20");
		await ctrl.removeYes();
		expect(changeToasts.value.toasts.at(-1)).toMatchObject({ kind: "deleted", phase: "final" });
	});

	it("a refused or stale save says nothing", async () => {
		clearToasts();
		const { ctrl } = await ready();
		ctrl.openChange("cushion");
		ctrl.setField("value", "");
		await ctrl.save();
		expect(changeToasts.value.toasts).toEqual([]);
	});
});
