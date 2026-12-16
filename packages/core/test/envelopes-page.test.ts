import { describe, expect, it } from "vitest";
import {
	ARCHIVED_WORDS,
	fundGoal,
	amountText,
	blankEnvelopeForm,
	ENVELOPE_MAX_CENTS,
	ENVELOPE_MAX_NAME,
	ENVELOPE_MAX_TAG,
	envelopeDay,
	envelopeFormCheck,
	envelopeRow,
	envelopesPage,
	envelopesSnapshotOf,
	formFromRecord,
	isUsedUp,
	NOTHING_LEFT_TO_REOPEN,
	parseIsoDate,
	reopenCheck,
	shouldAutoClose,
	suggestEnvelopeTag,
	WEEKLY_LOCKED,
	type EnvelopeFacts,
	type EnvelopeFormInput,
	type EnvelopeRecord,
	type EnvelopesSnapshot,
	type TakenTag,
	type Envelope,
	type EnvelopeSummary,
} from "../src/index.ts";

const d = parseIsoDate;
const TODAY = d("2026-12-03");
/** What a row says about a goal when it has none. */
const NO_GOAL = fundGoal({ name: "", balanceCents: 0, startDay: TODAY }, TODAY);

const facts = (over: Partial<EnvelopeFacts> & Pick<EnvelopeFacts, "id">): EnvelopeFacts => ({
	name: over.id,
	tag: over.id,
	kind: "budget",
	cadence: "custom",
	start: d("2026-12-01"),
	end: d("2026-12-31"),
	amountCents: 50_000,
	spentCents: 10_000,
	leftCents: 40_000,
	private: false,
	createdBy: "gomez",
	builtIn: false,
	version: 0,
	...over,
});

const people = [
	{ id: "gomez", name: "Gomez" },
	{ id: "morticia", name: "Morticia" },
];

const everything: readonly EnvelopeFacts[] = [
	{
		id: "groceries",
		name: "groceries",
		tag: "groceries",
		kind: "budget",
		private: false,
		createdBy: "gomez",
		version: 0,
		cadence: "weekly",
		builtIn: true,
		amountCents: 22_500,
		leftCents: 12_000,
		spentCents: 10_500,
	},
	facts({
		id: "reunion",
		name: "Family reunion",
		tag: "reunion",
		start: d("2026-12-10"),
		end: d("2026-12-20"),
	}),
	facts({ id: "fester", name: "Uncle Fester's gift", tag: "fester", kind: "fund", createdBy: "morticia" }),
	facts({
		id: "trains",
		name: "Gomez's train set",
		tag: "trains",
		private: true,
		amountCents: 40_000,
		spentCents: 12_900,
		leftCents: 27_100,
	}),
	facts({
		id: "halloween",
		name: "Halloween 2026",
		tag: "halloween",
		closedOn: d("2026-12-01"),
		leftCents: 5_000,
	}),
];

const privacyFor = (viewer: string) => {
	const hidden = everything.filter((f) => f.private && f.createdBy !== viewer).map((f) => f.id);
	return {
		hides: (id: string) => hidden.includes(id),
		id: (id: string) => (hidden.includes(id) ? `private-${String(hidden.indexOf(id) + 1)}` : id),
	};
};

const snapshotFor = (viewer: string): EnvelopesSnapshot =>
	envelopesSnapshotOf(
		{
			today: TODAY,
			viewerId: viewer,
			people,
			facts: everything,
			taken: [{ tag: "none", word: true }],
		},
		privacyFor(viewer),
	);

const record = (over: Partial<EnvelopeRecord> = {}): EnvelopeRecord => ({
	id: "reunion",
	hidden: false,
	name: "Family reunion",
	tag: "reunion",
	kind: "budget",
	builtIn: false,
	cadence: "custom",
	start: d("2026-12-10"),
	end: d("2026-12-20"),
	amountCents: 50_000,
	spentCents: 10_000,
	leftCents: 40_000,
	closedOn: null,
	private: false,
	mine: true,
	madeBy: "Gomez",
	version: 3,
	fund: null,
	...over,
});

describe("envelopesSnapshotOf (MR-132)", () => {
	it("gives the creator the private envelope by name", () => {
		const own = snapshotFor("gomez").envelopes.find((e) => e.id === "trains");
		expect(own).toMatchObject({
			hidden: false,
			name: "Gomez's train set",
			tag: "trains",
			kind: "budget",
			mine: true,
		});
	});

	it("gives everyone else an opaque row: amount, spent and left, and no name, tag, kind or dates", () => {
		const seen = snapshotFor("morticia").envelopes.find((e) => e.hidden);
		expect(seen).toEqual({
			id: "private-1",
			hidden: true,
			name: null,
			tag: null,
			kind: null,
			builtIn: false,
			cadence: "custom",
			start: null,
			end: null,
			amountCents: 40_000,
			spentCents: 12_900,
			leftCents: 27_100,
			closedOn: null,
			private: true,
			mine: false,
			madeBy: "Gomez",
			version: 0,
			fund: null,
		});
		expect(JSON.stringify(snapshotFor("morticia"))).not.toMatch(/train/i);
	});

	it("names the maker, and 'Someone' for a person it doesn't know", () => {
		const snap = envelopesSnapshotOf(
			{
				today: TODAY,
				viewerId: "gomez",
				people: [],
				facts: [facts({ id: "a", createdBy: "x" })],
				taken: [],
			},
			privacyFor("gomez"),
		);
		expect(snap.envelopes.at(0)?.madeBy).toBe("Someone");
	});
});

describe("envelopesPage (MR-130)", () => {
	it("splits open, closed and weekly, open by first day and closed latest first", () => {
		const page = envelopesPage(snapshotFor("gomez"), "admin");
		expect(page.open.map((r) => r.id)).toEqual(["fester", "trains", "reunion"]);
		expect(page.closed.map((r) => r.id)).toEqual(["halloween"]);
		expect(page.weekly.map((r) => r.id)).toEqual(["groceries"]);
		expect(page.countText).toBe("3 open envelopes, 1 closed.");
		expect(page.empty).toBe(false);
	});

	it("orders closed envelopes latest first, and ties by id", () => {
		const snap: EnvelopesSnapshot = {
			today: TODAY,
			taken: [],
			envelopes: ["b", "a", "c"].map((id, i) =>
				record({ id, closedOn: d(i === 2 ? "2026-10-01" : "2026-11-01") }),
			),
		};
		expect(envelopesPage(snap, "admin").closed.map((r) => r.id)).toEqual(["a", "b", "c"]);
	});

	it("says one open envelope in the singular, and the empty state", () => {
		const one: EnvelopesSnapshot = { today: TODAY, taken: [], envelopes: [record()] };
		expect(envelopesPage(one, "admin").countText).toBe("1 open envelope, 0 closed.");
		const none: EnvelopesSnapshot = { today: TODAY, taken: [], envelopes: [] };
		expect(envelopesPage(none, "admin")).toMatchObject({
			empty: true,
			countText: "No custom or fund envelopes yet.",
		});
	});

	it("a row has its dates, total, spent, left, tag and maker, and may be edited and closed", () => {
		const row = envelopeRow(record(), TODAY, "admin");
		expect(row).toEqual({
			id: "reunion",
			title: "Family reunion",
			hidden: false,
			chips: [],
			status: "Starts on Dec 10, 2026.",
			note: "Starts on Dec 10, 2026.",
			alerts: [],
			facts: [
				{ term: "Dates", text: "Dec 10, 2026 to Dec 20, 2026" },
				{ term: "Total", text: "$500.00", parts: [{ cents: 50_000 }] },
				{ term: "Spent", text: "−$100.00", parts: [{ cents: -10_000 }] },
				{ term: "Left", text: "$400.00 left", parts: [{ cents: 40_000 }, " left"] },
				{ term: "Tag", text: "#reunion" },
				{ term: "Made by", text: "Gomez" },
			],
			key: [
				{ term: "Left", text: "$400.00 left", parts: [{ cents: 40_000 }, " left"] },
				{ term: "Spent", text: "−$100.00", parts: [{ cents: -10_000 }] },
				{ term: "Total", text: "$500.00", parts: [{ cents: 50_000 }] },
			],
			details: [
				{ term: "Dates", text: "Dec 10, 2026 to Dec 20, 2026" },
				{ term: "Tag", text: "#reunion" },
				{ term: "Made by", text: "Gomez" },
			],
			canEdit: true,
			canClose: true,
			canReopen: false,
			canDeposit: false,
			canReturn: false,
			canCorrect: false,
			settlement: "",
			canGoal: false,
			goal: NO_GOAL,
			reason: "",
		});
	});

	it("chips: Fund, Private, Closed and Weekly", () => {
		expect(envelopeRow(record({ kind: "fund", private: true }), TODAY, "admin").chips).toEqual([
			"Fund",
			"Private",
		]);
		expect(envelopeRow(record({ closedOn: d("2026-12-01") }), TODAY, "admin").chips).toEqual(["Closed"]);
		expect(envelopeRow(record({ builtIn: true, cadence: "weekly" }), TODAY, "admin").chips).toEqual([
			"Weekly",
		]);
	});

	it("the status says where it stands", () => {
		const status = (over: Partial<EnvelopeRecord>) => envelopeRow(record(over), TODAY, "admin").status;
		expect(status({ start: d("2026-12-01"), end: d("2026-12-31") })).toBe("Open.");
		expect(status({ start: d("2026-12-03"), end: d("2026-12-03") })).toBe("Open.");
		expect(status({ start: d("2026-12-04") })).toBe("Starts on Dec 4, 2026.");
		expect(status({ start: d("2026-11-01"), end: d("2026-12-02") })).toBe(
			"Past its last day. Close it to free what is left.",
		);
		expect(status({ start: d("2026-11-01"), end: d("2026-12-31"), leftCents: 0 })).toBe(
			"Used up. It closes by itself.",
		);
		expect(status({ closedOn: d("2026-12-01") })).toBe(
			"Closed on Dec 1, 2026. It can be reopened through Dec 7, 2026; after that it is archived.",
		);
		expect(status({ builtIn: true, cadence: "weekly", start: null, end: null })).toBe("Open every week.");
	});

	it("over is a minus on the left figure, said as over in the status, and no amount as no amount", () => {
		const left = (over: Partial<EnvelopeRecord>) =>
			envelopeRow(record(over), TODAY, "admin").facts.find((f) => f.term === "Left")?.text;
		// "left" with the minus, never "−$12.50 over": that would be a double negative.
		expect(left({ leftCents: -1_250 })).toBe("−$12.50 left");
		expect(envelopeRow(record({ leftCents: -1_250 }), TODAY, "admin").status).toBe(
			"Used up. It closes by itself. It is over its amount.",
		);
		expect(envelopeRow(record({ leftCents: 0 }), TODAY, "admin").status).toBe(
			"Used up. It closes by itself.",
		);
		expect(envelopeRow(record({ leftCents: null, amountCents: null }), TODAY, "admin").status).toBe(
			"Starts on Dec 10, 2026.",
		);
		expect(envelopeRow(record({ builtIn: true, leftCents: -1 }), TODAY, "admin").status).toBe(
			"Open every week. It is over its amount.",
		);
		expect(left({ leftCents: 0 })).toBe("$0.00 left");
		expect(left({ leftCents: null, amountCents: null })).toBe("No amount set");
		expect(
			envelopeRow(record({ amountCents: null }), TODAY, "admin").facts.find((f) => f.term === "Total")?.text,
		).toBe("No amount set");
	});

	it("another person's private envelope: its amount, spent and left, who made it, and no buttons", () => {
		const row = envelopesPage(snapshotFor("morticia"), "member").open.find((r) => r.hidden);
		expect(row).toEqual({
			id: "private-1",
			title: "Gomez made a private envelope",
			hidden: true,
			chips: ["Private"],
			status: "Open.",
			note: "",
			alerts: [],
			facts: [
				{ term: "Total", text: "$400.00", parts: [{ cents: 40_000 }] },
				{ term: "Spent", text: "−$129.00", parts: [{ cents: -12_900 }] },
				{ term: "Left", text: "$271.00 left", parts: [{ cents: 27_100 }, " left"] },
			],
			key: [
				{ term: "Left", text: "$271.00 left", parts: [{ cents: 27_100 }, " left"] },
				{ term: "Spent", text: "−$129.00", parts: [{ cents: -12_900 }] },
				{ term: "Total", text: "$400.00", parts: [{ cents: 40_000 }] },
			],
			details: [],
			canEdit: false,
			canClose: false,
			canReopen: false,
			canDeposit: false,
			canReturn: false,
			canCorrect: false,
			settlement: "",
			canGoal: false,
			goal: NO_GOAL,
			reason: "Only Gomez can change a private envelope.",
		});
		const hiddenNoAmount = envelopeRow(
			record({ hidden: true, name: null, amountCents: null }),
			TODAY,
			"admin",
		);
		expect(hiddenNoAmount.facts.at(0)?.text).toBe("No amount set");
	});

	it("a weekly envelope shows its amount this week, is locked, and says why", () => {
		const row = envelopesPage(snapshotFor("gomez"), "admin").weekly.at(0);
		expect(row).toMatchObject({
			canEdit: false,
			canClose: false,
			canReopen: false,
			reason: WEEKLY_LOCKED,
			chips: ["Weekly"],
		});
		expect(row?.facts.map((f) => f.term)).toEqual(["This week's amount", "Spent", "Left", "Tag", "Made by"]);
	});

	it("a closed envelope can be reopened while something is left, and says why not when nothing is", () => {
		const closed = envelopeRow(record({ closedOn: d("2026-12-01") }), TODAY, "admin");
		expect(closed).toMatchObject({ canReopen: true, canClose: false, canEdit: true, reason: "" });
		const spent = envelopeRow(record({ closedOn: d("2026-12-01"), leftCents: 0 }), TODAY, "admin");
		expect(spent).toMatchObject({ canReopen: false, reason: NOTHING_LEFT_TO_REOPEN });
	});
});

describe("a row's key figures, details, alerts and note (compact rows)", () => {
	const termsOf = (list: readonly { term: string }[]): string[] => list.map((f) => f.term);
	const fundRecord = (over: Partial<EnvelopeRecord> = {}): EnvelopeRecord =>
		record({
			kind: "fund",
			name: "Gift fund",
			tag: "gift",
			amountCents: 30_000,
			spentCents: 10_500,
			leftCents: 19_500,
			fund: { startCents: 30_000, spentCents: 5_500, returnedCents: 5_000, paidBackCents: 2_000 },
			...over,
		});

	it("a fund's goal (MR-320): the row carries where it stands, and Set a goal is offered to both people on an open fund only", () => {
		const goal = { cents: 60_000, date: d("2026-12-20") };
		const withGoal = fundRecord({
			start: d("2026-11-01"),
			end: d("2027-01-31"),
			amountCents: 25_000,
			spentCents: 0,
			leftCents: 25_000,
			fund: { startCents: 25_000, spentCents: 0, returnedCents: 0, paidBackCents: 0, goal },
		});
		for (const viewer of ["admin", "member"] as const) {
			const row = envelopeRow(withGoal, TODAY, viewer);
			expect(row.canGoal).toBe(true);
			expect(row.goal).toMatchObject({ state: "behind", label: "Behind" });
			// 32 of 49 days gone: the pace line is $600.00 x 32 / 49 = $391.83.
			expect(row.goal.line).toBe("Gift fund: $600.00 by Dec 20, you're $141.83 behind.");
		}
		// No goal: no words, but the button is still offered.
		expect(envelopeRow(fundRecord(), TODAY, "member")).toMatchObject({
			canGoal: true,
			goal: { state: "none" },
		});
		// A closed fund, a hidden one and a budget have no goal button and no goal words.
		const closed = envelopeRow({ ...withGoal, closedOn: d("2026-12-01") }, TODAY, "admin");
		expect(closed).toMatchObject({ canGoal: false, goal: { state: "none", line: "" } });
		expect(envelopeRow(record(), TODAY, "admin")).toMatchObject({ canGoal: false });
	});

	it("key is Left, Spent and the total; details is what is left of the facts, in their order", () => {
		const row = envelopeRow(record(), TODAY, "admin");
		expect(termsOf(row.key)).toEqual(["Left", "Spent", "Total"]);
		expect(termsOf(row.details)).toEqual(["Dates", "Tag", "Made by"]);
		const weekly = envelopeRow(
			record({ builtIn: true, cadence: "weekly", start: null, end: null }),
			TODAY,
			"admin",
		);
		expect(termsOf(weekly.key)).toEqual(["Left", "Spent", "This week's amount"]);
		expect(termsOf(weekly.details)).toEqual(["Tag", "Made by"]);
	});

	it("a fund's key is Left, Spent and Started with; Given back and Owed to checking are details", () => {
		const row = envelopeRow(fundRecord(), TODAY, "admin");
		expect(termsOf(row.key)).toEqual(["Left", "Spent", "Started with"]);
		expect(termsOf(row.details)).toEqual(["Dates", "Given back", "Owed to checking", "Tag", "Made by"]);
		// Every fact is in exactly one of the two, and nothing else is.
		expect([...row.key, ...row.details].map((f) => f.term).sort()).toEqual(
			row.facts.map((f) => f.term).sort(),
		);
	});

	it("no amount set reads as such in Left and in the total", () => {
		const row = envelopeRow(record({ leftCents: null, amountCents: null }), TODAY, "admin");
		expect(row.key.map((f) => f.text)).toEqual(["No amount set", "−$100.00", "No amount set"]);
	});

	it("alerts: over its amount, and past its last day, only for an open envelope", () => {
		const alerts = (over: Partial<EnvelopeRecord>) => envelopeRow(record(over), TODAY, "admin").alerts;
		expect(alerts({})).toEqual([]);
		expect(alerts({ leftCents: -1 })).toEqual(["Over its amount"]);
		expect(alerts({ leftCents: 0 })).toEqual([]);
		expect(alerts({ leftCents: null, amountCents: null })).toEqual([]);
		expect(alerts({ start: d("2026-11-01"), end: d("2026-12-02") })).toEqual(["Past its last day"]);
		// The last day itself is not past.
		expect(alerts({ start: d("2026-11-01"), end: d("2026-12-03") })).toEqual([]);
		expect(alerts({ start: d("2026-11-01"), end: d("2026-12-02"), leftCents: -5 })).toEqual([
			"Over its amount",
			"Past its last day",
		]);
		// A closed envelope has been dealt with.
		expect(alerts({ closedOn: d("2026-12-01"), leftCents: -1 })).toEqual([]);
		expect(alerts({ closedOn: d("2026-12-01"), start: d("2026-11-01"), end: d("2026-11-20") })).toEqual([]);
		// A weekly envelope can be over, but has no last day to be past.
		const weekly = { builtIn: true, cadence: "weekly" as const, start: null, end: d("2026-12-02") };
		expect(alerts({ ...weekly, leftCents: -1 })).toEqual(["Over its amount"]);
		expect(alerts(weekly)).toEqual([]);
	});

	it("note is the status unless it is only 'Open.'", () => {
		const note = (over: Partial<EnvelopeRecord>) => envelopeRow(record(over), TODAY, "admin").note;
		expect(note({ start: d("2026-12-01"), end: d("2026-12-31") })).toBe("");
		expect(note({ builtIn: true, cadence: "weekly", start: null, end: null })).toBe("");
		expect(note({ start: d("2026-12-04") })).toBe("Starts on Dec 4, 2026.");
		expect(note({ leftCents: -1_250 })).toBe("Used up. It closes by itself. It is over its amount.");
		expect(note({ builtIn: true, leftCents: -1 })).toBe("Open every week. It is over its amount.");
		expect(note({ start: d("2026-11-01"), end: d("2026-12-02") })).toBe(
			"Past its last day. Close it to free what is left.",
		);
		expect(note({ closedOn: d("2026-12-01") })).toBe(
			"Closed on Dec 1, 2026. It can be reopened through Dec 7, 2026; after that it is archived.",
		);
		// An open fund over its amount is said in words, as a budget is.
		expect(envelopeRow(fundRecord({ leftCents: -1, start: d("2026-12-01") }), TODAY, "admin").note).toBe(
			"Open. It is over its amount.",
		);
	});

	it("the page counts the open envelopes that need a look, in words", () => {
		const page = (...list: EnvelopeRecord[]) =>
			envelopesPage({ today: TODAY, taken: [], envelopes: list }, "admin").problemText;
		expect(page(record())).toBe("");
		expect(page(record({ leftCents: -1 }))).toBe("1 needs a look.");
		expect(page(record({ id: "a", leftCents: -1 }), record({ id: "b", end: d("2026-12-02") }))).toBe(
			"2 need a look.",
		);
		// Only one count per envelope, however many alerts it has.
		expect(page(record({ id: "a", leftCents: -1, end: d("2026-12-02") }))).toBe("1 needs a look.");
		// A closed envelope and the weekly ones are not in the list's count.
		expect(page(record({ closedOn: d("2026-12-01"), leftCents: -1 }))).toBe("");
		expect(
			page(record({ id: "w", builtIn: true, cadence: "weekly", start: null, end: null, leftCents: -1 })),
		).toBe("");
	});
});

describe("a Member changes custom and fund envelopes like the Admin (MR-132)", () => {
	const fundOf = (over: Partial<EnvelopeRecord> = {}): EnvelopeRecord =>
		record({
			kind: "fund",
			leftCents: 13_600,
			fund: { startCents: 25_000, spentCents: 6_400, returnedCents: 5_000, paidBackCents: 0 },
			...over,
		});
	const none = {
		canEdit: false,
		canClose: false,
		canReopen: false,
		canDeposit: false,
		canReturn: false,
		canCorrect: false,
	} as const;

	it("an open custom envelope has the Admin's buttons for a Member", () => {
		const row = envelopeRow(record(), TODAY, "member");
		expect(row).toMatchObject({ canEdit: true, canClose: true, reason: "" });
		expect(row.facts.map((f) => f.term)).toEqual(["Dates", "Total", "Spent", "Left", "Tag", "Made by"]);
		expect(row.status).toBe("Starts on Dec 10, 2026.");
		// The same row, word for word and button for button, whoever looks.
		expect(row).toEqual(envelopeRow(record(), TODAY, "admin"));
	});

	it("a fund's money (back from savings, a check back, a correction) is the Admin's alone: a Member's row has none of the three (MR-135, MR-138)", () => {
		expect(envelopeRow(fundOf(), TODAY, "member")).toMatchObject({
			canEdit: true,
			canClose: true,
			canDeposit: false,
			canReturn: false,
			canCorrect: false,
		});
		expect(envelopeRow(fundOf(), TODAY, "admin")).toMatchObject({
			canDeposit: true,
			canReturn: true,
			canCorrect: true,
		});
		expect({
			...envelopeRow(fundOf(), TODAY, "member"),
			canDeposit: true,
			canReturn: true,
			canCorrect: true,
		}).toEqual(envelopeRow(fundOf(), TODAY, "admin"));
	});

	it("a closed envelope can be reopened, and the 'raise the total' advice is hers to follow too", () => {
		const closed = envelopeRow(record({ closedOn: d("2026-12-01") }), TODAY, "member");
		expect(closed).toMatchObject({ canEdit: true, canClose: false, canReopen: true, reason: "" });
		const spent = envelopeRow(record({ closedOn: d("2026-12-01"), leftCents: 0 }), TODAY, "member");
		expect(spent).toMatchObject({ canEdit: true, canReopen: false, reason: NOTHING_LEFT_TO_REOPEN });
	});

	it("a weekly envelope stays locked for a Member, with the reason in words that name the admin as the one who changes it", () => {
		const weekly = record({ builtIn: true, cadence: "weekly" });
		expect(envelopeRow(weekly, TODAY, "member")).toMatchObject({ ...none, reason: WEEKLY_LOCKED });
		// Both people read the same words (MR-183, MR-184): only the admin closes a weekly envelope for the week or changes its amount.
		expect(envelopeRow(weekly, TODAY, "admin").reason).toBe(WEEKLY_LOCKED);
	});

	it("another person's private envelope is a row with no button and the maker's name in the reason", () => {
		const page = envelopesPage(snapshotFor("morticia"), "member");
		const hidden = page.open.find((r) => r.hidden);
		expect(hidden).toMatchObject({ ...none, reason: "Only Gomez can change a private envelope." });
	});

	it("her own private envelope stays on her list, by name, and she changes it", () => {
		const mine = envelopeRow(record({ private: true, mine: true, madeBy: "Morticia" }), TODAY, "member");
		expect(mine).toMatchObject({
			canEdit: true,
			canClose: true,
			hidden: false,
			title: "Family reunion",
			chips: ["Private"],
		});
		expect(mine.facts.map((f) => f.term)).toContain("Tag");
	});

	it("the page is the same list for both roles; only the weekly card's sentence differs", () => {
		const admin = envelopesPage(snapshotFor("gomez"), "admin");
		const member = envelopesPage(snapshotFor("gomez"), "member");
		expect(member.open.map((r) => r.id)).toEqual(admin.open.map((r) => r.id));
		expect(member.closed.map((r) => r.id)).toEqual(admin.closed.map((r) => r.id));
		expect(member.countText).toBe(admin.countText);
		expect(admin.weeklyNote).toBe(WEEKLY_LOCKED);
		expect(member.weeklyNote).toBe(WEEKLY_LOCKED);
		expect(member.open.some((r) => r.canEdit)).toBe(true);
		for (const row of member.weekly) expect(row, row.id).toMatchObject(none);
	});

	it("an empty list is empty for a Member, with the Add button's reason to exist", () => {
		const empty = envelopesSnapshotOf(
			{ today: TODAY, viewerId: "morticia", people, facts: [], taken: [] },
			privacyFor("morticia"),
		);
		expect(envelopesPage(empty, "member")).toMatchObject({ empty: true, weeklyNote: WEEKLY_LOCKED });
	});
});

describe("nobody but the maker sees a private envelope by name (MR-132)", () => {
	const hers = facts({
		id: "surprise",
		name: "Fester surprise",
		tag: "surprise",
		private: true,
		createdBy: "morticia",
		amountCents: 30_000,
		spentCents: 4_000,
		leftCents: 26_000,
	});
	const list = [...everything, hers];
	const snapshotOfList = (viewer: string): EnvelopesSnapshot =>
		envelopesSnapshotOf(
			{ today: TODAY, viewerId: viewer, people, facts: list, taken: [] },
			(() => {
				const hidden = list.filter((f) => f.private && f.createdBy !== viewer).map((f) => f.id);
				return {
					hides: (id: string) => hidden.includes(id),
					id: (id: string) => (hidden.includes(id) ? `private-${String(hidden.indexOf(id) + 1)}` : id),
				};
			})(),
		);

	it("cuts the Member's private envelope to an opaque row for the Admin: numbers and maker, nothing else", () => {
		const seen = snapshotOfList("gomez").envelopes.filter((e) => e.hidden);
		expect(seen).toHaveLength(1);
		expect(seen.at(0)).toMatchObject({
			id: "private-1",
			hidden: true,
			name: null,
			tag: null,
			kind: null,
			start: null,
			end: null,
			fund: null,
			private: true,
			mine: false,
			madeBy: "Morticia",
			amountCents: 30_000,
			spentCents: 4_000,
			leftCents: 26_000,
		});
		expect(JSON.stringify(snapshotOfList("gomez"))).not.toMatch(/surprise/i);
	});

	it("shows each person their own by name and hides the other's, and hides both from a third person", () => {
		const member = snapshotOfList("morticia").envelopes;
		expect(member.find((e) => e.id === "surprise")).toMatchObject({ hidden: false, mine: true });
		const hiddenToMember = member.filter((e) => e.hidden);
		expect(hiddenToMember).toHaveLength(1);
		expect(hiddenToMember.at(0)).toMatchObject({ name: null, madeBy: "Gomez" });
		const admin = snapshotOfList("gomez").envelopes;
		expect(admin.find((e) => e.id === "trains")).toMatchObject({ hidden: false, mine: true });
		const other = snapshotOfList("pugsley").envelopes.filter((e) => e.hidden);
		expect(other).toHaveLength(2);
		expect(JSON.stringify(other)).not.toMatch(/surprise|train/i);
	});

	it("the Admin's row for it is the opaque one a Member gets for the Admin's: a title in words, no button, its reason", () => {
		const row = envelopesPage(snapshotOfList("gomez"), "admin").open.find((r) => r.hidden);
		expect(row).toMatchObject({
			title: "Morticia made a private envelope",
			hidden: true,
			canEdit: false,
			canClose: false,
			canReopen: false,
			canDeposit: false,
			canReturn: false,
			canCorrect: false,
			reason: "Only Morticia can change a private envelope.",
		});
		expect(JSON.stringify(row)).not.toMatch(/surprise/i);
	});

	it("keeps the maker's own say over Private: nobody else can switch it on or off", () => {
		const current = record({ private: true, mine: false, madeBy: "Morticia" });
		const form = { ...formFromRecord(current), private: false };
		expect(envelopeFormCheck({ today: TODAY, taken: [], current }, form)).toMatchObject({
			ok: false,
			errors: { private: "Only Morticia can change whether this envelope is private." },
		});
		expect(envelopeFormCheck({ today: TODAY, taken: [], current }, formFromRecord(current))).toMatchObject({
			ok: true,
		});
	});

	it("a masked row has no button for anyone: there is no name to edit", () => {
		const masked = record({ hidden: true, name: null, tag: null, kind: null, private: true, mine: false });
		for (const viewer of ["admin", "member"] as const) {
			expect(envelopeRow(masked, TODAY, viewer)).toMatchObject({
				canEdit: false,
				canClose: false,
				canReopen: false,
				canDeposit: false,
				canReturn: false,
				canCorrect: false,
			});
		}
	});

	it("a Member gets a button for the envelope she made, and none for the Admin's private one", () => {
		const own = envelopesPage(snapshotOfList("morticia"), "member");
		expect(own.open.find((r) => r.id === "surprise")).toMatchObject({ canEdit: true, canClose: true });
		const hidden = own.open.filter((r) => r.hidden);
		expect(hidden).toHaveLength(1);
		expect(hidden.at(0)).toMatchObject({ canEdit: false, canClose: false, canReopen: false });
	});
});

describe("isUsedUp and reopenCheck (MR-133)", () => {
	it("is used up exactly when core's shouldAutoClose says so", () => {
		const envelope = (closedOn?: string, builtIn = false, weekly = false): Envelope => ({
			id: "x",
			name: "x",
			tag: "x",
			kind: "budget",
			cadence: weekly
				? { kind: "weekly", amounts: [] }
				: { kind: "custom", start: d("2026-12-01"), end: d("2026-12-31"), cents: 100 },
			private: false,
			createdBy: "gomez",
			builtIn,
			...(closedOn === undefined ? {} : { closedOn: d(closedOn) }),
		});
		const summary = (left: number | undefined): EnvelopeSummary => ({
			envelopeId: "x",
			period: { start: d("2026-12-01"), end: d("2026-12-31") },
			budget: 100,
			spent: 0,
			moved: 0,
			left,
			over: left !== undefined && left < 0,
		});
		const cases: [Envelope, number | undefined, Partial<EnvelopeRecord>][] = [
			[envelope(), 1, { leftCents: 1 }],
			[envelope(), 0, { leftCents: 0 }],
			[envelope(), -5, { leftCents: -5 }],
			[envelope(), undefined, { leftCents: null }],
			[envelope("2026-12-02"), 0, { leftCents: 0, closedOn: d("2026-12-02") }],
			[envelope(undefined, true, true), 0, { leftCents: 0, builtIn: true, cadence: "weekly" }],
		];
		for (const [env, left, over] of cases) {
			expect(isUsedUp(record(over)), JSON.stringify(over)).toBe(shouldAutoClose(env, summary(left)));
		}
	});

	it("reopen needs a closed, changeable envelope with something left", () => {
		expect(reopenCheck(record({ closedOn: d("2026-12-01") }), TODAY)).toEqual({ ok: true });
		expect(reopenCheck(record(), TODAY).ok).toBe(false);
		expect(reopenCheck(record({ closedOn: d("2026-12-01"), leftCents: null }), TODAY)).toEqual({
			ok: false,
			message: NOTHING_LEFT_TO_REOPEN,
		});
		// One cent left is enough to reopen; none is not.
		expect(reopenCheck(record({ closedOn: d("2026-12-01"), leftCents: 1 }), TODAY)).toEqual({ ok: true });
		expect(reopenCheck(record({ closedOn: d("2026-12-01"), leftCents: 0 }), TODAY).ok).toBe(false);
		expect(reopenCheck(record({ closedOn: d("2026-12-01"), leftCents: -1 }), TODAY)).toEqual({
			ok: false,
			message: NOTHING_LEFT_TO_REOPEN,
		});
		expect(reopenCheck(record({ closedOn: d("2026-12-01"), builtIn: true }), TODAY)).toEqual({
			ok: false,
			message: WEEKLY_LOCKED,
		});
		expect(reopenCheck(record({ hidden: true, closedOn: d("2026-12-01") }), TODAY)).toEqual({
			ok: false,
			message: "Only Gomez can change a private envelope.",
		});
	});
});

describe("envelopeFormCheck (MR-131)", () => {
	const good: EnvelopeFormInput = {
		name: "Family reunion",
		tag: "reunion",
		kind: "budget",
		start: "2026-12-10",
		end: "2026-12-20",
		amountText: "$500",
		private: false,
	};
	const facts = { today: TODAY, taken: [] as readonly TakenTag[] };
	const bad = (
		input: Partial<EnvelopeFormInput>,
		over: Partial<typeof facts> & { current?: EnvelopeRecord } = {},
	) => {
		const check = envelopeFormCheck({ ...facts, ...over }, { ...good, ...input });
		if (check.ok) throw new Error("expected a refusal");
		return check;
	};

	it("a good form is the request to send, with the tag and name tidied", () => {
		expect(envelopeFormCheck(facts, { ...good, name: "  Family reunion ", tag: " #reunion " })).toEqual({
			ok: true,
			request: {
				name: "Family reunion",
				tag: "reunion",
				kind: "budget",
				start: "2026-12-10",
				end: "2026-12-20",
				cents: 50_000,
				private: false,
			},
			warnings: [],
		});
	});

	it("a fund and a private budget are fine, a private fund is not", () => {
		expect(envelopeFormCheck(facts, { ...good, kind: "fund", private: false })).toMatchObject({
			ok: true,
			request: { kind: "fund", private: false },
		});
		expect(envelopeFormCheck(facts, { ...good, kind: "budget", private: true })).toMatchObject({
			ok: true,
			request: { kind: "budget", private: true },
		});
		expect(bad({ kind: "fund", private: true }).errors.private).toBe(
			"A fund can't be private. Everyone sees it.",
		);
	});

	it("a name is needed and has a longest length", () => {
		expect(bad({ name: "  " }).errors.name).toBe("Enter a name.");
		expect(envelopeFormCheck(facts, { ...good, name: "n".repeat(ENVELOPE_MAX_NAME) }).ok).toBe(true);
		expect(bad({ name: "n".repeat(ENVELOPE_MAX_NAME + 1) }).errors.name).toBe(
			"Keep the name to 60 characters or fewer.",
		);
	});

	it("a tag is needed, letters only, short, and not taken", () => {
		expect(bad({ tag: "" }).errors.tag).toMatch(/^Enter a tag/);
		expect(bad({ tag: "#" }).errors.tag).toMatch(/^Enter a tag/);
		for (const tag of ["2027", "gift2", "two words", "-x", "a.b", "é"]) {
			expect(bad({ tag }).errors.tag, tag).toBe(
				"Use letters only (a dash or underscore is fine), starting with a letter.",
			);
		}
		expect(envelopeFormCheck(facts, { ...good, tag: "a-b_c" }).ok).toBe(true);
		expect(envelopeFormCheck(facts, { ...good, tag: "t".repeat(ENVELOPE_MAX_TAG) }).ok).toBe(true);
		expect(bad({ tag: "t".repeat(ENVELOPE_MAX_TAG + 1) }).errors.tag).toBe(
			"Keep the tag to 24 characters or fewer.",
		);
	});

	it("names the envelope that has the tag, or says nothing of one it may not name", () => {
		const taken: readonly TakenTag[] = [
			{ tag: "Fest-er", by: "Uncle Fester's gift" },
			{ tag: "hidden" },
			{ tag: "none", word: true },
		];
		expect(bad({ tag: "FESTER" }, { taken }).errors.tag).toBe(
			`"Uncle Fester's gift" already uses that tag. Pick another.`,
		);
		expect(bad({ tag: "hid_den" }, { taken }).errors.tag).toBe("That tag is already taken. Pick another.");
		expect(bad({ tag: "none" }, { taken }).errors.tag).toBe(
			"A note already gives that word a meaning. Pick another.",
		);
		expect(envelopeFormCheck({ ...facts, taken }, good).ok).toBe(true);
	});

	it("the kind is budget or fund", () => {
		expect(bad({ kind: "" }).errors.kind).toBe("Pick budget or fund.");
		expect(bad({ kind: "gift" }).errors.kind).toBe("Pick budget or fund.");
	});

	it("the days are real, and the last day is not before the first", () => {
		expect(bad({ start: "" }).errors.start).toBe("Pick the first day.");
		expect(bad({ start: "2026-02-30" }).errors.start).toBe("Pick a real day.");
		expect(bad({ end: "" }).errors.end).toBe("Pick the last day.");
		expect(bad({ end: "soon" }).errors.end).toBe("Pick a real day.");
		expect(bad({ end: "2026-12-09" }).errors.end).toBe("The last day can't be before the first day.");
		expect(envelopeFormCheck(facts, { ...good, end: "2026-12-10" }).ok).toBe(true);
		// A bad first day doesn't also blame the last day.
		expect(bad({ start: "", end: "2026-12-09" }).errors.end).toBeUndefined();
	});

	it("the total is whole cents, more than $0 and not over the cap", () => {
		expect(bad({ amountText: "" }).errors.amount).toBe("Enter an amount in dollars and cents, like 12.50.");
		expect(bad({ amountText: "ten" }).errors.amount).toBe(
			"Enter an amount in dollars and cents, like 12.50.",
		);
		expect(bad({ amountText: "0" }).errors.amount).toBe("Enter a total more than $0.");
		expect(bad({ amountText: "0.00" }).errors.amount).toBe("Enter a total more than $0.");
		expect(bad({ amountText: String(ENVELOPE_MAX_CENTS / 100 + 0.01) }).errors.amount).toBe(
			"Keep the total to $1,000,000.00 or less.",
		);
		expect(envelopeFormCheck(facts, { ...good, amountText: "0.01" })).toMatchObject({
			request: { cents: 1 },
		});
		expect(envelopeFormCheck(facts, { ...good, amountText: "1,000,000" })).toMatchObject({
			request: { cents: ENVELOPE_MAX_CENTS },
		});
		expect(envelopeFormCheck(facts, { ...good, amountText: "12.5" })).toMatchObject({
			request: { cents: 1_250 },
		});
	});

	it("every mistake sits on its field and the first is in the form's order", () => {
		const all = bad({ name: "", tag: "", kind: "x", start: "", end: "", amountText: "" });
		expect(Object.keys(all.errors).sort()).toEqual(["amount", "end", "kind", "name", "start", "tag"]);
		expect(all.first).toBe("name");
		expect(bad({ tag: "", amountText: "" }).first).toBe("tag");
		expect(bad({ kind: "x", amountText: "" }).first).toBe("kind");
		expect(bad({ end: "", amountText: "" }).first).toBe("end");
		expect(bad({ start: "", end: "" }).first).toBe("start");
		expect(bad({ amountText: "" }).first).toBe("amount");
	});

	describe("editing", () => {
		const current = record();
		const edit = { ...good, id: "reunion" };

		it("keeps the id, and the tag may not change", () => {
			const check = envelopeFormCheck({ ...facts, current }, edit);
			expect(check).toMatchObject({ ok: true, request: { id: "reunion", tag: "reunion" } });
			const changed = bad({ ...edit, tag: "other" }, { current });
			expect(changed.errors.tag).toBe(
				"The tag can't change once the envelope is made. Notes already use it.",
			);
		});

		it("a taken tag doesn't matter to an edit (the tag stays)", () => {
			const taken: readonly TakenTag[] = [{ tag: "reunion", by: "Family reunion" }];
			expect(envelopeFormCheck({ ...facts, taken, current }, edit).ok).toBe(true);
		});

		it("only the maker changes whether it is private", () => {
			const theirs = record({ mine: false, madeBy: "Morticia" });
			expect(bad({ ...edit, private: true }, { current: theirs }).errors.private).toBe(
				"Only Morticia can change whether this envelope is private.",
			);
			expect(envelopeFormCheck({ ...facts, current: theirs }, edit).ok).toBe(true);
			expect(envelopeFormCheck({ ...facts, current }, { ...edit, private: true }).ok).toBe(true);
			const wasPrivate = record({ private: true, mine: false, madeBy: "Morticia" });
			expect(bad({ ...edit, private: false }, { current: wasPrivate }).errors.private).toBeDefined();
			expect(bad({ ...edit, private: false }, { current: wasPrivate }).first).toBe("private");
		});

		it("warns, without blocking, when the new total is under what is spent", () => {
			const spent = record({ spentCents: 10_000 });
			expect(envelopeFormCheck({ ...facts, current: spent }, { ...edit, amountText: "99.99" })).toMatchObject(
				{
					ok: true,
					warnings: [
						"$100.00 is already spent, which is more than this total. It will show as over and close by itself.",
					],
				},
			);
			expect(envelopeFormCheck({ ...facts, current: spent }, { ...edit, amountText: "100" })).toMatchObject({
				ok: true,
				warnings: [],
			});
		});
	});
});

describe("small helpers", () => {
	it("amountText never goes through a float", () => {
		expect(amountText(0)).toBe("0.00");
		expect(amountText(5)).toBe("0.05");
		expect(amountText(12_500)).toBe("125.00");
		expect(amountText(ENVELOPE_MAX_CENTS)).toBe("1000000.00");
	});

	it("envelopeDay writes the year", () => {
		expect(envelopeDay(d("2027-01-05"))).toBe("Jan 5, 2027");
		expect(envelopeDay(d("2026-12-31"))).toBe("Dec 31, 2026");
	});

	it("suggests a tag from the letters of a name, at most as long as a tag may be", () => {
		expect(suggestEnvelopeTag("Family reunion")).toBe("familyreunion");
		expect(suggestEnvelopeTag("Christmas 2027!")).toBe("christmas");
		expect(suggestEnvelopeTag("1234")).toBe("");
		expect(suggestEnvelopeTag("x".repeat(40))).toHaveLength(ENVELOPE_MAX_TAG);
	});

	it("a blank form starts today with budget; an envelope's form holds its values", () => {
		expect(blankEnvelopeForm(TODAY)).toEqual({
			name: "",
			tag: "",
			kind: "budget",
			start: "2026-12-03",
			end: "",
			amountText: "",
			private: false,
		});
		expect(formFromRecord(record({ kind: "fund", private: true }))).toEqual({
			id: "reunion",
			name: "Family reunion",
			tag: "reunion",
			kind: "fund",
			start: "2026-12-10",
			end: "2026-12-20",
			amountText: "500.00",
			private: true,
		});
		expect(
			formFromRecord(
				record({ name: null, tag: null, kind: null, start: null, end: null, amountCents: null }),
			),
		).toMatchObject({
			name: "",
			tag: "",
			kind: "budget",
			start: "",
			end: "",
			amountText: "",
		});
	});
});

describe("a fund on the page (MR-135)", () => {
	const fundRecord = (over: Partial<EnvelopeRecord> = {}): EnvelopeRecord =>
		record({
			kind: "fund",
			name: "Gift fund",
			tag: "gift",
			amountCents: 30_000,
			spentCents: 10_500,
			leftCents: 19_500,
			fund: { startCents: 30_000, spentCents: 5_500, returnedCents: 5_000, paidBackCents: 2_000 },
			...over,
		});

	it("shows what it started with, what came out, what is left and what savings owes checking", () => {
		const row = envelopeRow(fundRecord(), TODAY, "admin");
		expect(row.facts.map((f) => `${f.term}: ${f.text}`)).toEqual([
			"Dates: Dec 10, 2026 to Dec 20, 2026",
			"Started with: $300.00",
			"Spent: −$55.00",
			"Given back: −$50.00",
			"Left: $195.00 left",
			"Owed to checking: −$85.00",
			"Tag: #gift",
			"Made by: Gomez",
		]);
		expect(row).toMatchObject({ canDeposit: true, canReturn: true, settlement: "", chips: ["Fund"] });
	});

	it("reads the owed line in words when checking has been paid back more than it paid out", () => {
		const owed = (paidBackCents: number) =>
			envelopeRow(
				fundRecord({
					fund: { startCents: 30_000, spentCents: 5_500, returnedCents: 5_000, paidBackCents },
				}),
				TODAY,
				"admin",
			).facts.find((f) => f.term.startsWith("Owed") || f.term.startsWith("Checking"));
		expect(owed(10_500)).toMatchObject({ term: "Owed to checking", text: "$0.00" });
		expect(owed(10_000)).toMatchObject({ term: "Owed to checking", text: "−$5.00" });
		expect(owed(10_600)).toMatchObject({ term: "Checking is ahead by", text: "$1.00" });
	});

	it("can't give a check back when nothing is left, and can still take money in", () => {
		expect(envelopeRow(fundRecord({ leftCents: 0 }), TODAY, "admin")).toMatchObject({
			canDeposit: true,
			canReturn: false,
		});
		expect(envelopeRow(fundRecord({ leftCents: -1 }), TODAY, "admin")).toMatchObject({ canReturn: false });
		expect(envelopeRow(fundRecord({ leftCents: 1 }), TODAY, "admin")).toMatchObject({ canReturn: true });
		expect(envelopeRow(fundRecord({ leftCents: null }), TODAY, "admin")).toMatchObject({ canReturn: false });
	});

	it("the admin may correct a fund's Left (MR-138), also when nothing is left; a member and a budget may not", () => {
		expect(envelopeRow(fundRecord({ leftCents: 0 }), TODAY, "admin")).toMatchObject({ canCorrect: true });
		expect(envelopeRow(fundRecord({ leftCents: -1 }), TODAY, "admin")).toMatchObject({ canCorrect: true });
		expect(envelopeRow(fundRecord({ leftCents: 1 }), TODAY, "member")).toMatchObject({
			canDeposit: false,
			canReturn: false,
			canCorrect: false,
		});
		expect(envelopeRow(record(), TODAY, "admin")).toMatchObject({ canCorrect: false });
	});

	it("a fund's corrected figure is a row of its own, and the owed line follows it (MR-138)", () => {
		const row = envelopeRow(
			fundRecord({
				leftCents: 15_000,
				fund: {
					startCents: 25_000,
					spentCents: 6_400,
					returnedCents: 0,
					paidBackCents: 2_000,
					adjustedCents: 3_600,
				},
			}),
			TODAY,
			"admin",
		);
		const facts = row.facts.map((f) => `${f.term}: ${f.text}`);
		expect(facts).toContain("Corrected: \u2212$36.00");
		expect(facts).toContain("Owed to checking: \u2212$80.00");
	});

	it("a budget has neither button, and neither has another person's private fund", () => {
		expect(envelopeRow(record(), TODAY, "admin")).toMatchObject({ canDeposit: false, canReturn: false });
		expect(
			envelopeRow(fundRecord({ hidden: true, name: null, kind: null, fund: null }), TODAY, "admin"),
		).toMatchObject({
			canDeposit: false,
			canReturn: false,
			canCorrect: false,
			settlement: "",
		});
	});

	it("says what is due once the last day has passed, or it is closed", () => {
		const past = { start: d("2026-11-01"), end: d("2026-12-02") };
		expect(envelopeRow(fundRecord(past), TODAY, "admin").settlement).toBe(
			"Move $85.00 from savings to checking.",
		);
		expect(envelopeRow(fundRecord({ closedOn: d("2026-12-01") }), TODAY, "admin").settlement).toBe(
			"Move $85.00 from savings to checking.",
		);
		const evened = { startCents: 1_000, spentCents: 1_250, returnedCents: 0, paidBackCents: 1_250 };
		expect(envelopeRow(fundRecord({ ...past, fund: evened }), TODAY, "admin").settlement).toBe(
			"Nothing to settle.",
		);
		const ahead = { ...evened, paidBackCents: 1_300 };
		expect(envelopeRow(fundRecord({ ...past, fund: ahead }), TODAY, "admin").settlement).toBe(
			"Move $0.50 from checking to savings.",
		);
		// Its last day is today: not over yet.
		expect(envelopeRow(fundRecord({ end: TODAY }), TODAY, "admin").settlement).toBe("");
	});

	it("never says it is used up, even with nothing left", () => {
		expect(envelopeRow(fundRecord({ leftCents: 0 }), TODAY, "admin").status).toBe("Starts on Dec 10, 2026.");
		expect(isUsedUp(fundRecord({ leftCents: 0, start: d("2026-12-01") }))).toBe(false);
		expect(envelopeRow(fundRecord({ leftCents: 0, start: d("2026-12-01") }), TODAY, "admin").status).toBe(
			"Open.",
		);
	});

	it("a closed fund reopens with nothing left, because its total can still be raised", () => {
		expect(reopenCheck(fundRecord({ closedOn: d("2026-12-01"), leftCents: 0 }), TODAY)).toEqual({ ok: true });
	});

	it("its form starts from the amount it started with, and doesn't warn about spending", () => {
		const current = fundRecord({ spentCents: 99_000 });
		const form = formFromRecord(current);
		expect(form.amountText).toBe("300.00");
		const checked = envelopeFormCheck({ today: TODAY, taken: [], current }, { ...form, amountText: "10" });
		expect(checked).toMatchObject({ ok: true, warnings: [] });
	});

	it("a hidden fund shows only its numbers, and its kind never reaches the reader", () => {
		const snap = envelopesSnapshotOf(
			{
				today: TODAY,
				viewerId: "morticia",
				people,
				facts: [
					facts({
						id: "gift",
						kind: "fund",
						private: true,
						fund: { startCents: 2_000, spentCents: 100, returnedCents: 0, paidBackCents: 0 },
					}),
				],
				taken: [],
			},
			{ hides: () => true, id: () => "private-1" },
		);
		expect(snap.envelopes.at(0)).toMatchObject({ hidden: true, kind: null, fund: null });
		expect(JSON.stringify(snap)).not.toMatch(/startCents|paidBack/i);
	});
});

describe("archived envelopes (MR-136)", () => {
	it("a closed envelope leaves the snapshot once its closing week has passed", () => {
		const snap = (today: string, closedOn: string) =>
			envelopesSnapshotOf(
				{
					today: d(today),
					viewerId: "gomez",
					people,
					facts: [facts({ id: "done", closedOn: d(closedOn) }), facts({ id: "open" })],
					taken: [],
				},
				{ hides: () => false, id: (id) => id },
			).envelopes.map((e) => e.id);
		expect(snap("2026-12-07", "2026-12-02")).toEqual(["done", "open"]);
		expect(snap("2026-12-08", "2026-12-02")).toEqual(["open"]);
	});

	it("the weekly envelopes stay whatever the date", () => {
		const snap = envelopesSnapshotOf(
			{
				today: d("2027-12-01"),
				viewerId: "gomez",
				people,
				facts: [facts({ id: "groceries", cadence: "weekly", builtIn: true, closedOn: d("2026-01-06") })],
				taken: [],
			},
			{ hides: () => false, id: (id) => id },
		);
		expect(snap.envelopes.map((e) => e.id)).toEqual(["groceries"]);
	});

	it("a closed row says how long it can be reopened, and reopening after that is refused in plain words", () => {
		expect(envelopeRow(record({ closedOn: d("2026-12-01") }), TODAY, "admin").status).toBe(
			"Closed on Dec 1, 2026. It can be reopened through Dec 7, 2026; after that it is archived.",
		);
		const later = d("2026-12-08");
		const refused = reopenCheck(record({ closedOn: d("2026-12-01") }), later);
		expect(refused).toEqual({ ok: false, message: ARCHIVED_WORDS });
		expect(ARCHIVED_WORDS).toMatch(/archived/);
		expect(reopenCheck(record({ closedOn: d("2026-12-01") }), d("2026-12-07"))).toEqual({ ok: true });
	});

	it("a hidden closed envelope's status says only that it closed", () => {
		expect(
			envelopeRow(record({ hidden: true, name: null, closedOn: d("2026-12-01") }), TODAY, "admin").status,
		).toBe("Closed on Dec 1, 2026.");
	});
});
