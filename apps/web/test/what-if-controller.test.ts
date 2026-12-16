import { describe, expect, it } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createWhatIfController, blankDraft, isFormKind } from "../src/pages/what-if/what-if-controller.ts";
import { WHAT_IF_WORDS as W } from "../src/pages/what-if/what-if-words.ts";

async function opened(as: "admin" | "member" = "member") {
	const source = createMockDataSource({ as });
	const ctrl = createWhatIfController(source);
	await ctrl.open();
	return { ctrl, source };
}
const ready = (ctrl: Awaited<ReturnType<typeof opened>>["ctrl"]) => {
	if (ctrl.load.value.kind !== "ready") throw new Error("not ready");
	return ctrl.load.value.ready;
};

describe("opening", () => {
	it("is loading, then ready with the household's bills and people, today on every day field", async () => {
		const source = createMockDataSource({ as: "member" });
		const ctrl = createWhatIfController(source);
		expect(ctrl.load.value).toEqual({ kind: "loading" });
		expect(ctrl.view.value).toBeUndefined();
		await ctrl.open();
		const r = ready(ctrl);
		expect(r.today).toBe("2026-12-03");
		expect(r.people.map((p) => p.name)).toEqual(["Gomez", "Morticia"]);
		expect(r.bills.map((b) => b.name)).toContain("Crypt insurance");
		expect(r.bills.map((b) => b.name)).not.toContain("Gomez's dividends");
		expect(ctrl.draft.value).toMatchObject({
			kind: "skip-bill",
			to: "2026-12-03",
			on: "2026-12-03",
			from: "2026-12-03",
		});
		expect(ctrl.draft.value.billId).toBe(r.bills.at(0)?.id);
		expect(ctrl.draft.value.personId).toBe("gomez");
		expect(ctrl.view.value?.items).toEqual([]);
	});

	it("says it could not read the snapshot, and can try again", async () => {
		let fail = true;
		const base = createMockDataSource({ as: "member" });
		const source: DataSource = {
			...base,
			partnerSnapshot: () => (fail ? Promise.reject(new DataSourceError("down")) : base.partnerSnapshot()),
		};
		const ctrl = createWhatIfController(source);
		await ctrl.open();
		expect(ctrl.load.value).toEqual({ kind: "error" });
		fail = false;
		await ctrl.open();
		expect(ctrl.load.value.kind).toBe("ready");
	});

	it("reads nothing but the snapshot and writes nothing", async () => {
		const base = createMockDataSource({ as: "admin" });
		const calls: string[] = [];
		const source = new Proxy(base, {
			get: (target, key: string) => {
				const value: unknown = Reflect.get(target, key);
				if (typeof value !== "function") return value;
				return (...args: unknown[]): unknown => {
					calls.push(key);
					const result: unknown = Reflect.apply(value, target, args);
					return result;
				};
			},
		});
		const ctrl = createWhatIfController(source);
		await ctrl.open();
		ctrl.set("billId", "crypt-insurance");
		ctrl.add();
		ctrl.setKind("one-off");
		ctrl.set("label", "Roof");
		ctrl.set("amount", "100");
		ctrl.add();
		ctrl.remove("change-1");
		ctrl.clear();
		expect(new Set(calls)).toEqual(new Set(["partnerSnapshot", "now"]));
	});
});

describe("adding each kind", () => {
	it("skip a bill: the item is listed, the form starts over, a status is said and focus goes to it", async () => {
		const { ctrl } = await opened();
		ctrl.set("billId", "crypt-insurance");
		ctrl.set("which", "all");
		ctrl.add();
		expect(ctrl.scenarios.value).toEqual([
			{ id: "change-1", kind: "skip-bill", itemId: "crypt-insurance", which: "all" },
		]);
		expect(ctrl.status.value).toBe(W.added("Skip Crypt insurance every time (3 in the next 90 days)"));
		expect(ctrl.focus.value).toEqual({ id: "status", seq: 1 });
		expect(ctrl.draft.value.which).toBe("next");
		expect(ctrl.view.value?.items.at(0)?.applied).toBe(true);
	});

	it("move a bill needs a day that has not passed", async () => {
		const { ctrl } = await opened();
		ctrl.setKind("move-bill");
		ctrl.set("billId", "crypt-insurance");
		ctrl.set("to", "");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ to: W.pickDay });
		expect(ctrl.focus.value.id).toBe("to");
		ctrl.set("to", "2026-12-02");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ to: "That day has already passed." });
		ctrl.set("to", "2026-12-30");
		ctrl.add();
		expect(ctrl.scenarios.value).toEqual([
			{ id: "change-3", kind: "move-bill", itemId: "crypt-insurance", to: "2026-12-30" },
		]);
	});

	it("a raise: a percent or an amount, for everyone or one person", async () => {
		const { ctrl } = await opened();
		ctrl.setKind("raise");
		ctrl.set("percent", "5");
		ctrl.add();
		expect(ctrl.scenarios.value.at(0)).toEqual({
			id: "change-1",
			kind: "raise",
			from: "2026-12-03",
			change: { kind: "percent", basisPoints: 500 },
		});
		ctrl.setKind("raise");
		ctrl.set("raiseKind", "amount");
		ctrl.set("amount", "200");
		ctrl.set("whose", "morticia");
		ctrl.add();
		expect(ctrl.scenarios.value.at(1)).toEqual({
			id: "change-2",
			kind: "raise",
			personId: "morticia",
			from: "2026-12-03",
			change: { kind: "amount", cents: 20_000 },
		});
	});

	it("a raise says what is wrong on its field", async () => {
		const { ctrl } = await opened();
		ctrl.setKind("raise");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ percent: "Enter a percent, like 5 or 2.5." });
		expect(ctrl.focus.value.id).toBe("percent");
		ctrl.set("percent", "0");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ percent: "Enter a raise of more than 0%." });
		ctrl.set("raiseKind", "amount");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ "raise-amount": W.pickAmount });
		ctrl.set("amount", "abc");
		ctrl.add();
		expect(ctrl.errors.value["raise-amount"]).toBe("Enter an amount in dollars and cents, like 12.50.");
		ctrl.set("amount", "5");
		ctrl.set("from", "");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ from: W.pickDay });
		expect(ctrl.scenarios.value).toEqual([]);
	});

	it("a job loss needs a person and a day", async () => {
		const { ctrl } = await opened();
		ctrl.setKind("job-loss");
		ctrl.set("personId", "");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ person: W.pickPerson });
		ctrl.set("personId", "nobody");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ person: W.pickPerson });
		ctrl.set("personId", "morticia");
		ctrl.set("from", "");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ from: W.pickDay });
		ctrl.set("from", "2026-12-10");
		ctrl.add();
		expect(ctrl.scenarios.value).toEqual([
			{ id: "change-4", kind: "job-loss", personId: "morticia", from: "2026-12-10" },
		]);
	});

	it("a new regular expense or income, and a one-time one: the way the money goes sets the sign", async () => {
		const { ctrl } = await opened();
		ctrl.setKind("new-recurring");
		ctrl.set("label", "Gym");
		ctrl.set("amount", "25");
		ctrl.set("every", "week");
		ctrl.set("first", "2026-12-07");
		ctrl.add();
		expect(ctrl.scenarios.value.at(0)).toEqual({
			id: "change-1",
			kind: "new-recurring",
			label: "Gym",
			amountCents: -2_500,
			every: "week",
			first: "2026-12-07",
		});
		ctrl.setKind("one-off");
		ctrl.set("label", "Gift");
		ctrl.set("direction", "in");
		ctrl.set("amount", "12.50");
		ctrl.set("on", "2026-12-20");
		ctrl.add();
		expect(ctrl.scenarios.value.at(1)).toEqual({
			id: "change-2",
			kind: "one-off",
			label: "Gift",
			amountCents: 1_250,
			on: "2026-12-20",
		});
	});

	it("says every mistake of a one-off on its own field, the name first", async () => {
		const { ctrl } = await opened();
		ctrl.setKind("one-off");
		ctrl.set("label", "Roof");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ amount: W.pickAmount });
		ctrl.set("amount", "0");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ amount: "Enter an amount that is not zero." });
		ctrl.set("label", "");
		ctrl.set("amount", "5");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ label: "Give it a short name." });
		expect(ctrl.focus.value.id).toBe("label");
		ctrl.set("label", "x".repeat(41));
		ctrl.set("on", "2026-12-02");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ label: "Keep the name to 40 characters." });
		ctrl.set("label", "Roof");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ on: "That day has already passed." });
		ctrl.set("on", "");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ on: W.pickDay });
		ctrl.set("amount", "99999999999");
		ctrl.set("on", "2026-12-05");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ amount: "That amount is too big." });
	});

	it("a skip with no bill says so", async () => {
		const { ctrl } = await opened();
		ctrl.set("billId", "");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ bill: W.pickBill });
		ctrl.setKind("move-bill");
		ctrl.set("billId", "");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ bill: W.pickBill });
	});

	it("a change in a field clears the mistakes", async () => {
		const { ctrl } = await opened();
		ctrl.setKind("raise");
		ctrl.add();
		expect(Object.keys(ctrl.errors.value)).toHaveLength(1);
		ctrl.set("percent", "5");
		expect(ctrl.errors.value).toEqual({});
	});

	it("stops at the most changes at once, and says so on the kind field", async () => {
		const { ctrl } = await opened();
		ctrl.setKind("one-off");
		for (let i = 0; i < 12; i++) {
			ctrl.set("label", "One");
			ctrl.set("amount", "1");
			ctrl.add();
		}
		expect(ctrl.scenarios.value).toHaveLength(12);
		ctrl.set("label", "One");
		ctrl.set("amount", "1");
		ctrl.add();
		expect(ctrl.scenarios.value).toHaveLength(12);
		expect(ctrl.errors.value).toEqual({ kind: W.limit(12) });
		expect(ctrl.focus.value.id).toBe("kind");
	});

	it("does nothing before it is ready", () => {
		const ctrl = createWhatIfController(createMockDataSource({}));
		ctrl.add();
		expect(ctrl.scenarios.value).toEqual([]);
		ctrl.setKind("raise");
		expect(ctrl.draft.value.kind).toBe("raise");
	});
});

describe("removing", () => {
	it("one change at a time puts the numbers back, and says which", async () => {
		const { ctrl } = await opened();
		ctrl.set("billId", "crypt-insurance");
		ctrl.add();
		ctrl.setKind("one-off");
		ctrl.set("label", "Roof");
		ctrl.set("amount", "10");
		ctrl.add();
		const withBoth = ctrl.view.value?.scenario.endCents;
		ctrl.remove("change-1");
		expect(ctrl.scenarios.value.map((s) => s.id)).toEqual(["change-2"]);
		expect(ctrl.status.value).toBe(W.removed("Skip the next Crypt insurance (Thu, Dec 31)"));
		expect(ctrl.view.value?.scenario.endCents).not.toBe(withBoth);
		expect(ctrl.focus.value.id).toBe("status");
	});

	it("every change at once", async () => {
		const { ctrl } = await opened();
		ctrl.add();
		ctrl.add();
		ctrl.clear();
		expect(ctrl.scenarios.value).toEqual([]);
		expect(ctrl.status.value).toBe(W.removedAll);
		expect(ctrl.view.value?.items).toEqual([]);
	});
});

describe("the helpers", () => {
	it("knows a form kind and starts a blank draft", () => {
		expect(isFormKind("raise")).toBe(true);
		expect(isFormKind("nope")).toBe(false);
		expect(blankDraft("raise", "2026-12-03")).toMatchObject({
			kind: "raise",
			billId: "",
			personId: "",
			from: "2026-12-03",
		});
	});
});

describe("opening from a link", () => {
	const openWith = async (search: string) => {
		const ctrl = createWhatIfController(createMockDataSource({ as: "member" }));
		await ctrl.open(search);
		return ctrl;
	};

	it("puts the changes the link carries on the list, with a status, and nothing else", async () => {
		const ctrl = await openWith("?raise=5&loss=morticia");
		expect(ctrl.scenarios.value.map((s) => s.kind)).toEqual(["raise", "job-loss"]);
		expect(ctrl.view.value?.items.map((i) => i.label)).toEqual([
			"A 5% raise for everyone's pay, from Thu, Dec 3",
			"Morticia's income stops on Thu, Dec 3",
		]);
		expect(ctrl.status.value).toBe(W.loadedFromLink(2));
		expect(ctrl.status.value).toContain("Nothing is saved");
		expect(ctrl.focus.value.id).toBe("none");
	});

	it("each one can be removed like any other, and new ones still get their own ids", async () => {
		const ctrl = await openWith("raise=5");
		ctrl.remove("link-1");
		expect(ctrl.scenarios.value).toEqual([]);
		await ctrl.open("raise=5&stop");
		expect(ctrl.scenarios.value).toHaveLength(2);
		ctrl.setKind("one-off");
		ctrl.set("label", "Roof");
		ctrl.set("amount", "100");
		ctrl.add();
		expect(new Set(ctrl.scenarios.value.map((s) => s.id)).size).toBe(3);
	});

	it("says it in the singular for one change", () => {
		expect(W.loadedFromLink(1)).toContain("1 change from a link");
		expect(W.loadedFromLink(3)).toContain("3 changes from a link");
	});

	it("garbage, an unknown person and an empty query are read safely: left out, or listed with the reason", async () => {
		for (const search of [
			"",
			"?",
			"?nonsense",
			"?raise=abc",
			`?${"&".repeat(5_000)}`,
			"?as=admin&mock=empty",
		]) {
			const ctrl = await openWith(search);
			expect(ctrl.scenarios.value).toEqual([]);
			expect(ctrl.status.value).toBe("");
		}
		const ctrl = await openWith("?loss=fester");
		expect(ctrl.view.value?.items.at(0)).toMatchObject({
			label: "A job loss",
			applied: false,
			effect: "Nothing to change: that person isn't in the household.",
		});
	});

	it("reads at most twelve, and a changed list is not replaced when it is opened again", async () => {
		const ctrl = await openWith(Array.from({ length: 20 }, () => "stop").join("&"));
		expect(ctrl.scenarios.value).toHaveLength(12);
		await ctrl.open("raise=5");
		expect(ctrl.scenarios.value).toHaveLength(12);
	});

	it("writes nothing: only the snapshot is read", async () => {
		const base = createMockDataSource({ as: "member" });
		const calls: string[] = [];
		const source = new Proxy(base, {
			get: (target, key: string) => {
				const value: unknown = Reflect.get(target, key);
				if (typeof value !== "function") return value;
				return (...args: unknown[]): unknown => {
					calls.push(key);
					return Reflect.apply(value, target, args);
				};
			},
		});
		const ctrl = createWhatIfController(source);
		await ctrl.open("?raise=5&cut=crypt-insurance");
		expect(new Set(calls)).toEqual(new Set(["partnerSnapshot", "now"]));
	});
});

describe("all income stops, and the ways to cut", () => {
	it("all income stops is added from its own form kind", async () => {
		const { ctrl } = await opened();
		expect(isFormKind("income-stops")).toBe(true);
		ctrl.setKind("income-stops");
		ctrl.add();
		expect(ctrl.view.value?.items.at(0)?.label).toBe("All income stops on Thu, Dec 3");
		expect(ctrl.errors.value).toEqual({});
		ctrl.setKind("income-stops");
		ctrl.set("from", "");
		ctrl.add();
		expect(ctrl.errors.value).toEqual({ from: W.pickDay });
	});

	it("the cuts follow the list: loading, then ready, and different once a change is added", async () => {
		const source = createMockDataSource({ as: "member" });
		const ctrl = createWhatIfController(source);
		expect(ctrl.cuts.value).toEqual({ kind: "loading" });
		await ctrl.open();
		const before = ctrl.cuts.value;
		expect(before.kind).toBe("ready");
		ctrl.setKind("income-stops");
		ctrl.add();
		const after = ctrl.cuts.value;
		expect(after.kind === "ready" && after.cuts.base.items).toHaveLength(1);
	});

	it("adds one way to cut as a change that can be removed, and what is left to save shrinks", async () => {
		const { ctrl } = await opened();
		const first = ctrl.cuts.value;
		if (first.kind !== "ready") throw new Error("no cuts");
		const cut = first.cuts.cuts.at(0);
		if (cut === undefined) throw new Error("no cut to add");
		ctrl.addCut(cut.id);
		expect(ctrl.scenarios.value).toHaveLength(1);
		expect(ctrl.scenarios.value.at(0)?.kind).toBe("cut");
		expect(ctrl.status.value).toContain("Added: Cut ");
		expect(ctrl.focus.value.id).toBe("status");
		// What was cut is not cut again at the same size: the same item (if still offered) saves less.
		const next = ctrl.cuts.value;
		const again = next.kind === "ready" ? next.cuts.cuts.find((c) => c.id === cut.id) : undefined;
		expect(again === undefined || again.savingsCents < cut.savingsCents).toBe(true);
		ctrl.remove(ctrl.scenarios.value.at(0)?.id ?? "");
		expect(ctrl.scenarios.value).toEqual([]);
		ctrl.addCut("item:does-not-exist");
		expect(ctrl.scenarios.value).toEqual([]);
	});

	it("adds the chosen set at once, as many as fit, and says when the list is full", async () => {
		const { ctrl } = await opened();
		ctrl.setKind("income-stops");
		ctrl.add();
		const state = ctrl.cuts.value;
		if (state.kind !== "ready") throw new Error("no cuts");
		expect(state.cuts.chosen.length).toBeGreaterThan(0);
		ctrl.addChosenCuts();
		expect(ctrl.scenarios.value.length).toBe(1 + state.cuts.chosen.length);
		expect(ctrl.status.value).toBe(
			state.cuts.chosen.length === 1 ? ctrl.status.value : W.addedMany(state.cuts.chosen.length),
		);
		// Fill the list to the limit, then adding says so and adds nothing.
		for (let i = 0; i < 12; i++) {
			ctrl.setKind("income-stops");
			ctrl.add();
		}
		const size = ctrl.scenarios.value.length;
		const open = ctrl.cuts.value;
		const any = open.kind === "ready" ? open.cuts.cuts.at(0) : undefined;
		if (any !== undefined) ctrl.addCut(any.id);
		expect(ctrl.scenarios.value).toHaveLength(size);
		expect(ctrl.status.value).toBe(W.limit(12));
	});

	it("does nothing before it is ready", () => {
		const ctrl = createWhatIfController(createMockDataSource({ as: "member" }));
		ctrl.addCut("item:x");
		ctrl.addChosenCuts();
		expect(ctrl.scenarios.value).toEqual([]);
	});
});
