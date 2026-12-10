import { PLAN_GONE_WORDS, type PlanProposal } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { DataSourceError } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";

const member = (over = {}) => createMockDataSource({ as: "member", now: demoNow, ...over });
const admin = (over = {}) => createMockDataSource({ as: "admin", now: demoNow, ...over });

let n = 0;
const rid = (): string => `mock-plan-${String((n += 1)).padStart(4, "0")}`;

const create = (over: Record<string, unknown> = {}): PlanProposal => ({
	kind: "create",
	plan: {
		name: "Weather vane",
		costCents: 60_000,
		savedCents: 0,
		targetDate: null,
		planCents: 10_000,
		period: "paycheck",
		holder: "checking",
		private: false,
		note: "",
		...over,
	},
});

describe("the mock's Savings plans (the Worker's own core checks, in memory)", () => {
	it("Morticia reads all three plans, Gomez the two shared ones and Morticia's private one as an amount", async () => {
		const mine = await member().plansSnapshot();
		expect(mine.plans.map((p) => p.id)).toContain("plan-gift");
		expect(mine.hidden).toEqual([]);
		const his = await admin().plansSnapshot();
		expect(his.plans.map((p) => p.id)).not.toContain("plan-gift");
		expect(his.hidden).toEqual([{ savedCents: 112_000 }]);
		expect(JSON.stringify(his)).not.toContain("Anniversary");
	});

	it("asking for her private plan by id is the same answer as a plan that was never there", async () => {
		const source = admin();
		const real = await source.writePlan(rid(), {
			kind: "edit",
			planId: "plan-gift",
			changes: { name: "Mine" },
		});
		const never = await source.writePlan(rid(), {
			kind: "edit",
			planId: "plan-never",
			changes: { name: "Mine" },
		});
		expect(real).toEqual({ result: "gone", message: PLAN_GONE_WORDS });
		expect(never).toEqual(real);
		expect(await source.plansSnapshot()).toEqual(await admin().plansSnapshot());
		expect(source.planAudit()).toEqual([]);
	});

	it("Gomez changes a shared plan Morticia made, and the audit keeps no names", async () => {
		const source = admin();
		const saved = await source.writePlan(rid(), {
			kind: "edit",
			planId: "plan-greenhouse",
			changes: { note: "New roof" },
		});
		expect(saved).toMatchObject({ result: "saved", planId: "plan-greenhouse" });
		expect((await source.plansSnapshot()).plans.find((p) => p.id === "plan-greenhouse")?.note).toBe(
			"New roof",
		);
		expect(source.planAudit()).toEqual(["edit plan-greenhouse"]);
	});

	it("makes a plan with an id from the request, which reads back, and a private one only the maker sees", async () => {
		const source = member();
		const id = rid();
		const made = await source.writePlan(id, create({ private: true, name: "Quiet gift" }));
		expect(made).toEqual({ result: "saved", planId: `plan-${id}`, message: "Saved." });
		expect((await source.plansSnapshot()).plans.find((p) => p.id === `plan-${id}`)).toMatchObject({
			name: "Quiet gift",
			private: true,
			ownerId: "morticia",
		});
	});

	it("a repeat of a press writes once and says Saved; the id reused for another request is a 409", async () => {
		const source = member();
		const id = rid();
		const first = await source.writePlan(id, create());
		const again = await source.writePlan(id, create());
		expect(first).toMatchObject({ result: "saved", message: 'Started the plan "Weather vane".' });
		expect(again).toEqual({ ...first, message: "Saved." });
		expect((await source.plansSnapshot()).plans.filter((p) => p.name === "Weather vane")).toHaveLength(1);
		const clash = await source.writePlan(id, create({ name: "Other" })).then(
			() => undefined,
			(e: unknown) => e,
		);
		expect(clash).toBeInstanceOf(DataSourceError);
		expect(clash instanceof DataSourceError && clash.status).toBe(409);
	});

	it("refuses a plan in savings that is private, and a blank name, with words for the field", async () => {
		const source = member();
		expect(await source.writePlan(rid(), create({ holder: "savings", private: true }))).toMatchObject({
			result: "refused",
			first: "private",
		});
		expect(await source.writePlan(rid(), create({ name: " " }))).toMatchObject({
			result: "refused",
			first: "name",
		});
	});

	it("records money set aside and takes it back", async () => {
		const source = member();
		const day = (await source.plansSnapshot()).today;
		const put = await source.writePlan(rid(), {
			kind: "deposit",
			planId: "plan-greenhouse",
			cents: 5_000,
			day,
			note: "",
		});
		expect(put.result).toBe("saved");
		const plan = (await source.plansSnapshot()).plans.find((p) => p.id === "plan-greenhouse");
		const dep = plan?.deposits.at(-1);
		expect(dep?.cents).toBe(5_000);
		const gone = await source.writePlan(rid(), {
			kind: "undeposit",
			planId: "plan-greenhouse",
			depositId: dep?.id ?? "",
		});
		expect(gone.result).toBe("saved");
		expect(
			(await source.plansSnapshot()).plans.find((p) => p.id === "plan-greenhouse")?.deposits,
		).toHaveLength(3);
	});

	it("starts empty or lean when asked, and fails like the other pages", async () => {
		expect((await member({ plans: "empty" }).plansSnapshot()).plans).toEqual([]);
		expect((await member({ plans: "lean" }).plansSnapshot()).planning.headroom.paycheckCents).toBe(30_000);
		await expect(member({ scenario: "error" }).plansSnapshot()).rejects.toBeInstanceOf(DataSourceError);
		await expect(member({ scenario: "error" }).writePlan(rid(), create())).rejects.toBeInstanceOf(
			DataSourceError,
		);
	});
});
