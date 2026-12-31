import { demoNow } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { mockOptionsFromSearch } from "../src/data/mock-options.ts";

const kid = {
	name: "Kid D",
	birthYear: 2015,
	birthMonth: 4,
	goal: "four_year",
	balanceCents: 100_000,
	balanceAsOf: "2026-12-01",
	monthlyCents: 5_000,
};

const names = async (source: ReturnType<typeof createMockDataSource>) =>
	(await source.college()).snapshot.kids.map((k) => k.name);

describe("the mock College page", () => {
	it("starts with the three demo kids unless the address says otherwise", async () => {
		expect(await names(createMockDataSource({ now: demoNow }))).toEqual(["Kid A", "Kid B", "Kid C"]);
		expect(await names(createMockDataSource({ now: demoNow, college: "empty" }))).toEqual([]);
		expect(mockOptionsFromSearch("?college=edges", true)).toEqual({ college: "edges" });
		expect(mockOptionsFromSearch("?college=nope", true)).toEqual({});
		expect(mockOptionsFromSearch("?college=list", false)).toEqual({});
	});

	it("moves each balance's day with the demo's today", async () => {
		const real = new Date(demoNow.getTime() + 105 * 24 * 60 * 60 * 1000);
		const moved = (await createMockDataSource({ as: "admin", followToday: real }).college()).snapshot;
		expect(moved.today).toBe("2027-03-18");
		expect(moved.kids.map((k) => k.balanceAsOf)).toEqual(["2027-03-16", "2027-02-28", "2027-03-16"]);
		// Deposit months move by whole months, so the running month never looks like a full one.
		expect(moved.kids.at(0)?.deposits?.monthly).toMatchObject({ fromMonth: "2026-12", toMonth: "2027-02" });
		expect(moved.kids.at(0)?.bankLines?.at(0)?.day).toBe("2027-02-28");
	});

	it("keeps a kid's bank deposits through a change of nothing, and drops them with another last 4", async () => {
		const source = createMockDataSource({ as: "admin", now: demoNow });
		const read = async () => {
			const answer = await source.college();
			const found = answer.snapshot.kids.find((k) => k.id === "college-001");
			if (found === undefined) throw new Error("no kid");
			return { found, basis: answer.meta[found.id]?.basis ?? "" };
		};
		const edit = async (request: string, last4?: string) => {
			const { found, basis } = await read();
			const { name, birthYear, birthMonth, goal, balanceCents, balanceAsOf, monthlyCents } = found;
			const typed = { name, birthYear, birthMonth, goal, balanceCents, balanceAsOf, monthlyCents };
			await source.editCollegeKid(found.id, {
				requestId: request,
				basis,
				kid: { ...typed, ...(last4 === undefined ? {} : { last4 }) },
			});
			return (await read()).found;
		};
		const same = await edit("mock-college-lines-1", "0529");
		expect(same.deposits?.monthly?.cents).toBe(50_000);
		expect(same.bankLines).toHaveLength(6);
		const moved = await edit("mock-college-lines-2", "4321");
		expect(moved).not.toHaveProperty("deposits");
		expect(moved).not.toHaveProperty("bankLines");
	});

	it("gives each row a new basis when it changes", async () => {
		const source = createMockDataSource({ as: "admin", now: demoNow, college: "empty" });
		expect((await source.college()).assumptionsBasis).toBe("none");
		const added = await source.addCollegeKid({ requestId: "mock-college-1", kid });
		if (added.result !== "saved") throw new Error("not saved");
		expect((await source.college()).meta[added.kidId]).toEqual({ basis: "v1" });
		await source.editCollegeKid(added.kidId, { requestId: "mock-college-2", basis: "v1", kid });
		expect((await source.college()).meta[added.kidId]).toEqual({ basis: "v2" });
		const { growthBp, costIncreaseBp, fourYearCents, twoYearCents } = (await source.college()).snapshot
			.assumptions;
		await source.saveCollegeAssumptions({
			requestId: "mock-college-3",
			basis: "none",
			assumptions: { growthBp, costIncreaseBp, fourYearCents, twoYearCents },
		});
		expect((await source.college()).assumptionsBasis).toBe("v1");
	});

	it("gives a cost the school year it was saved in, and keeps it until the cost changes", async () => {
		// The demo's clock moved on to the school year after the fixtures' prices.
		const source = createMockDataSource({ as: "admin", followToday: new Date("2027-10-07T15:00:00Z") });
		const { snapshot, meta } = await source.college();
		const first = snapshot.kids.at(0);
		if (first === undefined) throw new Error("no kid");
		const { id, ...fields } = first;
		const read = async () => (await source.college()).snapshot;
		const edit = async (requestId: string, over: object) => {
			const basis = (await source.college()).meta[id]?.basis ?? "";
			await source.editCollegeKid(id, { requestId, basis, kid: { ...fields, ...over } });
			return (await read()).kids.at(0)?.yearCostPriceYear;
		};
		// Kid A is the demo's linked 529, so it has its last 4.
		expect(meta[id]).toEqual({ basis: "v1", last4: "0529" });
		expect(await edit("mock-price-1", { yearCostCents: 900_000 })).toBe(2027);
		expect(await edit("mock-price-2", { yearCostCents: 900_000, name: "Kid Z" })).toBe(2027);
		const { growthBp, costIncreaseBp, fourYearCents } = snapshot.assumptions;
		await source.saveCollegeAssumptions({
			requestId: "mock-price-3",
			basis: "none",
			assumptions: { growthBp, costIncreaseBp, fourYearCents, twoYearCents: 1_600_000 },
		});
		expect((await read()).assumptions).toMatchObject({ fourYearPriceYear: 2026, twoYearPriceYear: 2027 });
	});

	it("holds 12 kids and says the list is full", async () => {
		const source = createMockDataSource({ as: "admin", now: demoNow, college: "empty" });
		for (let n = 1; n <= 12; n += 1) {
			expect(await source.addCollegeKid({ requestId: `mock-full-${String(n)}`, kid })).toMatchObject({
				result: "saved",
			});
		}
		expect(await source.addCollegeKid({ requestId: "mock-full-13", kid })).toMatchObject({
			result: "refused",
			first: null,
		});
		expect(await names(source)).toHaveLength(12);
	});

	it("does not remember a refusal, so the same press can be sent again once fixed", async () => {
		const source = createMockDataSource({ as: "admin", now: demoNow, college: "empty" });
		const id = "mock-again-1";
		expect(await source.addCollegeKid({ requestId: id, kid: { ...kid, name: "" } })).toMatchObject({
			result: "refused",
		});
		expect(await source.addCollegeKid({ requestId: id, kid })).toMatchObject({ result: "saved" });
	});

	it("refuses a change that does not pass the checks", async () => {
		const source = createMockDataSource({ as: "admin", now: demoNow });
		const { snapshot, meta } = await source.college();
		const first = snapshot.kids.at(0);
		if (first === undefined) throw new Error("no kid");
		expect(
			await source.editCollegeKid(first.id, {
				requestId: "mock-bad-1",
				basis: meta[first.id]?.basis ?? "",
				kid: { ...kid, birthMonth: 13 },
			}),
		).toMatchObject({ result: "refused", first: "birthMonth" });
	});
});
