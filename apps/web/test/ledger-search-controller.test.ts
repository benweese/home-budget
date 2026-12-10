import { describe, expect, it } from "vitest";
import { demoNow } from "@home-budget/mocks";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createLedgerSearchController } from "../src/pages/ledger/search/search-controller.ts";
import { SEARCH_WORDS } from "../src/pages/ledger/search/search-words.ts";

// The Ledger's Search page (MR-196 to MR-199): the controller over the mock source. Core decides what matches; this holds the
// form, the pages read one after another and where focus goes.

const make = (as: "admin" | "member" = "admin", scenario?: "empty") => {
	const source = createMockDataSource({ now: demoNow, as, ...(scenario === undefined ? {} : { scenario }) });
	return { source, ctrl: createLedgerSearchController(source) };
};

const lineIds = (ctrl: ReturnType<typeof make>["ctrl"]): string[] =>
	ctrl.days.value.flatMap((day) => day.lines.map((l) => l.id));

describe("opening the page", () => {
	it("reads the envelopes and people to choose from, and searches nothing yet", async () => {
		const { ctrl } = make();
		expect(ctrl.open.value.kind).toBe("loading");
		await ctrl.start();
		const open = ctrl.open.value;
		expect(open.kind).toBe("ready");
		if (open.kind !== "ready") return;
		expect(open.choices.envelopes.slice(0, 2).map((c) => c.label)).toEqual(["Any envelope", "No envelope"]);
		expect(open.choices.envelopes.map((c) => c.label)).toContain("Groceries");
		expect(open.choices.owners.map((c) => c.label)).toEqual(["Anyone", "The household", "Gomez", "Morticia"]);
		expect(ctrl.state.value.kind).toBe("idle");
		expect(ctrl.days.value).toEqual([]);
		expect(ctrl.focus.value.seq).toBe(0);
	});

	it("says so when it can't read them, and reads again on Try again", async () => {
		const { source } = make();
		let fail = true;
		const flaky: DataSource = {
			...source,
			ledgerSnapshot: () =>
				fail ? Promise.reject(new DataSourceError("The ledger isn't reachable.")) : source.ledgerSnapshot(),
		};
		const ctrl = createLedgerSearchController(flaky);
		await ctrl.start();
		expect(ctrl.open.value).toEqual({ kind: "error", message: "The ledger isn't reachable." });
		fail = false;
		await ctrl.start();
		expect(ctrl.open.value.kind).toBe("ready");
	});
});

describe("searching", () => {
	it("searches what was typed, shows the matches by day and moves focus to the results", async () => {
		const { ctrl } = make();
		await ctrl.start();
		ctrl.setField("text", "gloom coffee");
		ctrl.setField("to", "2026-12-03");
		const searching = ctrl.search();
		expect(ctrl.state.value.kind).toBe("loading");
		await searching;
		expect(ctrl.state.value.kind).toBe("ready");
		expect(ctrl.found.value?.count).toBe(6);
		expect(ctrl.found.value?.countText).toBe("6 matches, $134.00 out, $0.00 in");
		expect(ctrl.days.value.map((d) => d.dayText).slice(0, 2)).toEqual([
			"Thu, Dec 3, 2026",
			"Sat, Nov 28, 2026",
		]);
		expect(ctrl.narrowed()).toBe(true);
		expect(ctrl.nextCursor.value).toBeUndefined();
		expect(ctrl.focus.value).toEqual({ id: "results", seq: 1 });
	});

	it("a search with nothing typed lists every line, and is not narrowed", async () => {
		const { ctrl } = make();
		await ctrl.start();
		await ctrl.search();
		expect(ctrl.found.value?.count).toBe(155);
		expect(ctrl.narrowed()).toBe(false);
		expect(ctrl.nextCursor.value).toBeDefined();
		expect(lineIds(ctrl)).toHaveLength(50);
	});

	it("a member searches too", async () => {
		const { ctrl } = make("member");
		await ctrl.start();
		ctrl.setField("text", "lurch");
		await ctrl.search();
		expect(ctrl.state.value.kind).toBe("ready");
		expect(ctrl.found.value?.count).toBeGreaterThan(0);
	});

	it("another person's Private line is found as Private transaction, never by its words", async () => {
		const { ctrl } = make("admin");
		await ctrl.start();
		ctrl.setField("text", "birthday present");
		await ctrl.search();
		expect(ctrl.found.value?.count).toBe(0);
		ctrl.setField("text", "private transaction");
		await ctrl.search();
		expect(ctrl.days.value.flatMap((d) => d.lines.map((l) => [l.name, l.withheld]))).toEqual([
			["Private transaction", true],
		]);
		const her = make("member");
		await her.ctrl.start();
		her.ctrl.setField("text", "birthday present");
		await her.ctrl.search();
		expect(her.ctrl.found.value?.count).toBe(1);
	});

	it("no match is a state of its own, narrowed; a Ledger with nothing in it is not", async () => {
		const { ctrl } = make();
		await ctrl.start();
		ctrl.setField("text", "zebra");
		await ctrl.search();
		expect(ctrl.found.value).toMatchObject({ count: 0, countText: "No matches" });
		expect(ctrl.narrowed()).toBe(true);
		const nothing = make("admin", "empty");
		await nothing.ctrl.start();
		await nothing.ctrl.search();
		expect(nothing.ctrl.found.value?.count).toBe(0);
		expect(nothing.ctrl.narrowed()).toBe(false);
	});

	it("a call that fails says so, keeps the form, and Try again reads the same search", async () => {
		const { source } = make();
		let fail = true;
		const flaky: DataSource = {
			...source,
			findLedgerLines: (query) =>
				fail ? Promise.reject(new DataSourceError("Not today.")) : source.findLedgerLines(query),
		};
		const ctrl = createLedgerSearchController(flaky);
		await ctrl.start();
		ctrl.setField("text", "lurch");
		await ctrl.search();
		expect(ctrl.state.value).toEqual({ kind: "error", message: "Not today." });
		expect(ctrl.form.value.text).toBe("lurch");
		expect(ctrl.focus.value.seq).toBe(0);
		fail = false;
		await ctrl.retry();
		expect(ctrl.state.value.kind).toBe("ready");
		expect(ctrl.focus.value).toEqual({ id: "results", seq: 1 });
		expect(ctrl.found.value?.count).toBeGreaterThan(0);
	});

	it("Try again reads the search that failed, not the one that was showing before it", async () => {
		const { source } = make();
		let failing = true;
		const flaky: DataSource = {
			...source,
			findLedgerLines: (query) =>
				failing && query.text === "gloom"
					? Promise.reject(new DataSourceError("Not today."))
					: source.findLedgerLines(query),
		};
		const ctrl = createLedgerSearchController(flaky);
		await ctrl.start();
		ctrl.setField("text", "lurch");
		await ctrl.search();
		expect(ctrl.state.value.kind).toBe("ready");
		// The form changes to B and B fails: the retry is B's.
		ctrl.setField("text", "gloom");
		await ctrl.search();
		expect(ctrl.state.value).toEqual({ kind: "error", message: "Not today." });
		expect(ctrl.searched.value?.text).toBe("gloom");
		// Even when the form is changed again before pressing Try again, it asks what failed.
		ctrl.setField("text", "zebra");
		failing = false;
		await ctrl.retry();
		expect(ctrl.state.value.kind).toBe("ready");
		const names = ctrl.days.value.flatMap((d) => d.lines.map((l) => l.name.toLowerCase()));
		expect(names.length).toBeGreaterThan(0);
		expect(names.every((name) => name.includes("gloom"))).toBe(true);
		expect(ctrl.form.value.text).toBe("zebra");
	});

	it("a first search that fails is the one Try again reads, whatever the form says now", async () => {
		const { source } = make();
		let failing = true;
		const flaky: DataSource = {
			...source,
			findLedgerLines: (query) =>
				failing ? Promise.reject(new DataSourceError("Not today.")) : source.findLedgerLines(query),
		};
		const ctrl = createLedgerSearchController(flaky);
		await ctrl.start();
		ctrl.setField("text", "lurch");
		await ctrl.search();
		ctrl.setField("text", "");
		failing = false;
		await ctrl.retry();
		const names = ctrl.days.value.flatMap((d) => d.lines.map((l) => l.name.toLowerCase()));
		expect(names.every((name) => name.includes("lurch"))).toBe(true);
	});

	it("a failure that isn't the app's words reads as the page's own", async () => {
		const { source } = make();
		const broken: DataSource = { ...source, findLedgerLines: () => Promise.reject(new Error("boom")) };
		const ctrl = createLedgerSearchController(broken);
		await ctrl.start();
		await ctrl.search();
		expect(ctrl.state.value).toEqual({ kind: "error", message: "Can't reach the server right now." });
	});

	it("Try again with nothing searched yet and a form that is wrong does nothing", async () => {
		const { ctrl } = make();
		await ctrl.start();
		ctrl.setField("min", "twelve");
		await ctrl.retry();
		expect(ctrl.state.value.kind).toBe("idle");
	});

	it("a search that was answered after a newer one began is dropped", async () => {
		const { source } = make();
		const release: (() => void)[] = [];
		const slow: DataSource = {
			...source,
			findLedgerLines: (query) =>
				new Promise((resolve) => {
					release.push(() => {
						resolve(source.findLedgerLines(query));
					});
				}),
		};
		const ctrl = createLedgerSearchController(slow);
		await ctrl.start();
		ctrl.setField("text", "lurch");
		const first = ctrl.search();
		ctrl.setField("text", "gloom");
		const second = ctrl.search();
		// The newer search answers first, then the older one comes in late and is dropped.
		release.at(1)?.();
		await second;
		release.at(0)?.();
		await first;
		const names = ctrl.days.value.flatMap((d) => d.lines.map((l) => l.name));
		expect(names.length).toBeGreaterThan(0);
		expect(names.every((name) => name.toLowerCase().includes("gloom"))).toBe(true);
		expect(ctrl.focus.value.seq).toBe(1);
	});
});

describe("mistakes in the form", () => {
	it("one mistake: on its field, focus there, More filters opens when the field is in it", async () => {
		const { ctrl } = make();
		await ctrl.start();
		ctrl.setField("min", "twelve");
		await ctrl.search();
		expect(ctrl.errors.value).toEqual({ min: "Enter an amount in dollars and cents, like 12.50." });
		expect(ctrl.moreOpen.value).toBe(true);
		expect(ctrl.focus.value).toEqual({ id: "field:min", seq: 1 });
		expect(ctrl.state.value.kind).toBe("idle");
	});

	it("a mistake in the Find box leaves More filters as it was", async () => {
		const { ctrl } = make();
		await ctrl.start();
		ctrl.setField("text", "x".repeat(101));
		await ctrl.search();
		expect(ctrl.errors.value.text).toBe("Keep the words under 100 characters.");
		expect(ctrl.moreOpen.value).toBe(false);
		expect(ctrl.focus.value.id).toBe("field:text");
	});

	it("two mistakes: focus goes to the summary, and a good search clears them", async () => {
		const { ctrl } = make();
		await ctrl.start();
		ctrl.setField("from", "2026-12-01");
		ctrl.setField("to", "2026-11-01");
		ctrl.setField("min", "9");
		ctrl.setField("max", "8");
		await ctrl.search();
		expect(Object.keys(ctrl.errors.value)).toEqual(["to", "max"]);
		expect(ctrl.focus.value.id).toBe("summary");
		ctrl.setField("to", "2026-12-31");
		ctrl.setField("max", "20");
		await ctrl.search();
		expect(ctrl.errors.value).toEqual({});
		expect(ctrl.state.value.kind).toBe("ready");
	});
});

describe("more pages", () => {
	it("reads the next page after the last one, with the same count and totals, and joins the days", async () => {
		const { ctrl } = make();
		await ctrl.start();
		await ctrl.search();
		const first = lineIds(ctrl);
		const totals = [ctrl.found.value?.outCents, ctrl.found.value?.inCents];
		const loading = ctrl.more();
		expect(ctrl.loadingMore.value).toBe(true);
		await loading;
		expect(ctrl.loadingMore.value).toBe(false);
		const both = lineIds(ctrl);
		expect(both).toHaveLength(100);
		expect(both.slice(0, 50)).toEqual(first);
		expect(new Set(both).size).toBe(100);
		expect([ctrl.found.value?.outCents, ctrl.found.value?.inCents]).toEqual(totals);
		// Not the last page: focus stays on the button that was pressed.
		expect(ctrl.focus.value.seq).toBe(1);
	});

	it("after the last page the button is gone, so focus goes to the results heading", async () => {
		const { ctrl } = make();
		await ctrl.start();
		await ctrl.search();
		await ctrl.more();
		await ctrl.more();
		await ctrl.more();
		expect(lineIds(ctrl)).toHaveLength(155);
		expect(ctrl.nextCursor.value).toBeUndefined();
		expect(ctrl.focus.value).toEqual({ id: "results", seq: 2 });
		// Nothing more to read: asking again does nothing.
		await ctrl.more();
		expect(lineIds(ctrl)).toHaveLength(155);
	});

	it("a page that fails says so beside the button and keeps what was read", async () => {
		const { source } = make();
		let calls = 0;
		const flaky: DataSource = {
			...source,
			findLedgerLines: (query) =>
				(calls += 1) > 1 ? Promise.reject(new DataSourceError("Not today.")) : source.findLedgerLines(query),
		};
		const ctrl = createLedgerSearchController(flaky);
		await ctrl.start();
		await ctrl.search();
		await ctrl.more();
		expect(ctrl.moreError.value).toBe(SEARCH_WORDS.moreFailed);
		expect(ctrl.state.value.kind).toBe("ready");
		expect(lineIds(ctrl)).toHaveLength(50);
		expect(ctrl.nextCursor.value).toBeDefined();
	});

	it("does nothing before a search", async () => {
		const { ctrl } = make();
		await ctrl.start();
		await ctrl.more();
		expect(ctrl.loadingMore.value).toBe(false);
		expect(ctrl.state.value.kind).toBe("idle");
	});
});

describe("Clear", () => {
	it("puts the form back, lists every line again and sends focus to the Find box", async () => {
		const { ctrl } = make();
		await ctrl.start();
		ctrl.setField("text", "zebra");
		ctrl.setField("direction", "out");
		await ctrl.search();
		expect(ctrl.found.value?.count).toBe(0);
		await ctrl.clear();
		expect(ctrl.form.value.text).toBe("");
		expect(ctrl.form.value.direction).toBe("any");
		expect(ctrl.found.value?.count).toBe(155);
		expect(ctrl.narrowed()).toBe(false);
		expect(ctrl.focus.value.id).toBe("find");
	});

	it("also puts away a mistake", async () => {
		const { ctrl } = make();
		await ctrl.start();
		ctrl.setField("min", "x");
		await ctrl.search();
		await ctrl.clear();
		expect(ctrl.errors.value).toEqual({});
	});
});
