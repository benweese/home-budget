import { describe, expect, it } from "vitest";
import {
	addDays,
	parseIsoDate,
	partnerAdd,
	partnerCheck,
	partnerHome,
	partnerMove,
	partnerSaveNote,
	MOVE_STALE,
	moveFormCheck,
	PICK_DAY_AHEAD_DAYS,
	PICK_DAY_BACK_DAYS,
	SMS_LINK_START,
	smsHref,
	smsLinkFor,
	type Envelope,
	type PartnerAddRequest,
	type PartnerCheckAnswer,
	type PartnerSnapshot,
	type SpendRequest,
} from "../src/index.ts";

const d = parseIsoDate;
// Thu Dec 3 2026, 10:00 in New York (UTC−5).
const now = new Date("2026-12-03T15:00:00Z");
const today = d("2026-12-03");

const weekly = (id: string, name: string, cents: number, extra: Partial<Envelope> = {}): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents }] },
	private: false,
	createdBy: "gomez",
	builtIn: true,
	...extra,
});
const custom = (id: string, name: string, start: string, end: string, cents: number): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "custom", start: d(start), end: d(end), cents },
	private: false,
	createdBy: "morticia",
	builtIn: false,
});

const base: PartnerSnapshot = {
	viewerId: "morticia",
	people: [
		{ id: "gomez", name: "Gomez", role: "admin", avatar: null },
		{ id: "morticia", name: "Morticia", role: "member", avatar: null },
	],
	timeZone: "America/New_York",
	cushionCents: 50_000,
	sanityCapCents: 500_000,
	freshness: { mode: "live", lastLiveOkAt: now.getTime() - 3_600_000, needsReauth: false },
	tagVocabulary: {
		envelopes: [
			{ tag: "groceries", envelopeId: "groceries" },
			{ tag: "shopping", envelopeId: "shopping" },
		],
		owners: [
			{ tag: "gomez", ownerId: "gomez" },
			{ tag: "morticia", ownerId: "morticia" },
			{ tag: "household", ownerId: "household" },
		],
	},
	ledger: {
		openingCents: 1_000_000,
		entries: [],
		recurring: [],
		moves: [],
		envelopes: [
			weekly("groceries", "Groceries", 22_500),
			weekly("shopping", "Shopping", 9_000),
			custom("gift", "Gift fund", "2026-12-01", "2026-12-31", 10_000),
			weekly("secret", "Surprise", 30_000, { private: true, builtIn: false }),
			weekly("old", "Old one", 5_000, { closedOn: d("2026-11-30"), builtIn: false }),
			custom("ski", "Ski trip", "2027-01-05", "2027-01-20", 50_000),
		],
	},
};

const check = (
	r: Partial<SpendRequest> & Pick<SpendRequest, "amountCents">,
	s = base,
): PartnerCheckAnswer => {
	const result = partnerCheck(s, { note: "shoes", date: "2026-12-03", ...r }, now);
	if (!result.ok) throw new Error(result.problems.join(" "));
	return result;
};
const problems = (
	r: Partial<SpendRequest> & Pick<SpendRequest, "amountCents">,
	s = base,
): readonly string[] => {
	const result = partnerCheck(s, { note: "shoes", date: "2026-12-03", ...r }, now);
	return result.ok ? [] : result.problems;
};
const withFresh = (freshness: PartnerSnapshot["freshness"]): PartnerSnapshot => ({ ...base, freshness });
const asAdmin: PartnerSnapshot = { ...base, viewerId: "gomez" };

describe("the snapshot", () => {
	it("needs a viewer who is in the household and an admin", () => {
		expect(() => partnerHome({ ...base, viewerId: "pugsley" }, now)).toThrow("no person pugsley");
		expect(() => partnerHome({ ...base, people: base.people.slice(1) }, now)).toThrow("no admin");
	});
});

/** A made-up number of `n` digits, built so no real-looking number is written out. */
const digits = (n: number): string => Array.from({ length: n }, (_, i) => String((i + 1) % 10)).join("");

describe("smsLinkFor and smsHref", () => {
	it("builds the start of an sms link from a number with punctuation", () => {
		const typed = `+${digits(1)} (${digits(3)}) ${digits(3)}-${digits(4)}`;
		expect(smsLinkFor(typed)).toBe(`sms:+${digits(1)}${digits(3)}${digits(3)}${digits(4)}?&body=`);
	});
	it("gives nothing without a usable number", () => {
		expect(smsLinkFor(undefined)).toBeUndefined();
		expect(smsLinkFor("")).toBeUndefined();
		expect(smsLinkFor(digits(6))).toBeUndefined();
		expect(smsLinkFor(digits(7))).toBe(`sms:${digits(7)}?&body=`);
		expect(smsLinkFor(`+${digits(15)}`)).toBe(`sms:+${digits(15)}?&body=`);
		expect(smsLinkFor(`+${digits(16)}`)).toBeUndefined();
		expect(smsLinkFor("call me")).toBeUndefined();
		// Letters mean it isn't just a number (an extension would run into the digits).
		expect(smsLinkFor(`${digits(3)}-${digits(3)}-${digits(4)} ext 12`)).toBeUndefined();
		expect(smsLinkFor(`${digits(10)}x`)).toBeUndefined();
	});
	it("makes starts that match the pattern the wire checks", () => {
		expect(SMS_LINK_START.test(smsLinkFor(digits(7)) ?? "")).toBe(true);
		expect(SMS_LINK_START.test(smsLinkFor(`+${digits(15)}`) ?? "")).toBe(true);
		expect(SMS_LINK_START.test("sms:?&body=")).toBe(false);
		expect(SMS_LINK_START.test(`sms:${digits(7)}?&body=hi`)).toBe(false);
		expect(SMS_LINK_START.test(`tel:${digits(7)}?&body=`)).toBe(false);
	});
	it("puts the encoded message on the end of the ready-made link", () => {
		const link = smsLinkFor(`+${digits(11)}`);
		expect(smsHref(link, "Can I spend $5?")).toBe(`sms:+${digits(11)}?&body=Can%20I%20spend%20%245%3F`);
		expect(smsHref(undefined, "hi")).toBeUndefined();
	});
	it("takes Text <admin>'s link from the snapshot's ready-made start and never from a number", () => {
		const withLink = { ...base, adminSmsLink: smsLinkFor(digits(10)) ?? "" };
		const home = partnerHome(withLink, now);
		expect(home.textAdmin?.smsHref).toBe(
			`sms:${digits(10)}?&body=${encodeURIComponent(home.textAdmin?.message ?? "")}`,
		);
		expect(JSON.stringify(withLink)).not.toContain("adminPhone");
	});
	it("leaves the link off Text <admin> when there's no number, but still gives the message", () => {
		expect(partnerHome(base, now).textAdmin).toEqual({
			label: "Text Gomez",
			message: "Hi Gomez, I have a question about the budget.",
		});
	});
});

describe("the next payday", () => {
	it("is a field as well as a line, when a payday is set up", () => {
		const s: PartnerSnapshot = {
			...base,
			ledger: {
				...base.ledger,
				recurring: [
					{
						id: "pay",
						name: "Paycheck",
						amountCents: 200_000,
						paycheck: "paycheck",
						schedule: { unit: "month", every: 1, day: 15, start: d("2026-01-01"), shift: "before" },
					},
				],
			},
		};
		const home = partnerHome(s, now);
		expect(home.nextPayday).toEqual({ date: "2026-12-15", cents: 200_000 });
		expect(home.paydayLine).toBe("Next payday: Tue, Dec 15 ($2,000.00)");
		expect(home.paydayParts).toEqual(["Next payday: Tue, Dec 15 (", { cents: 200_000 }, ")"]);
		expect(partnerHome(base, now).nextPayday).toBeUndefined();
	});
});

describe("today's balance", () => {
	const plain: PartnerSnapshot = {
		...base,
		ledger: { ...base.ledger, envelopes: [], openingCents: 100_000 },
	};
	const entry = (id: string, date: string, amountCents: number, status: "planned" | "posted") => ({
		id,
		date: d(date),
		amountCents,
		status,
		note: id,
		parts: [],
	});

	it("is the bank's balance with nothing else counted", () => {
		expect(partnerHome(plain, now).checkingCents).toBe(100_000);
	});

	it("takes off what hasn't posted today and what is past due, but not what the bank already has", () => {
		const s: PartnerSnapshot = {
			...plain,
			ledger: {
				...plain.ledger,
				entries: [
					entry("planned-today", "2026-12-03", -2_650, "planned"),
					entry("past-due", "2026-12-02", -1_000, "planned"),
					entry("already-posted", "2026-12-03", -9_999, "posted"),
					entry("tomorrow", "2026-12-04", -5_000, "planned"),
				],
			},
		};
		expect(partnerHome(s, now).checkingCents).toBe(100_000 - 2_650 - 1_000);
	});

	it("can be below zero, and is the same for the admin and the member", () => {
		const s: PartnerSnapshot = {
			...plain,
			ledger: { ...plain.ledger, entries: [entry("big", "2026-12-03", -120_000, "planned")] },
		};
		expect(partnerHome(s, now).checkingCents).toBe(-20_000);
		expect(partnerHome({ ...s, viewerId: "gomez" }, now).checkingCents).toBe(-20_000);
	});
});

describe("home cards", () => {
	it("hides closed envelopes, lists a custom one that hasn't started, and shows Private with amounts", () => {
		const home = partnerHome(base, now);
		expect(home.envelopes.cards.map((c) => c.name)).toEqual(["Groceries", "Shopping", "Private"]);
		expect(home.envelopes.more.map((c) => c.name)).toEqual(["Gift fund", "Ski trip"]);
		expect(home.envelopes.more.at(1)).toMatchObject({
			big: "$500.00 left",
			small: "of $500.00",
			periodStart: "2027-01-05",
		});
		expect(home.envelopes.cards.at(2)).toMatchObject({ private: true, big: "$300.00 left" });
		expect(JSON.stringify(home)).not.toContain("Surprise");
		expect(JSON.stringify(home)).not.toContain("Old one");
	});

	it("shows the creator their own private envelope by name", () => {
		const home = partnerHome({ ...base, viewerId: "gomez" }, now);
		expect(home.envelopes.cards.map((c) => c.name)).toEqual(["Groceries", "Shopping", "Surprise"]);
	});

	it("offers another person's private envelope on its card but not in the envelope dropdown", () => {
		const labels = (s: PartnerSnapshot) => partnerHome(s, now).envelopeOptions.map((o) => o.label);
		expect(labels(base)).toEqual(["No envelope", "Groceries", "Shopping", "Gift fund", "Ski trip"]);
		expect(partnerHome(base, now).envelopeOptions.map((o) => o.value)).not.toContain("secret");
		expect(labels(asAdmin)).toEqual([
			"No envelope",
			"Groceries",
			"Shopping",
			"Surprise",
			"Gift fund",
			"Ski trip",
		]);
	});

	it("says over, and not set up, in words", () => {
		const s: PartnerSnapshot = {
			...base,
			ledger: {
				...base.ledger,
				entries: [
					{
						id: "e1",
						date: today,
						amountCents: -30_000,
						status: "posted",
						note: "feast",
						parts: [{ envelopeId: "groceries", cents: 30_000 }],
					},
				],
				envelopes: [
					...base.ledger.envelopes,
					weekly("later", "Starts later", 1_000, {
						cadence: { kind: "weekly", amounts: [{ from: d("2027-01-05"), cents: 1_000 }] },
					}),
				],
			},
		};
		const cards = partnerHome(s, now).envelopes.cards;
		expect(cards.at(0)).toMatchObject({
			status: "over",
			overCents: 7_500,
			big: "−$75.00 left",
			small: "of $225.00",
			leftCents: 0,
		});
		const later = cards.find((c) => c.id === "later");
		expect(later).toMatchObject({
			status: "not set up",
			big: "Not set up",
			small: "Ask Gomez to set the weekly amount",
		});
		expect(later?.leftCents).toBeUndefined();
		expect(later?.ofCents).toBeUndefined();
	});

	it("has no card for a custom envelope whose dates are backwards", () => {
		const s: PartnerSnapshot = {
			...base,
			ledger: { ...base.ledger, envelopes: [custom("bad", "Backwards", "2026-12-20", "2026-12-10", 100)] },
		};
		const home = partnerHome(s, now);
		expect(home.envelopes.more).toEqual([]);
		expect(home.envelopeOptions).toEqual([{ value: "", label: "No envelope" }]);
		expect(problems({ amountCents: 100, envelopeId: "bad" }, s)).toEqual([
			"Backwards doesn't cover Thu, Dec 3.",
		]);
	});

	it("shows exactly-zero as left, not over, and a card with room carries no over amount", () => {
		const s: PartnerSnapshot = {
			...base,
			ledger: {
				...base.ledger,
				entries: [
					{
						id: "e1",
						date: today,
						amountCents: -22_500,
						status: "posted",
						note: "feast",
						parts: [{ envelopeId: "groceries", cents: 22_500 }],
					},
				],
			},
		};
		const cards = partnerHome(s, now).envelopes.cards;
		expect(cards.at(0)).toMatchObject({ status: "left", big: "$0.00 left", leftCents: 0 });
		expect(cards.at(0)?.overCents).toBeUndefined();
		expect(cards.at(1)?.overCents).toBeUndefined();
		expect(cards.at(1)).toMatchObject({ status: "left", leftCents: 9_000 });
	});

	it("says Not updated yet when numbers are stale and no run ever worked", () => {
		const home = partnerHome(withFresh({ mode: "live", needsReauth: false }), now);
		expect(home.freshness).toEqual({
			stale: true,
			reasons: ["no live reconcile yet"],
			asOfText: "Not updated yet",
		});
		expect(home.envelopes.cards.every((c) => c.dimmed)).toBe(true);
	});

	it("says As of the last good pull's day when there's no live run", () => {
		const home = partnerHome(
			withFresh({ mode: "dry-run", needsReauth: false, lastGoodPullAt: now.getTime() - 30 * 3_600_000 }),
			now,
		);
		expect(home.freshness.asOfText).toBe("As of Wed, Dec 2");
	});

	it("has limits for Pick a day and the note", () => {
		const home = partnerHome(base, now);
		expect(home.pickDay).toEqual({
			min: addDays(today, -PICK_DAY_BACK_DAYS),
			max: addDays(today, PICK_DAY_AHEAD_DAYS),
		});
		expect(PICK_DAY_BACK_DAYS).toBe(28);
		expect(PICK_DAY_AHEAD_DAYS).toBe(120);
		expect(home.noteMaxLength).toBe(100);
	});
});

describe("the Open total on the envelope cards (MR-054)", () => {
	const spendFrom = (envelopeId: string, cents: number, date = today) => ({
		id: `spend-${envelopeId}-${date}`,
		date,
		amountCents: -cents,
		status: "posted" as const,
		note: "sample spend",
		parts: [{ envelopeId, cents }],
	});
	const withLedger = (ledger: Partial<PartnerSnapshot["ledger"]>): PartnerSnapshot => ({
		...base,
		ledger: { ...base.ledger, ...ledger },
	});
	const shown = (s: PartnerSnapshot) => {
		const { cards, more } = partnerHome(s, now).envelopes;
		return [...cards, ...more].reduce((sum, c) => sum + (c.leftCents ?? 0), 0);
	};

	it("adds up what every open envelope still holds back, in cents and in words", () => {
		// Groceries $225.00 + Shopping $90.00 + the private one $300.00 + Gift fund $100.00 + Ski trip $500.00 (a custom
		// envelope that has not started holds its full amount). The closed envelope holds nothing.
		const { envelopes } = partnerHome(base, now);
		expect(envelopes.openCents).toBe(121_500);
		expect(envelopes.openText).toBe("$1,215.00");
	});

	it("is the same for both people, and is exactly what the cards show (a private envelope reads Private, with its amount)", () => {
		for (const viewerId of ["morticia", "gomez"]) {
			const s: PartnerSnapshot = { ...base, viewerId };
			expect(partnerHome(s, now).envelopes.openCents).toBe(shown(s));
		}
		expect(partnerHome(base, now).envelopes.cards.map((c) => c.name)).toContain("Private");
		expect(JSON.stringify(partnerHome(base, now).envelopes)).not.toContain("Surprise");
	});

	it("goes down as money is spent, and an over-spent envelope holds back $0.00, never less", () => {
		const s = withLedger({ entries: [spendFrom("groceries", 10_000), spendFrom("shopping", 12_000)] });
		// Groceries $125.00 left; Shopping is $30.00 over and holds nothing.
		expect(partnerHome(s, now).envelopes.openCents).toBe(121_500 - 10_000 - 9_000);
		expect(partnerHome(s, now).envelopes.openText).toBe("$1,025.00");
		expect(partnerHome(s, now).envelopes.openCents).toBe(shown(s));
	});

	it("does not change when money moves between envelopes", () => {
		const s = withLedger({
			moves: [
				{
					periodStart: d("2026-12-01"),
					from: "shopping",
					to: "groceries",
					cents: 4_000,
					by: "morticia",
					madeOn: today,
				},
			],
		});
		expect(partnerHome(s, now).envelopes.openCents).toBe(121_500);
	});

	it("a custom envelope that has not started adds its full amount", () => {
		const only = withLedger({
			envelopes: [
				weekly("groceries", "Groceries", 22_500),
				custom("ski", "Ski trip", "2027-01-05", "2027-01-20", 50_000),
			],
		});
		const { envelopes } = partnerHome(only, now);
		expect(envelopes.openCents).toBe(22_500 + 50_000);
		// Its card says the full amount is left, so here the total is still the sum of the cards' left.
		expect(shown(only)).toBe(22_500 + 50_000);
	});

	it("a move naming a custom envelope that has not started is refused, so it changes nothing; a move between weekly ones only shifts what each has left", () => {
		const envelopes = [
			weekly("groceries", "Groceries", 22_500),
			weekly("shopping", "Shopping", 9_000),
			custom("ski", "Ski trip", "2027-01-05", "2027-01-20", 50_000),
		];
		const move = (to: string) => ({
			periodStart: d("2026-12-01"),
			from: "groceries",
			to,
			cents: 4_000,
			by: "morticia",
			madeOn: today,
		});
		const intoCustom = withLedger({ envelopes, moves: [move("ski")] });
		expect(partnerHome(intoCustom, now).envelopes.openCents).toBe(22_500 + 9_000 + 50_000);
		expect(shown(intoCustom)).toBe(22_500 + 9_000 + 50_000);
		const betweenWeekly = withLedger({ envelopes, moves: [move("shopping")] });
		expect(partnerHome(betweenWeekly, now).envelopes.openCents).toBe(22_500 + 9_000 + 50_000);
		expect(shown(betweenWeekly)).toBe(22_500 + 9_000 + 50_000);
	});

	it("counts only this week's envelopes: last week's leftover, still held by the forecast until Wednesday, is not in it", () => {
		// Tue Dec 8 is the first day of the next week; last week's Groceries had all $225.00 left and the forecast still holds it.
		const tuesday = new Date("2026-12-08T15:00:00Z");
		const home = partnerHome(base, tuesday);
		expect(home.envelopes.openCents).toBe(121_500);
	});

	it("is $0.00 when there are no envelopes, or none has an amount", () => {
		const none = withLedger({ envelopes: [] });
		expect(partnerHome(none, now).envelopes).toMatchObject({ openCents: 0, openText: "$0.00" });
		const unset = withLedger({
			envelopes: [
				weekly("later", "Starts later", 1_000, {
					cadence: { kind: "weekly", amounts: [{ from: d("2027-01-05"), cents: 1_000 }] },
				}),
			],
		});
		expect(partnerHome(unset, now).envelopes.openCents).toBe(0);
	});

	it("leaves out an envelope that has closed, and one whose dates are backwards", () => {
		const s = withLedger({
			envelopes: [
				weekly("groceries", "Groceries", 22_500),
				weekly("old", "Old one", 5_000, { closedOn: d("2026-11-30"), builtIn: false }),
				custom("bad", "Backwards", "2026-12-20", "2026-12-10", 100),
			],
		});
		expect(partnerHome(s, now).envelopes.openCents).toBe(22_500);
	});
});

describe("what can be checked", () => {
	it("needs an amount in whole cents, more than zero, under the app's limit", () => {
		const amount = "Enter an amount greater than zero, like 12.50.";
		expect(problems({ amountCents: 0 })).toEqual([amount]);
		expect(problems({ amountCents: 1 })).toEqual([]);
		expect(problems({ amountCents: -5 })).toEqual([amount]);
		expect(problems({ amountCents: 12.5 })).toEqual([amount]);
		expect(problems({ amountCents: 499_999 })).toEqual([]);
		expect(problems({ amountCents: 500_000 })).toEqual([
			"That's $5,000.00, more than the $5,000.00 limit for the app. Ask Gomez to add it.",
		]);
	});

	it("has no limit unless the snapshot sets one", () => {
		const { sanityCapCents: _cap, ...open } = base;
		expect(_cap).toBe(500_000);
		expect(problems({ amountCents: 99_999_999 }, open)).toEqual([]);
	});

	it("needs a real day within Pick a day", () => {
		expect(problems({ amountCents: 100, date: "nope" })).toEqual(["Pick a valid day."]);
		expect(problems({ amountCents: 100, date: "2026-02-30" })).toEqual(["Pick a valid day."]);
		expect(problems({ amountCents: 100, date: "2026-11-05" })).toEqual([]);
		expect(problems({ amountCents: 100, date: "2026-11-04" })).toEqual([
			"That day is too far back to add here.",
		]);
		expect(problems({ amountCents: 100, date: "2027-04-02" })).toEqual([]);
		expect(problems({ amountCents: 100, date: "2027-04-03" })).toEqual(["That day is too far ahead."]);
	});

	it("keeps the note to 100 characters after tidying spaces", () => {
		expect(problems({ amountCents: 100, note: "x".repeat(100) })).toEqual([]);
		expect(problems({ amountCents: 100, note: `  ${"x".repeat(100)}   ` })).toEqual([]);
		expect(problems({ amountCents: 100, note: "x".repeat(101) })).toEqual([
			"Keep the note under 100 characters.",
		]);
	});

	it("lists every problem at once", () => {
		expect(problems({ amountCents: 0, date: "x", note: "y".repeat(101), envelopeId: "nope" }).length).toBe(4);
	});

	it("only takes an open envelope, a custom one only on its own days", () => {
		const pick = "Pick one of the envelopes, or No envelope.";
		expect(problems({ amountCents: 100, envelopeId: "nope" })).toEqual([pick]);
		expect(problems({ amountCents: 100, envelopeId: "old" })).toEqual([pick]);
		expect(problems({ amountCents: 100, envelopeId: "" })).toEqual([]);
		expect(problems({ amountCents: 100, envelopeId: "gift", date: "2026-12-01" })).toEqual([]);
		expect(problems({ amountCents: 100, envelopeId: "gift", date: "2026-12-31" })).toEqual([]);
		expect(problems({ amountCents: 100, envelopeId: "gift", date: "2026-11-30" })).toEqual([
			"Gift fund doesn't cover Mon, Nov 30.",
		]);
		expect(problems({ amountCents: 100, envelopeId: "gift", date: "2027-01-01" })).toEqual([
			"Gift fund doesn't cover Fri, Jan 1.",
		]);
		expect(problems({ amountCents: 100, envelopeId: "secret" })).toEqual([
			"Pick one of the envelopes, or No envelope.",
		]);
		expect(problems({ amountCents: 100, envelopeId: "secret" }, asAdmin)).toEqual([]);
		// A problem with the day alone isn't doubled by the envelope check.
		expect(problems({ amountCents: 100, envelopeId: "gift", date: "bad" })).toEqual(["Pick a valid day."]);
	});
});

describe("the check with an envelope", () => {
	it("is Yes with the envelope covering it all, never checking cash flow for it", () => {
		const a = check({ amountCents: 22_500, envelopeId: "groceries" });
		expect(a.answer).toBe("yes");
		expect(a.reason).toBe("Groceries: $0.00 left after this.");
		expect(a.envelope).toMatchObject({ status: "ok", afterCents: 0, name: "Groceries" });
	});

	it("says it's over for a custom envelope, with no pull", () => {
		const a = check({ amountCents: 12_000, envelopeId: "gift" });
		expect(a.answer).toBe("yes");
		expect(a.pulls).toEqual([]);
		expect(a.reason).toContain("It's $20.00 more than Gift fund has left; the budget can cover the extra.");
	});

	it("logs a custom envelope that has ended", () => {
		const s: PartnerSnapshot = {
			...base,
			ledger: {
				...base.ledger,
				envelopes: [custom("gift", "Gift fund", "2026-11-01", "2026-11-20", 10_000)],
			},
		};
		const a = check({ amountCents: 1_000, envelopeId: "gift", date: "2026-11-10" }, s);
		expect(a.envelope).toMatchObject({ status: "log", when: "past" });
		expect(a.reason).toContain("It goes in Gift fund.");
	});

	it("carries on with an envelope that has no amount in force", () => {
		const s: PartnerSnapshot = {
			...base,
			ledger: {
				...base.ledger,
				envelopes: [
					weekly("x", "Unset", 1, {
						cadence: { kind: "weekly", amounts: [{ from: d("2027-01-05"), cents: 1 }] },
					}),
				],
			},
		};
		const a = check({ amountCents: 1_000, envelopeId: "x" }, s);
		expect(a.envelope).toMatchObject({ status: "unset" });
		expect(a.answer).toBe("yes");
		expect(a.reason).toBe("Lowest it gets is $9,990.00 on Thu, Dec 3, checked through Tue, Dec 15.");
	});

	it("never offers another person's private envelope as a pull source", () => {
		const a = check({ amountCents: 30_000, envelopeId: "groceries" });
		expect(a.answer).toBe("pull");
		expect(a.pulls.map((p) => p.fromEnvelopeId)).toEqual(["shopping"]);
		// Its owner can pull from it, and sees its name.
		const own = check({ amountCents: 30_000, envelopeId: "groceries" }, asAdmin);
		expect(own.pulls.map((p) => [p.fromEnvelopeId, p.fromName])).toEqual([
			["secret", "Surprise"],
			["shopping", "Shopping"],
		]);
	});

	it("refuses another person's private envelope as if it weren't there", () => {
		const unknown = ["Pick one of the envelopes, or No envelope."];
		const request = { note: "shoes", date: "2026-12-03", amountCents: 1_000, envelopeId: "secret" };
		expect(partnerCheck(base, request, now)).toEqual({ ok: false, problems: unknown });
		expect(partnerAdd(base, request, now)).toEqual({ kind: "problem", problems: unknown });
		// The card still shows, as Private, with its amount.
		expect(partnerHome(base, now).envelopes.cards.map((c) => c.name)).toContain("Private");
	});

	it("lets its creator pick it, by name", () => {
		const a = check({ amountCents: 1_000, envelopeId: "secret" }, asAdmin);
		expect(a.reason).toBe("Surprise: $290.00 left after this.");
	});

	it("leaves the empty quotes out of the summary when there is no note yet (Add it is blocked until there is)", () => {
		const a = check({ amountCents: 500, note: "", envelopeId: "shopping" });
		expect(a.add?.summary).toBe("Add $5.00 on Thu, Dec 3 to Shopping.");
		expect(a.addProblems).toEqual(["Add a short note first, so you know what it was."]);
	});
});

describe("tags in the note", () => {
	it("takes the envelope from a typed tag when none is picked, without checking it", () => {
		const a = check({ amountCents: 1_000, note: "milk #groceries" });
		expect(a.add?.entry.parts).toEqual([{ envelopeId: "groceries", cents: 1_000 }]);
		expect(a.add?.entry.envelopeId).toBeUndefined();
		expect(a.envelope).toBeUndefined();
	});

	it("takes a split from the tags", () => {
		const a = check({ amountCents: 1_000, note: "x #groceries:6 #shopping" });
		expect(a.add?.entry.parts).toEqual([
			{ envelopeId: "groceries", cents: 600 },
			{ envelopeId: "shopping", cents: 400 },
		]);
	});

	it("takes #none as no envelope", () => {
		expect(check({ amountCents: 1_000, note: "x #none" }).add?.entry.parts).toEqual([]);
	});

	it("is fine when the tag and the picked envelope agree", () => {
		const a = check({ amountCents: 1_000, note: "milk #groceries", envelopeId: "groceries" });
		expect(a.addProblems).toEqual([]);
		expect(a.add?.entry.parts).toEqual([{ envelopeId: "groceries", cents: 1_000 }]);
	});

	it("blocks Add it when the tag and the picked envelope disagree, or the tags don't add up", () => {
		const mismatch = "The note's #tag and the envelope you picked don't match. Use just one.";
		expect(check({ amountCents: 1_000, note: "x #shopping", envelopeId: "groceries" }).addProblems).toEqual([
			mismatch,
		]);
		expect(check({ amountCents: 1_000, note: "x #none", envelopeId: "groceries" }).addProblems).toEqual([
			mismatch,
		]);
		expect(check({ amountCents: 1_000, note: "x #groceries:5 #shopping:4" }).addProblems).toEqual([
			"The note's tags: the parts add up to $9.00 but the entry is $10.00.",
		]);
		// The check itself still answers.
		expect(check({ amountCents: 1_000, note: "x #groceries:5 #shopping:4" }).answer).toBe("yes");
	});

	it("warns about a look-alike tag without blocking", () => {
		const a = check({ amountCents: 1_000, note: "milk #grocries" });
		expect(a.warnings).toEqual(["#grocries looks like #groceries. Did you mean that?"]);
		expect(a.addProblems).toEqual([]);
		expect(a.add?.entry.parts).toEqual([]);
	});

	it("sets the owner from an owner tag, else the creator", () => {
		expect(check({ amountCents: 1_000, note: "gift #household" }).add?.entry).toMatchObject({
			ownerId: "household",
			createdBy: "morticia",
		});
		expect(check({ amountCents: 1_000 }).add?.entry.ownerId).toBe("morticia");
		expect(check({ amountCents: 1_000, note: "x #gomez #household" }).addProblems).toEqual([
			"The note's tags: two owners in one note: keep one.",
		]);
		expect(check({ amountCents: 1_000, note: "x #gomez:5" }).addProblems).toEqual([
			"The note's tags: #gomez:5: an owner tag can't take an amount.",
		]);
	});
});

describe("when the admin uses Partner's page", () => {
	it("has no one to text, but answers the same", () => {
		const a = check(
			{ amountCents: 1_000 },
			{ ...withFresh({ mode: "off", needsReauth: false }), viewerId: "gomez" },
		);
		expect(a).toMatchObject({ answer: "ask", stale: true });
		expect(a.textAdmin).toBeUndefined();
		const ask = check({ amountCents: 1_000, date: "2027-02-20" }, asAdmin);
		expect(ask.answer).toBe("unknown");
		expect(ask.textAdmin).toBeUndefined();
		expect(ask.add?.entry.ownerId).toBe("gomez");
	});
});

describe("Add it", () => {
	const add = (r: Partial<PartnerAddRequest> & Pick<PartnerAddRequest, "amountCents">, s = base) =>
		partnerAdd(s, { note: "shoes", date: "2026-12-03", ...r }, now);

	it("writes the same entry the check promised", () => {
		const a = check({ amountCents: 1_000, envelopeId: "shopping" });
		const r = add({ amountCents: 1_000, envelopeId: "shopping" });
		expect(r.kind === "write" && r.plan).toEqual(a.add);
		expect(r.kind === "write" && r.message).toBe('Added $10.00 for "shoes" on Thu, Dec 3 to Shopping.');
	});

	it("refuses what can't be checked, in the check's words", () => {
		expect(add({ amountCents: 0 })).toEqual({
			kind: "problem",
			problems: ["Enter an amount greater than zero, like 12.50."],
		});
	});

	it("refuses a note whose tags don't work", () => {
		expect(add({ amountCents: 1_000, note: "x #groceries #shopping:3000" }).kind).toBe("problem");
	});

	it("shows the new answer when an accepted pull's envelope turned out to be a custom one", () => {
		const r = add({
			amountCents: 12_000,
			envelopeId: "gift",
			pull: { fromEnvelopeId: "shopping", cents: 2_000 },
		});
		expect(r.kind).toBe("changed");
	});
});

describe("saving a note", () => {
	const pay = (
		note: string,
		extra: Partial<PartnerSnapshot["ledger"]["entries"][number]> = {},
	): PartnerSnapshot => ({
		...base,
		ledger: {
			...base.ledger,
			entries: [
				{ id: "p1", date: d("2026-12-01"), amountCents: -2_000, status: "posted", note, parts: [], ...extra },
			],
		},
	});
	const save = (s: PartnerSnapshot, text: string) =>
		partnerSaveNote(s, { entryId: "p1", amountCents: -2_000, text }, now);

	it("saves what it was for", () => {
		expect(save(pay("Venmo"), "tutor")).toMatchObject({ kind: "saved", note: "Venmo - tutor" });
	});
	it("asks for a reason, and a real one", () => {
		expect(save(pay("Venmo"), " ")).toEqual({ kind: "problem", problems: ["Type what it was for."] });
		expect(save(pay("Venmo"), "payment")).toEqual({
			kind: "problem",
			problems: ["Say what it was for, in a few words."],
		});
	});
	it("saves a note on a payment the bank has already posted", () => {
		const r = save(pay("Venmo", { status: "posted" }), "swim lessons");
		expect(r).toEqual({
			kind: "saved",
			entryId: "p1",
			note: "Venmo - swim lessons",
			message: "Saved: Venmo - swim lessons",
		});
	});
	it("refuses tags that don't work out", () => {
		expect(save(pay("Venmo"), "x #gomez #morticia")).toEqual({
			kind: "problem",
			problems: ["The note's tags: two owners in one note: keep one."],
		});
	});
});

describe("Venmo notes are Partner's job", () => {
	const venmo: PartnerSnapshot["ledger"]["entries"][number] = {
		id: "p1",
		date: d("2026-12-01"),
		amountCents: -2_000,
		status: "posted",
		note: "Venmo",
		parts: [],
	};
	const withVenmo = (s: PartnerSnapshot): PartnerSnapshot => ({
		...s,
		ledger: { ...s.ledger, entries: [venmo] },
	});

	it("lists them for the member and not for the admin", () => {
		expect(partnerHome(withVenmo(base), now).needsNote.map((r) => r.entryId)).toEqual(["p1"]);
		expect(partnerHome(withVenmo(asAdmin), now).needsNote).toEqual([]);
	});

	it("refuses the admin's save, naming who adds them, and writes nothing", () => {
		const r = partnerSaveNote(withVenmo(asAdmin), { entryId: "p1", amountCents: -2_000, text: "tutor" }, now);
		expect(r).toEqual({ kind: "problem", problems: ["Venmo notes are added by Morticia."] });
	});

	it("says it plainly when the household has no member", () => {
		const alone: PartnerSnapshot = {
			...withVenmo(asAdmin),
			people: [{ id: "gomez", name: "Gomez", role: "admin", avatar: null }],
		};
		expect(partnerSaveNote(alone, { entryId: "p1", amountCents: -2_000, text: "tutor" }, now)).toEqual({
			kind: "problem",
			problems: ["Venmo notes are added by the household's member."],
		});
	});
});

describe("moving money", () => {
	const move = (from: string, to: string, cents: number, s = base) =>
		partnerMove(s, { fromEnvelopeId: from, toEnvelopeId: to, cents }, now);

	it("writes a move for this week, by the person who made it", () => {
		expect(move("shopping", "groceries", 9_000)).toEqual({
			kind: "write",
			move: {
				periodStart: "2026-12-01",
				from: "shopping",
				to: "groceries",
				cents: 9_000,
				by: "morticia",
				madeOn: "2026-12-03",
			},
			message: "Moved $90.00 from Shopping to Groceries.",
		});
	});
	it("needs two envelopes she can use", () => {
		const two = { kind: "problem", problems: ["Pick two of the envelopes."] };
		expect(move("nope", "groceries", 100)).toEqual(two);
		expect(move("groceries", "nope", 100)).toEqual(two);
		expect(move("secret", "groceries", 100)).toEqual(two);
		expect(move("groceries", "secret", 100)).toEqual(two);
		expect(move("old", "groceries", 100)).toEqual(two);
	});
	it("follows the envelope rules for a move", () => {
		expect(move("groceries", "groceries", 100)).toEqual({
			kind: "problem",
			problems: ["From and to are the same envelope."],
		});
		expect(move("groceries", "shopping", 0)).toEqual({
			kind: "problem",
			problems: ["The amount must be more than $0."],
		});
		expect(move("groceries", "gift", 100)).toEqual({
			kind: "problem",
			problems: ["Gift fund isn't a weekly envelope."],
		});
	});
	it("needs the source to have it left", () => {
		expect(move("shopping", "groceries", 9_001)).toEqual({
			kind: "problem",
			problems: ["Shopping doesn't have that much left."],
		});
	});
});

describe("the move form's data", () => {
	const form = (s = base) => partnerHome(s, now).moveForm;
	it("offers the open weekly envelopes she may use, with what each has left, and this week", () => {
		expect(form()).toEqual({
			options: [
				{ value: "groceries", label: "Groceries", leftText: "$225.00 left", leftCents: 22_500 },
				{ value: "shopping", label: "Shopping", leftText: "$90.00 left", leftCents: 9_000 },
			],
			week: { start: "2026-12-01", end: "2026-12-07" },
		});
	});
	it("leaves out custom, closed and another person's private envelopes, but keeps her own", () => {
		const ids = form().options.map((o) => o.value);
		expect(ids).not.toContain("gift");
		expect(ids).not.toContain("old");
		expect(ids).not.toContain("secret");
		const own = form({ ...asAdmin, viewerId: "gomez" }).options.map((o) => o.value);
		expect(own).toContain("secret");
		expect(own).not.toContain("gift");
	});
	it("says what an over-spent or unset envelope has", () => {
		const over: PartnerSnapshot = {
			...base,
			ledger: {
				...base.ledger,
				entries: [
					{
						id: "e1",
						date: today,
						amountCents: -10_000,
						note: "shoes #shopping",
						status: "posted",
						parts: [{ envelopeId: "shopping", cents: 10_000 }],
					},
				],
				envelopes: [
					...base.ledger.envelopes,
					weekly("blank", "Unset", 0, { cadence: { kind: "weekly", amounts: [] } }),
				],
			},
		};
		const options = form(over).options;
		expect(options.find((o) => o.value === "shopping")).toEqual({
			value: "shopping",
			label: "Shopping",
			leftText: "−$10.00 left",
			leftCents: 0,
		});
		expect(options.find((o) => o.value === "blank")).toEqual({
			value: "blank",
			label: "Unset",
			leftText: "Not set up",
		});
	});
});

describe("checking the move form", () => {
	const home = partnerHome(base, now);
	const input = (over: Partial<{ fromId: string; toId: string; amountText: string }> = {}) => ({
		fromId: "shopping",
		toId: "groceries",
		amountText: "20",
		...over,
	});
	const failed = (r: ReturnType<typeof moveFormCheck>) => {
		if (r.ok) throw new Error("expected a problem");
		return r;
	};

	it("passes a good form as the request to send, and partnerMove writes it", () => {
		const r = moveFormCheck(home, input({ amountText: "$20.50" }));
		expect(r).toEqual({
			ok: true,
			request: { fromEnvelopeId: "shopping", toEnvelopeId: "groceries", cents: 2_050 },
		});
		if (r.ok) expect(partnerMove(base, r.request, now).kind).toBe("write");
	});
	it("takes all of what is left, and not a cent more", () => {
		expect(moveFormCheck(home, input({ amountText: "90.00" })).ok).toBe(true);
		const over = failed(moveFormCheck(home, input({ amountText: "90.01" })));
		expect(over.errors).toEqual({ amount: "Shopping only has $90.00 left." });
		expect(
			partnerMove(base, { fromEnvelopeId: "shopping", toEnvelopeId: "groceries", cents: 9_001 }, now),
		).toMatchObject({
			kind: "problem",
		});
	});
	it("asks for each envelope that isn't picked, From first", () => {
		const r = failed(moveFormCheck(home, input({ fromId: "", toId: "" })));
		expect(r.errors).toEqual({
			from: "Pick the envelope to take it from.",
			to: "Pick the envelope to put it in.",
		});
		expect(r.first).toBe("from");
		expect(failed(moveFormCheck(home, input({ toId: "" }))).first).toBe("to");
	});
	it("doesn't offer what isn't offered: another person's private, a custom or a closed envelope", () => {
		for (const id of ["secret", "gift", "old", "nope"]) {
			expect(failed(moveFormCheck(home, input({ fromId: id }))).errors.from).toBe(
				"Pick the envelope to take it from.",
			);
			expect(failed(moveFormCheck(home, input({ toId: id }))).errors.to).toBe(
				"Pick the envelope to put it in.",
			);
		}
	});
	it("refuses the same envelope twice, on To", () => {
		const r = failed(moveFormCheck(home, input({ toId: "shopping" })));
		expect(r.errors).toEqual({ to: "Pick a different envelope to put it in." });
		expect(r.first).toBe("to");
	});
	it("refuses an amount that can't be read, is zero, or is negative", () => {
		for (const amountText of ["", "abc", "1.234", "-5", "1,2,3.0.0"]) {
			expect(failed(moveFormCheck(home, input({ amountText }))).errors.amount).toBe(
				"Enter an amount in dollars and cents, like 12.50.",
			);
		}
		for (const amountText of ["0", "0.00", "$0"]) {
			expect(failed(moveFormCheck(home, input({ amountText }))).errors.amount).toBe(
				"Enter an amount more than $0.",
			);
		}
		expect(failed(moveFormCheck(home, input({ amountText: "9".repeat(17) }))).errors.amount).toBe(
			"That amount is too big.",
		);
	});
	it("puts the first problem in the order the form shows them", () => {
		const r = failed(moveFormCheck(home, input({ toId: "shopping", amountText: "x" })));
		expect(r.first).toBe("to");
		expect(Object.keys(r.errors)).toEqual(["to", "amount"]);
		expect(failed(moveFormCheck(home, input({ amountText: "x" }))).first).toBe("amount");
	});
	it("says when From has nothing left, or no amount set", () => {
		const spent: PartnerSnapshot = {
			...base,
			ledger: {
				...base.ledger,
				entries: [
					{
						id: "e1",
						date: today,
						amountCents: -9_000,
						note: "shoes #shopping",
						status: "posted",
						parts: [{ envelopeId: "shopping", cents: 9_000 }],
					},
				],
				envelopes: [
					...base.ledger.envelopes,
					weekly("blank", "Unset", 0, { cadence: { kind: "weekly", amounts: [] } }),
				],
			},
		};
		const h = partnerHome(spent, now);
		expect(failed(moveFormCheck(h, input({ amountText: "1" }))).errors.amount).toBe(
			"Shopping has nothing left this week.",
		);
		expect(failed(moveFormCheck(h, input({ fromId: "blank", amountText: "1" }))).errors.amount).toBe(
			"Unset has no amount set for this week.",
		);
		// What it can't take is still the other side's to say: Unset can receive.
		expect(moveFormCheck(h, input({ fromId: "groceries", toId: "blank", amountText: "1" })).ok).toBe(true);
	});
	it("doesn't say 'not enough' about an envelope that isn't picked", () => {
		expect(failed(moveFormCheck(home, input({ fromId: "", amountText: "99999" }))).errors).toEqual({
			from: "Pick the envelope to take it from.",
		});
	});
	it("refuses on stale numbers, with or without a field problem", () => {
		const stale = partnerHome(
			withFresh({ mode: "off", lastLiveOkAt: now.getTime(), needsReauth: false }),
			now,
		);
		expect(stale.freshness.stale).toBe(true);
		expect(moveFormCheck(stale, input())).toEqual({ ok: false, errors: {}, notice: MOVE_STALE });
		const both = failed(moveFormCheck(stale, input({ amountText: "" })));
		expect(both.notice).toBe(MOVE_STALE);
		expect(both.first).toBe("amount");
		expect(
			partnerMove(
				withFresh({ mode: "off", lastLiveOkAt: now.getTime(), needsReauth: false }),
				{ fromEnvelopeId: "shopping", toEnvelopeId: "groceries", cents: 100 },
				now,
			),
		).toEqual({ kind: "problem", problems: [MOVE_STALE] });
	});
	it("agrees with partnerMove on whether, and why, a move is refused, across snapshots, viewers and clocks", () => {
		// Clocks: an ordinary Thursday, the last evening of an envelope week (Mon) and the first minutes of the next (Tue).
		const clocks = [
			{ now, day: "2026-12-03", yesterday: "2026-12-02" },
			{ now: new Date("2026-12-08T04:30:00Z"), day: "2026-12-07", yesterday: "2026-12-06" },
			{ now: new Date("2026-12-08T05:30:00Z"), day: "2026-12-08", yesterday: "2026-12-07" },
		];
		const spend = (id: string, day: string, cents: number, envelopeId: string) => ({
			id,
			date: d(day),
			amountCents: cents,
			status: "posted" as const,
			note: `${id} #${envelopeId}`,
			parts: [{ envelopeId, cents: Math.abs(cents) }],
		});
		type Variant = (day: string, yesterday: string, tomorrow: string) => Partial<PartnerSnapshot["ledger"]>;
		const variants: Record<string, Variant> = {
			plain: () => ({}),
			"over-spent": (day) => ({ entries: [spend("e1", day, -10_000, "shopping")] }),
			"refund and planned": (day, _y, tomorrow) => ({
				entries: [
					{ ...spend("e2", day, 4_000, "shopping"), status: "posted" as const },
					{ ...spend("e3", tomorrow, -8_000, "shopping"), status: "planned" as const },
				],
			}),
			"unset envelope": () => ({
				envelopes: [
					...base.ledger.envelopes,
					weekly("blank", "Unset", 0, { cadence: { kind: "weekly", amounts: [] } }),
				],
			}),
			"moves, this week and last": (day, yesterday) => ({
				moves: [
					{
						periodStart: d(day),
						from: "groceries",
						to: "shopping",
						cents: 3_000,
						by: "gomez",
						madeOn: d(day),
					},
					{
						periodStart: d("2026-11-24"),
						from: "shopping",
						to: "groceries",
						cents: 8_000,
						by: "gomez",
						madeOn: d(yesterday),
					},
				],
			}),
			"closed today": (day) => ({
				envelopes: [
					...base.ledger.envelopes,
					weekly("closing", "Closing", 5_000, { closedOn: d(day), builtIn: false }),
				],
			}),
			"closes tomorrow": (_d, _y, tomorrow) => ({
				envelopes: [
					...base.ledger.envelopes,
					weekly("closing", "Closing", 5_000, { closedOn: d(tomorrow), builtIn: false }),
				],
			}),
		};
		const ids = ["groceries", "shopping", "secret", "gift", "old", "blank", "closing", ""];
		const amounts = ["0", "-5", "20", "58", "91", "226"];
		const lateKind = (problem: string | undefined): string => {
			if (problem === undefined) return "write";
			if (problem.startsWith("Numbers may be out of date")) return "stale";
			if (problem === "Pick two of the envelopes.") return "pick";
			if (problem.includes("same envelope")) return "same";
			if (problem.includes("more than $0")) return "zero";
			if (problem.includes("weekly envelope") || problem.includes("is closed")) return "pick";
			if (problem.includes("doesn't have that much left")) return "left";
			return `unknown: ${problem}`;
		};
		let cases = 0;
		let writes = 0;
		const refusals = new Set<string>();
		for (const clock of clocks) {
			const tomorrow = addDays(d(clock.day), 1);
			for (const stale of [false, true]) {
				for (const viewerId of ["morticia", "gomez"]) {
					for (const [name, make] of Object.entries(variants)) {
						// Stale numbers don't interact with the ledger: one variant is enough.
						if (stale && name !== "plain") continue;
						const snapshot: PartnerSnapshot = {
							...base,
							viewerId,
							freshness: stale
								? { mode: "off", lastLiveOkAt: clock.now.getTime(), needsReauth: false }
								: { mode: "live", lastLiveOkAt: clock.now.getTime() - 3_600_000, needsReauth: false },
							ledger: { ...base.ledger, ...make(clock.day, clock.yesterday, tomorrow) },
						};
						const h = partnerHome(snapshot, clock.now);
						for (const fromId of ids) {
							for (const toId of ids) {
								for (const amountText of amounts) {
									const label = `${clock.day} ${stale ? "stale" : "fresh"} ${viewerId} ${name}: ${fromId} -> ${toId} ${amountText}`;
									const early = moveFormCheck(h, { fromId, toId, amountText });
									const late = partnerMove(
										snapshot,
										{
											fromEnvelopeId: fromId,
											toEnvelopeId: toId,
											cents: Math.round(Number(amountText) * 100),
										},
										clock.now,
									);
									cases += 1;
									expect(early.ok, label).toBe(late.kind === "write");
									if (late.kind === "write") {
										writes += 1;
										continue;
									}
									const kind = lateKind(late.problems[0]);
									refusals.add(kind);
									if (early.ok) continue;
									// The wording differs (the form is friendlier), but it must refuse for the same reason.
									const said = new Set<string>();
									if (early.notice !== undefined) {
										said.add("stale");
										expect(early.notice, label).toBe(late.problems[0]);
									}
									for (const [field, text] of Object.entries(early.errors)) {
										if (field !== "amount") said.add(text.includes("different") ? "same" : "pick");
										else if (
											text.includes("only has") ||
											text.includes("nothing left") ||
											text.includes("no amount")
										)
											said.add("left");
										else said.add("zero");
									}
									// An envelope the form doesn't offer is refused as "pick" up front; core, which accepts a
									// custom one as a name, may find another reason first (the same one twice, a zero amount).
									const notOffered = [fromId, toId].some(
										(id) => !h.moveForm.options.some((o) => o.value === id),
									);
									if (notOffered && said.has("pick")) said.add(kind);
									expect(
										said.has(kind),
										`${label}: the form said ${[...said].join(", ")}, core said ${kind}`,
									).toBe(true);
								}
							}
						}
					}
				}
			}
		}
		// Per clock and viewer: 7 ledgers fresh + 1 stale; 8 envelope ids each way; 6 amounts.
		expect(cases).toBe(3 * 2 * (7 + 1) * 8 * 8 * 6);
		expect(writes).toBeGreaterThan(0);
		expect(writes).toBeLessThan(cases);
		// Every way core refuses was seen, so none of them went unchecked.
		expect([...refusals].sort()).toEqual(["left", "pick", "same", "stale", "zero"]);
	}, 30_000);
});

describe("a weekly envelope closed for the week (MR-184)", () => {
	const THIS_WEEK = d("2026-12-01");
	const closedBase = (
		closedIds: readonly string[],
		entries: PartnerSnapshot["ledger"]["entries"] = [],
	): PartnerSnapshot => ({
		...base,
		ledger: {
			...base.ledger,
			entries,
			envelopes: base.ledger.envelopes.map((e) =>
				closedIds.includes(e.id) ? { ...e, closedWeeks: [THIS_WEEK] } : e,
			),
		},
	});
	const spentOn = (envelopeId: string, cents: number): PartnerSnapshot["ledger"]["entries"][number] => ({
		id: `spent-${envelopeId}`,
		date: d("2026-12-02"),
		amountCents: -cents,
		status: "posted",
		note: "shoes",
		parts: [{ envelopeId, cents }],
	});
	const cardOf = (s: PartnerSnapshot, id: string) => {
		const found = partnerHome(s, now).envelopes.cards.find((c) => c.id === id);
		if (found === undefined) throw new Error(`no card ${id}`);
		return found;
	};

	it("says Closed this week and that nothing is held back when nothing was spent: no amount left is promised", () => {
		const card = cardOf(closedBase(["shopping"]), "shopping");
		expect(card.status).toBe("closed");
		expect(card.closed).toBe(true);
		expect(card.bigParts).toEqual(["Closed this week"]);
		expect(card.small).toBe("Nothing is held back");
		expect(card).not.toHaveProperty("leftCents");
	});

	it("says what was spent when something was", () => {
		const card = cardOf(closedBase(["shopping"], [spentOn("shopping", 1_200)]), "shopping");
		expect(card.status).toBe("closed");
		expect(card.small).toBe("$12.00 spent");
	});

	it("stays over, and says it is closed, when it went past its amount before it was closed", () => {
		const card = cardOf(closedBase(["shopping"], [spentOn("shopping", 12_000)]), "shopping");
		expect(card.status).toBe("over");
		expect(card.closed).toBe(true);
		expect(card.bigParts).toEqual([{ cents: -3_000 }, " left"]);
		expect(card.small).toBe("of $90.00, closed this week");
		expect(card.leftCents).toBe(0);
	});

	it("leaves an envelope that is open alone, and another closed one doesn't change it", () => {
		const card = cardOf(closedBase(["shopping"]), "groceries");
		expect(card.status).toBe("left");
		expect(card).not.toHaveProperty("closed");
		expect(card.small).toBe("of $225.00");
	});

	it("offers no closed envelope in the move form, in either list", () => {
		const ids = partnerHome(closedBase(["shopping"]), now).moveForm.options.map((o) => o.value);
		expect(ids).toEqual(["groceries"]);
	});

	it("refuses a move into or out of it, in words, as a stale tab or a direct call would send one", () => {
		const s = closedBase(["shopping"]);
		const into = partnerMove(s, { fromEnvelopeId: "groceries", toEnvelopeId: "shopping", cents: 1_000 }, now);
		expect(into).toEqual({ kind: "problem", problems: ["Shopping is closed this week."] });
		const out = partnerMove(s, { fromEnvelopeId: "shopping", toEnvelopeId: "groceries", cents: 1_000 }, now);
		expect(out).toEqual({ kind: "problem", problems: ["Shopping is closed this week."] });
		// Reopened (not in the list of closed weeks), the same move is written.
		const open = partnerMove(
			base,
			{ fromEnvelopeId: "groceries", toEnvelopeId: "shopping", cents: 1_000 },
			now,
		);
		expect(open.kind).toBe("write");
	});

	it("offers no pull from it, refuses an accepted one, and a pull into it is never needed", () => {
		const entries = [spentOn("groceries", 22_000)];
		const open = closedBase([], entries);
		const closed = closedBase(["shopping"], entries);
		const offered = (s: PartnerSnapshot) =>
			check({ amountCents: 2_000, envelopeId: "groceries" }, s).pulls.map((p) => p.fromEnvelopeId);
		expect(offered(open)).toEqual(["shopping"]);
		expect(offered(closed)).toEqual([]);
		const forced = partnerAdd(
			closed,
			{
				amountCents: 2_000,
				note: "shoes",
				date: "2026-12-03",
				envelopeId: "groceries",
				pull: { fromEnvelopeId: "shopping", cents: 1_500 },
			},
			now,
		);
		expect(forced.kind).toBe("changed");
		// Into a closed envelope: it is closed, so it is never short and never takes a pull.
		const into = check({ amountCents: 2_000, envelopeId: "shopping" }, closed);
		expect(into.envelope).toMatchObject({ status: "closed" });
		expect(into.pulls).toEqual([]);
	});

	it("a purchase on it goes wholly through cash flow, in words, this week and another", () => {
		const s = closedBase(["shopping"]);
		const a = check({ amountCents: 1_000, envelopeId: "shopping" }, s);
		expect(a.envelope).toMatchObject({ status: "closed", when: "this" });
		expect(a.reason).toContain("Shopping is closed this week, so the budget covers all of it.");
		// The week after has not been closed: it checks as usual.
		const next = check({ amountCents: 1_000, envelopeId: "shopping", date: "2026-12-09" }, s);
		expect(next.envelope).toMatchObject({ status: "ok", when: "future" });
	});

	it("names the week when it is not this one", () => {
		const s: PartnerSnapshot = {
			...base,
			ledger: {
				...base.ledger,
				envelopes: base.ledger.envelopes.map((e) =>
					e.id === "shopping" ? { ...e, closedWeeks: [d("2026-12-08")] } : e,
				),
			},
		};
		const a = check({ amountCents: 1_000, envelopeId: "shopping", date: "2026-12-09" }, s);
		expect(a.envelope).toMatchObject({ status: "closed", when: "future" });
		expect(a.reason).toContain("Shopping is closed the week of Tue, Dec 8, so the budget covers all of it.");
	});
});
