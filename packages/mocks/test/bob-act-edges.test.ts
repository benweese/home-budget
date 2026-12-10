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


// Edges the main goldens don't reach, found by breaking the builder one comparison at a time: how a name is matched, the states of
// the options, the words that name what Bob would do, and the period of an edit.

const named = (names: readonly string[], who = "morticia") => {
	const base = planFixtures()[0];
	if (base === undefined) throw new Error("fixture");
	return plansSnapshotOf(
		who,
		names.map((name, i) => ({ ...base, id: `plan-n${String(i)}`, name, private: false, ownerId: who })),
		TODAY,
	);
};

describe("finding a plan by name", () => {
	it("an exact name wins over a longer name that holds it", async () => {
		const plans = named(["Trip", "Trip to the lake"]);
		const o = await bobAct(input("close the trip plan", { plans }));
		expect(drafts(o)).toHaveLength(1);
		expect(drafts(o)[0]?.payload).toEqual({ kind: "plan", proposal: { kind: "close", planId: "plan-n0" } });
	});

	it("two plans of the same name are asked about, not guessed", async () => {
		const plans = named(["Trip", "Trip"]);
		expect(said(await bobAct(input("close the trip plan", { plans })))).toContain("Which plan? Yours are: Trip, Trip.");
	});

	it("a part of a name that is in one plan only finds it; in two plans, asks", async () => {
		const plans = named(["Lake trip", "Mountain trip", "New roof"]);
		expect(drafts(await bobAct(input("close the roof plan", { plans })))).toHaveLength(1);
		expect(said(await bobAct(input("close the trip plan", { plans })))).toContain("Which plan?");
	});

	it("with exactly two open plans and no name, it asks; with one it takes it", async () => {
		const two = named(["Trip", "Roof"]);
		expect(said(await bobAct(input("move the date to June 30", { plans: two })))).toContain(
			"Which plan? Yours are: Trip, Roof.",
		);
		const one = named(["Trip"]);
		expect(drafts(await bobAct(input("move the date to June 30", { plans: one })))).toHaveLength(1);
	});

	it("when no plan is found it says what the person does have, whether that is none or some", async () => {
		const none = named([]);
		expect(said(await bobAct(input("close the moon base plan", { plans: none })))).toBe(
			'I couldn\'t find a plan called "moon base". You have no open plans.',
		);
		const one = named(["Trip"]);
		expect(said(await bobAct(input("close the moon base plan", { plans: one })))).toBe(
			'I couldn\'t find a plan called "moon base". Your open plans are: Trip.',
		);
		expect(said(await bobAct(input("move the date to June 30", { plans: none })))).toBe(
			"You don't have an open plan yet. Tell me what you want to save for.",
		);
	});
});

describe("what Bob says he would do", () => {
	it("names the verb of each request", async () => {
		const intro = async (q: string): Promise<string> => {
			const o = await bobAct(input(q));
			return o.kind === "propose" ? o.intro : "";
		};
		expect(await intro("close the greenhouse plan")).toMatch(/^Here is what I would close\./);
		expect(await intro("I put $50 toward the greenhouse")).toMatch(/^Here is what I would record\./);
		expect(await intro("move the greenhouse plan to July 4")).toMatch(/^Here is what I would change\./);
		for (const q of ["close the greenhouse plan", "I put $50 toward the greenhouse"]) {
			expect(await intro(q)).toMatch(/Nothing is saved until you confirm\.$/);
		}
	});

	it("an edit of the amount carries its period only when one was said", async () => {
		const edit = async (q: string) => {
			const o = await bobAct(input(q));
			const p = drafts(o)[0]?.payload;
			return p?.kind === "plan" && p.proposal.kind === "edit" ? p.proposal.changes : undefined;
		};
		expect(await edit("change my greenhouse plan to $350 a week")).toEqual({ planCents: 35_000, period: "week" });
		expect(await edit("change my greenhouse plan to $350")).toEqual({ planCents: 35_000 });
	});
});

describe("the options", () => {
	it("a date that is asked for shows what it would take, in the intro", async () => {
		const o = await bobAct(input("save for a $1,200 trip by June 30"));
		const intro = o.kind === "propose" ? o.intro : "";
		expect(intro).toContain("To be paid for by Wed, Jun 30, 2027, set aside $60.00 each paycheck.");
		expect(intro).toMatch(/Nothing is saved until you confirm\.$/);
	});

	it("with nothing free, the one way offered is the gentlest, and it says it does not fit", async () => {
		const base = plansSnapshotOf("morticia", planFixtures(), TODAY);
		const broke: PlansSnapshot = {
			...base,
			planning: { ...base.planning, headroom: { paycheckCents: 0, weekCents: 0 } },
		};
		const o = await bobAct(input("I want to buy a laptop for $400", { plans: broke }));
		expect(o.kind).toBe("propose");
		expect(drafts(o).map((d) => d.label)).toEqual(["Start the Gentlest plan"]);
		expect(o.kind === "propose" ? o.intro : "").toMatch(/^This does not fit yet\./);
	});

	it("with no payday ahead there is nothing to propose, and Bob says so in words", async () => {
		const base = plansSnapshotOf("morticia", planFixtures(), TODAY);
		const none: PlansSnapshot = { ...base, planning: { ...base.planning, paydays: [] } };
		const o = await bobAct(input("I want to buy a laptop for $400", { plans: none }));
		expect(o.kind).toBe("say");
		expect(said(o).length).toBeGreaterThan(10);
		expect(drafts(o)).toHaveLength(0);
	});
});
