import { describe, expect, it } from "vitest";
import {
	dashboardHome,
	partnerCheck,
	partnerHome,
	recentlyAdded,
	UNDONE_MESSAGES,
	UNDO_MESSAGES,
	type PartnerCheckAnswer,
	type PartnerSnapshot,
	type SpendRequest,
} from "@home-budget/core";
import { demoNow, unlockedNow } from "@home-budget/mocks";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { signOutFallback } from "../src/data/index.ts";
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

	it("carries each person's built-in avatar key, or null for initials (the no-avatars switch)", async () => {
		const session = await createMockDataSource().session();
		expect(session.avatars).toEqual({
			gomez: "badge-1",
			morticia: "badge-2",
			wednesday: null,
			pugsley: null,
		});
		const none = await createMockDataSource({ noAvatars: true }).session();
		expect(none.avatars).toEqual({ gomez: null, morticia: null, wednesday: null, pugsley: null });
		expect(mockOptionsFromSearch("?avatars=none", true)).toEqual({ noAvatars: true });
		expect(mockOptionsFromSearch("?avatars=none", false)).toEqual({});
		expect(mockOptionsFromSearch("?avatars=all", true)).toEqual({});
	});

	it("reads the snapshot as that person", async () => {
		expect((await createMockDataSource({ as: "admin" }).partnerSnapshot()).viewerId).toBe("gomez");
	});
});

describe("the Log out fallback", () => {
	it("is nothing on the demo build (the mock build holds no login address at all)", async () => {
		expect(await signOutFallback()).toBeUndefined();
	});

	it("is nothing in a session the mock makes: the demo's session carries no sign-out address", async () => {
		expect((await createMockDataSource({ as: "admin" }).session()).signOutUrl).toBeUndefined();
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
		tight: "no",
		bad: "no",
		locked: "yes",
		recent: "yes",
		unlocked: "yes",
		noruns: "yes",
		cleanrun: "yes",
		failedpull: "yes",
		undone: "yes",
		// The Lynx Ledger's states: Partner's page is the ordinary Thursday.
		red: "yes",
		clear: "yes",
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
		expect(home.envelopes.cards.at(0)).toMatchObject({ status: "over", big: "−$12.40 left" });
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
	// No sales tax (groceries), so these tests are about the write, not the tax (see "adds the household's sales tax").
	const feast: SpendRequest = {
		amountCents: 15_000,
		note: "feast",
		date: "2026-12-03",
		envelopeId: "groceries",
		noTax: true,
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

	it("adds the household's sales tax by default: the entry is the total, and 'No sales tax on this' writes the price (MR-182)", async () => {
		const source: MockDataSource = createMockDataSource();
		const taxed = await source.addEntry({
			amountCents: 4_000,
			note: "shoes",
			date: "2026-12-03",
			requestId: "t1",
		});
		expect(taxed).toMatchObject({ kind: "write", plan: { price: { kind: "taxed", taxCents: 290 } } });
		const exempt = await source.addEntry({
			amountCents: 4_000,
			note: "shoes again",
			date: "2026-12-03",
			noTax: true,
			requestId: "t2",
		});
		expect(exempt).toMatchObject({ kind: "write", plan: { price: { kind: "exempt", taxCents: 0 } } });
		expect(source.writes().map((w) => w.plan.entry.amountCents)).toEqual([-4_290, -4_000]);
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

	it("a retry of the same press moves once and gets the first answer", async () => {
		const source = createMockDataSource();
		const press = { fromEnvelopeId: "shopping", toEnvelopeId: "eatingout", cents: 1_000, requestId: "m1" };
		const first = await source.moveBetweenEnvelopes(press);
		const again = await source.moveBetweenEnvelopes(press);
		expect(again).toEqual(first);
		expect(source.moves()).toHaveLength(1);
		// A refusal is not remembered: the same press may be sent again once the numbers allow it.
		const tooMuch = { ...press, cents: 99_999, requestId: "m2" };
		expect((await source.moveBetweenEnvelopes(tooMuch)).kind).toBe("problem");
		expect((await source.moveBetweenEnvelopes({ ...tooMuch, cents: 100 })).kind).toBe("write");
		expect(source.moves()).toHaveLength(2);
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

describe("the admin's dashboard", () => {
	const homeOf = async (options: Parameters<typeof createMockDataSource>[0] = {}) => {
		const source = createMockDataSource({ as: "admin", ...options });
		return dashboardHome(await source.dashboardSnapshot(), source.now());
	};
	const mortgage = (h: Awaited<ReturnType<typeof homeOf>>) => h.tiles.find((t) => t.id === "mortgage");

	it("is the ordinary Thursday: good, locked until the next mortgage payday, fresh", async () => {
		const h = await homeOf();
		expect(h.verdict.tone).toBe("good");
		expect(mortgage(h)?.value).toBe("Locked until Fri, Dec 4");
		expect(h.banner).toBeUndefined();
		expect(h.jobHealth.ok).toBe(true);
		expect(h.viewer).toMatchObject({ name: "Gomez", isAdmin: true });
	});

	it("is read as whoever's using the app: Morticia gets the Member variant", async () => {
		const source = createMockDataSource();
		const h = dashboardHome(await source.dashboardSnapshot(), source.now());
		expect(h.viewer).toMatchObject({ name: "Morticia", isAdmin: false });
		expect(h.jobHealth.reconcile.enabled).toBe(false);
		expect(h.savings.status).toBe("ok");
		expect(h.owedToFamily.status).toBe("ok");
		expect(JSON.stringify(await source.dashboardSnapshot())).not.toContain("train set");
	});

	it("is plain JSON in every scenario, for both people", async () => {
		for (const scenario of [undefined, ...MOCK_SCENARIOS]) {
			if (scenario === "error" || scenario === "loading") continue;
			for (const as of ["member", "admin"] as const) {
				const snapshot = await createMockDataSource({
					...(scenario ? { scenario } : {}),
					as,
				}).dashboardSnapshot();
				expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
			}
		}
	});

	it("tight: one day below zero", async () => {
		expect((await homeOf({ scenario: "tight" })).verdict).toMatchObject({ tone: "tight", belowZeroDays: 1 });
	});

	it("bad: two weeks below zero", async () => {
		expect((await homeOf({ scenario: "bad" })).verdict).toMatchObject({ tone: "bad", belowZeroDays: 15 });
	});

	it("locked: the mortgage tile says Locked until the lock ends", async () => {
		expect(mortgage(await homeOf({ scenario: "locked" }))).toMatchObject({
			value: "Locked until Fri, Dec 4",
			icon: "lock",
		});
	});

	it("unlocked: the clock is the Tuesday after, and the tile shows the pot against the escrow target", async () => {
		const source = createMockDataSource({ scenario: "unlocked", as: "admin" });
		expect(source.now()).toEqual(unlockedNow);
		const h = dashboardHome(await source.dashboardSnapshot(), source.now());
		expect(h.today).toBe("2026-12-08");
		expect(mortgage(h)).toMatchObject({ value: "$725.00 of $1,500.00 · borrowable", sub: "" });
		expect(h.banner).toBeUndefined();
		expect(h.verdict.tone).toBe("good");
	});

	it("stale: banner, dimmed tiles and a job-health warning", async () => {
		const h = await homeOf({ scenario: "stale" });
		expect(h.banner?.text).toBe("Numbers may be out of date.");
		expect(h.tiles.every((t) => t.dimmed)).toBe(true);
		expect(h.jobHealth).toMatchObject({ ok: false, warnings: ["No bank pull has worked in 40 hours."] });
	});

	it("empty: no payday, no note line", async () => {
		const h = await homeOf({ scenario: "empty" });
		expect(h.tiles.find((t) => t.id === "next-payday")?.value).toBe("None set up yet");
		expect(h.needsNote.count).toBe(0);
	});

	it("over: Groceries shows over on the dashboard too", async () => {
		expect((await homeOf({ scenario: "over" })).envelopes.cards.at(0)).toMatchObject({ big: "−$12.40 left" });
	});

	it("error: reads and writes fail; loading: they never arrive", async () => {
		const failing = createMockDataSource({ scenario: "error" });
		await expect(failing.dashboardSnapshot()).rejects.toBeInstanceOf(DataSourceError);
		await expect(failing.addCharge({ ...failing.suggestedCheck, requestId: "r" })).rejects.toBeInstanceOf(
			DataSourceError,
		);
		const hanging = createMockDataSource({ scenario: "loading" });
		expect(await settled(hanging.dashboardSnapshot())).toBe(pending);
		expect(await settled(hanging.addCharge({ ...hanging.suggestedCheck, requestId: "r" }))).toBe(pending);
	});

	describe("Add a charge", () => {
		const lunch = { amountCents: 2_000, note: "lunch", date: "2026-12-03", envelopeId: "eatingout" };
		const eatingOutLeft = (cards: readonly { id: string; leftCents?: number }[]) =>
			cards.find((c) => c.id === "eatingout")?.leftCents;

		it("writes the entry as Gomez, and it shows on his page and on Partner's", async () => {
			const source = createMockDataSource({ as: "admin" });
			const result = await source.addCharge({ ...lunch, requestId: "c1" });
			expect(result.kind).toBe("write");
			expect(source.writes().map((w) => [w.entryId, w.plan.entry.ownerId, w.plan.entry.amountCents])).toEqual(
				[["new-1", "gomez", -2_000]],
			);
			const h = dashboardHome(await source.dashboardSnapshot(), source.now());
			expect(eatingOutLeft(h.envelopes.cards)).toBe(2_850);
			const partner = partnerHome(await source.partnerSnapshot(), source.now());
			expect(eatingOutLeft(partner.envelopes.cards)).toBe(2_850);
		});

		it("shows an entry added on Partner's page on the dashboard", async () => {
			const source = createMockDataSource({ as: "admin" });
			await source.addEntry({ ...lunch, noTax: true, requestId: "e1" });
			const h = dashboardHome(await source.dashboardSnapshot(), source.now());
			expect(eatingOutLeft(h.envelopes.cards)).toBe(2_850);
		});

		it("is owned by Morticia when she adds it from the same page", async () => {
			const source = createMockDataSource();
			await source.addCharge({ ...lunch, requestId: "c1" });
			expect(source.writes().map((w) => w.plan.entry.ownerId)).toEqual(["morticia"]);
		});

		it("moves the checking balance's forecast, not the posted balance", async () => {
			const source = createMockDataSource({ as: "admin" });
			const before = dashboardHome(await source.dashboardSnapshot(), source.now());
			await source.addCharge({ amountCents: 10_000, note: "tools", date: "2026-12-10", requestId: "c1" });
			const after = dashboardHome(await source.dashboardSnapshot(), source.now());
			expect(after.numbers.checkingCents).toBe(before.numbers.checkingCents);
			expect(after.chart.points.at(7)?.cents).toBe((before.chart.points.at(7)?.cents ?? 0) - 10_000);
		});

		it("writes once for a repeated request id, and nothing for a bad request", async () => {
			const source = createMockDataSource({ as: "admin" });
			const first = await source.addCharge({ ...lunch, requestId: "same" });
			expect(await source.addCharge({ ...lunch, requestId: "same" })).toBe(first);
			expect(source.writes()).toHaveLength(1);
			const bad = await source.addCharge({ ...lunch, note: "", requestId: "bad" });
			expect(bad).toEqual({
				kind: "problem",
				problems: ["Add a short note first, so you know what it was."],
			});
			expect(source.writes()).toHaveLength(1);
			// A request that didn't write can be tried again with the same id.
			expect((await source.addCharge({ ...lunch, requestId: "bad" })).kind).toBe("write");
		});
	});
});

describe("undo on the mock source", () => {
	const spend: SpendRequest = {
		amountCents: 1_500,
		note: "socks",
		date: "2026-12-03",
		envelopeId: "shopping",
	};
	const lastId = (source: MockDataSource): string => source.writes().at(-1)?.entryId ?? "";

	it("Add it names the entry it wrote, and Undo archives it: gone from the entries and the recent list", async () => {
		const source = createMockDataSource();
		const added = await source.addEntry({ ...spend, requestId: "add-0001" });
		expect(added).toMatchObject({ kind: "write", entryId: "new-1" });
		const before = await source.partnerSnapshot();
		expect(recentlyAdded(before, source.now()).rows.map((r) => [r.entryId, r.canUndo])).toEqual([
			["new-1", true],
			["entry-3", false],
			["entry-4", false],
			["entry-2", false],
			["pay-2", false],
		]);

		const result = await source.undo("new-1", "undo-0001");
		expect(result).toEqual({
			kind: "undone",
			entryId: "new-1",
			movedBack: false,
			message: UNDONE_MESSAGES.entry,
		});
		const after = await source.partnerSnapshot();
		expect(after.ledger.entries.some((e) => e.id === "new-1")).toBe(false);
		expect(recentlyAdded(after, source.now()).rows.map((r) => r.entryId)).toEqual([
			"entry-3",
			"entry-4",
			"entry-2",
			"pay-2",
		]);
	});

	it("a second Undo of it is already undone, and a retry of the same press replays the first answer", async () => {
		const source = createMockDataSource();
		await source.addEntry({ ...spend, requestId: "add-0002" });
		const first = await source.undo("new-1", "undo-0002");
		expect(await source.undo("new-1", "undo-0002")).toBe(first);
		expect(await source.undo("new-1", "undo-0003")).toEqual({
			kind: "refused",
			reason: "already-undone",
			message: UNDO_MESSAGES["already-undone"],
		});
	});

	it("an accepted pull's move goes back with the entry", async () => {
		const source = createMockDataSource({ scenario: "over" });
		const request = { ...source.suggestedCheck, requestId: "add-0003" };
		const checked = partnerCheck(await source.partnerSnapshot(), source.suggestedCheck, source.now());
		if (!checked.ok || checked.pulls.length === 0) throw new Error("expected a pull offer");
		const offer = checked.pulls.at(0);
		if (offer === undefined) throw new Error("expected a pull offer");
		await source.addEntry({
			...request,
			pull: { fromEnvelopeId: offer.fromEnvelopeId, cents: offer.cents },
		});
		const moves = source.moves().length;
		expect(moves).toBeGreaterThan(0);
		const result = await source.undo(lastId(source), "undo-0004");
		expect(result).toMatchObject({ kind: "undone", movedBack: true, message: UNDONE_MESSAGES.entryAndMove });
		expect(source.moves()).toHaveLength(moves - 1);
	});

	it("a Member can't undo the admin's entry, and the admin can undo the Member's", async () => {
		const source = createMockDataSource({ scenario: "recent" });
		expect(await source.undo("recent-tea", "undo-0005")).toMatchObject({
			kind: "refused",
			reason: "not-yours",
		});
		const admin = createMockDataSource({ scenario: "recent", as: "admin" });
		expect(await admin.undo("recent-socks", "undo-0006")).toMatchObject({ kind: "undone" });
		expect(await admin.undo("recent-lunch", "undo-0007")).toMatchObject({
			kind: "refused",
			reason: "locked",
		});
	});

	it("refuses a locked entry, one that changed after it was added, and one that isn't there", async () => {
		const source = createMockDataSource({ scenario: "recent" });
		expect(await source.undo("recent-lunch", "undo-0008")).toMatchObject({
			kind: "refused",
			reason: "locked",
		});
		expect(await source.undo("recent-bus", "undo-0009")).toMatchObject({
			kind: "refused",
			reason: "changed",
		});
		expect(await source.undo("nope", "undo-0010")).toMatchObject({ kind: "refused" });
		// Nothing was archived by a refusal.
		const rows = recentlyAdded(await source.partnerSnapshot(), source.now()).rows;
		expect(rows.map((r) => r.entryId)).toEqual([
			"recent-socks",
			"recent-tea",
			"recent-lunch",
			"recent-bus",
			"recent-train",
		]);
	});

	it("a request id is for one entry: the same id on another entry is a new press", async () => {
		const source = createMockDataSource({ scenario: "recent", as: "admin" });
		expect(await source.undo("recent-socks", "undo-0020")).toMatchObject({ kind: "undone" });
		expect(await source.undo("recent-tea", "undo-0020")).toMatchObject({
			kind: "undone",
			entryId: "recent-tea",
		});
	});

	it("the id of an Add it can't be reused to undo it: refused in words, nothing archived", async () => {
		const source = createMockDataSource();
		await source.addEntry({ ...spend, requestId: "add-0030" });
		await expect(source.undo("new-1", "add-0030")).rejects.toMatchObject({
			status: 409,
			message: "That request id was already used to add this entry. Make a new request to undo it.",
		});
		expect(recentlyAdded(await source.partnerSnapshot(), source.now()).rows).toHaveLength(5);
	});

	it("every undo rejects with words when the source is down", async () => {
		await expect(createMockDataSource({ scenario: "error" }).undo("x", "undo-0011")).rejects.toBeInstanceOf(
			DataSourceError,
		);
		expect(await settled(createMockDataSource({ scenario: "loading" }).undo("x", "undo-0012"))).toBe(pending);
	});
});
