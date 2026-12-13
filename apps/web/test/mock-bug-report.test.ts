import { describe, expect, it } from "vitest";
import { BUG_REPORT_PROBLEM_WORDS } from "@home-budget/core";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { FIRST_MOCK_REPORT } from "../src/data/mock-bug-report.ts";
import { DataSourceError } from "../src/data/data-source.ts";
import { mockOptionsFromSearch } from "../src/data/mock-options.ts";

describe("the mock's Report a problem", () => {
	it("is set up, and logs the cleaned words under the next numbers, for both roles", async () => {
		for (const as of ["admin", "member"] as const) {
			const mock = createMockDataSource({ as });
			expect(await mock.bugReportStatus()).toEqual({ on: true });
			expect(await mock.sendBugReport({ text: "It broke at $12.50", page: "/ledger/search" })).toEqual({
				kind: "logged",
				number: FIRST_MOCK_REPORT,
			});
			expect(await mock.sendBugReport({ text: "Again" })).toEqual({
				kind: "logged",
				number: FIRST_MOCK_REPORT + 1,
			});
			expect(mock.bugReportsLogged()).toEqual([
				{ number: FIRST_MOCK_REPORT, text: "It broke at [amount]", page: "/ledger" },
				{ number: FIRST_MOCK_REPORT + 1, text: "Again", page: "unknown" },
			]);
		}
	});

	it("refuses the words core refuses, with core's sentence", async () => {
		const mock = createMockDataSource({});
		expect(await mock.sendBugReport({ text: "   " })).toEqual({
			kind: "refused",
			message: BUG_REPORT_PROBLEM_WORDS.empty,
		});
		expect(await mock.sendBugReport({ text: "$12.50" })).toEqual({
			kind: "refused",
			message: BUG_REPORT_PROBLEM_WORDS["nothing-left"],
		});
		expect(mock.bugReportsLogged()).toEqual([]);
	});

	it("gives the sixth report of a visit the limit", async () => {
		const mock = createMockDataSource({});
		for (let i = 0; i < 5; i += 1)
			expect((await mock.sendBugReport({ text: `Problem ${String(i)}` })).kind).toBe("logged");
		expect(await mock.sendBugReport({ text: "One more" })).toEqual({ kind: "limit" });
	});

	it.each([
		["off", { on: false }, { kind: "off" }],
		["limit", { on: true }, { kind: "limit" }],
		["fail", { on: true }, { kind: "failed" }],
	] as const)("?bugreport=%s", async (start, status, sent) => {
		const mock = createMockDataSource({ bugReport: start });
		expect(await mock.bugReportStatus()).toEqual(status);
		expect(await mock.sendBugReport({ text: "It broke" })).toEqual(sent);
		expect(mock.bugReportsLogged()).toEqual([]);
	});

	it("a lost connection rejects with a DataSourceError", async () => {
		const mock = createMockDataSource({ scenario: "error" });
		await expect(mock.bugReportStatus()).rejects.toBeInstanceOf(DataSourceError);
		await expect(mock.sendBugReport({ text: "It broke" })).rejects.toBeInstanceOf(DataSourceError);
	});

	it("reads the switch from the address, only in mock mode", () => {
		expect(mockOptionsFromSearch("?bugreport=off", true)).toEqual({ bugReport: "off" });
		expect(mockOptionsFromSearch("?bugreport=bogus", true)).toEqual({});
		expect(mockOptionsFromSearch("?bugreport=off", false)).toEqual({});
	});
});
