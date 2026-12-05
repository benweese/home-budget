import { describe, expect, it } from "vitest";
import {
	ARRANGE_WORDS,
	arrangeLayout,
	cleanDashboardOrder,
	dashboardLayout,
	dashboardLayoutFor,
	isMovableWidget,
	isUsualOrder,
	MOVABLE_WIDGETS,
	movableOrder,
	moveWidgetOnto,
	moveWidgetStep,
	sameOrder,
	widgetPlace,
	widgetTitle,
	type DashboardWidget,
} from "../src/index.ts";

const admin = dashboardLayout("admin");
const member = dashboardLayout("member");
const ids = (layout: readonly DashboardWidget[]) => layout.map((w) => w.id);
const USUAL = [
	"verdict",
	"job-health",
	"tiles",
	"savings",
	"owed-to-family",
	"chart",
	"envelopes",
	"add-charge",
] as const;

describe("which cards move", () => {
	it("names every movable card, each in both roles' fixed layouts in the same order", () => {
		expect(MOVABLE_WIDGETS.map((w) => w.id)).toEqual(USUAL);
		expect(movableOrder(admin)).toEqual(USUAL);
		expect(movableOrder(member)).toEqual(USUAL);
	});

	it("leaves the reserved spots and the card that draws nothing of its own where they are", () => {
		for (const id of ["flags", "ask-bob", "needs-note"] as const) expect(isMovableWidget(id)).toBe(false);
		expect(isMovableWidget("chart")).toBe(true);
		expect(isMovableWidget("nope")).toBe(false);
	});

	it("names a card by its title, and one that doesn't move by its id", () => {
		expect(widgetTitle("tiles")).toBe("At a glance");
		expect(widgetTitle("job-health")).toBe("Bank status");
		expect(widgetTitle("flags")).toBe("flags");
	});
});

describe("what a stored order says", () => {
	it("keeps known, movable ids once each, in the order stored", () => {
		expect(cleanDashboardOrder(["chart", "verdict", "chart", "savings"])).toEqual([
			"chart",
			"verdict",
			"savings",
		]);
	});

	it("drops unknown ids, ones that don't move, and anything that isn't a text", () => {
		expect(cleanDashboardOrder(["flags", "ask-bob", "nope", 7, null, "tiles"])).toEqual(["tiles"]);
	});

	it("reads anything that isn't a list as no order", () => {
		for (const v of [undefined, null, "chart", 4, {}, { 0: "chart" }])
			expect(cleanDashboardOrder(v)).toEqual([]);
	});
});

describe("applying a saved order", () => {
	it("changes nothing without one, or with a bad one", () => {
		for (const v of [undefined, [], "x", ["nope"]]) expect(arrangeLayout(admin, v)).toEqual(admin);
		expect(dashboardLayoutFor("member", undefined)).toEqual(member);
	});

	it("puts the movable cards in the saved order, into the slots they take", () => {
		const order = [
			"add-charge",
			"chart",
			"verdict",
			"job-health",
			"tiles",
			"savings",
			"owed-to-family",
			"envelopes",
		];
		const layout = arrangeLayout(admin, order);
		expect(movableOrder(layout)).toEqual(order);
		// The reserved spots and the note card never move: slots 2 (flags), 3 (needs-note) and 10 (ask-bob).
		expect(layout.at(2)).toEqual(admin.at(2));
		expect(layout.at(3)).toEqual(admin.at(3));
		expect(layout.at(10)).toEqual(admin.at(10));
		expect(layout.map((w) => w.id).slice(0, 2)).toEqual(["add-charge", "chart"]);
	});

	it("keeps each card's own flags with it (desktop only stays desktop only)", () => {
		const layout = arrangeLayout(admin, ["owed-to-family", "verdict"]);
		expect(layout.find((w) => w.id === "owed-to-family")).toEqual({
			id: "owed-to-family",
			mobile: false,
			shown: true,
		});
		expect(layout.at(0)?.id).toBe("owed-to-family");
	});

	it("keeps the same cards: nothing added, lost or doubled", () => {
		const layout = arrangeLayout(admin, ["envelopes", "envelopes", "nope", "verdict"]);
		expect(ids(layout).slice().sort()).toEqual(ids(admin).slice().sort());
	});

	it("puts a card missing from the saved order after the card it follows", () => {
		// "savings" and "owed-to-family" are not saved: each goes after its predecessor in the fixed order.
		const layout = arrangeLayout(admin, [
			"add-charge",
			"tiles",
			"verdict",
			"job-health",
			"chart",
			"envelopes",
		]);
		expect(movableOrder(layout)).toEqual([
			"add-charge",
			"tiles",
			"savings",
			"owed-to-family",
			"verdict",
			"job-health",
			"chart",
			"envelopes",
		]);
	});

	it("puts a card missing from a short saved order near where it sits in the usual order", () => {
		expect(movableOrder(arrangeLayout(admin, ["chart"])).at(0)).toBe("verdict");
		expect(movableOrder(arrangeLayout(admin, ["chart"]))).toEqual([
			"verdict",
			"job-health",
			"tiles",
			"savings",
			"owed-to-family",
			"chart",
			"envelopes",
			"add-charge",
		]);
	});

	it("works for a member's layout, which has no flags spot", () => {
		const layout = dashboardLayoutFor("member", ["add-charge", ...USUAL.slice(0, 7)]);
		expect(layout).toHaveLength(member.length);
		expect(movableOrder(layout).at(0)).toBe("add-charge");
	});

	it("says whether the order is the app's own", () => {
		expect(isUsualOrder("admin", admin)).toBe(true);
		expect(
			isUsualOrder("admin", arrangeLayout(admin, ["chart", ...USUAL.filter((id) => id !== "chart")])),
		).toBe(false);
		expect(isUsualOrder("admin", arrangeLayout(admin, [...USUAL]))).toBe(true);
		expect(sameOrder(["a", "b"], ["a", "b"])).toBe(true);
		expect(sameOrder(["a", "b"], ["b", "a"])).toBe(false);
		expect(sameOrder(["a"], ["a", "b"])).toBe(false);
	});
});

describe("where a card sits", () => {
	it("counts the cards seen: all on a wide screen, without the desktop-only one on a phone", () => {
		expect(widgetPlace(admin, "savings", true)).toEqual({ position: 4, total: 8, words: "4 of 8" });
		expect(widgetPlace(admin, "chart", true)).toEqual({ position: 6, total: 8, words: "6 of 8" });
		expect(widgetPlace(admin, "chart", false)).toEqual({ position: 5, total: 7, words: "5 of 7" });
		expect(widgetPlace(admin, "owed-to-family", false)).toBeUndefined();
		expect(widgetPlace(admin, "flags", true)).toBeUndefined();
	});

	it("doesn't count a card that is not shown", () => {
		const hidden = admin.map((w) => (w.id === "savings" ? { ...w, shown: false } : w));
		expect(widgetPlace(hidden, "savings", true)).toBeUndefined();
		expect(widgetPlace(hidden, "chart", true)?.total).toBe(7);
	});
});

describe("moving one place", () => {
	it("moves a card up and says where it is now", () => {
		const r = moveWidgetStep(admin, "chart", -1, true);
		expect(r.ok && r.words).toBe("Moved Balance chart up. It is now 5 of 8.");
		expect(r.ok && r.order).toEqual([
			"verdict",
			"job-health",
			"tiles",
			"savings",
			"chart",
			"owed-to-family",
			"envelopes",
			"add-charge",
		]);
	});

	it("moves the second card up into the first place, and the last card down into the last", () => {
		const up = moveWidgetStep(admin, "job-health", -1, true);
		expect(up.ok && up.order.at(0)).toBe("job-health");
		expect(up.ok && up.words).toBe("Moved Bank status up. It is now 1 of 8.");
		const down = moveWidgetStep(admin, "envelopes", 1, true);
		expect(down.ok && down.order.at(-1)).toBe("envelopes");
	});

	it("a card that isn't drawn has nowhere to move from", () => {
		expect(moveWidgetStep(admin, "owed-to-family", 1, false)).toEqual({ ok: false, kind: "same" });
	});

	it("moves a card down", () => {
		const r = moveWidgetStep(admin, "verdict", 1, true);
		expect(r.ok && r.words).toBe("Moved Verdict down. It is now 2 of 8.");
		expect(r.ok && r.order.slice(0, 2)).toEqual(["job-health", "verdict"]);
	});

	it("steps over the desktop-only card on a phone, so the press shows", () => {
		const r = moveWidgetStep(admin, "chart", -1, false);
		expect(r.ok && r.order).toEqual([
			"verdict",
			"job-health",
			"tiles",
			"chart",
			"savings",
			"owed-to-family",
			"envelopes",
			"add-charge",
		]);
		expect(r.ok && r.words).toBe("Moved Balance chart up. It is now 4 of 7.");
	});

	it("says it is already first or last instead of moving", () => {
		expect(moveWidgetStep(admin, "verdict", -1, true)).toEqual({
			ok: false,
			kind: "end",
			words: "Verdict is already first.",
		});
		expect(moveWidgetStep(admin, "add-charge", 1, true)).toEqual({
			ok: false,
			kind: "end",
			words: "Add a charge is already last.",
		});
	});

	it("says a card the phone doesn't draw is at an end (it has no place there)", () => {
		expect(moveWidgetStep(admin, "owed-to-family", 1, false).ok).toBe(false);
	});

	it("builds on the order as it is now, not the usual one", () => {
		const layout = arrangeLayout(admin, ["add-charge", ...USUAL.slice(0, 7)]);
		const r = moveWidgetStep(layout, "add-charge", 1, true);
		expect(r.ok && r.order.slice(0, 2)).toEqual(["verdict", "add-charge"]);
	});
});

describe("moving onto another card", () => {
	it("takes the other card's place, and the cards between shift along", () => {
		const up = moveWidgetOnto(admin, "add-charge", "verdict", true);
		expect(up.ok && up.order).toEqual(["add-charge", ...USUAL.slice(0, 7)]);
		expect(up.ok && up.words).toBe("Moved Add a charge up. It is now 1 of 8.");
		const down = moveWidgetOnto(admin, "verdict", "tiles", true);
		expect(down.ok && down.order.slice(0, 3)).toEqual(["job-health", "tiles", "verdict"]);
		expect(down.ok && down.words).toBe("Moved Verdict down. It is now 3 of 8.");
	});

	it("does nothing onto itself, or onto a card that isn't seen", () => {
		expect(moveWidgetOnto(admin, "tiles", "tiles", true)).toEqual({ ok: false, kind: "same" });
		expect(moveWidgetOnto(admin, "tiles", "owed-to-family", false)).toEqual({ ok: false, kind: "same" });
		expect(moveWidgetOnto(admin, "owed-to-family", "tiles", false)).toEqual({ ok: false, kind: "same" });
	});
});

describe("the words", () => {
	it("names the buttons and says where the order is kept", () => {
		expect(ARRANGE_WORDS.open).toBe("Rearrange the cards");
		expect(ARRANGE_WORDS.done).toBe("Done rearranging");
		expect(ARRANGE_WORDS.reset).toBe("Back to the usual order");
		expect(ARRANGE_WORDS.hint).toContain("saved for you only");
	});
});
