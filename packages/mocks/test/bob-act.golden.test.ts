/**
 * Requests that write, on the Addams household (ADR 0030): what Bob turns a typed request into (drafts to confirm, never a write),
 * who may name what (Morticia's private plan is hers alone, and not in Discord at all), and the one place a model may help.
 */

import { describe, expect, it } from "vitest";
import {
	BOB_ACT_AMOUNT_WORDS,
	BOB_DISCORD_PRIVATE_WORDS,
	bobAct,
	bobActFor,
	bobUndoOf,
	describeProposal,
	parseActPick,
	planProposalCheck,
	type BobActInput,
	type BobActOutcome,
	type BobChannel,
	type BobDraft,
	type PlansSnapshot,
} from "@home-budget/core";
import { dashboardSnapshot, demoNow, demoToday, planFixtures, plansSnapshotOf } from "../src/index.ts";

const anyString: unknown = expect.any(String);
const TODAY = demoToday;

function input(
	question: string,
	opts: { who?: "morticia" | "gomez"; channel?: BobChannel; plans?: PlansSnapshot | undefined } = {},
): BobActInput {
	const who = opts.who ?? "morticia";
	const plans = "plans" in opts ? opts.plans : plansSnapshotOf(who, planFixtures(), TODAY);
	return {
		question,
		now: demoNow,
		today: TODAY,
		viewerId: who,
		channel: opts.channel ?? "app",
		plans: () => Promise.resolve(plans),
		charge: () => Promise.resolve(dashboardSnapshot(who)),
	};
}

const drafts = (o: BobActOutcome): readonly BobDraft[] => (o.kind === "propose" ? o.drafts : []);
const said = (o: BobActOutcome): string => (o.kind === "say" ? o.text : "");

describe("a charge", () => {
	it("is one draft whose words are the add path's own summary", async () => {
		const o = await bobAct(input("add a charge of $12.50 at Corner Market on Groceries"));
		expect(o.kind).toBe("propose");
		const [draft] = drafts(o);
		expect(draft?.text).toBe('Add $12.50 for "Corner Market" on Thu, Dec 3 to Groceries.');
		expect(draft?.payload).toEqual({
			kind: "charge",
			request: { amountCents: 1250, note: "Corner Market", date: TODAY, envelopeId: anyString },
		});
	});

	it("needs a store, knows its envelopes, and says what the add check says", async () => {
		expect(said(await bobAct(input("add a charge of $12.50")))).toContain("Tell me where it was");
		const none = said(await bobAct(input("add a charge of $5 at Cafe on Space Hats")));
		expect(none).toContain('I don\'t have an envelope called "Space Hats"');
		expect(none).toContain("Groceries");
		const far = await bobAct(input("add a charge of $5 at Cafe on Groceries on Aug 30"));
		expect(said(far)).toBe("That day is too far back to add here.");
		const capped = {
			...input("add a charge of $999,999 at Cafe"),
			charge: () => Promise.resolve({ ...dashboardSnapshot("morticia"), sanityCapCents: 100_000 }),
		};
		expect(said(await bobAct(capped))).toContain("more than the $1,000.00 limit for the app");
	});

	it("never offers another person's private envelope", async () => {
		const o = await bobAct(input("add a charge of $5 at Cafe on Anniversary surprise"));
		expect(said(o)).toContain("I don't have an envelope called");
	});
});

describe("saving for something", () => {
	it("lists core's options and one create draft each, with the numbers planSavings worked out", async () => {
		const o = await bobAct(input("I want to buy a laptop for $400"));
		expect(o.kind).toBe("propose");
		if (o.kind !== "propose") return;
		expect(o.intro).toContain("$400.00 is left to save.");
		expect(o.intro).toContain("Nothing is saved until you confirm.");
		expect(o.drafts.length).toBeGreaterThanOrEqual(1);
		for (const draft of o.drafts) {
			expect(draft.payload.kind).toBe("plan");
			if (draft.payload.kind !== "plan" || draft.payload.proposal.kind !== "create")
				throw new Error("a create");
			const plan = draft.payload.proposal.plan;
			expect(plan).toMatchObject({
				name: "laptop",
				costCents: 40_000,
				savedCents: 0,
				private: false,
				holder: "checking",
			});
			expect(draft.text).toBe(describeProposal(draft.payload.proposal));
			expect(draft.text).toContain(`Set aside $`);
			expect(draft.label).toMatch(/^Start the .* plan$/);
			// Every proposal passes the Worker's own check as it stands.
			const checked = planProposalCheck(planFixtures(), draft.payload.proposal, {
				today: TODAY,
				viewerId: "morticia",
				newId: "n",
				newDepositId: "d",
			});
			expect(checked.ok).toBe(true);
		}
	});

	it("keeps the date and offers a plan by it", async () => {
		const o = await bobAct(input("save for a $1,200 trip by June 30"));
		const labels = drafts(o).map((d) => d.label);
		expect(labels).toContain("Start the plan by your date");
		expect(
			drafts(o)
				.map((d) => d.text)
				.join(" "),
		).toContain("by Wed, Jun 30, 2027");
	});

	it("says when a date is in the past or a cost is too big, with the plan check's own words", async () => {
		expect(said(await bobAct(input("save for a $400 laptop by Dec 1, 2026")))).toBe(
			"Pick a day after today.",
		);
		expect(said(await bobAct(input("save for a $400 laptop by Dec 1, 2030")))).toBe(
			"Pick a day within the next two years.",
		);
		expect(said(await bobAct(input("I want to buy a yacht for $2,000,000")))).toBe(BOB_ACT_AMOUNT_WORDS);
	});

	it("a private plan is only made in the app, and never in Discord", async () => {
		const app = await bobAct(input("I want to buy a surprise watch for $300 and keep it private"));
		for (const d of drafts(app)) {
			expect(
				d.payload.kind === "plan" && d.payload.proposal.kind === "create" && d.payload.proposal.plan.private,
			).toBe(true);
			expect(d.text).toContain("Private: only you see it.");
		}
		expect(drafts(app).length).toBeGreaterThan(0);
		const discord = await bobAct(
			input("I want to buy a surprise watch for $300 and keep it private", { channel: "discord" }),
		);
		expect(said(discord)).toBe(BOB_DISCORD_PRIVATE_WORDS);
	});
});

describe("changing a plan", () => {
	it("edits the amount of a plan found by name, and says how it fits in the intro", async () => {
		const o = await bobAct(input("change my greenhouse plan to $350"));
		expect(o.kind).toBe("propose");
		if (o.kind !== "propose") return;
		const [draft] = o.drafts;
		expect(draft?.payload).toEqual({
			kind: "plan",
			proposal: { kind: "edit", planId: "plan-greenhouse", changes: { planCents: 35_000 } },
		});
		expect(draft?.text).toBe('Change the plan "Greenhouse for the roses": set aside $350.00 each paycheck.');
		expect(o.intro).toMatch(/Fits comfortably|Tight|Does not fit/);
	});

	it("moves a date, changes a cost, and takes the one open plan when no name is said", async () => {
		const o = await bobAct(input("move the greenhouse plan to July 4"));
		expect(drafts(o)[0]?.text).toContain("want it by");
		const cost = await bobAct(input("the greenhouse now costs $5,000"));
		expect(drafts(cost)[0]?.text).toContain("change what it costs to $5,000.00");
		// Morticia has three open plans: "move the date" asks which.
		expect(said(await bobAct(input("move the date to June 30")))).toContain("Which plan?");
		const only = plansSnapshotOf(
			"gomez",
			planFixtures().filter((p) => p.id === "plan-telescope"),
			TODAY,
		);
		const one = await bobAct(input("move the date to June 30", { who: "gomez", plans: only }));
		expect(drafts(one)[0]?.text).toContain('"Telescope for the tower"');
	});

	it("pauses or closes a plan, and records money put toward it", async () => {
		const close = await bobAct(input("pause the telescope plan"));
		expect(drafts(close)[0]?.payload).toEqual({
			kind: "plan",
			proposal: { kind: "close", planId: "plan-telescope" },
		});
		expect(drafts(close)[0]?.text).toContain("The money stays in savings.");
		const dep = await bobAct(input("I put $50 toward the greenhouse"));
		expect(drafts(dep)[0]?.payload).toEqual({
			kind: "plan",
			proposal: { kind: "deposit", planId: "plan-greenhouse", cents: 5000, day: TODAY, note: "" },
		});
		const future = await bobAct(input("I put $50 toward the greenhouse on Dec 9"));
		expect(said(future)).toContain("can't be set aside in the future");
	});

	it("asks which when a name matches two, and says so when it matches none", async () => {
		const twin = [
			...planFixtures(),
			{
				...(planFixtures()[0] ??
					(() => {
						throw new Error("fixture");
					})()),
				id: "plan-greenhouse-2",
				name: "Greenhouse paint",
			},
		];
		const snapshot = plansSnapshotOf("morticia", twin, TODAY);
		const which = said(await bobAct(input("close the greenhouse plan", { plans: snapshot })));
		expect(which).toContain("Which plan? Yours are: Greenhouse for the roses, Greenhouse paint.");
		const none = said(await bobAct(input("close the moon base plan")));
		expect(none).toContain('I couldn\'t find a plan called "moon base"');
		// "stop the car" names no plan and doesn't say plan: it is some other question.
		expect((await bobAct(input("stop the car"))).kind).toBe("none");
		// A closed plan can't be changed from here.
		expect(said(await bobAct(input("change the gnome plan to $20")))).toContain("closed");
	});
});

describe("privacy", () => {
	it("Gomez can't name, change or learn of Morticia's private plan", async () => {
		for (const q of [
			"close the Anniversary surprise plan",
			"change my anniversary plan to $10",
			"I put $50 toward the anniversary surprise",
			"move the anniversary plan to July 4",
		]) {
			const o = await bobAct(input(q, { who: "gomez" }));
			// Never a proposal: either "I couldn't find that plan" (it says plan) or some other question (it doesn't).
			expect(o.kind, q).not.toBe("propose");
			const text = said(o);
			if (o.kind === "say") expect(text).toContain("I couldn't find a plan called");
			// The list of plans it names is his own visible ones only.
			expect(text).not.toMatch(/Your open plans are:.*Anniversary/);
		}
	});

	it("Morticia in Discord can't name her own private plan either", async () => {
		const app = await bobAct(input("close the anniversary surprise plan"));
		expect(drafts(app)).toHaveLength(1);
		const discord = await bobAct(input("close the anniversary surprise plan", { channel: "discord" }));
		expect(said(discord)).toContain("I couldn't find a plan called");
		expect(said(discord)).not.toContain("Anniversary");
	});

	it("with no plans to read, it says so and writes nothing", async () => {
		const o = await bobAct(input("close the greenhouse plan", { plans: undefined }));
		expect(said(o)).toContain("can't read your plans");
	});
});

describe("the model's part", () => {
	const q = "put fifty bucks of the $50 toward the Greenhouse plan on 2026-12-02";
	const pick = (args: object, tool = "propose_plan_deposit"): string => JSON.stringify({ tool, args });

	it("is only to pick a tool whose arguments the question wrote", () => {
		const ok = parseActPick(pick({ plan: "Greenhouse", amount: "50", date: "2026-12-02" }), q, TODAY);
		expect(ok).toEqual({
			kind: "plan-deposit",
			plan: "Greenhouse",
			planWord: true,
			cents: 5000,
			day: "2026-12-02",
		});
	});

	it.each([
		["an amount the question did not write", { plan: "Greenhouse", amount: "500" }],
		["a rounded amount", { plan: "Greenhouse", amount: "50.00001" }],
		["a name it did not write", { plan: "Telescope", amount: "50" }],
		["a day it did not write", { plan: "Greenhouse", amount: "50", date: "2026-12-01" }],
		["an extra key", { plan: "Greenhouse", amount: "50", private: true }],
		["a negative amount", { plan: "Greenhouse", amount: "-50" }],
		["an amount in words that is not the question's figure", { plan: "Greenhouse", amount: "sixty" }],
	])("drops a pick with %s", (_why, args) => {
		expect(parseActPick(pick(args), q, TODAY)).toBeUndefined();
	});

	it("takes the question's own figure when the model writes it in words", () => {
		expect(parseActPick(pick({ plan: "Greenhouse", amount: "fifty" }), q, TODAY)).toMatchObject({
			cents: 5000,
		});
	});

	it("drops an unknown tool, a second tool, prose, and an admin-only thing asked for by name", () => {
		expect(
			parseActPick(JSON.stringify({ tool: "set_cushion", args: { amount: "50" } }), q, TODAY),
		).toBeUndefined();
		expect(parseActPick(JSON.stringify({ tool: "none" }), q, TODAY)).toBeUndefined();
		expect(parseActPick("I will do it for you!", q, TODAY)).toBeUndefined();
		expect(
			parseActPick('{"tool":"propose_plan_close","args":{"plan":"Greenhouse"},"also":"x"}', q, TODAY),
		).toBeUndefined();
	});

	it("picks a charge and a plan with the same words rules and reads a day the question said", () => {
		const text = "log $12.50 for the corner market groceries yesterday";
		const charge = parseActPick(
			pick(
				{ amount: "12.50", store: "corner market", envelope: "groceries", date: "yesterday" },
				"propose_charge",
			),
			text,
			TODAY,
		);
		expect(charge).toEqual({
			kind: "charge",
			amountCents: 1250,
			store: "corner market",
			envelope: "groceries",
			day: "2026-12-02",
		});
		expect(
			parseActPick(
				pick({ amount: "12.50", store: "corner market", date: "tomorrow" }, "propose_charge"),
				text,
				TODAY,
			),
		).toBeUndefined();
		const wk = parseActPick(
			pick({ amount: "400", item: "laptop", period: "week" }, "propose_plan_options"),
			"get a laptop, $400, weekly",
			TODAY,
		);
		expect(wk).toMatchObject({ kind: "plan-options", period: "week", costCents: 40_000 });
		expect(
			parseActPick(
				pick({ amount: "400", item: "laptop", period: "week" }, "propose_plan_options"),
				"get a laptop for $400",
				TODAY,
			),
		).toBeUndefined();
	});

	it("a pick goes through the same builder and the same checks", async () => {
		const act = parseActPick(pick({ plan: "Greenhouse", amount: "50", date: "2026-12-02" }), q, TODAY);
		if (act === undefined) throw new Error("read");
		const o = await bobActFor(act, input(q));
		expect(drafts(o)[0]?.text).toContain("Record $50.00 set aside");
	});
});

describe("undo", () => {
	const made = { planId: "plan-new", depositId: "dep-new", entryId: "entry-new" };
	const plan = planFixtures()[0];
	it("builds the inverse of each kind and none for a take-back", () => {
		if (plan === undefined) throw new Error("fixture");
		const p = (proposal: Parameters<typeof bobUndoOf>[0] & { kind: "plan" }) =>
			bobUndoOf(proposal, plan, made);
		expect(p({ kind: "plan", proposal: { kind: "close", planId: plan.id } })).toEqual({
			kind: "plan",
			proposal: { kind: "reopen", planId: plan.id },
		});
		expect(p({ kind: "plan", proposal: { kind: "reopen", planId: plan.id } })).toEqual({
			kind: "plan",
			proposal: { kind: "close", planId: plan.id },
		});
		expect(
			p({ kind: "plan", proposal: { kind: "deposit", planId: plan.id, cents: 5, day: TODAY, note: "" } }),
		).toEqual({ kind: "plan", proposal: { kind: "undeposit", planId: plan.id, depositId: "dep-new" } });
		expect(
			p({ kind: "plan", proposal: { kind: "undeposit", planId: plan.id, depositId: "x" } }),
		).toBeUndefined();
		expect(
			bobUndoOf({ kind: "charge", request: { amountCents: 5, note: "x", date: TODAY } }, undefined, made),
		).toEqual({ kind: "undo-charge", entryId: "entry-new" });
		expect(bobUndoOf({ kind: "undo-charge", entryId: "e" }, undefined, made)).toBeUndefined();
		const create = bobUndoOf(
			{
				kind: "plan",
				proposal: {
					kind: "create",
					plan: {
						name: "x",
						costCents: 5,
						savedCents: 0,
						targetDate: null,
						planCents: 5,
						period: "paycheck",
						holder: "checking",
						private: false,
						note: "",
					},
				},
			},
			undefined,
			made,
		);
		expect(create).toEqual({ kind: "plan", proposal: { kind: "close", planId: "plan-new" } });
	});

	it("an edit's inverse puts back only what it changed", () => {
		if (plan === undefined) throw new Error("fixture");
		const back = bobUndoOf(
			{
				kind: "plan",
				proposal: {
					kind: "edit",
					planId: plan.id,
					changes: {
						planCents: 1,
						targetDate: null,
						note: "n",
						name: "z",
						costCents: 9,
						savedCents: 3,
						period: "week",
						private: true,
					},
				},
			},
			plan,
			made,
		);
		expect(back).toEqual({
			kind: "plan",
			proposal: {
				kind: "edit",
				planId: plan.id,
				changes: {
					planCents: plan.planCents,
					targetDate: plan.targetDate,
					note: plan.note,
					name: plan.name,
					costCents: plan.costCents,
					savedCents: plan.openingCents,
					period: plan.period,
					private: plan.private,
				},
			},
		});
		expect(
			bobUndoOf(
				{ kind: "plan", proposal: { kind: "edit", planId: plan.id, changes: { planCents: 1 } } },
				plan,
				made,
			),
		).toEqual({
			kind: "plan",
			proposal: { kind: "edit", planId: plan.id, changes: { planCents: plan.planCents } },
		});
		expect(
			bobUndoOf(
				{ kind: "plan", proposal: { kind: "edit", planId: plan.id, changes: { planCents: 1 } } },
				undefined,
				made,
			),
		).toBeUndefined();
	});
});
