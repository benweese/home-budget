import { describe, expect, it } from "vitest";
import { reconcileMatch, type BankLink } from "../src/reconcile.ts";
import { pullReconcile, type PullInput } from "../src/pull.ts";
import type { ReconcileEntry } from "../src/writes.ts";
import type { BankItem } from "../src/reconcile.ts";
import { parseIsoDate as d } from "../src/dates.ts";

const pending = (id: string, amountCents: number, description = "CBWB CAFE 0042"): BankItem => ({
	id,
	amountCents,
	description,
	pending: true,
});
const posted = (id: string, amountCents: number, description = "CBWB CAFE 0042"): BankItem => ({
	id,
	amountCents,
	description,
	pending: false,
	posted: d("2026-12-08"),
});
const entry = (id: string, amountCents: number, extra: Partial<ReconcileEntry> = {}): ReconcileEntry => ({
	id,
	date: d("2026-12-07"),
	amountCents,
	note: "Thing's lunch",
	status: "pending",
	source: "bank",
	confirmed: false,
	...extra,
});
const link = (bankLineId: string, entryId: string, removed = false): BankLink => ({
	bankLineId,
	entryId,
	removed,
});

const run = (extra: Partial<PullInput>) =>
	pullReconcile({
		bankItems: [],
		entries: [],
		aliases: [],
		movements: [],
		words: {
			virtualCard: { start: "VCX", marker: "VCARDCO" },
			debitLeads: [],
			cardWord: "Card",
			placeCodes: [],
			transferWords: [],
		},
		accounts: [],
		cards: [],
		mortgageWords: [],
		paycheckWords: [],
		virtualCardOwner: "gomez",
		today: d("2026-12-08"),
		windowFrom: d("2026-11-25"),
		rollState: new Map(),
		rollCapDays: 3,
		...extra,
	});

describe("a pull holds what a person changed on a line the bank still shows pending", () => {
	it("keeps the edited amount and adds nothing, though neither the amount nor the name agrees", () => {
		const result = run({
			bankItems: [pending("b1", -4_500)],
			entries: [entry("e1", -5_200)],
			bankLinks: [link("b1", "e1")],
		});
		expect(result.adds).toEqual([]);
		expect(result.updates).toEqual([]);
		expect(result.counts).toMatchObject({ matched: 0, amountDiffers: 1, missing: 0, extra: 0 });
		expect(result.links).toEqual([]);
	});

	it("without the link the same line is added a second time (why the link exists)", () => {
		const result = run({ bankItems: [pending("b1", -4_500)], entries: [entry("e1", -5_200)] });
		expect(result.adds.map((a) => a.bank.id)).toEqual(["b1"]);
	});

	it("takes the bank's amount once the line posts, and marks the change", () => {
		const result = run({
			bankItems: [posted("b1", -4_500)],
			entries: [entry("e1", -5_200)],
			bankLinks: [link("b1", "e1")],
		});
		expect(result.adds).toEqual([]);
		expect(result.updates.map((u) => u.after)).toEqual([
			expect.objectContaining({
				status: "posted",
				amountCents: -4_500,
				previousAmountCents: -5_200,
				confirmed: false,
			}),
		]);
	});

	it("locks the line when it posts for the edited amount", () => {
		const result = run({
			bankItems: [posted("b1", -5_200)],
			entries: [entry("e1", -5_200)],
			bankLinks: [link("b1", "e1")],
		});
		expect(result.updates.map((u) => u.after)).toEqual([
			expect.objectContaining({ status: "posted", amountCents: -5_200, confirmed: true }),
		]);
	});

	it("finds a linked entry moved further off than matching looks", () => {
		const result = run({
			bankItems: [pending("b1", -4_500)],
			entries: [entry("e1", -4_500, { date: d("2027-01-20") })],
			bankLinks: [link("b1", "e1")],
		});
		expect(result.adds).toEqual([]);
	});

	it("goes to its own entry before another one with the same amount", () => {
		const result = run({
			bankItems: [pending("b1", -4_500)],
			entries: [entry("other", -4_500, { status: "charged", source: "typed" }), entry("e1", -5_200)],
			bankLinks: [link("b1", "e1")],
		});
		expect(result.updates.filter((u) => u.after.status === "pending")).toEqual([]);
		expect(result.counts).toMatchObject({ amountDiffers: 1, extra: 1 });
	});

	it("ignores a link to money going the other way, or to an entry that is gone", () => {
		for (const bankLinks of [[link("b1", "e1")], [link("b1", "nobody")]]) {
			const result = run({ bankItems: [pending("b1", -4_500)], entries: [entry("e1", 900)], bankLinks });
			expect(result.adds.map((a) => a.bank.id)).toEqual(["b1"]);
		}
	});

	it("keeps both parts of a split on their one entry while both are pending", () => {
		const result = run({
			bankItems: [pending("b1", -1_000), pending("b2", -2_000)],
			entries: [entry("e1", -3_500)],
			bankLinks: [link("b1", "e1"), link("b2", "e1")],
		});
		expect(result.adds).toEqual([]);
		expect(result.counts).toMatchObject({ matched: 2, missing: 0, extra: 0 });
	});

	it("leaves a split to the usual passes once a part has posted", () => {
		const result = run({
			bankItems: [posted("b1", -1_000), pending("b2", -2_000)],
			entries: [entry("e1", -3_500)],
			bankLinks: [link("b1", "e1"), link("b2", "e1")],
		});
		expect(result.counts.matched).toBe(0);
		expect(result.adds.length).toBeGreaterThan(0);
	});
});

describe("a known line's difference", () => {
	it("is the bank's amount less the entry's, with the days between them", () => {
		const match = reconcileMatch(
			[pending("b1", -4_500)],
			[entry("e1", -5_200)],
			{ from: d("2026-12-01"), to: d("2026-12-08"), today: d("2026-12-08") },
			{
				aliases: [],
				movements: [],
				words: {
					virtualCard: { start: "VCX", marker: "VCARDCO" },
					debitLeads: [],
					cardWord: "Card",
					placeCodes: [],
					transferWords: [],
				},
				accounts: [],
				mortgageWords: [],
			},
			new Map([["b1", "e1"]]),
		);
		expect(match.amountDiffers.map((p) => [p.diffCents, p.gapDays])).toEqual([[700, 1]]);
	});
});

describe("a pull remembers which entry a pending line is", () => {
	it("reports a new pairing, so a later edit or remove can be held", () => {
		const result = run({
			bankItems: [pending("b1", -4_500)],
			entries: [entry("e1", -4_500, { status: "charged", source: "typed" })],
		});
		expect(result.links).toEqual([{ bankLineId: "b1", entryId: "e1" }]);
	});

	it("reports a pairing that changed, and nothing for a posted line or a blank id", () => {
		expect(
			run({
				bankItems: [pending("b1", -4_500)],
				entries: [entry("e1", -4_500)],
				bankLinks: [link("b1", "old")],
			}).links,
		).toEqual([{ bankLineId: "b1", entryId: "e1" }]);
		expect(run({ bankItems: [posted("b1", -4_500)], entries: [entry("e1", -4_500)] }).links).toEqual([]);
		expect(run({ bankItems: [pending(" ", -4_500)], entries: [entry("e1", -4_500)] }).links).toEqual([]);
	});
});

describe("what a pull does not remember", () => {
	it("is a pending line paired with an entry the bank already posted and locked", () => {
		const result = run({
			bankItems: [pending("b1", -4_500)],
			entries: [entry("e1", -4_500, { status: "posted", confirmed: true })],
		});
		expect(result.links).toEqual([]);
	});

	it("except a removed line that has posted and found an entry: the removal is spent", () => {
		const result = run({
			bankItems: [posted("b1", -4_500)],
			entries: [entry("typed", -4_500, { status: "charged", source: "typed" })],
			bankLinks: [link("b1", "gone", true)],
		});
		expect(result.links).toEqual([{ bankLineId: "b1", entryId: "typed" }]);
	});
});

describe("a removed pending charge", () => {
	const removed = [link("b1", "gone", true)];

	it("is not added again while the bank still shows it pending, nor counted as one to add", () => {
		const result = run({ bankItems: [pending("b1", -4_500)], bankLinks: removed });
		expect(result.adds).toEqual([]);
		expect(result.counts).toMatchObject({ missing: 0, pending: 0 });
	});

	it("comes in when the bank posts it", () => {
		const result = run({ bankItems: [posted("b1", -4_500)], bankLinks: removed });
		expect(result.adds.map((a) => [a.entry.status, a.entry.amountCents])).toEqual([["posted", -4_500]]);
	});

	it("can still be taken by an entry typed for it, which is then linked in its place", () => {
		const result = run({
			bankItems: [pending("b1", -4_500)],
			entries: [entry("typed", -4_500, { status: "charged", source: "typed" })],
			bankLinks: removed,
		});
		expect(result.adds).toEqual([]);
		expect(result.links).toEqual([{ bankLineId: "b1", entryId: "typed" }]);
	});
});
