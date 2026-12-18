import { beforeEach, describe, expect, it } from "vitest";
import { canaryHitFlags, computeFlags, flagsFor, type FlagCanaryHit } from "../../src/index.ts";
import { flagsViewSchema } from "../../src/wire.ts";
import { TODAY, ago, d, input, resetIds } from "./support.ts";

beforeEach(resetIds);

const hit = (id: string, days: number, prefix = "fak"): FlagCanaryHit => ({ id, date: ago(days), prefix });
const run = (canaryHits: readonly FlagCanaryHit[]) => canaryHitFlags(input({ canaryHits }));

describe("canary-hit (MR-246)", () => {
	it("raises nothing when nothing was caught, or when the input has no list at all", () => {
		expect(run([])).toEqual([]);
		expect(canaryHitFlags(input())).toEqual([]);
	});

	it("raises one HIGH flag for one catch, with the first characters only and no money", () => {
		const [flag, ...rest] = run([hit("7", 0)]);
		expect(rest).toEqual([]);
		expect(flag).toMatchObject({
			rule: "canary-hit",
			severity: "high",
			title: "A canary token was caught",
			chip: "Flag: canary token caught",
			amountCents: 0,
			date: TODAY,
			subject: { entryIds: [] },
			facts: { rule: "canary-hit", count: 1, prefixes: ["fak"] },
		});
		expect(flag?.reason).toBe(
			'Bob stopped 1 model call because it held a canary token (it starts "fak") on Thu, Dec 3. Nothing was sent to the model.',
		);
	});

	it("gathers one day's catches into one flag: how many, and each different start once", () => {
		const flags = run([hit("1", 0, "zzz"), hit("2", 0, "fak"), hit("3", 0, "zzz"), hit("4", 0, "fak")]);
		expect(flags).toHaveLength(1);
		expect(flags[0]?.facts).toMatchObject({ count: 4, prefixes: ["fak", "zzz"] });
		expect(flags[0]?.reason).toBe(
			'Bob stopped 4 model calls because they held a canary token (they start "fak", "zzz") on Thu, Dec 3. Nothing was sent to the model.',
		);
	});

	it("raises a separate flag for each day, each with an id of its own that does not change", () => {
		const first = run([hit("1", 0), hit("2", 1)]);
		expect(first).toHaveLength(2);
		expect(new Set(first.map((f) => f.id)).size).toBe(2);
		expect(first.map((f) => f.id)).toEqual(run([hit("2", 1), hit("1", 0)]).map((f) => f.id));
		// The same catches again: the same id, so a dismissal holds. Another catch that day: a new id, so it is not hidden by the old dismissal.
		expect(run([hit("1", 0)])[0]?.id).toBe(run([hit("1", 0)])[0]?.id);
		expect(run([hit("1", 0), hit("9", 0)])[0]?.id).not.toBe(run([hit("1", 0)])[0]?.id);
	});

	it("sorts above lower flags in computeFlags and survives flagsFor with no name hidden", () => {
		const raw = computeFlags(input({ canaryHits: [hit("1", 0)] }));
		expect(raw.map((f) => f.rule)).toEqual(["canary-hit"]);
		const view = flagsFor(raw, {
			viewerIsAdmin: true,
			viewerId: "morticia",
			dismissed: new Set<string>(),
			now: new Date("2026-12-03T20:00:00Z"),
			timeZone: "America/New_York",
		});
		expect(view.flags[0]).toMatchObject({ rule: "canary-hit", hidden: false });
		expect(flagsViewSchema.safeParse(JSON.parse(JSON.stringify(view))).success).toBe(true);
	});

	it("never carries more than 3 characters of a token, however long the one it was given", () => {
		const [flag] = run([{ id: "1", date: d("2026-12-03"), prefix: "abcdefgh" }]);
		expect(JSON.stringify(flag)).not.toContain("abcd");
		expect(flag?.facts).toMatchObject({ prefixes: ["abc"] });
	});
});
