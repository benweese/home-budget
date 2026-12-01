import { describe, expect, it } from "vitest";
import {
	partnerCheck,
	partnerHome,
	type PartnerCheckAnswer,
	type PartnerSnapshot,
	type SpendRequest,
} from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource, type MockDataSource } from "../src/data/mock-data-source.ts";
import { MOCK_SCENARIOS, mockOptionsFromSearch, type MockScenario } from "../src/data/mock-options.ts";

const answerFor = (snapshot: PartnerSnapshot, request: SpendRequest, now: Date): PartnerCheckAnswer => {
	const result = partnerCheck(snapshot, request, now);
	if (!result.ok) throw new Error(result.problems.join(" "));
	return result;
};
const pending = Symbol("still waiting");
const settled = <T>(promise: Promise<T>): Promise<T | typeof pending> =>
	Promise.race([
		promise,
		new Promise<typeof pending>((resolve) => {
			setTimeout(() => {
				resolve(pending);
			}, 20);
		}),
	]);

describe("mockOptionsFromSearch", () => {
	it("reads the scenario, who it's as, and the server's now", () => {
		expect(mockOptionsFromSearch("?mock=stale&as=admin&now=2026-12-05T15:00:00Z", true)).toEqual({
			scenario: "stale",
			as: "admin",
			now: new Date("2026-12-05T15:00:00Z"),
		});
		expect(mockOptionsFromSearch("as=member", true)).toEqual({ as: "member" });
		expect(mockOptionsFromSearch("", true)).toEqual({});
	});

	it("knows each scenario and ignores anything else", () => {
		for (const scenario of MOCK_SCENARIOS)
			expect(mockOptionsFromSearch(`?mock=${scenario}`, true)).toEqual({ scenario });
		expect(mockOptionsFromSearch("?mock=nope&as=root&now=yesterday&now=", true)).toEqual({});
		expect(mockOptionsFromSearch("?now=", true)).toEqual({});
	});

	it("is off outside mock mode: production ignores every switch", () => {
		expect(mockOptionsFromSearch("?mock=stale&as=admin&now=2026-12-05T15:00:00Z", false)).toEqual({});
	});
});

describe("the session", () => {
	it("is Morticia the member unless it's as admin, with every name from settings", async () => {
		const member = await createMockDataSource().session();
		expect(member).toMatchObject({ role: "member", personId: "morticia" });
		expect(member.displayNames).toEqual({
			gomez: "Gomez",
			morticia: "Morticia",
			wednesday: "Wednesday",
			pugsley: "Pugsley",
		});
		const admin = await createMockDataSource({ as: "admin" }).session();
		expect(admin).toMatchObject({ role: "admin", personId: "gomez" });
	});

	it("reads the snapshot as that person", async () => {
		expect((await createMockDataSource({ as: "admin" }).partnerSnapshot()).viewerId).toBe("gomez");
	});
});

describe("the clock", () => {
	it("is the demo Thursday unless overridden", () => {
		expect(createMockDataSource().now()).toEqual(demoNow);
		const later = new Date("2026-12-08T15:00:00Z");
		const source = createMockDataSource({ now: later });
		expect(source.now()).toEqual(later);
		expect(partnerHome(demoSnapshot, source.now()).today).toBe("2026-12-08");
	});
});

const demoSnapshot = await createMockDataSource().partnerSnapshot();

describe("the snapshot", () => {
	it("is plain JSON: it survives a round trip in every scenario", async () => {
		for (const scenario of [undefined, ...MOCK_SCENARIOS]) {
			if (scenario === "error" || scenario === "loading") continue;
			for (const as of ["member", "admin"] as const) {
				const snapshot = await createMockDataSource({
					...(scenario ? { scenario } : {}),
					as,
				}).partnerSnapshot();
				expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
			}
		}
	});

	it("never carries another person's private envelope's name", async () => {
		const member = JSON.stringify(demoSnapshot);
		expect(member).not.toContain("train set");
		expect(member).not.toMatch(/trains/);
		expect(JSON.stringify(await createMockDataSource({ as: "admin" }).partnerSnapshot())).toContain(
			"train set",
		);
	});
});

describe("each scenario puts the page in its state", () => {
	const expected: Record<MockScenario, string> = {
		stale: "ask",
		empty: "yes",
		error: "-",
		loading: "-",
		over: "pull",
		lock: "no",
		unknown: "unknown",
	};

	it.each(MOCK_SCENARIOS.filter((s) => s !== "error" && s !== "loading"))("%s", async (scenario) => {
		const source = createMockDataSource({ scenario });
		const snapshot = await source.partnerSnapshot();
		expect(answerFor(snapshot, source.suggestedCheck, source.now()).answer).toBe(expected[scenario]);
	});

	it("suggests the request that reaches each state", () => {
		expect(createMockDataSource().suggestedCheck).toEqual({
			amountCents: 4_000,
			note: "shoes",
			date: "2026-12-03",
		});
		expect(createMockDataSource({ scenario: "over" }).suggestedCheck).toEqual({
			amountCents: 3_000,
			note: "snacks",
			date: "2026-12-03",
			envelopeId: "groceries",
		});
		expect(createMockDataSource({ scenario: "lock" }).suggestedCheck.amountCents).toBe(2_000);
		expect(createMockDataSource({ scenario: "unknown" }).suggestedCheck).toMatchObject({
			amountCents: 3_000,
			date: "2027-03-20",
		});
	});

	it("default: Yes", async () => {
		const source = createMockDataSource();
		expect(answerFor(await source.partnerSnapshot(), source.suggestedCheck, source.now()).answer).toBe("yes");
	});

	it("stale: banner and dimmed cards", async () => {
		const home = partnerHome(await createMockDataSource({ scenario: "stale" }).partnerSnapshot(), demoNow);
		expect(home.banner?.text).toBe("Numbers may be out of date — ask Gomez.");
		expect(home.envelopes.cards.every((c) => c.dimmed)).toBe(true);
	});

	it("empty: nothing waiting", async () => {
		const home = partnerHome(await createMockDataSource({ scenario: "empty" }).partnerSnapshot(), demoNow);
		expect([home.needsNote, home.envelopes.more, home.nextPayday]).toEqual([[], [], undefined]);
	});

	it("over: Groceries is over its amount", async () => {
		const home = partnerHome(await createMockDataSource({ scenario: "over" }).partnerSnapshot(), demoNow);
		expect(home.envelopes.cards.at(0)).toMatchObject({ status: "over", big: "$12.40 over" });
	});

	it("error: reads and writes fail with a DataSourceError", async () => {
		const source = createMockDataSource({ scenario: "error" });
		await expect(source.partnerSnapshot()).rejects.toBeInstanceOf(DataSourceError);
		await expect(source.partnerSnapshot()).rejects.toThrow("Can't reach the server right now.");
		await expect(source.addEntry({ ...source.suggestedCheck, requestId: "r" })).rejects.toBeInstanceOf(
			DataSourceError,
		);
		await expect(
			source.saveNote({ entryId: "pay-1", amountCents: -2_000, text: "x" }),
		).rejects.toBeInstanceOf(DataSourceError);
		await expect(
			source.moveBetweenEnvelopes({ fromEnvelopeId: "a", toEnvelopeId: "b", cents: 1 }),
		).rejects.toBeInstanceOf(DataSourceError);
		expect((await source.session()).role).toBe("member");
	});

	it("loading: reads and writes never arrive", async () => {
		const source = createMockDataSource({ scenario: "loading" });
		expect(await settled(source.partnerSnapshot())).toBe(pending);
		expect(await settled(source.addEntry({ ...source.suggestedCheck, requestId: "r" }))).toBe(pending);
		expect(await settled(source.saveNote({ entryId: "pay-1", amountCents: -2_000, text: "x" }))).toBe(
			pending,
		);
		expect(
			await settled(source.moveBetweenEnvelopes({ fromEnvelopeId: "a", toEnvelopeId: "b", cents: 1 })),
		).toBe(pending);
		expect((await source.session()).role).toBe("member");
	});
});

describe("writes show up on the next read", () => {
	const feast: SpendRequest = {
		amountCents: 15_000,
		note: "feast",
		date: "2026-12-03",
		envelopeId: "groceries",
	};
	const groceriesLeft = (s: PartnerSnapshot): number | undefined =>
		partnerHome(s, demoNow).envelopes.cards.find((c) => c.id === "groceries")?.leftCents;

	it("adds an entry: the envelope shows less left, and the entry is Morticia's", async () => {
		const source: MockDataSource = createMockDataSource();
		expect(groceriesLeft(await source.partnerSnapshot())).toBe(12_760);
		const result = await source.addEntry({ ...feast, requestId: "r1" });
		expect(result.kind).toBe("write");
		expect(groceriesLeft(await source.partnerSnapshot())).toBe(0);
		expect(source.writes().map((w) => [w.entryId, w.plan.entry.ownerId, w.plan.entry.amountCents])).toEqual([
			["new-1", "morticia", -15_000],
		]);
	});

	it("adds an accepted pull as a move, so the source shows less left", async () => {
		const source = createMockDataSource();
		const result = await source.addEntry({
			...feast,
			requestId: "r1",
			pull: { fromEnvelopeId: "shopping", cents: 2_240 },
		});
		expect(result.kind).toBe("write");
		const home = partnerHome(await source.partnerSnapshot(), demoNow);
		expect(home.envelopes.cards.map((c) => [c.id, c.leftCents])).toEqual([
			["groceries", 0],
			["shopping", 3_560],
			["eatingout", 4_850],
		]);
		expect(source.moves()).toHaveLength(1);
	});

	it("refuses another person's private envelope, by its opaque id, and writes nothing", async () => {
		const source = createMockDataSource();
		const result = await source.addEntry({ ...feast, requestId: "r1", envelopeId: "private-1" });
		expect(result).toEqual({ kind: "problem", problems: ["Pick one of the envelopes, or No envelope."] });
		expect(source.writes()).toEqual([]);
		const home = partnerHome(await source.partnerSnapshot(), demoNow);
		expect(home.envelopeOptions.map((o) => o.value)).not.toContain("private-1");
	});

	it("writes once for a repeated request id", async () => {
		const source = createMockDataSource();
		const first = await source.addEntry({ ...feast, requestId: "same" });
		const second = await source.addEntry({ ...feast, requestId: "same" });
		expect(second).toBe(first);
		expect(source.writes()).toHaveLength(1);
	});

	it("writes nothing when the answer changed, or the request is no good", async () => {
		const source = createMockDataSource({ scenario: "stale" });
		const changed = await source.addEntry({
			...feast,
			requestId: "r1",
			pull: { fromEnvelopeId: "shopping", cents: 2_240 },
		});
		expect(changed.kind).toBe("changed");
		const problem = await source.addEntry({ ...feast, note: "", requestId: "r2" });
		expect(problem.kind).toBe("problem");
		expect([source.writes(), source.moves()]).toEqual([[], []]);
		// A request that didn't write can be tried again with the same id.
		expect((await source.addEntry({ ...feast, requestId: "r2" })).kind).toBe("write");
	});

	it("saves a note, and the payment leaves the needs-a-note list", async () => {
		const source = createMockDataSource();
		expect(partnerHome(await source.partnerSnapshot(), demoNow).needsNote).toHaveLength(2);
		const saved = await source.saveNote({ entryId: "pay-1", amountCents: -2_000, text: "tutor" });
		expect(saved).toMatchObject({ kind: "saved", note: "Venmo - tutor" });
		expect(partnerHome(await source.partnerSnapshot(), demoNow).needsNote.map((n) => n.entryId)).toEqual([
			"pay-2",
		]);
		expect((await source.saveNote({ entryId: "pay-1", amountCents: -2_000, text: "again" })).kind).toBe(
			"problem",
		);
	});

	it("moves money between envelopes", async () => {
		const source = createMockDataSource();
		const moved = await source.moveBetweenEnvelopes({
			fromEnvelopeId: "shopping",
			toEnvelopeId: "eatingout",
			cents: 1_000,
		});
		expect(moved.kind).toBe("write");
		expect(source.moves().map((m) => [m.from, m.to, m.cents, m.by])).toEqual([
			["shopping", "eatingout", 1_000, "morticia"],
		]);
		const home = partnerHome(await source.partnerSnapshot(), demoNow);
		expect(home.envelopes.cards.map((c) => c.leftCents)).toEqual([12_760, 4_800, 5_850]);
		expect(
			(
				await source.moveBetweenEnvelopes({
					fromEnvelopeId: "shopping",
					toEnvelopeId: "eatingout",
					cents: 99_999,
				})
			).kind,
		).toBe("problem");
		expect(source.moves()).toHaveLength(1);
	});

	it("keeps each data source's store to itself", async () => {
		const a = createMockDataSource();
		await a.addEntry({ ...feast, requestId: "r1" });
		expect(createMockDataSource().writes()).toEqual([]);
	});
});

describe("the interface", () => {
	it("is what a page holds: a mock can stand in for the API", () => {
		const source: DataSource = createMockDataSource();
		expect(typeof source.partnerSnapshot).toBe("function");
	});
});
