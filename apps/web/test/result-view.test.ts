import { describe, expect, it } from "vitest";
import { partnerCheck, type PartnerCheckAnswer, type SpendRequest } from "@home-budget/core";
import { demoNow, overSnapshot, partnerSnapshot, staleSnapshot } from "@home-budget/mocks";
import { resultView } from "../src/pages/spend/result-view.ts";

const answer = (snapshot: ReturnType<typeof partnerSnapshot>, request: SpendRequest): PartnerCheckAnswer => {
	const result = partnerCheck(snapshot, request, demoNow);
	if (!result.ok) throw new Error(result.problems.join(" "));
	return result;
};
const base = partnerSnapshot();
const pullAnswer = answer(overSnapshot(base), {
	amountCents: 3_000,
	note: "snacks",
	date: "2026-12-03",
	envelopeId: "groceries",
});

describe("resultView", () => {
	it("Yes is good with a check, and Add it has a plan", () => {
		const view = resultView(answer(base, { amountCents: 4_000, note: "shoes", date: "2026-12-03" }), {
			kind: "open",
		});
		expect(view).toMatchObject({ tone: "good", icon: "check", heading: "Yes", confirmFirst: false });
		// The household's sales tax is on unless the box says otherwise (MR-182): the plan is for the total.
		expect(view.plan?.entry.amountCents).toBe(-4_290);
		expect(view.price).toEqual({
			kind: "taxed",
			priceCents: 4_000,
			taxCents: 290,
			totalCents: 4_290,
			rateBp: 725,
			placeId: "lincoln-ne",
		});
		expect(view.textAdmin).toBeUndefined();
	});

	it("Ask is tight and carries the Text link; stale gets it too", () => {
		const view = resultView(
			answer(staleSnapshot(base), { amountCents: 4_000, note: "shoes", date: "2026-12-03" }),
			{ kind: "open" },
		);
		expect(view).toMatchObject({ tone: "tight", icon: "alert", heading: "Ask Gomez" });
		expect(view.textAdmin?.smsHref).toMatch(/^sms:/);
	});

	it("No is bad, and Add it asks first", () => {
		const locked = answer(base, { amountCents: 5_000_00, note: "shoes", date: "2026-12-03" });
		const view = resultView(locked, { kind: "open" });
		expect(view).toMatchObject({ tone: "bad", icon: "cross", confirmFirst: true });
	});

	it("Unknown is neutral with a question mark", () => {
		const view = resultView(answer(base, { amountCents: 3_000, note: "gift", date: "2027-03-20" }), {
			kind: "open",
		});
		expect(view).toMatchObject({ tone: "neutral", icon: "question", heading: "Unknown" });
	});

	it("an open pull offers each source and waits: no plan, no pull", () => {
		const view = resultView(pullAnswer, { kind: "open" });
		expect(view.heading).toBe("Over the envelope");
		expect(view.offers.length).toBeGreaterThan(1);
		expect(view.plan).toBeUndefined();
		expect(view.pull).toBeUndefined();
	});

	it("an accepted pull shows its words, its plan and the pull Add it sends", () => {
		const offer = pullAnswer.pulls.at(0);
		if (offer === undefined) throw new Error("no offer");
		const view = resultView(pullAnswer, { kind: "accepted", offer });
		expect(view.reason).toBe(offer.acceptedText);
		expect(view.offers).toEqual([]);
		expect(view.plan).toBe(offer.add);
		expect(view.pull).toEqual({ fromEnvelopeId: offer.fromEnvelopeId, cents: offer.cents });
	});

	it("No thanks is the declined result: Yes, no pull", () => {
		const view = resultView(pullAnswer, { kind: "declined" });
		expect(view).toMatchObject({
			tone: "good",
			icon: "check",
			heading: "Yes",
			reason: pullAnswer.declined?.reason,
		});
		expect(view.plan).toBe(pullAnswer.declined?.add);
		expect(view.pull).toBeUndefined();
		expect(view.offers).toEqual([]);
	});

	it("a pull with nothing to pull from falls back to the declined result", () => {
		const view = resultView({ ...pullAnswer, pulls: [] }, { kind: "open" });
		expect(view).toMatchObject({ heading: "Yes", tone: "good" });
	});
});
