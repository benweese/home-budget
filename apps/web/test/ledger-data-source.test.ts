import { describe, expect, it } from "vitest";
import {
	LEDGER_AUDIT_NOTES,
	ledgerView,
	parseIsoDate,
	PRIVATE_DESCRIPTION,
	type LedgerAddRequest,
} from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { createMockDataSource, LEDGER_UNDO_STALE } from "../src/data/mock-data-source.ts";
import {
	DataSourceError,
	LEDGER_UNDONE_MESSAGE,
	type EditTransactionRequest,
} from "../src/data/data-source.ts";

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
		expect(entry).toMatchObject({ amountText: "−$100.00", madeBy: { id: "gomez" }, status: "planned" });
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

// Edit, Private, remove and their Undo on the mock (the contract tests run the same promises on any source).

const entryNamed = async (source: ReturnType<typeof createMockDataSource>, note: string, date: string) => {
	const found = (await source.ledgerSnapshot()).ledger.entries.find(
		(e) => e.note === note && e.date === date,
	);
	if (found === undefined) throw new Error(`no ${note} on ${date}`);
	return found;
};
const editOf = (id: string, over: Partial<EditTransactionRequest> = {}): EditTransactionRequest => ({
	entryId: id,
	amountText: "32.10",
	note: "Lurch Hardware",
	date: "2026-12-03",
	envelopeId: "shopping",
	status: "charged",
	private: false,
	requestId: `edit-${id}`,
	...over,
});
const statusOn = async (source: ReturnType<typeof createMockDataSource>, id: string) => {
	const snapshot = await source.ledgerSnapshot();
	return {
		entry: snapshot.ledger.entries.find((e) => e.id === id),
		facts: snapshot.entryFacts.find((f) => f.entryId === id),
	};
};

describe("editing a household transaction", () => {
	it("saves the change, shows it on the ledger, and a hand-set Posted stays unconfirmed (not locked)", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const hardware = await entryNamed(source, "Lurch Hardware", "2026-12-03");
		const result = await source.editTransaction(
			editOf(hardware.id, { amountText: "35.00", status: "posted" }),
		);
		expect(result.ok).toBe(true);
		const { entry, facts } = await statusOn(source, hardware.id);
		expect(entry).toMatchObject({ amountCents: -3_500, status: "posted" });
		expect(facts).toMatchObject({ confirmed: false, source: "typed" });
		const view = ledgerView(await source.ledgerSnapshot(), source.now());
		const shown = view.columns.flatMap((c) => c.entries).find((e) => e.id === hardware.id);
		expect(shown).toMatchObject({ amountText: "−$35.00", awaitingBank: true, lock: false });
	});

	it("moves the balances: the day it left and the day it landed on", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const hardware = await entryNamed(source, "Lurch Hardware", "2026-12-03");
		const at = async (key: string) =>
			ledgerView(await source.ledgerSnapshot(), source.now(), parseIsoDate("2026-12-04")).columns.find(
				(c) => c.key === key,
			)?.end?.cents ?? 0;
		const before = await at("2026-12-04");
		await source.editTransaction(editOf(hardware.id, { date: "2026-12-04" }));
		expect(await at("2026-12-04")).toBe(before - 3_210);
	});

	it("keeps the bank's amount on a bank row, and lets a Pending one be set back to Charged by hand", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const roost = await entryNamed(source, "The Raven's Roost", "2026-12-02");
		const result = await source.editTransaction(
			editOf(roost.id, {
				amountText: "1.00",
				note: "The Raven's Roost",
				date: "2026-12-02",
				envelopeId: "eatingout",
				status: "charged",
			}),
		);
		expect(result.ok).toBe(true);
		expect((await statusOn(source, roost.id)).entry).toMatchObject({
			amountCents: -2_650,
			status: "charged",
		});
	});

	it("refuses a locked row and a move onto a locked day, in words, and writes nothing", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const grocer = await entryNamed(source, "Graveside Grocer", "2026-12-01");
		const locked = await source.editTransaction(editOf(grocer.id, { requestId: "e-1" }));
		expect(locked).toMatchObject({ ok: false, kind: "refused" });
		const hardware = await entryNamed(source, "Lurch Hardware", "2026-12-03");
		const moved = await source.editTransaction(editOf(hardware.id, { date: "2026-12-01", requestId: "e-2" }));
		expect(moved).toMatchObject({ ok: false, kind: "fields", firstField: "day" });
		expect(source.ledgerAudit()).toEqual([]);
		expect((await statusOn(source, hardware.id)).entry?.date).toBe("2026-12-03");
	});

	it("a retry of the same press writes once and gets the same answer", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const hardware = await entryNamed(source, "Lurch Hardware", "2026-12-03");
		const first = await source.editTransaction(
			editOf(hardware.id, { amountText: "40.00", requestId: "same" }),
		);
		const again = await source.editTransaction(
			editOf(hardware.id, { amountText: "99.00", requestId: "same" }),
		);
		expect(again).toEqual(first);
		expect(source.ledgerAudit()).toHaveLength(1);
		expect((await statusOn(source, hardware.id)).entry?.amountCents).toBe(-4_000);
	});

	it("unlock and lock again: the admin only, one audit line each, a repeat of the press answers the same", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const grocer = await entryNamed(source, "Graveside Grocer", "2026-12-01");
		const first = await source.unlockTransaction({ entryId: grocer.id, requestId: "lock-1" });
		expect(first).toMatchObject({ ok: true, plan: { kind: "unlock" } });
		expect(await source.unlockTransaction({ entryId: grocer.id, requestId: "lock-1" })).toEqual(first);
		expect(source.ledgerAudit()).toEqual([LEDGER_AUDIT_NOTES.unlock]);
		expect((await statusOn(source, grocer.id)).facts).toMatchObject({ confirmed: false, unlocked: true });
		// A new press on an open line says so, and writes nothing.
		expect(await source.unlockTransaction({ entryId: grocer.id, requestId: "lock-2" })).toMatchObject({
			ok: false,
		});
		const back = await source.relockTransaction({ entryId: grocer.id, requestId: "lock-3" });
		expect(back).toMatchObject({ ok: true, plan: { kind: "relock" } });
		expect(source.ledgerAudit()).toEqual([LEDGER_AUDIT_NOTES.unlock, LEDGER_AUDIT_NOTES.relock]);
		expect((await statusOn(source, grocer.id)).facts).toMatchObject({ confirmed: true });
		expect((await statusOn(source, grocer.id)).facts?.unlocked).toBeUndefined();
		// Changing the lock leaves no Undo: the other button is the way back, and an edit's Undo goes stale.
		expect(await source.relockTransaction({ entryId: grocer.id, requestId: "lock-4" })).toMatchObject({
			ok: false,
		});
	});

	it("unlock bumps the version, so an Undo from before it is stale", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const grocer = await entryNamed(source, "Graveside Grocer", "2026-12-01");
		const hidden = await source.setPrivate({ entryId: grocer.id, private: true, requestId: "lock-p" });
		if (!hidden.ok) throw new Error("the Private change should work");
		await source.unlockTransaction({ entryId: grocer.id, requestId: "lock-u" });
		expect(await source.undoLedgerChange(hidden.undoId, "lock-undo")).toMatchObject({
			kind: "refused",
			message: LEDGER_UNDO_STALE,
		});
	});

	it("a Member is refused with a 403 before anything is read, and nothing is written", async () => {
		const source = createMockDataSource({ now: demoNow, as: "member" });
		const grocer = await entryNamed(source, "Graveside Grocer", "2026-12-01");
		await expect(source.unlockTransaction({ entryId: grocer.id, requestId: "m-1" })).rejects.toMatchObject({
			status: 403,
		});
		await expect(source.relockTransaction({ entryId: grocer.id, requestId: "m-2" })).rejects.toMatchObject({
			status: 403,
		});
		expect(source.ledgerAudit()).toEqual([]);
	});

	it("an unlock or lock again that can't reach the server rejects, and one id is one kind of change", async () => {
		const bad = createMockDataSource({ now: demoNow, as: "admin", scenario: "error" });
		await expect(bad.unlockTransaction({ entryId: "x", requestId: "z1" })).rejects.toBeInstanceOf(
			DataSourceError,
		);
		await expect(bad.relockTransaction({ entryId: "x", requestId: "z2" })).rejects.toBeInstanceOf(
			DataSourceError,
		);
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const grocer = await entryNamed(source, "Graveside Grocer", "2026-12-01");
		await source.unlockTransaction({ entryId: grocer.id, requestId: "kind-1" });
		await expect(source.relockTransaction({ entryId: grocer.id, requestId: "kind-1" })).rejects.toMatchObject(
			{
				status: 409,
			},
		);
		await expect(source.editTransaction(editOf(grocer.id, { requestId: "kind-1" }))).rejects.toMatchObject({
			status: 409,
		});
	});

	it("a request id belongs to one kind of change", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const hardware = await entryNamed(source, "Lurch Hardware", "2026-12-03");
		await source.editTransaction(editOf(hardware.id, { requestId: "mixed" }));
		await expect(
			source.removeTransaction({ entryId: hardware.id, requestId: "mixed" }),
		).rejects.toMatchObject({
			status: 409,
		});
		await expect(source.undoLedgerChange("whatever", "mixed")).rejects.toMatchObject({ status: 409 });
		// An edit and a Private change are two kinds too: one id across them is refused, not answered with the first's answer.
		await expect(
			source.setPrivate({ entryId: hardware.id, private: true, requestId: "mixed" }),
		).rejects.toMatchObject({ status: 409 });
		await source.setPrivate({ entryId: hardware.id, private: true, requestId: "priv" });
		await expect(source.editTransaction(editOf(hardware.id, { requestId: "priv" }))).rejects.toMatchObject({
			status: 409,
		});
	});

	it("a row added through a page and then removed on the ledger is gone from the dashboard and Partner's page too, and Undo puts it back on all of them", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const added = await source.addTransaction({ ...charge({ note: "To remove" }), requestId: "led-rm-1" });
		if (!added.ok) throw new Error("add");
		const gone = await source.removeTransaction({ entryId: added.entryId, requestId: "led-rm-2" });
		if (!gone.ok) throw new Error("remove");
		for (const snapshot of [await source.dashboardSnapshot(), await source.partnerSnapshot()]) {
			expect(snapshot.ledger.entries.some((e) => e.id === added.entryId)).toBe(false);
		}
		await source.undoLedgerChange(gone.undoId, "led-rm-3");
		for (const snapshot of [await source.dashboardSnapshot(), await source.partnerSnapshot()]) {
			expect(snapshot.ledger.entries.some((e) => e.id === added.entryId)).toBe(true);
		}
	});

	it("an edit of one of the ledger household's own rows stays on the ledger: the other pages' households are a different set of rows", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const hardware = await entryNamed(source, "Lurch Hardware", "2026-12-03");
		await source.removeTransaction({ entryId: hardware.id, requestId: "led-seed-rm" });
		const other = (await source.dashboardSnapshot()).ledger.entries;
		expect(other.some((e) => e.id === hardware.id || e.note === "Lurch Hardware")).toBe(false);
	});

	it("an edit shows on the other pages when the row was added through a page, and Undo adding then refuses (changed since)", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const added = await source.addTransaction({ ...charge({ note: "To edit" }), requestId: "led-edit-1" });
		if (!added.ok) throw new Error("add");
		const edited = await source.editTransaction(
			editOf(added.entryId, { amountText: "9.99", note: "Edited here", date: "2026-12-04", envelopeId: "" }),
		);
		expect(edited.ok).toBe(true);
		const onDashboard = (await source.dashboardSnapshot()).ledger.entries.find((e) => e.id === added.entryId);
		expect(onDashboard).toMatchObject({ note: "Edited here", amountCents: -999 });
		expect(await source.undoTransaction(added.entryId, "undo-after-edit")).toMatchObject({
			kind: "refused",
			reason: "changed",
		});
	});
});

describe("Private on the ledger", () => {
	it("ticks Private on the person's own row: they still read it, and the tag shows", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const hardware = await entryNamed(source, "Lurch Hardware", "2026-12-03");
		await source.editTransaction(editOf(hardware.id, { private: true }));
		const view = ledgerView(await source.ledgerSnapshot(), source.now());
		expect(view.columns.flatMap((c) => c.entries).find((e) => e.id === hardware.id)).toMatchObject({
			name: "Lurch Hardware",
			private: true,
			withheld: false,
		});
		expect((await statusOn(source, hardware.id)).facts?.privateBy).toBe("gomez");
	});

	it("the other person's Private row opens read-only and refuses every change, even the admin's", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const gift = (await source.ledgerSnapshot()).ledger.entries.find((e) => e.amountCents === -4_800);
		if (gift === undefined) throw new Error("no gift");
		expect(gift.note).toBe(PRIVATE_DESCRIPTION);
		const edit = await source.editTransaction(editOf(gift.id, { requestId: "p-1" }));
		expect(edit).toMatchObject({ ok: false, kind: "refused" });
		expect(!edit.ok && edit.kind === "refused" ? edit.message : "").toContain("Only Morticia");
		const untick = await source.setPrivate({ entryId: gift.id, private: false, requestId: "p-2" });
		expect(untick).toMatchObject({ ok: false, kind: "refused" });
		expect(await source.removeTransaction({ entryId: gift.id, requestId: "p-3" })).toMatchObject({
			ok: false,
		});
	});

	it("only the person who ticked it can untick it", async () => {
		const source = createMockDataSource({ now: demoNow, as: "member" });
		const gift = (await source.ledgerSnapshot()).ledger.entries.find((e) => e.amountCents === -4_800);
		if (gift === undefined) throw new Error("no gift");
		expect(gift.note).toBe("Birthday present for Gomez");
		const untick = await source.setPrivate({ entryId: gift.id, private: false, requestId: "p-4" });
		expect(untick.ok).toBe(true);
		expect((await statusOn(source, gift.id)).facts?.privateBy).toBeUndefined();
	});

	it("a locked row takes Private, and a locked Venmo that needed a note takes its note, which stays open", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const grocer = await entryNamed(source, "Graveside Grocer", "2026-12-01");
		expect((await source.setPrivate({ entryId: grocer.id, private: true, requestId: "p-5" })).ok).toBe(true);
		expect((await statusOn(source, grocer.id)).facts).toMatchObject({ privateBy: "gomez", confirmed: true });
		expect((await statusOn(source, grocer.id)).entry?.status).toBe("posted");
		const venmo = await entryNamed(source, "Venmo", "2026-11-29");
		const filled = await source.setPrivate({
			entryId: venmo.id,
			private: false,
			note: "Venmo - birthday cake",
			requestId: "p-6",
		});
		expect(filled.ok && filled.plan.confirmation).toBe(
			"Saved. Venmo - birthday cake. It no longer needs a note.",
		);
		const view = ledgerView(await source.ledgerSnapshot(), source.now(), parseIsoDate("2026-11-30"));
		expect(view.columns.flatMap((c) => c.entries).find((e) => e.id === venmo.id)?.needsNote).toBe(false);
		const again = await source.setPrivate({
			entryId: venmo.id,
			private: false,
			note: "Venmo - birthday cake and candles",
			requestId: "p-7",
		});
		expect(again.ok).toBe(true);
	});

	it("a locked row without a note to fill takes a member's note, and logs it in its own words (MR-290)", async () => {
		const source = createMockDataSource({ now: demoNow, as: "member" });
		const grocer = await entryNamed(source, "Graveside Grocer", "2026-12-01");
		expect(
			await source.setPrivate({ entryId: grocer.id, private: false, note: "Other", requestId: "p-8" }),
		).toMatchObject({ ok: true });
		expect(source.ledgerAudit()).toEqual([LEDGER_AUDIT_NOTES.lockedNote]);
		// A new #tag is still not a member's to add.
		expect(
			await source.setPrivate({
				entryId: grocer.id,
				private: false,
				note: "Other #shopping",
				requestId: "p-9",
			}),
		).toMatchObject({ ok: false, kind: "fields" });
	});
});

describe("removing and Undo", () => {
	it("deletes a Charged row for good: gone from the ledger and its day, and the audit says only that it happened", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const hardware = await entryNamed(source, "Lurch Hardware", "2026-12-03");
		const result = await source.removeTransaction({ entryId: hardware.id, requestId: "r-1" });
		expect(result.ok).toBe(true);
		expect((await source.ledgerSnapshot()).ledger.entries.some((e) => e.id === hardware.id)).toBe(false);
		expect((await source.ledgerSnapshot()).entryFacts.some((f) => f.entryId === hardware.id)).toBe(false);
		expect(source.ledgerAudit()).toEqual([LEDGER_AUDIT_NOTES.remove]);
		expect(JSON.stringify(source.ledgerAudit())).not.toMatch(/Hardware|32\.10|3210/);
	});

	it("says why a Pending, a Posted-by-hand and a locked row can't be removed, and writes nothing", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const before = (await source.ledgerSnapshot()).ledger.entries.length;
		for (const [note, date] of [
			["The Raven's Roost", "2026-12-02"],
			["Fester's Bulb Barn", "2026-11-30"],
			["Graveside Grocer", "2026-12-01"],
		] as const) {
			const row = await entryNamed(source, note, date);
			expect(await source.removeTransaction({ entryId: row.id, requestId: `r-${row.id}` })).toMatchObject({
				ok: false,
			});
		}
		expect((await source.ledgerSnapshot()).ledger.entries).toHaveLength(before);
		expect(source.ledgerAudit()).toEqual([]);
	});

	it("Undo of a remove creates it again with the same id, once, and only right after", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const hardware = await entryNamed(source, "Lurch Hardware", "2026-12-03");
		const removed = await source.removeTransaction({ entryId: hardware.id, requestId: "r-2" });
		if (!removed.ok) throw new Error("remove");
		const undone = await source.undoLedgerChange(removed.undoId, "u-1");
		expect(undone).toEqual({ kind: "undone", message: "Undone. Lurch Hardware is back." });
		expect((await statusOn(source, hardware.id)).entry).toEqual(hardware);
		expect((await statusOn(source, hardware.id)).facts).toBeDefined();
		expect(await source.undoLedgerChange(removed.undoId, "u-2")).toEqual({
			kind: "refused",
			message: "That was already undone.",
		});
		// A retry of the first press is the same answer.
		expect(await source.undoLedgerChange(removed.undoId, "u-1")).toEqual(undone);
		expect(source.ledgerAudit()).toEqual([LEDGER_AUDIT_NOTES.remove, LEDGER_AUDIT_NOTES.restore]);
	});

	it("Undo of a remove puts back a row added through a page, where it was in the order", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const first = await source.addTransaction({ ...charge({ note: "First" }), requestId: "r-a" });
		const second = await source.addTransaction({ ...charge({ note: "Second" }), requestId: "r-b" });
		if (!first.ok || !second.ok) throw new Error("add");
		const removed = await source.removeTransaction({ entryId: first.entryId, requestId: "r-3" });
		if (!removed.ok) throw new Error("remove");
		expect(source.writes().map((w) => w.entryId)).toEqual([second.entryId]);
		await source.undoLedgerChange(removed.undoId, "u-3");
		expect(source.writes().map((w) => w.entryId)).toEqual([first.entryId, second.entryId]);
		expect((await source.ledgerSnapshot()).ledger.entries.some((e) => e.note === "First")).toBe(true);
	});

	it("Undo of an edit puts the entry back as it was, with its facts", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const hardware = await entryNamed(source, "Lurch Hardware", "2026-12-03");
		const before = await statusOn(source, hardware.id);
		const edited = await source.editTransaction(
			editOf(hardware.id, { amountText: "50.00", status: "posted", private: true, requestId: "u-e1" }),
		);
		if (!edited.ok) throw new Error("edit");
		expect(await source.undoLedgerChange(edited.undoId, "u-4")).toEqual({
			kind: "undone",
			message: "Undone. Lurch Hardware is back as it was.",
		});
		expect(await statusOn(source, hardware.id)).toEqual(before);
	});

	it("Undo is refused once anything else has written to that entry", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		const hardware = await entryNamed(source, "Lurch Hardware", "2026-12-03");
		const one = await source.editTransaction(editOf(hardware.id, { amountText: "11.00", requestId: "s-1" }));
		const two = await source.editTransaction(editOf(hardware.id, { amountText: "12.00", requestId: "s-2" }));
		if (!one.ok || !two.ok) throw new Error("edit");
		expect(await source.undoLedgerChange(one.undoId, "u-5")).toEqual({
			kind: "refused",
			message: LEDGER_UNDO_STALE,
		});
		expect((await source.undoLedgerChange(two.undoId, "u-6")).kind).toBe("undone");
		expect((await statusOn(source, hardware.id)).entry?.amountCents).toBe(-1_100);
		// Another entry's writes don't matter.
		const coffee = await entryNamed(source, "Gloom Coffee", "2026-12-03");
		const c = await source.editTransaction(
			editOf(coffee.id, {
				note: "Gloom Coffee",
				amountText: "19.50",
				envelopeId: "eatingout",
				requestId: "s-3",
			}),
		);
		const other = await source.editTransaction(
			editOf(hardware.id, { amountText: "13.00", requestId: "s-4" }),
		);
		if (!c.ok || !other.ok) throw new Error("edit");
		expect((await source.undoLedgerChange(c.undoId, "u-7")).kind).toBe("undone");
	});

	it("an Undo that isn't there is refused in words, and the member can undo her own edit", async () => {
		const source = createMockDataSource({ now: demoNow, as: "admin" });
		expect(await source.undoLedgerChange("nope", "u-8")).toEqual({
			kind: "refused",
			message: "That can't be undone any more.",
		});
		const member = createMockDataSource({ now: demoNow, as: "member" });
		const coats = await entryNamed(member, "Winter coats", "2026-12-11");
		const edited = await member.editTransaction(
			editOf(coats.id, {
				note: "Winter coats",
				amountText: "200.00",
				envelopeId: "",
				date: "2026-12-11",
				status: "planned",
				requestId: "x-1",
			}),
		);
		if (!edited.ok) throw new Error(JSON.stringify(edited));
		expect((await member.undoLedgerChange(edited.undoId, "u-9")).kind).toBe("undone");
	});

	it("error and loading scenarios reject or hang like every write", async () => {
		const bad = createMockDataSource({ scenario: "error" });
		await expect(bad.editTransaction(editOf("x"))).rejects.toBeInstanceOf(DataSourceError);
		await expect(bad.setPrivate({ entryId: "x", private: true, requestId: "z" })).rejects.toBeInstanceOf(
			DataSourceError,
		);
		await expect(bad.removeTransaction({ entryId: "x", requestId: "z2" })).rejects.toBeInstanceOf(
			DataSourceError,
		);
		await expect(bad.undoLedgerChange("x", "z3")).rejects.toBeInstanceOf(DataSourceError);
	});
});
