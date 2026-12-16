import { dateInZone } from "@home-budget/core";
import { yearReviewViewSchema } from "@home-budget/core/wire";
import { demoNow } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { DataSourceError } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { MOCK_YEAR_REVIEW_STARTS, mockOptionsFromSearch } from "../src/data/mock-options.ts";

// The mock's Year in review read: the Addams household's history summed by core, for the person using the page. The API source's own
// test (fake fetch) is in api-data-source.test.ts and the real Worker's in apps/worker/test/api/year-review.test.ts.

const source = (as: "admin" | "member", yearReview?: (typeof MOCK_YEAR_REVIEW_STARTS)[number]) =>
	createMockDataSource({ as, now: demoNow, ...(yearReview === undefined ? {} : { yearReview }) });

describe("the mock Year in review read", () => {
	it("answers a view the wire schema accepts, for both roles and every start", async () => {
		for (const as of ["admin", "member"] as const) {
			for (const start of MOCK_YEAR_REVIEW_STARTS) {
				const view = await source(as, start).getYearReview();
				expect(yearReviewViewSchema.safeParse(view).success, `${as} ${start}`).toBe(true);
			}
		}
	});

	it("is this year up to the mock's day, with fifteen months of history and the hours set, by default", async () => {
		const view = await source("admin").getYearReview();
		expect(view.today).toBe(dateInZone(demoNow, view.timeZone));
		expect(view.period).toMatchObject({ year: 2026, toDate: true });
		expect(view.history.state).toBe("full");
		expect(view.insights.map((i) => i.state)).toEqual(Array(7).fill("figures"));
	});

	it("is the same read twice (nothing is kept or changed between asks)", async () => {
		const mock = source("admin");
		expect(await mock.getYearReview(2025)).toEqual(await mock.getYearReview(2025));
	});

	it("starts in the state `?yearreview=` names, and ignores a name it doesn't know", () => {
		for (const start of MOCK_YEAR_REVIEW_STARTS) {
			expect(mockOptionsFromSearch(`?yearreview=${start}`, true).yearReview).toBe(start);
		}
		expect(mockOptionsFromSearch("?yearreview=bogus", true)).not.toHaveProperty("yearReview");
		expect(mockOptionsFromSearch("?yearreview=empty", false)).toEqual({});
	});

	it("refuses a year before 2000, one that has not started, or one that is not a whole number, in the server's words", async () => {
		const mock = source("member");
		for (const year of [1999, 2027, 2025.5]) {
			const refused = await mock.getYearReview(year).then(
				() => undefined,
				(e: unknown) => e,
			);
			expect(refused, String(year)).toBeInstanceOf(DataSourceError);
			expect(refused instanceof DataSourceError && refused.status).toBe(400);
		}
		await expect(mock.getYearReview(2000)).resolves.toMatchObject({ history: { state: "empty" } });
	});

	it("rejects for every read while the mock is switched to fail", async () => {
		const failing = createMockDataSource({ as: "member", now: demoNow, scenario: "error" });
		await expect(failing.getYearReview()).rejects.toBeInstanceOf(DataSourceError);
	});

	it("never names the other person's private things", async () => {
		expect(JSON.stringify(await source("member").getYearReview())).not.toMatch(/train set|Model Rail/i);
		expect(JSON.stringify(await source("admin").getYearReview())).not.toMatch(
			/Surprise gifts|Secret admirer/i,
		);
	});
});
