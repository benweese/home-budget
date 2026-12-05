import { parseIsoDate } from "@home-budget/core";
import type { SettingSaveBody, SettingSaveResult } from "@home-budget/core/wire";
import { describe, expect, it } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { createValuesController } from "../src/pages/settings/values-controller.ts";
import { VALUES_WORDS as W } from "../src/pages/settings/values-words.ts";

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
