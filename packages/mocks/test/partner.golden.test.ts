/**
 * Partner's page for the Addams household, as of Thu Dec 3 at 10:00 (Morticia is using it, Gomez is the admin):
 * the home screen, and the worked example behind each answer the spend check can give.
 */

import { describe, expect, it } from "vitest";
import {
	moveFormCheck,
	moveProblems,
	parseIsoDate,
	partnerAdd,
	partnerCheck,
	partnerHome,
	partnerMove,
	partnerSaveNote,
	type PartnerAddRequest,
	type PartnerCheckAnswer,
	type PartnerSnapshot,
	type SpendRequest,
} from "@home-budget/core";
import {
	demoAdminPhone,
	demoNow,
	emptySnapshot,
	lockSnapshot,
	overSnapshot,
	partnerSnapshot,
	staleSnapshot,
} from "../src/index.ts";

const d = parseIsoDate;
// The worked examples of the spend rules before sales tax are shown at a rate of 0, so their numbers are the ones the rules write
// down; sales tax (MR-182) has its own examples in golden.test.ts.
const snap: PartnerSnapshot = { ...partnerSnapshot(), salesTaxPlace: "none" };
const request = (o: Partial<SpendRequest> & Pick<SpendRequest, "amountCents">): SpendRequest => ({
	note: "shoes",
	date: "2026-12-03",
	...o,
});

/** The answer, or a failed test when the request couldn't be checked. */
function check(s: PartnerSnapshot, r: SpendRequest, now = demoNow): PartnerCheckAnswer {
	const result = partnerCheck(s, r, now);
	if (!result.ok) throw new Error(`not checked: ${result.problems.join(" ")}`);
	return result;
}

describe("Partner's home", () => {
	const home = partnerHome(snap, demoNow);

	it("shows the next payday, the three weekly cards and the open custom ones", () => {
		expect(home.today).toBe("2026-12-03");
		expect(home.paydayLine).toBe("Next payday: Fri, Dec 4 ($3,100.00)");
		// The same figure as the dashboard's Checking today and the Ledger's header.
		expect(home.checkingCents).toBe(544_750);
		expect(home.envelopes.cards.map((c) => [c.name, c.big, c.small])).toEqual([
			["Groceries", "$127.60 left", "of $245.00"],
			["Shopping", "$58.00 left", "of $70.00"],
			["Eating out", "$48.50 left", "of $75.00"],
		]);
		// Gomez's private train set shows by amount only; the closed Halloween envelope is gone.
		expect(home.envelopes.more.map((c) => [c.name, c.big, c.small])).toEqual([
			["Private", "$271.00 left", "of $400.00"],
			["Uncle Fester's gift", "$250.00 left", "of $250.00"],
		]);
		expect(JSON.stringify(home)).not.toContain("train set");
		expect(JSON.stringify(snap)).not.toMatch(/trains|train set/);
	});

	it("has the Open total of what the cards show, the same for both people (golden: $127.60 + $58.00 + $48.50 + $271.00)", () => {
		expect(home.envelopes).toMatchObject({ openCents: 50_510, openText: "$505.10" });
		expect(partnerHome(partnerSnapshot("gomez"), demoNow).envelopes).toMatchObject({
			openCents: 50_510,
			openText: "$505.10",
		});
		// It is exactly the sum of what the cards say is left, less a fund: its money is in savings, so nothing of it is held back.
		const cards = [...home.envelopes.cards, ...home.envelopes.more].filter(
			(c) => c.name !== "Uncle Fester's gift",
		);
		expect(cards.reduce((sum, c) => sum + (c.leftCents ?? 0), 0)).toBe(home.envelopes.openCents);
	});

	it("lists No envelope first, then every open envelope she may use: not Gomez's private one", () => {
		expect(home.envelopeOptions.map((o) => o.label)).toEqual([
			"No envelope",
			"Groceries",
			"Shopping",
			"Eating out",
			"Uncle Fester's gift",
		]);
		expect(home.envelopeOptions.map((o) => o.value)).not.toContain("private-1");
	});

	it("lists Gomez his own private envelope in his options", () => {
		const own = partnerHome(partnerSnapshot("gomez"), demoNow);
		expect(own.envelopeOptions.map((o) => o.label)).toEqual([
			"No envelope",
			"Groceries",
			"Shopping",
			"Eating out",
			"Gomez's train set",
			"Uncle Fester's gift",
		]);
	});

	it("refuses Gomez's private envelope for Morticia, by its opaque id and by the real one", () => {
		const unknown = ["Pick one of the envelopes, or No envelope."];
		for (const envelopeId of ["private-1", "trains"]) {
			const r = { ...request({ amountCents: 1_000 }), envelopeId };
			expect(partnerCheck(snap, r, demoNow)).toEqual({ ok: false, problems: unknown });
			expect(partnerAdd(snap, r, demoNow)).toEqual({ kind: "problem", problems: unknown });
		}
		const own = { ...request({ amountCents: 1_000 }), envelopeId: "trains" };
		expect(partnerCheck(partnerSnapshot("gomez"), own, demoNow)).toMatchObject({ ok: true });
	});

	it("lists the Venmo payments that need a note, oldest first, and no old or noted ones", () => {
		expect(home.needsNote.map((n) => [n.entryId, n.app, n.date, n.direction, n.cents])).toEqual([
			["pay-1", "Venmo", "2026-11-28", "sent", 2_000],
			["pay-2", "Venmo", "2026-12-01", "received", 6_500],
		]);
	});

	it("is fresh: an Updated line, no banner, undimmed cards, and a Text Gomez link", () => {
		expect(home.freshness).toEqual({
			stale: false,
			reasons: [],
			updated: { date: "2026-12-03", weekday: 4, hour: 5, minute: 0, daysAgo: 0 },
		});
		expect(home.banner).toBeUndefined();
		expect(home.envelopes.cards.every((c) => !c.dimmed)).toBe(true);
		expect(home.textAdmin?.label).toBe("Text Gomez");
		expect(home.textAdmin?.smsHref?.startsWith(`sms:${demoAdminPhone}`)).toBe(true);
	});

	it("sends a Member only the small pull facts, and the Admin all of them", () => {
		expect(Object.keys(partnerSnapshot("morticia").freshness).sort()).toEqual(["lastLiveOkAt", "trouble"]);
		expect(snap.freshness).toEqual({ trouble: false, lastLiveOkAt: demoNow.getTime() - 5 * 3_600_000 });
		expect(Object.keys(partnerSnapshot("gomez").freshness).sort()).toEqual([
			"bankDate",
			"lastLiveOkAt",
			"mode",
			"needsReauth",
		]);
		// A Member's stale snapshot keeps the small shape.
		expect(Object.keys(staleSnapshot(snap).freshness).sort()).toEqual(["lastLiveOkAt", "trouble"]);
	});

	it("is stale after 40 hours: banner, dimmed cards with As of, and still an Updated line", () => {
		const stale = partnerHome(staleSnapshot(snap), demoNow);
		expect(stale.banner?.text).toBe("Numbers may be out of date — ask Gomez.");
		expect(stale.freshness.reasons).toEqual(["live reconcile too old"]);
		expect(stale.freshness.asOfText).toBe("As of Tue, Dec 1");
		expect(stale.freshness.updated).toMatchObject({ date: "2026-12-01", hour: 18, minute: 0, daysAgo: 2 });
		expect(stale.envelopes.cards.every((c) => c.dimmed)).toBe(true);
	});

	it("is empty with no payments, custom envelopes or paydays", () => {
		const empty = partnerHome(emptySnapshot(snap), demoNow);
		expect(empty.needsNote).toEqual([]);
		expect(empty.envelopes.more).toEqual([]);
		expect(empty.nextPayday).toBeUndefined();
		// Only the payments, custom envelopes and paydays are gone: this week's spending is still counted.
		expect(empty.envelopes.cards.map((c) => c.leftCents)).toEqual([12_760, 5_800, 4_850]);
		expect(empty.paydayLine).toBe("Next payday: not set up yet");
	});

	it("shows Gomez the same page as himself: no one to text, his private envelope by name", () => {
		const own = partnerHome(partnerSnapshot("gomez"), demoNow);
		expect(own.viewer).toEqual({ id: "gomez", name: "Gomez", isAdmin: true });
		expect(own.textAdmin).toBeUndefined();
		expect(own.envelopes.more.at(0)?.name).toBe("Gomez's train set");
	});
});

describe("the spend check, one worked example per answer", () => {
	it("yes: $40 today, no envelope", () => {
		const a = check(snap, request({ amountCents: 4_000 }));
		expect(a).toMatchObject({
			answer: "yes",
			headline: "Yes",
			icon: "check",
			stale: false,
			offerLogAnyway: false,
		});
		expect(a.reason).toBe("Lowest it gets is $5,407.50 on Thu, Dec 3, checked through Tue, Dec 15.");
		expect(a.add).toEqual({
			entry: {
				date: "2026-12-03",
				amountCents: -4_000,
				note: "shoes",
				status: "charged",
				ownerId: "morticia",
				createdBy: "morticia",
				parts: [],
			},
			summary: 'Add $40.00 for "shoes" on Thu, Dec 3.',
			price: { kind: "none", priceCents: 4_000, taxCents: 0, totalCents: 4_000, rateBp: 0 },
		});
		expect(a.pulls).toEqual([]);
		expect(a.textAdmin).toBeUndefined();
	});

	it("yes: a purchase dated later is Planned", () => {
		expect(check(snap, request({ amountCents: 4_000, date: "2026-12-10" })).add?.entry.status).toBe(
			"planned",
		);
	});

	it("yes with an envelope: Shopping covers it and says what is left after", () => {
		const a = check(snap, request({ amountCents: 2_000, envelopeId: "shopping" }));
		expect(a.answer).toBe("yes");
		expect(a.reason).toBe("Shopping: $38.00 left after this.");
		expect(a.envelope).toMatchObject({ status: "ok", leftCents: 5_800, afterCents: 3_800, when: "this" });
		expect(a.add?.entry).toMatchObject({
			envelopeId: "shopping",
			parts: [{ envelopeId: "shopping", cents: 2_000 }],
		});
		expect(a.add?.summary).toBe('Add $20.00 for "shoes" on Thu, Dec 3 to Shopping.');
	});

	it("ask: $7,100 on Dec 5 dips under the cushion only after the lock, and the pot covers it", () => {
		const a = check(snap, request({ amountCents: 710_000, date: "2026-12-05", note: "piano" }));
		expect(a).toMatchObject({ answer: "ask", headline: "Ask Gomez", icon: "alert", stale: false });
		expect(a.reason).toBe("You'd need $456.60 from the mortgage pot by Sun, Dec 13. Ask Gomez first.");
		expect(a.textAdmin?.message).toBe(
			"Can I spend $7,100.00 on piano? It needs $456.60 from the mortgage pot by Sun, Dec 13.",
		);
		expect(a.textAdmin?.smsHref).toBe(
			`sms:${demoAdminPhone}?&body=${encodeURIComponent(a.textAdmin?.message ?? "")}`,
		);
		expect(a.offerLogAnyway).toBe(false);
	});

	it("no: $5,000 today dips under the cushion inside the lock window", () => {
		const a = check(snap, request({ amountCents: 500_000, note: "sofa" }));
		expect(a).toMatchObject({ answer: "no", headline: "No", icon: "cross", offerLogAnyway: true });
		expect(a.reason).toBe(
			"Not right now. It would leave the account too low while the mortgage money is locked. Next payday is Fri, Dec 4.",
		);
		// Log it anyway writes the same entry.
		expect(a.add?.entry.amountCents).toBe(-500_000);
		expect(a.textAdmin).toBeUndefined();
	});

	it("no: $7,500 on Dec 5 is more than the mortgage pot can cover", () => {
		const a = check(snap, request({ amountCents: 750_000, date: "2026-12-05" }));
		expect(a.answer).toBe("no");
		expect(a.reason).toBe(
			"Not right now. The mortgage pot can't cover it on Fri, Dec 11. Next payday is Fri, Dec 4.",
		);
	});

	it("unknown: a day past what the forecast reaches", () => {
		const a = check(snap, request({ amountCents: 3_000, date: "2027-03-20", note: "gift" }));
		expect(a).toMatchObject({ answer: "unknown", headline: "Unknown", icon: "question" });
		expect(a.reason).toBe("The budget isn't set up that far ahead yet. Ask Gomez.");
		expect(a.textAdmin?.message).toBe("Can I spend $30.00 on gift on Sat, Mar 20?");
	});

	it("over an envelope this week: a pull offer, most left first, each with the move it writes", () => {
		const a = check(snap, request({ amountCents: 15_000, note: "feast", envelopeId: "groceries" }));
		expect(a).toMatchObject({ answer: "pull", headline: "Over the envelope", icon: "alert" });
		expect(a.add).toBeUndefined();
		expect(a.reason).toBe("Groceries has $127.60 left, $22.40 short. Pull $22.40 from another envelope?");
		expect(a.envelope).toMatchObject({ status: "over", leftCents: 12_760, shortfallCents: 2_240 });
		expect(a.pulls.map((p) => [p.fromName, p.fromLeftCents, p.cents, p.label])).toEqual([
			["Shopping", 5_800, 2_240, "Pull from Shopping ($58.00 left)"],
			["Eating out", 4_850, 2_240, "Pull from Eating out ($48.50 left)"],
		]);
		const [first] = a.pulls;
		expect(first?.acceptedText).toBe("Okay: $22.40 moves from Shopping to Groceries when you add it.");
		expect(first?.add.move).toEqual({
			periodStart: "2026-12-01",
			from: "shopping",
			to: "groceries",
			cents: 2_240,
			by: "morticia",
			madeOn: "2026-12-03",
		});
		expect(first?.add.move && moveProblems(first.add.move, snap.ledger.envelopes)).toEqual([]);
		expect(first?.add.summary).toBe(
			'Add $150.00 for "feast" on Thu, Dec 3 to Groceries, and move $22.40 from Shopping to Groceries.',
		);
	});

	it("pull declined: Yes, since cash flow can take the overage", () => {
		const a = check(snap, request({ amountCents: 15_000, note: "feast", envelopeId: "groceries" }));
		expect(a.declined?.answer).toBe("yes");
		expect(a.declined?.reason).toBe(
			"Lowest it gets is $5,425.10 on Thu, Dec 3, checked through Tue, Dec 15. It's $22.40 more than Groceries has left this week; the budget can cover the extra.",
		);
		expect(a.declined?.add.move).toBeUndefined();
		expect(a.declined?.add.entry.parts).toEqual([{ envelopeId: "groceries", cents: 15_000 }]);
	});

	it("cash flow first: over an envelope with no room in the lock window is a No, with no pull", () => {
		const a = check(lockSnapshot(snap), request({ amountCents: 15_000, envelopeId: "groceries" }));
		expect(a.answer).toBe("no");
		expect(a.pulls).toEqual([]);
	});

	it("over a future week: no pull, Yes when cash flow can take it", () => {
		const a = check(snap, request({ amountCents: 30_000, date: "2026-12-08", envelopeId: "groceries" }));
		expect(a.answer).toBe("yes");
		expect(a.envelope).toMatchObject({ status: "over", when: "future" });
		expect(a.reason).toContain("more than Groceries has left the week of Tue, Dec 8");
	});

	it("a past week: no envelope check, it's logged there", () => {
		const a = check(
			snap,
			request({ amountCents: 3_000, date: "2026-11-28", note: "milk", envelopeId: "groceries" }),
		);
		expect(a.answer).toBe("yes");
		expect(a.envelope).toMatchObject({ status: "log", when: "past", periodStart: "2026-11-24" });
		expect(a.reason).toBe(
			"Lowest it gets is $5,417.50 on Thu, Dec 3, checked through Tue, Dec 15. It goes in Groceries for the week of Tue, Nov 24.",
		);
		expect(a.add?.entry.status).toBe("charged");
	});

	it("a fund holds nothing back, so the whole purchase goes through cash flow; its own days only", () => {
		const a = check(snap, request({ amountCents: 5_000, envelopeId: "fester", note: "card" }));
		expect(a.reason).toBe(
			"Lowest it gets is $5,397.50 on Thu, Dec 3, checked through Tue, Dec 15. Uncle Fester's gift: $200.00 left after this.",
		);
		const bad = partnerCheck(
			snap,
			request({ amountCents: 5_000, envelopeId: "fester", date: "2027-02-10" }),
			demoNow,
		);
		expect(bad).toEqual({ ok: false, problems: ["Uncle Fester's gift doesn't cover Wed, Feb 10."] });
	});

	it("stale: Ask Gomez with Text Gomez, no pulls, and Add it still logs", () => {
		const s = staleSnapshot(overSnapshot(snap));
		const a = check(s, request({ amountCents: 15_000, note: "feast", envelopeId: "groceries" }));
		expect(a).toMatchObject({ answer: "ask", stale: true, headline: "Ask Gomez", pulls: [] });
		expect(a.reason).toBe("Numbers may be out of date — ask Gomez.");
		expect(a.textAdmin?.message).toBe("Numbers may be out of date — can I spend $150.00 on feast?");
		expect(a.add?.entry.parts).toEqual([{ envelopeId: "groceries", cents: 15_000 }]);
		const added = partnerAdd(
			s,
			{ ...request({ amountCents: 15_000, note: "feast", envelopeId: "groceries" }) },
			demoNow,
		);
		expect(added.kind).toBe("write");
	});
});

describe("Add it", () => {
	const feast = (extra: Partial<PartnerAddRequest> = {}): PartnerAddRequest => ({
		...request({ amountCents: 15_000, note: "feast", envelopeId: "groceries" }),
		...extra,
	});
	const pull = { fromEnvelopeId: "shopping", cents: 2_240 };

	it("writes the entry and the move for an accepted pull", () => {
		const r = partnerAdd(snap, feast({ pull }), demoNow);
		expect(r.kind === "write" && r.plan.move?.cents).toBe(2_240);
		expect(r.kind === "write" && r.message).toBe(
			'Added $150.00 for "feast" on Thu, Dec 3 to Groceries, and moved $22.40 from Shopping.',
		);
	});

	it("writes just the entry after No thanks", () => {
		const r = partnerAdd(snap, feast(), demoNow);
		expect(r).toMatchObject({
			kind: "write",
			message: 'Added $150.00 for "feast" on Thu, Dec 3 to Groceries.',
		});
		expect(r.kind === "write" && r.plan.move).toBeUndefined();
	});

	it("shows the new answer and writes nothing when the source no longer covers the shortfall", () => {
		const drained: PartnerSnapshot = {
			...snap,
			ledger: {
				...snap.ledger,
				entries: [
					...snap.ledger.entries,
					{
						id: "x1",
						date: d("2026-12-03"),
						amountCents: -5_000,
						status: "charged",
						note: "Hemlock & Co.",
						parts: [{ envelopeId: "shopping", cents: 5_000 }],
					},
				],
			},
		};
		const r = partnerAdd(drained, feast({ pull }), demoNow);
		expect(r.kind).toBe("changed");
		// Eating out can still cover the (unchanged) shortfall, so the offer is now just that one.
		expect(r.kind === "changed" && r.check.pulls.map((p) => p.fromName)).toEqual(["Eating out"]);
		expect(r.kind === "changed" && r.message).toBe(
			"The envelopes changed since you checked. Here is the new answer.",
		);
	});

	it("shows Yes-with-no-pull when nothing is left to pull from", () => {
		const r = partnerAdd(
			{
				...overSnapshot(snap),
				ledger: {
					...overSnapshot(snap).ledger,
					envelopes: snap.ledger.envelopes.filter((e) => e.id === "groceries" || e.cadence.kind === "custom"),
				},
			},
			feast({ pull }),
			demoNow,
		);
		expect(r.kind).toBe("changed");
		expect(r.kind === "changed" && r.check.answer).toBe("yes");
	});

	it("writes the entry alone when the envelope is no longer over", () => {
		const r = partnerAdd(
			snap,
			feast({ amountCents: 10_000, pull: { fromEnvelopeId: "shopping", cents: 100 } }),
			demoNow,
		);
		expect(r.kind === "write" && r.plan.move).toBeUndefined();
		expect(r.kind).toBe("write");
	});

	it("won't move more than she agreed to", () => {
		expect(
			partnerAdd(snap, feast({ pull: { fromEnvelopeId: "shopping", cents: 2_239 } }), demoNow).kind,
		).toBe("changed");
		expect(
			partnerAdd(snap, feast({ pull: { fromEnvelopeId: "shopping", cents: 2_240 } }), demoNow).kind,
		).toBe("write");
	});

	it("never writes a pull on stale numbers", () => {
		const r = partnerAdd(staleSnapshot(snap), feast({ pull }), demoNow);
		expect(r).toMatchObject({
			kind: "changed",
			message: "Numbers may be out of date, so nothing was moved or added.",
		});
	});

	it("still writes the pull when cash flow got worse: the envelopes cover it all", () => {
		// Checked on the ordinary Thursday: Yes to the shortfall, so a pull is offered...
		expect(check(snap, feast()).answer).toBe("pull");
		// ...then the balance drops into the lock window, where a new check says No to the $22.40 beyond Groceries.
		const worse = lockSnapshot(snap);
		expect(check(worse, feast()).answer).toBe("no");
		// Add it with the pull spends nothing beyond the envelopes (Groceries' $127.60 plus $22.40 from Shopping).
		const r = partnerAdd(worse, feast({ pull }), demoNow);
		expect(r.kind === "write" && r.plan.move).toMatchObject({
			from: "shopping",
			to: "groceries",
			cents: 2_240,
		});
		expect(r.kind === "write" && r.message).toBe(
			'Added $150.00 for "feast" on Thu, Dec 3 to Groceries, and moved $22.40 from Shopping.',
		);
	});

	it("words a change by its cause: the budget, when the pull is gone and cash flow now says No", () => {
		const drained: PartnerSnapshot = {
			...lockSnapshot(snap),
			ledger: {
				...lockSnapshot(snap).ledger,
				entries: [
					...lockSnapshot(snap).ledger.entries,
					{
						id: "x2",
						date: d("2026-12-03"),
						amountCents: -5_800,
						status: "charged",
						note: "Hemlock & Co.",
						parts: [{ envelopeId: "shopping", cents: 5_800 }],
					},
				],
			},
		};
		const r = partnerAdd(drained, feast({ pull }), demoNow);
		expect(r).toMatchObject({
			kind: "changed",
			message: "The budget changed since you checked. Here is the new answer.",
		});
		expect(r.kind === "changed" && r.check.answer).toBe("no");
	});

	it("lowers the balance by $5,000 in the lock scenario", () => {
		expect(snap.ledger.openingCents - lockSnapshot(snap).ledger.openingCents).toBe(500_000);
	});

	it("takes a one-cent pull as too little, not as invalid", () => {
		expect(partnerAdd(snap, feast({ pull: { fromEnvelopeId: "shopping", cents: 1 } }), demoNow).kind).toBe(
			"changed",
		);
	});

	it("is a problem when the pull amount isn't a whole positive number of cents", () => {
		for (const cents of [Number.NaN, 0, -5, 22.4]) {
			expect(partnerAdd(snap, feast({ pull: { fromEnvelopeId: "shopping", cents } }), demoNow)).toEqual({
				kind: "problem",
				problems: ["The pull amount isn't valid. Check again."],
			});
		}
	});

	it("logs it anyway after a No", () => {
		const r = partnerAdd(snap, request({ amountCents: 500_000, note: "sofa" }), demoNow);
		expect(r.kind === "write" && r.plan.entry.amountCents).toBe(-500_000);
	});

	it("needs a note, and a pull needs an envelope", () => {
		expect(partnerAdd(snap, request({ amountCents: 4_000, note: "  " }), demoNow)).toEqual({
			kind: "problem",
			problems: ["Add a short note first, so you know what it was."],
		});
		expect(partnerAdd(snap, { ...request({ amountCents: 4_000 }), pull }, demoNow)).toEqual({
			kind: "problem",
			problems: ["A pull needs an envelope."],
		});
		expect(partnerAdd(snap, request({ amountCents: 0 }), demoNow).kind).toBe("problem");
	});
});

describe("needs a note and moves", () => {
	it("saves '<App> - <what>', keeping the tags", () => {
		expect(
			partnerSaveNote(
				snap,
				{ entryId: "pay-2", amountCents: 6_500, text: "  Wednesday's   tutor " },
				demoNow,
			),
		).toEqual({
			kind: "saved",
			entryId: "pay-2",
			note: "Venmo - Wednesday's tutor #household",
			message: "Saved: Venmo - Wednesday's tutor #household",
		});
	});

	it("won't move money on stale numbers", () => {
		expect(
			partnerMove(
				staleSnapshot(snap),
				{ fromEnvelopeId: "shopping", toEnvelopeId: "eatingout", cents: 100 },
				demoNow,
			),
		).toEqual({ kind: "problem", problems: ["Numbers may be out of date, so nothing was moved."] });
	});

	it("refuses when the amount changed, the payment has a note, or it's too old", () => {
		const gone = {
			kind: "problem",
			problems: ["That payment changed or already has a note. Reload the page."],
		};
		expect(partnerSaveNote(snap, { entryId: "pay-2", amountCents: 6_400, text: "tutor" }, demoNow)).toEqual(
			gone,
		);
		expect(partnerSaveNote(snap, { entryId: "pay-3", amountCents: -1_500, text: "tutor" }, demoNow)).toEqual(
			gone,
		);
		expect(partnerSaveNote(snap, { entryId: "pay-4", amountCents: -900, text: "tutor" }, demoNow)).toEqual(
			gone,
		);
		expect(partnerSaveNote(snap, { entryId: "nope", amountCents: -900, text: "tutor" }, demoNow)).toEqual(
			gone,
		);
	});

	it("gives the other person an opaque private envelope: no name, no tag, and none in the notes", () => {
		const envelope = snap.ledger.envelopes.find((e) => e.private);
		expect(envelope).toMatchObject({ id: "private-1", name: "Private", tag: "private-1" });
		expect(snap.tagVocabulary.envelopes.some((t) => t.envelopeId === "private-1")).toBe(false);
		const note = snap.ledger.entries.find((e) => e.note.startsWith("Model Rail"))?.note;
		expect(note).toBe("Model Rail Emporium");
		expect(snap.ledger.entries.find((e) => e.note === note)?.parts).toEqual([
			{ envelopeId: "private-1", cents: 12_900 },
		]);
		// Its owner still has everything.
		expect(partnerSnapshot("gomez").ledger.envelopes.find((e) => e.private)).toMatchObject({
			id: "trains",
			name: "Gomez's train set",
		});
	});

	it("moves money between two weekly envelopes in this week", () => {
		const r = partnerMove(
			snap,
			{ fromEnvelopeId: "shopping", toEnvelopeId: "eatingout", cents: 1_000 },
			demoNow,
		);
		expect(r).toMatchObject({ kind: "write", message: "Moved $10.00 from Shopping to Eating out." });
		expect(
			partnerMove(snap, { fromEnvelopeId: "shopping", toEnvelopeId: "eatingout", cents: 5_801 }, demoNow),
		).toEqual({
			kind: "problem",
			problems: ["Shopping doesn't have that much left."],
		});
	});

	it("the Move money form: Shopping at $58.00 takes all of it, and says on the field when it is asked for more", () => {
		const home = partnerHome(snap, demoNow);
		expect(home.moveForm.options.map((o) => [o.label, o.leftText])).toEqual([
			["Groceries", "$127.60 left"],
			["Shopping", "$58.00 left"],
			["Eating out", "$48.50 left"],
		]);
		expect(home.moveForm.week).toEqual({ start: "2026-12-01", end: "2026-12-07" });
		const ask = (toId: string, amountText: string) =>
			moveFormCheck(home, { fromId: "shopping", toId, amountText });
		expect(ask("groceries", "58.00")).toEqual({
			ok: true,
			request: { fromEnvelopeId: "shopping", toEnvelopeId: "groceries", cents: 5_800 },
		});
		expect(ask("groceries", "58.01")).toMatchObject({
			ok: false,
			errors: { amount: "Shopping only has $58.00 left." },
			first: "amount",
		});
		expect(ask("shopping", "5")).toMatchObject({
			ok: false,
			errors: { to: "Pick a different envelope to put it in." },
			first: "to",
		});
		// The server's own check agrees on both amounts.
		const sent = (cents: number) =>
			partnerMove(snap, { fromEnvelopeId: "shopping", toEnvelopeId: "groceries", cents }, demoNow).kind;
		expect([sent(5_800), sent(5_801)]).toEqual(["write", "problem"]);
	});
});
