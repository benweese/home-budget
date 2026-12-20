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
		expect(noticeOf(ctrl)).toBeUndefined();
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
