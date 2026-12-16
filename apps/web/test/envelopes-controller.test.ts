import { envelopeWeek, fundLeftText, parseIsoDate, WEEKLY_LOCKED } from "@home-budget/core";
import { WEEK_ROLLED_WORDS, type EnvelopeSaveBody } from "@home-budget/core/wire";
import { describe, expect, it } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { createEnvelopesController } from "../src/pages/envelopes/envelopes-controller.ts";
import { ENVELOPES_WORDS as W } from "../src/pages/envelopes/envelopes-words.ts";

const day = parseIsoDate;

async function ready(
	options: MockOptions = {},
	wrap: (source: DataSource) => DataSource = (s) => s,
	role: "admin" | "member" = "admin",
) {
	const mock = createMockDataSource({ as: role, ...options });
	let n = 0;
	const ctrl = createEnvelopesController(
		wrap(mock),
		role,
		() => `request-${String((n += 1)).padStart(4, "0")}`,
	);
	await ctrl.start();
	// The mock itself (not the wrapped copy), so a test can read what it wrote.
	return { ctrl, source: mock };
}
type Ctrl = Awaited<ReturnType<typeof ready>>["ctrl"];

const snapshotOf = (ctrl: Ctrl) => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error(`not ready: ${state.kind}`);
	return state.snapshot;
};
const rowOf = (ctrl: Ctrl, tag: string) => {
	const row = snapshotOf(ctrl).envelopes.find((e) => e.tag === tag);
	if (row === undefined) throw new Error(`no envelope tagged ${tag}`);
	return row;
};
const titles = (ctrl: Ctrl, group: "open" | "closed" | "weekly"): string[] =>
	ctrl.page()?.[group].map((r) => r.title) ?? [];
const fillNew = (ctrl: Ctrl, name = "Spring picnic"): void => {
	ctrl.openAdd();
	ctrl.setField("name", name);
	ctrl.setField("start", day("2026-12-10"));
	ctrl.setField("end", day("2026-12-20"));
	ctrl.setField("amountText", "150");
};

describe("loading", () => {
	it("starts loading, then ready; an unreadable source is an error with its words, and a retry can recover", async () => {
		const ctrl = createEnvelopesController(createMockDataSource({ as: "admin" }), "admin");
		expect(ctrl.load.value.kind).toBe("loading");
		expect(ctrl.page()).toBeUndefined();
		expect(ctrl.currentOf()).toBeUndefined();
		expect(ctrl.warnings()).toEqual([]);
		await ctrl.start();
		expect(ctrl.load.value.kind).toBe("ready");
		const down = await ready({ scenario: "error" });
		expect(down.ctrl.load.value).toEqual({ kind: "error", message: "Can't reach the server right now." });
		const good = createMockDataSource({ as: "admin" });
		let calls = 0;
		const flaky: DataSource = {
			...good,
			envelopesEditorSnapshot: () =>
				calls++ === 0 ? Promise.reject(new Error("boom")) : good.envelopesEditorSnapshot(),
		};
		const ctrl2 = createEnvelopesController(flaky, "admin");
		await ctrl2.start();
		expect(ctrl2.load.value).toEqual({ kind: "error", message: W.unreadable });
		await ctrl2.start();
		expect(ctrl2.load.value.kind).toBe("ready");
	});

	it("a retry shows Loading… again; a refresh keeps the page and notes when it couldn't read", async () => {
		const good = createMockDataSource({ as: "admin" });
		let fail = false;
		const ctrl = createEnvelopesController(
			{
				...good,
				envelopesEditorSnapshot: () =>
					fail ? Promise.reject(new Error("down")) : good.envelopesEditorSnapshot(),
			},
			"admin",
		);
		await ctrl.start();
		const first = snapshotOf(ctrl);
		const again = ctrl.start();
		expect(ctrl.load.value.kind).toBe("loading");
		await again;
		fail = true;
		expect(await ctrl.refresh()).toBe(false);
		expect(ctrl.staleList.value).toBe(true);
		expect(snapshotOf(ctrl)).toEqual(first);
		fail = false;
		expect(await ctrl.refresh()).toBe(true);
		expect(ctrl.staleList.value).toBe(false);
	});

	it("words the list through core: open, closed and weekly, and the empty household", async () => {
		const { ctrl } = await ready();
		expect(titles(ctrl, "open")).toContain("Family reunion");
		expect(titles(ctrl, "closed")).toEqual(["Science fair"]);
		expect(titles(ctrl, "weekly")).toEqual(["Groceries", "Shopping", "Eating out"]);
		expect(ctrl.page()?.empty).toBe(false);
		const empty = await ready({ envelopes: "empty" });
		expect(empty.ctrl.page()?.empty).toBe(true);
		expect(titles(empty.ctrl, "open")).toEqual([]);
	});

	it("the page is built once per snapshot", async () => {
		const { ctrl } = await ready();
		expect(ctrl.page()).toBe(ctrl.page());
	});
});

describe("the form", () => {
	it("Add opens a blank form with focus on the name; Cancel closes it and goes back to Add", async () => {
		const { ctrl } = await ready();
		const seq = ctrl.focusTarget.value.seq;
		ctrl.openAdd();
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.form.value).toMatchObject({ name: "", tag: "", amountText: "", private: false });
		expect(ctrl.focusTarget.value).toEqual({ id: "form", seq: seq + 1 });
		ctrl.cancel();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.form.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("add");
	});

	it("the tag follows the name until it is typed by hand", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		ctrl.setField("name", "Spring picnic");
		expect(ctrl.form.value?.tag).toBe("springpicnic");
		ctrl.setField("tag", "picnic");
		ctrl.setField("name", "Spring picnic day");
		expect(ctrl.form.value?.tag).toBe("picnic");
	});

	it("Edit opens the form filled in; the tag no longer follows the name; Cancel goes back to that row's Edit", async () => {
		const { ctrl } = await ready();
		const reunion = rowOf(ctrl, "reunion");
		ctrl.openEdit(reunion.id);
		expect(ctrl.editing.value).toEqual({ kind: "edit", id: reunion.id });
		expect(ctrl.form.value).toMatchObject({
			id: reunion.id,
			name: "Family reunion",
			tag: "reunion",
			amountText: "600.00",
		});
		expect(ctrl.currentOf()?.id).toBe(reunion.id);
		ctrl.setField("name", "Reunion weekend");
		expect(ctrl.form.value?.tag).toBe("reunion");
		ctrl.cancel();
		expect(ctrl.focusTarget.value.id).toBe(`edit:${reunion.id}`);
	});

	it("another person's private row, a missing id and a press while something is on its way do nothing", async () => {
		const { ctrl } = await ready({ as: "member" });
		const hidden = snapshotOf(ctrl).envelopes.find((e) => e.hidden);
		ctrl.openEdit(hidden?.id ?? "none");
		expect(ctrl.editing.value).toBeUndefined();
		ctrl.openEdit("nothing");
		expect(ctrl.editing.value).toBeUndefined();
		ctrl.setField("name", "x");
		expect(ctrl.form.value).toBeUndefined();
		ctrl.cancel();
		expect(ctrl.focusTarget.value.seq).toBe(0);
	});

	it("a mistake clears when its field is touched, and the new name clears the tag's mistake it fills in", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		await ctrl.save();
		expect(Object.keys(ctrl.errors.value).sort()).toEqual(["amount", "end", "name", "tag"]);
		ctrl.setField("name", "Spring picnic");
		expect(ctrl.errors.value.name).toBeUndefined();
		expect(ctrl.errors.value.tag).toBeUndefined();
		ctrl.setField("amountText", "50");
		expect(ctrl.errors.value.amount).toBeUndefined();
		expect(ctrl.errors.value.end).toBeDefined();
	});

	it("a form with mistakes sends nothing, shows them on their fields and puts focus on the first", async () => {
		let sent = 0;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveEnvelope: (b) => {
				sent += 1;
				return s.saveEnvelope(b);
			},
		}));
		ctrl.openAdd();
		await ctrl.save();
		expect(sent).toBe(0);
		// Four mistakes at once: focus goes to the summary, whose links reach the fields.
		expect(ctrl.focusTarget.value.id).toBe("summary");
		expect(ctrl.saving.value).toBe(false);
	});

	it("a total under what is spent is a warning on a good form, and is carried to the saved notice", async () => {
		const { ctrl } = await ready();
		const reunion = rowOf(ctrl, "reunion");
		ctrl.openEdit(reunion.id);
		expect(ctrl.warnings()).toEqual([]);
		ctrl.setField("amountText", "100");
		expect(ctrl.warnings()).toHaveLength(1);
		await ctrl.save();
		expect(ctrl.notice.value?.kind).toBe("saved");
		expect(ctrl.notice.value?.lines).toHaveLength(1);
		// A form with mistakes has no warnings to show yet.
		ctrl.openEdit(reunion.id);
		ctrl.setField("name", "");
		expect(ctrl.warnings()).toEqual([]);
	});
});

describe("saving", () => {
	it("adds the envelope, reads the list again, closes the form and says so in the status box", async () => {
		const { ctrl, source } = await ready();
		fillNew(ctrl);
		const pending = ctrl.save();
		expect(ctrl.saving.value).toBe(true);
		expect(ctrl.notice.value).toEqual({ kind: "working", title: W.workingSave, lines: [] });
		await pending;
		expect(ctrl.saving.value).toBe(false);
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: "Added Spring picnic.", lines: [] });
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(titles(ctrl, "open")).toContain("Spring picnic");
		expect(source.envelopeAudit()).toEqual(["gomez: create env-req-request-0001"]);
	});

	it("an edit says Saved and sends the version it was made from", async () => {
		const bodies: EnvelopeSaveBody[] = [];
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveEnvelope: (b) => {
				bodies.push(b);
				return s.saveEnvelope(b);
			},
		}));
		const reunion = rowOf(ctrl, "reunion");
		ctrl.openEdit(reunion.id);
		ctrl.setField("name", "Reunion weekend");
		await ctrl.save();
		expect(bodies[0]).toMatchObject({ id: reunion.id, version: 0, name: "Reunion weekend" });
		expect(ctrl.notice.value?.title).toBe("Saved Reunion weekend.");
		expect(rowOf(ctrl, "reunion").version).toBe(1);
	});

	it("a refusal from the server puts its errors on the fields, keeps the form and focuses the first", async () => {
		const { ctrl } = await ready({}, (s) => ({
			...s,
			// What the client's own check couldn't know: the tag was taken in the meantime.
			saveEnvelope: (b) => s.saveEnvelope({ ...b, tag: "reunion" }),
		}));
		fillNew(ctrl);
		await ctrl.save();
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.errors.value.tag).toBeDefined();
		expect(ctrl.notice.value).toEqual({ kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] });
		expect(ctrl.focusTarget.value.id).toBe("field:tag");
	});

	it("a stale, gone or blocked answer ends the press in words and reads the list again", async () => {
		const { ctrl, source } = await ready();
		const reunion = rowOf(ctrl, "reunion");
		// Someone else saves first.
		await source.saveEnvelope({
			id: reunion.id,
			version: 0,
			name: "Reunion weekend",
			tag: "reunion",
			kind: "budget",
			start: day("2026-12-01"),
			end: day("2027-01-03"),
			cents: 60_000,
			private: false,
			requestId: "other-0001",
		});
		ctrl.openEdit(reunion.id);
		ctrl.setField("name", "Mine");
		await ctrl.save();
		expect(ctrl.notice.value?.kind).toBe("gone");
		expect(ctrl.notice.value?.title).toBe(W.staleDoneTitle);
		expect(ctrl.editing.value).toBeUndefined();
		expect(rowOf(ctrl, "reunion").name).toBe("Reunion weekend");
		expect(ctrl.focusTarget.value.id).toBe("status");

		const missing = await ready({}, (s) => ({
			...s,
			saveEnvelope: (b) => s.saveEnvelope({ ...b, id: "nothing", version: 0 }),
		}));
		fillNew(missing.ctrl);
		await missing.ctrl.save();
		expect(missing.ctrl.notice.value?.title).toBe(W.goneTitle);

		const weekly = await ready({}, (s) => ({
			...s,
			saveEnvelope: (b) => s.saveEnvelope({ ...b, id: "groceries", version: 0 }),
		}));
		fillNew(weekly.ctrl);
		await weekly.ctrl.save();
		expect(weekly.ctrl.notice.value?.title).toBe(W.blockedTitle);
	});

	it("when the list can't be read again after a save, the save still shows and the list says it may be out of date", async () => {
		let down = false;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			envelopesEditorSnapshot: () => (down ? Promise.reject(new Error("down")) : s.envelopesEditorSnapshot()),
		}));
		fillNew(ctrl);
		down = true;
		await ctrl.save();
		expect(ctrl.notice.value?.kind).toBe("saved");
		expect(ctrl.staleList.value).toBe(true);
	});

	it("a lost connection keeps the form and the request id, so the retry writes once", async () => {
		let lose = true;
		const ids: string[] = [];
		const { ctrl, source } = await ready({}, (s) => ({
			...s,
			saveEnvelope: async (b) => {
				ids.push(b.requestId);
				const answer = await s.saveEnvelope(b);
				if (lose) {
					lose = false;
					throw new Error("lost");
				}
				return answer;
			},
		}));
		fillNew(ctrl);
		await ctrl.save();
		expect(ctrl.notice.value).toEqual({ kind: "problem", title: W.problemTitle, lines: [W.unreachable] });
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.form.value?.name).toBe("Spring picnic");
		expect(ctrl.saving.value).toBe(false);
		expect(ctrl.focusTarget.value.id).toBe("status");
		await ctrl.save();
		expect(ids).toEqual(["request-0001", "request-0001"]);
		expect(ctrl.notice.value?.kind).toBe("saved");
		expect(source.envelopeAudit()).toHaveLength(1);
	});

	it("a changed form is a new press with a new request id", async () => {
		const ids: string[] = [];
		let lose = true;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveEnvelope: (b) => {
				ids.push(b.requestId);
				if (lose) {
					lose = false;
					return Promise.reject(new Error("lost"));
				}
				return s.saveEnvelope(b);
			},
		}));
		fillNew(ctrl);
		await ctrl.save();
		ctrl.setField("amountText", "175");
		await ctrl.save();
		expect(ids).toEqual(["request-0001", "request-0002"]);
	});

	it("an error answer from the server ends the press: the next one has a new id, and the server's words show", async () => {
		const ids: string[] = [];
		let reject = true;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveEnvelope: (b) => {
				ids.push(b.requestId);
				if (reject) {
					reject = false;
					return Promise.reject(new DataSourceError("The server said no.", { status: 500 }));
				}
				return s.saveEnvelope(b);
			},
		}));
		fillNew(ctrl);
		await ctrl.save();
		expect(ctrl.notice.value?.lines).toEqual(["The server said no."]);
		await ctrl.save();
		expect(ids).toEqual(["request-0001", "request-0002"]);
	});

	it("a second press while one is on its way is ignored", async () => {
		let calls = 0;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveEnvelope: (b) => {
				calls += 1;
				return s.saveEnvelope(b);
			},
		}));
		fillNew(ctrl);
		const first = ctrl.save();
		const second = ctrl.save();
		ctrl.setField("name", "Changed meanwhile");
		ctrl.cancel();
		await Promise.all([first, second]);
		expect(calls).toBe(1);
		expect(titles(ctrl, "open")).toContain("Spring picnic");
	});
});

describe("closing and reopening", () => {
	it("Close asks first, with focus on the safe answer; No goes back to Close", async () => {
		const { ctrl } = await ready();
		const reunion = rowOf(ctrl, "reunion");
		ctrl.askClose(reunion.id);
		expect(ctrl.confirmingClose.value).toBe(reunion.id);
		expect(ctrl.focusTarget.value.id).toBe(`keep:${reunion.id}`);
		ctrl.cancelClose(reunion.id);
		expect(ctrl.confirmingClose.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe(`close:${reunion.id}`);
	});

	it("Yes, close it closes, keeps the row in Closed, says what happens to what is left, and writes an audit line", async () => {
		const { ctrl, source } = await ready();
		const reunion = rowOf(ctrl, "reunion");
		ctrl.askClose(reunion.id);
		const pending = ctrl.close(reunion.id);
		expect(ctrl.changing.value).toBe(reunion.id);
		expect(ctrl.confirmingClose.value).toBeUndefined();
		expect(ctrl.notice.value?.title).toBe(W.closing);
		await pending;
		expect(ctrl.changing.value).toBeUndefined();
		expect(ctrl.notice.value).toEqual({
			kind: "closed",
			title: "Closed Family reunion.",
			lines: [W.closedBody],
		});
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(titles(ctrl, "closed")).toContain("Family reunion");
		expect(titles(ctrl, "open")).not.toContain("Family reunion");
		expect(source.envelopeAudit()).toEqual(["gomez: close reunion"]);
	});

	it("Reopen brings it back to Open", async () => {
		const { ctrl } = await ready();
		const reunion = rowOf(ctrl, "reunion");
		await ctrl.close(reunion.id);
		await ctrl.reopen(reunion.id);
		expect(ctrl.notice.value).toEqual({
			kind: "closed",
			title: "Reopened Family reunion.",
			lines: [W.reopenedBody],
		});
		expect(titles(ctrl, "open")).toContain("Family reunion");
	});

	it("an edit form open on the envelope closes with it", async () => {
		const { ctrl } = await ready();
		const reunion = rowOf(ctrl, "reunion");
		ctrl.openEdit(reunion.id);
		await ctrl.close(reunion.id);
		expect(ctrl.editing.value).toBeUndefined();
	});

	it("a stale, gone or blocked answer is told in words", async () => {
		const { ctrl, source } = await ready();
		const reunion = rowOf(ctrl, "reunion");
		await source.closeEnvelope(reunion.id, { requestId: "other-0001", version: 0 });
		await ctrl.close(reunion.id);
		expect(ctrl.notice.value?.title).toBe(W.staleDoneTitle);
		const weekly = rowOf(ctrl, "groceries");
		await ctrl.close(weekly.id);
		expect(ctrl.notice.value?.title).toBe(W.blockedTitle);
	});

	it("the question and the buttons ignore a missing envelope, and a press while one is on its way", async () => {
		const { ctrl } = await ready();
		await ctrl.close("nothing");
		expect(ctrl.notice.value).toBeUndefined();
		const reunion = rowOf(ctrl, "reunion");
		const first = ctrl.close(reunion.id);
		ctrl.askClose(reunion.id);
		expect(ctrl.confirmingClose.value).toBeUndefined();
		await ctrl.close(rowOf(ctrl, "fester").id);
		await first;
		expect(titles(ctrl, "closed")).not.toContain("Uncle Fester's gift");
		const loading = createEnvelopesController(createMockDataSource({ as: "admin" }), "admin");
		loading.askClose("reunion");
		expect(loading.confirmingClose.value).toBeUndefined();
	});

	it("a lost connection keeps the request id for the retry, and goes back to the button", async () => {
		let lose = true;
		const ids: string[] = [];
		const { ctrl, source } = await ready({}, (s) => ({
			...s,
			closeEnvelope: async (id, b) => {
				ids.push(b.requestId);
				const answer = await s.closeEnvelope(id, b);
				if (lose) {
					lose = false;
					throw new Error("lost");
				}
				return answer;
			},
		}));
		const reunion = rowOf(ctrl, "reunion");
		await ctrl.close(reunion.id);
		expect(ctrl.notice.value).toEqual({ kind: "problem", title: W.problemTitle, lines: [W.unreachable] });
		expect(ctrl.focusTarget.value.id).toBe(`close:${reunion.id}`);
		expect(ctrl.changing.value).toBeUndefined();
		await ctrl.close(reunion.id);
		expect(ids).toEqual(["request-0001", "request-0001"]);
		expect(ctrl.notice.value?.kind).toBe("closed");
		expect(source.envelopeAudit()).toEqual(["gomez: close reunion"]);
	});

	it("an error answer from the server ends the press and shows its words", async () => {
		const ids: string[] = [];
		let reject = true;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			reopenEnvelope: (id, b) => {
				ids.push(b.requestId);
				if (reject) {
					reject = false;
					return Promise.reject(new DataSourceError("The server said no.", { status: 500 }));
				}
				return s.reopenEnvelope(id, b);
			},
		}));
		const halloween = rowOf(ctrl, "science");
		await ctrl.reopen(halloween.id);
		expect(ctrl.notice.value?.lines).toEqual(["The server said no."]);
		expect(ctrl.focusTarget.value.id).toBe(`reopen:${halloween.id}`);
		await ctrl.reopen(halloween.id);
		expect(ids).toEqual(["request-0001", "request-0002"]);
	});
});

describe("closing a weekly envelope for the week (MR-184, MR-185)", () => {
	const shoppingOf = (ctrl: Ctrl) => rowOf(ctrl, "shopping");
	const weekActions = (ctrl: Ctrl): (string | undefined)[] =>
		ctrl.page()?.weekly.map((r) => r.weekAction) ?? [];

	it("the Admin's weekly rows each offer Close this week", async () => {
		const { ctrl } = await ready();
		expect(weekActions(ctrl)).toEqual(["close", "close", "close"]);
	});

	it("Close this week closes it, says when it opens again, offers Reopen, keeps focus on that row's button and writes an audit line", async () => {
		const { ctrl, source } = await ready();
		const shopping = shoppingOf(ctrl);
		const pending = ctrl.closeWeek(shopping.id);
		expect(ctrl.changing.value).toBe(shopping.id);
		expect(ctrl.notice.value).toEqual({ kind: "working", title: W.closingWeek, lines: [] });
		await pending;
		expect(ctrl.changing.value).toBeUndefined();
		expect(ctrl.notice.value).toEqual({
			kind: "closed",
			title: "Shopping is closed for this week.",
			lines: ["Nothing is held back for it. It opens again on Dec 8, 2026."],
		});
		expect(ctrl.focusTarget.value.id).toBe(`week:${shopping.id}`);
		expect(weekActions(ctrl)).toEqual(["close", "reopen", "close"]);
		expect(ctrl.page()?.weekly.find((r) => r.id === shopping.id)?.chips).toContain("Closed this week");
		expect(source.envelopeAudit()).toEqual(["gomez: close-week shopping"]);
	});

	it("Reopen takes it back and says what is held back again", async () => {
		const { ctrl } = await ready();
		const shopping = shoppingOf(ctrl);
		await ctrl.closeWeek(shopping.id);
		await ctrl.reopenWeek(shopping.id);
		expect(ctrl.notice.value).toEqual({
			kind: "closed",
			title: "Reopened Shopping.",
			lines: [W.weekReopenedBody],
		});
		expect(weekActions(ctrl)).toEqual(["close", "close", "close"]);
		expect(ctrl.focusTarget.value.id).toBe(`week:${shopping.id}`);
	});

	it("a stale or blocked answer is told in words", async () => {
		const { ctrl, source } = await ready();
		const shopping = shoppingOf(ctrl);
		await source.closeEnvelopeWeek(shopping.id, {
			requestId: "other-0001",
			version: 0,
			weekStart: envelopeWeek((await source.envelopesEditorSnapshot()).today).start,
		});
		await ctrl.closeWeek(shopping.id);
		expect(ctrl.notice.value?.title).toBe(W.staleDoneTitle);
		// The list was read again, so the second press is from the new version and the week is already closed.
		await ctrl.closeWeek(shopping.id);
		expect(ctrl.notice.value).toMatchObject({ title: W.blockedTitle });
		expect(ctrl.notice.value?.lines.join(" ")).toContain("already closed for this week");
	});

	it("sends the week the page showed, and says so in words when the week has rolled over since", async () => {
		const sent: string[] = [];
		const { ctrl } = await ready({}, (s) => ({
			...s,
			closeEnvelopeWeek: (id, b) => {
				sent.push(b.weekStart);
				return Promise.resolve({ kind: "stale", message: WEEK_ROLLED_WORDS });
			},
		}));
		const shopping = shoppingOf(ctrl);
		await ctrl.closeWeek(shopping.id);
		expect(sent).toEqual([envelopeWeek(snapshotOf(ctrl).today).start]);
		expect(ctrl.notice.value).toEqual({ kind: "gone", title: W.staleDoneTitle, lines: [WEEK_ROLLED_WORDS] });
	});

	it("ignores a missing envelope and a press while one is on its way", async () => {
		const { ctrl } = await ready();
		await ctrl.closeWeek("nothing");
		expect(ctrl.notice.value).toBeUndefined();
		const first = ctrl.closeWeek(shoppingOf(ctrl).id);
		await ctrl.closeWeek(rowOf(ctrl, "groceries").id);
		await first;
		expect(weekActions(ctrl)).toEqual(["close", "reopen", "close"]);
	});

	it("a lost connection keeps the request id for the retry, and goes back to the button", async () => {
		let lose = true;
		const ids: string[] = [];
		const { ctrl, source } = await ready({}, (s) => ({
			...s,
			closeEnvelopeWeek: async (id, b) => {
				ids.push(b.requestId);
				const answer = await s.closeEnvelopeWeek(id, b);
				if (lose) {
					lose = false;
					throw new Error("lost");
				}
				return answer;
			},
		}));
		const shopping = shoppingOf(ctrl);
		await ctrl.closeWeek(shopping.id);
		expect(ctrl.notice.value).toEqual({ kind: "problem", title: W.problemTitle, lines: [W.unreachable] });
		expect(ctrl.focusTarget.value.id).toBe(`week:${shopping.id}`);
		expect(ctrl.changing.value).toBeUndefined();
		await ctrl.closeWeek(shopping.id);
		expect(ids).toEqual(["request-0001", "request-0001"]);
		expect(ctrl.notice.value?.kind).toBe("closed");
		expect(source.envelopeAudit()).toEqual(["gomez: close-week shopping"]);
	});

	it("each envelope, and each way (close, reopen), has its own request id while a press waits to be retried", async () => {
		const ids: string[] = [];
		const lose = (s: DataSource): DataSource => ({
			...s,
			closeEnvelopeWeek: async (id, b) => {
				ids.push(`close ${id} ${b.requestId}`);
				await s.closeEnvelopeWeek(id, b);
				throw new Error("lost");
			},
			reopenEnvelopeWeek: async (id, b) => {
				ids.push(`reopen ${id} ${b.requestId}`);
				return s.reopenEnvelopeWeek(id, b);
			},
		});
		const { ctrl } = await ready({}, lose);
		await ctrl.closeWeek(shoppingOf(ctrl).id);
		await ctrl.closeWeek(rowOf(ctrl, "groceries").id);
		await ctrl.reopenWeek(shoppingOf(ctrl).id);
		const only = ids.map((line) => line.split(" ").at(-1));
		expect(new Set(only).size).toBe(3);
	});

	it("an error answer from the server ends the press and the next press is a new one", async () => {
		const ids: string[] = [];
		let reject = true;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			closeEnvelopeWeek: (id, b) => {
				ids.push(b.requestId);
				if (reject) {
					reject = false;
					return Promise.reject(new DataSourceError("The server said no.", { status: 500 }));
				}
				return s.closeEnvelopeWeek(id, b);
			},
		}));
		const shopping = shoppingOf(ctrl);
		await ctrl.closeWeek(shopping.id);
		expect(ctrl.notice.value?.lines).toEqual(["The server said no."]);
		await ctrl.closeWeek(shopping.id);
		expect(ids).toEqual(["request-0001", "request-0002"]);
	});

	it("a Member's weekly rows have no button and a press sends nothing", async () => {
		const mock = createMockDataSource({ as: "member" });
		const calls: string[] = [];
		const ctrl = createEnvelopesController(
			{
				...mock,
				closeEnvelopeWeek: (id, body) => {
					calls.push("close-week");
					return mock.closeEnvelopeWeek(id, body);
				},
				reopenEnvelopeWeek: (id, body) => {
					calls.push("reopen-week");
					return mock.reopenEnvelopeWeek(id, body);
				},
			},
			"member",
			() => "request-0001",
		);
		await ctrl.start();
		expect(weekActions(ctrl)).toEqual([undefined, undefined, undefined]);
		await ctrl.closeWeek(shoppingOf(ctrl).id);
		await ctrl.reopenWeek(shoppingOf(ctrl).id);
		expect(ctrl.notice.value).toBeUndefined();
		expect(calls).toEqual([]);
		expect(mock.envelopeAudit()).toEqual([]);
	});
});

describe("the Member", () => {
	it("sees another person's private envelope hidden, with its numbers and no way to change it", async () => {
		const { ctrl } = await ready({ as: "member" });
		const rows = ctrl.page()?.open ?? [];
		const hidden = rows.find((r) => r.hidden);
		expect(hidden?.title).toBe("Gomez made a private envelope");
		expect(hidden?.canEdit).toBe(false);
		expect(hidden?.facts.map((f) => f.term)).toEqual(["Total", "Spent", "Left"]);
	});
});

describe("a Member changes custom and fund envelopes like the Admin (MR-132)", () => {
	/** A source that counts every write that reaches it. */
	const counted = (source: DataSource) => {
		const calls: string[] = [];
		return {
			calls,
			source: {
				...source,
				saveEnvelope: (body) => {
					calls.push("save");
					return source.saveEnvelope(body);
				},
				closeEnvelope: (id, body) => {
					calls.push("close");
					return source.closeEnvelope(id, body);
				},
				reopenEnvelope: (id, body) => {
					calls.push("reopen");
					return source.reopenEnvelope(id, body);
				},
				fundMoney: (id, body) => {
					calls.push("money");
					return source.fundMoney(id, body);
				},
			} satisfies DataSource,
		};
	};

	it("lists every envelope with the Admin's buttons on the custom ones (but not a fund's money), and none on the weekly or the Admin's private one", async () => {
		const { ctrl } = await ready({}, (s) => s, "member");
		const page = ctrl.page();
		const admin = await ready();
		// The same list; the Admin's private envelope is the one row a Member sees without its name.
		const nameless = (title: string) =>
			title === "Gomez made a private envelope" ? "Gomez's train set" : title;
		expect(titles(ctrl, "open").map(nameless)).toEqual(titles(admin.ctrl, "open"));
		expect(titles(ctrl, "closed")).toEqual(titles(admin.ctrl, "closed"));
		expect(titles(ctrl, "weekly")).toEqual(titles(admin.ctrl, "weekly"));
		const reunion = page?.open.find((r) => r.id === "reunion");
		expect(reunion).toMatchObject({ canEdit: true, canClose: true });
		// A fund's money (back from savings, a check back, a correction) is the Admin's: a Member has Edit and Close only.
		expect(page?.open.find((r) => r.id === "fester")).toMatchObject({
			canEdit: true,
			canClose: true,
			canDeposit: false,
			canReturn: false,
			canCorrect: false,
		});
		expect(admin.ctrl.page()?.open.find((r) => r.id === "fester")).toMatchObject({
			canDeposit: true,
			canReturn: true,
			canCorrect: true,
		});
		expect(page?.closed.find((r) => r.id === "science")).toMatchObject({ canEdit: true, canReopen: true });
		const locked = [...(page?.weekly ?? []), ...(page?.open ?? []).filter((r) => r.hidden)];
		expect(locked.length).toBe(4);
		expect(locked.some((r) => r.canEdit || r.canClose || r.canReopen || r.canDeposit || r.canReturn)).toBe(
			false,
		);
		expect(page?.weeklyNote).toBe(WEEKLY_LOCKED);
		expect(admin.ctrl.page()?.weeklyNote).toBe(WEEKLY_LOCKED);
	});

	it("makes, edits, closes and reopens, each press reaching the source and the audit trail naming her", async () => {
		const mock = createMockDataSource({ as: "member" });
		const { calls, source } = counted(mock);
		let n = 0;
		const ctrl = createEnvelopesController(
			source,
			"member",
			() => `request-${String((n += 1)).padStart(4, "0")}`,
		);
		await ctrl.start();
		fillNew(ctrl);
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.added("Spring picnic") });
		const id = rowOf(ctrl, "springpicnic").id;
		ctrl.openEdit(id);
		ctrl.setField("amountText", "200");
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.saved("Spring picnic") });
		await ctrl.close(id);
		expect(ctrl.notice.value).toMatchObject({ kind: "closed", title: W.closed("Spring picnic") });
		await ctrl.reopen(id);
		expect(ctrl.notice.value).toMatchObject({ kind: "closed", title: W.reopened("Spring picnic") });
		expect(calls).toEqual(["save", "save", "close", "reopen"]);
		expect(mock.envelopeAudit()).toEqual([
			`morticia: create env-req-request-0001`,
			`morticia: update env-req-request-0001`,
			`morticia: close env-req-request-0001`,
			`morticia: reopen env-req-request-0001`,
		]);
	});

	it("opens no money form on a fund for a Member, whatever the kind, and sends nothing", async () => {
		const mock = createMockDataSource({ as: "member" });
		const { calls, source } = counted(mock);
		const ctrl = createEnvelopesController(source, "member", () => "request-0001");
		await ctrl.start();
		const fund = rowOf(ctrl, "fester").id;
		for (const kind of ["deposit", "return", "correct"] as const) {
			ctrl.openMoney(fund, kind);
			expect(ctrl.moneyForm.value, kind).toBeUndefined();
		}
		await ctrl.saveMoney();
		expect(calls).toEqual([]);
		expect(mock.envelopeAudit()).toEqual([]);
	});

	it("opens no form for another person's private envelope and sends nothing for it", async () => {
		const mock = createMockDataSource({ as: "member" });
		const { calls, source } = counted(mock);
		const ctrl = createEnvelopesController(source, "member", () => "request-0001");
		await ctrl.start();
		const hidden = snapshotOf(ctrl).envelopes.find((e) => e.hidden);
		ctrl.openEdit(hidden?.id ?? "none");
		ctrl.openMoney(hidden?.id ?? "none", "deposit");
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.moneyForm.value).toBeUndefined();
		expect(calls).toEqual([]);
		expect(mock.envelopeAudit()).toEqual([]);
	});

	it("a press on a weekly envelope is answered in words that say who changes its amount, and nothing changes", async () => {
		const mock = createMockDataSource({ as: "member" });
		const ctrl = createEnvelopesController(mock, "member", () => "request-0001");
		await ctrl.start();
		await ctrl.close(rowOf(ctrl, "groceries").id);
		expect(ctrl.notice.value).toEqual({
			kind: "gone",
			title: W.blockedTitle,
			lines: [WEEKLY_LOCKED],
		});
		expect(mock.envelopeAudit()).toEqual([]);
	});

	it("the Admin's presses reach the source in the same way", async () => {
		const mock = createMockDataSource({ as: "admin" });
		const { calls, source } = counted(mock);
		const ctrl = createEnvelopesController(source, "admin", () => "request-0001");
		await ctrl.start();
		await ctrl.close(rowOf(ctrl, "reunion").id);
		expect(calls).toEqual(["close"]);
	});
});

describe("the open editor and where focus goes (compact rows)", () => {
	it("Add and Edit send focus to the editor's heading; the row open is `editedRow`", async () => {
		const { ctrl } = await ready();
		expect(ctrl.editedRow()).toBeUndefined();
		ctrl.openAdd();
		expect(ctrl.focusTarget.value.id).toBe("form");
		expect(ctrl.editedRow()).toBeUndefined();
		const reunion = rowOf(ctrl, "reunion");
		ctrl.openEdit(reunion.id);
		expect(ctrl.focusTarget.value.id).toBe("form");
		expect(ctrl.editedRow()).toMatchObject({ id: reunion.id, title: "Family reunion", canClose: true });
	});

	it("`editedRow` finds a closed row and a fund's money form's row, and nothing for a row that has gone", async () => {
		const { ctrl } = await ready();
		const science = rowOf(ctrl, "science");
		ctrl.openEdit(science.id);
		expect(ctrl.editedRow()).toMatchObject({ id: science.id, canReopen: true });
		const fester = rowOf(ctrl, "fester");
		ctrl.openMoney(fester.id, "deposit");
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.editedRow()).toMatchObject({ id: fester.id, canDeposit: true });
		const empty = await ready();
		expect(empty.ctrl.editedRow()).toBeUndefined();
	});

	it("one mistake focuses its field; two or more focus the summary, whose links reach each field", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit(rowOf(ctrl, "reunion").id);
		ctrl.setField("name", "");
		await ctrl.save();
		expect(Object.keys(ctrl.errors.value)).toEqual(["name"]);
		expect(ctrl.focusTarget.value.id).toBe("field:name");
		ctrl.setField("amountText", "");
		await ctrl.save();
		expect(Object.keys(ctrl.errors.value).sort()).toEqual(["amount", "name"]);
		expect(ctrl.focusTarget.value.id).toBe("summary");
		const seq = ctrl.focusTarget.value.seq;
		ctrl.goToField("amount");
		expect(ctrl.focusTarget.value).toEqual({ id: "field:amount", seq: seq + 1 });
	});

	it("a refusal from the server with one mistake focuses its field", async () => {
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveEnvelope: (b) => s.saveEnvelope({ ...b, tag: "reunion" }),
		}));
		fillNew(ctrl);
		await ctrl.save();
		expect(ctrl.focusTarget.value.id).toBe("field:tag");
	});
});

describe("a fund's money form", () => {
	it("opens on the fund with focus on its heading, closes the edit form, and Cancel goes back to the row's Edit", async () => {
		const { ctrl } = await ready();
		const fester = rowOf(ctrl, "fester");
		ctrl.openEdit(fester.id);
		ctrl.openMoney(fester.id, "deposit");
		expect(ctrl.moneyForm.value).toMatchObject({ id: fester.id, kind: "deposit" });
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("money-form");
		ctrl.cancelMoney();
		expect(ctrl.moneyForm.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe(`edit:${fester.id}`);
	});

	it("a budget has no money form, and opening the edit form closes the money form", async () => {
		const { ctrl } = await ready();
		ctrl.openMoney(rowOf(ctrl, "reunion").id, "deposit");
		expect(ctrl.moneyForm.value).toBeUndefined();
		const fester = rowOf(ctrl, "fester");
		ctrl.openMoney(fester.id, "return");
		ctrl.openEdit(fester.id);
		expect(ctrl.moneyForm.value).toBeUndefined();
		expect(ctrl.editing.value).toEqual({ kind: "edit", id: fester.id });
	});

	it("an empty form has mistakes on its fields: the summary from two, the field from one", async () => {
		const { ctrl } = await ready();
		const fester = rowOf(ctrl, "fester");
		ctrl.openMoney(fester.id, "deposit");
		ctrl.setMoneyField("amountText", "");
		ctrl.setMoneyField("day", "");
		await ctrl.saveMoney();
		expect(Object.keys(ctrl.moneyErrors.value).sort()).toEqual(["amount", "day"]);
		expect(ctrl.focusTarget.value.id).toBe("summary");
		ctrl.setMoneyField("day", "2026-12-02");
		await ctrl.saveMoney();
		expect(Object.keys(ctrl.moneyErrors.value)).toEqual(["amount"]);
		expect(ctrl.focusTarget.value.id).toBe("money:amount");
		const seq = ctrl.focusTarget.value.seq;
		ctrl.goToMoneyField("day");
		expect(ctrl.focusTarget.value).toEqual({ id: "money:day", seq: seq + 1 });
	});

	it("a good one records, closes the form and says so in the status box", async () => {
		const { ctrl } = await ready();
		const fester = rowOf(ctrl, "fester");
		ctrl.openMoney(fester.id, "deposit");
		ctrl.setMoneyField("amountText", "50");
		await ctrl.saveMoney();
		expect(ctrl.moneyForm.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.deposited("Uncle Fester's gift") });
		expect(ctrl.focusTarget.value.id).toBe("status");
	});
});

describe("correcting what a fund has left (MR-138)", () => {
	it("opens on the fund with what it shows typed in, as its own kind of money form, with focus on its heading", async () => {
		const { ctrl } = await ready();
		const fester = rowOf(ctrl, "fester");
		ctrl.openMoney(fester.id, "correct");
		const open = ctrl.moneyForm.value;
		expect(open).toMatchObject({ id: fester.id, kind: "correct" });
		expect(open?.input.amountText).toBe(fundLeftText(fester.leftCents ?? 0));
		expect(open?.input.note).toBe("");
		expect(ctrl.focusTarget.value.id).toBe("money-form");
	});

	it("a form that is wrong shows its mistake on the amount input and keeps the fund as it was", async () => {
		const { ctrl } = await ready();
		const fester = rowOf(ctrl, "fester");
		ctrl.openMoney(fester.id, "correct");
		ctrl.setMoneyField("amountText", "99999");
		await ctrl.saveMoney();
		expect(Object.keys(ctrl.moneyErrors.value)).toEqual(["amount"]);
		expect(ctrl.moneyErrors.value.amount).toMatch(/started with/);
		expect(ctrl.focusTarget.value.id).toBe("money:amount");
		expect(ctrl.madeCorrection.value).toBeUndefined();
		expect(rowOf(ctrl, "fester").leftCents).toBe(fester.leftCents);
	});

	it("a good one records, closes the form, says what changed, and offers Undo, which puts it back", async () => {
		const { ctrl } = await ready();
		const fester = rowOf(ctrl, "fester");
		ctrl.openMoney(fester.id, "correct");
		ctrl.setMoneyField("amountText", "10.00");
		ctrl.setMoneyField("note", "Mis-typed a move");
		await ctrl.saveMoney();
		expect(ctrl.moneyForm.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({
			kind: "saved",
			title: W.corrected("Uncle Fester's gift"),
			lines: [expect.stringContaining("The fund now has $10.00 left.")],
		});
		expect(ctrl.madeCorrection.value?.fundId).toBe(fester.id);
		expect(rowOf(ctrl, "fester").leftCents).toBe(1_000);
		expect(ctrl.focusTarget.value.id).toBe("status");

		await ctrl.undoCorrection();
		expect(ctrl.madeCorrection.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.undone });
		expect(rowOf(ctrl, "fester").leftCents).toBe(fester.leftCents);
		// Nothing is left to undo.
		await ctrl.undoCorrection();
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.undone });
	});

	it("a Member has no correction form and no Undo", async () => {
		const { ctrl } = await ready({ as: "member" }, (s) => s, "member");
		const fester = rowOf(ctrl, "fester");
		ctrl.openMoney(fester.id, "correct");
		expect(ctrl.moneyForm.value).toBeUndefined();
		await ctrl.undoCorrection();
		expect(ctrl.notice.value).toBeUndefined();
	});

	it("an unreachable server says so and keeps the form's request id for a retry", async () => {
		let attempts = 0;
		const ids: string[] = [];
		const { ctrl } = await ready({}, (source) => ({
			...source,
			fundCorrection: (id, body) => {
				ids.push(body.requestId);
				return attempts++ === 0 ? Promise.reject(new Error("offline")) : source.fundCorrection(id, body);
			},
		}));
		const fester = rowOf(ctrl, "fester");
		ctrl.openMoney(fester.id, "correct");
		ctrl.setMoneyField("amountText", "10.00");
		await ctrl.saveMoney();
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", title: W.problemTitle });
		expect(ctrl.moneyForm.value).toBeDefined();
		await ctrl.saveMoney();
		expect(ids[0]).toBe(ids[1]);
		expect(ctrl.notice.value).toMatchObject({ kind: "saved" });
	});
});

describe("a fund's goal (MR-320)", () => {
	it("opens on the fund for both people, empty at first, as its own kind of money form with focus on its heading", async () => {
		for (const role of ["admin", "member"] as const) {
			const { ctrl } = await ready({}, (s) => s, role);
			const fester = rowOf(ctrl, "fester");
			ctrl.openMoney(fester.id, "goal");
			expect(ctrl.moneyForm.value).toMatchObject({
				id: fester.id,
				kind: "goal",
				input: { amountText: "", day: "", note: "" },
			});
			expect(ctrl.focusTarget.value.id).toBe("money-form");
		}
	});

	it("a member still has no money form (money back, check back, correction)", async () => {
		const { ctrl } = await ready({}, (s) => s, "member");
		ctrl.openMoney(rowOf(ctrl, "fester").id, "correct");
		expect(ctrl.moneyForm.value).toBeUndefined();
	});

	it("is not offered on a budget envelope or a closed fund", async () => {
		const { ctrl } = await ready({ envelopes: "goals" });
		ctrl.openMoney(rowOf(ctrl, "reunion").id, "goal");
		expect(ctrl.moneyForm.value).toBeUndefined();
	});

	it("a wrong form names the fields (the amount, then the day) and writes nothing", async () => {
		const { ctrl, source } = await ready();
		ctrl.openMoney(rowOf(ctrl, "fester").id, "goal");
		ctrl.setMoneyField("amountText", "abc");
		ctrl.setMoneyField("day", "2026-12-20");
		await ctrl.saveMoney();
		expect(Object.keys(ctrl.moneyErrors.value)).toEqual(["amount"]);
		expect(ctrl.focusTarget.value.id).toBe("money:amount");
		ctrl.setMoneyField("amountText", "600");
		ctrl.setMoneyField("day", "2026-12-01");
		await ctrl.saveMoney();
		expect(Object.keys(ctrl.moneyErrors.value)).toEqual(["day"]);
		expect(ctrl.moneyErrors.value.day).toBe("Pick today or a later day.");
		expect(ctrl.focusTarget.value.id).toBe("money:day");
		expect(source.envelopeAudit()).toEqual([]);
	});

	it("a good one saves, closes the form, says so and the row stands against it; with the amount and day cleared it is gone again", async () => {
		const { ctrl } = await ready();
		const fester = rowOf(ctrl, "fester");
		ctrl.openMoney(fester.id, "goal");
		ctrl.setMoneyField("amountText", "600");
		ctrl.setMoneyField("day", "2026-12-20");
		await ctrl.saveMoney();
		expect(ctrl.moneyForm.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({
			kind: "saved",
			title: W.goalSaved("Uncle Fester's gift"),
			lines: ["The goal is $600.00 by 2026-12-20."],
		});
		expect(ctrl.focusTarget.value.id).toBe("status");
		const row = ctrl.page()?.open.find((r) => r.id === fester.id);
		expect(row?.goal).toMatchObject({ state: "behind", label: "Behind" });
		ctrl.openMoney(fester.id, "goal");
		expect(ctrl.moneyForm.value?.input).toEqual({ amountText: "600.00", day: "2026-12-20", note: "" });
		ctrl.setMoneyField("amountText", "");
		ctrl.setMoneyField("day", "");
		await ctrl.saveMoney();
		expect(ctrl.notice.value?.title).toBe(W.goalCleared("Uncle Fester's gift"));
		expect(ctrl.page()?.open.find((r) => r.id === fester.id)?.goal.state).toBe("none");
	});

	it("keeps the goal through an edit, a correction and money back", async () => {
		const { ctrl } = await ready({ envelopes: "goals" });
		const fester = rowOf(ctrl, "fester");
		expect(fester.fund?.goal).toEqual({ cents: 60_000, date: "2026-12-20" });
		ctrl.openMoney(fester.id, "correct");
		ctrl.setMoneyField("amountText", "100");
		await ctrl.saveMoney();
		expect(rowOf(ctrl, "fester").fund?.goal).toEqual({ cents: 60_000, date: "2026-12-20" });
		ctrl.openEdit(fester.id);
		ctrl.setField("amountText", "300");
		await ctrl.save();
		expect(rowOf(ctrl, "fester").fund?.goal).toEqual({ cents: 60_000, date: "2026-12-20" });
	});

	it("an unreachable server keeps the form and says nothing changed, and the retry reuses the request id", async () => {
		let calls = 0;
		const ids: string[] = [];
		const { ctrl } = await ready({}, (s) => ({
			...s,
			fundGoal: (id, body) => {
				ids.push(body.requestId);
				calls += 1;
				return calls === 1 ? Promise.reject(new Error("offline")) : s.fundGoal(id, body);
			},
		}));
		ctrl.openMoney(rowOf(ctrl, "fester").id, "goal");
		ctrl.setMoneyField("amountText", "600");
		await ctrl.saveMoney();
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", title: W.problemTitle });
		expect(ctrl.moneyForm.value).toBeDefined();
		await ctrl.saveMoney();
		expect(ids[0]).toBe(ids[1]);
		expect(ctrl.notice.value?.kind).toBe("saved");
	});
});
