import { beforeEach, describe, expect, it } from "vitest";
import {
	CANARY_RAISED_DAYS,
	FLAG_LIMITS,
	FLAG_RULES,
	FLAG_RULE_IDS,
	bigChargeFlags,
	canaryHitFlags,
	doubleChargeFlags,
	envelopePaceFlags,
	explainFlag,
	lookLaterFlags,
	priceUpFlags,
	flagForViewer,
	missingBillFlags,
	newSubscriptionFlags,
	paceClearsAtBudget,
	type Flag,
	type RawFlag,
} from "../../src/index.ts";
import { TODAY, ago, bill, charge, d, history, input, resetIds, weekly } from "./support.ts";

beforeEach(resetIds);

/** What a person is sent (nothing private here, so the name stays). */
const sent = (raw: RawFlag | undefined, viewer = "gomez"): Flag => {
	if (raw === undefined) throw new Error("no flag raised");
	return flagForViewer(raw, viewer);
};

describe("explainFlag (MR-261)", () => {
	it("explains a bigger-than-usual charge from the rule's own numbers", () => {
		const entries = [
			...history("Graveside Grocer", [3000, 3500, 4000, 3200]),
			charge("2026-12-02", 12000, "Graveside Grocer"),
		];
		const raw = bigChargeFlags(input({ entries }), FLAG_LIMITS).at(0);
		const flag = sent(raw);
		const explained = explainFlag(flag);
		expect(explained).toMatchObject({
			rule: "big-charge",
			ruleId: "MR-240",
			severity: "medium",
			severityWords: "Worth a look",
			day: "2026-12-02",
		});
		expect(explained.compared).toEqual([
			"The charge is $120.00 on Wed, Dec 2.",
			"The usual at Graveside Grocer is $33.50, the middle of its 4 earlier charges in the last 90 days.",
			"That makes this one 3.6x the usual. The rule flags a charge that is 2.5x the usual or more, and at least $20.00, from the last 14 days.",
		]);
		expect(explained.rated).toBe(
			'It is rated "Worth a look". 5x the usual or more is "Check soon", 3.5x or more is "Worth a look", and anything under that is "Just so you know".',
		);
		expect(explained.clears).toEqual([
			"A charge is only checked for 14 days, so this flag stops being raised after Wed, Dec 16.",
			"It also goes if the charge is changed or removed so that it is no longer 2.5x the usual.",
		]);
	});

	it("explains a possible double charge, on one day or two", () => {
		const twice = doubleChargeFlags(
			input({
				entries: [
					charge("2026-12-01", 2350, "Crypt Coffee Cart"),
					charge("2026-12-02", 2350, "Crypt Coffee Cart"),
				],
			}),
			FLAG_LIMITS,
		).at(0);
		const two = explainFlag(sent(twice));
		expect(two.ruleId).toBe("MR-241");
		expect(two.compared[0]).toBe(
			"Crypt Coffee Cart charged $23.50 on Tue, Dec 1 and again on Wed, Dec 2, 1 day apart.",
		);
		expect(two.rated).toBe(
			'It is rated "Worth a look". A charge of $100.00 or more is "Check soon", and anything under that is "Worth a look".',
		);
		expect(two.clears[0]).toBe(
			"The second charge is only checked for 14 days, so this flag stops being raised after Wed, Dec 16.",
		);
		const same = doubleChargeFlags(
			input({
				entries: [charge("2026-12-02", 12000, "Moat Cleaners"), charge("2026-12-02", 12000, "Moat Cleaners")],
			}),
			FLAG_LIMITS,
		).at(0);
		const one = explainFlag(sent(same));
		expect(one.compared[0]).toBe("Moat Cleaners charged $120.00 twice on Wed, Dec 2.");
		expect(one.severityWords).toBe("Check soon");
	});

	it("explains a new subscription, with the days it stops being raised", () => {
		const entries = [
			charge("2026-09-01", 900, "Some other store"),
			charge("2026-10-05", 1299, "Ghoulflix"),
			charge("2026-11-05", 1299, "Ghoulflix"),
			charge("2026-12-03", 1299, "Ghoulflix"),
		];
		const flag = sent(newSubscriptionFlags(input({ entries }), FLAG_LIMITS).at(0));
		const explained = explainFlag(flag);
		expect(explained.ruleId).toBe("MR-242");
		expect(explained.compared).toEqual([
			"Ghoulflix has charged $12.99 3 times, about monthly, from Mon, Oct 5 to Thu, Dec 3.",
			"For a monthly run the rule wants 2 charges of the same amount, 26 to 35 days apart.",
			"It calls a run new when the store's first charge is from the last 60 days, the record reaches back 30 days before it and the store is not on the Recurring list. Charges under $3.00 are left out.",
		]);
		expect(explained.clears).toEqual([
			"Putting Ghoulflix on the Recurring list clears it.",
			"It stops being raised after Tue, Jan 12 if no new charge comes (a monthly run goes quiet after 40 days), and once the store's first charge is more than 60 days old.",
		]);
	});

	it("gives no day for the first-charge limit, which counts from the store's first charge of any amount", () => {
		// A price rise: $4.00 first, then $9.99 twice. The rule counts 60 days from the $4.00 charge (Dec 13), not from the first $9.99 one.
		const entries = [
			charge("2026-09-01", 900, "Some other store"),
			charge("2026-10-14", 400, "Ghoulflix"),
			charge("2026-11-03", 999, "Ghoulflix"),
			charge("2026-12-03", 999, "Ghoulflix"),
		];
		const flag = sent(newSubscriptionFlags(input({ entries }), FLAG_LIMITS).at(0));
		const [, limit] = explainFlag(flag).clears;
		expect(limit).toBe(
			"It stops being raised after Tue, Jan 12 if no new charge comes (a monthly run goes quiet after 40 days), and once the store's first charge is more than 60 days old.",
		);
		expect(limit).not.toContain("Jan 2");
		// The flag really does go once the first charge (Oct 14) is more than 60 days old: Dec 14, though the run began Nov 3.
		expect(newSubscriptionFlags(input({ entries, today: d("2026-12-13") }), FLAG_LIMITS)).toHaveLength(1);
		expect(newSubscriptionFlags(input({ entries, today: d("2026-12-14") }), FLAG_LIMITS)).toHaveLength(0);
	});

	it("explains a bill that hasn't shown up", () => {
		const flag = sent(
			missingBillFlags(
				input({
					recurring: [
						bill("moat", "Moat cleaning", 15500, {
							schedule: { unit: "month", every: 1, day: 24, start: d("2026-01-01"), shift: "none" },
						}),
					],
				}),
				FLAG_LIMITS,
			).at(0),
		);
		const explained = explainFlag(flag);
		expect(explained.ruleId).toBe("MR-243");
		expect(explained.compared).toEqual([
			"Moat cleaning (about $155.00) should have landed Tue, Nov 24, and it is 9 days late.",
			"The rule waits 5 days for the bank. Then it looks for a charge since 3 days before the due day that names the bill, is at a store with its name, or is within 15% of $155.00. It found none.",
		]);
		expect(explained.clears[0]).toBe(
			"A charge that names it, comes from a store with its name or is within 15% of $155.00 clears it.",
		);
		expect(explained.clears[1]).toBe(
			"It stops being raised after Sun, Dec 20, 26 days after the due day, and it goes if the item is ended on the Recurring page.",
		);
	});

	it("explains an envelope on pace, and the budget that would clear it", () => {
		const entries = [
			charge("2026-12-01", 9000, "Graveside Grocer", { parts: [{ envelopeId: "groceries", cents: 9000 }] }),
			charge("2026-12-02", 6000, "Graveside Grocer", { parts: [{ envelopeId: "groceries", cents: 6000 }] }),
		];
		const flag = sent(
			envelopePaceFlags(
				input({ entries, envelopes: [weekly("groceries", "Groceries", 22500)] }),
				FLAG_LIMITS,
			).at(0),
		);
		const explained = explainFlag(flag);
		expect(explained.ruleId).toBe("MR-244");
		expect(explained.compared).toEqual([
			"Groceries holds $225.00 for this period and has used $150.00 in 3 of 7 days.",
			"Carried on at that pace it ends near $350.00, which is $125.00 over what it holds.",
			"The rule flags a pace more than 10% over, after at least 3 days of the period, on an envelope of at least $20.00.",
		]);
		expect(explained.clears).toEqual([
			"It clears if the envelope held at least $318.19 for this period (it holds $225.00), for example when money is moved in.",
			"It is checked again each time the flags are read, so it goes by itself when the pace falls inside the margin, or when the period ends, 4 days from now.",
		]);
	});

	it("explains an envelope with more planned than is left", () => {
		const entries = [
			charge("2026-12-01", 9000, "Graveside Grocer", { parts: [{ envelopeId: "groceries", cents: 9000 }] }),
			charge("2026-12-05", 22000, "Raven Eats", {
				status: "planned",
				parts: [{ envelopeId: "groceries", cents: 22000 }],
			}),
		];
		const flag = sent(
			envelopePaceFlags(
				input({ entries, envelopes: [weekly("groceries", "Groceries", 30000)] }),
				FLAG_LIMITS,
			).at(0),
		);
		if (flag.facts.rule !== "envelope-pace") throw new Error("not a pace flag");
		expect(flag.facts.basis).toBe("planned");
		const explained = explainFlag(flag);
		expect(explained.compared).toEqual([
			"Groceries has $210.00 left, and $220.00 is already planned against it before the period ends.",
			"The planned charges are more than what is left, by $10.00.",
			"The rule flags an envelope when the charges already planned against it are more than what is left, on an envelope of at least $20.00.",
		]);
	});

	it("explains a canary flag without the token's start, and says how long it stays", () => {
		const flag = sent(
			canaryHitFlags(input({ canaryHits: [{ id: "1", date: d("2026-12-03"), prefix: "fak" }] })).at(0),
		);
		const explained = explainFlag(flag);
		expect(explained.ruleId).toBe("MR-246");
		expect(JSON.stringify(explained)).not.toContain("fak");
		expect(explained.compared[0]).toBe(
			"Bob stopped 1 model call on Thu, Dec 3 because it held a canary token. Nothing was sent to the model.",
		);
		expect(explained.clears[0]).toBe(
			"It stays raised for 30 days, until Sat, Jan 2, unless someone answers it. Another catch on the same day is a new flag.",
		);
		expect(CANARY_RAISED_DAYS).toBe(30);
	});

	it("says 'this store' when the name is private to someone else", () => {
		const entries = [
			...history("Hemlock", [3000, 3500, 4000, 3200]),
			charge("2026-12-02", 21000, "Hemlock", { privateBy: "morticia" }),
		];
		const raw = bigChargeFlags(input({ entries }), FLAG_LIMITS).at(0);
		const flag = sent(raw, "gomez");
		expect(flag.hidden).toBe(true);
		expect(JSON.stringify(explainFlag(flag))).not.toContain("Hemlock");
		expect(explainFlag(flag).compared[1]).toMatch(/^The usual at this store is /);
		// The caller may give a name of its own (Bob gives a cleaned one).
		expect(explainFlag(sent(raw, "morticia"), "Hemlock Co").compared[1]).toMatch(
			/^The usual at Hemlock Co is /,
		);
	});

	it("names every rule's money rule", () => {
		expect(FLAG_RULES.map((rule) => FLAG_RULE_IDS[rule])).toEqual([
			"MR-240",
			"MR-241",
			"MR-242",
			"MR-243",
			"MR-244",
			"MR-246",
			"MR-249",
			"MR-280",
			"MR-401",
			"MR-380",
			"MR-390",
			"MR-601",
			"MR-624",
			"MR-624",
		]);
	});

	it("explains a mark a person set by hand: no numbers were compared, and how to clear it", () => {
		const entry = charge(ago(3), 4000, "Graveside Grocer");
		const raw = lookLaterFlags(
			input({
				entries: [entry],
				marks: [
					{ id: "41", entryId: entry.id, markedBy: "morticia", markedByName: "Morticia", markedOn: TODAY },
				],
			}),
		).at(0);
		const explained = explainFlag(sent(raw));
		expect(explained).toMatchObject({ rule: "look-later", ruleId: "MR-249", severity: "medium" });
		expect(explained.compared).toEqual([
			"This flag was set by hand: a person marked this line to look at later on Thu, Dec 3. The line is from Mon, Nov 30.",
			"No rule compared any numbers. A mark never changes the line, its money, its envelope or its lock.",
		]);
		expect(explained.rated).toBe(
			'It is rated "Worth a look". A mark is always "Worth a look": a person chose to look again, it is not a warning about money.',
		);
		expect(explained.clears).toEqual([
			'Taking the mark off the line clears it. Answering "It\'s fine" hides it for good, and "Remind me in a week" hides it until it comes back.',
			"Marking the line again after taking the mark off is a new flag, raised even if the first was answered.",
		]);
	});

	it("explains a price that went up from the two charges and the rule's own limits", () => {
		const gazette = bill("gazette", "Gargoyle Gazette", 999, { kind: "subscription" });
		const paid = (days: number, cents: number) =>
			charge(ago(days), cents, "Gargoyle Gazette", {
				recurring: { itemId: "gazette", scheduled: ago(days) },
			});
		const raw = priceUpFlags(
			input({ entries: [paid(33, 999), paid(2, 1299)], recurring: [gazette] }),
			FLAG_LIMITS,
		).at(0);
		const explained = explainFlag(sent(raw));
		expect(explained).toMatchObject({ rule: "price-up", ruleId: "MR-280", severity: "medium" });
		expect(explained.compared).toEqual([
			"Gargoyle Gazette charged $12.99 on Tue, Dec 1, and $9.99 on Sat, Oct 31, the posted charge before it.",
			"That is $3.00 more, up 30%.",
			"The rule flags a Recurring subscription or fixed bill whose newest posted charge is at least $1.00 and at least 5% above the one before, from the last 14 days.",
		]);
		expect(explained.rated).toBe(
			'It is rated "Worth a look". A rise of $5.00 or more, or of 20% or more, is "Worth a look", and anything under that is "Just so you know".',
		);
		expect(explained.clears[0]).toBe(
			"A charge is only checked for 14 days, so this flag stops being raised after Tue, Dec 15.",
		);
		// The name withheld from someone it is private to reads "This item".
		const hidden = explainFlag(sent(raw), "");
		expect(hidden.compared[0]).toMatch(/^This item charged /);
	});
});

describe("paceClearsAtBudget (MR-261)", () => {
	const entries = [
		charge("2026-12-01", 9000, "Graveside Grocer", { parts: [{ envelopeId: "groceries", cents: 9000 }] }),
		charge("2026-12-02", 6000, "Graveside Grocer", { parts: [{ envelopeId: "groceries", cents: 6000 }] }),
	];
	const flagged = (cents: number): boolean =>
		envelopePaceFlags(input({ entries, envelopes: [weekly("groceries", "Groceries", cents)] }), FLAG_LIMITS)
			.length > 0;

	it("is the exact budget at which the pace stops being flagged: one cent under still is", () => {
		const need = paceClearsAtBudget(35000);
		expect(need).toBe(31819);
		expect(flagged(need - 1)).toBe(true);
		expect(flagged(need)).toBe(false);
	});

	it("follows the margin in the limits", () => {
		expect(
			paceClearsAtBudget(35000, {
				...FLAG_LIMITS,
				envelopePace: { ...FLAG_LIMITS.envelopePace, marginPercent: 0 },
			}),
		).toBe(35000);
	});
});
