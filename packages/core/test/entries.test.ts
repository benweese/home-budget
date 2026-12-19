import { describe, expect, it } from "vitest";
import {
	bankBalanceOnDay,
	changeStatus,
	confirmByReconcile,
	isAmountChanged,
	isLocked,
	isLockedDay,
	newTypedEntry,
	ONLY_BANK_POSTS,
	parseIsoDate,
	recordBalanceOnDay,
	setBankAmount,
	isUnlocked,
	relockEntry,
	unlockEntry,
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
	const STATUSES: readonly EntryStatus[] = ["planned", "charged", "pending", "posted"];
	// A person moves an unconfirmed entry to any other status but Posted, both ways: only the bank posts a line.
	const byHand = STATUSES.flatMap((from) =>
		STATUSES.filter((to) => to !== from && to !== "posted").map((to): [EntryStatus, EntryStatus] => [
			from,
			to,
		]),
	);
	const towardsPosted = STATUSES.filter((from) => from !== "posted");

	it.each(byHand)("lets a person move %s to %s by hand", (from, to) => {
		expect(ok(changeStatus(entry({ status: from }), to, "hand")).status).toBe(to);
	});

	it.each(towardsPosted)(
		"never lets a person move %s to Posted by hand: only the bank posts a line",
		(from) => {
			expect(changeStatus(entry({ status: from }), "posted", "hand")).toEqual({
				ok: false,
				reason: ONLY_BANK_POSTS,
			});
		},
	);

	it("leaves the bank's own move to Posted as it was, unconfirmed until reconcile confirms it", () => {
		const moved = ok(changeStatus(entry({ status: "charged" }), "posted", "bank"));
		expect(moved.confirmed).toBe(false);
		expect(isLocked(moved)).toBe(false);
	});

	it("clears a stale confirmation when a person moves an entry by hand", () => {
		const moved = ok(changeStatus(entry({ status: "pending", confirmed: true }), "charged", "hand"));
		expect(moved.confirmed).toBe(false);
	});

	it("lets a person take an unconfirmed Posted entry back to Charged or Pending", () => {
		const hand = entry({ status: "posted", confirmed: false });
		expect(ok(changeStatus(hand, "charged", "hand")).status).toBe("charged");
		expect(ok(changeStatus(hand, "pending", "hand")).status).toBe("pending");
	});

	it.each<[EntryStatus, EntryStatus]>([
		["planned", "pending"],
		["planned", "posted"],
		["charged", "pending"],
		["charged", "posted"],
		["pending", "posted"],
		["pending", "charged"], // the bank item vanished
	])("lets the bank move %s to %s", (from, to) => {
		expect(ok(changeStatus(entry({ status: from }), to, "bank")).status).toBe(to);
	});

	it("keeps the confirmation when the bank moves an entry", () => {
		const moved = ok(changeStatus(entry({ status: "pending", confirmed: false }), "posted", "bank"));
		expect(moved.confirmed).toBe(false); // reconcile confirms in a step of its own
	});

	it.each<[EntryStatus, EntryStatus]>([
		["planned", "charged"], // the bank never says an entry has merely happened
		["posted", "pending"],
		["posted", "charged"],
		["posted", "planned"],
		["charged", "planned"],
		["pending", "planned"],
	])("refuses the bank moving %s to %s, which only a person does", (from, to) => {
		expect(changeStatus(entry({ status: from }), to, "bank")).toEqual({
			ok: false,
			reason: `${from} → ${to} happens only by hand`,
		});
	});

	it.each(STATUSES)("refuses %s to %s, by either", (status) => {
		for (const by of ["hand", "bank"] as const) {
			expect(changeStatus(entry({ status }), status, by)).toEqual({
				ok: false,
				reason: `An entry can't go from ${status} to ${status}`,
			});
		}
	});

	it("refuses any change to a locked entry, by a person or the bank", () => {
		expect(changeStatus(locked, "pending", "bank")).toEqual({ ok: false, reason: "The entry is locked" });
		expect(changeStatus(locked, "charged", "hand")).toEqual({ ok: false, reason: "The entry is locked" });
	});

	it("doesn't change the entry's other fields", () => {
		const e = entry({ status: "planned", previousAmountCents: -100 });
		expect(ok(changeStatus(e, "charged", "hand"))).toEqual({ ...e, status: "charged" });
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
		const open = ok(unlockEntry(locked));
		expect(isLocked(open)).toBe(false);
		expect(isLocked(ok(confirmByReconcile(open)))).toBe(true);
	});
});

describe("unlock and lock again (MR-140)", () => {
	const unlockedEntry = ok(unlockEntry(locked));

	it("unlocks only a locked entry, keeping everything but the confirmation", () => {
		expect(unlockedEntry).toEqual({ ...locked, confirmed: false, unlocked: true });
		expect(isUnlocked(unlockedEntry)).toBe(true);
		expect(isLocked(unlockedEntry)).toBe(false);
		expect(unlockEntry(entry({ status: "posted" }))).toEqual({
			ok: false,
			reason: "Only a locked entry can be unlocked",
		});
		expect(unlockEntry(entry()).ok).toBe(false);
		expect(unlockEntry(unlockedEntry).ok).toBe(false);
	});

	it("is unlocked only while Posted and unconfirmed", () => {
		expect(isUnlocked(locked)).toBe(false);
		expect(isUnlocked(entry({ status: "posted" }))).toBe(false);
		expect(isUnlocked({ ...unlockedEntry, status: "charged" })).toBe(false);
		expect(isUnlocked({ ...unlockedEntry, confirmed: true })).toBe(false);
	});

	it("locks again with the mark gone, and only an unlocked entry", () => {
		const again = ok(relockEntry(unlockedEntry));
		expect(again).toEqual(locked);
		expect(isLocked(again)).toBe(true);
		expect(again.unlocked).toBeUndefined();
		expect(relockEntry(locked)).toEqual({ ok: false, reason: "Only an unlocked entry can be locked again" });
		expect(relockEntry(entry({ status: "posted" })).ok).toBe(false);
	});

	it("is ended by a status move by hand, by the bank's amount and by reconcile's confirmation", () => {
		expect(ok(changeStatus(unlockedEntry, "charged", "hand")).unlocked).toBeUndefined();
		expect(ok(setBankAmount(unlockedEntry, -5_000)).unlocked).toBeUndefined();
		expect(ok(setBankAmount(unlockedEntry, -5_000)).previousAmountCents).toBe(-4_250);
		// The same amount changes nothing, so the entry stays unlocked until it is confirmed.
		expect(ok(setBankAmount(unlockedEntry, -4_250))).toEqual(unlockedEntry);
		expect(ok(confirmByReconcile(unlockedEntry)).unlocked).toBeUndefined();
		// A change back to the typed amount (the mark clears) ends the unlock too.
		const changed = ok(setBankAmount(unlockedEntry, -5_000));
		expect(ok(setBankAmount(changed, -4_250)).unlocked).toBeUndefined();
	});

	it("the mark goes on the way back to the typed amount too, even if one was somehow left on", () => {
		const odd = { ...unlockedEntry, previousAmountCents: -5_000 };
		const back = ok(setBankAmount(odd, -5_000));
		expect(back.unlocked).toBeUndefined();
		expect(back.previousAmountCents).toBeUndefined();
	});

	it("keeps the bank's refusals for an unlocked entry as for any Posted one", () => {
		expect(changeStatus(unlockedEntry, "pending", "bank")).toEqual({
			ok: false,
			reason: "posted → pending happens only by hand",
		});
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

describe("recordBalanceOnDay", () => {
	const row = (date: string, amountCents: number, status: EntryStatus) => ({
		date: d(date),
		amountCents,
		status,
	});
	const rows = [
		row("2026-12-08", -1_000, "posted"),
		row("2026-12-09", -2_000, "posted"),
		row("2026-12-10", 50_000, "posted"),
		row("2026-12-09", -700, "charged"), // hasn't posted: the record has it from the 9th, the bank doesn't yet
		row("2026-12-10", -300, "pending"),
		row("2026-12-12", -9_999, "planned"), // after today: in neither
	];

	it("equals today's posted balance plus what hasn't posted, less the posted entries after the day", () => {
		// Today: 100,000 posted + (-700 charged, -300 pending) the record already counts.
		expect(recordBalanceOnDay(d("2026-12-10"), today, 100_000, rows)).toBe(99_000);
		// The 9th: the 10th's posted +50,000 comes off, and the pending -300 isn't there yet.
		expect(recordBalanceOnDay(d("2026-12-09"), today, 100_000, rows)).toBe(100_000 - 50_000 - 700);
		// The 7th: the 8th and 9th's posted entries come off too; the charged entry hasn't happened.
		expect(recordBalanceOnDay(d("2026-12-07"), today, 100_000, rows)).toBe(100_000 + 1_000 + 2_000 - 50_000);
	});

	it("matches the bank's balance when everything on or before the day posted and the bank's items are the posted ones", () => {
		const posted = rows.filter((r) => r.status === "posted");
		for (const day of ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]) {
			expect(recordBalanceOnDay(d(day), today, 100_000, posted)).toBe(
				bankBalanceOnDay(d(day), today, 100_000, posted),
			);
		}
		// An unposted entry on or before the day is where they part.
		expect(recordBalanceOnDay(d("2026-12-09"), today, 100_000, rows)).not.toBe(
			bankBalanceOnDay(d("2026-12-09"), today, 100_000, posted),
		);
	});

	it("refuses a day after today and money that isn't whole cents", () => {
		expect(() => recordBalanceOnDay(d("2026-12-11"), today, 100_000, rows)).toThrow(RangeError);
		expect(() => recordBalanceOnDay(d("2026-12-10"), today, 100_000.5, rows)).toThrow(RangeError);
		expect(() =>
			recordBalanceOnDay(d("2026-12-10"), today, 100_000, [row("2026-12-10", 1.5, "planned")]),
		).toThrow(RangeError);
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
