import { describe, expect, it } from "vitest";
import {
	CANT_UNDO_WORDS,
	MAX_CHANGE_TOASTS,
	changeToastReduce,
	changeToastText,
	emptyChangeToasts,
	focusAfterDismiss,
	type ChangeOffer,
	type ChangeToasts,
} from "../src/index.ts";

const saved = (subject = "Graveside"): ChangeOffer => ({ kind: "saved", subject, undo: "available" });
const push = (stack: ChangeToasts, offer: ChangeOffer): ChangeToasts =>
	changeToastReduce(stack, { type: "push", offer });

describe("changeToastText", () => {
	it("says Saved or Deleted, then what, ending in a full stop", () => {
		expect(changeToastText("saved", "Graveside")).toBe("Saved Graveside.");
		expect(changeToastText("deleted", "Graveside")).toBe("Deleted Graveside.");
	});
	it("leaves out the what when there isn't one", () => {
		expect(changeToastText("saved", "")).toBe("Saved.");
		expect(changeToastText("deleted", "")).toBe("Deleted.");
	});
});

describe("pushing a change", () => {
	it("offers Undo for a change that can be undone", () => {
		const stack = push(emptyChangeToasts, saved());
		expect(stack.toasts).toEqual([
			{
				id: 1,
				kind: "saved",
				subject: "Graveside",
				phase: "offered",
				text: "Saved Graveside.",
				canRetry: false,
			},
		]);
		expect(stack.next).toBe(2);
	});
	it("says plainly when a change can't be undone, and gives no Undo", () => {
		const stack = push(emptyChangeToasts, {
			kind: "deleted",
			subject: "Crypt insurance",
			undo: { cant: "It has entries." },
		});
		expect(stack.toasts).toEqual([
			{
				id: 1,
				kind: "deleted",
				subject: "Crypt insurance",
				phase: "final",
				text: `Deleted Crypt insurance. ${CANT_UNDO_WORDS} It has entries.`,
				canRetry: false,
			},
		]);
	});
	it("a reason is optional", () => {
		const stack = push(emptyChangeToasts, { kind: "saved", subject: "", undo: { cant: "" } });
		expect(stack.toasts.at(0)?.text).toBe(`Saved. ${CANT_UNDO_WORDS}`);
	});
	it("gives each toast its own id, counting up", () => {
		const stack = push(push(emptyChangeToasts, saved("A")), saved("B"));
		expect(stack.toasts.map((t) => t.id)).toEqual([1, 2]);
		expect(stack.next).toBe(3);
	});
	it("keeps the newest few: the oldest goes when there are too many", () => {
		let stack = emptyChangeToasts;
		for (const name of ["A", "B", "C", "D", "E"]) stack = push(stack, saved(name));
		expect(MAX_CHANGE_TOASTS).toBe(3);
		expect(stack.toasts.map((t) => t.subject)).toEqual(["C", "D", "E"]);
		expect(stack.toasts.map((t) => t.id)).toEqual([3, 4, 5]);
	});
	it("does not change the stack it was given", () => {
		const before = push(emptyChangeToasts, saved());
		const copy = JSON.parse(JSON.stringify(before)) as ChangeToasts;
		changeToastReduce(before, { type: "push", offer: saved("B") });
		expect(before).toEqual(copy);
	});
});

describe("undoing", () => {
	const one = push(emptyChangeToasts, saved());
	it("says it is undoing, and takes no second press", () => {
		const busy = changeToastReduce(one, { type: "undoing", id: 1 });
		expect(busy.toasts.at(0)).toMatchObject({ phase: "undoing", text: "Undoing…" });
		// A second press while it works changes nothing.
		expect(changeToastReduce(busy, { type: "undoing", id: 1 })).toBe(busy);
	});
	it("says Undone with the words it was given, and has no Undo left", () => {
		const done = changeToastReduce(changeToastReduce(one, { type: "undoing", id: 1 }), {
			type: "result",
			id: 1,
			outcome: { kind: "undone", message: "Graveside is back as it was." },
		});
		expect(done.toasts.at(0)).toMatchObject({
			phase: "undone",
			text: "Undone. Graveside is back as it was.",
			canRetry: false,
		});
	});
	it("a refusal ends it: no Undo left, the reason in words", () => {
		const refused = changeToastReduce(changeToastReduce(one, { type: "undoing", id: 1 }), {
			type: "result",
			id: 1,
			outcome: { kind: "refused", message: "It changed since." },
		});
		expect(refused.toasts.at(0)).toMatchObject({
			phase: "failed",
			text: "Couldn't undo. It changed since.",
			canRetry: false,
		});
	});
	it("a lost connection keeps Undo, so it can be tried again", () => {
		const lost = changeToastReduce(changeToastReduce(one, { type: "undoing", id: 1 }), {
			type: "result",
			id: 1,
			outcome: { kind: "failed", message: "No connection." },
		});
		expect(lost.toasts.at(0)).toMatchObject({
			phase: "failed",
			text: "Couldn't undo. No connection.",
			canRetry: true,
		});
		expect(changeToastReduce(lost, { type: "undoing", id: 1 }).toasts.at(0)?.phase).toBe("undoing");
	});
	it("a refused Undo can't be started again", () => {
		const refused = changeToastReduce(changeToastReduce(one, { type: "undoing", id: 1 }), {
			type: "result",
			id: 1,
			outcome: { kind: "refused", message: "It changed since." },
		});
		expect(changeToastReduce(refused, { type: "undoing", id: 1 })).toBe(refused);
	});
	it("only an offered or retryable toast can start undoing; a result needs an undoing one", () => {
		const finalOne = push(emptyChangeToasts, { kind: "saved", subject: "", undo: { cant: "" } });
		expect(changeToastReduce(finalOne, { type: "undoing", id: 1 })).toBe(finalOne);
		expect(changeToastReduce(one, { type: "result", id: 1, outcome: { kind: "undone", message: "x" } })).toBe(
			one,
		);
		const done = changeToastReduce(changeToastReduce(one, { type: "undoing", id: 1 }), {
			type: "result",
			id: 1,
			outcome: { kind: "undone", message: "x" },
		});
		expect(changeToastReduce(done, { type: "undoing", id: 1 })).toBe(done);
	});
	it("an id that isn't there changes nothing", () => {
		expect(changeToastReduce(one, { type: "undoing", id: 9 })).toBe(one);
		expect(changeToastReduce(one, { type: "dismiss", id: 9 })).toBe(one);
	});
	it("touches only its own toast", () => {
		const two = push(one, saved("B"));
		const busy = changeToastReduce(two, { type: "undoing", id: 2 });
		expect(busy.toasts.map((t) => t.phase)).toEqual(["offered", "undoing"]);
	});
});

describe("dismissing", () => {
	it("removes the toast and keeps the rest in order", () => {
		const three = push(push(push(emptyChangeToasts, saved("A")), saved("B")), saved("C"));
		const after = changeToastReduce(three, { type: "dismiss", id: 2 });
		expect(after.toasts.map((t) => t.subject)).toEqual(["A", "C"]);
		expect(after.next).toBe(4);
	});
	it("clear empties it", () => {
		const two = push(push(emptyChangeToasts, saved("A")), saved("B"));
		expect(changeToastReduce(two, { type: "clear" }).toasts).toEqual([]);
		expect(changeToastReduce(two, { type: "clear" }).next).toBe(3);
	});
});

describe("where focus goes after a dismissal", () => {
	const three = push(push(push(emptyChangeToasts, saved("A")), saved("B")), saved("C"));
	it("to the toast that was after it", () => {
		expect(focusAfterDismiss(three, 1)).toBe(2);
	});
	it("to the one after, not the one before, from the middle", () => {
		expect(focusAfterDismiss(three, 2)).toBe(3);
	});
	it("to the one before when it was the last", () => {
		expect(focusAfterDismiss(three, 3)).toBe(2);
	});
	it("to none when it was the only one, or isn't there", () => {
		const only = push(emptyChangeToasts, saved());
		expect(focusAfterDismiss(only, 1)).toBeUndefined();
		expect(focusAfterDismiss(three, 9)).toBeUndefined();
	});
});
