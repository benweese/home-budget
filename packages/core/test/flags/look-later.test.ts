import { beforeEach, describe, expect, it } from "vitest";
import {
	FLAG_SEVERITY_WORDS,
	computeFlags,
	flagsFor,
	lookLaterFlags,
	lookLaterReason,
	MARK_LIMIT,
	MARK_LIMIT_WORDS,
	type FlagMark,
} from "../../src/index.ts";
import { flagsViewSchema } from "../../src/wire.ts";
import { TODAY, ago, charge, input, resetIds, weekly } from "./support.ts";

beforeEach(resetIds);

const mark = (entryId: string, over: Partial<FlagMark> = {}): FlagMark => ({
	id: "41",
	entryId,
	markedBy: "morticia",
	markedByName: "Morticia",
	markedOn: TODAY,
	...over,
});

const NOW = new Date("2026-12-03T20:00:00Z");
const viewFor = (viewerId: string, raw: ReturnType<typeof computeFlags>, dismissed = new Set<string>()) =>
	flagsFor(raw, { viewerIsAdmin: true, viewerId, dismissed, now: NOW, timeZone: "America/New_York" });

describe("look-later (MR-248 to MR-250)", () => {
	it("raises nothing without marks, and nothing for a mark whose line is not there", () => {
		expect(lookLaterFlags(input({ entries: [charge(ago(1), 4000, "Graveside Grocer")] }))).toEqual([]);
		expect(lookLaterFlags(input({ marks: [] }))).toEqual([]);
		expect(lookLaterFlags(input({ marks: [mark("gone")] }))).toEqual([]);
	});

	it("raises one medium flag for a marked line, with the line's amount and day, and no money of its own", () => {
		const entry = charge(ago(3), 4000, "Graveside Grocer");
		const [flag, ...rest] = lookLaterFlags(input({ entries: [entry], marks: [mark(entry.id)] }));
		expect(rest).toEqual([]);
		expect(flag).toMatchObject({
			rule: "look-later",
			severity: "medium",
			title: "Marked to look at later",
			chip: "Flag: look at this later",
			amountCents: -4000,
			date: ago(3),
			subject: { entryIds: [entry.id] },
			facts: { rule: "look-later", markedOn: TODAY },
			name: "Graveside Grocer",
			privateOwners: [],
		});
		expect(flag?.reason).toBe("Morticia marked Graveside Grocer to look at later.");
		expect(FLAG_SEVERITY_WORDS[flag?.severity ?? "low"]).toBe("Worth a look");
		expect(lookLaterReason("Gomez", undefined)).toBe("Gomez marked this to look at later.");
	});

	it("marks a plan, a refund and money in as readily as a charge: it reads no rule about the line", () => {
		const plan = charge(ago(-5), 1200, "Moat cleaning", { status: "planned" });
		const refund = charge(ago(2), 900, "Raven Eats", { amountCents: 900 });
		const flags = lookLaterFlags(
			input({ entries: [plan, refund], marks: [mark(plan.id, { id: "1" }), mark(refund.id, { id: "2" })] }),
		);
		expect(flags.map((f) => f.amountCents).sort((a, b) => a - b)).toEqual([-1200, 900]);
	});

	it("gives the id from the rule, the line and the mark's own id, never a name", () => {
		const entry = charge(ago(1), 4000, "Graveside Grocer");
		const idOf = (marks: FlagMark[], entries = [entry]) => lookLaterFlags(input({ entries, marks }))[0]?.id;
		const first = idOf([mark(entry.id)]);
		expect(first).toMatch(/^flag-look-later-[0-9a-z]{11}$/);
		// The same mark again: the same id, so an answer holds (and the person who marked it is not part of it).
		expect(idOf([mark(entry.id)])).toBe(first);
		expect(idOf([mark(entry.id, { markedBy: "gomez", markedByName: "Gomez", markedOn: ago(2) })])).toBe(
			first,
		);
		// A new mark (taken off, then put on again) has a new row id: a new flag.
		expect(idOf([mark(entry.id, { id: "42" })])).not.toBe(first);
		// Another line, same mark id: another flag.
		const other = charge(ago(1), 4000, "Graveside Grocer");
		expect(idOf([mark(other.id)], [other])).not.toBe(first);
		expect(first).not.toContain("graveside");
	});

	it("keeps only the later mark when a list names one line twice", () => {
		const entry = charge(ago(1), 4000, "Graveside Grocer");
		const flags = lookLaterFlags(
			input({ entries: [entry], marks: [mark(entry.id, { id: "1" }), mark(entry.id, { id: "2" })] }),
		);
		expect(flags).toHaveLength(1);
		expect(flags[0]?.id).toBe(
			lookLaterFlags(input({ entries: [entry], marks: [mark(entry.id, { id: "2" })] }))[0]?.id,
		);
	});

	it("finds a marked line older than the window in markedEntries, and the other rules never read it", () => {
		const old = charge(ago(200), 5000, "Hemlock & Co.");
		const flags = computeFlags(input({ markedEntries: [old], marks: [mark(old.id)] }));
		expect(flags.map((f) => f.rule)).toEqual(["look-later"]);
		expect(flags[0]).toMatchObject({ date: ago(200), amountCents: -5000 });
		// A line in both lists is read once; the copy given with the mark stands.
		const both = lookLaterFlags(input({ entries: [old], markedEntries: [old], marks: [mark(old.id)] }));
		expect(both).toHaveLength(1);
	});

	it("reads the copy given with the mark over the window's, so an edited line shows as it is now", () => {
		const stale = charge(ago(1), 4000, "Graveside Grocer");
		const fresh = { ...stale, note: "Graveside Grocer and Sons", amountCents: -4500 };
		const [flag] = lookLaterFlags(
			input({ entries: [stale], markedEntries: [fresh], marks: [mark(stale.id)] }),
		);
		expect(flag).toMatchObject({ amountCents: -4500, name: "Graveside Grocer and Sons" });
	});

	it("cuts a very long name of the person who marked it, as it cuts the line's", () => {
		const entry = charge(ago(1), 4000, "Graveside Grocer");
		const [flag] = lookLaterFlags(
			input({ entries: [entry], marks: [mark(entry.id, { markedByName: "M".repeat(200) })] }),
		);
		expect(flag?.reason.startsWith(`${"M".repeat(79)}…`)).toBe(true);
	});

	it("names the line in the reason, cut to a sentence's length, and says 'this' when the line has no name", () => {
		const long = charge(ago(1), 4000, "x".repeat(200));
		const [flag] = lookLaterFlags(input({ entries: [long], marks: [mark(long.id)] }));
		expect(flag?.reason.length).toBeLessThan(140);
		expect(flag?.reason).toContain("…");
		const bare = charge(ago(1), 4000, "#groceries");
		const [plain] = lookLaterFlags(input({ entries: [bare], marks: [mark(bare.id)] }));
		expect(plain?.reason).toBe("Morticia marked this to look at later.");
		expect(plain?.name).toBe("This transaction");
	});

	it("sorts among the other flags by how much they matter, then the newest line, then the id", () => {
		const a = charge(ago(5), 4000, "Raven Eats");
		const b = charge(ago(2), 4000, "Gloom Coffee");
		const raw = computeFlags(
			input({
				entries: [a, b],
				marks: [mark(a.id, { id: "1" }), mark(b.id, { id: "2" })],
				canaryHits: [{ id: "9", date: ago(30), prefix: "fak" }],
			}),
		);
		// High (the canary) first; then both mediums, the newer line first.
		expect(raw.map((f) => f.rule)).toEqual(["canary-hit", "look-later", "look-later"]);
		expect(raw.map((f) => f.date)).toEqual([ago(30), ago(2), ago(5)]);
	});

	it("shows a line private to someone else with its amount and no name, and the owner sees the name", () => {
		const secret = charge(ago(1), 21000, "Hemlock & Co.", { privateBy: "morticia" });
		const raw = computeFlags(
			input({ entries: [secret], marks: [mark(secret.id, { markedBy: "gomez", markedByName: "Gomez" })] }),
		);
		const gomez = viewFor("gomez", raw).flags[0];
		expect(gomez).toMatchObject({
			hidden: true,
			amountCents: -21000,
			reason: "Gomez marked this to look at later.",
		});
		expect(JSON.stringify(gomez)).not.toContain("Hemlock");
		const morticia = viewFor("morticia", raw).flags[0];
		expect(morticia).toMatchObject({ hidden: false, name: "Hemlock & Co." });
		expect(morticia?.reason).toBe("Gomez marked Hemlock & Co. to look at later.");
	});

	it("treats a line drawing on a private envelope as private to the envelope's maker", () => {
		const envelope = weekly("train-set", "Train set", 5000, undefined, { private: true, createdBy: "gomez" });
		const entry = charge(ago(1), 3000, "Raven Eats", { parts: [{ envelopeId: "train-set", cents: 3000 }] });
		const raw = computeFlags(input({ entries: [entry], envelopes: [envelope], marks: [mark(entry.id)] }));
		expect(raw[0]?.privateOwners).toEqual(["gomez"]);
		const morticia = viewFor("morticia", raw).flags.find((f) => f.rule === "look-later");
		expect(morticia).toMatchObject({ hidden: true, subject: { entryIds: [entry.id] } });
		expect(JSON.stringify(morticia)).not.toContain("train-set");
	});

	it("lists every marked line in the view, even one that was answered or is past the cap", () => {
		const places = ["Raven Eats", "Gloom Coffee", "Moat Cleaners", "Crypt Streaming"];
		const entries = places.map((place, i) => charge(ago(i + 1), 1100 + i * 700, place));
		const raw = computeFlags(
			input({ entries, marks: entries.map((e, i) => mark(e.id, { id: String(i + 1) })) }),
		);
		const answered = new Set([raw[0]?.id ?? ""]);
		const view = flagsFor(raw, {
			viewerIsAdmin: true,
			viewerId: "gomez",
			dismissed: answered,
			now: NOW,
			timeZone: "America/New_York",
			maxFlags: 2,
		});
		expect(view.flags).toHaveLength(2);
		expect(view.moreCount).toBe(1);
		expect(view.dismissedCount).toBe(1);
		expect([...view.markedEntryIds].sort()).toEqual(entries.map((e) => e.id).sort());
		expect(flagsViewSchema.safeParse(JSON.parse(JSON.stringify(view))).success).toBe(true);
		// Nothing marked: an empty list.
		expect(viewFor("gomez", computeFlags(input())).markedEntryIds).toEqual([]);
	});

	it("never changes the entries it was given", () => {
		const entry = charge(ago(1), 4000, "Graveside Grocer");
		const before = JSON.stringify(entry);
		computeFlags(input({ entries: [entry], marks: [mark(entry.id)] }));
		expect(JSON.stringify(entry)).toBe(before);
	});

	it("the most marks at once is 90, and the words for refusing a 91st say so", () => {
		expect(MARK_LIMIT).toBe(90);
		expect(MARK_LIMIT_WORDS).toBe("That's the most marks at once (90). Take one off first.");
	});
});
