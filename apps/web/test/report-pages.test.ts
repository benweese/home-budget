import { REPORT_PAGES, scrubReportPage } from "@home-budget/core";
import { describe, expect, it } from "vitest";
import { PATHS } from "../src/paths.ts";

// A report may name only a page core knows (`REPORT_PAGES`); a page added to the app has to be added there too, or its reports
// would say `unknown`. This fails until it is.
describe("the pages a report can name", () => {
	const firstSegments = Object.values(PATHS)
		.filter((path) => path !== PATHS.home)
		.map((path) => path.split("/")[1] ?? "");

	it("hold every page of the app", () => {
		for (const path of Object.values(PATHS)) {
			if (path === PATHS.home) continue;
			const first = `/${path.split("/")[1] ?? ""}`;
			expect(scrubReportPage(path), `${first} is missing from REPORT_PAGES in core's bug-report.ts`).toBe(
				first,
			);
		}
	});

	it("name no page the app doesn't have", () => {
		for (const name of REPORT_PAGES) expect(firstSegments, `${name} is not a page`).toContain(name);
	});

	it("say unknown for the home page, which has no first part", () => {
		expect(scrubReportPage(PATHS.home)).toBe("unknown");
	});
});
