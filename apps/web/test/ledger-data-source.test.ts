import { describe, expect, it } from "vitest";
import { ledgerView, parseIsoDate, PRIVATE_DESCRIPTION, type LedgerAddRequest } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { DataSourceError, LEDGER_UNDONE_MESSAGE } from "../src/data/data-source.ts";

// The mock's Lynx Ledger: what each switch shows, who sees what, and that every page reads one store.

const viewOf = async (options: Parameters<typeof createMockDataSource>[0]) => {
	const source = createMockDataSource({ now: demoNow, ...options });
	return ledgerView(await source.ledgerSnapshot(), source.now());
};

const charge = (over: Partial<LedgerAddRequest> = {}): LedgerAddRequest => ({
	direction: "out",
	amountText: "6.40",
	note: "Test coffee",
	date: "2026-12-04",
	private: false,
	...over,
});

describe("the ledger in each scenario", () => {
	it("the ordinary Thursday has days under the cushion and a yellow button", async () => {
		const v = await viewOf({ as: "admin" });
		expect(v.today).toBe("2026-12-03");
		expect(v.danger.hidden).toBe(false);
		expect(v.danger.tone).toBe("yellow");
	});

	it("red goes below zero, so the button is red", async () => {
		expect((await viewOf({ as: "admin", scenario: "red" })).danger.tone).toBe("red");
		expect((await viewOf({ as: "admin", scenario: "bad" })).danger.tone).toBe("red");
	});

	it("clear has no day under the cushion, so the button is hidden", async () => {
		const v = await viewOf({ as: "admin", scenario: "clear" });
		expect(v.danger.hidden).toBe(true);
		expect(v.danger.clearText).toMatch(/^No day in the next 90 days/);
	});

	it("empty has nothing on any day", async () => {
		const v = await viewOf({ as: "admin", scenario: "empty" });
		expect(v.columns.every((c) => c.entries.length === 0)).toBe(true);
		expect(v.danger.hidden).toBe(true);
	});

	it("stale shows the amber banner, and the other states do not", async () => {
		expect((await viewOf({ as: "admin", scenario: "stale" })).banner?.text).toBeTruthy();
		expect((await viewOf({ as: "admin" })).banner).toBeUndefined();
	});

	it("over has an envelope over its week", async () => {
		const v = await viewOf({ as: "admin", scenario: "over" });
		expect([...v.envelopes.cards, ...v.envelopes.more].some((c) => c.status === "over")).toBe(true);
	});

	it("error rejects with words and loading never answers", async () => {
		const error: unknown = await createMockDataSource({ scenario: "error" })
			.ledgerSnapshot()
			.then(
				() => undefined,
				(e: unknown) => e,
			);
		expect(error).toBeInstanceOf(DataSourceError);
		let answered = false;
		void createMockDataSource({ scenario: "loading" })
			.ledgerSnapshot()
			.then(() => (answered = true));
		await new Promise((r) => setTimeout(r, 20));
		expect(answered).toBe(false);
	});

	it("is plain JSON", async () => {
		const snapshot = await createMockDataSource({ as: "admin" }).ledgerSnapshot();
		expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
	});
});

describe("Private", () => {
	const gift = (v: ReturnType<typeof ledgerView>) =>
		v.columns.flatMap((c) => c.entries).find((e) => e.private && e.amountCents === -4_800);

	it("Gomez sees Morticia's gift only as a Private transaction, with its amount", async () => {
		const seen = gift(await viewOf({ as: "admin" }));
		expect(seen).toMatchObject({ name: PRIVATE_DESCRIPTION, withheld: true });
	});

	it("Morticia, who ticked it, reads it", async () => {
		const seen = gift(await viewOf({ as: "member" }));
		expect(seen).toMatchObject({ name: "Birthday present for Gomez", withheld: false });
	});
});

describe("a locked day", () => {
	it("refuses a new transaction, in words, and writes nothing", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const before = (await source.ledgerSnapshot()).ledger.entries.length;
		const result = await source.addTransaction({
			...charge({ date: "2026-12-01" }),
			requestId: "locked-0001",
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.firstField).toBe("day");
		expect(result.problems.at(0)?.message).toMatch(/is posted and locked/);
		expect((await source.ledgerSnapshot()).ledger.entries).toHaveLength(before);
	});
});

describe("one store for every page", () => {
	it("a charge added on the dashboard shows on the ledger, and a transaction added on the ledger shows on the dashboard", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const fromDashboard = await source.addCharge({
			amountCents: 2_000,
			note: "From the dashboard",
			date: "2026-12-04",
			requestId: "dash-0001",
		});
		expect(fromDashboard.kind).toBe("write");
		const onLedger = (await source.ledgerSnapshot()).ledger.entries.filter(
			(e) => e.note === "From the dashboard",
		);
		expect(onLedger).toHaveLength(1);
		const added = await source.addTransaction({
			...charge({ note: "From the ledger" }),
			requestId: "led-0001",
		});
		expect(added.ok).toBe(true);
		const onDashboard = (await source.dashboardSnapshot()).ledger.entries.filter(
			(e) => e.note === "From the ledger",
		);
		expect(onDashboard).toHaveLength(1);
	});

	it("an added row moves the day's balance and appears in its column with the maker", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const before = ledgerView(await source.ledgerSnapshot(), source.now(), parseIsoDate("2026-12-04"));
		await source.addTransaction({
			...charge({ amountText: "100.00", note: "Ledger test" }),
			requestId: "led-0002",
		});
		const after = ledgerView(await source.ledgerSnapshot(), source.now(), parseIsoDate("2026-12-04"));
		const column = after.columns.find((c) => c.key === "2026-12-04");
		const entry = column?.entries.find((e) => e.name === "Ledger test");
		expect(entry).toMatchObject({ amountText: "-$100.00", madeBy: { id: "gomez" }, status: "planned" });
		expect(
			(column?.end?.cents ?? 0) - (before.columns.find((c) => c.key === "2026-12-04")?.end?.cents ?? 0),
		).toBe(-10_000);
	});
});

describe("Undo of an added transaction", () => {
	it("says it is deleted for good, and the other person cannot undo what is not theirs", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const added = await source.addTransaction({ ...charge(), requestId: "led-0003" });
		if (!added.ok) throw new Error("add");
		const undone = await source.undoTransaction(added.entryId, "undo-0003");
		expect(undone).toEqual({
			kind: "undone",
			entryId: added.entryId,
			movedBack: false,
			message: LEDGER_UNDONE_MESSAGE,
		});
		expect(LEDGER_UNDONE_MESSAGE).toContain("deleted for good");
		const member = createMockDataSource({ now: demoNow, as: "member" });
		const none = await member.undoTransaction("led-001", "undo-0004");
		expect(none).toMatchObject({ kind: "refused", reason: "not-yours" });
	});

	it("an entry the household had before (not added through the app) cannot be undone, for the admin either", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const result = await source.undoTransaction("led-001", "undo-0005");
		expect(result).toMatchObject({ kind: "refused", reason: "not-found" });
	});
});

describe("the ledger and the other pages' writes", () => {
	it("a request id used by another page's add can't be used to undo a ledger transaction", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const added = await source.addTransaction({ ...charge(), requestId: "led-0010" });
		if (!added.ok) throw new Error("add");
		await source.addEntry({
			amountCents: 500,
			note: "Partner add",
			date: "2026-12-03",
			requestId: "partner-0010",
		});
		await source.addCharge({
			amountCents: 500,
			note: "Dash add",
			date: "2026-12-03",
			requestId: "dash-0010",
		});
		for (const used of ["led-0010", "partner-0010", "dash-0010"]) {
			await expect(source.undoTransaction(added.entryId, used)).rejects.toMatchObject({ status: 409 });
		}
		expect((await source.undoTransaction(added.entryId, "fresh-0010")).kind).toBe("undone");
	});

	it("Undo of the same press is answered the same way (a retry), and a different press sees the row gone", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const added = await source.addTransaction({ ...charge(), requestId: "led-0011" });
		if (!added.ok) throw new Error("add");
		const first = await source.undoTransaction(added.entryId, "press-a");
		expect(await source.undoTransaction(added.entryId, "press-a")).toEqual(first);
		expect(await source.undoTransaction(added.entryId, "press-b")).toMatchObject({
			kind: "refused",
			reason: "already-undone",
		});
		// The same press on another entry is its own answer.
		const other = await source.addTransaction({ ...charge({ note: "Other" }), requestId: "led-0012" });
		if (!other.ok) throw new Error("add");
		expect(await source.undoTransaction(other.entryId, "press-a")).toMatchObject({
			kind: "undone",
			entryId: other.entryId,
		});
		expect((await source.ledgerSnapshot()).ledger.entries.some((e) => e.note === "Other")).toBe(false);
	});

	it("a transaction the Partner page undoes (archives) is gone from the ledger too", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const added = await source.addTransaction({ ...charge({ note: "Archive me" }), requestId: "led-0013" });
		if (!added.ok) throw new Error("add");
		await source.undo(added.entryId, "partner-undo-0013");
		const entries = (await source.ledgerSnapshot()).ledger.entries;
		expect(entries.some((e) => e.note === "Archive me")).toBe(false);
	});

	it("a move made on Partner's page shows in the ledger's envelopes", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const before = (await source.ledgerSnapshot()).ledger.moves.length;
		await source.moveBetweenEnvelopes({ fromEnvelopeId: "shopping", toEnvelopeId: "eatingout", cents: 100 });
		expect((await source.ledgerSnapshot()).ledger.moves).toHaveLength(before + 1);
	});
});
