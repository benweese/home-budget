import type { BreakdownReceipt } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { describe, expect, it, vi } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import {
	createBreakdownController,
	fileName,
	attaches,
	queryOf,
	rangeError,
	EMPTY_FORM,
	type BreakdownBrowser,
} from "../src/pages/breakdown/breakdown-controller.ts";
import type { BreakdownPdfInput } from "../src/pages/breakdown/breakdown-pdf.ts";
import { BREAKDOWN_PAGE_WORDS as W } from "../src/pages/breakdown/breakdown-words.ts";

function host(over: Partial<BreakdownBrowser> = {}) {
	const made: BreakdownPdfInput[] = [];
	const revoked: string[] = [];
	const shared: File[] = [];
	const browser: BreakdownBrowser = {
		make: (input) => {
			made.push(input);
			return Promise.resolve({ bytes: new Uint8Array([1]), pages: 2, unopened: [] });
		},
		createUrl: () => `blob:${String(made.length)}`,
		revokeUrl: (url) => {
			revoked.push(url);
		},
		canShare: () => true,
		share: (file) => {
			shared.push(file);
			return Promise.resolve();
		},
		...over,
	};
	return { browser, made, revoked, shared };
}

const source = () => createMockDataSource({ as: "member", now: demoNow });

async function withFund(h = host(), from: DataSource = source()) {
	const ctrl = createBreakdownController(from, h.browser);
	await ctrl.load();
	await ctrl.choose({ pick: "fund:fester" });
	return ctrl;
}

const reportOf = (ctrl: ReturnType<typeof createBreakdownController>) => {
	const state = ctrl.state.value;
	return state.kind === "ready" ? state.page.report : undefined;
};

describe("the breakdown controller", () => {
	it("starts with the choices and no report, then takes the report's title as the heading", async () => {
		const ctrl = createBreakdownController(source(), host().browser);
		await ctrl.load();
		expect(reportOf(ctrl)).toBeUndefined();
		await ctrl.choose({ pick: "fund:fester" });
		expect(ctrl.form.value.heading).toBe("Uncle Fester's gift");
		expect(reportOf(ctrl)?.title).toBe("Uncle Fester's gift");
	});

	it("keeps a typed heading through a new day, and takes the new title on a new pick", async () => {
		const ctrl = await withFund();
		ctrl.write({ heading: "Holiday money" });
		await ctrl.choose({ from: "2026-11-01" });
		expect(ctrl.form.value.heading).toBe("Holiday money");
		await ctrl.choose({ pick: "fund:fester" });
		expect(ctrl.form.value.heading).toBe("Uncle Fester's gift");
	});

	it("makes the PDF from exactly what is shown, named after the heading and the day", async () => {
		const h = host();
		const ctrl = await withFund(h);
		ctrl.write({ heading: "  For the Frumps!  ", includeNotes: true });
		await ctrl.make();
		expect(h.made).toHaveLength(1);
		expect(h.made[0]).toEqual({
			title: "For the Frumps!",
			periodText: reportOf(ctrl)?.periodText,
			madeText: "Dec 3, 2026",
			figures: reportOf(ctrl)?.figures,
			lines: reportOf(ctrl)?.lines,
			includeNotes: true,
			receipts: [],
		});
		const pdf = ctrl.pdf.value;
		expect(pdf).toMatchObject({ kind: "ready", url: "blob:1", pages: 2 });
		if (pdf.kind !== "ready") throw new Error("no PDF");
		expect(pdf.file.name).toBe("for-the-frumps-2026-12-03.pdf");
		expect(pdf.file.type).toBe("application/pdf");
		await ctrl.share();
		expect(h.shared).toEqual([pdf.file]);
	});

	it("makes nothing without a report or a heading", async () => {
		const h = host();
		const ctrl = createBreakdownController(source(), h.browser);
		await ctrl.load();
		await ctrl.make();
		await ctrl.choose({ pick: "fund:fester" });
		ctrl.write({ heading: "   " });
		await ctrl.make();
		expect(h.made).toEqual([]);
		expect(ctrl.pdf.value.kind).toBe("none");
	});

	it("throws a made PDF away as soon as anything changes", async () => {
		for (const change of [
			(c: ReturnType<typeof createBreakdownController>) => {
				c.write({ includeNotes: true });
			},
			(c: ReturnType<typeof createBreakdownController>) => {
				c.write({ heading: "Other" });
			},
			(c: ReturnType<typeof createBreakdownController>) => void c.choose({ to: "2026-12-01" }),
			(c: ReturnType<typeof createBreakdownController>) => {
				c.close();
			},
		]) {
			const h = host();
			const ctrl = await withFund(h);
			await ctrl.make();
			change(ctrl);
			expect(ctrl.pdf.value.kind).toBe("none");
			expect(h.revoked).toEqual(["blob:1"]);
		}
	});

	it("drops a PDF that finishes after something changed", async () => {
		let finish = (): void => undefined;
		let started = false;
		const h = host({
			make: () =>
				new Promise((resolve) => {
					started = true;
					finish = () => {
						resolve({ bytes: new Uint8Array([1]), pages: 1, unopened: [] });
					};
				}),
		});
		const ctrl = await withFund(h);
		const running = ctrl.make();
		expect(ctrl.pdf.value.kind).toBe("making");
		await vi.waitFor(() => {
			expect(started).toBe(true);
		});
		ctrl.write({ heading: "Changed" });
		finish();
		await running;
		expect(ctrl.pdf.value.kind).toBe("none");
	});

	it("says so when the PDF can't be made, and when sharing doesn't work, but not when the sheet is closed", async () => {
		const failing = await withFund(host({ make: () => Promise.reject(new Error("no")) }));
		await failing.make();
		expect(failing.pdf.value).toEqual({ kind: "failed", message: W.failed });

		const closed = new Error("closed");
		closed.name = "AbortError";
		let error: Error = closed;
		const ctrl = await withFund(host({ share: () => Promise.reject(error) }));
		await ctrl.make();
		await ctrl.share();
		expect(ctrl.shareError.value).toBe("");
		error = new Error("nope");
		await ctrl.share();
		expect(ctrl.shareError.value).toBe(W.shareFailed);
	});

	it("reads nothing for days the wrong way round, and shows why", async () => {
		let reads = 0;
		const from = source();
		const ctrl = await withFund(host(), {
			...from,
			breakdown: (query) => {
				reads += 1;
				return from.breakdown(query);
			},
		});
		await ctrl.choose({ from: "2026-12-02" });
		const before = reads;
		await ctrl.choose({ to: "2026-12-01" });
		expect(reads).toBe(before);
		expect(rangeError(ctrl.form.value)).toBe(W.badRange);
	});

	it("shows an error with its words, and drops an answer that is no longer the latest", async () => {
		const from = source();
		let fail = true;
		let release = (): void => undefined;
		const ctrl = createBreakdownController(
			{
				...from,
				breakdown: async (query) => {
					if (fail) throw new DataSourceError("Down.");
					if (query?.pick === undefined) {
						await new Promise<void>((resolve) => {
							release = resolve;
						});
					}
					return from.breakdown(query);
				},
			},
			host().browser,
		);
		await ctrl.load();
		expect(ctrl.state.value).toEqual({ kind: "error", message: "Down." });
		fail = false;
		const slow = ctrl.load();
		await ctrl.choose({ pick: "fund:fester" });
		release();
		await slow;
		expect(reportOf(ctrl)?.title).toBe("Uncle Fester's gift");
	});

	it("turns the form into a question", () => {
		expect(queryOf(EMPTY_FORM)).toEqual({});
		expect(queryOf({ ...EMPTY_FORM, pick: "tag:sandals", from: "2026-11-01", to: "nope" })).toEqual({
			pick: { kind: "tag", tag: "sandals" },
			from: "2026-11-01",
		});
		expect(queryOf({ ...EMPTY_FORM, pick: "fund:a:b", to: "2026-11-02" })).toEqual({
			pick: { kind: "fund", id: "a:b" },
			to: "2026-11-02",
		});
		expect(rangeError({ from: "2026-12-01", to: "2026-12-01" })).toBeUndefined();
		expect(fileName("!!!", "2026-12-03")).toBe("breakdown-2026-12-03.pdf");
	});
});

const receipt = (id: string, over: Partial<BreakdownReceipt> = {}): BreakdownReceipt => ({
	id,
	lineId: "line",
	name: "Toy Shop",
	dayText: "Nov 5, 2026",
	amountCents: -4_500,
	file: "image/png",
	showsMore: false,
	...over,
});

/** The mock, with these receipts on whatever report is read; each file holds its receipt's id. */
function withReceipts(receipts: readonly BreakdownReceipt[], fetched: string[] = []): DataSource {
	const from = source();
	return {
		...from,
		breakdown: async (query) => {
			const page = await from.breakdown(query);
			return page.report === undefined ? page : { ...page, report: { ...page.report, receipts } };
		},
		receiptFile: (id) => {
			fetched.push(id);
			return id === "gone"
				? Promise.reject(new DataSourceError("That file isn't there."))
				: Promise.resolve({ type: "image/png" as const, data: btoa(id) });
		},
	};
}

describe("the receipts that go in the PDF", () => {
	const all = [receipt("a"), receipt("wide", { showsMore: true }), receipt("typed", { file: null })];

	it("leaves out a typed one always, and one that shows more until it is ticked", () => {
		expect(all.map((r) => attaches(r, EMPTY_FORM))).toEqual([true, false, false]);
		expect(all.map((r) => attaches(r, { attach: { a: false, wide: true, typed: true } }))).toEqual([
			false,
			true,
			false,
		]);
	});

	it("fetches only the ticked ones and hands their bytes to the PDF", async () => {
		const h = host();
		const fetched: string[] = [];
		const ctrl = await withFund(h, withReceipts(all, fetched));
		await ctrl.make();
		expect(fetched).toEqual(["a"]);
		expect(h.made[0]?.receipts).toEqual([
			{
				lineId: "line",
				name: "Toy Shop",
				dayText: "Nov 5, 2026",
				amountCents: -4_500,
				type: "image/png",
				data: new TextEncoder().encode("a"),
			},
		]);
		ctrl.write({ attach: { wide: true } });
		expect(ctrl.pdf.value.kind).toBe("none");
		await ctrl.make();
		expect(fetched).toEqual(["a", "a", "wide"]);
	});

	it("makes no PDF when a file can't be fetched, rather than one with a receipt missing", async () => {
		const h = host();
		const ctrl = await withFund(h, withReceipts([receipt("a"), receipt("gone")]));
		await ctrl.make();
		expect(h.made).toEqual([]);
		expect(ctrl.pdf.value).toEqual({ kind: "failed", message: W.receiptFailed });
	});

	it("shows what changed instead of making a PDF from a report that has gone stale", async () => {
		const h = host();
		let receipts = [receipt("a")];
		const fetched: string[] = [];
		const from = withReceipts([], fetched);
		const ctrl = await withFund(h, {
			...from,
			breakdown: async (query) => {
				const page = await from.breakdown(query);
				return page.report === undefined ? page : { ...page, report: { ...page.report, receipts } };
			},
		});
		receipts = [receipt("a", { showsMore: true })];
		await ctrl.make();
		expect(h.made).toEqual([]);
		expect(fetched).toEqual([]);
		expect(ctrl.pdf.value).toEqual({ kind: "failed", message: W.changed });
		expect(reportOf(ctrl)?.receipts).toEqual(receipts);
		await ctrl.make();
		expect(h.made[0]?.receipts).toEqual([]);
	});

	it("stops fetching as soon as something changes", async () => {
		const h = host();
		const fetched: string[] = [];
		const from = withReceipts([receipt("a"), receipt("b")]);
		let release = (): void => undefined;
		const ctrl = await withFund(h, {
			...from,
			receiptFile: async (id) => {
				fetched.push(id);
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				return { type: "image/png", data: "" };
			},
		});
		const running = ctrl.make();
		await vi.waitFor(() => {
			expect(fetched).toEqual(["a"]);
		});
		ctrl.write({ heading: "Changed" });
		release();
		await running;
		expect(fetched).toEqual(["a"]);
		expect(h.made).toEqual([]);
		expect(ctrl.pdf.value.kind).toBe("none");
	});

	it("says the page couldn't be checked when it can't be read again", async () => {
		const h = host();
		let down = false;
		const from = source();
		const ctrl = await withFund(h, {
			...from,
			breakdown: (query) => (down ? Promise.reject(new DataSourceError("Down.")) : from.breakdown(query)),
		});
		down = true;
		await ctrl.make();
		expect(h.made).toEqual([]);
		expect(ctrl.pdf.value).toEqual({ kind: "failed", message: W.recheckFailed });
	});

	it("forgets the ticks on a new pick, not on a new day", async () => {
		const ctrl = await withFund(host(), withReceipts(all));
		ctrl.write({ attach: { wide: true } });
		await ctrl.choose({ from: "2026-11-01" });
		expect(ctrl.form.value.attach).toEqual({ wide: true });
		await ctrl.choose({ pick: "fund:fester" });
		expect(ctrl.form.value.attach).toEqual({});
	});
});
