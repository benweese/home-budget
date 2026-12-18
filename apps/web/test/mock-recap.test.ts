import { dateInZone } from "@home-budget/core";
import { recapViewSchema } from "@home-budget/core/wire";
import { demoNow } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { DataSourceError } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { MOCK_RECAP_STARTS, mockOptionsFromSearch } from "../src/data/mock-options.ts";

// The mock's Monthly recap read: the Addams household's history summed by core, for the person using the page. The API source's own
// test (fake fetch) is in api-data-source.test.ts and the real Worker's in apps/worker/test/api/recap.test.ts.

const source = (as: "admin" | "member", recap?: (typeof MOCK_RECAP_STARTS)[number]) =>
	createMockDataSource({ as, now: demoNow, ...(recap === undefined ? {} : { recap }) });

describe("the mock Monthly recap read", () => {
	it("answers a view the wire schema accepts, for both roles and every start", async () => {
		for (const as of ["admin", "member"] as const) {
			for (const start of MOCK_RECAP_STARTS) {
				const view = await source(as, start).getRecap();
				expect(recapViewSchema.safeParse(view).success, `${as} ${start}`).toBe(true);
			}
		}
	});

	it("is last month up to the mock's day, against six months, by default", async () => {
		const view = await source("admin").getRecap();
		expect(view.today).toBe(dateInZone(demoNow, view.timeZone));
		expect(view).toMatchObject({ month: "2026-11", current: false, state: "ok" });
		expect(view.compare.months).toHaveLength(6);
	});

	it("takes a month and an owner, and is the same read twice", async () => {
		const mock = source("admin");
		expect((await mock.getRecap({ month: "2026-12" })).current).toBe(true);
		const hers = await mock.getRecap({ ownerId: "morticia" });
		expect(hers.whoSpent.map((o) => o.ownerId)).toEqual(["morticia"]);
		expect(await mock.getRecap({ month: "2026-10" })).toEqual(await mock.getRecap({ month: "2026-10" }));
	});

	it("refuses what the server refuses: not a month, a month not started, a person who isn't there", async () => {
		const mock = source("member");
		for (const ask of [
			{ month: "2026-13" },
			{ month: "nope" },
			{ month: "2027-01" },
			{ ownerId: "nobody" },
		]) {
			const refusal = await mock.getRecap(ask).then(
				() => undefined,
				(e: unknown) => e,
			);
			expect(refusal, JSON.stringify(ask)).toBeInstanceOf(DataSourceError);
			expect(refusal instanceof DataSourceError && refusal.status).toBe(400);
			expect(refusal instanceof DataSourceError && refusal.message.length > 0).toBe(true);
		}
	});

	it("never names the other person's private envelope", async () => {
		const text = JSON.stringify(await source("member").getRecap());
		expect(text).not.toMatch(/train set|Model Rail/i);
		const admin = JSON.stringify(await source("admin").getRecap());
		expect(admin).not.toMatch(/Surprise gifts|Secret admirer|Hush Hush/i);
	});

	it("starts in the state `?recap=` names, and ignores a name it doesn't know", () => {
		for (const start of MOCK_RECAP_STARTS) {
			expect(mockOptionsFromSearch(`?recap=${start}`, true).recap).toBe(start);
		}
		expect(mockOptionsFromSearch("?recap=lots", true).recap).toBeUndefined();
	});

	it("rejects every read when the mock is broken", async () => {
		const broken = createMockDataSource({ as: "member", now: demoNow, scenario: "error" });
		await expect(broken.getRecap()).rejects.toBeInstanceOf(DataSourceError);
	});
});
