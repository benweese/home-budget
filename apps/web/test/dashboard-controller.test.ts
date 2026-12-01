import { describe, expect, it, vi } from "vitest";
import { DataSourceError, type AddChargeRequest, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource, type MockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { createDashboardController } from "../src/pages/dashboard/dashboard-controller.ts";

const ids = (): (() => string) => {
	let n = 0;
	return () => `req-${String((n += 1))}`;
};

async function ready(
	options: MockOptions = { as: "admin" },
	wrap: (mock: MockDataSource) => DataSource = (m) => m,
) {
	const mock = createMockDataSource(options);
	const ctrl = createDashboardController(wrap(mock), ids());
	await ctrl.start();
	return { ctrl, mock };
}

const fill = (ctrl: Awaited<ReturnType<typeof ready>>["ctrl"], amount: string, note = "lunch"): void => {
	ctrl.setAmount(amount);
	ctrl.setNote(note);
};

const homeOf = (ctrl: Awaited<ReturnType<typeof ready>>["ctrl"]) => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error("not ready");
	return state.home;
};

describe("loading", () => {
	it("starts as loading, then ready with the dashboard's view model and today in the date field", async () => {
		const ctrl = createDashboardController(createMockDataSource({ as: "admin" }), ids());
		expect(ctrl.load.value.kind).toBe("loading");
		await ctrl.start();
		expect(homeOf(ctrl).verdict.headline).toBe("You're okay");
		expect(ctrl.day.value).toBe("2026-12-03");
	});

	it("an unreachable source is an error with its words, and a retry can recover", async () => {
		const { ctrl } = await ready({ scenario: "error" });
		expect(ctrl.load.value).toEqual({ kind: "error", message: "Can't reach the server right now." });
		const good = createMockDataSource();
		let calls = 0;
		const flaky: DataSource = {
			...good,
			dashboardSnapshot: () => (calls++ === 0 ? Promise.reject(new Error("boom")) : good.dashboardSnapshot()),
		};
		const retry = createDashboardController(flaky, ids());
		await retry.start();
		expect(retry.load.value.kind).toBe("error");
		if (retry.load.value.kind === "error") expect(retry.load.value.message).toContain("Check the connection");
		await retry.start();
		expect(retry.load.value.kind).toBe("ready");
	});

	it("the loading scenario never leaves loading", async () => {
		const ctrl = createDashboardController(createMockDataSource({ scenario: "loading" }), ids());
		void ctrl.start();
		await new Promise((r) => setTimeout(r, 20));
		expect(ctrl.load.value.kind).toBe("loading");
	});
});

describe("Add charge: the form's own checks", () => {
	it("a bad amount says why on the amount, moves focus there, and writes nothing", async () => {
		const { ctrl, mock } = await ready();
		fill(ctrl, "abc");
		await ctrl.add();
		expect(ctrl.amountError.value).toMatch(/^Enter an amount/);
		expect(ctrl.invalid.value).toEqual({ field: "amount", seq: 1 });
		expect(mock.writes()).toEqual([]);
		expect(ctrl.notice.value).toBeUndefined();
	});

	it("no day says so on the day field; the next miss moves focus again", async () => {
		const { ctrl } = await ready();
		fill(ctrl, "5");
		ctrl.setDay("");
		await ctrl.add();
		expect(ctrl.dayError.value).toBe("Pick a day.");
		expect(ctrl.invalid.value).toEqual({ field: "day", seq: 1 });
		await ctrl.add();
		expect(ctrl.invalid.value).toEqual({ field: "day", seq: 2 });
	});

	it("an amount error wins focus over a day error, and editing a field clears its own error", async () => {
		const { ctrl } = await ready();
		ctrl.setAmount("abc");
		ctrl.setDay("");
		await ctrl.add();
		expect(ctrl.invalid.value?.field).toBe("amount");
		expect(ctrl.dayError.value).toBe("Pick a day.");
		ctrl.setAmount("5");
		expect(ctrl.amountError.value).toBeUndefined();
		ctrl.setDay("2026-12-03");
		expect(ctrl.dayError.value).toBeUndefined();
	});

	it("does nothing before the page has loaded", async () => {
		const ctrl = createDashboardController(createMockDataSource({ scenario: "loading" }), ids());
		fill(ctrl, "5");
		ctrl.setDay("2026-12-03");
		await ctrl.add();
		expect(ctrl.noticeSeq.value).toBe(0);
		expect(ctrl.adding.value).toBe(false);
	});
});

describe("Add charge: the write", () => {
	it("writes the entry, says so, clears the form and reads the page again", async () => {
		const { ctrl, mock } = await ready();
		const before = homeOf(ctrl).envelopes.cards.find((c) => c.id === "eatingout")?.big;
		fill(ctrl, "12.50");
		ctrl.setEnvelope("eatingout");
		await ctrl.add();
		expect(mock.writes()).toHaveLength(1);
		expect(ctrl.notice.value).toMatchObject({ kind: "added" });
		expect(JSON.stringify(ctrl.notice.value)).not.toContain("out of date");
		expect(ctrl.noticeSeq.value).toBe(1);
		expect([ctrl.amount.value, ctrl.note.value, ctrl.envelopeId.value]).toEqual(["", "", ""]);
		expect(ctrl.day.value).toBe("2026-12-03");
		expect(ctrl.adding.value).toBe(false);
		expect(homeOf(ctrl).envelopes.cards.find((c) => c.id === "eatingout")?.big).not.toBe(before);
	});

	it("a field edited while the write is out is kept, and the ones that were not are cleared", async () => {
		const { ctrl } = await ready();
		fill(ctrl, "5", "lunch");
		const writing = ctrl.add();
		ctrl.setNote("dinner");
		ctrl.setEnvelope("eatingout");
		await writing;
		expect(ctrl.note.value).toBe("dinner");
		expect(ctrl.envelopeId.value).toBe("eatingout");
		expect(ctrl.amount.value).toBe("");
		expect(ctrl.notice.value?.kind).toBe("added");
	});

	it("a day picked while the write is out is kept; an untouched day goes back to today", async () => {
		const { ctrl } = await ready();
		fill(ctrl, "5");
		ctrl.setDay("2026-12-05");
		const writing = ctrl.add();
		ctrl.setDay("2026-12-07");
		await writing;
		expect(ctrl.day.value).toBe("2026-12-07");
		fill(ctrl, "6");
		await ctrl.add();
		expect(ctrl.day.value).toBe("2026-12-03");
	});

	it("a double press writes once (the second press is ignored while the first is out)", async () => {
		const { ctrl, mock } = await ready();
		const asked = vi.spyOn(mock, "addCharge");
		fill(ctrl, "5");
		const first = ctrl.add();
		const second = ctrl.add();
		await Promise.all([first, second]);
		expect(asked).toHaveBeenCalledTimes(1);
		expect(mock.writes()).toHaveLength(1);
	});

	it("a retry after a failed write reuses the request id, so it still writes once", async () => {
		let seen: string[] = [];
		const { ctrl, mock } = await ready({ as: "admin" }, (m) => {
			let fail = true;
			return {
				...m,
				addCharge: (request: AddChargeRequest) => {
					seen = [...seen, request.requestId];
					if (fail) {
						fail = false;
						return Promise.reject(new Error("offline"));
					}
					return m.addCharge(request);
				},
			};
		});
		fill(ctrl, "5");
		await ctrl.add();
		expect(ctrl.notice.value).toEqual({
			kind: "problem",
			problems: ["Couldn't reach the server, so nothing was added. Try again."],
		});
		await ctrl.add();
		expect(new Set(seen).size).toBe(1);
		expect(mock.writes()).toHaveLength(1);
		expect(ctrl.notice.value?.kind).toBe("added");
	});

	it("editing a field after a failure asks for a new id", async () => {
		const seen: string[] = [];
		const { ctrl } = await ready({ as: "admin" }, (m) => ({
			...m,
			addCharge: (request: AddChargeRequest) => {
				seen.push(request.requestId);
				return Promise.reject(new DataSourceError("Server says no."));
			},
		}));
		fill(ctrl, "5");
		await ctrl.add();
		expect(ctrl.notice.value).toEqual({ kind: "problem", problems: ["Server says no."] });
		ctrl.setNote("dinner");
		await ctrl.add();
		expect(seen[0]).not.toBe(seen[1]);
	});

	it("core's reasons come back as problems and nothing is written", async () => {
		const { ctrl, mock } = await ready();
		fill(ctrl, "5", "");
		await ctrl.add();
		expect(mock.writes()).toEqual([]);
		const notice = ctrl.notice.value;
		expect(notice?.kind).toBe("problem");
		expect(notice?.kind === "problem" ? notice.problems.join(" ") : "").toMatch(/note/i);
		expect(ctrl.amount.value).toBe("5");
		expect(ctrl.adding.value).toBe(false);
	});

	it("a failed re-read after a good write says the page may be behind", async () => {
		let reads = 0;
		const { ctrl, mock } = await ready({ as: "admin" }, (m) => ({
			...m,
			dashboardSnapshot: () => (reads++ === 0 ? m.dashboardSnapshot() : Promise.reject(new Error("gone"))),
		}));
		fill(ctrl, "5");
		await ctrl.add();
		expect(mock.writes()).toHaveLength(1);
		const notice = ctrl.notice.value;
		expect(notice?.kind === "added" ? notice.text : "").toMatch(/may be out of date: reload the page\.$/);
		expect(ctrl.load.value.kind).toBe("ready");
	});

	it("the message ends in one full stop before the warning, not two", async () => {
		let reads = 0;
		const { ctrl } = await ready({ as: "admin" }, (m) => ({
			...m,
			addCharge: (request: AddChargeRequest) =>
				m.addCharge(request).then((r) => (r.kind === "write" ? { ...r, message: "Done" } : r)),
			dashboardSnapshot: () => (reads++ === 0 ? m.dashboardSnapshot() : Promise.reject(new Error("gone"))),
		}));
		fill(ctrl, "5");
		await ctrl.add();
		const notice = ctrl.notice.value;
		expect(notice?.kind === "added" ? notice.text.startsWith("Done. The numbers") : false).toBe(true);
	});

	it("a stale snapshot still lets a charge through (no spend check)", async () => {
		const { ctrl, mock } = await ready({ as: "admin", scenario: "stale" });
		fill(ctrl, "40");
		await ctrl.add();
		expect(mock.writes()).toHaveLength(1);
	});

	it("a rejected write asks the source once and leaves the button free again", async () => {
		const add = vi.fn(() => Promise.reject(new Error("x")));
		const { ctrl } = await ready({ as: "admin" }, (m) => ({
			...m,
			addCharge: add,
		}));
		fill(ctrl, "5");
		await ctrl.add();
		expect(add).toHaveBeenCalledTimes(1);
		expect(ctrl.adding.value).toBe(false);
	});
});
