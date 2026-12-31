import { effect } from "@preact/signals";
import { describe, expect, it } from "vitest";
import { parseIsoDate } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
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

async function readyMember() {
	const mock = createMockDataSource({ now: demoNow, as: "member" });
	const ctrl = createLedgerController(mock, ids());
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

describe("a locked bank line with no envelope (a member)", () => {
	it("opens its envelope, saves it with nothing else changed, and the line then shows it", async () => {
		const { ctrl } = await readyMember();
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
		const { ctrl } = await readyMember();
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

	it("a locked transaction says why it can't be removed instead of asking", async () => {
		const { ctrl } = await ready();
		ctrl.openEntry(entryOf(ctrl, "Graveside Grocer", "2026-12-01"));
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
	it("an Add leaves no edit line behind, and Remove pressed for a locked transaction sends nothing", async () => {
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
		ctrl.openEntry(entryOf(ctrl, "Graveside Grocer", "2026-12-01"));
		await ctrl.removeIt();
		expect(sent).toHaveLength(0);
		expect(ctrl.confirmRemove.value).toBe(false);
		expect(ctrl.eNotice.value).toMatchObject({ kind: "problem" });
	});
});

describe("unlock and lock again (MR-140)", () => {
	const GROCER = ["Graveside Grocer", "2026-12-01"] as const;
	const formOf = (ctrl: LedgerController) =>
		ctrl.load.value.kind === "ready" ? ctrl.load.value.edit : undefined;

	it("asks first: nothing is written until Yes, and Keep it locked leaves the line locked", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openEntry(entryOf(ctrl, ...GROCER));
		expect(formOf(ctrl)?.lock?.kind).toBe("unlock");
		ctrl.askUnlock();
		expect(ctrl.confirmUnlock.value).toBe(true);
		expect(mock.ledgerAudit()).toEqual([]);
		ctrl.keepLocked();
		expect(ctrl.confirmUnlock.value).toBe(false);
		expect(mock.ledgerAudit()).toEqual([]);
		expect(formOf(ctrl)?.mode).toBe("locked");
	});

	it("Yes opens the line in the same form, says so in a lock notice with no Undo, and writes one audit line", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openEntry(entryOf(ctrl, ...GROCER));
		ctrl.askUnlock();
		const seq = ctrl.eNoticeSeq.value;
		await ctrl.unlockIt();
		expect(ctrl.confirmUnlock.value).toBe(false);
		expect(ctrl.locking.value).toBe(false);
		expect(ctrl.eNotice.value).toMatchObject({ kind: "lock" });
		expect(ctrl.eNotice.value).not.toHaveProperty("undoId");
		expect(ctrl.eNoticeSeq.value).toBe(seq + 1);
		expect(ctrl.editId.value).toBeDefined();
		expect(formOf(ctrl)).toMatchObject({
			mode: "open",
			lock: { kind: "relock" },
			amount: { editable: false },
		});
		expect(ctrl.eStatus.value).toBe("posted");
		expect(mock.ledgerAudit()).toEqual(["Unlocked on the Lynx Ledger."]);
		expect(entryOf(ctrl, ...GROCER).unlocked).toBe(true);
		expect(entryOf(ctrl, ...GROCER).lock).toBe(false);
	});

	it("Lock it again puts the lock back, after the unlocked line's own edit", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openEntry(entryOf(ctrl, ...GROCER));
		ctrl.askUnlock();
		await ctrl.unlockIt();
		ctrl.setEditNote("Graveside Grocer - party");
		await ctrl.saveEdit();
		expect(ctrl.eNotice.value).toMatchObject({ kind: "saved" });
		ctrl.openEntry(entryOf(ctrl, "Graveside Grocer - party", "2026-12-01"));
		await ctrl.relockIt();
		expect(ctrl.eNotice.value).toMatchObject({ kind: "lock" });
		expect(formOf(ctrl)).toMatchObject({ mode: "locked", lock: { kind: "unlock" } });
		expect(entryOf(ctrl, "Graveside Grocer - party", "2026-12-01").lock).toBe(true);
		expect(mock.ledgerAudit()).toEqual([
			"Unlocked on the Lynx Ledger.",
			"Edited on the Lynx Ledger.",
			"Locked again on the Lynx Ledger.",
		]);
	});

	it("a member has no lock controls, and asking says only the admin can, by name", async () => {
		const mock = createMockDataSource({ now: demoNow, as: "member" });
		const ctrl = createLedgerController(mock, ids());
		await ctrl.start();
		ctrl.openEntry(entryOf(ctrl, ...GROCER));
		expect(formOf(ctrl)?.lock).toBeUndefined();
		ctrl.askUnlock();
		expect(ctrl.confirmUnlock.value).toBe(false);
		expect(ctrl.eNotice.value).toEqual({ kind: "problem", text: "Only Gomez can do that." });
		await ctrl.unlockIt();
		expect(mock.ledgerAudit()).toEqual([]);
	});

	it("a line that isn't locked can't be unlocked: the refusal is said in words", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openEntry(entryOf(ctrl, "Lurch Hardware"));
		expect(formOf(ctrl)?.lock).toBeUndefined();
		ctrl.askUnlock();
		expect(ctrl.confirmUnlock.value).toBe(false);
		expect(ctrl.eNotice.value).toMatchObject({ kind: "problem" });
		await ctrl.relockIt();
		expect(ctrl.eNotice.value).toMatchObject({ kind: "problem" });
		expect(mock.ledgerAudit()).toEqual([]);
	});

	it("while it is out, another form, Add and a second press do nothing", async () => {
		const h = hold();
		let calls = 0;
		const { ctrl } = await ready((m) => ({
			...m,
			unlockTransaction: async (request) => {
				calls += 1;
				await h.gate;
				return m.unlockTransaction(request);
			},
		}));
		ctrl.openEntry(entryOf(ctrl, ...GROCER));
		ctrl.askUnlock();
		const first = ctrl.unlockIt();
		await tick();
		expect(ctrl.locking.value).toBe(true);
		void ctrl.unlockIt();
		ctrl.openEntry(entryOf(ctrl, "Gloom Coffee"));
		ctrl.openAdd();
		expect(ctrl.editId.value).toBe(entryOf(ctrl, ...GROCER).id);
		expect(ctrl.addOpen.value).toBe(false);
		h.release();
		await first;
		expect(calls).toBe(1);
		expect(ctrl.locking.value).toBe(false);
	});

	it("a server that can't be reached says the lock was not changed, keeps the question up and the same press on retry", async () => {
		const sent: string[] = [];
		let fail = true;
		const { ctrl } = await ready((m) => ({
			...m,
			unlockTransaction: (request) => {
				sent.push(request.requestId);
				return fail ? Promise.reject(new Error("lost")) : m.unlockTransaction(request);
			},
		}));
		ctrl.openEntry(entryOf(ctrl, ...GROCER));
		ctrl.askUnlock();
		await ctrl.unlockIt();
		expect(ctrl.eNotice.value).toEqual({
			kind: "problem",
			text: "Couldn't reach the server, so the lock was not changed. Try again.",
		});
		expect(ctrl.confirmUnlock.value).toBe(true);
		fail = false;
		await ctrl.unlockIt();
		expect(sent[1]).toBe(sent[0]);
		expect(ctrl.eNotice.value).toMatchObject({ kind: "lock" });
	});

	it("a refusal from the source (changed by someone else) is said and the question goes", async () => {
		const { ctrl } = await ready((m) => ({
			...m,
			unlockTransaction: () =>
				Promise.resolve({ ok: false as const, message: "That line is already unlocked." }),
		}));
		ctrl.openEntry(entryOf(ctrl, ...GROCER));
		ctrl.askUnlock();
		await ctrl.unlockIt();
		expect(ctrl.confirmUnlock.value).toBe(false);
		expect(ctrl.eNotice.value).toEqual({ kind: "problem", text: "That line is already unlocked." });
	});

	it("closing the form drops the question", async () => {
		const { ctrl } = await ready();
		ctrl.openEntry(entryOf(ctrl, ...GROCER));
		ctrl.askUnlock();
		ctrl.closeEdit();
		expect(ctrl.confirmUnlock.value).toBe(false);
	});
});

describe("the admin fixes a locked line's envelope and note (MR-141)", () => {
	const GROCER = ["Graveside Grocer", "2026-12-01"] as const;
	const formOf = (ctrl: LedgerController) =>
		ctrl.load.value.kind === "ready" ? ctrl.load.value.edit : undefined;

	it("opens the envelope and the note on a locked line that has both, with no unlock step", async () => {
		const { ctrl } = await ready();
		ctrl.openEntry(entryOf(ctrl, ...GROCER));
		expect(formOf(ctrl)).toMatchObject({
			mode: "locked",
			envelope: { editable: true },
			note: { editable: true },
			amount: { editable: false },
			day: { editable: false },
			lock: { kind: "unlock" },
		});
		expect(ctrl.confirmUnlock.value).toBe(false);
	});

	it("one Save writes both, the line stays locked and on its day, focus goes back to its button, and one audit line says so", async () => {
		const { ctrl, mock } = await ready();
		const before = entryOf(ctrl, ...GROCER);
		ctrl.openEntry(before);
		ctrl.setEditEnvelope("shopping");
		ctrl.setEditNote("Graveside Grocer - party");
		await ctrl.saveEdit();
		expect(ctrl.eErrors.value).toEqual({});
		expect(ctrl.eNotice.value).toMatchObject({ kind: "saved" });
		expect(ctrl.editId.value).toBeUndefined();
		expect(ctrl.eFocus.value).toMatchObject({ target: "entry", entryId: before.id });
		const after = entryOf(ctrl, "Graveside Grocer - party", "2026-12-01");
		expect(after).toMatchObject({ envelope: "Shopping", lock: true, unlocked: false });
		expect(mock.ledgerAudit()).toEqual(["Envelope or note fixed on a locked line on the Lynx Ledger."]);
	});

	it("takes the envelope off again", async () => {
		const { ctrl } = await ready();
		ctrl.openEntry(entryOf(ctrl, ...GROCER));
		ctrl.setEditEnvelope("");
		await ctrl.saveEdit();
		expect(ctrl.eNotice.value).toMatchObject({ kind: "saved" });
		expect(entryOf(ctrl, ...GROCER).envelope).toBeUndefined();
	});

	it("says a note's #tag that disagrees with the envelope, on the note, and writes nothing", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openEntry(entryOf(ctrl, ...GROCER));
		ctrl.setEditNote("Graveside Grocer #shopping");
		await ctrl.saveEdit();
		expect(ctrl.eErrors.value.note).toContain("don't match");
		expect(ctrl.eInvalid.value?.field).toBe("note");
		expect(mock.ledgerAudit()).toEqual([]);
	});

	it("a retry of the same press writes once", async () => {
		const sent: string[] = [];
		let fail = true;
		const { ctrl, mock } = await ready((m) => ({
			...m,
			setPrivate: (request) => {
				sent.push(request.requestId);
				return fail ? Promise.reject(new Error("lost")) : m.setPrivate(request);
			},
		}));
		ctrl.openEntry(entryOf(ctrl, ...GROCER));
		ctrl.setEditEnvelope("shopping");
		await ctrl.saveEdit();
		expect(ctrl.eNotice.value).toMatchObject({ kind: "problem" });
		fail = false;
		await ctrl.saveEdit();
		expect(sent[1]).toBe(sent[0]);
		expect(mock.ledgerAudit()).toHaveLength(1);
	});

	it("a member's form for the same line stays as it was: nothing open", async () => {
		const { ctrl } = await readyMember();
		ctrl.openEntry(entryOf(ctrl, ...GROCER));
		expect(formOf(ctrl)).toMatchObject({ envelope: { editable: false }, note: { editable: false } });
	});
});

describe("a 409 on a lock change or a Save reads the page again (stale line)", () => {
	const GROCER = ["Graveside Grocer", "2026-12-01"] as const;
	const STALE = "That transaction changed while you were saving. Reload the page.";

	it("an unlock that lost: the page is read again, the question goes, the form takes the line as it is, the stale words are said, the next press is new", async () => {
		let reads = 0;
		const sent: string[] = [];
		const { ctrl } = await ready((m) => ({
			...m,
			ledgerSnapshot: () => {
				reads += 1;
				return m.ledgerSnapshot();
			},
			unlockTransaction: (request) => {
				sent.push(request.requestId);
				return Promise.reject(new DataSourceError(STALE, { status: 409 }));
			},
		}));
		ctrl.openEntry(entryOf(ctrl, ...GROCER));
		ctrl.setEditNote("Typed but not saved");
		ctrl.askUnlock();
		const readsBefore = reads;
		await ctrl.unlockIt();
		expect(reads).toBe(readsBefore + 1);
		expect(ctrl.confirmUnlock.value).toBe(false);
		expect(ctrl.eNotice.value).toEqual({ kind: "problem", text: STALE });
		expect(ctrl.eNote.value).toBe("Graveside Grocer");
		ctrl.askUnlock();
		await ctrl.unlockIt();
		expect(sent[1]).not.toBe(sent[0]);
	});

	it("a Save that lost: the page is read again and what was typed stays", async () => {
		let reads = 0;
		const { ctrl } = await ready((m) => ({
			...m,
			ledgerSnapshot: () => {
				reads += 1;
				return m.ledgerSnapshot();
			},
			setPrivate: () => Promise.reject(new DataSourceError(STALE, { status: 409 })),
		}));
		ctrl.openEntry(entryOf(ctrl, ...GROCER));
		ctrl.setEditNote("Still typed");
		const readsBefore = reads;
		await ctrl.saveEdit();
		expect(reads).toBe(readsBefore + 1);
		expect(ctrl.eNotice.value).toEqual({ kind: "problem", text: STALE });
		expect(ctrl.eNote.value).toBe("Still typed");
		expect(ctrl.editId.value).toBeDefined();
	});

	it("any other failure is said in words and reads nothing again", async () => {
		let reads = 0;
		const { ctrl } = await ready((m) => ({
			...m,
			ledgerSnapshot: () => {
				reads += 1;
				return m.ledgerSnapshot();
			},
			unlockTransaction: () => Promise.reject(new DataSourceError("Server said no.", { status: 500 })),
		}));
		ctrl.openEntry(entryOf(ctrl, ...GROCER));
		ctrl.askUnlock();
		const readsBefore = reads;
		await ctrl.unlockIt();
		expect(reads).toBe(readsBefore);
		expect(ctrl.confirmUnlock.value).toBe(true);
		expect(ctrl.eNotice.value).toEqual({ kind: "problem", text: "Server said no." });
	});
});

describe("changing whose it is", () => {
	const ownerOfEntry = async (mock: MockDataSource, id: string) =>
		(await mock.ledgerSnapshot()).entryFacts.find((f) => f.entryId === id)?.ownerId;

	it("saves the person picked, and Undo puts the old one back", async () => {
		const { ctrl, mock } = await ready();
		const entry = entryOf(ctrl, "Lurch Hardware");
		const before = await ownerOfEntry(mock, entry.id);
		ctrl.openEntry(entry);
		expect(ctrl.eOwner.value).toBe("");
		ctrl.setEditOwner("morticia");
		await ctrl.saveEdit();
		expect(await ownerOfEntry(mock, entry.id)).toBe("morticia");
		const said = ctrl.eNotice.value;
		if (said?.kind !== "saved") throw new Error("not saved");
		await ctrl.undoEdit(said.undoId);
		expect(await ownerOfEntry(mock, entry.id)).toBe(before);
	});

	it("drops the pick when the line has closed since (a pull made it Pending), so Save isn't stuck", async () => {
		let pending = false;
		const sent: (string | undefined)[] = [];
		const { ctrl } = await ready((m) => ({
			...m,
			ledgerSnapshot: async () => {
				const s = await m.ledgerSnapshot();
				if (!pending) return s;
				const entries = s.ledger.entries.map((e) =>
					e.note === "Lurch Hardware" ? { ...e, status: "pending" as const } : e,
				);
				return { ...s, ledger: { ...s.ledger, entries } };
			},
			editTransaction: (request) => {
				sent.push(request.ownerId);
				pending = true;
				return Promise.reject(new DataSourceError("Changed.", { status: 409 }));
			},
		}));
		ctrl.openEntry(entryOf(ctrl, "Lurch Hardware"));
		ctrl.setEditOwner("morticia");
		await ctrl.saveEdit();
		await ctrl.saveEdit();
		expect(sent).toEqual(["morticia", undefined]);
	});

	it("starts each transaction with nobody picked", async () => {
		const { ctrl } = await ready();
		ctrl.openEntry(entryOf(ctrl, "Lurch Hardware"));
		ctrl.setEditOwner("morticia");
		ctrl.closeEdit();
		ctrl.openEntry(entryOf(ctrl, "Lurch Hardware"));
		expect(ctrl.eOwner.value).toBe("");
	});
});
