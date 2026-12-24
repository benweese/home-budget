import { demoNow } from "@home-budget/mocks";
import type { TaxWriteResult } from "@home-budget/core/wire";
import { describe, expect, it } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { createTaxesController, type TaxesController } from "../src/pages/taxes/taxes-controller.ts";
import { TAXES_WORDS as W } from "../src/pages/taxes/taxes-words.ts";

const as = (role: "admin" | "member", options: MockOptions = {}) =>
	createMockDataSource({ as: role, now: demoNow, ...options });
let n = 0;
const ids = (): string => `ctrl-${String((n += 1)).padStart(4, "0")}`;

async function started(
	source: DataSource = as("admin"),
	makeId: () => string = ids,
	copy?: (t: string) => Promise<void>,
) {
	const ctrl = createTaxesController(source, makeId, copy);
	await ctrl.start();
	return ctrl;
}

const rowOf = (ctrl: TaxesController, label: string) => {
	const row = ctrl.page()?.items.find((item) => item.label === label);
	if (row === undefined) throw new Error(`no row ${label}`);
	return row;
};
const noticeOf = (ctrl: TaxesController) => ctrl.notice.value;
const focusOf = (ctrl: TaxesController) => ctrl.focusTarget.value.id;

describe("loading", () => {
	it("loads the newest year, the page as core words it, and the list screen", async () => {
		const ctrl = await started();
		expect(ctrl.load.value.kind).toBe("ready");
		expect(ctrl.page()?.title).toBe("Taxes 2025");
		expect(ctrl.page()?.canEdit).toBe(true);
		expect(ctrl.screen.value).toEqual({ kind: "list" });
		expect(ctrl.staleList.value).toBe(false);
	});

	it("a Member reads the same page with no edit", async () => {
		const ctrl = await started(as("member"));
		expect(ctrl.page()?.canEdit).toBe(false);
		expect(ctrl.page()?.items.length).toBeGreaterThan(0);
	});

	it("an unreadable page is an error with its words, and start() reads again", async () => {
		const source = as("admin");
		let fail = true;
		const ctrl = await started({
			...source,
			taxes: (year) => (fail ? Promise.reject(new DataSourceError("Down.")) : source.taxes(year)),
		});
		expect(ctrl.load.value).toEqual({ kind: "error", message: "Down." });
		expect(ctrl.page()).toBeUndefined();
		fail = false;
		await ctrl.start();
		expect(ctrl.load.value.kind).toBe("ready");
	});

	it("an error without words says to check the connection", async () => {
		const source = as("admin");
		const ctrl = await started({ ...source, taxes: () => Promise.reject(new Error("boom")) });
		expect(ctrl.load.value).toEqual({ kind: "error", message: W.unreadable });
		const blank = await started({ ...source, taxes: () => Promise.reject(new DataSourceError("")) });
		expect(blank.load.value).toEqual({ kind: "error", message: W.unreadable });
	});

	it("another year is read by start(year), and a refresh keeps that year", async () => {
		const asked: (number | undefined)[] = [];
		const source = as("admin");
		const ctrl = await started({
			...source,
			taxes: (year) => {
				asked.push(year);
				return source.taxes(year);
			},
		});
		await ctrl.start(2024);
		expect(ctrl.page()?.title).toBe("Taxes 2024");
		await ctrl.refresh();
		expect(asked).toEqual([undefined, 2024, 2024]);
	});

	it("a refresh that fails keeps the page and says the list may be out of date; the next good one clears it", async () => {
		const source = as("admin");
		let fail = false;
		const ctrl = await started({
			...source,
			taxes: (year) => (fail ? Promise.reject(new DataSourceError("Down.")) : source.taxes(year)),
		});
		fail = true;
		expect(await ctrl.refresh()).toBe(false);
		expect(ctrl.staleList.value).toBe(true);
		expect(ctrl.load.value.kind).toBe("ready");
		fail = false;
		expect(await ctrl.refresh()).toBe(true);
		expect(ctrl.staleList.value).toBe(false);
	});

	it("no tax year yet and an empty year read as the empty page", async () => {
		const none = await started(as("admin", { taxes: "none" }));
		expect(none.page()?.taxYear).toBeUndefined();
		expect(none.page()?.startYear).toBeDefined();
		const empty = await started(as("admin", { taxes: "empty" }));
		expect(empty.page()?.items).toEqual([]);
	});
});

describe("a Member can't open or save anything, whatever calls the controller", () => {
	it("every opener, saver and mover does nothing", async () => {
		const ctrl = await started(as("member"));
		const id = ctrl.page()?.items.at(0)?.id ?? "";
		ctrl.openValues(id);
		ctrl.openItem();
		ctrl.openItem(id);
		ctrl.openYear();
		ctrl.openAppointment();
		ctrl.askRemove(id);
		expect(ctrl.screen.value).toEqual({ kind: "list" });
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		await ctrl.move(id, "received");
		await ctrl.remove(id);
		await ctrl.saveValues();
		await ctrl.saveItem();
		await ctrl.saveYear();
		await ctrl.saveAppointment();
		ctrl.openResult();
		expect(ctrl.screen.value).toEqual({ kind: "list" });
		await ctrl.saveResult();
		await ctrl.saveResult(true);
		expect(noticeOf(ctrl)).toBeUndefined();
	});
});

describe("the year's result", () => {
	it("opens blank when none is typed, and on the typed one (kind and dollars) when there is one", async () => {
		const ctrl = await started();
		ctrl.openResult();
		expect(ctrl.screen.value).toEqual({
			kind: "result",
			taxYear: 2025,
			resultKind: "",
			amountText: "",
			hasResult: false,
			errors: {},
		});
		expect(focusOf(ctrl)).toBe("form-heading");
		const owed = await started(as("admin", { taxes: "owed" }));
		owed.openResult();
		expect(owed.screen.value).toMatchObject({
			kind: "result",
			resultKind: "owed",
			amountText: "380.00",
			hasResult: true,
		});
	});

	it("saves a typed result, goes back to the list, says Saved and puts focus on the result button", async () => {
		const ctrl = await started();
		ctrl.openResult();
		ctrl.setResultKind("refund");
		ctrl.setResultAmount("$1,425.50");
		await ctrl.saveResult();
		expect(ctrl.screen.value).toEqual({ kind: "list" });
		expect(noticeOf(ctrl)).toMatchObject({ kind: "saved", title: "Saved." });
		expect(focusOf(ctrl)).toBe("result-edit");
		expect(ctrl.page()?.resultText).toBe("Refund: $1,425.50");
	});

	it("says a missing kind or a bad amount on its own box, sends nothing and moves focus to the first", async () => {
		const sent: unknown[] = [];
		const source = as("admin");
		const ctrl = await started({
			...source,
			saveTaxYearResult: (body) => {
				sent.push(body);
				return source.saveTaxYearResult(body);
			},
		});
		ctrl.openResult();
		ctrl.setResultAmount("lots");
		await ctrl.saveResult();
		expect(sent).toHaveLength(0);
		expect(ctrl.screen.value).toMatchObject({
			errors: {
				resultKind: "Say whether it is a refund or an amount owed.",
				resultAmount: "Enter an amount in dollars and cents, like 12.50.",
			},
		});
		expect(focusOf(ctrl)).toBe("field:resultKind");
		ctrl.setResultKind("owed");
		const screen = ctrl.screen.value;
		const errors = screen.kind === "result" ? screen.errors : {};
		expect(errors).not.toHaveProperty("resultKind");
		expect(errors).toHaveProperty("resultAmount");
		await ctrl.saveResult();
		expect(focusOf(ctrl)).toBe("field:resultAmount");
		ctrl.setResultAmount("");
		await ctrl.saveResult();
		expect(sent).toHaveLength(0);
		expect(focusOf(ctrl)).toBe("field:resultAmount");
	});

	it("clears a typed result with a null result, and a repeat press after a failure keeps its request id", async () => {
		const bodies: { requestId: string; result: unknown }[] = [];
		const source = as("admin", { taxes: "owed" });
		let fail = true;
		const ctrl = await started({
			...source,
			saveTaxYearResult: (body) => {
				bodies.push({ requestId: body.requestId, result: body.result });
				if (fail) {
					fail = false;
					return Promise.reject(new DataSourceError("Down."));
				}
				return source.saveTaxYearResult(body);
			},
		});
		ctrl.openResult();
		await ctrl.saveResult(true);
		expect(noticeOf(ctrl)).toMatchObject({ kind: "problem", title: "Down." });
		await ctrl.saveResult(true);
		expect(bodies.map((b) => b.result)).toEqual([null, null]);
		expect(bodies.at(0)?.requestId).toBe(bodies.at(1)?.requestId);
		expect(ctrl.page()?.result).toBeNull();
	});

	it("a refusal naming a box goes on that box; a stale year closes the form and reads again", async () => {
		const source = as("admin");
		const refused: TaxWriteResult = {
			result: "refused",
			message: "Some of what you entered needs another look.",
			errors: { resultAmount: "Enter an amount from $0.00 to $10,000,000.00." },
			first: "resultAmount",
		};
		const ctrl = await started({ ...source, saveTaxYearResult: () => Promise.resolve(refused) });
		ctrl.openResult();
		ctrl.setResultKind("refund");
		ctrl.setResultAmount("5");
		await ctrl.saveResult();
		expect(ctrl.screen.value).toMatchObject({
			errors: { resultAmount: "Enter an amount from $0.00 to $10,000,000.00." },
		});
		expect(noticeOf(ctrl)).toBeUndefined();
		expect(focusOf(ctrl)).toBe("field:resultAmount");
		const stale: TaxWriteResult = { result: "stale", message: "Changed." };
		const other = await started({ ...as("admin"), saveTaxYearResult: () => Promise.resolve(stale) });
		other.openResult();
		other.setResultKind("owed");
		other.setResultAmount("5");
		await other.saveResult();
		expect(other.screen.value).toEqual({ kind: "list" });
		expect(noticeOf(other)).toMatchObject({ kind: "stale", title: "Changed." });
	});

	it("names the press that is working: typing and clearing are different ones", async () => {
		const seenWorking: (string | undefined)[] = [];
		const source = as("admin", { taxes: "owed" });
		const holder: { ctrl?: TaxesController } = {};
		const ctrl = await started({
			...source,
			saveTaxYearResult: (body) => {
				seenWorking.push(holder.ctrl?.working.value);
				return source.saveTaxYearResult(body);
			},
		});
		holder.ctrl = ctrl;
		ctrl.openResult();
		await ctrl.saveResult(true);
		ctrl.openResult();
		ctrl.setResultKind("refund");
		ctrl.setResultAmount("3");
		await ctrl.saveResult();
		expect(seenWorking).toEqual(["result-clear", "result"]);
		expect(ctrl.working.value).toBeUndefined();
	});

	it("Cancel goes back to the result button", async () => {
		const ctrl = await started();
		ctrl.openResult();
		ctrl.cancel();
		expect(ctrl.screen.value).toEqual({ kind: "list" });
		expect(focusOf(ctrl)).toBe("result-edit");
	});
});

describe("the numbers off a form", () => {
	it("opens on the saved numbers as text and saves them: the status stays, the worksheet shows them", async () => {
		const ctrl = await started();
		const row = rowOf(ctrl, "Sample Bakery");
		ctrl.openValues(row.id);
		const screen = ctrl.screen.value;
		if (screen.kind !== "values") throw new Error("not the form");
		expect(screen.formKind).toBe("w2");
		expect(screen.draft.texts).toEqual({});
		expect(focusOf(ctrl)).toBe("form-heading");
		ctrl.setValue("employerName", "employerName", "Sample Bakery");
		ctrl.setValue("wagesCents", "box1", "1900.00");
		ctrl.addCode();
		expect(focusOf(ctrl)).toBe("box12-code:0");
		ctrl.setCode(0, "code", "d");
		ctrl.setCode(0, "amountText", "100");
		await ctrl.saveValues();
		expect(noticeOf(ctrl)).toEqual({ kind: "saved", title: "Saved.", lines: [] });
		expect(ctrl.screen.value).toEqual({ kind: "list" });
		expect(focusOf(ctrl)).toBe(`numbers:${row.id}`);
		const after = rowOf(ctrl, "Sample Bakery");
		expect(after.hasValues).toBe(true);
		expect(after.status).toBe("received");
		expect(after.forward?.blockedText).toBe("");
	});

	it("a mistake stays on the form on its own box with focus there, and fixing the box clears just its message", async () => {
		const ctrl = await started();
		ctrl.openValues(rowOf(ctrl, "Sample Bakery").id);
		ctrl.setValue("wagesCents", "box1", "lots");
		ctrl.setValue("federalWithheldCents", "box2", "x");
		await ctrl.saveValues();
		const screen = ctrl.screen.value;
		if (screen.kind !== "values") throw new Error("not the form");
		expect(Object.keys(screen.errors).sort()).toEqual(["box1", "box2", "employerName"]);
		expect(focusOf(ctrl)).toBe("field:employerName");
		ctrl.setValue("employerName", "employerName", "Sample Bakery");
		const edited = ctrl.screen.value;
		if (edited.kind !== "values") throw new Error("not the form");
		expect(Object.keys(edited.errors).sort()).toEqual(["box1", "box2"]);
	});

	it("goToField moves focus to a box, and cancel goes back to the button that opened it", async () => {
		const ctrl = await started();
		const id = rowOf(ctrl, "Sample Bakery").id;
		ctrl.openValues(id);
		ctrl.goToField("box2");
		expect(focusOf(ctrl)).toBe("field:box2");
		ctrl.cancel();
		expect(ctrl.screen.value).toEqual({ kind: "list" });
		expect(focusOf(ctrl)).toBe(`numbers:${id}`);
	});

	it("opening a form that isn't there does nothing", async () => {
		const ctrl = await started();
		ctrl.openValues("nope");
		ctrl.openItem("nope");
		expect(ctrl.screen.value).toEqual({ kind: "list" });
	});

	it("removing a box 12 line puts focus on Add a code", async () => {
		const ctrl = await started();
		ctrl.openValues(rowOf(ctrl, "Example Works").id);
		const before = ctrl.screen.value;
		if (before.kind !== "values") throw new Error("not the form");
		expect(before.draft.box12).toEqual([{ code: "D", amountText: "6200.00" }]);
		ctrl.removeCode(0);
		const after = ctrl.screen.value;
		if (after.kind !== "values") throw new Error("not the form");
		expect(after.draft.box12).toEqual([]);
		expect(focusOf(ctrl)).toBe("box12-add");
	});

	it("the same press retried after a failed call sends the same request id; an edit makes a new one", async () => {
		const source = as("admin");
		const seen: string[] = [];
		let fail = true;
		const ctrl = await started({
			...source,
			saveTaxValues: (id, body) => {
				seen.push(body.requestId);
				return fail ? Promise.reject(new DataSourceError("Down.")) : source.saveTaxValues(id, body);
			},
		});
		ctrl.openValues(rowOf(ctrl, "Sample Bakery").id);
		ctrl.setValue("employerName", "employerName", "Sample Bakery");
		await ctrl.saveValues();
		expect(noticeOf(ctrl)).toEqual({ kind: "problem", title: "Down.", lines: [W.retry] });
		expect(focusOf(ctrl)).toBe("status");
		expect(ctrl.working.value).toBeUndefined();
		await ctrl.saveValues();
		expect(seen[0]).toBe(seen[1]);
		ctrl.setValue("employerName", "employerName", "Sample Bakery Two");
		await ctrl.saveValues();
		expect(seen[2]).not.toBe(seen[0]);
		fail = false;
		await ctrl.saveValues();
		expect(seen[3]).toBe(seen[2]);
		expect(noticeOf(ctrl)?.kind).toBe("saved");
	});

	it("a failed call without words says it couldn't save", async () => {
		const source = as("admin");
		const ctrl = await started({ ...source, saveTaxValues: () => Promise.reject(new Error("boom")) });
		ctrl.openValues(rowOf(ctrl, "Sample Bakery").id);
		ctrl.setValue("employerName", "employerName", "Sample Bakery");
		await ctrl.saveValues();
		expect(noticeOf(ctrl)?.title).toBe(W.saveProblem);
	});

	it("a server refusal that names a box on the form puts the words there; one that names none says it in the notice", async () => {
		const source = as("admin");
		let answer: TaxWriteResult = {
			result: "refused",
			message: "Some of what you entered needs another look.",
			errors: { box1: "Server words for box 1." },
			first: "box1",
		};
		const ctrl = await started({ ...source, saveTaxValues: () => Promise.resolve(answer) });
		ctrl.openValues(rowOf(ctrl, "Sample Bakery").id);
		ctrl.setValue("employerName", "employerName", "Sample Bakery");
		await ctrl.saveValues();
		const screen = ctrl.screen.value;
		if (screen.kind !== "values") throw new Error("not the form");
		expect(screen.errors).toEqual({ box1: "Server words for box 1." });
		expect(focusOf(ctrl)).toBe("field:box1");
		expect(noticeOf(ctrl)).toBeUndefined();
		answer = {
			result: "refused",
			message: "Some of what you entered needs another look.",
			errors: { formKind: "These numbers are for another kind of form." },
			first: "formKind",
		};
		await ctrl.saveValues();
		expect(noticeOf(ctrl)).toEqual({
			kind: "refused",
			title: "Some of what you entered needs another look.",
			lines: ["These numbers are for another kind of form."],
		});
		expect(focusOf(ctrl)).toBe("status");
		expect(ctrl.screen.value.kind).toBe("values");
	});

	it("a refusal with no first field is said in the notice", async () => {
		const source = as("admin");
		const ctrl = await started({
			...source,
			saveTaxValues: () => Promise.resolve({ result: "refused", message: "No.", errors: {}, first: null }),
		});
		ctrl.openValues(rowOf(ctrl, "Sample Bakery").id);
		ctrl.setValue("employerName", "employerName", "Sample Bakery");
		await ctrl.saveValues();
		expect(noticeOf(ctrl)).toEqual({ kind: "refused", title: "No.", lines: [] });
	});

	it("a stale answer closes the form, says so in the server's words and reads the list again", async () => {
		const source = as("admin");
		let reads = 0;
		const ctrl = await started({
			...source,
			taxes: (year) => {
				reads += 1;
				return source.taxes(year);
			},
			saveTaxValues: () => Promise.resolve({ result: "stale", message: "Changed since you opened it." }),
		});
		ctrl.openValues(rowOf(ctrl, "Sample Bakery").id);
		ctrl.setValue("employerName", "employerName", "Sample Bakery");
		await ctrl.saveValues();
		expect(ctrl.screen.value).toEqual({ kind: "list" });
		expect(noticeOf(ctrl)).toEqual({ kind: "stale", title: "Changed since you opened it.", lines: [] });
		expect(reads).toBe(2);
		expect(focusOf(ctrl)).toBe("status");
	});

	it("a gone answer says so too", async () => {
		const source = as("admin");
		const ctrl = await started({
			...source,
			saveTaxValues: () => Promise.resolve({ result: "gone", message: "Not on the list any more." }),
		});
		ctrl.openValues(rowOf(ctrl, "Sample Bakery").id);
		ctrl.setValue("employerName", "employerName", "Sample Bakery");
		await ctrl.saveValues();
		expect(noticeOf(ctrl)?.kind).toBe("gone");
		expect(ctrl.screen.value).toEqual({ kind: "list" });
	});

	it("a form the page has no basis for is never sent: the list is read again and the person told", async () => {
		const source = as("admin");
		let sent = 0;
		const ctrl = await started({
			...source,
			taxes: async (year) => {
				const response = await source.taxes(year);
				return { ...response, items: {} };
			},
			saveTaxValues: (id, body) => {
				sent += 1;
				return source.saveTaxValues(id, body);
			},
			moveTaxItem: (id, body) => {
				sent += 1;
				return source.moveTaxItem(id, body);
			},
			removeTaxItem: (id, body) => {
				sent += 1;
				return source.removeTaxItem(id, body);
			},
		});
		ctrl.openValues(rowOf(ctrl, "Sample Bakery").id);
		ctrl.setValue("employerName", "employerName", "Sample Bakery");
		await ctrl.saveValues();
		expect(noticeOf(ctrl)).toEqual({ kind: "stale", title: W.basisMissing, lines: [] });
		expect(ctrl.screen.value).toEqual({ kind: "list" });
		await ctrl.move(rowOf(ctrl, "Sample Bakery").id, "entered");
		await ctrl.remove(rowOf(ctrl, "Sample Bakery").id);
		expect(sent).toBe(0);
		expect(noticeOf(ctrl)?.kind).toBe("stale");
	});

	it("one write at a time: a second press while one is on its way is ignored", async () => {
		const source = as("admin");
		let sent = 0;
		let release: (result: TaxWriteResult) => void = () => undefined;
		const ctrl = await started({
			...source,
			saveTaxValues: () => {
				sent += 1;
				return new Promise<TaxWriteResult>((resolve) => {
					release = resolve;
				});
			},
		});
		ctrl.openValues(rowOf(ctrl, "Sample Bakery").id);
		ctrl.setValue("employerName", "employerName", "Sample Bakery");
		const first = ctrl.saveValues();
		await ctrl.saveValues();
		expect(sent).toBe(1);
		expect(ctrl.working.value).toBe(`values:${rowOf(ctrl, "Sample Bakery").id}`);
		expect(noticeOf(ctrl)).toEqual({ kind: "working", title: W.working, lines: [] });
		release({ result: "saved", message: "Saved." });
		await first;
		expect(ctrl.working.value).toBeUndefined();
	});
});

describe("moving a form one step", () => {
	it("marks it received, and back again, and says Saved", async () => {
		const ctrl = await started();
		const id = rowOf(ctrl, "Sample Retirement Plan").id;
		expect(rowOf(ctrl, "Sample Retirement Plan").status).toBe("expected");
		await ctrl.move(id, "received");
		expect(rowOf(ctrl, "Sample Retirement Plan").status).toBe("received");
		expect(noticeOf(ctrl)?.kind).toBe("saved");
		expect(focusOf(ctrl)).toBe(`item:${id}`);
		await ctrl.move(id, "expected");
		expect(rowOf(ctrl, "Sample Retirement Plan").status).toBe("expected");
	});

	it("entering a form with no saved numbers is refused in core's words, in the notice", async () => {
		const ctrl = await started();
		await ctrl.move(rowOf(ctrl, "Sample Bakery").id, "entered");
		expect(noticeOf(ctrl)).toEqual({
			kind: "refused",
			title: "Some of what you entered needs another look.",
			lines: ["Save the numbers from the form before marking it entered."],
		});
		expect(focusOf(ctrl)).toBe("status");
		expect(rowOf(ctrl, "Sample Bakery").status).toBe("received");
	});

	it("a form with saved numbers can be entered", async () => {
		const ctrl = await started();
		await ctrl.move(rowOf(ctrl, "Sample IRA Trustee").id, "entered");
		expect(rowOf(ctrl, "Sample IRA Trustee").status).toBe("entered");
	});

	it("stale and gone answers close the list's notice with the server's words", async () => {
		const source = as("admin");
		let answer: TaxWriteResult = { result: "stale", message: "Stale words." };
		const ctrl = await started({ ...source, moveTaxItem: () => Promise.resolve(answer) });
		await ctrl.move(rowOf(ctrl, "Sample Bakery").id, "expected");
		expect(noticeOf(ctrl)).toEqual({ kind: "stale", title: "Stale words.", lines: [] });
		answer = { result: "gone", message: "Gone words." };
		await ctrl.move(rowOf(ctrl, "Sample Bakery").id, "expected");
		expect(noticeOf(ctrl)).toEqual({ kind: "gone", title: "Gone words.", lines: [] });
	});

	it("a failed call is said and retried with the same request id", async () => {
		const source = as("admin");
		const seen: string[] = [];
		let fail = true;
		const ctrl = await started({
			...source,
			moveTaxItem: (id, body) => {
				seen.push(body.requestId);
				return fail ? Promise.reject(new DataSourceError("Down.")) : source.moveTaxItem(id, body);
			},
		});
		const id = rowOf(ctrl, "Sample Retirement Plan").id;
		await ctrl.move(id, "received");
		expect(noticeOf(ctrl)).toEqual({ kind: "problem", title: "Down.", lines: [W.retry] });
		fail = false;
		await ctrl.move(id, "received");
		expect(seen[1]).toBe(seen[0]);
		expect(rowOf(ctrl, "Sample Retirement Plan").status).toBe("received");
	});
});

describe("removing a form", () => {
	it("asks first, Keep it goes back to the Remove button, and Yes removes it and focuses the list", async () => {
		const ctrl = await started();
		const id = rowOf(ctrl, "Sample Daycare").id;
		ctrl.askRemove(id);
		expect(ctrl.confirmingRemove.value).toBe(id);
		expect(focusOf(ctrl)).toBe(`keep:${id}`);
		ctrl.cancelRemove(id);
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(focusOf(ctrl)).toBe(`remove:${id}`);
		ctrl.askRemove(id);
		await ctrl.remove(id);
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.page()?.items.some((item) => item.id === id)).toBe(false);
		expect(noticeOf(ctrl)?.kind).toBe("saved");
		expect(focusOf(ctrl)).toBe("list-heading");
	});

	it("a stale answer ends the question and says so", async () => {
		const source = as("admin");
		const ctrl = await started({
			...source,
			removeTaxItem: () => Promise.resolve({ result: "stale", message: "Stale words." }),
		});
		const id = rowOf(ctrl, "Sample Daycare").id;
		ctrl.askRemove(id);
		await ctrl.remove(id);
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(noticeOf(ctrl)?.kind).toBe("stale");
	});

	it("a refusal is said in the notice", async () => {
		const source = as("admin");
		const ctrl = await started({
			...source,
			removeTaxItem: () =>
				Promise.resolve({
					result: "refused",
					message: "No.",
					errors: { status: "Because." },
					first: "status",
				}),
		});
		await ctrl.remove(rowOf(ctrl, "Sample Daycare").id);
		expect(noticeOf(ctrl)).toEqual({ kind: "refused", title: "No.", lines: ["Because."] });
		expect(focusOf(ctrl)).toBe("status");
	});
});

describe("a form's details", () => {
	it("adds a form: opens blank, a mistake is caught before sending, a good one is saved and focus returns to Add", async () => {
		const source = as("admin");
		let sent = 0;
		const ctrl = await started({
			...source,
			addTaxItem: (body) => {
				sent += 1;
				return source.addTaxItem(body);
			},
		});
		ctrl.openItem();
		expect(ctrl.screen.value).toMatchObject({ kind: "item", mode: { kind: "new" } });
		await ctrl.saveItem();
		const screen = ctrl.screen.value;
		if (screen.kind !== "item") throw new Error("not the form");
		expect(screen.errors.label).toBeDefined();
		expect(focusOf(ctrl)).toBe("field:label");
		expect(sent).toBe(0);
		ctrl.setItemField("label", "Sample Hospital");
		ctrl.setItemField("formKind", "1099-int");
		ctrl.setItemField("holder", "morticia");
		const edited = ctrl.screen.value;
		if (edited.kind !== "item") throw new Error("not the form");
		expect(edited.errors).toEqual({});
		await ctrl.saveItem();
		expect(sent).toBe(1);
		expect(focusOf(ctrl)).toBe("add");
		const row = rowOf(ctrl, "Sample Hospital");
		expect(row).toMatchObject({
			formKind: "1099-int",
			holderText: "Morticia",
			status: "expected",
			newThisYear: true,
		});
	});

	it("a repeat name for the same form is refused here, before sending", async () => {
		const ctrl = await started();
		ctrl.openItem();
		ctrl.setItemField("label", "Example Works");
		await ctrl.saveItem();
		const screen = ctrl.screen.value;
		if (screen.kind !== "item") throw new Error("not the form");
		expect(screen.errors.label).toBe("This year already has that form with that name.");
	});

	it("changes a form's name, holder and note, and focus returns to its Change button", async () => {
		const ctrl = await started();
		const id = rowOf(ctrl, "Sample Bakery").id;
		ctrl.openItem(id);
		expect(ctrl.screen.value).toMatchObject({ kind: "item", mode: { kind: "edit", id } });
		ctrl.setItemField("whereItLives", "Filen, Bakery folder");
		await ctrl.saveItem();
		expect(rowOf(ctrl, "Sample Bakery").whereItLives).toBe("Filen, Bakery folder");
		expect(focusOf(ctrl)).toBe(`edit:${id}`);
	});

	it("an edit with no basis is never sent", async () => {
		const source = as("admin");
		const ctrl = await started({
			...source,
			taxes: async (year) => ({ ...(await source.taxes(year)), items: {} }),
		});
		ctrl.openItem(rowOf(ctrl, "Sample Bakery").id);
		ctrl.setItemField("whereItLives", "Somewhere");
		await ctrl.saveItem();
		expect(noticeOf(ctrl)).toEqual({ kind: "stale", title: W.basisMissing, lines: [] });
	});

	it("a refused add puts the server's words on its field, a stale one closes the form", async () => {
		const source = as("admin");
		let answer: TaxWriteResult = {
			result: "refused",
			message: "Look again.",
			errors: { whereItLives: "Server words." },
			first: "whereItLives",
		};
		const ctrl = await started({ ...source, addTaxItem: () => Promise.resolve(answer) });
		ctrl.openItem();
		ctrl.setItemField("label", "Sample Hospital");
		await ctrl.saveItem();
		const screen = ctrl.screen.value;
		if (screen.kind !== "item") throw new Error("not the form");
		expect(screen.errors).toEqual({ whereItLives: "Server words." });
		expect(focusOf(ctrl)).toBe("field:whereItLives");
		answer = { result: "stale", message: "Stale words." };
		await ctrl.saveItem();
		expect(ctrl.screen.value).toEqual({ kind: "list" });
	});

	it("a refusal that names the kind of an existing form (which isn't on its form) is said in the notice", async () => {
		const source = as("admin");
		const ctrl = await started({
			...source,
			editTaxItem: () =>
				Promise.resolve({
					result: "refused",
					message: "No.",
					errors: { formKind: "Fixed." },
					first: "formKind",
				}),
		});
		ctrl.openItem(rowOf(ctrl, "Sample Bakery").id);
		ctrl.setItemField("whereItLives", "x");
		await ctrl.saveItem();
		expect(noticeOf(ctrl)).toEqual({ kind: "refused", title: "No.", lines: ["Fixed."] });
	});

	it("cancel returns to the Add button for a new form and the Change button for an old one", async () => {
		const ctrl = await started();
		ctrl.openItem();
		ctrl.cancel();
		expect(focusOf(ctrl)).toBe("add");
		const id = rowOf(ctrl, "Sample Bakery").id;
		ctrl.openItem(id);
		ctrl.cancel();
		expect(focusOf(ctrl)).toBe(`edit:${id}`);
	});
});

describe("starting a year and the appointment", () => {
	it("starts the year core offers, carries the forms, shows it and puts focus on the list", async () => {
		const ctrl = await started();
		const offer = ctrl.page()?.startYear;
		expect(offer?.taxYear).toBe(2026);
		ctrl.openYear();
		expect(ctrl.screen.value).toEqual({ kind: "year", taxYear: 2026, appointment: "", errors: {} });
		await ctrl.saveYear();
		expect(ctrl.page()?.title).toBe("Taxes 2026");
		expect(ctrl.page()?.items.every((row) => row.status === "expected")).toBe(true);
		expect(noticeOf(ctrl)?.kind).toBe("saved");
		expect(focusOf(ctrl)).toBe("list-heading");
	});

	it("an appointment typed on the year is sent, and one in the wrong year is refused on its field", async () => {
		const ctrl = await started();
		ctrl.openYear();
		ctrl.setAppointment("2025-01-05");
		await ctrl.saveYear();
		const screen = ctrl.screen.value;
		if (screen.kind !== "year") throw new Error("not the form");
		expect(screen.errors.appointmentDate).toContain("2027");
		expect(focusOf(ctrl)).toBe("field:appointmentDate");
		ctrl.setAppointment("2027-02-05");
		await ctrl.saveYear();
		expect(ctrl.page()?.appointmentText).toBe("Appointment: Fri, Feb 5, 2027.");
	});

	it("a Member, and a household that has already started this year, are offered nothing", async () => {
		const ctrl = await started(as("admin", { taxes: "list" }));
		await ctrl.start(2024);
		const offered = ctrl.page()?.startYear;
		expect(offered?.taxYear).toBe(2026);
		const member = await started(as("member"));
		member.openYear();
		expect(member.screen.value).toEqual({ kind: "list" });
	});

	it("sets, changes and clears the appointment", async () => {
		const ctrl = await started();
		ctrl.openAppointment();
		const screen = ctrl.screen.value;
		if (screen.kind !== "appointment") throw new Error("not the form");
		expect(screen.appointment).toBe("2026-12-12");
		ctrl.setAppointment("2026-03-01");
		await ctrl.saveAppointment();
		expect(ctrl.page()?.appointmentText).toBe("Appointment: Sun, Mar 1, 2026.");
		expect(focusOf(ctrl)).toBe("appointment-edit");
		ctrl.openAppointment();
		ctrl.setAppointment("");
		await ctrl.saveAppointment();
		expect(ctrl.page()?.appointmentText).toBe("No appointment set.");
		ctrl.openAppointment();
		ctrl.cancel();
		expect(focusOf(ctrl)).toBe("appointment-edit");
	});

	it("an appointment with no year basis is never sent", async () => {
		const source = as("admin");
		const ctrl = await started({
			...source,
			taxes: async (year) => ({ ...(await source.taxes(year)), yearMeta: null }),
		});
		ctrl.openAppointment();
		await ctrl.saveAppointment();
		expect(noticeOf(ctrl)).toEqual({ kind: "stale", title: W.basisMissing, lines: [] });
	});

	it("no year, no appointment screen; no offer, no year screen", async () => {
		const none = await started(as("admin", { taxes: "none" }));
		none.openAppointment();
		expect(none.screen.value).toEqual({ kind: "list" });
		none.openYear();
		expect(none.screen.value).toMatchObject({ kind: "year", taxYear: 2025 });
		const empty = await started(as("admin", { taxes: "empty" }));
		await empty.start();
		empty.openItem();
		expect(empty.screen.value.kind).toBe("item");
	});

	it("start-year stale and refused answers are said in the server's words", async () => {
		const source = as("admin");
		let answer: TaxWriteResult = { result: "gone", message: "Gone words." };
		const ctrl = await started({
			...source,
			startTaxYear: () => Promise.resolve(answer),
			editTaxYear: () => Promise.resolve(answer),
		});
		ctrl.openYear();
		await ctrl.saveYear();
		expect(noticeOf(ctrl)).toEqual({ kind: "gone", title: "Gone words.", lines: [] });
		answer = { result: "refused", message: "No.", errors: { taxYear: "Too early." }, first: "taxYear" };
		ctrl.openYear();
		await ctrl.saveYear();
		expect(noticeOf(ctrl)).toEqual({ kind: "refused", title: "No.", lines: ["Too early."] });
		ctrl.openAppointment();
		await ctrl.saveAppointment();
		expect(noticeOf(ctrl)?.kind).toBe("refused");
		answer = { result: "stale", message: "Stale." };
		await ctrl.saveAppointment();
		expect(noticeOf(ctrl)?.kind).toBe("stale");
	});
});

describe("copying a worksheet line", () => {
	it("copies the text and says so by name", async () => {
		const copied: string[] = [];
		const ctrl = await started(as("admin"), ids, (text) => {
			copied.push(text);
			return Promise.resolve();
		});
		await ctrl.copy("1200.00", "Box 1");
		expect(copied).toEqual(["1200.00"]);
		expect(noticeOf(ctrl)).toEqual({ kind: "saved", title: "Copied Box 1.", lines: [] });
	});

	it("a clipboard that says no is told to copy by hand", async () => {
		const ctrl = await started(as("admin"), ids, () => Promise.reject(new Error("no")));
		await ctrl.copy("1200.00", "Box 1");
		expect(noticeOf(ctrl)).toEqual({ kind: "problem", title: W.copyFailed, lines: [] });
	});
});

describe("write behaviour on screens that have no form", () => {
	it("setters with no form open do nothing", async () => {
		const ctrl = await started();
		ctrl.setValue("wagesCents", "box1", "1");
		ctrl.setCode(0, "code", "D");
		ctrl.addCode();
		ctrl.removeCode(0);
		ctrl.setItemField("label", "x");
		ctrl.setAppointment("2026-01-01");
		await ctrl.saveValues();
		await ctrl.saveItem();
		expect(ctrl.screen.value).toEqual({ kind: "list" });
		expect(noticeOf(ctrl)).toBeUndefined();
	});
});

describe("survivors of the first mutation sweep", () => {
	it("a server refusal that names box 12 on a W-2 goes to the box 12 list, but not on another form", async () => {
		const source = as("admin");
		const answer: TaxWriteResult = {
			result: "refused",
			message: "Look again.",
			errors: { box12: "Server box 12 words." },
			first: "box12",
		};
		const ctrl = await started({ ...source, saveTaxValues: () => Promise.resolve(answer) });
		ctrl.openValues(rowOf(ctrl, "Sample Bakery").id);
		ctrl.setValue("employerName", "employerName", "Sample Bakery");
		await ctrl.saveValues();
		expect(focusOf(ctrl)).toBe("field:box12");
		expect(noticeOf(ctrl)).toBeUndefined();
		ctrl.cancel();
		ctrl.openValues(rowOf(ctrl, "Sample Retirement Plan").id);
		ctrl.setValue("payerName", "name", "Sample Retirement Plan");
		ctrl.setValue("distributionCode", "box7", "7");
		await ctrl.saveValues();
		expect(focusOf(ctrl)).toBe("status");
		expect(noticeOf(ctrl)?.kind).toBe("refused");
	});

	it("a new form and a changed one are different presses, each with its own request id", async () => {
		const source = as("admin");
		const seen: string[] = [];
		const ctrl = await started({
			...source,
			addTaxItem: (body) => {
				seen.push(body.requestId);
				return Promise.reject(new DataSourceError("Down."));
			},
			editTaxItem: (id, body) => {
				seen.push(body.requestId);
				return Promise.reject(new DataSourceError("Down."));
			},
		});
		ctrl.openItem();
		ctrl.setItemField("label", "Sample Hospital");
		await ctrl.saveItem();
		ctrl.cancel();
		ctrl.openItem(rowOf(ctrl, "Sample Bakery").id);
		ctrl.setItemField("whereItLives", "Somewhere");
		await ctrl.saveItem();
		expect(seen).toHaveLength(2);
		expect(seen[0]).not.toBe(seen[1]);
	});

	it("typing a box 12 line changes only that line", async () => {
		const ctrl = await started();
		ctrl.openValues(rowOf(ctrl, "Sample Bakery").id);
		ctrl.addCode();
		ctrl.addCode();
		ctrl.setCode(1, "code", "W");
		const screen = ctrl.screen.value;
		if (screen.kind !== "values") throw new Error("not the form");
		expect(screen.draft.box12).toEqual([
			{ code: "", amountText: "" },
			{ code: "W", amountText: "" },
		]);
	});
});

describe("setting a year aside, bringing it back, deleting it (MR-455, MR-456)", () => {
	it("a Member and a page with no year buttons do nothing, whatever calls the controller", async () => {
		const ctrl = await started(as("member"));
		expect(ctrl.page()?.yearActions).toBeUndefined();
		await ctrl.setAside();
		await ctrl.bringBack();
		ctrl.askDelete();
		await ctrl.deleteYear();
		expect(ctrl.confirmingDelete.value).toBe(false);
		expect(noticeOf(ctrl)).toBeUndefined();
	});

	it("setting the year aside says so, and the page shows the newest year that is still open", async () => {
		const ctrl = await started(as("admin", { taxes: "list" }));
		const before = ctrl.page()?.title;
		await ctrl.setAside();
		expect(noticeOf(ctrl)?.kind).toBe("saved");
		expect(focusOf(ctrl)).toBe("glance-heading");
		expect(ctrl.page()?.archivedYears.length).toBeGreaterThan(0);
		expect(ctrl.page()?.title).not.toBe(before);
	});

	it("a set-aside year is read, then brought back and open again", async () => {
		const ctrl = await started(as("admin", { taxes: "aside" }));
		await ctrl.start(2024);
		expect(ctrl.page()?.archived).toBe(true);
		expect(ctrl.page()?.canEdit).toBe(false);
		await ctrl.bringBack();
		expect(noticeOf(ctrl)?.kind).toBe("saved");
		await ctrl.start(2024);
		expect(ctrl.page()?.archived).toBe(false);
		expect(ctrl.page()?.canEdit).toBe(true);
	});

	it("the delete asks first: the question opens, cancelling closes it and puts focus back on the button", async () => {
		const ctrl = await started(as("admin", { taxes: "old" }));
		await ctrl.start(2019);
		ctrl.askDelete();
		expect(ctrl.confirmingDelete.value).toBe(true);
		expect(focusOf(ctrl)).toBe("keep-year");
		ctrl.cancelDelete();
		expect(ctrl.confirmingDelete.value).toBe(false);
		expect(focusOf(ctrl)).toBe("year-delete");
		expect(ctrl.page()?.archived).toBe(true);
	});

	it("a confirmed delete removes the year and shows the newest year left", async () => {
		const ctrl = await started(as("admin", { taxes: "old" }));
		await ctrl.start(2019);
		ctrl.askDelete();
		await ctrl.deleteYear();
		expect(noticeOf(ctrl)?.kind).toBe("saved");
		expect(ctrl.confirmingDelete.value).toBe(false);
		expect(ctrl.page()?.archivedYears.includes(2019)).toBe(false);
		expect(ctrl.page()?.title).not.toBe("Taxes 2019");
	});

	it("a year too young to delete is refused with its words and the question closes", async () => {
		const ctrl = await started(as("admin", { taxes: "aside" }));
		await ctrl.start(2024);
		ctrl.askDelete();
		await ctrl.deleteYear();
		expect(noticeOf(ctrl)?.kind).toBe("refused");
		expect(ctrl.confirmingDelete.value).toBe(false);
		expect(focusOf(ctrl)).toBe("status");
	});

	it("an answer that says stale closes the question and reads the page again", async () => {
		const source = as("admin", { taxes: "old" });
		const ctrl = await started({
			...source,
			deleteTaxYear: () => Promise.resolve({ result: "stale", message: "Changed." }),
		});
		await ctrl.start(2019);
		ctrl.askDelete();
		await ctrl.deleteYear();
		expect(noticeOf(ctrl)).toEqual({ kind: "stale", title: "Changed.", lines: [] });
		expect(ctrl.confirmingDelete.value).toBe(false);
	});

	it("a failed send says so and keeps the question open for a retry", async () => {
		const source = as("admin", { taxes: "old" });
		const ctrl = await started({
			...source,
			deleteTaxYear: () => Promise.reject(new DataSourceError("No connection.")),
		});
		await ctrl.start(2019);
		ctrl.askDelete();
		await ctrl.deleteYear();
		expect(noticeOf(ctrl)?.kind).toBe("problem");
		expect(ctrl.confirmingDelete.value).toBe(true);
	});
});

describe("Bob's suggested amount", () => {
	const open = async (label: string, source: DataSource = as("admin")) => {
		const ctrl = await started(source);
		ctrl.openValues(rowOf(ctrl, label).id);
		return ctrl;
	};
	const boxOf = (ctrl: TaxesController, key: string): string | undefined => {
		const screen = ctrl.screen.value;
		return screen.kind === "values" ? screen.draft.texts[key] : undefined;
	};

	it("starts idle, asks for the year on screen, and keeps core's sum of the places Bob named", async () => {
		const asked: number[] = [];
		const source = as("admin");
		const ctrl = await open("Sample Daycare", {
			...source,
			proposeTaxPrefill: (body) => {
				asked.push(body.taxYear);
				return source.proposeTaxPrefill(body);
			},
		});
		expect(ctrl.prefill.value).toEqual({ kind: "idle" });
		await ctrl.suggest();
		expect(asked).toEqual([2025]);
		const state = ctrl.prefill.value;
		if (state.kind !== "done" || state.result.kind !== "proposal") throw new Error("no proposal");
		const found = state.result.proposals.find((p) => p.formKind === "childcare");
		expect(found?.totalCents).toBe(6 * 52_000);
		expect(state.ticked.size).toBe(found?.names.length);
		expect(state.used).toBe(false);
		// Asking changed nothing in the form.
		expect(boxOf(ctrl, "amountPaidCents")).toBeUndefined();
	});

	it("'Use this amount' puts the ticked places' total in the box, moves focus there, and still needs a Save", async () => {
		const ctrl = await open("Sample Daycare");
		await ctrl.suggest();
		ctrl.useSuggestion();
		expect(boxOf(ctrl, "amountPaidCents")).toBe("3120.00");
		expect(focusOf(ctrl)).toBe("field:amountPaid");
		const state = ctrl.prefill.value;
		expect(state.kind === "done" && state.used).toBe(true);
		// Nothing was saved by the press.
		expect(rowOf(ctrl, "Sample Daycare").hasValues).toBe(false);
		ctrl.setValue("providerName", "name", "Little Lynx Day Care");
		ctrl.setValue("childLabel", "childLabel", "Pugsley");
		await ctrl.saveValues();
		expect(noticeOf(ctrl)?.kind).toBe("saved");
		expect(rowOf(ctrl, "Sample Daycare").hasValues).toBe(true);
	});

	it("unticking every place leaves the box as it was, and ticking again lets it fill", async () => {
		const ctrl = await open("Sample Daycare");
		await ctrl.suggest();
		const state = ctrl.prefill.value;
		if (state.kind !== "done" || state.result.kind !== "proposal") throw new Error("no proposal");
		const ref = state.result.proposals.at(0)?.names.at(0)?.ref ?? "";
		ctrl.setValue("amountPaidCents", "amountPaid", "12.00");
		ctrl.tick(ref, false);
		ctrl.useSuggestion();
		expect(boxOf(ctrl, "amountPaidCents")).toBe("12.00");
		const again = ctrl.prefill.value;
		expect(again.kind === "done" && again.used).toBe(false);
		ctrl.tick(ref, true);
		ctrl.useSuggestion();
		expect(boxOf(ctrl, "amountPaidCents")).toBe("3120.00");
	});

	it("a form Bob can't help with, a Member and a busy press do nothing", async () => {
		const bakery = await open("Sample Bakery");
		await bakery.suggest();
		expect(bakery.prefill.value).toEqual({ kind: "idle" });
		const member = await started(as("member"));
		await member.suggest();
		member.useSuggestion();
		expect(member.prefill.value).toEqual({ kind: "idle" });
		let calls = 0;
		const source = as("admin");
		const ctrl = await open("Sample Daycare", {
			...source,
			proposeTaxPrefill: (body) => {
				calls += 1;
				return source.proposeTaxPrefill(body);
			},
		});
		await Promise.all([ctrl.suggest(), ctrl.suggest()]);
		expect(calls).toBe(1);
	});

	it("resting, no model and a failed call say so in words and fill nothing", async () => {
		const source = as("admin");
		const words = [
			{ kind: "resting", text: "Resting.", back: "2026-12-04T05:00:00.000Z" },
			{ kind: "unavailable", text: "No model." },
			{ kind: "junk", text: "Unreadable." },
		] as const;
		for (const answer of words) {
			const ctrl = await open("Sample Daycare", {
				...source,
				proposeTaxPrefill: () => Promise.resolve(answer),
			});
			await ctrl.suggest();
			expect(ctrl.prefill.value).toMatchObject({ kind: "done", result: answer });
			ctrl.useSuggestion();
			expect(boxOf(ctrl, "amountPaidCents")).toBeUndefined();
		}
		const broken = await open("Sample Daycare", {
			...source,
			proposeTaxPrefill: () => Promise.reject(new DataSourceError("Down.")),
		});
		await broken.suggest();
		expect(broken.prefill.value).toEqual({ kind: "problem" });
	});

	it("an answer that arrives after the person left the form is dropped, and leaving clears the box", async () => {
		const source = as("admin");
		let release: () => void = () => undefined;
		const ctrl = await open("Sample Daycare", {
			...source,
			proposeTaxPrefill: async (body) => {
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				return source.proposeTaxPrefill(body);
			},
		});
		const pending = ctrl.suggest();
		expect(ctrl.prefill.value).toEqual({ kind: "working" });
		ctrl.cancel();
		expect(ctrl.prefill.value).toEqual({ kind: "idle" });
		release();
		await pending;
		expect(ctrl.prefill.value).toEqual({ kind: "idle" });
	});
});
