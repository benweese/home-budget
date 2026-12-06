import { describe, expect, it } from "vitest";
import {
	ledgerCanReorder,
	ledgerLinePlace,
	ledgerOrderOnto,
	ledgerOrderStep,
	ledgerReorderCheck,
	ledgerView,
	ledgerWithPlaces,
	withSortOrder,
	LEDGER_ORDER_WORDS,
	orderWithin,
	type ForecastEntry,
	type LedgerDay,
	type LedgerEntryFacts,
	type LedgerOrderMove,
	type LedgerReorderResult,
	type LedgerSnapshot,
} from "../src/index.ts";
import { d, ledgerOf, now, weekly } from "./ledger-fixture.ts";

/** The most lines a day's order can hold: written out so a change to the limit must change this test. */
const MAX_LINES_TEST = 200;

const groceries = weekly("groceries", "Groceries", 20_000);

const row = (
	id: string,
	date: string,
	amountCents: number,
	extra: Partial<ForecastEntry> = {},
): ForecastEntry => ({
	id,
	date: d(date),
	amountCents,
	status: "planned",
	note: `Note ${id}`,
	parts: [],
	...extra,
});
const typed = (id: string, extra: Partial<LedgerEntryFacts> = {}): LedgerEntryFacts => ({
	entryId: id,
	source: "typed",
	confirmed: false,
	createdBy: "gomez",
	...extra,
});

const DAY = "2026-12-04";
// The usual order of the day: money in first, then as stored: refund, a, b, secret, c, locked.
const entries: ForecastEntry[] = [
	row("a", DAY, -1_000, { note: "Alpha" }),
	row("b", DAY, -2_000, { note: "Bravo" }),
	row("secret", DAY, -3_000, { note: "Hidden gift" }),
	row("c", DAY, -4_000, { note: "Charlie" }),
	row("refund", DAY, 5_000, { note: "Refund" }),
	row("locked", DAY, -6_000, { status: "posted", note: "Grocer" }),
	row("elsewhere", "2026-12-07", -700, { note: "Other day" }),
];
const baseFacts: LedgerEntryFacts[] = [
	typed("a"),
	typed("b"),
	typed("secret", { privateBy: "morticia", createdBy: "morticia", ownerId: "morticia" }),
	typed("c"),
	typed("refund"),
	{ entryId: "locked", source: "bank", confirmed: true },
	typed("elsewhere"),
];

const snap = (
	places: Record<string, number> = {},
	more: ForecastEntry[] = [],
	viewerId = "gomez",
): LedgerSnapshot =>
	ledgerOf({
		entries: [...entries, ...more],
		facts: [
			...baseFacts.map((f) => {
				const place = places[f.entryId];
				return place === undefined ? f : { ...f, sortOrder: place };
			}),
			...more.map((e) => typed(e.id)),
		],
		envelopes: [groceries],
		viewerId,
	});

const dayOf = (snapshot: LedgerSnapshot, key = DAY, viewerNow = now): LedgerDay => {
	const found = ledgerView(snapshot, viewerNow, d(key)).columns.find((c) => c.key === key);
	if (found === undefined) throw new Error("no such column");
	return found;
};
const idsOf = (day: LedgerDay): string[] => day.entries.map((e) => e.id);

const moved = (m: LedgerOrderMove) => {
	if (!m.ok) throw new Error(`expected a move: ${JSON.stringify(m)}`);
	return m;
};
const planOf = (r: LedgerReorderResult) => {
	if (!r.ok) throw new Error(`expected a plan: ${JSON.stringify(r)}`);
	return r.plan;
};
const messageOf = (r: LedgerReorderResult): string => {
	if (r.ok || (r.kind !== "refused" && r.kind !== "stale"))
		throw new Error(`expected a refusal: ${JSON.stringify(r)}`);
	return r.message;
};

describe("orderWithin", () => {
	const items = ["x", "y", "z", "w"];
	it("leaves the usual order alone when no line has a place", () => {
		expect(orderWithin(items, () => undefined)).toEqual(items);
	});
	it("puts the lines with a place first, by place, and the rest after in the usual order", () => {
		const place: Record<string, number> = { z: 0, y: 1 };
		expect(orderWithin(items, (i) => place[i])).toEqual(["z", "y", "x", "w"]);
	});
	it("breaks a tie by the usual order", () => {
		expect(orderWithin(items, (i) => (i === "w" || i === "x" ? 3 : undefined))).toEqual(["x", "w", "y", "z"]);
	});
	it("gives a line placed 0 the first place (0 is a place, not none)", () => {
		expect(orderWithin(items, (i) => (i === "w" ? 0 : undefined))[0]).toBe("w");
	});
	it("never changes its input", () => {
		const copy = [...items];
		orderWithin(items, (i) => (i === "w" ? 0 : undefined));
		expect(items).toEqual(copy);
	});
});

describe("a day drawn with its order", () => {
	it("is in the usual order when nobody has ordered it", () => {
		const day = dayOf(snap());
		expect(idsOf(day)).toEqual(["refund", "a", "b", "secret", "c", "locked"]);
		expect(day.order.custom).toBe(false);
		expect(day.order.ids).toEqual(idsOf(day));
	});

	it("puts placed lines first, by place, and new lines after them", () => {
		const day = dayOf(snap({ c: 0, a: 1 }));
		expect(idsOf(day)).toEqual(["c", "a", "refund", "b", "secret", "locked"]);
		expect(day.order.custom).toBe(true);
	});

	it("puts a line added after the day was ordered at the end of the placed lines, never among them", () => {
		const added = row("new", DAY, -100, { note: "New one" });
		const day = dayOf(snap({ a: 0, b: 1, secret: 2, c: 3, refund: 4, locked: 5 }, [added]));
		expect(idsOf(day)).toEqual(["a", "b", "secret", "c", "refund", "locked", "new"]);
	});

	it("keeps a planned occurrence with no row after the placed lines", () => {
		const snapshot = {
			...snap({ c: 0 }),
			ledger: {
				...snap().ledger,
				recurring: [
					{
						id: "rent",
						name: "Rent",
						amountCents: -90_000,
						schedule: {
							unit: "month" as const,
							every: 1,
							day: 4,
							start: d("2026-01-01"),
							shift: "none" as const,
						},
					},
				],
			},
		};
		const day = dayOf(snapshot);
		expect(day.entries.at(-1)?.virtual).toBe(true);
		expect(day.order.ids).not.toContain(day.entries.at(-1)?.id);
		expect(idsOf(day).at(0)).toBe("c");
	});

	it("changes no money: the same totals and end-of-day balance in any order", () => {
		const usual = dayOf(snap());
		const ordered = dayOf(snap({ locked: 0, c: 1, secret: 2, b: 3, a: 4, refund: 5 }));
		expect(idsOf(ordered)).not.toEqual(idsOf(usual));
		expect(ordered.totals).toEqual(usual.totals);
		expect(ordered.end).toEqual(usual.end);
		expect(ordered.endWords).toBe(usual.endWords);
		expect(ordered.locked).toBe(usual.locked);
		expect(ordered.bar).toBe(usual.bar);
		const a = ledgerView(snap(), now, d(DAY));
		const b = ledgerView(snap({ locked: 0, c: 1, secret: 2, b: 3, a: 4, refund: 5 }), now, d(DAY));
		expect(b.header).toEqual(a.header);
		expect(b.danger).toEqual(a.danger);
		expect(b.envelopes).toEqual(a.envelopes);
		expect(b.columns.map((c) => c.end)).toEqual(a.columns.map((c) => c.end));
	});

	it("leaves every other day as it was", () => {
		const other = (s: LedgerSnapshot) => dayOf(s, "2026-12-07").entries.map((e) => e.id);
		expect(other(snap({ c: 0 }))).toEqual(other(snap()));
	});

	it("says which lines can be picked up: not another person's Private one", () => {
		const day = dayOf(snap());
		expect(day.order.movable).toEqual(["refund", "a", "b", "c", "locked"]);
		expect(day.order.available).toBe(true);
		const secret = day.entries.find((e) => e.id === "secret");
		expect(secret && ledgerCanReorder(secret)).toBe(false);
		const first = day.entries.at(0);
		expect(first && ledgerCanReorder(first)).toBe(true);
		expect(first && ledgerCanReorder({ ...first, virtual: true })).toBe(false);
	});

	it("offers reordering from two lines that can move", () => {
		const two = [row("p", "2026-12-08", -1), row("q", "2026-12-08", -2), row("r", "2026-12-08", -3)];
		const s = (list: ForecastEntry[]) =>
			ledgerOf({
				entries: list,
				facts: list.map((e) => (e.id === "r" ? typed(e.id, { privateBy: "morticia" }) : typed(e.id))),
				envelopes: [groceries],
			});
		expect(dayOf(s(two.slice(0, 2)), "2026-12-08").order.available).toBe(true);
		// Two lines, one of them another person's Private line: only one can move.
		expect(dayOf(s(two.filter((e) => e.id !== "q")), "2026-12-08").order.available).toBe(false);
	});

	it("offers no reordering for a day with fewer than two lines to move", () => {
		expect(dayOf(snap(), "2026-12-07").order.available).toBe(false);
		expect(dayOf(snap(), "2026-12-07").order.movable).toEqual(["elsewhere"]);
	});

	it("shows Morticia her own Private line as movable", () => {
		const day = dayOf(snap({}, [], "morticia"));
		expect(day.order.movable).toContain("secret");
	});

	it("tells where a line sits", () => {
		const day = dayOf(snap());
		expect(ledgerLinePlace(day, "a")).toBe("2 of 6");
		expect(ledgerLinePlace(day, "nope")).toBeUndefined();
	});
});

describe("moving one place", () => {
	const day = dayOf(snap());

	it("moves a line down one place among the lines that can move, and says so", () => {
		const m = moved(ledgerOrderStep(day, "refund", 1));
		expect(m.order).toEqual(["a", "refund", "b", "secret", "c", "locked"]);
		expect(m.words).toBe("Moved Refund down. It is now 2 of 6.");
		expect(m.place).toEqual({ position: 2, total: 6 });
	});

	it("moves a line up", () => {
		const m = moved(ledgerOrderStep(day, "b", -1));
		expect(m.order).toEqual(["refund", "b", "a", "secret", "c", "locked"]);
		expect(m.words).toBe("Moved Bravo up. It is now 2 of 6.");
	});

	it("moves the second line up to the top, and the one before the last down to the bottom", () => {
		const up = moved(ledgerOrderStep(day, "a", -1));
		expect(up.order).toEqual(["a", "refund", "b", "secret", "c", "locked"]);
		expect(up.place).toEqual({ position: 1, total: 6 });
		const down = moved(ledgerOrderStep(day, "c", 1));
		expect(down.order).toEqual(["refund", "a", "b", "secret", "locked", "c"]);
		expect(down.place).toEqual({ position: 6, total: 6 });
	});

	it("steps over another person's Private line, which keeps its place", () => {
		const down = moved(ledgerOrderStep(day, "b", 1));
		expect(down.order).toEqual(["refund", "a", "c", "secret", "b", "locked"]);
		expect(down.order.indexOf("secret")).toBe(3);
		expect(down.words).toBe("Moved Bravo down. It is now 5 of 6.");
		const up = moved(ledgerOrderStep(day, "c", -1));
		expect(up.order).toEqual(["refund", "a", "c", "secret", "b", "locked"]);
	});

	it("says it can't go further at either end and changes nothing", () => {
		expect(ledgerOrderStep(day, "refund", -1)).toEqual({
			ok: false,
			kind: "end",
			words: "Refund can't go any higher.",
		});
		expect(ledgerOrderStep(day, "locked", 1)).toEqual({
			ok: false,
			kind: "end",
			words: "Grocer can't go any lower.",
		});
	});

	it("moves a Posted and locked line too: only its place changes", () => {
		const m = moved(ledgerOrderStep(day, "locked", -1));
		expect(m.order).toEqual(["refund", "a", "b", "secret", "locked", "c"]);
	});

	it("does nothing for a line it can't move or doesn't know", () => {
		expect(ledgerOrderStep(day, "secret", 1)).toEqual({ ok: false, kind: "same" });
		expect(ledgerOrderStep(day, "nope", 1)).toEqual({ ok: false, kind: "same" });
	});
});

describe("dropping a line on another", () => {
	const day = dayOf(snap());

	it("takes that line's place and shifts the ones between along", () => {
		const up = moved(ledgerOrderOnto(day, "c", "a"));
		expect(up.order).toEqual(["refund", "c", "a", "secret", "b", "locked"]);
		expect(up.words).toBe("Moved Charlie up. It is now 2 of 6.");
		const down = moved(ledgerOrderOnto(day, "refund", "c"));
		expect(down.order).toEqual(["a", "b", "c", "secret", "refund", "locked"]);
		expect(down.words).toBe("Moved Refund down. It is now 5 of 6.");
	});

	it("ignores a drop on itself, on a line that holds its place, and on a line that isn't there", () => {
		expect(ledgerOrderOnto(day, "a", "a")).toEqual({ ok: false, kind: "same" });
		expect(ledgerOrderOnto(day, "a", "secret")).toEqual({ ok: false, kind: "same" });
		expect(ledgerOrderOnto(day, "a", "nope")).toEqual({ ok: false, kind: "same" });
		expect(ledgerOrderOnto(day, "secret", "a")).toEqual({ ok: false, kind: "same" });
	});

	it("counts a planned occurrence with no row when it says where a line is now", () => {
		const withRent = dayOf({
			...snap(),
			ledger: {
				...snap().ledger,
				recurring: [
					{
						id: "rent",
						name: "Rent",
						amountCents: -90_000,
						schedule: {
							unit: "month" as const,
							every: 1,
							day: 4,
							start: d("2026-01-01"),
							shift: "none" as const,
						},
					},
				],
			},
		});
		const m = moved(ledgerOrderStep(withRent, "refund", 1));
		expect(m.place.total).toBe(7);
		expect(m.words).toBe("Moved Refund down. It is now 2 of 7.");
	});
});

describe("checking a reorder", () => {
	const snapshot = snap();
	const ids = dayOf(snapshot).order.ids;
	const check = (order: readonly string[] | undefined, expected: readonly string[] = ids, day = DAY) =>
		ledgerReorderCheck(snapshot, { day, expected, order }, now);

	it("plans one place for each line, counted from 0, and says the day", () => {
		const order = ["a", "refund", "b", "secret", "c", "locked"];
		const plan = planOf(check(order));
		expect(plan.day).toBe(DAY);
		expect(plan.usual).toBe(false);
		expect(plan.places).toEqual(order.map((entryId, sortOrder) => ({ entryId, sortOrder })));
		expect(plan.confirmation).toBe("Reordered Fri Dec 4.");
	});

	it("does nothing when the day is already in that order", () => {
		expect(check(ids)).toEqual({ ok: false, kind: "same" });
	});

	it("is stale when the day isn't as the page drew it", () => {
		const stale = check(
			["a", "refund", "b", "secret", "c", "locked"],
			["refund", "b", "a", "secret", "c", "locked"],
		);
		expect(stale).toEqual({ ok: false, kind: "stale", message: LEDGER_ORDER_WORDS.stale });
		expect(messageOf(check(ids, ids.slice(1)))).toBe(LEDGER_ORDER_WORDS.stale);
		expect(messageOf(check(ids, ids.slice(0, -1)))).toBe(LEDGER_ORDER_WORDS.stale);
		expect(check(ids, [...ids, "ghost"]).ok).toBe(false);
	});

	it("refuses an order that isn't the day's lines, each once", () => {
		const bad = "Not reordered. That order doesn't match the day's lines.";
		expect(messageOf(check(ids.slice(1)))).toBe(bad);
		expect(messageOf(check([...ids.slice(1), "ghost"]))).toBe(bad);
		expect(messageOf(check([...ids.slice(1), "a"]))).toBe(bad);
		expect(messageOf(check([...ids, "a"]))).toBe(bad);
	});

	it("refuses to move a line that isn't the viewer's to move", () => {
		const message = messageOf(check(["refund", "a", "secret", "b", "c", "locked"]));
		expect(message).toBe("Not reordered. A line you can't move has to stay where it is.");
	});

	it("lets a Posted and locked line be put anywhere", () => {
		expect(planOf(check(["locked", "refund", "a", "secret", "b", "c"])).places.at(0)).toEqual({
			entryId: "locked",
			sortOrder: 0,
		});
	});

	it("accepts the first and the last day of the ledger", () => {
		for (const day of ["2026-11-05", "2027-04-02"]) {
			const two = [row(`${day}-x`, day, -1), row(`${day}-y`, day, -2)];
			const s = ledgerOf({ entries: two, facts: two.map((e) => typed(e.id)), envelopes: [groceries] });
			const both = dayOf(s, day).order.ids;
			expect(ledgerReorderCheck(s, { day, expected: both, order: [...both].reverse() }, now).ok, day).toBe(
				true,
			);
		}
	});

	it("refuses a date that isn't a real day or isn't written the usual way", () => {
		const isnt = "Not reordered. That day isn't on the ledger.";
		expect(messageOf(check(ids, ids, "2026-12-32"))).toBe(isnt);
		expect(messageOf(check(ids, ids, "2026-12-4"))).toBe(isnt);
		expect(messageOf(check(ids, ids, "2026-11-04"))).toBe(isnt);
		expect(messageOf(check(ids, ids, "2027-04-03"))).toBe(isnt);
	});

	it("refuses a day that isn't a column of the ledger", () => {
		const isnt = "Not reordered. That day isn't on the ledger.";
		expect(messageOf(check(ids, ids, "2026-11-28"))).toBe(isnt); // a Saturday already folded into Monday
		expect(messageOf(check(ids, ids, "2026-02-30"))).toBe(isnt);
		expect(messageOf(check(ids, ids, "2027-12-04"))).toBe(isnt);
		expect(messageOf(check(ids, ids, "2025-01-01"))).toBe(isnt);
		expect(messageOf(check(ids, ids, "nonsense"))).toBe(isnt);
	});

	it("clears the places when asked for the usual order, and does nothing when there is none", () => {
		expect(check(undefined)).toEqual({ ok: false, kind: "same" });
		const ordered = snap({ c: 0, a: 1 });
		const orderedIds = dayOf(ordered).order.ids;
		const plan = planOf(ledgerReorderCheck(ordered, { day: DAY, expected: orderedIds }, now));
		expect(plan.usual).toBe(true);
		expect(plan.confirmation).toBe("Back in the usual order.");
		expect(plan.places).toEqual(orderedIds.map((entryId) => ({ entryId, sortOrder: null })));
	});

	it("is stale for a reset of a day that changed too", () => {
		const ordered = snap({ c: 0, a: 1 });
		expect(ledgerReorderCheck(ordered, { day: DAY, expected: ids }, now).ok).toBe(false);
	});

	it("refuses a day with more lines than an order can hold", () => {
		const many = Array.from({ length: MAX_LINES_TEST + 1 }, (_, i) => row(`m${String(i)}`, "2026-12-08", -1));
		const big = ledgerOf({ entries: many, facts: many.map((e) => typed(e.id)), envelopes: [groceries] });
		const bigIds = dayOf(big, "2026-12-08").order.ids;
		const reversed = [...bigIds].reverse();
		expect(
			messageOf(ledgerReorderCheck(big, { day: "2026-12-08", expected: bigIds, order: reversed }, now)),
		).toBe("Not reordered. That day has too many lines to put in order.");
		const edge = ledgerOf({
			entries: many.slice(1),
			facts: many.slice(1).map((e) => typed(e.id)),
			envelopes: [groceries],
		});
		const edgeIds = dayOf(edge, "2026-12-08").order.ids;
		expect(edgeIds).toHaveLength(MAX_LINES_TEST);
		expect(
			ledgerReorderCheck(edge, { day: "2026-12-08", expected: edgeIds, order: [...edgeIds].reverse() }, now)
				.ok,
		).toBe(true);
	});

	it("checks on the viewer's own day: Morticia can move her own Private line", () => {
		const hers = snap({}, [], "morticia");
		const herIds = dayOf(hers).order.ids;
		const order = ["secret", ...herIds.filter((id) => id !== "secret")];
		expect(ledgerReorderCheck(hers, { day: DAY, expected: herIds, order }, now).ok).toBe(true);
	});
});

describe("showing places before the server has answered", () => {
	it("sets and takes away places and changes nothing else", () => {
		const base = snap();
		const placed = ledgerWithPlaces(base, [
			{ entryId: "c", sortOrder: 0 },
			{ entryId: "a", sortOrder: 1 },
		]);
		expect(idsOf(dayOf(placed))).toEqual(["c", "a", "refund", "b", "secret", "locked"]);
		expect(placed.ledger).toBe(base.ledger);
		// One fact for each line, so the place it holds is the only one there is.
		expect(placed.entryFacts).toHaveLength(base.entryFacts.length);
		expect(placed.entryFacts.find((f) => f.entryId === "b")).toEqual(
			base.entryFacts.find((f) => f.entryId === "b"),
		);
		expect(placed.entryFacts.find((f) => f.entryId === "c")).toMatchObject({
			createdBy: "gomez",
			sortOrder: 0,
		});
		const cleared = ledgerWithPlaces(placed, [
			{ entryId: "c", sortOrder: null },
			{ entryId: "a", sortOrder: null },
		]);
		expect(idsOf(dayOf(cleared))).toEqual(idsOf(dayOf(base)));
		expect(cleared.entryFacts.every((f) => f.sortOrder === undefined)).toBe(true);
	});

	it("gives a line that has no facts a fact to hold its place, and has no place to take away from one", () => {
		const bare = { ...snap(), entryFacts: [] };
		const placed = ledgerWithPlaces(bare, [
			{ entryId: "b", sortOrder: 0 },
			{ entryId: "a", sortOrder: null },
		]);
		expect(placed.entryFacts).toEqual([{ entryId: "b", source: "typed", confirmed: false, sortOrder: 0 }]);
	});
});

describe("withSortOrder", () => {
	const fact = { entryId: "a", source: "typed" as const, confirmed: false, sortOrder: 4 };
	it("sets a place, replaces one and takes one away, without touching the original", () => {
		expect(withSortOrder({ entryId: "a", source: "typed", confirmed: false }, 2)).toEqual({
			entryId: "a",
			source: "typed",
			confirmed: false,
			sortOrder: 2,
		});
		expect(withSortOrder(fact, 0)).toEqual({ ...fact, sortOrder: 0 });
		for (const none of [null, undefined]) {
			const cleared = withSortOrder(fact, none);
			expect("sortOrder" in cleared).toBe(false);
			expect(cleared).toEqual({ entryId: "a", source: "typed", confirmed: false });
		}
		expect(fact.sortOrder).toBe(4);
	});
});
