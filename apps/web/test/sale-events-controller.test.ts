import { describe, expect, it } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { createSaleEventsController } from "../src/pages/envelopes/sale-events-controller.ts";
import { SALE_EVENTS_WORDS as W } from "../src/pages/envelopes/sale-events-words.ts";

const counter = () => {
	let n = 0;
	return () => `request-${String((n += 1)).padStart(4, "0")}`;
};

async function ready(
	options: MockOptions = {},
	wrap: (source: DataSource) => DataSource = (s) => s,
	as: "admin" | "member" = "admin",
) {
	const mock = createMockDataSource({ as, ...options });
	const source = wrap(mock);
	const ctrl = createSaleEventsController(source, as, counter());
	await ctrl.start();
	return { ctrl, mock, source };
}
type Ctrl = Awaited<ReturnType<typeof ready>>["ctrl"];

const rows = (ctrl: Ctrl) => (ctrl.load.value.kind === "ready" ? ctrl.load.value.page.view.rows : []);
const fill = (
	ctrl: Ctrl,
	over: Partial<Record<"name" | "tag" | "start" | "end" | "budget", string>> = {},
) => {
	const values = {
		name: "Spider Silk Sale",
		tag: "silk-sale",
		start: "2026-12-04",
		end: "2026-12-06",
		budget: "90",
		...over,
	};
	for (const [field, value] of Object.entries(values)) {
		if (field === "name" || field === "tag" || field === "start" || field === "end" || field === "budget")
			ctrl.setField(field, value);
	}
};

describe("loading", () => {
	it("starts loading, then ready; a source that can't be read is an error, and a retry recovers", async () => {
		const ctrl = createSaleEventsController(createMockDataSource({ as: "admin" }), "admin");
		expect(ctrl.load.value.kind).toBe("loading");
		await ctrl.start();
		expect(ctrl.load.value.kind).toBe("ready");
		const down = await ready({ scenario: "error" });
		expect(down.ctrl.load.value).toEqual({ kind: "error", message: "Can't reach the server right now." });
		const good = createMockDataSource({ as: "admin" });
		let calls = 0;
		const ctrl2 = createSaleEventsController(
			{ ...good, saleEvents: () => (calls++ === 0 ? Promise.reject(new Error("boom")) : good.saleEvents()) },
			"admin",
		);
		await ctrl2.start();
		expect(ctrl2.load.value).toEqual({ kind: "error", message: W.unreachable });
		await ctrl2.start();
		expect(ctrl2.load.value.kind).toBe("ready");
	});
});

describe("adding", () => {
	it("opens a blank form, checks it with core's words, and saves once", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.focus.value.id).toBe("heading");
		await ctrl.save();
		expect(Object.keys(ctrl.errors.value)).toEqual(["name", "tag", "start", "end", "budget"]);
		expect(ctrl.focus.value.id).toBe("summary");
		fill(ctrl);
		await ctrl.save();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.created("Spider Silk Sale") });
		expect(rows(ctrl).map((r) => r.name)).toContain("Spider Silk Sale");
		expect(ctrl.focus.value.id).toBe("status");
	});

	it("one mistake puts focus on its field, and touching the field clears it", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		fill(ctrl, { tag: "groceries" });
		await ctrl.save();
		expect(ctrl.errors.value.tag).toContain("already an envelope's tag");
		expect(ctrl.focus.value.id).toBe("field:tag");
		ctrl.setField("tag", "silk-sale");
		expect(ctrl.errors.value.tag).toBeUndefined();
	});

	it("changing a day clears a word that clashed over the days", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		fill(ctrl, { tag: "cyber-week", start: "2026-12-02", end: "2026-12-04" });
		await ctrl.save();
		expect(ctrl.errors.value.tag).toContain("Cyber Week's word");
		ctrl.setField("start", "2027-01-02");
		expect(ctrl.errors.value.tag).toBeUndefined();
	});

	it("a server refusal keeps the form open with the server's words", async () => {
		const refusing = await ready({}, (s) => ({
			...s,
			saveSaleEvent: () =>
				Promise.resolve({ kind: "refused", errors: { budget: "Too big." }, first: "budget" }),
		}));
		refusing.ctrl.openAdd();
		fill(refusing.ctrl);
		await refusing.ctrl.save();
		expect(refusing.ctrl.editing.value).toEqual({ kind: "new" });
		expect(refusing.ctrl.errors.value).toEqual({ budget: "Too big." });
		expect(refusing.ctrl.notice.value?.kind).toBe("refused");
		expect(refusing.ctrl.focus.value.id).toBe("field:budget");
	});

	it("cancel closes the form and hands focus back to Add", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		ctrl.cancel();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.focus.value.id).toBe("add");
	});

	it("a member can't open a form or save", async () => {
		const { ctrl } = await ready({}, (s) => s, "member");
		ctrl.openAdd();
		expect(ctrl.editing.value).toBeUndefined();
		await ctrl.save();
		expect(ctrl.notice.value).toBeUndefined();
	});
});

describe("editing", () => {
	it("opens with the saved fields, the budget as dollars and cents, and saves the change in place", async () => {
		const { ctrl } = await ready();
		const row = rows(ctrl).find((r) => r.name === "Cyber Week");
		if (row === undefined) throw new Error("no row");
		ctrl.openEdit(row.id);
		expect(ctrl.form.value).toEqual({
			name: "Cyber Week",
			tag: "cyber-week",
			start: "2026-12-01",
			end: "2026-12-07",
			budget: "150.00",
		});
		expect(ctrl.editedRow()?.id).toBe(row.id);
		ctrl.setField("budget", "200");
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.edited("Cyber Week") });
		expect(rows(ctrl).find((r) => r.id === row.id)?.budgetCents).toBe(20000);
		expect(ctrl.focus.value.id).toBe("status");
	});

	it("says nothing changed when the form is as it was", async () => {
		const { ctrl } = await ready();
		const row = rows(ctrl).at(0);
		if (row === undefined) throw new Error("no row");
		ctrl.openEdit(row.id);
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.same });
	});

	it("a row that changed first is stale: the form closes with the words and the list is read again", async () => {
		const { ctrl, mock } = await ready();
		const row = rows(ctrl).find((r) => r.name === "Cyber Week");
		if (row === undefined) throw new Error("no row");
		ctrl.openEdit(row.id);
		await mock.saveSaleEvent({
			requestId: "other-tab",
			id: row.id,
			basis: row.basis,
			...row.fields,
			budgetCents: 99_00,
		});
		ctrl.setField("budget", "300");
		await ctrl.save();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({ kind: "gone", title: W.staleTitle });
		expect(rows(ctrl).find((r) => r.id === row.id)?.budgetCents).toBe(9900);
	});

	it("a row that is gone says so", async () => {
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveSaleEvent: () => Promise.resolve({ kind: "gone", message: "Gone." }),
		}));
		const row = rows(ctrl).at(0);
		if (row === undefined) throw new Error("no row");
		ctrl.openEdit(row.id);
		ctrl.setField("budget", "301");
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "gone", title: W.goneTitle, lines: ["Gone."] });
	});

	it("the word is read-only in the form's check: a typed change is refused", async () => {
		const { ctrl } = await ready();
		const row = rows(ctrl).at(0);
		if (row === undefined) throw new Error("no row");
		ctrl.openEdit(row.id);
		ctrl.setField("tag", "other-word");
		await ctrl.save();
		expect(ctrl.errors.value.tag).toContain("can't change once the sale is saved");
	});
});

describe("a press that can't reach the server", () => {
	it("keeps the form and the request id, so a retry of the same press writes once", async () => {
		const good = createMockDataSource({ as: "admin" });
		const sent: string[] = [];
		let fail = true;
		const source: DataSource = {
			...good,
			saveSaleEvent: (body) => {
				sent.push(body.requestId);
				if (fail) {
					fail = false;
					return Promise.reject(new DataSourceError("offline"));
				}
				return good.saveSaleEvent(body);
			},
		};
		const ctrl = createSaleEventsController(source, "admin", counter());
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl);
		await ctrl.save();
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", lines: ["offline"] });
		await ctrl.save();
		expect(sent[1]).toBe(sent[0]);
		expect(good.allSaleEvents().filter((e) => e.tag === "silk-sale")).toHaveLength(1);
	});

	it("an answer from the server with an error status ends the press: the next one is new", async () => {
		const good = createMockDataSource({ as: "admin" });
		const sent: string[] = [];
		let fail = true;
		const source: DataSource = {
			...good,
			saveSaleEvent: (body) => {
				sent.push(body.requestId);
				if (fail) {
					fail = false;
					return Promise.reject(new DataSourceError("busy", { status: 429 }));
				}
				return good.saveSaleEvent(body);
			},
		};
		const ctrl = createSaleEventsController(source, "admin", counter());
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl);
		await ctrl.save();
		await ctrl.save();
		expect(sent[1]).not.toBe(sent[0]);
	});

	it("another press while one is on its way does nothing", async () => {
		const good = createMockDataSource({ as: "admin" });
		let calls = 0;
		const source: DataSource = {
			...good,
			saveSaleEvent: (body) => {
				calls += 1;
				return good.saveSaleEvent(body);
			},
		};
		const ctrl = createSaleEventsController(source, "admin", counter());
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl);
		const first = ctrl.save();
		await ctrl.save();
		await first;
		expect(calls).toBe(1);
	});
});
