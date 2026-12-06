import { effect } from "@preact/signals";
import { describe, expect, it } from "vitest";
import { parseIsoDate } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import type { DataSource } from "../src/data/data-source.ts";
import { createMockDataSource, type MockDataSource } from "../src/data/mock-data-source.ts";
import { createLedgerController, type LedgerController } from "../src/pages/ledger/ledger-controller.ts";

// Editing one transaction on the controller: the order of what the page says, and what is ignored while a write is out.

const ids = (): (() => string) => {
	let n = 0;
	return () => `req-${String((n += 1))}`;
};

/** A hold that waits for release(), so a test can act while a call is out. */
const hold = () => {
	let release: () => void = () => undefined;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	return {
		gate,
		release: () => {
			release();
		},
	};
};

async function ready(wrap: (mock: MockDataSource) => DataSource = (m) => m) {
	const mock = createMockDataSource({ now: demoNow, as: "admin" });
	const ctrl = createLedgerController(wrap(mock), ids());
	await ctrl.start();
	return { ctrl, mock };
}

const entryOf = (ctrl: LedgerController, name: string, date = "2026-12-03") => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error("not ready");
	const found = state.view.columns
		.flatMap((c) => c.entries)
		.find((e) => e.name === name && e.date === parseIsoDate(date));
	if (found === undefined) throw new Error(`no entry ${name}`);
	return found;
};
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("what the page says after a Remove", () => {
	it("says only that it was removed: no 'isn't there any more' on the way", async () => {
		const { ctrl } = await ready();
		const said: (string | undefined)[] = [];
		const stop = effect(() => {
			said.push(ctrl.eNotice.value?.kind);
		});
		ctrl.openEntry(entryOf(ctrl, "Gloom Coffee"));
		ctrl.askRemove();
		const seqBefore = ctrl.eNoticeSeq.value;
		await ctrl.removeIt();
		stop();
		expect(said.filter((s) => s !== undefined)).toEqual(["removed"]);
		expect(ctrl.eNoticeSeq.value).toBe(seqBefore + 1);
		expect(ctrl.editId.value).toBeUndefined();
		expect(ctrl.eFocus.value).toMatchObject({ target: "status" });
	});

	it("keeps the form on screen until the notice is ready, so the status line is never rebuilt", async () => {
		const { ctrl } = await ready();
		ctrl.openEntry(entryOf(ctrl, "Gloom Coffee"));
		ctrl.askRemove();
		const forms: (boolean | undefined)[] = [];
		const stop = effect(() => {
			const s = ctrl.load.value;
			forms.push(s.kind === "ready" ? s.edit !== undefined || ctrl.eNotice.value !== undefined : undefined);
		});
		await ctrl.removeIt();
		stop();
		expect(forms.every((shown) => shown === true)).toBe(true);
	});
});

describe("a locked bank line with no envelope", () => {
	it("opens its envelope, saves it with nothing else changed, and the line then shows it", async () => {
		const { ctrl } = await ready();
		ctrl.openEntry(entryOf(ctrl, "Hearse insurance", "2026-12-02"));
		const form = ctrl.load.value.kind === "ready" ? ctrl.load.value.edit : undefined;
		expect(form).toMatchObject({ mode: "locked", envelope: { editable: true }, note: { editable: false } });
		expect(ctrl.eEnvelope.value).toBe("");
		ctrl.setEditEnvelope("groceries");
		await ctrl.saveEdit();
		expect(ctrl.eErrors.value).toEqual({});
		expect(ctrl.eNotice.value).toMatchObject({ kind: "saved" });
		const after = entryOf(ctrl, "Hearse insurance", "2026-12-02");
		expect(after.envelope).toBe("Groceries");
		expect(after.lock).toBe(true);
	});

	it("keeps the envelope closed on a locked line that has one", async () => {
		const { ctrl } = await ready();
		ctrl.openEntry(entryOf(ctrl, "Graveside Grocer", "2026-12-01"));
		const form = ctrl.load.value.kind === "ready" ? ctrl.load.value.edit : undefined;
		expect(form?.mode).toBe("locked");
		expect(form?.envelope.editable).toBe(false);
	});
});

describe("while a write is out", () => {
	const holdEdit = async () => {
		const h = hold();
		const made = await ready((m) => ({
			...m,
			editTransaction: async (request) => {
				await h.gate;
				return m.editTransaction(request);
			},
		}));
		return { ...made, release: h.release };
	};

	it("pressing another transaction or Add does nothing until the Save has answered", async () => {
		const { ctrl, release } = await holdEdit();
		ctrl.openEntry(entryOf(ctrl, "Lurch Hardware"));
		ctrl.setEditAmount("35.00");
		const saving = ctrl.saveEdit();
		await tick();
		expect(ctrl.saving.value).toBe(true);
		ctrl.openEntry(entryOf(ctrl, "Gloom Coffee"));
		expect(ctrl.editId.value).toBe(entryOf(ctrl, "Lurch Hardware").id);
		ctrl.openAdd();
		expect(ctrl.addOpen.value).toBe(false);
		expect(ctrl.editId.value).toBeDefined();
		release();
		await saving;
		expect(ctrl.eNotice.value?.kind).toBe("saved");
		ctrl.openEntry(entryOf(ctrl, "Gloom Coffee"));
		expect(ctrl.editId.value).toBe(entryOf(ctrl, "Gloom Coffee").id);
	});

	it("pressing another transaction does nothing while a Remove is out", async () => {
		const h = hold();
		const { ctrl } = await ready((m) => ({
			...m,
			removeTransaction: async (request) => {
				await h.gate;
				return m.removeTransaction(request);
			},
		}));
		ctrl.openEntry(entryOf(ctrl, "Gloom Coffee"));
		ctrl.askRemove();
		const removing = ctrl.removeIt();
		await tick();
		expect(ctrl.removing.value).toBe(true);
		const open = ctrl.editId.value;
		ctrl.openEntry(entryOf(ctrl, "Lurch Hardware"));
		ctrl.openAdd();
		expect(ctrl.editId.value).toBe(open);
		expect(ctrl.addOpen.value).toBe(false);
		h.release();
		await removing;
		expect(ctrl.eNotice.value?.kind).toBe("removed");
	});

	it("pressing another transaction or Add does nothing while an Undo is out", async () => {
		const h = hold();
		const { ctrl } = await ready((m) => ({
			...m,
			undoLedgerChange: async (undoId, requestId) => {
				await h.gate;
				return m.undoLedgerChange(undoId, requestId);
			},
		}));
		ctrl.openEntry(entryOf(ctrl, "Lurch Hardware"));
		ctrl.setEditAmount("35.00");
		await ctrl.saveEdit();
		const notice = ctrl.eNotice.value;
		if (notice?.kind !== "saved") throw new Error("not saved");
		const undoing = ctrl.undoEdit(notice.undoId);
		await tick();
		expect(ctrl.eUndoing.value).toBe(notice.undoId);
		ctrl.openEntry(entryOf(ctrl, "Gloom Coffee"));
		ctrl.openAdd();
		expect(ctrl.editId.value).toBeUndefined();
		expect(ctrl.addOpen.value).toBe(false);
		h.release();
		await undoing;
		expect(ctrl.eNotice.value?.kind).toBe("undone");
	});

	it("a Close pressed while the Save is out is left alone: the answer is still said, and focus stays where it went", async () => {
		const { ctrl, release } = await holdEdit();
		ctrl.openEntry(entryOf(ctrl, "Lurch Hardware"));
		ctrl.setEditAmount("35.00");
		const saving = ctrl.saveEdit();
		await tick();
		ctrl.closeEdit();
		const focus = ctrl.eFocus.value;
		expect(ctrl.editId.value).toBeUndefined();
		release();
		await saving;
		expect(ctrl.eNotice.value?.kind).toBe("saved");
		expect(ctrl.eFocus.value).toBe(focus);
		expect(ctrl.editId.value).toBeUndefined();
	});
});

describe("an old line does not come back", () => {
	it("opening the Add form takes away the 'Saved' line, so it can't show again later", async () => {
		const { ctrl } = await ready();
		ctrl.openEntry(entryOf(ctrl, "Lurch Hardware"));
		ctrl.setEditAmount("35.00");
		await ctrl.saveEdit();
		expect(ctrl.eNotice.value?.kind).toBe("saved");
		ctrl.openAdd();
		expect(ctrl.eNotice.value).toBeUndefined();
		ctrl.closeAdd();
		expect(ctrl.eNotice.value).toBeUndefined();
	});
});

describe("request ids", () => {
	it("Keep it makes a new id, so a later Save after a Remove that was refused is a new press", async () => {
		const sent: { kind: string; id: string }[] = [];
		const { ctrl } = await ready((m) => ({
			...m,
			editTransaction: (request) => {
				sent.push({ kind: "edit", id: request.requestId });
				return m.editTransaction(request);
			},
			removeTransaction: (request) => {
				sent.push({ kind: "remove", id: request.requestId });
				return Promise.resolve({ ok: false as const, message: "Not now." });
			},
		}));
		ctrl.openEntry(entryOf(ctrl, "Lurch Hardware"));
		ctrl.askRemove();
		await ctrl.removeIt();
		ctrl.setEditAmount("35.00");
		await ctrl.saveEdit();
		expect(sent.map((s) => s.kind)).toEqual(["remove", "edit"]);
		expect(sent[1]?.id).not.toBe(sent[0]?.id);
	});

	it("Keep it, after a Remove whose answer was lost, makes the next Save a new press", async () => {
		const sent: { kind: string; id: string }[] = [];
		const { ctrl } = await ready((m) => ({
			...m,
			editTransaction: (request) => {
				sent.push({ kind: "edit", id: request.requestId });
				return m.editTransaction(request);
			},
			removeTransaction: (request) => {
				sent.push({ kind: "remove", id: request.requestId });
				return Promise.reject(new Error("lost"));
			},
		}));
		ctrl.openEntry(entryOf(ctrl, "Lurch Hardware"));
		ctrl.askRemove();
		await ctrl.removeIt();
		expect(ctrl.confirmRemove.value).toBe(true);
		// Yes again is the same press (a retry of a lost answer), so it reuses the id.
		await ctrl.removeIt();
		expect(sent[1]?.id).toBe(sent[0]?.id);
		ctrl.keepIt();
		ctrl.setEditAmount("35.00");
		await ctrl.saveEdit();
		const edit = sent.find((s) => s.kind === "edit");
		expect(edit?.id).toBeDefined();
		expect(edit?.id).not.toBe(sent[0]?.id);
	});
});

describe("what is on screen while a write is being finished", () => {
	it("a Save's form shows the fresh numbers while the page reads again, and the line has no 'out of date' on it", async () => {
		const { ctrl } = await ready();
		ctrl.openEntry(entryOf(ctrl, "Lurch Hardware"));
		ctrl.setEditAmount("35.00");
		const amounts: (string | undefined)[] = [];
		const stop = effect(() => {
			const s = ctrl.load.value;
			amounts.push(s.kind === "ready" ? s.edit?.values.amountText : undefined);
		});
		await ctrl.saveEdit();
		stop();
		const shown = amounts.filter((a) => a !== undefined);
		expect(shown.at(-1)).toBe("35.00");
		expect(ctrl.eNotice.value?.text).not.toContain("out of date");
	});

	it("a transaction that is gone when the page reads again (not after a write of its own) closes its form and says so", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openEntry(entryOf(ctrl, "Lurch Hardware"));
		ctrl.setEditAmount("35.00");
		await ctrl.saveEdit();
		const notice = ctrl.eNotice.value;
		if (notice?.kind !== "saved") throw new Error("not saved");
		const gloom = entryOf(ctrl, "Gloom Coffee");
		ctrl.openEntry(gloom);
		await mock.removeTransaction({ entryId: gloom.id, requestId: "elsewhere" });
		const said: string[] = [];
		const stop = effect(() => {
			said.push(ctrl.eNotice.value?.text ?? "");
		});
		await ctrl.undoEdit(notice.undoId);
		stop();
		expect(ctrl.editId.value).toBeUndefined();
		expect(said.some((t) => t.includes("isn't there any more"))).toBe(true);
	});
});

describe("the guards on Add, Remove and Keep it", () => {
	it("pressing a transaction does nothing while an Add is out", async () => {
		const h = hold();
		const { ctrl } = await ready((m) => ({
			...m,
			addTransaction: async (request) => {
				await h.gate;
				return m.addTransaction(request);
			},
		}));
		ctrl.openAdd();
		ctrl.setAmount("6.40");
		ctrl.setNote("Tea");
		const adding = ctrl.add();
		await tick();
		ctrl.openEntry(entryOf(ctrl, "Lurch Hardware"));
		expect(ctrl.editId.value).toBeUndefined();
		expect(ctrl.addOpen.value).toBe(true);
		h.release();
		await adding;
	});

	it("Keep it shuts the confirm box, and Remove with nothing open does nothing", async () => {
		const { ctrl } = await ready();
		ctrl.askRemove();
		await ctrl.removeIt();
		expect(ctrl.confirmRemove.value).toBe(false);
		expect(ctrl.eNotice.value).toBeUndefined();
		ctrl.openEntry(entryOf(ctrl, "Lurch Hardware"));
		ctrl.askRemove();
		expect(ctrl.confirmRemove.value).toBe(true);
		ctrl.keepIt();
		expect(ctrl.confirmRemove.value).toBe(false);
		expect(ctrl.eNotice.value).toBeUndefined();
	});

	it("a Pending transaction says why it can't be removed instead of asking", async () => {
		const { ctrl } = await ready();
		ctrl.openEntry(entryOf(ctrl, "The Raven's Roost", "2026-12-02"));
		ctrl.askRemove();
		expect(ctrl.confirmRemove.value).toBe(false);
		expect(ctrl.eNotice.value).toMatchObject({ kind: "problem" });
	});

	it("a second press of Yes while the Remove is out sends nothing more", async () => {
		const sent: string[] = [];
		const h = hold();
		const { ctrl } = await ready((m) => ({
			...m,
			removeTransaction: async (request) => {
				sent.push(request.requestId);
				await h.gate;
				return m.removeTransaction(request);
			},
		}));
		ctrl.openEntry(entryOf(ctrl, "Gloom Coffee"));
		ctrl.askRemove();
		const first = ctrl.removeIt();
		await tick();
		await ctrl.removeIt();
		expect(sent).toHaveLength(1);
		h.release();
		await first;
	});

	it("a Remove the source refuses says so in its words, closes the box and keeps the form", async () => {
		const { ctrl } = await ready((m) => ({
			...m,
			removeTransaction: () => Promise.resolve({ ok: false as const, message: "Not now." }),
		}));
		ctrl.openEntry(entryOf(ctrl, "Lurch Hardware"));
		ctrl.askRemove();
		await ctrl.removeIt();
		expect(ctrl.eNotice.value).toMatchObject({ kind: "problem", text: "Not now." });
		expect(ctrl.confirmRemove.value).toBe(false);
		expect(ctrl.editId.value).toBeDefined();
	});
});

describe("the page reads again without a form open", () => {
	it("an Add leaves no edit line behind, and Remove pressed for a Pending transaction sends nothing", async () => {
		const sent: string[] = [];
		const { ctrl } = await ready((m) => ({
			...m,
			removeTransaction: (request) => {
				sent.push(request.requestId);
				return m.removeTransaction(request);
			},
		}));
		ctrl.openAdd();
		ctrl.setAmount("6.40");
		ctrl.setNote("Tea");
		await ctrl.add();
		expect(ctrl.notice.value?.kind).toBe("added");
		expect(ctrl.eNotice.value).toBeUndefined();
		ctrl.openEntry(entryOf(ctrl, "The Raven's Roost", "2026-12-02"));
		await ctrl.removeIt();
		expect(sent).toHaveLength(0);
		expect(ctrl.confirmRemove.value).toBe(false);
		expect(ctrl.eNotice.value).toMatchObject({ kind: "problem" });
	});
});
