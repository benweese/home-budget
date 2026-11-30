import { describe, expect, it } from "vitest";
import {
	bankBalanceOnDay,
	changeStatus,
	confirmByReconcile,
	isAmountChanged,
	isLocked,
	isLockedDay,
	newTypedEntry,
	parseIsoDate,
	setBankAmount,
	unlock,
	type Entry,
	type EntryChange,
	type EntryStatus,
} from "../src/index.ts";

const d = parseIsoDate;
const today = d("2026-12-10");
const entry = (o: Partial<Entry> = {}): Entry => ({
	date: d("2026-12-09"),
	amountCents: -4_250,
	status: "charged",
	source: "typed",
	confirmed: false,
	...o,
});
const ok = (change: EntryChange): Entry => {
	if (!change.ok) throw new Error(change.reason);
	return change.entry;
};
const locked = entry({ status: "posted", confirmed: true });

describe("newTypedEntry", () => {
	it("starts Charged on today or a past date, Planned on a future one", () => {
		expect(newTypedEntry(d("2026-12-10"), -500, today).status).toBe("charged");
		expect(newTypedEntry(d("2026-12-01"), -500, today).status).toBe("charged");
		expect(newTypedEntry(d("2026-12-11"), -500, today).status).toBe("planned");
	});

	it("is typed and unconfirmed, with no previous amount", () => {
		expect(newTypedEntry(d("2026-12-10"), 12_000, today)).toEqual({
			date: "2026-12-10",
			amountCents: 12_000,
			status: "charged",
			source: "typed",
			confirmed: false,
		});
	});

	it("rejects amounts that aren't whole cents", () => {
		expect(() => newTypedEntry(today, 12.5, today)).toThrow(RangeError);
	});
});

describe("changeStatus", () => {
	it.each<[EntryStatus, EntryStatus, "hand" | "bank"]>([
		["planned", "charged", "hand"],
		["planned", "pending", "bank"],
		["planned", "posted", "bank"],
		["charged", "pending", "hand"],
		["charged", "pending", "bank"],
		["charged", "posted", "hand"],
		["charged", "posted", "bank"],
		["pending", "posted", "hand"],
		["pending", "posted", "bank"],
		["pending", "charged", "bank"],
	])("allows %s → %s by %s", (from, to, by) => {
		expect(ok(changeStatus(entry({ status: from }), to, by)).status).toBe(to);
	});

	it.each<[EntryStatus, EntryStatus, "hand" | "bank"]>([
		["planned", "charged", "bank"], // only by hand
		["pending", "charged", "hand"], // only when the bank item vanishes
		["planned", "pending", "hand"], // only when the bank matches it
		["planned", "posted", "hand"],
		["posted", "pending", "bank"],
		["posted", "charged", "hand"],
		["charged", "planned", "hand"],
	])("refuses %s → %s by %s", (from, to, by) => {
		expect(changeStatus(entry({ status: from }), to, by).ok).toBe(false);
	});

	it("says who may make the move", () => {
		expect(changeStatus(entry({ status: "planned" }), "charged", "bank")).toEqual({
			ok: false,
			reason: "planned → charged happens only by hand",
		});
		expect(changeStatus(entry({ status: "pending" }), "charged", "hand")).toEqual({
			ok: false,
			reason: "pending → charged happens only by the bank",
		});
		expect(changeStatus(entry({ status: "posted" }), "pending", "bank")).toEqual({
			ok: false,
			reason: "An entry can't go from posted to pending",
		});
	});

	it("refuses any change to a locked entry", () => {
		expect(changeStatus(locked, "pending", "bank")).toEqual({ ok: false, reason: "The entry is locked" });
	});
});

describe("setBankAmount (Amount changed)", () => {
	it("keeps the amount when the bank agrees", () => {
		const e = entry();
		expect(ok(setBankAmount(e, -4_250))).toBe(e);
		expect(isAmountChanged(e)).toBe(false);
	});

	it("sets the bank's amount and keeps what it was before", () => {
		const e = ok(setBankAmount(entry({ status: "pending" }), -5_100));
		expect(e.amountCents).toBe(-5_100);
		expect(e.previousAmountCents).toBe(-4_250);
		expect(isAmountChanged(e)).toBe(true);
	});

	it("a second change keeps the first previous amount", () => {
		const e = ok(setBankAmount(ok(setBankAmount(entry(), -5_100)), -5_300));
		expect(e).toMatchObject({ amountCents: -5_300, previousAmountCents: -4_250 });
	});

	it("a change back to the typed amount clears the mark", () => {
		const e = ok(setBankAmount(ok(setBankAmount(entry(), -5_100)), -4_250));
		expect(e.amountCents).toBe(-4_250);
		expect("previousAmountCents" in e).toBe(false);
	});

	it("refuses a locked or Planned entry and amounts that aren't whole cents", () => {
		expect(setBankAmount(locked, -1)).toEqual({ ok: false, reason: "The entry is locked" });
		expect(setBankAmount(entry({ status: "planned" }), -1).ok).toBe(false);
		expect(() => setBankAmount(entry(), -0.5)).toThrow(RangeError);
	});
});

describe("locks", () => {
	it("locks a Posted entry once reconcile confirms it", () => {
		const posted = entry({ status: "posted" });
		expect(isLocked(posted)).toBe(false); // Posted by hand isn't locked yet
		expect(isLocked(ok(confirmByReconcile(posted)))).toBe(true);
	});

	it("only confirms Posted entries", () => {
		expect(confirmByReconcile(entry({ status: "pending" })).ok).toBe(false);
	});

	it("unlocks, then relocks when reconcile matches again", () => {
		const open = unlock(locked);
		expect(isLocked(open)).toBe(false);
		expect(isLocked(ok(confirmByReconcile(open)))).toBe(true);
	});
});

describe("bankBalanceOnDay", () => {
	const items = [
		{ date: d("2026-12-08"), amountCents: -1_000 },
		{ date: d("2026-12-09"), amountCents: -2_000 },
		{ date: d("2026-12-10"), amountCents: 50_000 },
	];

	it("takes today's posted balance back past the later posted items", () => {
		expect(bankBalanceOnDay(d("2026-12-10"), today, 100_000, items)).toBe(100_000);
		expect(bankBalanceOnDay(d("2026-12-09"), today, 100_000, items)).toBe(50_000);
		expect(bankBalanceOnDay(d("2026-12-07"), today, 100_000, items)).toBe(53_000);
	});

	it("ignores items dated after today and refuses a day after today", () => {
		const later = [...items, { date: d("2026-12-11"), amountCents: -9_999 }];
		expect(bankBalanceOnDay(d("2026-12-09"), today, 100_000, later)).toBe(50_000);
		expect(() => bankBalanceOnDay(d("2026-12-11"), today, 100_000, items)).toThrow(RangeError);
	});
});

describe("isLockedDay", () => {
	it("needs every entry locked and the balance to match", () => {
		expect(isLockedDay([locked, locked], 25_000, 25_000)).toBe(true);
		expect(isLockedDay([locked, entry({ status: "posted" })], 25_000, 25_000)).toBe(false);
		expect(isLockedDay([locked], 25_000, 24_999)).toBe(false);
	});

	it("never locks a day with no entries", () => {
		expect(isLockedDay([], 25_000, 25_000)).toBe(false);
	});
});
