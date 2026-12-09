import { describe, expect, it } from "vitest";
import type { MoneyForm } from "../src/pages/envelopes/envelopes-controller.ts";
import {
	coversList,
	editedId,
	editorFocusTarget,
	editorOpen,
} from "../src/pages/envelopes/envelopes-list.ts";

const money: MoneyForm = {
	id: "fester",
	kind: "deposit",
	input: { amountText: "", day: "2026-12-03", note: "" },
};
const NONE = { editing: undefined, money: undefined } as const;

describe("editorOpen", () => {
	it("is true for the form and for the money form, false for neither", () => {
		expect(editorOpen(NONE)).toBe(false);
		expect(editorOpen({ ...NONE, editing: { kind: "new" } })).toBe(true);
		expect(editorOpen({ ...NONE, editing: { kind: "edit", id: "a" } })).toBe(true);
		expect(editorOpen({ ...NONE, money })).toBe(true);
	});
});

describe("coversList", () => {
	it("covers only below 56rem and only while an editor is open", () => {
		expect(coversList(false, true)).toBe(true);
		expect(coversList(false, false)).toBe(false);
		expect(coversList(true, true)).toBe(false);
		expect(coversList(true, false)).toBe(false);
	});
});

describe("editorFocusTarget", () => {
	it("is the money form's heading, else the form's heading, else nothing", () => {
		expect(editorFocusTarget(NONE)).toBeUndefined();
		expect(editorFocusTarget({ ...NONE, editing: { kind: "new" } })).toBe("form-heading");
		expect(editorFocusTarget({ ...NONE, money })).toBe("money-heading");
	});
});

describe("editedId", () => {
	it("names the envelope the form or the money form is open on, and none for a new one", () => {
		expect(editedId(NONE)).toBeUndefined();
		expect(editedId({ ...NONE, editing: { kind: "new" } })).toBeUndefined();
		expect(editedId({ ...NONE, editing: { kind: "edit", id: "reunion" } })).toBe("reunion");
		expect(editedId({ ...NONE, money })).toBe("fester");
	});
});
