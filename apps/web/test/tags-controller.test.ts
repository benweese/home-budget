import type { TagSaveBody, TagSaveResult } from "@home-budget/core/wire";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { tagBasis, tagFormFor } from "@home-budget/core";
import { TOAST_WORDS } from "../src/toast/toast-words.ts";
import { BLANK_FORM, createTagsController } from "../src/pages/tags/tags-controller.ts";
import { TAGS_WORDS as W } from "../src/pages/tags/tags-words.ts";
import { clearToasts, changeToasts, pressUndo } from "../src/toast/toasts.ts";

const counter = () => {
	let n = 0;
	return () => `request-${String((n += 1)).padStart(4, "0")}`;
};

async function ready(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	const mock = createMockDataSource({ as: "admin", ...options });
	const source = wrap(mock);
	const ctrl = createTagsController(source, counter());
	await ctrl.start();
	return { ctrl, source, mock };
}
type Ctrl = Awaited<ReturnType<typeof ready>>["ctrl"];

const snapshotOf = (ctrl: Ctrl) => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error(`not ready: ${state.kind}`);
	return state.snapshot;
};
const fill = (ctrl: Ctrl, name: string, label: string, note = ""): void => {
	ctrl.setField("name", name);
	ctrl.setField("label", label);
	ctrl.setField("note", note);
};
const names = (ctrl: Ctrl): (string | undefined)[] => ctrl.page()?.rows.map((r) => r.name) ?? [];

describe("loading", () => {
	it("starts loading, then ready; an unreadable source is an error with its words, and a retry can recover", async () => {
		const ctrl = createTagsController(createMockDataSource({ as: "admin" }));
		expect(ctrl.load.value.kind).toBe("loading");
		expect(ctrl.page()).toBeUndefined();
		await ctrl.start();
		expect(ctrl.load.value.kind).toBe("ready");
		const down = await ready({ scenario: "error" });
		expect(down.ctrl.load.value).toEqual({ kind: "error", message: "Can't reach the server right now." });
		const good = createMockDataSource({ as: "admin" });
		let calls = 0;
		const ctrl2 = createTagsController({
			...good,
			tagsSnapshot: () => (calls++ === 0 ? Promise.reject(new Error("boom")) : good.tagsSnapshot()),
		});
		await ctrl2.start();
		expect(ctrl2.load.value).toEqual({ kind: "error", message: W.unreadable });
		await ctrl2.start();
		expect(ctrl2.load.value.kind).toBe("ready");
	});

	it("a refresh keeps the page, noting when it couldn't read", async () => {
		const good = createMockDataSource({ as: "admin" });
		let fail = false;
		const ctrl = createTagsController({
			...good,
			tagsSnapshot: () => (fail ? Promise.reject(new Error("down")) : good.tagsSnapshot()),
		});
		await ctrl.start();
		const first = snapshotOf(ctrl);
		fail = true;
		expect(await ctrl.refresh()).toBe(false);
		expect(ctrl.staleList.value).toBe(true);
		expect(snapshotOf(ctrl)).toEqual(first);
		fail = false;
		expect(await ctrl.refresh()).toBe(true);
		expect(ctrl.staleList.value).toBe(false);
	});
});

describe("the list, the filter and Show", () => {
	it("words the list through core; the filter narrows it without touching the problem count", async () => {
		const { ctrl } = await ready({ tags: "problems" });
		expect(ctrl.page()?.problemText).toBe("1 needs fixing.");
		expect(names(ctrl)).toEqual(["bill", "gift", "science", "subscription"]);
		ctrl.setFilter("streaming");
		expect(names(ctrl)).toEqual(["subscription"]);
		expect(ctrl.page()?.problemText).toBe("1 needs fixing.");
		ctrl.setFilter("zzzz");
		expect(ctrl.page()?.kind).toBe("no-match");
	});

	it("Show narrows to the rows that need fixing or to the archived ones, and an empty list sends it back to All", async () => {
		const { ctrl } = await ready({ tags: "problems" });
		ctrl.setShow("fixing");
		expect(names(ctrl)).toEqual(["science"]);
		ctrl.setShow("archived");
		expect(names(ctrl)).toEqual(["old-crypt-fees"]);
		const row = snapshotOf(ctrl).tags.find((t) => t.name === "old-crypt-fees");
		expect(row).toBeDefined();
		const empty = await ready({ tags: "empty" });
		empty.ctrl.setShow("fixing");
		await empty.ctrl.refresh();
		expect(empty.ctrl.show.value).toBe("all");
	});

	it("keeps the words it built while the list and the switches are the same, and builds them again when one changes", async () => {
		const { ctrl } = await ready();
		const first = ctrl.page();
		expect(ctrl.page()).toBe(first);
		ctrl.setFilter("bill");
		const filtered = ctrl.page();
		expect(filtered).not.toBe(first);
		expect(ctrl.page()).toBe(filtered);
		ctrl.setShow("archived");
		expect(ctrl.page()).not.toBe(filtered);
		const before = ctrl.page();
		await ctrl.refresh();
		expect(ctrl.page()).not.toBe(before);
	});

	it("the buttons of the list's own states send focus to what holds the answer", async () => {
		const { ctrl } = await ready({ tags: "problems" });
		ctrl.showProblems();
		expect([ctrl.show.value, ctrl.focusTarget.value.id]).toEqual(["fixing", "show"]);
		ctrl.setFilter("zzzz");
		ctrl.clearSearch();
		expect([ctrl.filter.value, ctrl.show.value, ctrl.focusTarget.value.id]).toEqual(["", "all", "find"]);
		ctrl.setShow("archived");
		ctrl.showAll();
		expect([ctrl.show.value, ctrl.focusTarget.value.id]).toEqual(["all", "show"]);
		ctrl.showArchived();
		expect([ctrl.show.value, ctrl.focusTarget.value.id]).toEqual(["archived", "show"]);
		ctrl.goToField("label");
		expect(ctrl.focusTarget.value.id).toBe("field:label");
	});
});

describe("the form", () => {
	it("opens blank for a new tag, filled for a saved one, and cancel returns focus to what opened it", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.form.value).toEqual(BLANK_FORM);
		expect(ctrl.focusTarget.value.id).toBe("form");
		ctrl.cancel();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("add");
		ctrl.openEdit("tag-2");
		expect(ctrl.editing.value).toMatchObject({ kind: "edit", id: "tag-2" });
		expect(ctrl.form.value).toMatchObject({ name: "subscription", label: "Subscription" });
		expect(ctrl.editingRow()).toMatchObject({ id: "tag-2", title: "#subscription" });
		ctrl.cancel();
		expect(ctrl.focusTarget.value.id).toBe("edit:tag-2");
		ctrl.openEdit("tag-nope");
		expect(ctrl.editing.value).toBeUndefined();
	});

	it("keeps the row being changed in core's words even when Find has hidden it", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("tag-4");
		ctrl.setFilter("zzzz");
		expect(ctrl.editingRow()).toMatchObject({ id: "tag-4", status: "archived" });
		const row = ctrl.editingRow();
		expect(ctrl.editingRow()).toBe(row);
	});

	it("opens a new tag with a word from the notes filled in and focus on the label", async () => {
		const { ctrl } = await ready();
		ctrl.openAddFor("pumpkins");
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.form.value).toEqual({ name: "pumpkins", label: "", note: "" });
		expect(ctrl.focusTarget.value.id).toBe("field:label");
	});

	it("clears a field's mistake as soon as the field is touched", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		await ctrl.save();
		expect(Object.keys(ctrl.errors.value)).toEqual(["name", "label"]);
		ctrl.setField("name", "x");
		expect(Object.keys(ctrl.errors.value)).toEqual(["label"]);
	});

	it("a bad form isn't sent: mistakes on their fields, the summary from two, the field itself for one", async () => {
		const send = vi.fn();
		const { ctrl } = await ready({}, (s) => ({ ...s, saveTag: send }));
		ctrl.openAdd();
		await ctrl.save();
		expect(send).not.toHaveBeenCalled();
		expect(ctrl.focusTarget.value.id).toBe("summary");
		fill(ctrl, "groceries", "Food");
		ctrl.setField("name", "bill");
		await ctrl.save();
		expect(ctrl.errors.value.name).toBe("#bill is already on the list.");
		expect(ctrl.focusTarget.value.id).toBe("field:name");
	});

	it("saves a new tag: the list shows it, the form closes, the status box is told and Show goes back to All", async () => {
		const { ctrl } = await ready();
		ctrl.setShow("fixing");
		ctrl.openAdd();
		fill(ctrl, "  #Pets ", "  Pets  ", "Food and vet");
		await ctrl.save();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.show.value).toBe("all");
		expect(names(ctrl)).toContain("pets");
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: "Saved #pets.", lines: [] });
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(ctrl.saving.value).toBe(false);
	});

	it("saves a change to the label and note, with the name left alone", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openEdit("tag-1");
		ctrl.setField("label", "Bills due");
		await ctrl.save();
		expect(mock.allTags().find((t) => t.id === "tag-1")).toMatchObject({ name: "bill", label: "Bills due" });
		expect(ctrl.notice.value?.title).toBe("Saved #bill.");
	});

	it("a refusal from the server leaves the form open on what was typed, with the server's words, and focus on the first field", async () => {
		const refusing = {
			kind: "refused",
			errors: { label: "Server words." },
			first: "label",
		} as const satisfies TagSaveResult;
		const { ctrl } = await ready({}, (s) => ({ ...s, saveTag: () => Promise.resolve(refusing) }));
		ctrl.openAdd();
		fill(ctrl, "pets", "Pets");
		await ctrl.save();
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.errors.value).toEqual({ label: "Server words." });
		expect(ctrl.notice.value).toMatchObject({ kind: "refused", title: W.refusedTitle });
		expect(ctrl.focusTarget.value.id).toBe("field:label");
	});

	it("a stale or gone answer closes the form and says so", async () => {
		for (const kind of ["stale", "gone"] as const) {
			const { ctrl } = await ready({}, (s) => ({
				...s,
				saveTag: () => Promise.resolve({ kind, message: "Words." }),
			}));
			ctrl.openEdit("tag-1");
			ctrl.setField("label", "Other");
			await ctrl.save();
			expect(ctrl.editing.value).toBeUndefined();
			expect(ctrl.notice.value).toEqual({
				kind: "gone",
				title: kind === "stale" ? W.staleNoticeTitle : W.goneTitle,
				lines: ["Words."],
			});
		}
	});

	it("does nothing while a write is on its way", async () => {
		let release: (value: TagSaveResult) => void = () => {};
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveTag: () =>
				new Promise<TagSaveResult>((resolve) => {
					release = resolve;
				}),
		}));
		ctrl.openAdd();
		fill(ctrl, "pets", "Pets");
		const pending = ctrl.save();
		expect(ctrl.saving.value).toBe(true);
		expect(ctrl.notice.value?.kind).toBe("working");
		ctrl.setField("label", "Changed");
		ctrl.cancel();
		ctrl.openAdd();
		ctrl.openEdit("tag-1");
		await ctrl.save();
		expect(ctrl.form.value.label).toBe("Pets");
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		release({ kind: "saved", id: "tag-x", change: "created" });
		await pending;
		expect(ctrl.saving.value).toBe(false);
	});

	it("a lost connection keeps the form and its request id, so the same press writes once; a server's answer ends the press", async () => {
		const good = createMockDataSource({ as: "admin" });
		const bodies: TagSaveBody[] = [];
		let lose = true;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveTag: (body) => {
				bodies.push(body);
				if (lose) {
					lose = false;
					return Promise.reject(new DataSourceError("offline"));
				}
				return good.saveTag(body);
			},
		}));
		ctrl.openAdd();
		fill(ctrl, "pets", "Pets");
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", lines: ["offline"] });
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		await ctrl.save();
		expect(bodies.map((b) => b.requestId)).toEqual(["request-0001", "request-0001"]);
		expect(ctrl.notice.value?.kind).toBe("saved");
		// A server error ends the press: the next one has a new id.
		const seen: string[] = [];
		const other = await ready({}, (s) => ({
			...s,
			saveTag: (body) => {
				seen.push(body.requestId);
				return Promise.reject(new DataSourceError("nope", { status: 500 }));
			},
		}));
		other.ctrl.openAdd();
		fill(other.ctrl, "pets", "Pets");
		await other.ctrl.save();
		await other.ctrl.save();
		expect(seen).toEqual(["request-0001", "request-0002"]);
		// A non-DataSource error uses the fallback words.
		const odd = await ready({}, (s) => ({ ...s, saveTag: () => Promise.reject(new Error("x")) }));
		odd.ctrl.openAdd();
		fill(odd.ctrl, "pets", "Pets");
		await odd.ctrl.save();
		expect(odd.ctrl.notice.value?.lines).toEqual([W.unreachable]);
	});

	it("a changed press is a new one: the old id is dropped", async () => {
		const seen: string[] = [];
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveTag: (body) => {
				seen.push(body.requestId);
				return Promise.reject(new DataSourceError("offline"));
			},
		}));
		ctrl.openAdd();
		fill(ctrl, "pets", "Pets");
		await ctrl.save();
		ctrl.setField("label", "Pets and more");
		await ctrl.save();
		ctrl.setField("label", "Pets");
		await ctrl.save();
		expect(seen).toEqual(["request-0001", "request-0002", "request-0003"]);
	});
});

describe("archive and restore", () => {
	it("asks first, with focus on the safe answer; keeping it returns focus to Archive", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("tag-1");
		ctrl.askArchive("tag-1");
		expect(ctrl.confirmingArchive.value).toBe("tag-1");
		expect(ctrl.focusTarget.value.id).toBe("keep:tag-1");
		ctrl.cancelArchive("tag-1");
		expect(ctrl.confirmingArchive.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("archive:tag-1");
	});

	it("archives: the form closes, the row leaves the list's All, the status box says so", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openEdit("tag-3");
		ctrl.askArchive("tag-3");
		await ctrl.archive("tag-3");
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.confirmingArchive.value).toBeUndefined();
		expect(names(ctrl)).not.toContain("gift");
		expect(mock.allTags().find((t) => t.id === "tag-3")?.archived).toBe(true);
		expect(ctrl.notice.value).toEqual({
			kind: "archived",
			title: "Archived #gift.",
			lines: [W.archivedBody],
		});
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(ctrl.changing.value).toBeUndefined();
	});

	it("restores an archived tag in one press", async () => {
		const { ctrl, mock } = await ready();
		await ctrl.restore("tag-4");
		expect(mock.allTags().find((t) => t.id === "tag-4")?.archived).toBe(false);
		expect(ctrl.notice.value).toEqual({
			kind: "archived",
			title: "Restored #old-crypt-fees.",
			lines: [W.restoredBody],
		});
		// Already so: nothing changed.
		await ctrl.restore("tag-4");
		expect(ctrl.notice.value).toEqual({
			kind: "archived",
			title: "#old-crypt-fees was already on the list. Nothing changed.",
			lines: [],
		});
		await ctrl.archive("tag-4");
		await ctrl.archive("tag-4");
		expect(ctrl.notice.value?.title).toBe("#old-crypt-fees was already archived. Nothing changed.");
	});

	it("a stale or gone answer says so; a failed call keeps the row and returns focus to the button", async () => {
		const stale = await ready({}, (s) => ({
			...s,
			archiveTag: () => Promise.resolve({ kind: "stale", message: "Words." }),
		}));
		await stale.ctrl.archive("tag-1");
		expect(stale.ctrl.notice.value).toEqual({ kind: "gone", title: W.staleNoticeTitle, lines: ["Words."] });
		const gone = await ready({}, (s) => ({
			...s,
			archiveTag: () => Promise.resolve({ kind: "gone", message: "Gone." }),
		}));
		await gone.ctrl.restore("tag-4");
		expect(gone.ctrl.notice.value).toMatchObject({ title: W.goneTitle });
		const down = await ready({}, (s) => ({
			...s,
			archiveTag: () => Promise.reject(new DataSourceError("offline")),
		}));
		down.ctrl.openEdit("tag-1");
		await down.ctrl.archive("tag-1");
		expect(down.ctrl.notice.value).toMatchObject({ kind: "problem", lines: ["offline"] });
		expect(down.ctrl.focusTarget.value.id).toBe("archive:tag-1");
		expect(down.ctrl.editing.value).toMatchObject({ kind: "edit", id: "tag-1" });
		await down.ctrl.restore("tag-4");
		expect(down.ctrl.focusTarget.value.id).toBe("edit:tag-4");
		await down.ctrl.archive("tag-nope");
	});

	it("does nothing for a row that isn't there or while a write is on its way", async () => {
		const send = vi.fn();
		const { ctrl } = await ready({}, (s) => ({ ...s, archiveTag: send }));
		ctrl.askArchive("tag-1");
		ctrl.cancelArchive("tag-1");
		await ctrl.archive("tag-nope");
		expect(send).not.toHaveBeenCalled();
	});
});

describe("Undo after a change (the change notice)", () => {
	beforeEach(clearToasts);
	const last = () => changeToasts.value.toasts.at(-1);

	it("a changed label: says Saved with Undo, and Undo puts the old words back", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openEdit("tag-1");
		const before = mock.allTags().find((t) => t.id === "tag-1");
		ctrl.setField("label", "Something else entirely");
		await ctrl.save();
		expect(last()).toMatchObject({ phase: "offered", text: `Saved #${before?.name ?? ""}.` });
		await pressUndo(last()?.id ?? 0);
		expect(last()).toMatchObject({
			phase: "undone",
			text: `Undone. #${before?.name ?? ""} is back as it was.`,
		});
		expect(mock.allTags().find((t) => t.id === "tag-1")).toEqual(before);
		expect(names(ctrl)).toContain(before?.name);
	});

	it("a save that changed nothing offers no Undo", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("tag-1");
		await ctrl.save();
		expect(changeToasts.value.toasts).toEqual([]);
	});

	it("a new tag: Undo archives it, since a tag is never deleted", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openAdd();
		fill(ctrl, "pets", "Pets");
		await ctrl.save();
		expect(last()).toMatchObject({ phase: "offered", text: "Saved #pets." });
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toBe(`Undone. ${W.undoneCreate("#pets")}`);
		expect(mock.allTags().find((t) => t.name === "pets")?.archived).toBe(true);
	});

	it("archive says Deleted and Undo brings the tag back; restore says Saved and Undo archives it again", async () => {
		const { ctrl, mock } = await ready();
		await ctrl.archive("tag-3");
		expect(last()).toMatchObject({ kind: "deleted", phase: "offered", text: "Deleted #gift." });
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toBe(`Undone. ${W.undoneArchive("#gift")}`);
		expect(mock.allTags().find((t) => t.id === "tag-3")?.archived).toBe(false);
		await ctrl.restore("tag-4");
		expect(last()).toMatchObject({ kind: "saved", text: "Saved #old-crypt-fees." });
		await pressUndo(last()?.id ?? 0);
		expect(mock.allTags().find((t) => t.id === "tag-4")?.archived).toBe(true);
	});

	it("an archive that was already so offers no Undo", async () => {
		const { ctrl } = await ready();
		await ctrl.archive("tag-4");
		expect(changeToasts.value.toasts).toEqual([]);
	});

	it("Undo after someone else changed the row writes nothing and says so", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openEdit("tag-1");
		ctrl.setField("label", "Mine");
		await ctrl.save();
		const id = last()?.id ?? 0;
		// Someone else changes it afterwards.
		await mock.saveTag({
			...tagFormFor(mock.allTags().find((t) => t.id === "tag-1") ?? never()),
			id: "tag-1",
			basis: tagBasis(mock.allTags().find((t) => t.id === "tag-1") ?? never()),
			label: "Theirs",
			requestId: "other-0001",
		});
		await pressUndo(id);
		expect(last()).toMatchObject({
			phase: "failed",
			canRetry: false,
			text: `Couldn't undo. ${TOAST_WORDS.changedSince}`,
		});
		expect(mock.allTags().find((t) => t.id === "tag-1")?.label).toBe("Theirs");
	});

	it("Undo when the connection is down can be tried again", async () => {
		let down = false;
		const { ctrl, mock } = await ready({}, (s) => ({
			...s,
			saveTag: (body) => (down ? Promise.reject(new DataSourceError("offline")) : s.saveTag(body)),
		}));
		ctrl.openEdit("tag-1");
		ctrl.setField("label", "Mine");
		await ctrl.save();
		const id = last()?.id ?? 0;
		down = true;
		await pressUndo(id);
		expect(last()).toMatchObject({ phase: "failed", canRetry: true, text: "Couldn't undo. offline" });
		down = false;
		await pressUndo(id);
		expect(last()?.phase).toBe("undone");
		expect(mock.allTags().find((t) => t.id === "tag-1")?.label).not.toBe("Mine");
	});
});

function never(): never {
	throw new Error("no such tag");
}
