import { describe, expect, it } from "vitest";
import {
	ledgerOrderTo,
	ledgerPlaceCheck,
	ledgerPlaceForm,
	ledgerView,
	LEDGER_PLACE_WORDS,
	type ForecastEntry,
	type LedgerDay,
	type LedgerEntryFacts,
	type LedgerOrderMove,
	type LedgerPlaceResult,
	type LedgerSnapshot,
} from "../src/index.ts";
import { d, ledgerOf, now, weekly } from "./ledger-fixture.ts";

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
const OTHER = "2026-12-03";
// The usual order of Dec 4: refund, a, b, secret, c, locked. Dec 3 holds x and y (usual order x, y).
const entries: ForecastEntry[] = [
	row("a", DAY, -1_000, { note: "Alpha" }),
	row("b", DAY, -2_000, { note: "Bravo" }),
	row("secret", DAY, -3_000, { note: "Hidden gift" }),
	row("c", DAY, -4_000, { note: "Charlie" }),
	row("refund", DAY, 5_000, { note: "Refund" }),
	row("locked", DAY, -6_000, { status: "posted", note: "Grocer" }),
	row("x", OTHER, -700, { note: "Xylophone" }),
	row("y", OTHER, -800, { note: "Yarn" }),
	row("bankmon", OTHER, -900, { status: "posted", note: "Bank Monday" }),
];
const facts: LedgerEntryFacts[] = [
	typed("a"),
	typed("b"),
	typed("secret", { privateBy: "morticia", createdBy: "morticia", ownerId: "morticia" }),
	typed("c"),
	typed("refund"),
	{ entryId: "locked", source: "bank", confirmed: true },
	typed("x"),
	typed("y"),
	{ entryId: "bankmon", source: "bank", confirmed: true },
];
const snap = (places: Record<string, number> = {}, viewerId = "gomez"): LedgerSnapshot =>
	ledgerOf({
		entries,
		facts: facts.map((f) => {
			const place = places[f.entryId];
			return place === undefined ? f : { ...f, sortOrder: place };
		}),
		envelopes: [groceries],
		viewerId,
	});

const columns = (snapshot: LedgerSnapshot, focus = DAY): readonly LedgerDay[] =>
	ledgerView(snapshot, now, d(focus)).columns;
const dayOf = (snapshot: LedgerSnapshot, key = DAY): LedgerDay => {
	const found = columns(snapshot, key).find((c) => c.key === key);
	if (found === undefined) throw new Error("no such column");
	return found;
};
const moved = (m: LedgerOrderMove) => {
	if (!m.ok) throw new Error(`expected a move: ${JSON.stringify(m)}`);
	return m;
};
const placed = (r: LedgerPlaceResult) => {
	if (!r.ok) throw new Error(`expected a plan: ${JSON.stringify(r)}`);
	return r;
};
const form = (snapshot: LedgerSnapshot, id: string, pick = {}) => {
	const f = ledgerPlaceForm(columns(snapshot), id, pick);
	if (f === undefined) throw new Error("no form");
	return f;
};

describe("ledgerOrderTo: a line to a place in its own day", () => {
	const day = dayOf(snap());

	it("puts a line at the top, at a middle place and at the end, and says where it is", () => {
		const top = moved(ledgerOrderTo(day, "c", 1));
		// Another person's Private line (Hidden gift) holds its fourth place whatever moves around it.
		expect(top.order).toEqual(["c", "refund", "a", "secret", "b", "locked"]);
		expect(top.words).toBe("Moved Charlie to Fri Dec 4, position 1 of 6.");
		const mid = moved(ledgerOrderTo(day, "refund", 3));
		expect(mid.order).toEqual(["a", "b", "refund", "secret", "c", "locked"]);
		expect(mid.place).toEqual({ position: 3, total: 6 });
		const end = moved(ledgerOrderTo(day, "a", 6));
		expect(end.order).toEqual(["refund", "b", "c", "secret", "locked", "a"]);
		expect(end.words).toBe("Moved Alpha to Fri Dec 4, position 6 of 6.");
	});

	it("takes the end for a place past it and the top for a place before it", () => {
		expect(moved(ledgerOrderTo(day, "a", 99)).place.position).toBe(6);
		expect(moved(ledgerOrderTo(day, "c", 0)).place.position).toBe(1);
		expect(moved(ledgerOrderTo(day, "c", -4)).place.position).toBe(1);
	});

	it("leaves another person's Private line in its place and says where the line really landed", () => {
		// "secret" holds place 4. Asking for the place just before it lands the line before it, just after it lands after it.
		const before = moved(ledgerOrderTo(day, "refund", 4));
		expect(before.order).toEqual(["a", "b", "refund", "secret", "c", "locked"]);
		expect(before.place.position).toBe(3);
		expect(before.words).toBe("Moved Refund to Fri Dec 4, position 3 of 6.");
		const after = moved(ledgerOrderTo(day, "refund", 5));
		expect(after.order).toEqual(["a", "b", "c", "secret", "refund", "locked"]);
		expect(after.order.indexOf("secret")).toBe(3);
		expect(after.words).toBe("Moved Refund to Fri Dec 4, position 5 of 6.");
	});

	it("does nothing when the line is already there, isn't movable or isn't in the day", () => {
		expect(ledgerOrderTo(day, "a", 2)).toEqual({ ok: false, kind: "same" });
		expect(ledgerOrderTo(day, "secret", 1)).toEqual({ ok: false, kind: "same" });
		expect(ledgerOrderTo(day, "nope", 1)).toEqual({ ok: false, kind: "same" });
	});

	it("moves a Posted and locked line too (only its place changes)", () => {
		expect(moved(ledgerOrderTo(day, "locked", 1)).order.at(0)).toBe("locked");
	});
});

describe("ledgerPlaceForm", () => {
	it("starts on the line's own day and place", () => {
		const f = form(snap(), "b");
		expect(f.dayKey).toBe(DAY);
		expect(f.position).toBe(3);
		expect(f.unchanged).toBe(true);
		expect(f.positions.map((p) => p.value)).toEqual(["1", "2", "3", "4", "5", "6"]);
		expect(f.unlisted).toBe("");
		expect(f.positions.at(0)?.label).toBe("1 of 6, first");
		expect(f.positions.at(2)?.label).toBe("3 of 6, after Alpha");
	});

	it("lists every day on show, and the end of another day is the default place there", () => {
		const f = form(snap(), "b", { dayKey: OTHER });
		expect(f.dayKey).toBe(OTHER);
		expect(f.days.length).toBeGreaterThanOrEqual(2);
		// Dec 3 holds three lines, so the line can take any of four places and starts at the end.
		expect(f.positions.map((p) => p.value)).toEqual(["1", "2", "3", "4"]);
		expect(f.position).toBe(4);
		expect(f.unchanged).toBe(false);
		expect(f.positions.at(3)?.label).toBe("4 of 4, after Bank Monday");
	});

	it("keeps a place that was picked on that day, and clamps one that doesn't exist", () => {
		expect(form(snap(), "b", { dayKey: OTHER, position: 2 }).position).toBe(2);
		expect(form(snap(), "b", { dayKey: OTHER, position: 40 }).position).toBe(4);
		expect(form(snap(), "b", { dayKey: OTHER, position: 0 }).position).toBe(1);
		// A place picked for another day isn't carried over to this one.
		expect(form(snap(), "b", { position: 2 }).position).toBe(2);
	});

	it("falls back to the line's own day for a day that isn't a choice", () => {
		expect(form(snap(), "b", { dayKey: "2099-01-01" }).dayKey).toBe(DAY);
		expect(form(snap(), "b", { dayKey: "nonsense" }).dayKey).toBe(DAY);
	});

	it("gives a line that can't leave its day only that day, with the reason on the others", () => {
		const f = form(snap(), "locked", { dayKey: OTHER });
		expect(f.dayKey).toBe(DAY);
		const other = f.days.find((x) => x.key === OTHER);
		expect(other?.available).toBe(false);
		expect(other?.reason).toBe(LEDGER_PLACE_WORDS.cantLeave);
		expect(f.unlisted).toContain(`Thu Dec 3 (${LEDGER_PLACE_WORDS.cantLeave})`);
		expect(f.unlisted.startsWith("Not listed: ")).toBe(true);
		expect(f.unlisted.endsWith(".")).toBe(true);
	});

	it("has no form for another person's Private line or a planned occurrence with no row", () => {
		expect(ledgerPlaceForm(columns(snap()), "secret")).toBeUndefined();
		expect(ledgerPlaceForm(columns(snap()), "nope")).toBeUndefined();
		const withRent = {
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
		};
		const virtual = dayOf(withRent).entries.find((e) => e.virtual);
		expect(virtual).toBeDefined();
		expect(ledgerPlaceForm(columns(withRent), virtual?.id ?? "")).toBeUndefined();
	});

	it("marks a day posted and locked as not available", () => {
		// Dec 4 plus every line Posted and confirmed is a locked day.
		const lockedDay = ledgerOf({
			entries: [
				row("l1", "2026-12-02", -100, { status: "posted", note: "One" }),
				row("m1", DAY, -100, { note: "Mover" }),
			],
			facts: [{ entryId: "l1", source: "bank", confirmed: true }, typed("m1")],
			envelopes: [groceries],
		});
		const f = ledgerPlaceForm(ledgerView(lockedDay, now, d(DAY)).columns, "m1");
		const dec2 = f?.days.find((x) => x.key === "2026-12-02");
		expect(dec2?.available).toBe(false);
		expect(dec2?.label).toBe("Wed Dec 2");
		expect(dec2?.reason).toBe(LEDGER_PLACE_WORDS.locked);
		expect(f?.unlisted).toBe(`Not listed: Wed Dec 2 (${LEDGER_PLACE_WORDS.locked}).`);
		expect(f?.days.find((x) => x.key === DAY)?.available).toBe(true);
	});

	it("shows Morticia her own Private line", () => {
		expect(ledgerPlaceForm(columns(snap({}, "morticia")), "secret")?.dayKey).toBe(DAY);
	});
});

describe("ledgerPlaceCheck", () => {
	it("plans a place in the line's own day as a reorder", () => {
		const r = placed(ledgerPlaceCheck(snap(), { entryId: "c", toDay: DAY, position: 1 }, now));
		expect(r.kind).toBe("order");
		if (r.kind === "order") {
			expect(r.day).toBe(DAY);
			expect(r.order.order.at(0)).toBe("c");
		}
	});

	it("says nothing to write when the line is already at that place, and has the words for it", () => {
		expect(ledgerPlaceCheck(snap(), { entryId: "a", toDay: DAY, position: 2 }, now)).toEqual({
			ok: false,
			kind: "same",
		});
		expect(LEDGER_PLACE_WORDS.stays).toBe("It stays where it is.");
	});

	it("plans another day as the day move plus the place to take there", () => {
		const r = placed(ledgerPlaceCheck(snap(), { entryId: "a", toDay: OTHER, position: 2 }, now));
		expect(r.kind).toBe("move");
		if (r.kind === "move") {
			expect(r.day).toBe(OTHER);
			expect(r.position).toBe(2);
			expect(r.move.request.date).toBe(OTHER);
			expect(r.move.request.entryId).toBe("a");
			expect(r.move.plan.confirmation).toBe("Moved Alpha to Thu Dec 3.");
		}
	});

	it("takes a place from the top to one past the last line on another day", () => {
		for (const position of [1, 4])
			expect(ledgerPlaceCheck(snap(), { entryId: "a", toDay: OTHER, position }, now).ok).toBe(true);
		expect(ledgerPlaceCheck(snap(), { entryId: "a", toDay: OTHER, position: 5 }, now)).toMatchObject({
			ok: false,
			kind: "refused",
			message: "Not moved. That place isn't in the day.",
		});
	});

	it("takes a place from the top to the last line in its own day", () => {
		expect(ledgerPlaceCheck(snap(), { entryId: "a", toDay: DAY, position: 6 }, now).ok).toBe(true);
		expect(ledgerPlaceCheck(snap(), { entryId: "a", toDay: DAY, position: 7 }, now)).toMatchObject({
			ok: false,
			kind: "refused",
		});
	});

	it("refuses a place that is not a whole number from 1", () => {
		for (const position of [0, -1, 1.5, Number.NaN])
			expect(ledgerPlaceCheck(snap(), { entryId: "a", toDay: OTHER, position }, now)).toMatchObject({
				ok: false,
				kind: "refused",
			});
	});

	it("refuses a day that isn't a column of the ledger", () => {
		for (const toDay of ["2026-12-05x", "nonsense", "2090-01-01", "2020-01-01", ""])
			expect(ledgerPlaceCheck(snap(), { entryId: "a", toDay, position: 1 }, now)).toEqual({
				ok: false,
				kind: "refused",
				message: "Not moved. That day isn't on the ledger.",
			});
	});

	it("refuses a line that isn't there", () => {
		expect(ledgerPlaceCheck(snap(), { entryId: "nope", toDay: DAY, position: 1 }, now)).toEqual({
			ok: false,
			kind: "refused",
			message: "Not moved. That line isn't on the ledger any more.",
		});
	});

	it("refuses to take a bank-confirmed line to another day, in the move's words", () => {
		const r = ledgerPlaceCheck(snap(), { entryId: "locked", toDay: OTHER, position: 1 }, now);
		expect(r).toMatchObject({ ok: false, kind: "refused" });
		if (!r.ok && r.kind === "refused") expect(r.message.startsWith("Not moved. ")).toBe(true);
	});

	it("refuses another person's Private line, in its own day or another", () => {
		for (const toDay of [DAY, OTHER])
			expect(ledgerPlaceCheck(snap(), { entryId: "secret", toDay, position: 1 }, now)).toMatchObject({
				ok: false,
				kind: "refused",
			});
	});

	it("refuses a day that is posted and locked", () => {
		// Dec 3 holds one confirmed Posted line plus open ones, so it is open; a day with only confirmed lines is the locked one.
		const lockedDay = ledgerOf({
			entries: [
				row("l1", "2026-12-02", -100, { status: "posted", note: "One" }),
				row("m1", "2026-12-08", -100, { note: "Mover" }),
			],
			facts: [{ entryId: "l1", source: "bank", confirmed: true }, typed("m1")],
			envelopes: [groceries],
		});
		const r = ledgerPlaceCheck(lockedDay, { entryId: "m1", toDay: "2026-12-02", position: 1 }, now);
		expect(r).toMatchObject({ ok: false, kind: "refused" });
		if (!r.ok && r.kind === "refused") expect(r.message).toContain("posted and locked");
	});

	it("never changes a line's amount, status or envelope", () => {
		const r = placed(ledgerPlaceCheck(snap(), { entryId: "a", toDay: OTHER, position: 1 }, now));
		if (r.kind !== "move") throw new Error("expected a move");
		expect(r.move.request).toMatchObject({ amountText: "10.00", status: "planned", note: "Alpha" });
	});
});
