import { beforeEach, describe, expect, it } from "vitest";
import {
	FLAG_LIMITS,
	FLAG_RULES,
	computeFlags,
	flagId,
	flagsFor,
	stableHash,
	type FlagEntry,
} from "../../src/index.ts";
import {
	flagAskBodySchema,
	flagDismissBodySchema,
	flagWriteAnswerSchema,
	flagsViewSchema,
} from "../../src/wire.ts";
import { TODAY, ago, bill, charge, d, history, input, resetIds, weekly } from "./support.ts";

beforeEach(resetIds);

const NOW = new Date("2026-12-03T20:00:00Z");
const options = (over = {}) => ({
	viewerId: "gomez",
	viewerIsAdmin: true,
	dismissed: new Set<string>(),
	now: NOW,
	timeZone: "America/New_York",
	...over,
});

/** One of each rule, planted in a small household. */
function planted(): ReturnType<typeof input> {
	const entries: FlagEntry[] = [
		charge(ago(100), 500, "Anchor Co"),
		...history("Graveside Grocer", [2800, 2900, 3000, 3200]),
		charge(ago(1), 8700, "Graveside Grocer"),
		charge(ago(2), -150_000, "Crypt Revenue Refund"),
		charge(ago(2), 4250, "Raven Eats"),
		charge(ago(2), 4250, "Raven Eats"),
		charge(ago(28), 999, "Crypt Streaming"),
		charge(ago(1), 999, "Crypt Streaming"),
		charge("2026-12-01", 20000, "Graveside Grocer", { parts: [{ envelopeId: "groceries", cents: 20000 }] }),
		charge(ago(33), 1000, "Gargoyle Gazette", { recurring: { itemId: "gazette", scheduled: ago(33) } }),
		charge(ago(3), 1500, "Gargoyle Gazette", { recurring: { itemId: "gazette", scheduled: ago(3) } }),
		// The electric bill was paid in September and October, so November is only late; the gym was paid never, so it probably ended.
		...["2026-09-20", "2026-10-20"].map((date) =>
			charge(date, 51350, "Electric", { recurring: { itemId: "electric", scheduled: d(date) } }),
		),
	];
	return input({
		entries,
		recurring: [
			bill("electric", "Electric", 51350),
			bill("gym", "Gargoyle Gym", 61200, { kind: "subscription" }),
			bill("gazette", "Gargoyle Gazette", 1000, { kind: "subscription" }),
			bill("plates", "Hearse registration", 60000, {
				schedule: { unit: "year", every: 1, day: 15, start: d("2025-02-01"), shift: "none" },
			}),
		],
		envelopes: [weekly("groceries", "Groceries", 22500)],
		canaryHits: [{ id: "1", date: ago(0), prefix: "fak" }],
		bankTroubles: [{ accountId: "a1", institution: null, name: "Vault", state: "stuck", since: ago(7) }],
		marks: [{ id: "7", entryId: "e001", markedBy: "gomez", markedByName: "Gomez", markedOn: ago(0) }],
		missedPayments: [{ debtId: "card-a", debtName: "Card A", dueDate: ago(9), monthlyCents: 8000 }],
		closedCardCharges: [
			{
				debtId: "card-a",
				debtName: "Card A",
				lineId: "l1",
				day: ago(2),
				amountCents: -1200,
				description: "SHOP",
			},
		],
	});
}

describe("computeFlags", () => {
	it("runs every rule once over one input and sorts: high first, then the newest day, then the id", () => {
		const flags = computeFlags(planted());
		expect(new Set(flags.map((f) => f.rule))).toEqual(new Set(FLAG_RULES));
		const rank = { high: 2, medium: 1, low: 0 };
		for (let i = 1; i < flags.length; i++) {
			const [a, b] = [flags[i - 1], flags[i]];
			if (a === undefined || b === undefined) continue;
			const key = (f: typeof a): [number, string] => [rank[f.severity], f.date];
			const [ka, kb] = [key(a), key(b)];
			expect(ka[0] > kb[0] || (ka[0] === kb[0] && (ka[1] > kb[1] || (ka[1] === kb[1] && a.id < b.id)))).toBe(
				true,
			);
		}
	});

	it("is deterministic: the same input gives the same flags, ids included, however the entries are ordered", () => {
		const a = computeFlags(planted());
		resetIds();
		const shuffled = planted();
		const b = computeFlags({ ...shuffled, entries: shuffled.entries.toReversed() });
		expect(b.map((f) => f.id).toSorted()).toEqual(a.map((f) => f.id).toSorted());
	});

	it("raises nothing for an empty household", () => {
		expect(computeFlags(input())).toEqual([]);
	});

	it("hashes to a short stable id: the same text, the same hash; any change, a different one", () => {
		expect(stableHash("a")).toBe(stableHash("a"));
		expect(stableHash("a")).not.toBe(stableHash("b"));
		expect(stableHash("")).toMatch(/^[0-9a-z]{11}$/);
		expect(flagId("big-charge", "x")).not.toBe(flagId("double-charge", "x"));
		expect(flagId("big-charge", "x")).not.toBe(flagId("big-charge", "x", "y"));
		expect(flagId("big-charge", "x", "y")).not.toBe(flagId("big-charge", "xy"));
	});

	it("takes its numbers from one table that a caller can replace", () => {
		const strict = { ...FLAG_LIMITS, bigCharge: { ...FLAG_LIMITS.bigCharge, timesTenths: 100 } };
		expect(computeFlags(planted(), { limits: strict }).some((f) => f.rule === "big-charge")).toBe(false);
		expect(computeFlags(planted()).some((f) => f.rule === "big-charge")).toBe(true);
	});
});

/** The planted flags as `flagsFor` counts them: the gym's "hasn't shown up" flag gives way to its "Probably ended?" question (MR-391). */
const shown = () =>
	computeFlags(planted()).filter((f) => !(f.rule === "missing-bill" && f.subject.recurringId === "gym"));

describe("flagsFor", () => {
	it("filters the dismissed ones and counts them", () => {
		const raw = shown();
		const view = flagsFor(raw, options({ dismissed: new Set([raw[0]?.id ?? ""]) }));
		expect(view.flags).toHaveLength(raw.length - 1);
		expect(view.flags.map((f) => f.id)).not.toContain(raw[0]?.id);
		expect(view).toMatchObject({ dismissedCount: 1, moreCount: 0, today: TODAY });
	});

	it("caps what is shown, after the dismissed are out, and says how many more", () => {
		const raw = shown();
		expect(raw.length).toBeGreaterThan(3);
		const view = flagsFor(raw, options({ maxFlags: 3 }));
		expect(view.flags).toHaveLength(3);
		expect(view.moreCount).toBe(raw.length - 3);
		const next = flagsFor(
			raw,
			options({ maxFlags: 3, dismissed: new Set(raw.slice(0, 2).map((f) => f.id)) }),
		);
		expect(next.flags.map((f) => f.id)).toEqual(raw.slice(2, 5).map((f) => f.id));
		expect(next.moreCount).toBe(raw.length - 2 - 3);
	});

	it("says when it checked, on the household's clock, and what an empty list says", () => {
		const view = flagsFor([], options());
		expect(view.flags).toEqual([]);
		expect(view.checkedText).toBe("Checked today, 3:00 PM.");
		expect(view.emptyText).toBe("Nothing looks off.");
	});

	it("never carries a private name for another person, in any field, and keeps the amount", () => {
		const entries = [
			charge(ago(100), 500, "Anchor Co"),
			...history("Hidden Boutique", [3000, 3000, 3000]),
			charge(ago(1), 9000, "Hidden Boutique", { privateBy: "morticia" }),
			charge(ago(2), 4250, "Hidden Boutique", { parts: [{ envelopeId: "gift", cents: 4250 }] }),
			charge(ago(2), 4250, "Hidden Boutique", { parts: [{ envelopeId: "gift", cents: 4250 }] }),
		];
		const envelopes = [{ ...weekly("gift", "Surprise party", 22500), private: true, createdBy: "morticia" }];
		const raw = computeFlags(input({ entries, envelopes }));
		expect(raw.length).toBeGreaterThanOrEqual(2);
		const mine = flagsFor(raw, options({ viewerIsAdmin: true, viewerId: "gomez" }));
		const text = JSON.stringify(mine);
		for (const secret of ["Hidden", "Boutique", "Surprise", '"gift"']) expect(text).not.toContain(secret);
		expect(mine.flags.every((f) => f.hidden)).toBe(true);
		expect(mine.flags.every((f) => f.amountCents < 0)).toBe(true);
		const hers = flagsFor(raw, options({ viewerIsAdmin: true, viewerId: "morticia" }));
		expect(JSON.stringify(hers)).toContain("Hidden Boutique");
		expect(hers.flags.every((f) => !f.hidden)).toBe(true);
	});

	it("hides from a viewer when ANY private owner is somebody else (a pair with one private charge)", () => {
		const entries = [
			charge(ago(2), 4250, "Hidden Boutique", { privateBy: "morticia" }),
			charge(ago(2), 4250, "Hidden Boutique"),
		];
		const raw = computeFlags(input({ entries }));
		expect(flagsFor(raw, options({ viewerIsAdmin: true, viewerId: "gomez" })).flags[0]?.hidden).toBe(true);
		expect(flagsFor(raw, options({ viewerIsAdmin: true, viewerId: "morticia" })).flags[0]?.hidden).toBe(
			false,
		);
	});

	it("a flag that nobody made private is the same for both people", () => {
		const raw = computeFlags(planted());
		expect(flagsFor(raw, options({ viewerIsAdmin: true, viewerId: "gomez" })).flags).toEqual(
			flagsFor(raw, options({ viewerIsAdmin: true, viewerId: "morticia" })).flags,
		);
	});
});

describe("an ask to the admin (MR-282)", () => {
	const priceRaw = () => computeFlags(planted()).filter((f) => f.rule === "price-up");

	it("says who asked, and whether that is the person it is sent to; no ask leaves the field out", () => {
		const raw = priceRaw();
		expect(raw).toHaveLength(1);
		const id = raw[0]?.id ?? "";
		const asked = new Map([[id, { byId: "morticia", byName: "Morticia" }]]);
		expect(flagsFor(raw, options({ viewerIsAdmin: true, viewerId: "gomez" })).flags[0]).not.toHaveProperty(
			"asked",
		);
		expect(flagsFor(raw, options({ viewerIsAdmin: true, viewerId: "gomez", asked })).flags[0]?.asked).toEqual(
			{
				byName: "Morticia",
				byYou: false,
			},
		);
		expect(
			flagsFor(raw, options({ viewerIsAdmin: true, viewerId: "morticia", asked })).flags[0]?.asked,
		).toEqual({
			byName: "Morticia",
			byYou: true,
		});
	});

	it("an ask for another flag changes nothing, and a private flag keeps its ask with its names withheld", () => {
		const raw = priceRaw();
		const other = new Map([["flag-price-up-00000000000", { byId: "morticia", byName: "Morticia" }]]);
		expect(flagsFor(raw, options({ asked: other })).flags[0]).not.toHaveProperty("asked");
		const hiddenRaw = raw.map((flag) => ({ ...flag, privateOwners: ["morticia"] }));
		const asked = new Map([[raw[0]?.id ?? "", { byId: "morticia", byName: "Morticia" }]]);
		const flag = flagsFor(hiddenRaw, options({ viewerIsAdmin: true, viewerId: "gomez", asked })).flags[0];
		expect(flag?.hidden).toBe(true);
		expect(flag?.asked?.byName).toBe("Morticia");
		expect(flag).not.toHaveProperty("name");
	});

	it("the wire takes the ask on a flag, and an ask body is a flag id and a request id only", () => {
		const raw = priceRaw();
		const asked = new Map([[raw[0]?.id ?? "", { byId: "morticia", byName: "Morticia" }]]);
		const view = flagsFor(raw, options({ asked }));
		expect(flagsViewSchema.parse(view)).toEqual(view);
		const id = raw[0]?.id ?? "";
		expect(flagAskBodySchema.parse({ flagId: id, requestId: "req-12345678" })).toEqual({
			flagId: id,
			requestId: "req-12345678",
		});
		for (const bad of [
			{ flagId: "x", requestId: "req-12345678" },
			{ flagId: id, requestId: "short" },
			{ flagId: id, requestId: "req-12345678", extra: true },
			{ flagId: id },
		])
			expect(() => flagAskBodySchema.parse(bad)).toThrow();
		const badView = { ...view, flags: [{ ...view.flags[0], asked: { byName: "", byYou: true } }] };
		expect(() => flagsViewSchema.parse(badView)).toThrow();
	});
});

describe("a household's ordinary month", () => {
	it("raises nothing for bills that post on their schedule, linked or not, and a weekly shop of changing size", () => {
		const rent = bill("rent", "Crypt rent", 90000, {
			schedule: { unit: "month", every: 1, day: 1, start: d("2026-01-01"), shift: "none" },
		});
		const phone = bill("phone", "Phone company", 6500, {
			schedule: { unit: "month", every: 1, day: 2, start: d("2026-01-01"), shift: "none" },
		});
		const entries: FlagEntry[] = [
			// Rent posts linked to its item, the first of each month: Oct 1, Nov 1, Dec 1.
			...["2026-10-01", "2026-11-01", "2026-12-01"].map((day) =>
				charge(day, 90000, "Crypt rent", { recurring: { itemId: "rent", scheduled: d(day) } }),
			),
			// The phone bill was never linked, but carries the item's own name and falls on the 2nd.
			...["2026-09-02", "2026-10-02", "2026-11-02", "2026-12-02"].map((day) =>
				charge(day, 6500, "Phone company"),
			),
			// Groceries of changing size.
			...history("Graveside Grocer", [4100, 5200, 3900, 4600, 4800]),
		];
		expect(computeFlags(input({ entries, recurring: [rent, phone] }))).toEqual([]);
	});
});

describe("the wire", () => {
	it("parses what flagsFor makes, for every rule, and nothing extra", () => {
		const view = flagsFor(computeFlags(planted()), options());
		expect(flagsViewSchema.parse(view)).toEqual(view);
		expect(() => flagsViewSchema.parse({ ...view, extra: 1 })).toThrow();
		expect(() => flagsViewSchema.parse({ ...view, flags: [{ ...view.flags[0], id: "nope" }] })).toThrow();
	});

	it("checks a dismiss body: a flag id, a request id, an optional real day", () => {
		const id = flagId("big-charge", "e1");
		expect(flagDismissBodySchema.parse({ flagId: id, requestId: "req-12345678" })).toEqual({
			flagId: id,
			requestId: "req-12345678",
		});
		expect(
			flagDismissBodySchema.parse({ flagId: id, requestId: "req-12345678", snoozeUntil: "2026-12-10" })
				.snoozeUntil,
		).toBe(d("2026-12-10"));
		for (const bad of [
			{ flagId: "x", requestId: "req-12345678" },
			{ flagId: id, requestId: "short" },
			{ flagId: id, requestId: "req-12345678", snoozeUntil: "2026-02-31" },
			{ flagId: id, requestId: "req-12345678", extra: true },
			{ flagId: id },
		])
			expect(() => flagDismissBodySchema.parse(bad)).toThrow();
		expect(flagWriteAnswerSchema.parse({ kind: "unknown", message: "No such flag." }).kind).toBe("unknown");
	});
});
