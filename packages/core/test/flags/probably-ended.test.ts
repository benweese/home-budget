import { beforeEach, describe, expect, it } from "vitest";
import {
	FLAG_LIMITS,
	computeFlags,
	flagsFor,
	endDayFor,
	explainFlag,
	flagForViewer,
	probablyEndedFlags,
	probablyEndedReason,
	type FlagEntry,
	type FlagRecurring,
} from "../../src/index.ts";
import { TODAY, bill, charge, d, input, resetIds } from "./support.ts";

beforeEach(resetIds);
const run = (recurring: FlagRecurring[], entries: FlagEntry[] = [], over = {}) =>
	probablyEndedFlags(input({ recurring, entries, ...over }), FLAG_LIMITS);

/** Falls on the 20th: Sep 20, Oct 20 and Nov 20 are the last three before Dec 3 (Dec 3 is a Thursday). */
const gym = (over: Partial<FlagRecurring> = {}): FlagRecurring =>
	bill("gym", "Gargoyle Gym", 4500, { kind: "subscription", ...over });
/** A charge standing for the item on a day. */
const paid = (date: string): FlagEntry =>
	charge(date, 4500, "Gargoyle Gym", { recurring: { itemId: "gym", scheduled: d(date) } });

describe("probably-ended (MR-390)", () => {
	it("flags a bill unpaid three times running, with the numbers and a sentence built from them", () => {
		const [flag] = run([gym()]);
		expect(flag).toMatchObject({
			rule: "probably-ended",
			severity: "low",
			amountCents: -4500,
			date: d("2026-11-20"),
			name: "Gargoyle Gym",
			subject: { entryIds: [], recurringId: "gym" },
			facts: {
				rule: "probably-ended",
				recurringId: "gym",
				amountCents: 4500,
				cycles: 3,
				firstDueDate: d("2026-09-20"),
				firstScheduledDate: d("2026-09-20"),
				lastDueDate: d("2026-11-20"),
				daysSinceLast: 13,
			},
		});
		expect(flag?.title).toBe("Probably ended?");
		expect(flag?.chip).toBe("Flag: probably ended?");
		expect(flag?.id).toMatch(/^flag-probably-ended-[0-9a-z]{11}$/);
		expect(flag?.reason).toBe(
			"Gargoyle Gym (about $45.00) hasn't shown up the last 3 times it should have, from Sun, Sep 20 to Fri, Nov 20. It may have ended.",
		);
		expect(probablyEndedReason(undefined, 100, 3, d("2026-09-20"), d("2026-11-20"))).toContain(
			"A bill (about",
		);
	});

	it("keeps its id the same while it goes on, and gives the viewer no name when it is private to nobody", () => {
		const first = run([gym()])[0];
		const later = run([gym()], [], { today: d("2026-12-27") })[0];
		expect(later?.id).toBe(first?.id);
		expect(first && flagForViewer(first, "morticia").name).toBe("Gargoyle Gym");
	});

	it("is not raised when any one of the last three was paid (near miss)", () => {
		for (const date of ["2026-09-20", "2026-10-20", "2026-11-20"]) {
			expect(run([gym()], [paid(date)])).toEqual([]);
		}
	});

	it("lets only a charge within 2% of the amount stand for a day by amount alone (boundary)", () => {
		const other = (cents: number) => charge("2026-11-24", cents, "Somewhere Else");
		expect(run([gym()], [other(4500 + 90)])).toEqual([]);
		expect(run([gym()], [other(4500 - 90)])).toEqual([]);
		expect(run([gym()], [other(4500 + 91)])).toHaveLength(1);
		expect(run([gym()], [other(4500 - 91)])).toHaveLength(1);
		// A charge that is 10% off stood for it under "hasn't shown up" (15%), but is not enough to say it carried on.
		expect(run([gym()], [other(4950)])).toHaveLength(1);
	});

	it("is not raised when a charge at the store comes later, even if not linked", () => {
		expect(run([gym()], [charge("2026-11-24", 3000, "Gargoyle Gym")])).toEqual([]);
	});

	it("needs three days it should have landed: a newer item or one every few months is left alone", () => {
		const start = (date: string) => ({ schedule: { ...gym().schedule, start: d(date) } });
		expect(run([gym(start("2026-10-01"))])).toEqual([]);
		expect(run([gym(start("2026-09-20"))])).toHaveLength(1);
		const quarterly = { schedule: { ...gym().schedule, every: 3 } };
		expect(run([gym(quarterly)])).toEqual([]);
	});

	it("only counts days more than five days past, and inside the look-back (boundary)", () => {
		// Nov 20 is 13 days ago; with today = Nov 25 it is 5 days ago: still in the grace, so Oct 20 is the newest.
		expect(run([gym()], [], { today: d("2026-11-25") })[0]?.facts).toMatchObject({
			lastDueDate: d("2026-10-20"),
		});
		expect(run([gym()], [], { today: d("2026-11-26") })[0]?.facts).toMatchObject({
			lastDueDate: d("2026-11-20"),
		});
		// The three days must sit within 110 days: Sep 20 is 74 days before Dec 3; Jun 21 would be too far.
		const old = { schedule: { ...gym().schedule, unit: "week" as const, weekday: 4 as const, every: 6 } };
		expect(run([gym(old)])).toEqual([]);
	});

	it("stays quiet when the entries start after the first of the three days", () => {
		// A charge may post up to 3 days early, so the entries must reach back 3 days before the first of the three.
		expect(run([gym()], [], { entriesFrom: d("2026-09-18") })).toEqual([]);
		expect(run([gym()], [], { entriesFrom: d("2026-09-17") })).toHaveLength(1);
	});

	it("leaves alone what the missing-bill rule leaves alone, and an item with a last day", () => {
		expect(run([gym({ varies: true })])).toEqual([]);
		expect(run([gym({ kind: "income", amountCents: 4500 })])).toEqual([]);
		expect(run([gym({ kind: "transfer" })])).toEqual([]);
		expect(run([gym({ setAside: true })])).toEqual([]);
		expect(run([gym({ schedule: { ...gym().schedule, end: d("2026-12-31") } })])).toEqual([]);
	});

	it("takes the place of 'A bill hasn't shown up' for the same bill only (MR-391)", () => {
		const other = bill("water", "Water", 7800, { kind: "variable bill" });
		const waterPaid = ["2026-09-20", "2026-10-20"].map((date) =>
			charge(date, 7800, "Water", { recurring: { itemId: "water", scheduled: d(date) } }),
		);
		const raised = computeFlags(input({ recurring: [gym(), other], entries: waterPaid }));
		const view = (dismissed: string[] = []) =>
			flagsFor(raised, {
				viewerId: "gomez",
				viewerIsAdmin: true,
				dismissed: new Set(dismissed),
				now: new Date("2026-12-03T18:00:00Z"),
				timeZone: "America/Chicago",
			});
		const rules = view().flags.map((f) => `${f.rule}:${f.subject.recurringId ?? ""}`);
		expect(rules).toContain("probably-ended:gym");
		expect(rules).not.toContain("missing-bill:gym");
		expect(rules).toContain("missing-bill:water");
		// The shadowed flag is hidden, not "answered": it is not counted as dismissed.
		expect(view().dismissedCount).toBe(0);
		// Answering the question ("No, it's still going") brings the late-bill flag back: never no flag at all.
		const ended = raised.find((f) => f.rule === "probably-ended")?.id ?? "";
		const after = view([ended]);
		expect(after.flags.map((f) => `${f.rule}:${f.subject.recurringId ?? ""}`)).toContain("missing-bill:gym");
		expect(after.dismissedCount).toBe(1);
		// A bill paid once in the three is only late, as before.
		const late = computeFlags(input({ recurring: [gym()], entries: [paid("2026-09-20")] })).map(
			(f) => f.rule,
		);
		expect(late).toEqual(["missing-bill"]);
	});

	it("ends before the first missed SCHEDULED day, which a shift to a business day may have moved", () => {
		// Sat, Sep 19 shifted after is Mon, Sep 21: the end day must come before the 19th, not the 21st.
		const shifted = (shift: "after" | "before") =>
			gym({ schedule: { unit: "month", every: 1, day: 19, start: d("2026-01-01"), shift } });
		const after = run([shifted("after")])[0];
		expect(after?.facts).toMatchObject({
			firstScheduledDate: d("2026-09-19"),
			firstDueDate: d("2026-09-21"),
		});
		const facts = after?.facts;
		if (facts?.rule !== "probably-ended") throw new Error("not a probably-ended flag");
		expect(endDayFor(shifted("after"), facts.firstScheduledDate)).toEqual(d("2026-09-18"));
		// Shifted before, a Sunday's day moves back to the Friday: the scheduled day is still the one that counts.
		const before = run([
			gym({ schedule: { unit: "month", every: 1, day: 20, start: d("2026-01-01"), shift: "before" } }),
		])[0]?.facts;
		expect(before).toMatchObject({ firstScheduledDate: d("2026-09-20"), firstDueDate: d("2026-09-18") });
	});

	it("ends an item the day before the first one missed, never before it starts", () => {
		expect(endDayFor(gym(), d("2026-09-20"))).toEqual(d("2026-09-19"));
		expect(
			endDayFor(gym({ schedule: { ...gym().schedule, start: d("2026-09-20") } }), d("2026-09-20")),
		).toEqual(d("2026-09-20"));
	});

	it("is explained from its own numbers", () => {
		const raw = run([gym()])[0];
		const flag = raw && flagForViewer(raw, "gomez");
		const text = flag && explainFlag(flag);
		expect(text?.ruleId).toBe("MR-390");
		expect(text?.compared.join(" ")).toContain("3 times in a row");
		expect(text?.clears.join(" ")).toContain("Yes, it ended");
		expect(TODAY).toEqual(d("2026-12-03"));
	});
});
