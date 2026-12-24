import { RECEIPT_FILE_WORDS, RECEIPT_MAX_LINES, RECEIPT_WORDS } from "@home-budget/core";
import { describe, expect, it } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import {
	PHOTO_MAX_SIDE,
	photoSize,
	prepareReceiptFile,
	type Prepared,
} from "../src/pages/receipts/prepare-file.ts";
import { createReceiptsController } from "../src/pages/receipts/receipts-controller.ts";
import { RECEIPTS_WORDS as W } from "../src/pages/receipts/receipts-words.ts";

/** The first bytes of a PNG and one more, which is all the mock checks. */
const PNG = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0));
const GOOD: Prepared = { ok: true, type: "image/png", data: PNG };
const A_FILE = new File(["x"], "slip.png", { type: "image/png" });

const counter = () => {
	let n = 0;
	return () => `request-${String((n += 1)).padStart(4, "0")}`;
};

async function ready(
	options: MockOptions = {},
	wrap: (source: DataSource) => DataSource = (s) => s,
	prepared: Prepared = GOOD,
) {
	const mock = createMockDataSource({ as: "member", receipts: "list", ...options });
	const source = wrap(mock);
	const ctrl = createReceiptsController(source, counter(), () => Promise.resolve(prepared));
	await ctrl.start();
	return { ctrl, mock, source };
}
type Ctrl = Awaited<ReturnType<typeof ready>>["ctrl"];

const toCheck = (ctrl: Ctrl): string[] => ctrl.page()?.toCheck.map((r) => r.id) ?? [];
const saved = (ctrl: Ctrl): string[] => ctrl.page()?.saved.map((r) => r.id) ?? [];
const input = (ctrl: Ctrl) => {
	const form = ctrl.form.value;
	if (form === undefined) throw new Error("no form");
	return form.input;
};
const errors = (ctrl: Ctrl) => ctrl.form.value?.errors ?? {};

/** A typed receipt that adds up. */
const fill = (ctrl: Ctrl): void => {
	ctrl.openTyped();
	ctrl.setField("store", "Night Market");
	ctrl.setField("date", "2026-12-01");
	ctrl.setField("total", "5.00");
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("loading", () => {
	it("starts loading, then ready, and builds the page once for the same data", async () => {
		const ctrl = createReceiptsController(createMockDataSource({ as: "member", receipts: "list" }));
		expect(ctrl.load.value.kind).toBe("loading");
		expect(ctrl.page()).toBeUndefined();
		await ctrl.start();
		expect(toCheck(ctrl)).toEqual(["receipt-hardware"]);
		expect(saved(ctrl)).toEqual(["receipt-toys", "receipt-apothecary"]);
		expect(ctrl.page()).toBe(ctrl.page());
	});

	it("a source that can't be read is an error with its words, and a retry recovers", async () => {
		const down = await ready({ scenario: "error" });
		expect(down.ctrl.load.value).toEqual({ kind: "error", message: "Can't reach the server right now." });
		const good = createMockDataSource({ as: "member" });
		let calls = 0;
		const ctrl = createReceiptsController({
			...good,
			receipts: () => (calls++ === 0 ? Promise.reject(new Error("boom")) : good.receipts()),
		});
		await ctrl.start();
		expect(ctrl.load.value).toEqual({ kind: "error", message: W.unreadable });
		await ctrl.start();
		expect(ctrl.load.value.kind).toBe("ready");
	});

	it("nothing can be added or typed before the list is there", async () => {
		const ctrl = createReceiptsController(createMockDataSource({ as: "member" }));
		ctrl.openTyped();
		await ctrl.addFile(A_FILE);
		expect(ctrl.form.value).toBeUndefined();
		expect(ctrl.notice.value).toBeUndefined();
	});
});

describe("adding a photo or PDF", () => {
	it("sends it, has it read, and opens what was read to be checked, saving nothing", async () => {
		const { ctrl } = await ready({ receipts: "empty" });
		await ctrl.addFile(A_FILE);
		await tick();
		expect(ctrl.adding.value).toBe(false);
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: W.read });
		expect(input(ctrl)).toMatchObject({ store: "Crypt Hardware", total: "42.10", tax: "3.10", entryId: "" });
		expect(input(ctrl).lines).toHaveLength(2);
		expect(ctrl.form.value?.status).toBe("review");
		expect(ctrl.form.value?.picture).toEqual({
			kind: "ready",
			type: "image/png",
			url: `data:image/png;base64,${PNG}`,
		});
		expect(toCheck(ctrl)).toHaveLength(1);
		expect(saved(ctrl)).toEqual([]);
		expect(ctrl.focusTarget.value.id).toBe("form-heading");
	});

	it("a file that can't be made ready is said, and nothing is sent", async () => {
		let sent = 0;
		const { ctrl } = await ready(
			{},
			(s) => ({
				...s,
				uploadReceipt: (body) => {
					sent += 1;
					return s.uploadReceipt(body);
				},
			}),
			{ ok: false, message: W.fileUnreadable },
		);
		await ctrl.addFile(A_FILE);
		expect(sent).toBe(0);
		expect(ctrl.notice.value).toEqual({ kind: "refused", title: W.fileUnreadable });
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(ctrl.adding.value).toBe(false);
	});

	it("a file the server refuses is said, and no form opens", async () => {
		const { ctrl } = await ready({}, (s) => s, { ok: true, type: "application/pdf", data: PNG });
		await ctrl.addFile(A_FILE);
		expect(ctrl.notice.value).toEqual({ kind: "refused", title: RECEIPT_FILE_WORDS.type });
		expect(ctrl.form.value).toBeUndefined();
	});

	it("a send that fails is said, and picking the same file again is the same request", async () => {
		const ids: string[] = [];
		const { ctrl } = await ready({}, (s) => ({
			...s,
			uploadReceipt: (body) => {
				ids.push(body.requestId);
				return ids.length === 1 ? Promise.reject(new Error("offline")) : s.uploadReceipt(body);
			},
		}));
		await ctrl.addFile(A_FILE);
		expect(ctrl.notice.value).toEqual({ kind: "problem", title: W.problemAdd });
		expect(ctrl.adding.value).toBe(false);
		await ctrl.addFile(A_FILE);
		expect(ids[1]).toBe(ids[0]);
	});

	it("when the model can't read it, the empty form opens with the reason and one line to type", async () => {
		const { ctrl } = await ready({ receipts: "empty" }, (s) => ({
			...s,
			readReceipt: () => Promise.resolve({ kind: "resting", message: "Resting." }),
		}));
		await ctrl.addFile(A_FILE);
		expect(ctrl.notice.value).toEqual({ kind: "refused", title: "Resting." });
		expect(input(ctrl)).toMatchObject({ store: "", total: "", lines: [{ description: "", amount: "" }] });
	});

	it("when the reading call fails, the file is kept and can be typed in or read again", async () => {
		let calls = 0;
		const { ctrl } = await ready({ receipts: "empty" }, (s) => ({
			...s,
			readReceipt: (id, body) =>
				calls++ === 0 ? Promise.reject(new Error("slow")) : s.readReceipt(id, body),
		}));
		await ctrl.addFile(A_FILE);
		expect(ctrl.notice.value).toEqual({ kind: "problem", title: W.readFailed });
		const [id = ""] = toCheck(ctrl);
		ctrl.cancel();
		await ctrl.readAgain(id);
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: W.read });
		expect(input(ctrl).store).toBe("Crypt Hardware");
		expect(ctrl.adding.value).toBe(false);
	});

	it("one at a time: nothing else starts while a file is on its way, or while a form is open", async () => {
		let release: (() => void) | undefined;
		let sent = 0;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			uploadReceipt: async (body) => {
				sent += 1;
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				return s.uploadReceipt(body);
			},
		}));
		const first = ctrl.addFile(A_FILE);
		await tick();
		expect(ctrl.adding.value).toBe(true);
		await ctrl.addFile(A_FILE);
		ctrl.openTyped();
		ctrl.openCheck("receipt-toys");
		await ctrl.readAgain("receipt-toys");
		expect(ctrl.form.value).toBeUndefined();
		release?.();
		await first;
		expect(sent).toBe(1);
		expect(ctrl.form.value).toBeDefined();
		await ctrl.addFile(A_FILE);
		expect(sent).toBe(1);
	});

	it("reading again a receipt that isn't listed does nothing", async () => {
		const { ctrl } = await ready();
		await ctrl.readAgain("receipt-nope");
		expect(ctrl.notice.value).toBeUndefined();
	});
});

describe("the form", () => {
	it("opens a saved receipt with what it holds, and Cancel goes back to its button", async () => {
		const { ctrl } = await ready();
		ctrl.openCheck("receipt-toys");
		await tick();
		expect(input(ctrl)).toMatchObject({ store: "Spooky Toys", total: "32.50", entryId: "charge-toys" });
		expect(ctrl.form.value?.status).toBe("confirmed");
		expect(ctrl.form.value?.picture.kind).toBe("ready");
		ctrl.cancel();
		expect(ctrl.form.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("check:receipt-toys");
		ctrl.openCheck("receipt-nope");
		expect(ctrl.form.value).toBeUndefined();
	});

	it("a saved receipt opens with its own lines, with no picture when it has no file; a typed one starts with one empty line", async () => {
		const { ctrl } = await ready();
		ctrl.openCheck("receipt-apothecary");
		expect(ctrl.form.value?.picture).toEqual({ kind: "none" });
		expect(input(ctrl).lines).toHaveLength(1);
		ctrl.cancel();
		ctrl.openTyped();
		expect(input(ctrl).lines).toEqual([{ description: "", amount: "" }]);
		ctrl.cancel();
		expect(ctrl.focusTarget.value.id).toBe("type");
	});

	it("says when the picture can't be loaded, and ignores one that arrives after the form changed", async () => {
		const bad = await ready({}, (s) => ({ ...s, receiptFile: () => Promise.reject(new Error("no")) }));
		bad.ctrl.openCheck("receipt-toys");
		await tick();
		expect(bad.ctrl.form.value?.picture).toEqual({ kind: "failed" });
		let release: (() => void) | undefined;
		const slow = await ready({}, (s) => ({
			...s,
			receiptFile: async (id) => {
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				return s.receiptFile(id);
			},
		}));
		slow.ctrl.openCheck("receipt-toys");
		slow.ctrl.cancel();
		slow.ctrl.openTyped();
		release?.();
		await tick();
		expect(slow.ctrl.form.value?.picture).toEqual({ kind: "none" });
	});

	it("a new total or tax takes back 'save it anyway'; a new price does, a new name doesn't", async () => {
		const { ctrl } = await ready();
		fill(ctrl);
		for (const change of [
			() => {
				ctrl.setField("total", "6.00");
			},
			() => {
				ctrl.setField("tax", "1.00");
			},
			() => {
				ctrl.setLine(0, "amount", "2.00");
			},
			() => {
				ctrl.removeLine(0);
			},
		]) {
			ctrl.setField("acceptGap", true);
			change();
			expect(input(ctrl).acceptGap).toBe(false);
		}
		ctrl.addLine();
		ctrl.setField("acceptGap", true);
		ctrl.setLine(0, "description", "Candle");
		ctrl.setField("store", "Night Market 2");
		expect(input(ctrl).acceptGap).toBe(true);
	});

	it("typing clears that field's mistake only", async () => {
		const { ctrl } = await ready();
		ctrl.openTyped();
		ctrl.setLine(0, "amount", "nope");
		await ctrl.save();
		expect(Object.keys(errors(ctrl)).sort()).toEqual([
			"date",
			"line-0-amount",
			"line-0-description",
			"store",
			"total",
		]);
		expect(ctrl.focusTarget.value.id).toBe("summary");
		ctrl.setField("store", "Night Market");
		ctrl.setLine(0, "amount", "1.00");
		expect(Object.keys(errors(ctrl)).sort()).toEqual(["date", "line-0-description", "total"]);
		ctrl.goToField("date");
		expect(ctrl.focusTarget.value.id).toBe("field:date");
	});

	it("adds a line and moves to it, up to the limit; removing one drops every line's mistake", async () => {
		const { ctrl } = await ready();
		fill(ctrl);
		ctrl.addLine();
		expect(input(ctrl).lines).toHaveLength(2);
		expect(ctrl.focusTarget.value.id).toBe("field:line-1-description");
		ctrl.setLine(1, "amount", "x");
		ctrl.setField("store", "");
		await ctrl.save();
		ctrl.removeLine(0);
		expect(input(ctrl).lines).toEqual([{ description: "", amount: "x" }]);
		expect(Object.keys(errors(ctrl))).toEqual(["store"]);
		expect(ctrl.focusTarget.value.id).toBe("add-line");
		while (input(ctrl).lines.length < RECEIPT_MAX_LINES) ctrl.addLine();
		ctrl.addLine();
		expect(input(ctrl).lines).toHaveLength(RECEIPT_MAX_LINES);
		expect(errors(ctrl)["lines"]).toBe(RECEIPT_WORDS.lines);
	});

	it("with no form open, typing and pressing do nothing", async () => {
		const { ctrl } = await ready();
		ctrl.setField("store", "x");
		ctrl.setLine(0, "amount", "1");
		ctrl.addLine();
		ctrl.removeLine(0);
		await ctrl.save();
		expect(ctrl.form.value).toBeUndefined();
		expect(ctrl.notice.value).toBeUndefined();
	});
});

describe("saving", () => {
	it("a typed receipt is saved and listed", async () => {
		const { ctrl } = await ready({ receipts: "empty" });
		fill(ctrl);
		await ctrl.save();
		expect(ctrl.form.value).toBeUndefined();
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: W.savedNotice });
		expect(ctrl.page()?.saved.map((r) => r.title)).toEqual(["Night Market"]);
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(ctrl.saving.value).toBe(false);
	});

	it("checking one that waits moves it to saved", async () => {
		const { ctrl } = await ready();
		ctrl.openCheck("receipt-hardware");
		await ctrl.save();
		expect(toCheck(ctrl)).toEqual([]);
		expect(saved(ctrl)).toContain("receipt-hardware");
	});

	it("lines that don't add up are refused until the box is ticked", async () => {
		const { ctrl } = await ready();
		fill(ctrl);
		ctrl.setLine(0, "description", "Candle");
		ctrl.setLine(0, "amount", "4.00");
		await ctrl.save();
		expect(errors(ctrl)).toEqual({ gap: RECEIPT_WORDS.gap });
		expect(ctrl.focusTarget.value.id).toBe("field:gap");
		ctrl.setField("acceptGap", true);
		expect(errors(ctrl)).toEqual({});
		await ctrl.save();
		expect(ctrl.page()?.saved.find((r) => r.title === "Night Market")?.flags).toHaveLength(1);
	});

	it("the server's refusal stays on the form with its words; a charge that went away is read again", async () => {
		let reads = 0;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			receipts: () => {
				reads += 1;
				return s.receipts();
			},
			saveReceipt: () =>
				Promise.resolve({ kind: "refused", errors: { entry: RECEIPT_WORDS.entry }, first: "entry" }),
		}));
		fill(ctrl);
		await ctrl.save();
		expect(errors(ctrl)).toEqual({ entry: RECEIPT_WORDS.entry });
		expect(ctrl.focusTarget.value.id).toBe("field:entry");
		expect(ctrl.notice.value).toBeUndefined();
		expect(reads).toBe(2);
		ctrl.setField("entryId", "");
		expect(errors(ctrl)).toEqual({});
	});

	it("another refusal doesn't read the list again", async () => {
		let reads = 0;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			receipts: () => {
				reads += 1;
				return s.receipts();
			},
			saveReceipt: () =>
				Promise.resolve({ kind: "refused", errors: { store: RECEIPT_WORDS.store }, first: "store" }),
		}));
		fill(ctrl);
		await ctrl.save();
		expect(reads).toBe(1);
	});

	it("a stale or gone receipt closes the form and says why", async () => {
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveReceipt: () => Promise.resolve({ kind: "stale", message: RECEIPT_WORDS.stale }),
		}));
		ctrl.openCheck("receipt-hardware");
		await ctrl.save();
		expect(ctrl.form.value).toBeUndefined();
		expect(ctrl.notice.value).toEqual({ kind: "refused", title: RECEIPT_WORDS.stale });
	});

	it("a save that fails keeps what was typed, and the same press again is the same request", async () => {
		const ids: string[] = [];
		let fail = true;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveReceipt: (body) => {
				ids.push(body.requestId);
				return fail ? Promise.reject(new DataSourceError("Try later.")) : s.saveReceipt(body);
			},
		}));
		fill(ctrl);
		await ctrl.save();
		expect(ctrl.notice.value).toEqual({ kind: "problem", title: "Try later." });
		expect(input(ctrl).store).toBe("Night Market");
		await ctrl.save();
		expect(ids[1]).toBe(ids[0]);
		ctrl.setField("store", "Other");
		await ctrl.save();
		expect(ids[2]).not.toBe(ids[0]);
		fail = false;
		await ctrl.save();
		expect(ctrl.form.value).toBeUndefined();
	});

	it("Cancel does nothing while a save is on its way", async () => {
		const { ctrl } = await ready();
		fill(ctrl);
		const saving = ctrl.save();
		ctrl.cancel();
		expect(ctrl.form.value).toBeDefined();
		await saving;
		expect(ctrl.form.value).toBeUndefined();
	});

	it("one mistake puts focus on its field", async () => {
		const { ctrl } = await ready();
		fill(ctrl);
		ctrl.setField("store", "");
		await ctrl.save();
		expect(ctrl.focusTarget.value.id).toBe("field:store");
	});

	it("a second press while the first is on its way writes once", async () => {
		let calls = 0;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveReceipt: (body) => {
				calls += 1;
				return s.saveReceipt(body);
			},
		}));
		fill(ctrl);
		await Promise.all([ctrl.save(), ctrl.save()]);
		expect(calls).toBe(1);
	});

	it("a list that can't be read after a save says it may be out of date, until it is read", async () => {
		let down = false;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			receipts: () => (down ? Promise.reject(new Error("no")) : s.receipts()),
		}));
		fill(ctrl);
		down = true;
		await ctrl.save();
		expect(ctrl.staleList.value).toBe(true);
		expect(ctrl.load.value.kind).toBe("ready");
		down = false;
		await ctrl.refresh();
		expect(ctrl.staleList.value).toBe(false);
	});
});

describe("removing", () => {
	it("asks first; Keep it goes back to Remove, Yes takes it off the list", async () => {
		const { ctrl } = await ready();
		ctrl.askRemove("receipt-toys");
		expect(ctrl.confirmingRemove.value).toBe("receipt-toys");
		expect(ctrl.focusTarget.value.id).toBe("keep:receipt-toys");
		ctrl.cancelRemove("receipt-toys");
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("remove:receipt-toys");
		ctrl.askRemove("receipt-toys");
		await ctrl.remove("receipt-toys");
		expect(saved(ctrl)).toEqual(["receipt-apothecary"]);
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: W.removed });
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.busyId.value).toBeUndefined();
	});

	it("one already gone is said; a failure keeps the question and retries the same request", async () => {
		const gone = await ready({}, (s) => ({
			...s,
			removeReceipt: () => Promise.resolve({ kind: "gone", message: RECEIPT_WORDS.gone }),
		}));
		await gone.ctrl.remove("receipt-toys");
		expect(gone.ctrl.notice.value).toEqual({ kind: "refused", title: RECEIPT_WORDS.gone });
		const ids: string[] = [];
		const down = await ready({}, (s) => ({
			...s,
			removeReceipt: (_id, body) => {
				ids.push(body.requestId);
				return Promise.reject(new Error("no"));
			},
		}));
		down.ctrl.askRemove("receipt-toys");
		await down.ctrl.remove("receipt-toys");
		await down.ctrl.remove("receipt-toys");
		expect(ids[1]).toBe(ids[0]);
		expect(down.ctrl.notice.value).toEqual({ kind: "problem", title: W.problemRemove });
		expect(down.ctrl.confirmingRemove.value).toBe("receipt-toys");
		await down.ctrl.remove("receipt-apothecary");
		expect(ids[2]).not.toBe(ids[0]);
	});

	it("one that isn't listed, or a second while the first is on its way, does nothing", async () => {
		let calls = 0;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			removeReceipt: (id, body) => {
				calls += 1;
				return s.removeReceipt(id, body);
			},
		}));
		await ctrl.remove("receipt-nope");
		await Promise.all([ctrl.remove("receipt-toys"), ctrl.remove("receipt-apothecary")]);
		expect(calls).toBe(1);
	});
});

describe("request ids", () => {
	it("a remove between a failed add and its retry leaves the add its own id", async () => {
		const ids: string[] = [];
		const { ctrl } = await ready({}, (s) => ({
			...s,
			uploadReceipt: (body) => {
				ids.push(body.requestId);
				return ids.length === 1 ? Promise.reject(new Error("offline")) : s.uploadReceipt(body);
			},
		}));
		await ctrl.addFile(A_FILE);
		await ctrl.remove("receipt-toys");
		await ctrl.addFile(A_FILE);
		expect(ids[1]).toBe(ids[0]);
	});
});

describe("making a file ready", () => {
	it("keeps a photo's shape, its long side no longer than the limit", () => {
		expect(photoSize(4000, 3000)).toEqual({ width: PHOTO_MAX_SIDE, height: 1500 });
		expect(photoSize(1000, 3000)).toEqual({ width: 667, height: PHOTO_MAX_SIDE });
		expect(photoSize(800, 600)).toEqual({ width: 800, height: 600 });
		expect(photoSize(9000, 1)).toEqual({ width: PHOTO_MAX_SIDE, height: 1 });
	});

	it("sends a PDF as it is, and refuses one that is too big or a file that is neither", async () => {
		const pdf = new File(["%PDF-1.4"], "slip.pdf", { type: "application/pdf" });
		expect(await prepareReceiptFile(pdf)).toEqual({
			ok: true,
			type: "application/pdf",
			data: btoa("%PDF-1.4"),
		});
		const big = new File([new Uint8Array(4 * 1024 * 1024 + 1)], "big.pdf", { type: "application/pdf" });
		expect(await prepareReceiptFile(big)).toEqual({ ok: false, message: RECEIPT_FILE_WORDS.size });
		const text = new File(["hello"], "note.txt", { type: "text/plain" });
		expect(await prepareReceiptFile(text)).toEqual({ ok: false, message: RECEIPT_FILE_WORDS.type });
	});
});
