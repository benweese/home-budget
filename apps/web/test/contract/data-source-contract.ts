/**
 * One contract, every data source. `describeDataSourceContract` is a list of tests written against the `DataSource`
 * interface and nothing else: the mock runs it in Node (`test/data-source-contract.test.ts`), the API source runs it
 * against the real Worker and a seeded D1 inside workerd (`apps/worker/test/api/data-source-contract.test.ts`). A page
 * that works on one works on the other because both pass this.
 *
 * The household differs (the mock's numbers are made up separately from the seed's), so nothing here asserts a figure:
 * it asserts what a write does, what a read shows afterwards, who sees what, and how failures read.
 */

import {
	LINE_NOTE_MAX,
	LINE_NOTE_WORDS,
	addDays,
	buildForecast,
	remindInAWeek,
	dashboardHome,
	dateInZone,
	envelopeWeek,
	ledgerView,
	partnerCheck,
	parseIsoDate,
	partnerHome,
	recentlyAdded,
	PLAN_GONE_WORDS,
	type DebtInput,
	plannedBasis,
	christmasBasis,
	christmasEntryBasis,
	christmasPage,
	type ChristmasEntry,
	type ChristmasGift,
	reminderBasis,
	type Receipt,
	type Reminder,
	type PlannedCost,
	type PlanFields,
	NO_FILTERS,
	type LedgerAddRequest,
	type LedgerFound,
	movableOrder,
	WEEKLY_LOCKED,
} from "@home-budget/core";
import type {
	ChristmasSaveBody,
	PlannedSaveBody,
	ReceiptSaveBody,
	ReminderSaveBody,
} from "@home-budget/core/wire";
import {
	dashboardSnapshotSchema,
	debtsResponseSchema,
	retirementResponseSchema,
	taxesResponseSchema,
	FLAG_UNKNOWN_WORDS,
	flagMarkAnswerSchema,
	flagWriteAnswerSchema,
	flagsViewSchema,
	insightsViewSchema,
	yearReviewViewSchema,
	recapViewSchema,
	ledgerSnapshotSchema,
	netWorthViewSchema,
	partnerSnapshotSchema,
	auditHistoryPageSchema,
	pullNowResultSchema,
	reconcileSnapshotSchema,
	reconcileUndoResultSchema,
	FUND_GOAL_ONLY_WORDS,
	WEEK_ROLLED_WORDS,
} from "@home-budget/core/wire";
import { describe, expect, it } from "vitest";
import { DataSourceError, type DataSource, type EditTransactionRequest } from "../../src/data/data-source.ts";

export type Person = "gomez" | "morticia";

/** What a data source needs from the world it runs in. */
export interface ContractWorld {
	/** A data source for a person, with the clock on Thu 2026-12-03 15:00 UTC. Several may be open on one store (API) or one each (mock). */
	readonly open: (who: Person) => Promise<DataSource>;
	/** A data source that has started and then lost the server: every read and write fails. */
	readonly failing: () => Promise<DataSource>;
	/** Puts one Venmo payment that needs a note into the store a source for `who` reads (the mock has them already). */
	readonly ensureNeedsNote: () => Promise<void>;
	/**
	 * A source for Morticia on a household where one weekly envelope (`envelopeId`) is over for the week and another has
	 * room, so a $30 spend on it offers a pull. The API makes it by adding a posted bank entry to the store.
	 */
	readonly openOverspent: () => Promise<{ readonly source: DataSource; readonly envelopeId: string }>;
	/**
	 * Puts one "Didn't post" item into the store a source for the admin reads, and gives the id of its entry (the mock has
	 * two already: ask for `nth` 0, then 1, for two different items).
	 */
	readonly ensureDidntPost: (nth?: number) => Promise<string>;
	/**
	 * Puts one "Didn't post" item that came from a scheduled (recurring) item into the store the admin reads: its entry
	 * id, the schedule's id, the last day the schedule should keep (the day before the occurrence the entry stands for),
	 * and a way to read the schedule's end date back from the store.
	 */
	readonly ensureScheduledDidntPost: () => Promise<{
		readonly entryId: string;
		readonly recurringId: string;
		readonly lastDay: string;
		readonly endDate: () => Promise<string | null>;
	}>;
	/** Puts one "Drop this?" item (a pending bank item that vanished from the bank) into the store the admin reads, and gives its entry id. */
	readonly ensureDropAsk: () => Promise<string>;
	/**
	 * True when the source serves the Lynx Ledger (the mock does; the API source says "The ledger isn't connected to the
	 * server yet" until the Worker has a ledger endpoint). The ledger tests only run when it is.
	 */
	readonly ledger?: boolean;
	/** True when the sources `open` gives for two people read one store (the API does; the mock gives each source a store of its own). */
	readonly shared?: boolean;
}

let counter = 0;
const unique = (prefix: string): string => `${prefix}${String((counter += 1)).padStart(4, "0")}`;
/** A request id the API accepts (8 to 58 letters, digits, - or _). */
const requestId = (): string => unique("contract-request-");

const noteCount = (snapshot: { ledger: { entries: readonly { note: string }[] } }, note: string): number =>
	snapshot.ledger.entries.filter((e) => e.note === note).length;

export function describeDataSourceContract(name: string, makeWorld: () => ContractWorld): void {
	describe(`DataSource contract: ${name}`, () => {
		const world = makeWorld();

		describe("session and clock", () => {
			it("says who is signed in, by role, with every person's display name", async () => {
				const member = await (await world.open("morticia")).session();
				expect(member).toMatchObject({ role: "member", personId: "morticia" });
				expect(member.displayNames).toMatchObject({ gomez: "Gomez", morticia: "Morticia" });
				expect(member.avatars).toMatchObject({ gomez: "badge-1", morticia: "badge-2" });
				const admin = await (await world.open("gomez")).session();
				expect(admin).toMatchObject({ role: "admin", personId: "gomez" });
			});

			it("now() is the server's moment, in the household's day, and doesn't go backwards", async () => {
				const source = await world.open("morticia");
				const snapshot = await source.partnerSnapshot();
				const first = source.now();
				expect(Number.isNaN(first.getTime())).toBe(false);
				expect(dateInZone(first, snapshot.timeZone)).toBe("2026-12-03");
				expect(source.now().getTime()).toBeGreaterThanOrEqual(first.getTime());
			});
		});

		describe("reads", () => {
			it("Partner's snapshot is plain JSON for the person asking, and core's view model reads it", async () => {
				for (const who of ["morticia", "gomez"] as const) {
					const source = await world.open(who);
					const snapshot = await source.partnerSnapshot();
					expect(snapshot.viewerId).toBe(who);
					// What leaves is what the wire schema accepts, and survives JSON unchanged.
					expect(partnerSnapshotSchema.parse(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
					const home = partnerHome(snapshot, source.now());
					expect(home.viewer).toMatchObject({ id: who, isAdmin: who === "gomez" });
				}
			});

			it("the dashboard's snapshot is Partner's plus its own facts, and has no trust account", async () => {
				for (const who of ["gomez", "morticia"] as const) {
					const source = await world.open(who);
					const snapshot = await source.dashboardSnapshot();
					expect(snapshot.viewerId).toBe(who);
					expect(dashboardSnapshotSchema.parse(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
					expect(JSON.stringify(snapshot).toLowerCase()).not.toContain("trust");
					const home = dashboardHome(snapshot, source.now());
					expect(home.viewer.isAdmin).toBe(who === "gomez");
					expect(home.tiles.length).toBeGreaterThan(0);
				}
			});

			it("a person's own layouts of the dashboard are saved for them only, one per screen, and null puts the usual one back", async () => {
				const gomez = await world.open("gomez");
				const morticia = await world.open("morticia");
				const wide = [
					{ id: "chart", span: 2 },
					{ id: "verdict" },
					{ id: "tiles", tiles: ["checking", "mortgage"] },
					{ id: "savings", hidden: true },
				] as const;
				const phone = [{ id: "verdict" }, { id: "owed-to-family" }, { id: "chart", chartDays: 30 }] as const;
				await gomez.saveDashboardLayout("wide", wide);
				expect((await gomez.dashboardSnapshot()).dashboardLayout).toEqual({ wide });
				expect((await morticia.dashboardSnapshot()).dashboardLayout).toBeUndefined();
				// The phone's list is its own: saving it leaves the wide one, and the home shows both.
				await gomez.saveDashboardLayout("phone", phone);
				expect((await gomez.dashboardSnapshot()).dashboardLayout).toEqual({ wide, phone });
				const home = dashboardHome(await gomez.dashboardSnapshot(), gomez.now());
				expect(movableOrder(home.layouts.wide).at(0)).toBe("chart");
				expect(home.layouts.wide.find((w) => w.id === "chart")?.span).toBe(2);
				expect(home.layouts.wide.find((w) => w.id === "savings")?.hidden).toBe(true);
				expect(home.layouts.phone.find((w) => w.id === "owed-to-family")?.hidden).toBe(false);
				expect(home.customized).toEqual({ wide: true, phone: true });
				await gomez.saveDashboardLayout("wide", null);
				expect((await gomez.dashboardSnapshot()).dashboardLayout).toEqual({ phone });
				await gomez.saveDashboardLayout("phone", null);
				expect((await gomez.dashboardSnapshot()).dashboardLayout).toBeUndefined();
				expect(dashboardHome(await gomez.dashboardSnapshot(), gomez.now()).customized).toEqual({
					wide: false,
					phone: false,
				});
			});

			it("another person's private envelope is Private to the Member's view of the Admin's, and plain to its creator", async () => {
				const admin = await (await world.open("gomez")).partnerSnapshot();
				const member = await (await world.open("morticia")).partnerSnapshot();
				expect(admin.ledger.envelopes.some((e) => e.tag === "trains" && e.name !== "Private")).toBe(true);
				const text = JSON.stringify(member);
				expect(text).not.toContain("trains");
				expect(text).not.toContain("train set");
				expect(member.ledger.envelopes.some((e) => e.private && e.name === "Private")).toBe(true);
			});
		});

		describe("Add it", () => {
			it("writes the entry as the person adding it; both pages read it next; a repeat writes once", async () => {
				const source = await world.open("morticia");
				const note = unique("contract coffee ");
				const id = requestId();
				const request = { amountCents: 1_250, note, date: "2026-12-03", requestId: id };
				const first = await source.addEntry(request);
				expect(first.kind).toBe("write");
				if (first.kind !== "write") return;
				// The household's sales tax is on by default (MR-182): $12.50 plus $0.91 is what is written.
				expect(first.plan.entry).toMatchObject({
					amountCents: -1_341,
					note,
					createdBy: "morticia",
					ownerId: "morticia",
				});
				expect(first.message).toContain("Added");
				expect(noteCount(await source.partnerSnapshot(), note)).toBe(1);
				expect(noteCount(await source.dashboardSnapshot(), note)).toBe(1);

				expect(await source.addEntry(request)).toEqual(first);
				// A repeat of the id with the form edited still answers as the first press did.
				expect(await source.addEntry({ ...request, amountCents: 9_900 })).toEqual(first);
				expect(noteCount(await source.partnerSnapshot(), note)).toBe(1);
			});

			it("a request core refuses writes nothing and says why in words", async () => {
				const source = await world.open("morticia");
				const note = unique("contract refused ");
				const result = await source.addEntry({
					amountCents: 0,
					note,
					date: "2026-12-03",
					requestId: requestId(),
				});
				expect(result.kind).toBe("problem");
				if (result.kind === "problem") expect(result.problems.join(" ").length).toBeGreaterThan(0);
				expect(noteCount(await source.partnerSnapshot(), note)).toBe(0);
			});

			it("never writes an entry for a day outside Pick a day", async () => {
				const source = await world.open("morticia");
				const note = unique("contract far ");
				const result = await source.addEntry({
					amountCents: 500,
					note,
					date: "2031-01-01",
					requestId: requestId(),
				});
				expect(result.kind).toBe("problem");
				expect(noteCount(await source.partnerSnapshot(), note)).toBe(0);
			});
		});

		describe("Add a charge", () => {
			it("the Admin writes it as themselves; both pages read it; a repeat writes once", async () => {
				const source = await world.open("gomez");
				const note = unique("contract charge ");
				const request = { amountCents: 2_000, note, date: "2026-12-03", requestId: requestId() };
				const first = await source.addCharge(request);
				expect(first.kind).toBe("write");
				if (first.kind !== "write") return;
				expect(first.plan.entry).toMatchObject({ createdBy: "gomez", ownerId: "gomez" });
				expect(noteCount(await source.dashboardSnapshot(), note)).toBe(1);
				expect(noteCount(await source.partnerSnapshot(), note)).toBe(1);
				expect(await source.addCharge(request)).toEqual(first);
				expect(noteCount(await source.dashboardSnapshot(), note)).toBe(1);
			});

			it("a Member can add a charge too", async () => {
				const source = await world.open("morticia");
				const result = await source.addCharge({
					amountCents: 300,
					note: unique("contract member charge "),
					date: "2026-12-03",
					requestId: requestId(),
				});
				expect(result.kind).toBe("write");
			});

			it("a refused charge writes nothing", async () => {
				const source = await world.open("gomez");
				const note = unique("contract no charge ");
				const result = await source.addCharge({
					amountCents: -5,
					note,
					date: "2026-12-03",
					requestId: requestId(),
				});
				expect(result.kind).toBe("problem");
				expect(noteCount(await source.dashboardSnapshot(), note)).toBe(0);
			});
		});

		describe.runIf(world.ledger === true)("The Lynx Ledger", () => {
			const charge = (note: string, over: Partial<LedgerAddRequest> = {}): LedgerAddRequest => ({
				direction: "out",
				amountText: "6.40",
				note,
				date: "2026-12-04",
				private: false,
				...over,
			});

			it("reads a snapshot that the wire schema accepts, for the person asking, and the view model shows it", async () => {
				for (const who of ["gomez", "morticia"] as const) {
					const source = await world.open(who);
					const snapshot = await source.ledgerSnapshot();
					expect(ledgerSnapshotSchema.safeParse(snapshot).success).toBe(true);
					expect(snapshot.viewerId).toBe(who);
					const view = ledgerView(snapshot, source.now());
					expect(view.viewer.id).toBe(who);
					expect(view.columns).toHaveLength(5);
				}
			});

			it("a charge is written as the person adding it, shows on the ledger and on the other pages, and a repeat writes once", async () => {
				const source = await world.open("gomez");
				const note = unique("ledger charge ");
				const request = { ...charge(note), requestId: requestId() };
				const first = await source.addTransaction(request);
				expect(first.ok).toBe(true);
				if (!first.ok) return;
				expect(first.entryId).not.toBe("");
				expect(first.plan.entry).toMatchObject({
					direction: "out",
					amountCents: -640,
					createdBy: "gomez",
					ownerId: "gomez",
					private: false,
				});
				expect(noteCount(await source.ledgerSnapshot(), note)).toBe(1);
				expect(noteCount(await source.dashboardSnapshot(), note)).toBe(1);
				expect(noteCount(await source.partnerSnapshot(), note)).toBe(1);
				expect(await source.addTransaction(request)).toEqual(first);
				expect(noteCount(await source.ledgerSnapshot(), note)).toBe(1);
			});

			it("income is money in, has no envelope, and a Member can add it too", async () => {
				const source = await world.open("morticia");
				const note = unique("ledger income ");
				const result = await source.addTransaction({
					...charge(note, { direction: "in", amountText: "125.00" }),
					requestId: requestId(),
				});
				expect(result.ok).toBe(true);
				if (!result.ok) return;
				expect(result.plan.entry).toMatchObject({
					direction: "in",
					amountCents: 12_500,
					createdBy: "morticia",
				});
				expect(result.plan.entry.parts).toEqual([]);
				const written = (await source.ledgerSnapshot()).ledger.entries.find((e) => e.id === result.entryId);
				expect(written).toMatchObject({ amountCents: 12_500, note });
				expect(written?.parts).toEqual([]);
			});

			it("a day in the past is Charged, a day ahead is Planned", async () => {
				const source = await world.open("gomez");
				const past = await source.addTransaction({
					...charge(unique("ledger past "), { date: "2026-12-02" }),
					requestId: requestId(),
				});
				const ahead = await source.addTransaction({
					...charge(unique("ledger ahead "), { date: "2026-12-07" }),
					requestId: requestId(),
				});
				expect(past.ok && past.plan.entry.status).toBe("charged");
				expect(ahead.ok && ahead.plan.entry.status).toBe("planned");
			});

			it("a Private transaction keeps its description for the person who ticked it", async () => {
				const source = await world.open("gomez");
				const note = unique("ledger gift ");
				const result = await source.addTransaction({
					...charge(note, { private: true }),
					requestId: requestId(),
				});
				expect(result.ok && result.plan.entry).toMatchObject({ private: true, privateBy: "gomez" });
				const snapshot = await source.ledgerSnapshot();
				expect(noteCount(snapshot, note)).toBe(1);
				const id = result.ok ? result.entryId : "";
				expect(snapshot.entryFacts.find((f) => f.entryId === id)?.privateBy).toBe("gomez");
			});

			it("a request that isn't good writes nothing and says which field, in words", async () => {
				const source = await world.open("gomez");
				const note = unique("ledger bad ");
				const before = (await source.ledgerSnapshot()).ledger.entries.length;
				const result = await source.addTransaction({
					...charge(note, { amountText: "abc" }),
					requestId: requestId(),
				});
				expect(result.ok).toBe(false);
				if (result.ok) return;
				expect(result.firstField).toBe("amount");
				expect(result.problems.at(0)?.message).not.toBe("");
				expect(result.summary).toMatch(/^Nothing was added\./);
				expect((await source.ledgerSnapshot()).ledger.entries).toHaveLength(before);
			});

			it("income can't name an envelope", async () => {
				const source = await world.open("gomez");
				const result = await source.addTransaction({
					...charge(unique("ledger income env "), { direction: "in", envelopeId: "groceries" }),
					requestId: requestId(),
				});
				expect(result.ok).toBe(false);
				if (!result.ok) expect(result.firstField).toBe("envelope");
			});

			it("Undo deletes a transaction just added for good, from every page, and says so in an answer", async () => {
				const source = await world.open("gomez");
				const note = unique("ledger undo ");
				const added = await source.addTransaction({ ...charge(note), requestId: requestId() });
				if (!added.ok) throw new Error("the add should have worked");
				const undone = await source.undoTransaction(added.entryId, requestId());
				expect(undone).toMatchObject({ kind: "undone", entryId: added.entryId, movedBack: false });
				expect(noteCount(await source.ledgerSnapshot(), note)).toBe(0);
				expect(noteCount(await source.dashboardSnapshot(), note)).toBe(0);
				expect(noteCount(await source.partnerSnapshot(), note)).toBe(0);
				// Another press says it is already gone; the same press again is the same answer.
				const again = await source.undoTransaction(added.entryId, requestId());
				expect(again).toMatchObject({ kind: "refused", reason: "already-undone" });
			});

			it("a retry of one Undo press answers the same and nothing more happens", async () => {
				const source = await world.open("gomez");
				const added = await source.addTransaction({
					...charge(unique("ledger undo retry ")),
					requestId: requestId(),
				});
				if (!added.ok) throw new Error("the add should have worked");
				const press = requestId();
				const first = await source.undoTransaction(added.entryId, press);
				expect(await source.undoTransaction(added.entryId, press)).toEqual(first);
			});

			it("the request id of an add can't be used for its Undo", async () => {
				const source = await world.open("gomez");
				const id = requestId();
				const added = await source.addTransaction({ ...charge(unique("ledger reuse ")), requestId: id });
				if (!added.ok) throw new Error("the add should have worked");
				const error: unknown = await source.undoTransaction(added.entryId, id).then(
					() => undefined,
					(e: unknown) => e,
				);
				expect(error).toBeInstanceOf(DataSourceError);
			});
		});

		describe.runIf(world.ledger === true)("The Lynx Ledger: edit, Private, remove and Undo", () => {
			const add = async (source: DataSource, note: string, over: Partial<LedgerAddRequest> = {}) => {
				const added = await source.addTransaction({
					direction: "out",
					amountText: "6.40",
					note,
					date: "2026-12-04",
					private: false,
					...over,
					requestId: requestId(),
				});
				if (!added.ok) throw new Error("the add should have worked");
				return added.entryId;
			};
			const rowOf = async (source: DataSource, id: string) => {
				const snapshot = await source.ledgerSnapshot();
				return {
					entry: snapshot.ledger.entries.find((e) => e.id === id),
					facts: snapshot.entryFacts.find((f) => f.entryId === id),
				};
			};
			const same = (
				id: string,
				note: string,
				over: Partial<EditTransactionRequest> = {},
			): EditTransactionRequest => ({
				entryId: id,
				amountText: "6.40",
				note,
				date: "2026-12-04",
				envelopeId: "",
				status: "planned",
				private: false,
				requestId: requestId(),
				...over,
			});

			it("an edit is written, shows on every page, and a repeat of the press writes once", async () => {
				const source = await world.open("gomez");
				const note = unique("ledger edit ");
				const id = await add(source, note);
				const request = same(id, `${note} v2`, { amountText: "12.50", date: "2026-12-07" });
				const first = await source.editTransaction(request);
				expect(first.ok).toBe(true);
				if (!first.ok) return;
				expect(first.undoId).not.toBe("");
				expect(first.plan.confirmation).toContain("Saved.");
				expect((await rowOf(source, id)).entry).toMatchObject({
					note: `${note} v2`,
					amountCents: -1_250,
					date: "2026-12-07",
				});
				expect(noteCount(await source.dashboardSnapshot(), `${note} v2`)).toBe(1);
				const again = await source.editTransaction({ ...request, amountText: "99.00" });
				expect(again).toEqual(first);
				expect((await rowOf(source, id)).entry?.amountCents).toBe(-1_250);
			});

			it("Planned, Charged and Pending by hand, but never Posted: only the bank posts a line", async () => {
				const source = await world.open("gomez");
				const note = unique("ledger status ");
				const id = await add(source, note);
				for (const status of ["pending", "charged", "planned"] as const) {
					const result = await source.editTransaction(same(id, note, { status }));
					expect(result.ok).toBe(true);
					const row = await rowOf(source, id);
					expect(row.entry?.status).toBe(status);
					expect(row.facts?.confirmed).toBe(false);
				}
				const posted = await source.editTransaction(same(id, note, { status: "posted" }));
				expect(posted).toMatchObject({ ok: false, kind: "refused" });
				expect((await rowOf(source, id)).entry?.status).toBe("planned");
			});

			it("mistakes come back on their fields and write nothing", async () => {
				const source = await world.open("gomez");
				const note = unique("ledger edit bad ");
				const id = await add(source, note);
				const result = await source.editTransaction(same(id, "", { amountText: "0", date: "2020-01-01" }));
				expect(result.ok).toBe(false);
				if (result.ok || result.kind !== "fields") throw new Error("expected field problems");
				expect(result.problems.map((p) => p.field)).toEqual(["amount", "note", "day"]);
				expect(result.firstField).toBe("amount");
				expect((await rowOf(source, id)).entry?.note).toBe(note);
			});

			it("an entry that isn't there is refused in words", async () => {
				const source = await world.open("gomez");
				const result = await source.editTransaction(same("not-there", "x"));
				expect(result).toMatchObject({ ok: false, kind: "refused" });
			});

			it("Private is ticked and unticked by the person who ticked it, and the description stays theirs to read", async () => {
				const source = await world.open("gomez");
				const note = unique("ledger private ");
				const id = await add(source, note);
				expect((await source.setPrivate({ entryId: id, private: true, requestId: requestId() })).ok).toBe(
					true,
				);
				expect((await rowOf(source, id)).facts?.privateBy).toBe("gomez");
				expect((await rowOf(source, id)).entry?.note).toBe(note);
				expect((await source.setPrivate({ entryId: id, private: false, requestId: requestId() })).ok).toBe(
					true,
				);
				expect((await rowOf(source, id)).facts?.privateBy).toBeUndefined();
			});

			it("Remove deletes for good from every page, and a repeat of the press answers the same", async () => {
				const source = await world.open("gomez");
				const note = unique("ledger remove ");
				const id = await add(source, note);
				const press = { entryId: id, requestId: requestId() };
				const first = await source.removeTransaction(press);
				expect(first.ok).toBe(true);
				expect(await source.removeTransaction(press)).toEqual(first);
				expect(noteCount(await source.ledgerSnapshot(), note)).toBe(0);
				expect(noteCount(await source.dashboardSnapshot(), note)).toBe(0);
				expect(noteCount(await source.partnerSnapshot(), note)).toBe(0);
				// Gone: a new press is refused in words.
				expect(await source.removeTransaction({ entryId: id, requestId: requestId() })).toMatchObject({
					ok: false,
				});
			});

			it("Remove takes a Pending transaction too, and Undo brings it back", async () => {
				const source = await world.open("gomez");
				const id = await add(source, unique("ledger remove pending "));
				await source.editTransaction(same(id, "keep", { status: "pending" }));
				const removed = await source.removeTransaction({ entryId: id, requestId: requestId() });
				if (!removed.ok) throw new Error("the remove should have worked");
				expect((await rowOf(source, id)).entry).toBeUndefined();
				expect(await source.undoLedgerChange(removed.undoId, requestId())).toMatchObject({ kind: "undone" });
				expect((await rowOf(source, id)).entry?.status).toBe("pending");
			});

			it("Undo puts an edit back as it was, once, and only right after", async () => {
				const source = await world.open("gomez");
				const note = unique("ledger undo edit ");
				const id = await add(source, note);
				const before = await rowOf(source, id);
				const edited = await source.editTransaction(
					same(id, `${note} v2`, { amountText: "20.00", private: true }),
				);
				if (!edited.ok) throw new Error("the edit should have worked");
				const undone = await source.undoLedgerChange(edited.undoId, requestId());
				expect(undone).toMatchObject({ kind: "undone" });
				expect(await rowOf(source, id)).toEqual(before);
				expect(await source.undoLedgerChange(edited.undoId, requestId())).toMatchObject({ kind: "refused" });
				// A later write makes an earlier Undo stale.
				const one = await source.editTransaction(same(id, note, { amountText: "1.00" }));
				const two = await source.editTransaction(same(id, note, { amountText: "2.00" }));
				if (!one.ok || !two.ok) throw new Error("the edits should have worked");
				expect(await source.undoLedgerChange(one.undoId, requestId())).toMatchObject({ kind: "refused" });
				expect((await rowOf(source, id)).entry?.amountCents).toBe(-200);
			});

			it("Undo of a remove creates the transaction again with the same id, once", async () => {
				const source = await world.open("gomez");
				const note = unique("ledger undo remove ");
				const id = await add(source, note);
				const before = await rowOf(source, id);
				const removed = await source.removeTransaction({ entryId: id, requestId: requestId() });
				if (!removed.ok) throw new Error("the remove should have worked");
				const press = requestId();
				const undone = await source.undoLedgerChange(removed.undoId, press);
				expect(undone).toMatchObject({ kind: "undone" });
				expect(await source.undoLedgerChange(removed.undoId, press)).toEqual(undone);
				expect(await rowOf(source, id)).toEqual(before);
				expect(noteCount(await source.dashboardSnapshot(), note)).toBe(1);
				expect(await source.undoLedgerChange(removed.undoId, requestId())).toMatchObject({ kind: "refused" });
			});

			it("a request id belongs to one kind of change", async () => {
				const source = await world.open("gomez");
				const id = await add(source, unique("ledger kinds "));
				const used = requestId();
				await source.editTransaction(same(id, "kinds", { requestId: used }));
				const error: unknown = await source.removeTransaction({ entryId: id, requestId: used }).then(
					() => undefined,
					(e: unknown) => e,
				);
				expect(error).toBeInstanceOf(DataSourceError);
			});

			// Unlock and lock again (MR-140): the admin only, one line, only the lock changes.
			const lockedLine = async (source: DataSource) => {
				const snapshot = await source.ledgerSnapshot();
				const fact = snapshot.entryFacts.find(
					(f) => f.confirmed && f.privateBy === undefined && f.unlocked !== true,
				);
				const entry = snapshot.ledger.entries.find((e) => e.id === fact?.entryId);
				if (fact === undefined || entry === undefined) throw new Error("the household has no locked line");
				return entry;
			};

			it("the admin unlocks a locked line and locks it again: only the lock changes, and a repeat of the press answers the same", async () => {
				const source = await world.open("gomez");
				const line = await lockedLine(source);
				const before = await rowOf(source, line.id);
				const press = { entryId: line.id, requestId: requestId() };
				const first = await source.unlockTransaction(press);
				expect(first.ok).toBe(true);
				if (!first.ok) return;
				expect(first.plan.confirmation).toContain("Unlocked.");
				expect(await source.unlockTransaction(press)).toEqual(first);
				const open = await rowOf(source, line.id);
				expect(open.facts).toMatchObject({ confirmed: false, unlocked: true });
				expect(open.entry).toEqual(before.entry);
				// A new press on a line that is open already is refused in words.
				const twice = await source.unlockTransaction({ entryId: line.id, requestId: requestId() });
				expect(twice).toMatchObject({ ok: false });
				const back = await source.relockTransaction({ entryId: line.id, requestId: requestId() });
				expect(back.ok).toBe(true);
				expect(back.ok ? back.plan.confirmation : "").toContain("Locked again.");
				const locked = await rowOf(source, line.id);
				expect(locked.facts?.confirmed).toBe(true);
				expect(locked.facts?.unlocked).not.toBe(true);
				expect(locked.entry).toEqual(before.entry);
				// And it is locked, so it can't be locked again.
				expect(await source.relockTransaction({ entryId: line.id, requestId: requestId() })).toMatchObject({
					ok: false,
				});
			});

			it("an unlocked line takes a new note and keeps the bank's amount and day; a line that is not locked can't be unlocked", async () => {
				const source = await world.open("gomez");
				const line = await lockedLine(source);
				expect((await source.unlockTransaction({ entryId: line.id, requestId: requestId() })).ok).toBe(true);
				const edited = await source.editTransaction({
					entryId: line.id,
					amountText: "1.00",
					note: `${line.note} ok`,
					date: line.date,
					envelopeId: "",
					status: "posted",
					private: false,
					requestId: requestId(),
				});
				expect(edited.ok).toBe(true);
				const after = await rowOf(source, line.id);
				expect(after.entry).toMatchObject({
					note: `${line.note} ok`,
					amountCents: line.amountCents,
					date: line.date,
				});
				expect(after.facts?.unlocked).toBe(true);
				expect((await source.relockTransaction({ entryId: line.id, requestId: requestId() })).ok).toBe(true);
				const planned = await add(source, unique("ledger unlock open "));
				expect(await source.unlockTransaction({ entryId: planned, requestId: requestId() })).toMatchObject({
					ok: false,
				});
				expect(
					await source.unlockTransaction({ entryId: "not-there", requestId: requestId() }),
				).toMatchObject({ ok: false });
			});

			it("a Member can't unlock or lock again: a 403, and nothing is written", async () => {
				const admin = await world.open("gomez");
				const line = await lockedLine(admin);
				const before = await rowOf(admin, line.id);
				const member = await world.open("morticia");
				for (const press of [
					() => member.unlockTransaction({ entryId: line.id, requestId: requestId() }),
					() => member.relockTransaction({ entryId: line.id, requestId: requestId() }),
				]) {
					const error: unknown = await press().then(
						() => undefined,
						(e: unknown) => e,
					);
					expect(error).toBeInstanceOf(DataSourceError);
					expect(error).toMatchObject({ status: 403 });
				}
				expect(await rowOf(admin, line.id)).toEqual(before);
			});

			it("the request id of an unlock can't be used for a lock again", async () => {
				const source = await world.open("gomez");
				const line = await lockedLine(source);
				const used = requestId();
				expect((await source.unlockTransaction({ entryId: line.id, requestId: used })).ok).toBe(true);
				const error: unknown = await source.relockTransaction({ entryId: line.id, requestId: used }).then(
					() => undefined,
					(e: unknown) => e,
				);
				expect(error).toBeInstanceOf(DataSourceError);
				expect((await source.relockTransaction({ entryId: line.id, requestId: requestId() })).ok).toBe(true);
			});
		});

		describe.runIf(world.ledger === true)("The Lynx Ledger: a person's note on a line (MR-270)", () => {
			const addLine = async (source: DataSource, note: string, over: Partial<LedgerAddRequest> = {}) => {
				const added = await source.addTransaction({
					direction: "out",
					amountText: "4.20",
					note,
					date: "2026-12-03",
					private: false,
					...over,
					requestId: requestId(),
				});
				if (!added.ok) throw new Error("the add should have worked");
				return added.entryId;
			};
			const noteOf = async (source: DataSource, id: string) =>
				(await source.ledgerSnapshot()).entryFacts.find((f) => f.entryId === id)?.userNote;

			it("either person writes one on a line, it shows for both, and the line's own name stays", async () => {
				const admin = await world.open("gomez");
				const id = await addLine(admin, unique("noted "));
				const nameBefore = (await admin.ledgerSnapshot()).ledger.entries.find((e) => e.id === id)?.note;
				expect(
					await admin.saveLineNote({ entryId: id, note: "  Paid  back ", requestId: requestId() }),
				).toEqual({
					ok: true,
					note: "Paid back",
					repeat: false,
					message: LINE_NOTE_WORDS.saved,
				});
				expect(await noteOf(admin, id)).toBe("Paid back");
				// Two sources of one household (the real Worker) show it to the other person and take theirs; the mock keeps one person each.
				if (world.shared === true) {
					const member = await world.open("morticia");
					expect(await noteOf(member, id)).toBe("Paid back");
					expect(
						await member.saveLineNote({ entryId: id, note: "Paid back twice", requestId: requestId() }),
					).toMatchObject({ ok: true, repeat: false });
					expect(await noteOf(admin, id)).toBe("Paid back twice");
				}
				expect((await admin.ledgerSnapshot()).ledger.entries.find((e) => e.id === id)?.note).toBe(nameBefore);
			});

			it("a Member writes a note on a line too", async () => {
				const member = await world.open("morticia");
				const id = await addLine(member, unique("noted "));
				expect(
					await member.saveLineNote({ entryId: id, note: "Mine", requestId: requestId() }),
				).toMatchObject({
					ok: true,
					repeat: false,
				});
				expect(await noteOf(member, id)).toBe("Mine");
			});

			it("takes a note off with empty text, says so when nothing changes, and a retry writes once", async () => {
				const source = await world.open("gomez");
				const id = await addLine(source, unique("noted "));
				const rid = requestId();
				const first = await source.saveLineNote({ entryId: id, note: "Keep", requestId: rid });
				expect(await source.saveLineNote({ entryId: id, note: "Different", requestId: rid })).toEqual(first);
				expect(await noteOf(source, id)).toBe("Keep");
				expect(await source.saveLineNote({ entryId: id, note: "Keep", requestId: requestId() })).toEqual({
					ok: true,
					note: "Keep",
					repeat: true,
					message: LINE_NOTE_WORDS.same,
				});
				expect(await source.saveLineNote({ entryId: id, note: "", requestId: requestId() })).toMatchObject({
					ok: true,
					note: "",
					message: LINE_NOTE_WORDS.cleared,
				});
				expect(await noteOf(source, id)).toBeUndefined();
			});

			it("refuses too long a note, a missing line and someone else's Private line, in words, writing nothing", async () => {
				const admin = await world.open("gomez");
				const id = await addLine(admin, unique("noted "));
				expect(
					await admin.saveLineNote({
						entryId: id,
						note: "x".repeat(LINE_NOTE_MAX + 1),
						requestId: requestId(),
					}),
				).toEqual({ ok: false, message: LINE_NOTE_WORDS.tooLong });
				expect(await noteOf(admin, id)).toBeUndefined();
				expect(
					await admin.saveLineNote({ entryId: "no-such-line", note: "Hi", requestId: requestId() }),
				).toEqual({ ok: false, message: LINE_NOTE_WORDS.notThere });
				const secret = await addLine(admin, unique("secret "), { private: true });
				if (world.shared === true) {
					const member = await world.open("morticia");
					expect(
						await member.saveLineNote({ entryId: secret, note: "Peek", requestId: requestId() }),
					).toEqual({
						ok: false,
						message: LINE_NOTE_WORDS.privateLine,
					});
					expect(
						(await admin.saveLineNote({ entryId: secret, note: "Mine", requestId: requestId() })).ok,
					).toBe(true);
					expect(await noteOf(member, secret)).toBeUndefined();
				}
			});

			it("is found by a word in it and by a tag in it", async () => {
				const source = await world.open("gomez");
				const id = await addLine(source, unique("noted "));
				const word = unique("zorble");
				await source.saveLineNote({ entryId: id, note: `${word} for #xmas`, requestId: requestId() });
				const found = await source.findLedgerLines({ ...NO_FILTERS, text: word, limit: 50 });
				expect(found.days.flatMap((d) => d.lines.map((l) => [l.id, l.userNote]))).toEqual([
					[id, `${word} for #xmas`],
				]);
				const tagged = await source.findLedgerLines({ ...NO_FILTERS, tag: "xmas", text: word, limit: 50 });
				expect(tagged.count).toBe(1);
			});
		});

		describe.runIf(world.ledger === true)("The Lynx Ledger: reordering a day (MR-155)", () => {
			const DAY = "2026-12-09";
			const add = async (source: DataSource, note: string, over: Partial<LedgerAddRequest> = {}) => {
				const added = await source.addTransaction({
					direction: "out",
					amountText: "3.10",
					note,
					date: DAY,
					private: false,
					...over,
					requestId: requestId(),
				});
				if (!added.ok) throw new Error("the add should have worked");
				return added.entryId;
			};
			const dayOf = async (source: DataSource) => {
				const view = ledgerView(await source.ledgerSnapshot(), source.now(), parseIsoDate(DAY));
				const day = view.columns.find((c) => c.key === DAY);
				if (day === undefined) throw new Error("no such day");
				return { day, view };
			};
			/** A source with three new lines on the day, and the day as drawn. */
			const withThree = async (who: Person = "gomez") => {
				const source = await world.open(who);
				for (const word of ["a", "b", "c"]) await add(source, unique(`order ${word} `));
				return { source, ...(await dayOf(source)) };
			};
			const sortOf = async (source: DataSource, id: string) =>
				(await source.ledgerSnapshot()).entryFacts.find((f) => f.entryId === id)?.sortOrder;

			it("saves the order, changes no balance, and a repeat of the press writes once", async () => {
				const { source, day, view } = await withThree();
				const ids = day.order.ids;
				expect(ids.length).toBeGreaterThanOrEqual(3);
				expect(day.order.custom).toBe(false);
				const order = [...ids].reverse();
				const request = { day: DAY, expected: ids, order, requestId: requestId() };
				const first = await source.reorderLedgerDay(request);
				expect(first).toMatchObject({ ok: true, day: DAY, usual: false });
				const after = await dayOf(source);
				expect(after.day.order.ids).toEqual(order);
				expect(after.day.order.custom).toBe(true);
				// Display only: the day ends with the same balance, and nothing else on the page moves.
				expect(after.day.end).toEqual(day.end);
				expect(after.day.totals).toEqual(day.totals);
				expect(after.view.header).toEqual(view.header);
				// The same press again answers the same and writes once; the same request on the changed day is stale.
				expect(await source.reorderLedgerDay(request)).toEqual(first);
				expect((await dayOf(source)).day.order.ids).toEqual(order);
				expect(await source.reorderLedgerDay({ ...request, requestId: requestId() })).toMatchObject({
					ok: false,
					kind: "stale",
				});
			});

			it("takes a new line after the placed ones, and the usual order can be given back", async () => {
				const { source, day } = await withThree();
				const ids = day.order.ids;
				await source.reorderLedgerDay({
					day: DAY,
					expected: ids,
					order: [...ids].reverse(),
					requestId: requestId(),
				});
				const added = await add(source, unique("order late "));
				const grown = await dayOf(source);
				expect(grown.day.order.ids.at(-1)).toBe(added);
				expect(grown.day.order.ids.slice(0, -1)).toEqual([...ids].reverse());
				const back = await source.reorderLedgerDay({
					day: DAY,
					expected: grown.day.order.ids,
					requestId: requestId(),
				});
				expect(back).toMatchObject({ ok: true, usual: true, confirmation: "Back in the usual order." });
				const usual = await dayOf(source);
				expect(usual.day.order.custom).toBe(false);
				expect(
					await source.reorderLedgerDay({ day: DAY, expected: usual.day.order.ids, requestId: requestId() }),
				).toEqual({ ok: false, kind: "same" });
			});

			it("a line that changes day loses its place, and one edited in place keeps it", async () => {
				const { source, day } = await withThree();
				const ids = day.order.ids;
				await source.reorderLedgerDay({
					day: DAY,
					expected: ids,
					order: [...ids].reverse(),
					requestId: requestId(),
				});
				const [moving = "", staying = ""] = (await dayOf(source)).day.order.ids;
				const entries = (await source.ledgerSnapshot()).ledger.entries;
				const edit = async (id: string, date: string, amountText: string) => {
					const entry = entries.find((e) => e.id === id);
					return source.editTransaction({
						entryId: id,
						amountText,
						note: entry?.note ?? "",
						date,
						envelopeId: "",
						status: entry?.status ?? "planned",
						private: false,
						requestId: requestId(),
					});
				};
				const kept = await sortOf(source, staying);
				expect(kept).toBeDefined();
				expect((await edit(staying, DAY, "4.20")).ok).toBe(true);
				expect(await sortOf(source, staying)).toBe(kept);
				expect(await sortOf(source, moving)).toBeDefined();
				expect((await edit(moving, "2026-12-10", "3.10")).ok).toBe(true);
				expect(await sortOf(source, moving)).toBeUndefined();
			});

			it("refuses a day that isn't on the ledger, and lines that aren't the day's, in words", async () => {
				const { source, day } = await withThree();
				const ids = day.order.ids;
				expect(
					await source.reorderLedgerDay({
						day: "2030-01-01",
						expected: ids,
						order: ids,
						requestId: requestId(),
					}),
				).toMatchObject({ ok: false, kind: "refused" });
				expect(
					await source.reorderLedgerDay({
						day: DAY,
						expected: ids,
						order: [...ids.slice(1), "not-a-line"],
						requestId: requestId(),
					}),
				).toMatchObject({ ok: false, kind: "refused" });
			});

			it("a request id belongs to one kind of change", async () => {
				const { source, day } = await withThree();
				const ids = day.order.ids;
				const used = requestId();
				await source.reorderLedgerDay({
					day: DAY,
					expected: ids,
					order: [...ids].reverse(),
					requestId: used,
				});
				const error: unknown = await source
					.removeTransaction({ entryId: ids[0] ?? "", requestId: used })
					.then(
						() => undefined,
						(e: unknown) => e,
					);
				expect(error).toBeInstanceOf(DataSourceError);
			});
		});

		describe("one planned date of a recurring item (MR-251 to MR-253)", () => {
			/** The first planned bill of the Ledger with a later date behind it, as the forecast has it. */
			const pick = async (source: DataSource) => {
				const snapshot = await source.ledgerSnapshot();
				const today = dateInZone(source.now(), snapshot.timeZone);
				const forecast = buildForecast({ ...snapshot.ledger, today });
				const lines = forecast.days.flatMap((day) =>
					day.lines.flatMap((line) =>
						line.kind === "recurring" && line.paycheck === undefined && line.amountCents < 0
							? [{ date: day.date, line }]
							: [],
					),
				);
				for (const one of lines) {
					const rest = lines.filter((l) => l.line.itemId === one.line.itemId);
					const next = rest.at(1);
					if (next !== undefined && rest.at(0)?.line.scheduled === one.line.scheduled) {
						return { ...one, next: next.line, today };
					}
				}
				throw new Error("the household has no planned bill with two dates ahead");
			};
			const linesOf = async (source: DataSource, itemId: string) => {
				const snapshot = await source.ledgerSnapshot();
				const today = dateInZone(source.now(), snapshot.timeZone);
				const forecast = buildForecast({ ...snapshot.ledger, today });
				return {
					forecast,
					lines: forecast.days.flatMap((day) =>
						day.lines.flatMap((line) =>
							line.kind === "recurring" && line.itemId === itemId ? [{ date: day.date, line }] : [],
						),
					),
				};
			};

			it("edits one date only, and Put it back takes the change away", async () => {
				const source = await world.open("gomez");
				const bill = await pick(source);
				const ref = { itemId: bill.line.itemId, scheduled: bill.line.scheduled };
				const size = (Math.abs(bill.line.amountCents) + 1_234) / 100;
				const done = await source.editOccurrence({
					...ref,
					amountText: size.toFixed(2),
					name: `${bill.line.name} (this time)`,
					date: bill.date,
					requestId: requestId(),
				});
				expect(done).toMatchObject({ ok: true, kind: "edit" });
				const after = await linesOf(source, ref.itemId);
				expect(after.lines.at(0)?.line).toMatchObject({
					name: `${bill.line.name} (this time)`,
					amountCents: bill.line.amountCents - 1_234,
					rule: { amountCents: bill.line.amountCents },
				});
				expect(after.lines.at(1)?.line).toMatchObject({
					amountCents: bill.next.amountCents,
					name: bill.next.name,
				});
				expect(after.lines.at(1)?.line.rule).toBeUndefined();
				const back = await source.restoreOccurrence({ ...ref, requestId: requestId() });
				expect(back).toMatchObject({ ok: true, kind: "restore" });
				expect((await linesOf(source, ref.itemId)).lines.at(0)?.line).toMatchObject({
					name: bill.line.name,
					amountCents: bill.line.amountCents,
				});
				expect(await source.restoreOccurrence({ ...ref, requestId: requestId() })).toMatchObject({
					ok: false,
					kind: "gone",
				});
			});

			it("skips one date only, lists it as skipped, and puts it back", async () => {
				const source = await world.open("morticia");
				const bill = await pick(source);
				const ref = { itemId: bill.line.itemId, scheduled: bill.line.scheduled };
				expect(await source.skipOccurrence({ ...ref, requestId: requestId() })).toMatchObject({
					ok: true,
					kind: "skip",
				});
				const skipped = await linesOf(source, ref.itemId);
				expect(skipped.forecast.skipped.map((s) => [s.itemId, s.scheduled])).toEqual([
					[ref.itemId, ref.scheduled],
				]);
				expect(skipped.lines.at(0)?.line.scheduled).toBe(bill.next.scheduled);
				await source.restoreOccurrence({ ...ref, requestId: requestId() });
				expect((await linesOf(source, ref.itemId)).lines.at(0)?.line.scheduled).toBe(ref.scheduled);
			});

			it("says what is wrong on each field and writes nothing; a date that isn't there is said in words", async () => {
				const source = await world.open("gomez");
				const bill = await pick(source);
				const ref = { itemId: bill.line.itemId, scheduled: bill.line.scheduled };
				const bad = await source.editOccurrence({
					...ref,
					amountText: "x",
					name: "",
					date: "nope",
					requestId: requestId(),
				});
				expect(bad).toMatchObject({ ok: false, kind: "fields", firstField: "amount" });
				expect((await linesOf(source, ref.itemId)).lines.at(0)?.line.rule).toBeUndefined();
				expect(
					await source.skipOccurrence({
						itemId: ref.itemId,
						scheduled: "2020-01-01",
						requestId: requestId(),
					}),
				).toMatchObject({ ok: false, kind: "gone" });
			});

			it("a repeat of the press writes once, and a request id is for one kind of change", async () => {
				const source = await world.open("gomez");
				const bill = await pick(source);
				const ref = { itemId: bill.line.itemId, scheduled: bill.line.scheduled };
				const id = requestId();
				const first = await source.skipOccurrence({ ...ref, requestId: id });
				expect(await source.skipOccurrence({ ...ref, requestId: id })).toEqual(first);
				await expect(source.restoreOccurrence({ ...ref, requestId: id })).rejects.toBeInstanceOf(
					DataSourceError,
				);
				await source.restoreOccurrence({ ...ref, requestId: requestId() });
			});

			it("fails in words when the server can't be reached", async () => {
				const source = await world.failing();
				await expect(
					source.skipOccurrence({ itemId: "x", scheduled: "2026-12-20", requestId: requestId() }),
				).rejects.toBeInstanceOf(DataSourceError);
			});
		});

		describe("Needs a note", () => {
			it("saves what a payment was for, shows it next read, and a second save is a problem", async () => {
				await world.ensureNeedsNote();
				const source = await world.open("morticia");
				const home = partnerHome(await source.partnerSnapshot(), source.now());
				const row = home.needsNote.at(0);
				expect(row).toBeDefined();
				if (row === undefined) return;
				const result = await source.saveNote({
					entryId: row.entryId,
					amountCents: row.amountCents,
					text: "swim lessons",
				});
				expect(result).toMatchObject({ kind: "saved", entryId: row.entryId });
				const after = await source.partnerSnapshot();
				expect(after.ledger.entries.find((e) => e.id === row.entryId)?.note).toContain("swim lessons");
				const again = await source.saveNote({
					entryId: row.entryId,
					amountCents: row.amountCents,
					text: "again",
				});
				expect(again.kind).toBe("problem");
			});

			it("a payment whose amount changed, or that isn't one, is a problem and writes nothing", async () => {
				await world.ensureNeedsNote();
				const source = await world.open("morticia");
				const snapshot = await source.partnerSnapshot();
				const row = partnerHome(snapshot, source.now()).needsNote.at(0);
				if (row === undefined) throw new Error("No payment needs a note");
				const wrong = await source.saveNote({
					entryId: row.entryId,
					amountCents: row.amountCents - 1,
					text: "swim lessons",
				});
				expect(wrong.kind).toBe("problem");
				const ordinary = snapshot.ledger.entries.find((e) => e.parts.length > 0);
				const notAPayment = await source.saveNote({
					entryId: ordinary?.id ?? "nope",
					amountCents: ordinary?.amountCents ?? 0,
					text: "something",
				});
				expect(notAPayment.kind).toBe("problem");
			});
		});

		describe("Move between envelopes", () => {
			it("moves what is left, shows it next read; more than is left is a problem", async () => {
				const source = await world.open("morticia");
				const before = (await source.partnerSnapshot()).ledger.moves.length;
				const result = await source.moveBetweenEnvelopes({
					fromEnvelopeId: "shopping",
					toEnvelopeId: "eatingout",
					cents: 100,
				});
				expect(result.kind).toBe("write");
				if (result.kind !== "write") return;
				expect(result.move).toMatchObject({ from: "shopping", to: "eatingout", cents: 100, by: "morticia" });
				expect((await source.partnerSnapshot()).ledger.moves.length).toBe(before + 1);
				const tooMuch = await source.moveBetweenEnvelopes({
					fromEnvelopeId: "shopping",
					toEnvelopeId: "eatingout",
					cents: 90_000_000,
				});
				expect(tooMuch.kind).toBe("problem");
				expect((await source.partnerSnapshot()).ledger.moves.length).toBe(before + 1);
			});

			it("another person's private envelope can't be moved into or out of", async () => {
				const source = await world.open("morticia");
				const member = await source.partnerSnapshot();
				const hidden = member.ledger.envelopes.find((e) => e.private && e.name === "Private");
				expect(hidden).toBeDefined();
				const result = await source.moveBetweenEnvelopes({
					fromEnvelopeId: "shopping",
					toEnvelopeId: hidden?.id ?? "private-1",
					cents: 100,
				});
				expect(result.kind).toBe("problem");
			});
		});

		describe("Undo and Recently added", () => {
			const rowFor = async (source: DataSource, entryId: string) =>
				recentlyAdded(await source.partnerSnapshot(), source.now()).rows.find((r) => r.entryId === entryId);

			it("Add it names its entry; the list shows it with Undo; Undo takes it off both pages, and a repeat says the same", async () => {
				const source = await world.open("morticia");
				const note = unique("contract undo ");
				const added = await source.addEntry({
					amountCents: 1_100,
					note,
					date: "2026-12-03",
					requestId: requestId(),
				});
				expect(added.kind).toBe("write");
				if (added.kind !== "write") return;
				const entryId = added.entryId;
				expect(entryId).toBeTruthy();
				if (entryId === undefined) return;
				expect(await rowFor(source, entryId)).toMatchObject({
					entryId,
					label: note,
					addedBy: { id: "morticia", name: "Morticia" },
					canUndo: true,
				});

				const press = requestId();
				const undone = await source.undo(entryId, press);
				expect(undone).toMatchObject({ kind: "undone", entryId, movedBack: false });
				expect(await source.undo(entryId, press)).toEqual(undone);
				expect(await rowFor(source, entryId)).toBeUndefined();
				expect(noteCount(await source.partnerSnapshot(), note)).toBe(0);
				expect(noteCount(await source.dashboardSnapshot(), note)).toBe(0);
				// A new press on what is already undone is an answer in words, not an error.
				expect(await source.undo(entryId, requestId())).toMatchObject({
					kind: "refused",
					reason: "already-undone",
				});
			});

			it("the Admin adds and takes back their own entry the same way", async () => {
				const admin = await world.open("gomez");
				const added = await admin.addEntry({
					amountCents: 900,
					note: unique("contract admin add "),
					date: "2026-12-03",
					requestId: requestId(),
				});
				if (added.kind !== "write" || added.entryId === undefined) throw new Error("the Add it should write");
				expect(await rowFor(admin, added.entryId)).toMatchObject({
					addedBy: { id: "gomez" },
					canUndo: true,
				});
				expect(await admin.undo(added.entryId, requestId())).toMatchObject({ kind: "undone" });
				expect(await rowFor(admin, added.entryId)).toBeUndefined();
			});

			it("an entry that isn't there reads as not found to the Admin, and as not theirs to a Member", async () => {
				expect(await (await world.open("gomez")).undo("entry-no-such-entry", requestId())).toMatchObject({
					kind: "refused",
					reason: "not-found",
				});
				expect(await (await world.open("morticia")).undo("entry-no-such-entry", requestId())).toMatchObject({
					kind: "refused",
					reason: "not-yours",
				});
			});

			it("an accepted pull's move goes back with the entry", async () => {
				const over = await world.openOverspent();
				const source = over.source;
				const request = {
					amountCents: 3_000,
					note: unique("contract pull "),
					date: "2026-12-03",
					envelopeId: over.envelopeId,
				};
				const check = partnerCheck(await source.partnerSnapshot(), request, source.now());
				const offer = check.ok ? check.pulls.at(0) : undefined;
				if (offer === undefined) throw new Error("this household should offer a pull from another envelope");
				const before = (await source.partnerSnapshot()).ledger.moves.length;
				const added = await source.addEntry({
					...request,
					pull: { fromEnvelopeId: offer.fromEnvelopeId, cents: offer.cents },
					requestId: requestId(),
				});
				if (added.kind !== "write" || added.entryId === undefined) throw new Error("the Add it should write");
				expect((await source.partnerSnapshot()).ledger.moves.length).toBe(before + 1);
				expect(await source.undo(added.entryId, requestId())).toMatchObject({
					kind: "undone",
					movedBack: true,
				});
				expect((await source.partnerSnapshot()).ledger.moves.length).toBe(before);
			});
		});

		describe("the Envelopes page: both people view and change custom and fund envelopes", () => {
			const day = (iso: string) => parseIsoDate(iso);
			const body = () => ({
				name: "Contract picnic",
				tag: unique("contractpicnic").replace(/\d/g, (d) => String.fromCharCode(97 + Number(d))),
				kind: "budget" as const,
				start: day("2026-12-10"),
				end: day("2026-12-20"),
				cents: 15_000,
				private: false,
				requestId: requestId(),
			});

			it("a Member reads the list, including the Admin's private envelope as an opaque row", async () => {
				const snapshot = await (await world.open("morticia")).envelopesEditorSnapshot();
				expect(snapshot.envelopes.length).toBeGreaterThan(3);
				expect(snapshot.envelopes.some((e) => e.hidden)).toBe(true);
			});

			it("a Member makes one, and reads it as hers", async () => {
				const member = await world.open("morticia");
				const made = await member.saveEnvelope(body());
				expect(made.kind).toBe("saved");
				const id = made.kind === "saved" ? made.id : "";
				const hers = (await member.envelopesEditorSnapshot()).envelopes.find((e) => e.id === id);
				expect(hers).toMatchObject({ mine: true, madeBy: "Morticia", hidden: false });
			});

			it("a Member can't change a weekly envelope or the Admin's private one, and nothing changes", async () => {
				const member = await world.open("morticia");
				const admin = await world.open("gomez");
				const before = await admin.envelopesEditorSnapshot();
				const weekly = await member.closeEnvelope("groceries", { requestId: requestId(), version: 0 });
				expect(weekly.kind).toBe("blocked");
				expect(weekly.kind === "blocked" && weekly.message).toBe(WEEKLY_LOCKED);
				const hidden = (await member.envelopesEditorSnapshot()).envelopes.find((e) => e.hidden);
				expect(hidden).toBeDefined();
				const private1 = await member.closeEnvelope(hidden?.id ?? "", { requestId: requestId(), version: 0 });
				expect(private1.kind).toBe("gone");
				expect(await admin.envelopesEditorSnapshot()).toEqual(before);
			});

			it("both people set, read and clear the goal of a fund they made; a budget envelope and a past day are answered in words (MR-320)", async () => {
				for (const who of ["morticia", "gomez"] as const) {
					const source = await world.open(who);
					const fund = await source.saveEnvelope({ ...body(), kind: "fund" });
					const id = fund.kind === "saved" ? fund.id : "";
					const goalOf = async () =>
						(await source.envelopesEditorSnapshot()).envelopes.find((e) => e.id === id)?.fund?.goal;
					expect(await goalOf()).toBeUndefined();
					const set = await source.fundGoal(id, {
						requestId: requestId(),
						goal: { cents: 60_000, date: day("2026-12-20") },
					});
					expect(set).toEqual({ kind: "saved", message: "The goal is $600.00 by 2026-12-20." });
					expect(await goalOf()).toEqual({ cents: 60_000, date: "2026-12-20" });
					const past = await source.fundGoal(id, {
						requestId: requestId(),
						goal: { cents: 60_000, date: day("2026-12-01") },
					});
					expect(past).toMatchObject({ kind: "refused", first: "date" });
					expect(await goalOf()).toEqual({ cents: 60_000, date: "2026-12-20" });
					const made = await source.saveEnvelope(body());
					const budgetId = made.kind === "saved" ? made.id : "";
					expect(
						await source.fundGoal(budgetId, { requestId: requestId(), goal: { cents: 1_000 } }),
					).toMatchObject({ kind: "blocked", message: FUND_GOAL_ONLY_WORDS });
					const same = requestId();
					const first = await source.fundGoal(id, { requestId: same, goal: null });
					expect(await source.fundGoal(id, { requestId: same, goal: null })).toEqual(first);
					expect(first).toEqual({ kind: "saved", message: "The goal is cleared." });
					expect(await goalOf()).toBeUndefined();
				}
			});

			it("a Member can't put money into a fund, give some back, correct what it has left or undo a correction: 403 with the Worker's words, and nothing changes", async () => {
				const member = await world.open("morticia");
				const admin = await world.open("gomez");
				const before = await admin.envelopesEditorSnapshot();
				const calls = [
					() =>
						member.fundMoney("fester", {
							requestId: requestId(),
							kind: "deposit",
							cents: 1_000,
							day: day("2026-12-03"),
							note: "",
						}),
					() =>
						member.fundMoney("fester", {
							requestId: requestId(),
							kind: "return",
							cents: 500,
							day: day("2026-12-03"),
							note: "",
						}),
					() =>
						member.fundCorrection("fester", {
							requestId: requestId(),
							leftCents: 1_000,
							day: day("2026-12-03"),
							note: "",
						}),
					() => member.undoFundCorrection("fester", "fcor-none", { requestId: requestId() }),
				];
				for (const attempt of calls) {
					const error: unknown = await attempt().then(
						() => undefined,
						(e: unknown) => e,
					);
					expect(error).toBeInstanceOf(DataSourceError);
					expect(error instanceof DataSourceError && error.status).toBe(403);
					expect(error instanceof DataSourceError && error.message).toBe(
						"Only an Admin can change a fund's money: money back from savings, giving money back, or correcting what it has left.",
					);
				}
				expect(await admin.envelopesEditorSnapshot()).toEqual(before);
			});

			it("a Member closes and reopens an open, shared envelope, and the list shows each step", async () => {
				const member = await world.open("morticia");
				const list = (await member.envelopesEditorSnapshot()).envelopes;
				const shared = list.find((e) => !e.hidden && !e.builtIn && e.closedOn === null && !e.private);
				if (shared === undefined) throw new Error("the household should have an open, shared envelope");
				expect(
					await member.closeEnvelope(shared.id, { requestId: requestId(), version: shared.version }),
				).toEqual({ kind: "closed" });
				const closed = (await member.envelopesEditorSnapshot()).envelopes.find((e) => e.id === shared.id);
				expect(closed?.closedOn).not.toBeNull();
				expect(
					await member.reopenEnvelope(shared.id, { requestId: requestId(), version: shared.version + 1 }),
				).toEqual({ kind: "reopened" });
				const open = (await member.envelopesEditorSnapshot()).envelopes.find((e) => e.id === shared.id);
				expect(open?.closedOn).toBeNull();
			});

			it("the Admin still makes one, and it is on the list", async () => {
				const admin = await world.open("gomez");
				const made = await admin.saveEnvelope(body());
				expect(made.kind).toBe("saved");
				const id = made.kind === "saved" ? made.id : "";
				expect((await admin.envelopesEditorSnapshot()).envelopes.some((e) => e.id === id)).toBe(true);
			});
		});

		describe("a weekly envelope closed for the week (MR-184, MR-185)", () => {
			const FORBIDDEN = "Only an Admin can close a weekly envelope for the week, or reopen it.";
			const thisWeek = async (source: DataSource) =>
				envelopeWeek((await source.envelopesEditorSnapshot()).today).start;
			const weekly = async (source: DataSource) => {
				const found = (await source.envelopesEditorSnapshot()).envelopes.find((e) => e.id === "eatingout");
				if (found === undefined) throw new Error("no Eating out envelope");
				return found;
			};

			it("a Member can't close or reopen a week: a 403 with the Admin-only words, and nothing changes", async () => {
				const member = await world.open("morticia");
				const admin = await world.open("gomez");
				const before = await admin.envelopesEditorSnapshot();
				const weekStart = await thisWeek(admin);
				for (const attempt of [
					() => member.closeEnvelopeWeek("eatingout", { requestId: requestId(), version: 0, weekStart }),
					() => member.reopenEnvelopeWeek("eatingout", { requestId: requestId(), version: 0, weekStart }),
				]) {
					const error: unknown = await attempt().then(
						() => undefined,
						(e: unknown) => e,
					);
					expect(error).toBeInstanceOf(DataSourceError);
					expect(error instanceof DataSourceError && error.status).toBe(403);
					expect(error instanceof DataSourceError && error.message).toBe(FORBIDDEN);
				}
				expect(await admin.envelopesEditorSnapshot()).toEqual(before);
			});

			it("the Admin closes Eating out for the week, reads it closed, and reopens it", async () => {
				const admin = await world.open("gomez");
				const weekStart = await thisWeek(admin);
				const before = await weekly(admin);
				expect(before.closedThisWeek).toBeUndefined();
				expect(
					await admin.closeEnvelopeWeek("eatingout", {
						requestId: requestId(),
						version: before.version,
						weekStart,
					}),
				).toEqual({ kind: "closed" });
				const closed = await weekly(admin);
				expect(closed).toMatchObject({ closedThisWeek: true, version: before.version + 1 });
				// Closing a week that is closed is answered in words, not an error.
				expect(
					await admin.closeEnvelopeWeek("eatingout", {
						requestId: requestId(),
						version: closed.version,
						weekStart,
					}),
				).toMatchObject({ kind: "blocked", message: expect.stringContaining("already closed") as unknown });
				expect(
					await admin.reopenEnvelopeWeek("eatingout", {
						requestId: requestId(),
						version: closed.version,
						weekStart,
					}),
				).toEqual({ kind: "reopened" });
				expect((await weekly(admin)).closedThisWeek).toBeUndefined();
			});

			it("a repeat of the same press answers the same; a stale page and a custom envelope are told in words", async () => {
				const admin = await world.open("gomez");
				const weekStart = await thisWeek(admin);
				const version = (await weekly(admin)).version;
				const press = { requestId: requestId(), version, weekStart };
				expect(await admin.closeEnvelopeWeek("eatingout", press)).toEqual({ kind: "closed" });
				expect(await admin.closeEnvelopeWeek("eatingout", press)).toEqual({ kind: "closed" });
				expect(
					await admin.reopenEnvelopeWeek("eatingout", { requestId: requestId(), version, weekStart }),
				).toMatchObject({ kind: "stale" });
				expect(
					await admin.reopenEnvelopeWeek("eatingout", {
						requestId: requestId(),
						version: version + 1,
						weekStart,
					}),
				).toEqual({ kind: "reopened" });
				expect(
					await admin.closeEnvelopeWeek("fester", { requestId: requestId(), version: 0, weekStart }),
				).toMatchObject({ kind: "blocked" });
			});
		});

		describe("a week press from a page that is a week old (MR-184)", () => {
			it("is told the week changed and writes nothing, whichever button it pressed", async () => {
				const admin = await world.open("gomez");
				const before = await admin.envelopesEditorSnapshot();
				const found = before.envelopes.find((e) => e.id === "groceries");
				if (found === undefined) throw new Error("no Groceries envelope");
				const old = addDays(envelopeWeek(before.today).start, -7);
				for (const action of ["closeEnvelopeWeek", "reopenEnvelopeWeek"] as const) {
					const answer = await admin[action]("groceries", {
						requestId: requestId(),
						version: found.version,
						weekStart: old,
					});
					expect(answer).toEqual({ kind: "stale", message: WEEK_ROLLED_WORDS });
				}
				expect(await admin.envelopesEditorSnapshot()).toEqual(before);
			});
		});

		describe("a weekly envelope's Change amount (MR-183): only the Admin", () => {
			const FORBIDDEN = "Only an Admin can see or change weekly envelope amounts.";
			const weekly = async (source: DataSource, id: string) => {
				const found = (await source.envelopesEditorSnapshot()).envelopes.find((e) => e.id === id);
				if (found === undefined) throw new Error(`no envelope ${id}`);
				return found;
			};

			it("a Member is refused with a 403 and the Admin-only words, and nothing changes", async () => {
				const member = await world.open("morticia");
				const admin = await world.open("gomez");
				const before = await admin.envelopesEditorSnapshot();
				const error: unknown = await member
					.saveWeeklyAmount("groceries", {
						requestId: requestId(),
						version: 0,
						cents: 30_000,
						start: "this-week",
					})
					.then(
						() => undefined,
						(e: unknown) => e,
					);
				expect(error).toBeInstanceOf(DataSourceError);
				expect(error instanceof DataSourceError && error.status).toBe(403);
				expect(error instanceof DataSourceError && error.message).toBe(FORBIDDEN);
				expect(await admin.envelopesEditorSnapshot()).toEqual(before);
			});

			it("the Admin changes this week's amount: the row follows, the history moves on, and a repeat writes once", async () => {
				const admin = await world.open("gomez");
				const before = await weekly(admin, "shopping");
				const body = {
					requestId: requestId(),
					version: before.version,
					cents: (before.amountCents ?? 0) + 5_000,
					start: "this-week" as const,
				};
				const first = await admin.saveWeeklyAmount("shopping", body);
				expect(first.kind).toBe("saved");
				expect(await admin.saveWeeklyAmount("shopping", body)).toEqual(first);
				const after = await weekly(admin, "shopping");
				expect(after.amountCents).toBe(body.cents);
				expect(after.leftCents).toBe((before.leftCents ?? 0) + 5_000);
				expect(after.version).toBe(before.version + 1);
				// The same id for another change is a 409.
				const error: unknown = await admin
					.saveWeeklyAmount("shopping", { ...body, cents: body.cents + 1 })
					.then(
						() => undefined,
						(e: unknown) => e,
					);
				expect(error instanceof DataSourceError && error.status).toBe(409);
			});

			it("a change for next week waits: the row says so and this week's amount stays", async () => {
				const admin = await world.open("gomez");
				const before = await weekly(admin, "eatingout");
				const result = await admin.saveWeeklyAmount("eatingout", {
					requestId: requestId(),
					version: before.version,
					cents: 1_000,
					start: "next-week",
				});
				expect(result.kind).toBe("saved");
				const after = await weekly(admin, "eatingout");
				expect(after.amountCents).toBe(before.amountCents);
				expect(after.later).toMatchObject({ cents: 1_000 });
			});

			it("answers refused, stale, gone and blocked as answers, and writes nothing", async () => {
				const admin = await world.open("gomez");
				const groceries = await weekly(admin, "groceries");
				const send = (id: string, over: Partial<{ version: number; cents: number }>) =>
					admin.saveWeeklyAmount(id, {
						requestId: requestId(),
						version: groceries.version,
						cents: (groceries.amountCents ?? 0) + 100,
						start: "this-week",
						...over,
					});
				expect(await send("groceries", { cents: groceries.amountCents ?? 0 })).toMatchObject({
					kind: "refused",
					first: "amount",
				});
				expect(await send("groceries", { version: groceries.version + 5 })).toMatchObject({ kind: "stale" });
				expect(await send("nothing", {})).toMatchObject({ kind: "gone" });
				expect(await send("fester", {})).toMatchObject({ kind: "blocked" });
				expect(await weekly(admin, "groceries")).toEqual(groceries);
			});

			it("refuses a next-week amount equal to the change already waiting for next week, and writes nothing", async () => {
				const admin = await world.open("gomez");
				const before = await weekly(admin, "shopping");
				const waiting = (before.amountCents ?? 0) + 777;
				const send = (cents: number, version: number) =>
					admin.saveWeeklyAmount("shopping", { requestId: requestId(), version, cents, start: "next-week" });
				expect((await send(waiting, before.version)).kind).toBe("saved");
				const queued = await weekly(admin, "shopping");
				expect(queued.later).toMatchObject({ cents: waiting });
				expect(await send(waiting, queued.version)).toMatchObject({
					kind: "refused",
					first: "amount",
					errors: { amount: "That is already the amount for next week. Enter a different amount." },
				});
				expect(await weekly(admin, "shopping")).toEqual(queued);
			});

			it("blocks a change to an archived envelope (Halloween closed weeks ago) and writes nothing", async () => {
				const admin = await world.open("gomez");
				const snapshot = await admin.envelopesEditorSnapshot();
				const result = await admin.saveWeeklyAmount("halloween", {
					requestId: requestId(),
					version: 0,
					cents: 1_000,
					start: "this-week",
				});
				expect(result.kind).toBe("blocked");
				expect(await admin.envelopesEditorSnapshot()).toEqual(snapshot);
			});
		});

		describe("the Reconcile page", () => {
			it("the admin reads its data, which fits the wire shape and lists the people", async () => {
				const snapshot = await (await world.open("gomez")).reconcileSnapshot();
				expect(reconcileSnapshotSchema.safeParse(snapshot).success).toBe(true);
				expect(snapshot.timeZone).not.toBe("");
				expect(snapshot.people.find((p) => p.id === "gomez")).toMatchObject({ name: "Gomez" });
			});

			it("a Member is refused the page's data and every button, with a 403", async () => {
				const source = await world.open("morticia");
				const read: unknown = await source.reconcileSnapshot().then(
					() => undefined,
					(e: unknown) => e,
				);
				expect(read).toBeInstanceOf(DataSourceError);
				if (read instanceof DataSourceError) expect(read.status).toBe(403);
				const press: unknown = await source
					.reconcileAction({ itemId: "didnt-post:entry-x", action: "skip", requestId: requestId() })
					.then(
						() => undefined,
						(e: unknown) => e,
					);
				expect(press).toBeInstanceOf(DataSourceError);
				if (press instanceof DataSourceError) expect(press.status).toBe(403);
			});

			it("Pull now: a Member is refused with a 403; the admin gets an answer in words that fits the wire shape", async () => {
				const member: unknown = await (await world.open("morticia")).pullNow().then(
					() => undefined,
					(e: unknown) => e,
				);
				expect(member).toBeInstanceOf(DataSourceError);
				if (member instanceof DataSourceError) expect(member.status).toBe(403);
				const result = await (await world.open("gomez")).pullNow();
				expect(pullNowResultSchema.safeParse(result).success).toBe(true);
				expect(result.message).not.toBe("");
			});

			it("a button on an item that isn't waiting is refused in words, and nothing changes", async () => {
				const source = await world.open("gomez");
				const before = await source.reconcileSnapshot();
				const result = await source.reconcileAction({
					itemId: "didnt-post:no-such-entry",
					action: "skip",
					requestId: requestId(),
				});
				expect(result.kind).toBe("refused");
				if (result.kind === "refused") expect(result.message).not.toBe("");
				expect(await source.reconcileSnapshot()).toEqual(before);
			});

			it("a button that works answers in words, the item is gone on the next read, and a retry of the press answers the same", async () => {
				const entryId = await world.ensureDidntPost();
				const source = await world.open("gomez");
				const itemId = `didnt-post:${entryId}`;
				const listed = (await source.reconcileSnapshot()).needsAdmin.didntPost.map((i) => i.id);
				expect(listed).toContain(itemId);
				const id = requestId();
				const done = await source.reconcileAction({ itemId, action: "skip", requestId: id });
				expect(done).toMatchObject({ kind: "done", itemId, action: "skip" });
				expect((await source.reconcileSnapshot()).needsAdmin.didntPost.map((i) => i.id)).not.toContain(
					itemId,
				);
				expect(await source.reconcileAction({ itemId, action: "skip", requestId: id })).toEqual(done);
				const reused: unknown = await source.reconcileAction({ itemId, action: "ended", requestId: id }).then(
					() => undefined,
					(e: unknown) => e,
				);
				expect(reused).toBeInstanceOf(DataSourceError);
				if (reused instanceof DataSourceError) expect(reused.status).toBe(409);
				// A second press with a new id finds nothing waiting: refused in words.
				const again = await source.reconcileAction({ itemId, action: "skip", requestId: requestId() });
				expect(again.kind).toBe("refused");
			});

			it("Still coming answers in words, takes the item off the list, and a retry answers the same", async () => {
				const entryId = await world.ensureDidntPost();
				const source = await world.open("gomez");
				const itemId = `didnt-post:${entryId}`;
				const id = requestId();
				const done = await source.reconcileAction({ itemId, action: "still-coming", requestId: id });
				expect(done).toMatchObject({ kind: "done", itemId, action: "still-coming" });
				if (done.kind === "done") expect(done.message).not.toBe("");
				expect((await source.reconcileSnapshot()).needsAdmin.didntPost.map((i) => i.id)).not.toContain(
					itemId,
				);
				expect(await source.reconcileAction({ itemId, action: "still-coming", requestId: id })).toEqual(done);
			});

			it("Ended on a scheduled item answers in words, takes it off the list, ends the schedule the day before, and a retry answers the same", async () => {
				const item = await world.ensureScheduledDidntPost();
				const source = await world.open("gomez");
				const itemId = `didnt-post:${item.entryId}`;
				expect((await source.reconcileSnapshot()).needsAdmin.didntPost.map((i) => i.id)).toContain(itemId);
				const id = requestId();
				const done = await source.reconcileAction({ itemId, action: "ended", requestId: id });
				expect(done).toMatchObject({ kind: "done", itemId, action: "ended" });
				if (done.kind === "done") expect(done.message).not.toBe("");
				expect((await source.reconcileSnapshot()).needsAdmin.didntPost.map((i) => i.id)).not.toContain(
					itemId,
				);
				expect(await item.endDate()).toBe(item.lastDay);
				expect(await source.reconcileAction({ itemId, action: "ended", requestId: id })).toEqual(done);
				expect(await item.endDate()).toBe(item.lastDay);
			});

			it("Drop on a Drop this? item answers in words, takes it off the list, and a retry answers the same", async () => {
				const entryId = await world.ensureDropAsk();
				const source = await world.open("gomez");
				const itemId = `drop-ask:${entryId}`;
				expect((await source.reconcileSnapshot()).needsAdmin.dropAsks.map((i) => i.id)).toContain(itemId);
				const id = requestId();
				const done = await source.reconcileAction({ itemId, action: "drop", requestId: id });
				expect(done).toMatchObject({ kind: "done", itemId, action: "drop" });
				if (done.kind === "done") expect(done.message).not.toBe("");
				expect((await source.reconcileSnapshot()).needsAdmin.dropAsks.map((i) => i.id)).not.toContain(itemId);
				expect(await source.reconcileAction({ itemId, action: "drop", requestId: id })).toEqual(done);
			});

			it("a request id belongs to its item: the same id on a different item is a new press, and on the same item with another button it is refused", async () => {
				const first = await world.ensureDidntPost(0);
				const second = await world.ensureDidntPost(1);
				const source = await world.open("gomez");
				const id = requestId();
				const one = await source.reconcileAction({
					itemId: `didnt-post:${first}`,
					action: "skip",
					requestId: id,
				});
				expect(one).toMatchObject({ kind: "done", itemId: `didnt-post:${first}`, action: "skip" });
				// The same id on another item is not a replay of the first press: it does its own work.
				const two = await source.reconcileAction({
					itemId: `didnt-post:${second}`,
					action: "skip",
					requestId: id,
				});
				expect(two).toMatchObject({ kind: "done", itemId: `didnt-post:${second}`, action: "skip" });
				const left = (await source.reconcileSnapshot()).needsAdmin.didntPost.map((i) => i.entryId);
				expect(left).not.toContain(first);
				expect(left).not.toContain(second);
				// Each is still its own replay: the same id, item and button answers the same; another button is a 409.
				expect(
					await source.reconcileAction({ itemId: `didnt-post:${second}`, action: "skip", requestId: id }),
				).toEqual(two);
				const other: unknown = await source
					.reconcileAction({ itemId: `didnt-post:${second}`, action: "ended", requestId: id })
					.then(
						() => undefined,
						(e: unknown) => e,
					);
				expect(other).toBeInstanceOf(DataSourceError);
				if (other instanceof DataSourceError) expect(other.status).toBe(409);
			});

			it("Undo the last reconcile and the change history: a Member is refused both with a 403", async () => {
				const source = await world.open("morticia");
				const undo: unknown = await source.reconcileUndo({ requestId: requestId(), runId: "run-1" }).then(
					() => undefined,
					(e: unknown) => e,
				);
				expect(undo).toBeInstanceOf(DataSourceError);
				if (undo instanceof DataSourceError) expect(undo.status).toBe(403);
				const history: unknown = await source.auditHistory({ area: "all", skip: 0 }).then(
					() => undefined,
					(e: unknown) => e,
				);
				expect(history).toBeInstanceOf(DataSourceError);
				if (history instanceof DataSourceError) expect(history.status).toBe(403);
			});

			it("the admin's page says whether there is something to undo, in a shape that fits the wire", async () => {
				const snapshot = await (await world.open("gomez")).reconcileSnapshot();
				expect(snapshot.undo).toBeDefined();
				expect(["none", "ready", "undone"]).toContain(snapshot.undo?.kind);
			});

			it("Undo answers in words that fit the wire shape, and the same press answered again gives the same answer (MR-370)", async () => {
				const source = await world.open("gomez");
				const id = requestId();
				const offered = (await source.reconcileSnapshot()).undo;
				const runId = offered?.kind === "ready" ? offered.run.runId : "run-1";
				const first = await source.reconcileUndo({ requestId: id, runId });
				expect(reconcileUndoResultSchema.safeParse(first).success).toBe(true);
				expect(first.message).not.toBe("");
				expect(await source.reconcileUndo({ requestId: id, runId })).toEqual(first);
			});

			it("an Undo press that names another run than the newest is refused as stale and writes nothing", async () => {
				const source = await world.open("gomez");
				const before = (await source.reconcileSnapshot()).undo;
				const answer = await source.reconcileUndo({ requestId: requestId(), runId: "run-not-the-newest" });
				expect(reconcileUndoResultSchema.safeParse(answer).success).toBe(true);
				// A page with nothing to undo says that first; otherwise the run is the one that is wrong.
				if (before?.kind === "ready") expect(answer).toMatchObject({ kind: "refused", reason: "stale" });
				expect((await source.reconcileSnapshot()).undo).toEqual(before);
			});

			it("the change history is newest first, content-free, pages, and filters by area (MR-371)", async () => {
				const source = await world.open("gomez");
				const all = await source.auditHistory({ area: "all", skip: 0 });
				expect(auditHistoryPageSchema.safeParse(all).success).toBe(true);
				expect(all.lines.length).toBeLessThanOrEqual(25);
				const times = all.lines.map((l) => l.at);
				expect([...times].sort().reverse()).toEqual(times);
				const rest = await source.auditHistory({ area: "all", skip: all.lines.length });
				expect(rest.total).toBe(all.total);
				expect(rest.lines.map((l) => l.id)).not.toEqual(expect.arrayContaining(all.lines.map((l) => l.id)));
				const reconcile = await source.auditHistory({ area: "reconcile", skip: 0 });
				expect(reconcile.lines.every((l) => l.area === "reconcile")).toBe(true);
				expect(reconcile.total).toBeLessThanOrEqual(all.total);
				// Nothing the audit doesn't hold: no field beyond who, what, when and counts.
				for (const l of all.lines) {
					expect(
						Object.keys(l).filter(
							(k) => !["id", "at", "actor", "area", "verb", "noun", "counts"].includes(k),
						),
					).toEqual([]);
				}
			});

			it("a button that doesn't belong to the item's kind is refused", async () => {
				const entryId = await world.ensureDidntPost();
				const source = await world.open("gomez");
				const result = await source.reconcileAction({
					itemId: `didnt-post:${entryId}`,
					action: "drop",
					requestId: requestId(),
				});
				expect(result.kind).toBe("refused");
				expect((await source.reconcileSnapshot()).needsAdmin.didntPost.map((i) => i.entryId)).toContain(
					entryId,
				);
			});
		});

		describe("Your account (the person's own name, picture, phone and cards)", () => {
			// Digit runs are built from parts: nothing here is a real phone or card number.
			const phone = (tail: string): string => ["555", "010", tail].join("");
			const freshCard = (): string => String(7000 + (counter += 1));

			it("reads only the signed-in person's own details, with a masked phone", async () => {
				const mine = await (await world.open("morticia")).accountProfile();
				expect(mine).toMatchObject({ name: "Morticia", avatar: "badge-2", phoneEnd: null });
				expect(mine.cards.every((c) => /^[0-9]{4}$/.test(c.last4))).toBe(true);
				const theirs = await (await world.open("gomez")).accountProfile();
				expect(theirs.name).toBe("Gomez");
				expect(theirs.cards.map((c) => c.id)).not.toEqual(
					expect.arrayContaining(mine.cards.map((c) => c.id)),
				);
			});

			it("changes the name, trims it, and the session shows it at once; the owner's other details stay", async () => {
				const source = await world.open("morticia");
				const answer = await source.saveAccountProfile({ field: "name", name: "  Morticia Addams  " });
				expect(answer).toMatchObject({
					kind: "saved",
					profile: { name: "Morticia Addams", avatar: "badge-2" },
				});
				expect((await source.session()).displayNames["morticia"]).toBe("Morticia Addams");
				expect((await source.accountProfile()).name).toBe("Morticia Addams");
				await source.saveAccountProfile({ field: "name", name: "Morticia" });
			});

			it("refuses a name another person has (any capitals), a blank one and a long one, each on its field", async () => {
				const source = await world.open("morticia");
				for (const name of ["gomez", "WEDNESDAY", "", "a".repeat(41)]) {
					const answer = await source.saveAccountProfile({ field: "name", name });
					expect(answer.kind, name).toBe("refused");
					if (answer.kind === "refused") {
						expect(answer.field).toBe("name");
						expect(answer.error).not.toBe("");
					}
				}
				expect((await source.accountProfile()).name).toBe("Morticia");
			});

			it("picks a built-in picture or Initials, and refuses anything else", async () => {
				const source = await world.open("morticia");
				expect(await source.saveAccountProfile({ field: "avatar", avatar: "badge-5" })).toMatchObject({
					kind: "saved",
					profile: { avatar: "badge-5" },
				});
				expect((await source.session()).avatars["morticia"]).toBe("badge-5");
				expect(await source.saveAccountProfile({ field: "avatar", avatar: "initials" })).toMatchObject({
					kind: "saved",
					profile: { avatar: null },
				});
				expect(
					await source.saveAccountProfile({ field: "avatar", avatar: "https://example.com/a.png" }),
				).toMatchObject({
					kind: "refused",
					field: "avatar",
				});
				await source.saveAccountProfile({ field: "avatar", avatar: "badge-2" });
			});

			it("keeps the phone write-only: the answers carry its last four digits and never the number", async () => {
				const source = await world.open("morticia");
				const set = await source.saveAccountProfile({ field: "phone", phone: "(555) 010-" + "4567" });
				expect(set).toMatchObject({ kind: "saved", profile: { phoneEnd: "4567" } });
				expect(JSON.stringify(set)).not.toContain(phone("4567"));
				expect(JSON.stringify(await source.accountProfile())).not.toContain("555");
				const bad = await source.saveAccountProfile({ field: "phone", phone: "12" });
				expect(bad).toMatchObject({ kind: "refused", field: "phone" });
				expect(JSON.stringify(bad)).not.toContain('12"');
				const removed = await source.saveAccountProfile({ field: "phone", phone: null });
				expect(removed).toMatchObject({ kind: "saved", profile: { phoneEnd: null } });
				// Nobody else's phone moved.
				expect((await (await world.open("gomez")).accountProfile()).phoneEnd).toBeNull();
			});

			it("adds a card for the signed-in person, once per press, and removes it again", async () => {
				const source = await world.open("morticia");
				const last4 = freshCard();
				const press = requestId();
				const added = await source.addAccountCard(last4, press);
				expect(added.kind).toBe("saved");
				const listed = (await source.accountProfile()).cards.filter((c) => c.last4 === last4);
				expect(listed).toHaveLength(1);
				// The same press again writes once.
				await source.addAccountCard(last4, press);
				expect((await source.accountProfile()).cards.filter((c) => c.last4 === last4)).toHaveLength(1);
				// It is hers, not Gomez's.
				expect((await (await world.open("gomez")).accountProfile()).cards.map((c) => c.last4)).not.toContain(
					last4,
				);
				const id = listed.at(0)?.id ?? "";
				expect(await source.removeAccountCard(id)).toMatchObject({ kind: "saved" });
				expect((await source.accountProfile()).cards.map((c) => c.last4)).not.toContain(last4);
				// Removing it twice changes nothing and says it is gone.
				expect(await source.removeAccountCard(id)).toMatchObject({ kind: "gone" });
			});

			it("a request id used again with other digits is a clash, not a quiet 'saved'", async () => {
				const source = await world.open("morticia");
				const press = requestId();
				const first = freshCard();
				expect((await source.addAccountCard(first, press)).kind).toBe("saved");
				const other = freshCard();
				const error: unknown = await source.addAccountCard(other, press).then(
					() => undefined,
					(e: unknown) => e,
				);
				expect(error).toBeInstanceOf(DataSourceError);
				if (error instanceof DataSourceError) expect(error.status).toBe(409);
				expect((await source.accountProfile()).cards.map((c) => c.last4)).not.toContain(other);
				// The same digits again (spaces and all) are still the same press.
				expect((await source.addAccountCard(` ${first} `, press)).kind).toBe("saved");
			});

			it("refuses a last four already on an active card of anyone, in words that never say whose", async () => {
				const source = await world.open("morticia");
				const gomezCard = (await (await world.open("gomez")).accountProfile()).cards.at(0)?.last4 ?? "";
				expect(gomezCard).toMatch(/^[0-9]{4}$/);
				const answer = await source.addAccountCard(gomezCard, requestId());
				expect(answer).toEqual({
					kind: "refused",
					field: "card",
					error: "That card is already on an account.",
				});
				for (const bad of ["123", "12345", "12ab", ""]) {
					expect(await source.addAccountCard(bad, requestId())).toMatchObject({
						kind: "refused",
						field: "card",
					});
				}
			});

			it("can't remove somebody else's card: it is just gone, and theirs is untouched", async () => {
				const gomez = await world.open("gomez");
				const theirs = (await gomez.accountProfile()).cards.at(0);
				const answer = await (await world.open("morticia")).removeAccountCard(theirs?.id ?? "");
				expect(answer.kind).toBe("gone");
				expect((await gomez.accountProfile()).cards.map((c) => c.id)).toContain(theirs?.id);
				expect((await (await world.open("morticia")).removeAccountCard("no-such-card")).kind).toBe("gone");
			});
		});

		describe.runIf(world.ledger === true)("Search the Ledger (MR-196 to MR-199)", () => {
			const everything = { ...NO_FILTERS, limit: 200 };
			const flat = (found: LedgerFound): string[] => found.days.flatMap((d) => d.lines.map((l) => l.id));
			const post = (source: DataSource, note: string, over: Partial<LedgerAddRequest> = {}) =>
				source.addTransaction({
					direction: "out",
					amountText: "6.40",
					note,
					date: "2026-12-04",
					private: false,
					...over,
					requestId: requestId(),
				});

			it("both people search: newest day first, the count and totals of every match, paged by cursor", async () => {
				for (const who of ["gomez", "morticia"] as const) {
					const source = await world.open(who);
					const all = await source.findLedgerLines(everything);
					expect(all.count).toBeGreaterThan(5);
					const dates = all.days.map((d) => d.date);
					expect([...dates].sort().reverse()).toEqual(dates);
					expect(all.outCents).toBeGreaterThan(0);
					const first = await source.findLedgerLines({ ...NO_FILTERS, limit: 3 });
					expect(first).toMatchObject({
						shown: 3,
						count: all.count,
						outCents: all.outCents,
						inCents: all.inCents,
					});
					expect(first.nextCursor).toBeDefined();
					const next = await source.findLedgerLines({
						...NO_FILTERS,
						limit: 3,
						cursor: first.nextCursor ?? "",
					});
					expect(flat(next)).toEqual(flat(all).slice(3, 6));
					const out = await source.findLedgerLines({ ...everything, direction: "out" });
					expect(out.inCents).toBe(0);
					expect(out.outCents).toBe(all.outCents);
				}
			});

			it("a line is found by its words, and by the day, amount and status asked for", async () => {
				const source = await world.open("gomez");
				const note = unique("search lamp ");
				const added = await post(source, note, { amountText: "12.34" });
				expect(added.ok).toBe(true);
				const id = added.ok ? added.entryId : "";
				expect(flat(await source.findLedgerLines({ ...everything, text: note.toUpperCase() }))).toEqual([id]);
				const sized = await source.findLedgerLines({
					...everything,
					text: note,
					minCents: 1_234,
					maxCents: 1_234,
					direction: "out",
				});
				expect(sized).toMatchObject({ count: 1, outCents: 1_234, inCents: 0 });
				expect((await source.findLedgerLines({ ...everything, text: note, minCents: 1_235 })).count).toBe(0);
				expect(
					(await source.findLedgerLines({ ...everything, text: note, owner: "nobody-here" })).count,
				).toBe(0);
			});

			it("a spending breakdown lists a tag's lines and totals them, and a fund's for both people", async () => {
				for (const who of ["gomez", "morticia"] as const) {
					const source = await world.open(who);
					const before = await source.breakdown();
					expect(before.funds.map((f) => f.id)).toContain("fester");
					expect(before.report).toBeUndefined();
					const fund = await source.breakdown({ pick: { kind: "fund", id: "fester" } });
					expect(fund.report?.title).toBe("Uncle Fester's gift");
					expect(fund.report?.figures.at(0)).toEqual({ label: "Started with", cents: 25_000 });
					expect((await source.breakdown({ pick: { kind: "fund", id: "groceries" } })).notFound).toBe(true);
				}
				const source = await world.open("gomez");
				const added = await post(source, "Shoe stall #sandcastles", { date: "2026-12-03" });
				expect(added.ok).toBe(true);
				const page = await source.breakdown({ pick: { kind: "tag", tag: "sandcastles" } });
				expect(page.tags.map((t) => t.label)).toContain("#sandcastles");
				expect(page.report?.lines.map((l) => [l.name, l.amountCents])).toEqual([["Shoe stall", -640]]);
				expect(page.report?.figures).toEqual([{ label: "Total", cents: 640 }]);
				const later = await source.breakdown({
					pick: { kind: "tag", tag: "sandcastles" },
					from: parseIsoDate("2026-12-04"),
				});
				expect(later.report?.lines).toEqual([]);
			});

			it("a spending breakdown never offers a tag from another person's Private line", async () => {
				const her = await world.open("morticia");
				const added = await post(her, "Locket #moonstones", { private: true, date: "2026-12-03" });
				expect(added.ok).toBe(true);
				const admin = await world.open("gomez");
				const page = await admin.breakdown({ pick: { kind: "tag", tag: "moonstones" } });
				expect(page.notFound).toBe(true);
				expect(JSON.stringify(page)).not.toContain("moonstones");
				expect(JSON.stringify(page)).not.toContain("Locket");
				expect(
					(await her.breakdown({ pick: { kind: "tag", tag: "moonstones" } })).report?.lines,
				).toHaveLength(1);
			});

			it("another person's Private line is found as Private transaction, never by its words; its maker finds it by them", async () => {
				const her = await world.open("morticia");
				const note = unique("search secret ");
				const added = await post(her, note, { private: true });
				expect(added.ok).toBe(true);
				const id = added.ok ? added.entryId : "";
				const admin = await world.open("gomez");
				expect((await admin.findLedgerLines({ ...everything, text: note })).count).toBe(0);
				expect(
					(await admin.findLedgerLines({ ...everything, text: note.split(" ").at(-1) ?? note })).count,
				).toBe(0);
				// Where the two share one store (the real Worker) the line is there, as what the Ledger shows everyone; a store of its own
				// (the mock) has no line to show him, and either way the words are nowhere in what he reads.
				const seen = await admin.findLedgerLines({ ...everything, text: "private transaction" });
				const line = seen.days.flatMap((d) => d.lines).find((l) => l.id === id);
				if (line !== undefined) expect(line).toMatchObject({ name: "Private transaction", withheld: true });
				expect(JSON.stringify(seen)).not.toContain(note);
				expect(JSON.stringify(await admin.findLedgerLines(everything))).not.toContain(note);
				expect(flat(await her.findLedgerLines({ ...everything, text: note }))).toEqual([id]);
			});

			it("a call that fails rejects with the source's own error", async () => {
				const source = await world.failing();
				await expect(source.findLedgerLines(everything)).rejects.toBeInstanceOf(DataSourceError);
			});
		});

		describe.runIf(world.ledger === true)("Find and fix (MR-180)", () => {
			const all = { q: "", tag: "", envelope: "", direction: "any" as const, offset: 0, limit: 200 };

			it("a Member can't search, fix or undo: 403 for each, and nothing is read", async () => {
				const member = await world.open("morticia");
				const calls = [
					() => member.searchLedger(all),
					() =>
						member.bulkFixEnvelopes({
							requestId: requestId(),
							envelopeId: "",
							lines: [{ id: "entry-001", updatedAt: "v0" }],
						}),
					() => member.undoBulkFix({ requestId: requestId(), batchId: "batch-xxxx" }),
				];
				for (const attempt of calls) {
					const error: unknown = await attempt().then(
						() => undefined,
						(e: unknown) => e,
					);
					expect(error).toBeInstanceOf(DataSourceError);
					expect(error instanceof DataSourceError && error.status).toBe(403);
				}
			});

			it("the admin finds lines newest first, never another person's Private line, and pages them", async () => {
				const admin = await world.open("gomez");
				const found = await admin.searchLedger(all);
				expect(found.total).toBeGreaterThan(5);
				expect(found.rows.length).toBe(Math.min(found.total, 200));
				const days = found.rows.map((r) => r.date);
				expect([...days].sort().reverse()).toEqual(days);
				expect(found.rows.map((r) => r.name)).not.toContain("Private transaction");
				expect(found.envelopes.length).toBeGreaterThan(2);
				const page = await admin.searchLedger({ ...all, limit: 3 });
				expect(page.rows).toHaveLength(3);
				expect(page.nextOffset).toBe(3);
				const next = await admin.searchLedger({ ...all, limit: 3, offset: 3 });
				expect(next.rows.map((r) => r.id)).toEqual(found.rows.slice(3, 6).map((r) => r.id));
			});

			it("a fix puts a line in another envelope, a repeat writes once, a stale line is skipped, and Undo puts it back", async () => {
				const admin = await world.open("gomez");
				const listed = await admin.searchLedger(all);
				const row = listed.rows.find((r) => r.fix.ok && r.fix.envelopeIds.some((id) => id !== r.envelopeId));
				if (row === undefined || !row.fix.ok) throw new Error("no line to fix");
				const target = row.fix.envelopeIds.find((id) => id !== row.envelopeId) ?? "";
				const rid = requestId();
				const request = {
					requestId: rid,
					envelopeId: target,
					lines: [{ id: row.id, updatedAt: row.updatedAt }],
				};
				const done = await admin.bulkFixEnvelopes(request);
				expect(done).toMatchObject({ ok: true, fixed: 1, stale: 0, batchId: rid });
				const after = (await admin.searchLedger(all)).rows.find((r) => r.id === row.id);
				expect(after?.envelopeId).toBe(target);
				expect(after?.updatedAt).not.toBe(row.updatedAt);
				// The same press again answers the same and writes once.
				expect(await admin.bulkFixEnvelopes(request)).toEqual(done);
				// A line that changed since it was listed is skipped and counted.
				const stale = await admin.bulkFixEnvelopes({
					...request,
					requestId: requestId(),
					envelopeId: row.envelopeId,
				});
				expect(stale).toMatchObject({ ok: true, fixed: 0, stale: 1 });
				expect((await admin.searchLedger(all)).rows.find((r) => r.id === row.id)?.envelopeId).toBe(target);
				// Undo for the whole batch.
				const undone = await admin.undoBulkFix({ requestId: requestId(), batchId: rid });
				expect(undone).toMatchObject({ kind: "undone", undone: 1, refused: 0 });
				expect((await admin.searchLedger(all)).rows.find((r) => r.id === row.id)?.envelopeId).toBe(
					row.envelopeId,
				);
			});

			it("refuses an envelope that isn't there, and a batch that can't be undone, in words", async () => {
				const admin = await world.open("gomez");
				const row = (await admin.searchLedger(all)).rows.find((r) => r.fix.ok);
				const refused = await admin.bulkFixEnvelopes({
					requestId: requestId(),
					envelopeId: "no-such-envelope",
					lines: [{ id: row?.id ?? "x", updatedAt: row?.updatedAt ?? "v0" }],
				});
				expect(refused).toEqual({ ok: false, message: "That envelope isn't available. Search again." });
				expect(await admin.undoBulkFix({ requestId: requestId(), batchId: "no-such-batch" })).toEqual({
					kind: "refused",
					message: "That can't be undone any more.",
				});
			});
		});

		describe("Warning flags", () => {
			it("both roles read the flags raised now, in plain JSON the wire schema accepts, highest first, each with a plain reason", async () => {
				for (const who of ["gomez", "morticia"] as const) {
					const view = await (await world.open(who)).flagsSnapshot();
					expect(flagsViewSchema.parse(JSON.parse(JSON.stringify(view)))).toEqual(view);
					expect(view.flags.length).toBeGreaterThan(0);
					const order = { high: 0, medium: 1, low: 2 } as const;
					const ranks = view.flags.map((flag) => order[flag.severity]);
					expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
					for (const flag of view.flags) expect(flag.reason.length).toBeGreaterThan(10);
				}
			});

			it("Dismiss takes a flag off, the same press again is a repeat, and Undo brings it back", async () => {
				const source = await world.open("gomez");
				const first = (await source.flagsSnapshot()).flags.at(0);
				if (first === undefined) throw new Error("no flag to dismiss");
				const press = requestId();
				const done = await source.dismissFlag(first.id, press);
				expect(done).toEqual({ kind: "done", flagId: first.id, repeat: false });
				expect((await source.flagsSnapshot()).flags.some((flag) => flag.id === first.id)).toBe(false);
				expect(await source.dismissFlag(first.id, press)).toEqual({
					kind: "done",
					flagId: first.id,
					repeat: true,
				});
				const back = await source.undoDismissFlag(first.id, requestId());
				expect(back).toEqual({ kind: "done", flagId: first.id, repeat: false });
				expect((await source.flagsSnapshot()).flags.some((flag) => flag.id === first.id)).toBe(true);
			});

			it("Remind me in a week hides the flag with a last day, and Undo brings it back (the newest answer wins)", async () => {
				const source = await world.open("gomez");
				const view = await source.flagsSnapshot();
				const first = view.flags.at(0);
				if (first === undefined) throw new Error("no flag to remind");
				const { hiddenThrough } = remindInAWeek(view.today);
				const done = await source.dismissFlag(first.id, requestId(), hiddenThrough);
				expect(done).toEqual({ kind: "done", flagId: first.id, repeat: false });
				expect((await source.flagsSnapshot()).flags.some((flag) => flag.id === first.id)).toBe(false);
				// An Undo shows it again, and a plain dismissal after that hides it for good once more.
				await source.undoDismissFlag(first.id, requestId());
				expect((await source.flagsSnapshot()).flags.some((flag) => flag.id === first.id)).toBe(true);
				await source.dismissFlag(first.id, requestId());
				expect((await source.flagsSnapshot()).flags.some((flag) => flag.id === first.id)).toBe(false);
				await source.undoDismissFlag(first.id, requestId());
			});

			it("a last day that is not after today, or is more than a year out, is refused with words and writes nothing", async () => {
				const source = await world.open("gomez");
				const view = await source.flagsSnapshot();
				const first = view.flags.at(0);
				if (first === undefined) throw new Error("no flag");
				for (const bad of [addDays(view.today, 0), addDays(view.today, -1), addDays(view.today, 366)]) {
					const error: unknown = await source.dismissFlag(first.id, requestId(), bad).then(
						() => undefined,
						(e: unknown) => e,
					);
					expect(error, bad).toBeInstanceOf(DataSourceError);
				}
				expect((await source.flagsSnapshot()).flags.some((flag) => flag.id === first.id)).toBe(true);
				// A year out exactly is allowed.
				const edge = await source.dismissFlag(first.id, requestId(), addDays(view.today, 365));
				expect(edge.kind).toBe("done");
				await source.undoDismissFlag(first.id, requestId());
			});

			it("an id nothing raises is an answer, not an error, and writes nothing", async () => {
				const source = await world.open("morticia");
				const before = await source.flagsSnapshot();
				const answer = await source.dismissFlag("flag-big-charge-zzzzzzzzzzz", requestId());
				expect(answer.kind).toBe("unknown");
				expect((await source.undoDismissFlag("flag-big-charge-zzzzzzzzzzz", requestId())).kind).toBe(
					"unknown",
				);
				const after = await source.flagsSnapshot();
				expect(after.flags).toEqual(before.flags);
				expect(after.dismissedCount).toBe(before.dismissedCount);
			});

			it("a request id used for another press is a refusal with words", async () => {
				const source = await world.open("gomez");
				const first = (await source.flagsSnapshot()).flags.at(0);
				if (first === undefined) throw new Error("no flag");
				const press = requestId();
				await source.dismissFlag(first.id, press);
				const error: unknown = await source.undoDismissFlag(first.id, press).then(
					() => undefined,
					(e: unknown) => e,
				);
				expect(error).toBeInstanceOf(DataSourceError);
				await source.undoDismissFlag(first.id, requestId());
			});
		});

		describe("Ask the admin to update a price that went up (MR-282)", () => {
			it("the admin has no ask: it is refused with a 403 and nothing is written", async () => {
				const admin = await world.open("gomez");
				const error: unknown = await admin
					.askAdminToUpdateFlag("flag-price-up-zzzzzzzzzzz", requestId())
					.then(
						() => undefined,
						(e: unknown) => e,
					);
				expect(error).toBeInstanceOf(DataSourceError);
				expect(error instanceof DataSourceError ? error.status : undefined).toBe(403);
			});

			it("a flag nothing raises is unknown with words, for a Member, and writes nothing", async () => {
				const member = await world.open("morticia");
				const answer = await member.askAdminToUpdateFlag("flag-price-up-zzzzzzzzzzz", requestId());
				expect(flagWriteAnswerSchema.parse(JSON.parse(JSON.stringify(answer)))).toEqual({
					kind: "unknown",
					message: FLAG_UNKNOWN_WORDS,
				});
				const view = await member.flagsSnapshot();
				expect(view.flags.some((f) => f.asked !== undefined)).toBe(false);
			});

			it("a flag of another kind cannot be asked about", async () => {
				const member = await world.open("morticia");
				const other = (await member.flagsSnapshot()).flags.find((f) => f.rule !== "price-up");
				if (other === undefined) return;
				expect((await member.askAdminToUpdateFlag(other.id, requestId())).kind).toBe("unknown");
				expect((await member.flagsSnapshot()).flags.find((f) => f.id === other.id)?.asked).toBeUndefined();
			});

			it("a Member asks once: the flag then says who asked, the same press again is a repeat, and a new press writes nothing new", async () => {
				const member = await world.open("morticia");
				const price = (await member.flagsSnapshot()).flags.find((f) => f.rule === "price-up");
				if (price === undefined) return;
				const press = requestId();
				const done = await member.askAdminToUpdateFlag(price.id, press);
				expect(flagWriteAnswerSchema.parse(JSON.parse(JSON.stringify(done)))).toEqual({
					kind: "done",
					flagId: price.id,
					repeat: false,
				});
				expect(await member.askAdminToUpdateFlag(price.id, press)).toMatchObject({
					kind: "done",
					repeat: true,
				});
				expect(await member.askAdminToUpdateFlag(price.id, requestId())).toMatchObject({
					kind: "done",
					repeat: true,
				});
				const after = (await member.flagsSnapshot()).flags.find((f) => f.id === price.id);
				expect(after?.asked).toEqual({ byName: "Morticia", byYou: true });
				expect(flagsViewSchema.parse(JSON.parse(JSON.stringify(await member.flagsSnapshot())))).toBeDefined();
				// The ask answers nothing: the flag is still raised, with its usual answers.
				expect(after).toBeDefined();
			});
		});

		describe.runIf(world.ledger === true)(
			"Look at this later: a mark on a Ledger line (MR-248 to MR-250)",
			() => {
				/** A fresh line to mark, written by the signed-in person (so the test needs no id that only one source has). */
				async function newLine(source: DataSource, name: string): Promise<string> {
					const note = unique(`${name} `);
					const request: LedgerAddRequest = {
						direction: "out",
						amountText: "6.40",
						note,
						date: "2026-12-02",
						private: false,
					};
					const added = await source.addTransaction({ ...request, requestId: requestId() });
					if (!added.ok) throw new Error("the line was not added");
					return added.entryId;
				}

				it("either person marks a line: the flag shows for both, the view lists the line, and taking the mark off removes both", async () => {
					const gomez = await world.open("gomez");
					const entryId = await newLine(gomez, "marked");
					const done = await gomez.markEntryForLater(entryId, true, requestId());
					expect(flagMarkAnswerSchema.parse(JSON.parse(JSON.stringify(done)))).toEqual({
						kind: "done",
						entryId,
						marked: true,
						repeat: false,
					});
					// Where both people read one store the other person sees it too (a mock source has a store of its own).
					for (const who of world.shared === true ? (["gomez", "morticia"] as const) : (["gomez"] as const)) {
						const view = await (who === "gomez" ? gomez : await world.open(who)).flagsSnapshot();
						expect(flagsViewSchema.parse(JSON.parse(JSON.stringify(view)))).toEqual(view);
						expect(view.markedEntryIds).toContain(entryId);
						const flag = view.flags.find((f) => f.subject.entryIds.includes(entryId));
						expect(flag).toMatchObject({
							rule: "look-later",
							severity: "medium",
							title: "Marked to look at later",
							chip: "Flag: look at this later",
						});
						expect(flag?.reason).toMatch(/^Gomez marked .+ to look at later\.$/);
					}
					const offBy = world.shared === true ? await world.open("morticia") : gomez;
					const off = await offBy.markEntryForLater(entryId, false, requestId());
					expect(off).toEqual({ kind: "done", entryId, marked: false, repeat: false });
					const after = await gomez.flagsSnapshot();
					expect(after.markedEntryIds).not.toContain(entryId);
					expect(after.flags.some((f) => f.subject.entryIds.includes(entryId))).toBe(false);
				});

				it("the line itself is not changed by a mark or by taking it off", async () => {
					const source = await world.open("gomez");
					const entryId = await newLine(source, "unchanged");
					const find = async () =>
						(await source.ledgerSnapshot()).ledger.entries.find((entry) => entry.id === entryId);
					const before = await find();
					expect(before).toBeDefined();
					await source.markEntryForLater(entryId, true, requestId());
					await source.markEntryForLater(entryId, false, requestId());
					expect(await find()).toEqual(before);
				});

				it("the same press again is a repeat, a line already that way writes nothing, and a used request id for another press is refused", async () => {
					const source = await world.open("gomez");
					const entryId = await newLine(source, "repeat");
					const press = requestId();
					await source.markEntryForLater(entryId, true, press);
					expect(await source.markEntryForLater(entryId, true, press)).toEqual({
						kind: "done",
						entryId,
						marked: true,
						repeat: true,
					});
					// Already marked: another press to mark it is a repeat too, and the flag keeps its id (so an answer to it holds).
					const flag = (await source.flagsSnapshot()).flags.find((f) => f.subject.entryIds.includes(entryId));
					expect(await source.markEntryForLater(entryId, true, requestId())).toMatchObject({ repeat: true });
					const same = (await source.flagsSnapshot()).flags.find((f) => f.subject.entryIds.includes(entryId));
					expect(same?.id).toBe(flag?.id);
					const error: unknown = await source.markEntryForLater(entryId, false, press).then(
						() => undefined,
						(e: unknown) => e,
					);
					expect(error).toBeInstanceOf(DataSourceError);
					await source.markEntryForLater(entryId, false, requestId());
				});

				it("a mark's flag can be answered It's fine (the mark stays) and brought back with Undo", async () => {
					const source = await world.open("morticia");
					const entryId = await newLine(source, "answered");
					await source.markEntryForLater(entryId, true, requestId());
					const flag = (await source.flagsSnapshot()).flags.find((f) => f.subject.entryIds.includes(entryId));
					if (flag === undefined) throw new Error("no flag");
					expect(await source.dismissFlag(flag.id, requestId())).toMatchObject({ kind: "done" });
					const hidden = await source.flagsSnapshot();
					expect(hidden.flags.some((f) => f.id === flag.id)).toBe(false);
					expect(hidden.markedEntryIds).toContain(entryId);
					await source.undoDismissFlag(flag.id, requestId());
					expect((await source.flagsSnapshot()).flags.some((f) => f.id === flag.id)).toBe(true);
					await source.markEntryForLater(entryId, false, requestId());
				});

				it("a new mark is refused with words once the most at once (90) are on, and taking one off makes room again", async () => {
					const source = await world.open("gomez");
					const made: string[] = [];
					try {
						let refused: string | undefined;
						// Marks left by other tests count too, so mark until the answer is a refusal (never more than 91 new lines are needed).
						for (let i = 0; i < 95 && refused === undefined; i += 1) {
							const entryId = await newLine(source, "capped");
							made.push(entryId);
							const answer = await source.markEntryForLater(entryId, true, requestId());
							if (answer.kind === "unknown") refused = answer.message;
						}
						expect(refused).toBe("That's the most marks at once (90). Take one off first.");
						const last = made.at(-1) ?? "";
						expect((await source.flagsSnapshot()).markedEntryIds).not.toContain(last);
						const first = made.at(0) ?? "";
						expect(await source.markEntryForLater(first, false, requestId())).toMatchObject({
							kind: "done",
							repeat: false,
						});
						expect(await source.markEntryForLater(last, true, requestId())).toMatchObject({
							kind: "done",
							repeat: false,
						});
					} finally {
						for (const id of made) await source.markEntryForLater(id, false, requestId());
					}
					// About 190 requests to a local Worker: on a busy runner that is more than the 5 s default.
				}, 60_000);

				it("a line that is not on the Ledger is an answer with words, not an error, and nothing is written", async () => {
					const source = await world.open("gomez");
					const before = await source.flagsSnapshot();
					const answer = await source.markEntryForLater("no-such-line-anywhere", true, requestId());
					expect(answer.kind).toBe("unknown");
					if (answer.kind === "unknown") expect(answer.message.length).toBeGreaterThan(10);
					const after = await source.flagsSnapshot();
					expect(after.markedEntryIds).toEqual(before.markedEntryIds);
					expect(after.flags).toEqual(before.flags);
				});
			},
		);

		describe("the Savings plans page: both people read and write, a private plan stays its maker's", () => {
			const fields = (name: string, over: Partial<PlanFields> = {}): PlanFields => ({
				name,
				costCents: 123_400,
				savedCents: 5_600,
				targetDate: null,
				planCents: 20_000,
				period: "paycheck",
				holder: "checking",
				private: false,
				note: "",
				...over,
			});
			const make = async (who: Person, name: string, over: Partial<PlanFields> = {}): Promise<string> => {
				const source = await world.open(who);
				const made = await source.writePlan(requestId(), { kind: "create", plan: fields(name, over) });
				expect(made.result).toBe("saved");
				return made.result === "saved" ? made.planId : "";
			};

			it.runIf(world.shared === true)(
				"a shared plan is made by one person and read in full by the other",
				async () => {
					const name = unique("Contract kiln ");
					const id = await make("morticia", name);
					const theirs = (await (await world.open("gomez")).plansSnapshot()).plans.find((p) => p.id === id);
					expect(theirs).toMatchObject({
						name,
						costCents: 123_400,
						openingCents: 5_600,
						private: false,
						ownerId: "morticia",
					});
					const mine = (await (await world.open("morticia")).plansSnapshot()).plans.find((p) => p.id === id);
					expect(mine?.name).toBe(name);
				},
			);

			it.runIf(world.shared === true)(
				"either person can change, close and reopen a shared plan, and set money aside for it",
				async () => {
					const id = await make("morticia", unique("Contract loom "));
					const admin = await world.open("gomez");
					const edited = await admin.writePlan(requestId(), {
						kind: "edit",
						planId: id,
						changes: { note: "from Gomez" },
					});
					expect(edited.result).toBe("saved");
					const saved = await admin.writePlan(requestId(), {
						kind: "deposit",
						planId: id,
						cents: 7_000,
						day: parseIsoDate("2026-12-03"),
						note: "",
					});
					expect(saved.result).toBe("saved");
					const find = async () => (await admin.plansSnapshot()).plans.find((p) => p.id === id);
					expect(await find()).toMatchObject({
						note: "from Gomez",
						deposits: [{ cents: 7_000, by: "gomez" }],
					});
					expect((await admin.writePlan(requestId(), { kind: "close", planId: id })).result).toBe("saved");
					expect((await find())?.closedOn).not.toBeNull();
					expect((await admin.writePlan(requestId(), { kind: "reopen", planId: id })).result).toBe("saved");
					expect((await find())?.closedOn).toBeNull();
				},
			);

			it.runIf(world.shared === true)(
				"a private plan is the other person's amount and nothing else, and asking for it by id is the same as a plan that was never there",
				async () => {
					const name = unique("Contract secret ");
					const id = await make("morticia", name, {
						private: true,
						note: "hush hush",
						savedCents: 4_321,
						costCents: 98_765,
					});
					const admin = await world.open("gomez");
					const snapshot = await admin.plansSnapshot();
					expect(snapshot.plans.find((p) => p.id === id)).toBeUndefined();
					expect(snapshot.hidden).toContainEqual({ savedCents: 4_321 });
					const text = JSON.stringify(snapshot);
					for (const word of [name, "hush hush", id, "98765"]) expect(text, word).not.toContain(word);
					const asked = await admin.writePlan(requestId(), {
						kind: "edit",
						planId: id,
						changes: { name: "Mine now" },
					});
					const never = await admin.writePlan(requestId(), {
						kind: "edit",
						planId: "plan-never-was",
						changes: { name: "Mine now" },
					});
					expect(asked).toEqual({ result: "gone", message: PLAN_GONE_WORDS });
					expect(never).toEqual(asked);
					const owner = (await (await world.open("morticia")).plansSnapshot()).plans.find((p) => p.id === id);
					expect(owner).toMatchObject({ name, note: "hush hush", private: true });
				},
			);

			it("a plan kept in savings can't be private, and a bad form is refused with words for its field", async () => {
				const source = await world.open("morticia");
				const savings = await source.writePlan(requestId(), {
					kind: "create",
					plan: fields("Savings plan", { holder: "savings", private: true }),
				});
				expect(savings).toMatchObject({ result: "refused", first: "private" });
				const blank = await source.writePlan(requestId(), { kind: "create", plan: fields("   ") });
				expect(blank).toMatchObject({ result: "refused", first: "name" });
				expect(blank.result === "refused" && blank.errors.name).toBeTruthy();
			});

			it("the same press twice writes one plan; the same request id for something else is a 409", async () => {
				const source = await world.open("morticia");
				const name = unique("Contract twice ");
				const id = requestId();
				const first = await source.writePlan(id, { kind: "create", plan: fields(name) });
				const again = await source.writePlan(id, { kind: "create", plan: fields(name) });
				expect(again.result).toBe("saved");
				expect(again.result === "saved" && again.planId).toBe(first.result === "saved" ? first.planId : "x");
				const listed = (await source.plansSnapshot()).plans.filter((p) => p.name === name);
				expect(listed).toHaveLength(1);
				const other = await source.writePlan(id, { kind: "create", plan: fields("Something else") }).then(
					() => undefined,
					(e: unknown) => e,
				);
				expect(other).toBeInstanceOf(DataSourceError);
				expect(other instanceof DataSourceError && other.status).toBe(409);
			});

			it("what the household can carry comes with the snapshot, in whole cents", async () => {
				const { planning, today } = await (await world.open("morticia")).plansSnapshot();
				expect(today).toBe("2026-12-03");
				expect(Number.isInteger(planning.headroom.paycheckCents)).toBe(true);
				expect(planning.headroom.paycheckCents).toBeGreaterThanOrEqual(0);
				expect(planning.paydays.length).toBeGreaterThan(3);
			});
		});

		describe("the Retirement page: everyone reads the household's figures, only the admin writes (MR-550)", () => {
			const account = {
				name: "Contract IRA",
				kind: "ira" as const,
				ownMonthlyCents: 5_000,
				employerMonthlyCents: 0,
				last4: "4321",
			};

			it("both people read the same accounts, and only the admin can edit or see a last 4", async () => {
				const admin = retirementResponseSchema.parse(await (await world.open("gomez")).retirement());
				const member = retirementResponseSchema.parse(await (await world.open("morticia")).retirement());
				expect(admin.canEdit).toBe(true);
				expect(member.canEdit).toBe(false);
				expect(member.snapshot.accounts.map((a) => a.id)).toEqual(admin.snapshot.accounts.map((a) => a.id));
				expect(admin.snapshot.accounts.some((a) => a.last4 !== undefined)).toBe(true);
				expect(member.snapshot.accounts.every((a) => a.last4 === undefined)).toBe(true);
				expect(admin.snapshot.people.map((p) => p.id).sort()).toEqual(["gomez", "morticia"]);
			});

			it("adds an account once however often the press is sent, then changes, balances and removes it", async () => {
				const source = await world.open("gomez");
				const press = requestId();
				const body = {
					requestId: press,
					personId: "morticia",
					account,
					balance: { cents: 250_000, asOf: parseIsoDate("2026-12-01") },
				};
				expect((await source.addRetirementAccount(body)).result).toBe("saved");
				expect((await source.addRetirementAccount(body)).result).toBe("saved");
				await expect(
					// The fingerprint covers ids, kinds and days, never a name or a figure (the audit line is content-free).
					source.addRetirementAccount({ ...body, account: { ...account, kind: "workplace" } }),
				).rejects.toBeInstanceOf(DataSourceError);
				const read = await source.retirement();
				const mine = read.snapshot.accounts.filter((a) => a.name === "Contract IRA");
				expect(mine).toHaveLength(1);
				const id = mine[0]?.id ?? "";
				const basis = read.meta.accounts[id] ?? "";
				expect(
					(await source.editRetirementAccount(id, { requestId: requestId(), basis: "old", account })).result,
				).toBe("stale");
				expect(
					(
						await source.saveRetirementBalance(id, {
							requestId: requestId(),
							cents: 300_000,
							asOf: parseIsoDate("2026-12-03"),
						})
					).result,
				).toBe("saved");
				const after = await source.retirement();
				expect(after.snapshot.accounts.find((a) => a.id === id)?.balance).toEqual({
					asOf: "2026-12-03",
					cents: 300_000,
					source: "manual",
				});
				expect((await source.removeRetirementAccount(id, { requestId: requestId(), basis })).result).toBe(
					"saved",
				);
				expect((await source.retirement()).snapshot.accounts.some((a) => a.id === id)).toBe(false);
			});

			it("refuses bad figures with a field, and a member's write altogether", async () => {
				const admin = await world.open("gomez");
				const estimate = {
					requestId: requestId(),
					personId: "morticia",
					basis: (await admin.retirement()).meta.estimates["morticia"] ?? "",
					at62Cents: 200_000,
					at67Cents: 100_000,
					at70Cents: 300_000,
				};
				expect(await admin.saveRetirementEstimate(estimate)).toMatchObject({
					result: "refused",
					first: "at67",
				});
				const member = await world.open("morticia");
				await expect(
					member.addRetirementAccount({ requestId: requestId(), personId: "morticia", account }),
				).rejects.toMatchObject({ status: 403 });
			});

			it("saves a birth month, an estimate and the assumptions from a current page", async () => {
				const source = await world.open("gomez");
				const read = await source.retirement();
				expect(
					(
						await source.saveRetirementProfile("morticia", {
							requestId: requestId(),
							basis: read.meta.people["morticia"] ?? "",
							birthMonth: "1981-11",
							targetAge: 66,
						})
					).result,
				).toBe("saved");
				expect(
					(
						await source.saveRetirementEstimate({
							requestId: requestId(),
							personId: "morticia",
							basis: read.meta.estimates["morticia"] ?? "",
							at62Cents: 1,
							at67Cents: 2,
							at70Cents: 3,
						})
					).result,
				).toBe("saved");
				expect(
					(
						await source.saveRetirementAssumptions({
							requestId: requestId(),
							basis: read.meta.assumptions,
							growthBp: 450,
							spreadBp: 150,
							withdrawalBp: 400,
							ssLowPercent: 78,
						})
					).result,
				).toBe("saved");
				const after = await source.retirement();
				expect(after.snapshot.people.find((p) => p.id === "morticia")).toMatchObject({
					birthMonth: "1981-11",
					targetAge: 66,
				});
				expect(after.snapshot.estimates.find((e) => e.personId === "morticia")?.at70Cents).toBe(3);
				expect(after.snapshot.assumptions.growthBp).toBe(450);
			});
		});

		describe("the Debts page: everyone reads the household's list, only the admin writes", () => {
			const input = (name: string, over: Partial<DebtInput> = {}): DebtInput => ({
				name,
				kind: "revolving",
				balanceCents: 120_000,
				aprBp: 1999,
				minimumCents: 4_000,
				...over,
			});
			const findDebt = async (source: DataSource, id: string) => {
				const response = await source.debts(0);
				const row = [...response.page.active, ...response.page.paidOff].find((r) => r.id === id);
				return { response, row };
			};
			const add = async (
				source: DataSource,
				name: string,
				over: Partial<DebtInput> = {},
			): Promise<string> => {
				const made = await source.addDebt({ requestId: requestId(), debt: input(name, over) });
				expect(made.result).toBe("saved");
				return made.result === "saved" ? made.debtId : "";
			};

			it("both people read the same debts with the wire schema's shape, and only the admin's page can edit", async () => {
				const admin = debtsResponseSchema.parse(await (await world.open("gomez")).debts(0));
				const member = debtsResponseSchema.parse(await (await world.open("morticia")).debts(0));
				expect(admin.page.canEdit).toBe(true);
				expect(member.page.canEdit).toBe(false);
				expect(member.page.active.map((r) => r.id)).toEqual(admin.page.active.map((r) => r.id));
				expect(Object.keys(admin.meta).sort()).toEqual(admin.snapshot.debts.map((d) => d.id).sort());
				expect(admin.snapshot.extraCents).toBe(0);
			});

			it("the extra money a month goes into the plan, and a bigger amount never pays off later", async () => {
				const source = await world.open("morticia");
				const plain = await source.debts(0);
				const more = await source.debts(50_000);
				expect(more.snapshot.extraCents).toBe(50_000);
				const months = (r: typeof plain): number => r.page.payoff?.plan.months ?? 0;
				expect(months(more)).toBeLessThanOrEqual(months(plain));
			});

			it("a debt the admin adds is on the list for both, with its basis, and a bad form is refused in core's words and writes nothing", async () => {
				const source = await world.open("gomez");
				const before = (await source.debts(0)).page.active.length;
				const refused = await source.addDebt({ requestId: requestId(), debt: input("   ") });
				expect(refused).toMatchObject({ result: "refused", first: "name" });
				expect(refused.result === "refused" && refused.errors.name).toBeTruthy();
				expect((await source.debts(0)).page.active).toHaveLength(before);
				const name = unique("Contract Card ");
				const id = await add(source, name);
				const { response, row } = await findDebt(source, id);
				expect(row?.name).toBe(name);
				expect(response.meta[id]?.basis).toBeTruthy();
				if (world.shared === true) {
					const theirs = await findDebt(await world.open("morticia"), id);
					expect(theirs.row?.name).toBe(name);
				}
			});

			it("the same press twice writes once, and the same request id for something else is a 409", async () => {
				const source = await world.open("gomez");
				const request = requestId();
				const debt = input(unique("Contract Twice "));
				const first = await source.addDebt({ requestId: request, debt });
				const repeat = await source.addDebt({ requestId: request, debt });
				expect(first.result).toBe("saved");
				expect(repeat).toEqual(first);
				const copies = (await source.debts(0)).page.active.filter((r) => r.name === debt.name);
				expect(copies).toHaveLength(1);
				const other = await source
					.addDebt({ requestId: request, debt: input(unique("Contract Other ")) })
					.then(
						() => undefined,
						(e: unknown) => e,
					);
				expect(other).toBeInstanceOf(DataSourceError);
				expect(other instanceof DataSourceError && other.status).toBe(409);
			});

			it("a change needs the debt's basis: a change with a basis that isn't the debt's is stale and writes nothing", async () => {
				const source = await world.open("gomez");
				const id = await add(source, unique("Contract Change "));
				const basis = (await source.debts(0)).meta[id]?.basis ?? "";
				const changed = await source.editDebt(id, {
					requestId: requestId(),
					basis,
					debt: input("Contract Renamed", { balanceCents: 100_000 }),
				});
				expect(changed).toMatchObject({ result: "saved", debtId: id });
				// The Worker's basis is the row's change time and the contract's clock stands still, so the old basis is stood in for by one
				// that was never the debt's: either way the debt is not what this press read.
				const stale = await source.editDebt(id, {
					requestId: requestId(),
					basis: `${basis}-old`,
					debt: input("Contract Lost", { balanceCents: 1 }),
				});
				expect(stale.result).toBe("stale");
				const { row } = await findDebt(source, id);
				expect(row?.name).toBe("Contract Renamed");
			});

			it("a debt that isn't there is gone", async () => {
				const source = await world.open("gomez");
				const result = await source.editDebt("debt-never-there", {
					requestId: requestId(),
					basis: "none",
					debt: input("Nothing"),
				});
				expect(result.result).toBe("gone");
				const paid = await source.markDebtPaidOff("debt-never-there", {
					requestId: requestId(),
					basis: "none",
				});
				expect(paid.result).toBe("gone");
			});

			it("marking a debt paid off keeps its row with a balance of $0.00, and a paid-off debt can't be changed", async () => {
				const source = await world.open("gomez");
				const id = await add(source, unique("Contract Paid "));
				const basis = (await source.debts(0)).meta[id]?.basis ?? "";
				const paid = await source.markDebtPaidOff(id, { requestId: requestId(), basis });
				expect(paid).toMatchObject({ result: "saved", debtId: id });
				const after = await source.debts(0);
				const row = after.page.paidOff.find((r) => r.id === id);
				expect(row?.status).toBe("paid_off");
				expect(after.page.active.find((r) => r.id === id)).toBeUndefined();
				expect(after.snapshot.debts.find((d) => d.id === id)).toMatchObject({
					balanceCents: 0,
					status: "paid_off",
				});
				const again = await source.editDebt(id, {
					requestId: requestId(),
					basis: after.meta[id]?.basis ?? "",
					debt: input("Contract Late"),
				});
				expect(again.result).toBe("refused");
			});

			it("a Member can't add, change or pay off a debt: a 403, and nothing changes", async () => {
				const admin = await world.open("gomez");
				const id = await add(admin, unique("Contract Guard "));
				const before = await admin.debts(0);
				const basis = before.meta[id]?.basis ?? "";
				const member = await world.open("morticia");
				const writes = [
					() => member.addDebt({ requestId: requestId(), debt: input("Contract Sneaky") }),
					() => member.editDebt(id, { requestId: requestId(), basis, debt: input("Contract Sneaky") }),
					() => member.markDebtPaidOff(id, { requestId: requestId(), basis }),
				];
				for (const write of writes) {
					const error = await write().then(
						() => undefined,
						(e: unknown) => e,
					);
					expect(error).toBeInstanceOf(DataSourceError);
					expect(error instanceof DataSourceError && error.status).toBe(403);
				}
				expect((await admin.debts(0)).page.active.map((r) => r.id)).toEqual(
					before.page.active.map((r) => r.id),
				);
			});
		});

		describe("the Debts page: a debt's tag (MR-484 to MR-487)", () => {
			const input = (name: string, over: Partial<DebtInput> = {}): DebtInput => ({
				name,
				kind: "revolving",
				balanceCents: 120_000,
				aprBp: 1999,
				minimumCents: 4_000,
				...over,
			});
			// Each press needs its own word: a tag is never handed on, even by a debt that is paid off.
			let words = 0;
			const word = (): string => {
				words += 1;
				return `contracttag${"abcdefghijklmnopqrstuvwxyz".charAt(words % 26)}${"abcdefghijklmnopqrstuvwxyz".charAt(Math.floor(words / 26) % 26)}${unique("x").replace(/[^a-z]/g, "")}`.slice(
					0,
					28,
				);
			};
			const refusedTag = async (source: DataSource, tag: string, over: Partial<DebtInput> = {}) => {
				const result = await source.addDebt({
					requestId: `contract-tag-${unique("r")}`,
					debt: input(unique("Contract Tag Refused "), { tag, ...over }),
				});
				expect(result).toMatchObject({ result: "refused", first: "tag" });
				return result.result === "refused" ? result.errors.tag : undefined;
			};

			it("a debt with a tag is read by both people with the tag and the balance line, and a blank tag is none", async () => {
				const admin = await world.open("gomez");
				const tag = word();
				const made = await admin.addDebt({
					requestId: `contract-tag-${unique("a")}`,
					debt: input(unique("Contract Tagged "), { tag: ` #${tag.toUpperCase()} ` }),
				});
				expect(made.result).toBe("saved");
				const id = made.result === "saved" ? made.debtId : "";
				for (const source of world.shared === true ? [admin, await world.open("morticia")] : [admin]) {
					const read = await source.debts(0);
					expect(read.snapshot.debts.find((d) => d.id === id)?.tag).toBe(tag);
					expect(read.page.active.find((r) => r.id === id)).toMatchObject({
						tagText: `#${tag}`,
						balanceText: "$1,200.00",
					});
					expect(read.page.active.find((r) => r.id === id)?.asOfText).toMatch(/ plus tagged Ledger lines$/);
				}
				const plain = await admin.addDebt({
					requestId: `contract-tag-${unique("b")}`,
					debt: input(unique("Contract Untagged "), { tag: "  " }),
				});
				const plainId = plain.result === "saved" ? plain.debtId : "";
				expect((await admin.debts(0)).snapshot.debts.find((d) => d.id === plainId)).not.toHaveProperty("tag");
			});

			it("a word that already means something is refused in plain words, and so is a word a note can't read", async () => {
				const admin = await world.open("gomez");
				expect(await refusedTag(admin, "groceries")).toBe(
					"#groceries is already an envelope's tag, and that meaning stays. Pick another word.",
				);
				expect(await refusedTag(admin, "card2")).toContain("lowercase letters and hyphens");
			});

			it("another debt's tag is refused, a debt keeps its own, and a tag list word is free", async () => {
				const admin = await world.open("gomez");
				const tag = word();
				const made = await admin.addDebt({
					requestId: `contract-tag-${unique("c")}`,
					debt: input(unique("Contract Holder "), { tag }),
				});
				const id = made.result === "saved" ? made.debtId : "";
				expect(await refusedTag(admin, tag.toUpperCase())).toBe(
					`Another debt already uses #${tag}. Pick another word.`,
				);
				const basis = (await admin.debts(0)).meta[id]?.basis ?? "";
				const again = await admin.editDebt(id, {
					requestId: `contract-tag-${unique("d")}`,
					basis,
					debt: input(unique("Contract Holder "), { tag }),
				});
				expect(again).toMatchObject({ result: "saved", debtId: id });
				const listed = await admin.addDebt({
					requestId: `contract-tag-${unique("l")}`,
					debt: input(unique("Contract Listed "), { tag: "gift" }),
				});
				expect(listed.result).toBe("saved");
				// The word is the debt's now, so the pickers stop offering it as a list tag.
				expect((await admin.definedTags()).tags.map((t) => t.name)).not.toContain("gift");
			});

			it("a Member can't give a debt a tag: a 403", async () => {
				const member = await world.open("morticia");
				const error = await member
					.addDebt({
						requestId: `contract-tag-${unique("m")}`,
						debt: input(unique("Contract Sneaky "), { tag: word() }),
					})
					.then(
						() => undefined,
						(e: unknown) => e,
					);
				expect(error).toBeInstanceOf(DataSourceError);
				expect(error instanceof DataSourceError && error.status).toBe(403);
			});
		});

		describe("the Debts page: the debt management plan (MR-480 to MR-483)", () => {
			it("a plan is set up, a debt enrolled, the plan read by both, a second plan refused, and it ends only once the debt is paid off", async () => {
				const admin = await world.open("gomez");
				const member = await world.open("morticia");
				const name = unique("Contract Plan ");
				const requestId = `contract-plan-${unique("r")}`;
				const made = await admin.addDebtPlan({ requestId, name });
				expect(made.result).toBe("saved");
				const planId = made.result === "saved" ? made.planId : "";
				// The same request id again is the same answer, not a second plan.
				expect(await admin.addDebtPlan({ requestId, name })).toEqual(made);
				const second = await admin.addDebtPlan({
					requestId: `contract-plan-${unique("s")}`,
					name: "Another plan",
				});
				expect(second.result).toBe("refused");
				const blank = await admin.addDebtPlan({ requestId: `contract-plan-${unique("b")}`, name: "   " });
				expect(blank).toMatchObject({ result: "refused", first: "name" });

				const added = await admin.addDebt({
					requestId: `contract-plan-${unique("d")}`,
					planId,
					debt: {
						name: unique("Contract In Plan "),
						kind: "revolving",
						balanceCents: 90_000,
						aprBp: 0,
						minimumCents: 4_000,
						inPlan: true,
					},
				});
				expect(added.result).toBe("saved");
				const debtId = added.result === "saved" ? added.debtId : "";
				for (const source of world.shared === true ? [admin, member] : [admin]) {
					const read = await source.debts(0);
					expect(read.page.plan).toMatchObject({ id: planId, name, paymentCents: 4_000 });
					expect(read.snapshot.debts.find((d) => d.id === debtId)?.planId).toBe(planId);
				}
				const adminRead = await admin.debts(0);
				if (world.shared === true) expect((await member.debts(0)).page.plan?.id).toBe(planId);

				const basis = adminRead.planMeta?.basis ?? "";
				const renamed = await admin.editDebtPlan(planId, {
					requestId: `contract-plan-${unique("e")}`,
					basis,
					name: `${name} renamed`,
				});
				expect(renamed.result).toBe("saved");
				const stale = await admin.editDebtPlan(planId, {
					requestId: `contract-plan-${unique("e")}`,
					basis: "never-the-plans",
					name: "Lost",
				});
				expect(stale.result).toBe("stale");

				const refusedEnd = await admin.endDebtPlan(planId, {
					requestId: `contract-plan-${unique("x")}`,
					basis: (await admin.debts(0)).planMeta?.basis ?? "",
				});
				expect(refusedEnd.result).toBe("refused");

				const debtBasis = (await admin.debts(0)).meta[debtId]?.basis ?? "";
				expect(
					(
						await admin.markDebtPaidOff(debtId, {
							requestId: `contract-plan-${unique("p")}`,
							basis: debtBasis,
						})
					).result,
				).toBe("saved");
				const ended = await admin.endDebtPlan(planId, {
					requestId: `contract-plan-${unique("y")}`,
					basis: (await admin.debts(0)).planMeta?.basis ?? "",
				});
				expect(ended.result).toBe("saved");
				expect((await admin.debts(0)).page.plan).toBeNull();
			});

			it("a Member can't set up, change or end a plan: a 403", async () => {
				const member = await world.open("morticia");
				const writes = [
					() => member.addDebtPlan({ requestId: `contract-plan-${unique("m")}`, name: "Sneaky" }),
					() =>
						member.editDebtPlan("debt-plan-none", {
							requestId: `contract-plan-${unique("m")}`,
							basis: "x",
							name: "S",
						}),
					() =>
						member.endDebtPlan("debt-plan-none", { requestId: `contract-plan-${unique("m")}`, basis: "x" }),
				];
				for (const write of writes) {
					const error = await write().then(
						() => undefined,
						(e: unknown) => e,
					);
					expect(error).toBeInstanceOf(DataSourceError);
					expect(error instanceof DataSourceError && error.status).toBe(403);
				}
			});
		});

		describe("the Taxes page: everyone reads the checklist and the result, only the admin gets the numbers and writes", () => {
			const form = (label: string, over: Record<string, unknown> = {}) => ({
				formKind: "nest-529" as const,
				label,
				holder: "household",
				whereItLives: "Filen, Contract folder",
				...over,
			});
			const nest = (cents = 123_400) => ({
				kind: "nest-529" as const,
				accountOwnerLabel: "Contract Owner",
				amountCents: cents,
			});
			// A Social Security shape, built from parts so no such run of digits sits in the source.
			const ssnParts = ["123", "45", "6789"] as const;
			const read2025 = (source: DataSource) => source.taxes(2025);
			const add = async (source: DataSource, label: string, over: Record<string, unknown> = {}) => {
				const made = await source.addTaxItem({
					requestId: requestId(),
					taxYear: 2025,
					item: form(label, over),
				});
				expect(made.result).toBe("saved");
				return made.result === "saved" && made.itemId !== undefined ? made.itemId : "";
			};
			const basisOf = async (source: DataSource, id: string): Promise<string> =>
				(await read2025(source)).items[id]?.basis ?? "";
			const itemOf = async (source: DataSource, id: string) =>
				(await read2025(source)).snapshot.year?.items.find((i) => i.id === id);
			const caught = (run: () => Promise<unknown>) =>
				run().then(
					() => undefined,
					(e: unknown) => e,
				);

			it("both people read the same years and forms with the wire schema's shape, only the admin gets the numbers, and only the admin's page can edit", async () => {
				const admin = taxesResponseSchema.parse(await read2025(await world.open("gomez")));
				const member = taxesResponseSchema.parse(await read2025(await world.open("morticia")));
				expect(admin.page.canEdit).toBe(true);
				expect(member.page.canEdit).toBe(false);
				expect(admin.snapshot.years).toEqual(expect.arrayContaining([2025, 2024]));
				expect(member.snapshot.year?.items.map((i) => i.id)).toEqual(
					admin.snapshot.year?.items.map((i) => i.id),
				);
				expect(Object.keys(admin.items).sort()).toEqual(admin.snapshot.year?.items.map((i) => i.id).sort());
				expect(admin.yearMeta?.basis).toBeTruthy();
				expect(admin.snapshot.year?.items.some((i) => i.values !== undefined)).toBe(true);
				expect(admin.page.worksheet).not.toBeNull();
				// A member's answer holds no box value anywhere: no `values`, no worksheet, no figure from a form.
				expect(member.snapshot.year?.items.some((i) => i.values !== undefined)).toBe(false);
				expect(member.snapshot.year?.priorItems?.some((i) => i.values !== undefined) ?? false).toBe(false);
				expect(member.page.worksheet).toBeNull();
				expect(member.page.items).toEqual(admin.page.items);
				expect(JSON.stringify(member)).not.toMatch(/wagesCents|employerName|amountPaidCents|"values"/u);
				expect(admin.snapshot.people.map((p) => p.id)).toEqual(["gomez", "morticia"]);
			});

			it("the admin types the year's result and clears it; both people read it in words, and a bad one is refused", async () => {
				const source = await world.open("gomez");
				const year = async () => (await source.taxes(2025)).yearMeta?.basis ?? "";
				const typed = await source.saveTaxYearResult({
					requestId: requestId(),
					taxYear: 2025,
					basis: await year(),
					result: { kind: "owed", cents: 38_000 },
				});
				expect(typed).toMatchObject({ result: "saved", taxYear: 2025 });
				const readers = world.shared === true ? [source, await world.open("morticia")] : [source];
				for (const reader of readers) {
					const response = await reader.taxes(2025);
					expect(response.snapshot.year?.result).toEqual({ kind: "owed", cents: 38_000 });
					expect(response.page.result).toMatchObject({ text: "Owed: $380.00", signedCents: -38_000 });
					expect(response.page.resultText).toBe("Owed: $380.00");
				}
				const bad = await source.saveTaxYearResult({
					requestId: requestId(),
					taxYear: 2025,
					basis: await year(),
					result: { kind: "gift", cents: 100 },
				});
				expect(bad).toMatchObject({ result: "refused", first: "resultKind" });
				const big = await source.saveTaxYearResult({
					requestId: requestId(),
					taxYear: 2025,
					basis: await year(),
					result: { kind: "refund", cents: 1_000_000_001 },
				});
				expect(big).toMatchObject({ result: "refused", first: "resultAmount" });
				expect((await source.taxes(2025)).snapshot.year?.result).toEqual({ kind: "owed", cents: 38_000 });
				const stale = await source.saveTaxYearResult({
					requestId: requestId(),
					taxYear: 2025,
					basis: `${await year()}-old`,
					result: null,
				});
				expect(stale.result).toBe("stale");
				const gone = await source.saveTaxYearResult({
					requestId: requestId(),
					taxYear: 2002,
					basis: "none",
					result: null,
				});
				expect(gone.result).toBe("gone");
				const cleared = await source.saveTaxYearResult({
					requestId: requestId(),
					taxYear: 2025,
					basis: await year(),
					result: null,
				});
				expect(cleared.result).toBe("saved");
				expect((await source.taxes(2025)).snapshot.year?.result).toBeUndefined();
			});

			it("a year that was never started shows no year, and the newest year is shown when none is asked for", async () => {
				const source = await world.open("gomez");
				const none = await source.taxes(2001);
				expect(none.snapshot.year).toBeUndefined();
				expect(none.yearMeta).toBeNull();
				const newest = await source.taxes();
				expect(newest.snapshot.year?.taxYear).toBe(Math.max(...newest.snapshot.years));
			});

			it("a form the admin adds is on the list for both, expected and new this year, and a bad form is refused in core's words and writes nothing", async () => {
				const source = await world.open("gomez");
				const before = (await read2025(source)).snapshot.year?.items.length ?? 0;
				const refused = await source.addTaxItem({ requestId: requestId(), taxYear: 2025, item: form("   ") });
				expect(refused).toMatchObject({ result: "refused", first: "label" });
				const ssn = await source.addTaxItem({
					requestId: requestId(),
					taxYear: 2025,
					item: form(ssnParts.join("-")),
				});
				expect(ssn).toMatchObject({ result: "refused", first: "label" });
				const place = await source.addTaxItem({
					requestId: requestId(),
					taxYear: 2025,
					item: form(unique("Where "), { whereItLives: ssnParts.join("") }),
				});
				expect(place).toMatchObject({ result: "refused", first: "whereItLives" });
				const stranger = await source.addTaxItem({
					requestId: requestId(),
					taxYear: 2025,
					item: form(unique("Holder "), { holder: "somebody-else" }),
				});
				expect(stranger).toMatchObject({ result: "refused", first: "holder" });
				expect((await read2025(source)).snapshot.year?.items).toHaveLength(before);
				const label = unique("Contract Plan ");
				const id = await add(source, label);
				const response = await read2025(source);
				expect(response.snapshot.year?.items.find((i) => i.id === id)).toMatchObject({
					label,
					status: "expected",
					carriedFrom: false,
					whereItLives: "Filen, Contract folder",
				});
				expect(response.page.items.find((i) => i.id === id)?.newThisYear).toBe(true);
				expect(response.items[id]?.basis).toBeTruthy();
				const duplicate = await source.addTaxItem({
					requestId: requestId(),
					taxYear: 2025,
					item: form(label.toUpperCase()),
				});
				expect(duplicate).toMatchObject({ result: "refused", first: "label" });
				if (world.shared === true) {
					const theirs = await itemOf(await world.open("morticia"), id);
					expect(theirs?.label).toBe(label);
				}
			});

			it("the same press twice writes once, and the same request id for another form is a 409", async () => {
				const source = await world.open("gomez");
				const request = requestId();
				const item = form(unique("Contract Twice "));
				const first = await source.addTaxItem({ requestId: request, taxYear: 2025, item });
				const repeat = await source.addTaxItem({ requestId: request, taxYear: 2025, item });
				expect(first.result).toBe("saved");
				expect(repeat).toEqual(first);
				const copies = (await read2025(source)).snapshot.year?.items.filter((i) => i.label === item.label);
				expect(copies).toHaveLength(1);
				const other = await caught(() =>
					source.addTaxItem({
						requestId: request,
						taxYear: 2025,
						item: form(unique("Other "), { formKind: "childcare" }),
					}),
				);
				expect(other).toBeInstanceOf(DataSourceError);
				expect(other instanceof DataSourceError && other.status).toBe(409);
			});

			it("a form moves one step at a time, and entering it needs its numbers saved first", async () => {
				const source = await world.open("gomez");
				const id = await add(source, unique("Contract Steps "));
				const step = async (to: "expected" | "received" | "entered") =>
					source.moveTaxItem(id, { requestId: requestId(), basis: await basisOf(source, id), to });
				expect(await step("entered")).toMatchObject({ result: "refused", first: "status" });
				expect((await step("received")).result).toBe("saved");
				const noNumbers = await step("entered");
				expect(noNumbers).toMatchObject({ result: "refused", first: "status" });
				expect(noNumbers.result === "refused" && noNumbers.errors.status).toMatch(/Save the numbers/);
				const saved = await source.saveTaxValues(id, {
					requestId: requestId(),
					basis: await basisOf(source, id),
					values: nest(),
				});
				expect(saved).toMatchObject({ result: "saved", itemId: id });
				expect((await itemOf(source, id))?.status).toBe("received");
				expect((await step("entered")).result).toBe("saved");
				expect(await itemOf(source, id)).toMatchObject({ status: "entered", values: nest() });
				expect((await step("received")).result).toBe("saved");
				expect((await itemOf(source, id))?.values).toEqual(nest());
				expect(await step("received")).toMatchObject({ result: "refused", first: "status" });
			});

			it("numbers are checked by core: text shaped like a Social Security number or the wrong kind of form is refused and nothing is saved", async () => {
				const source = await world.open("gomez");
				const id = await add(source, unique("Contract Numbers "));
				const basis = await basisOf(source, id);
				for (const typed of [ssnParts.join("-"), ssnParts.join("")]) {
					const answer = await source.saveTaxValues(id, {
						requestId: requestId(),
						basis,
						values: { ...nest(), accountOwnerLabel: typed },
					});
					expect(answer).toMatchObject({ result: "refused", first: "accountOwnerLabel" });
				}
				const negative = await source.saveTaxValues(id, { requestId: requestId(), basis, values: nest(-1) });
				expect(negative).toMatchObject({ result: "refused", first: "amount" });
				const wrongKind = await source.saveTaxValues(id, {
					requestId: requestId(),
					basis,
					values: { kind: "1099-int", payerName: "Bank", interestCents: 1, federalWithheldCents: 0 },
				});
				expect(wrongKind).toMatchObject({ result: "refused", first: "formKind" });
				expect((await itemOf(source, id))?.values).toBeUndefined();
			});

			it("a change keeps the form's kind, and a change with a basis that isn't the form's is stale and writes nothing", async () => {
				const source = await world.open("gomez");
				const id = await add(source, unique("Contract Change "));
				const basis = await basisOf(source, id);
				const changed = await source.editTaxItem(id, {
					requestId: requestId(),
					basis,
					item: form("Contract Renamed", { holder: "morticia", whereItLives: "Filen, Elsewhere" }),
				});
				expect(changed).toMatchObject({ result: "saved", itemId: id });
				expect(await itemOf(source, id)).toMatchObject({
					label: "Contract Renamed",
					holder: "morticia",
					whereItLives: "Filen, Elsewhere",
				});
				const kind = await source.editTaxItem(id, {
					requestId: requestId(),
					basis: await basisOf(source, id),
					item: form("Contract Renamed", { formKind: "childcare" }),
				});
				expect(kind).toMatchObject({ result: "refused", first: "formKind" });
				// The Worker's basis is the row's change time and the contract's clock may stand still, so an old basis is stood in for by
				// one that was never the form's: either way the form is not what this press read.
				const stale = await source.editTaxItem(id, {
					requestId: requestId(),
					basis: `${basis}-old`,
					item: form("Contract Lost"),
				});
				expect(stale.result).toBe("stale");
				expect((await itemOf(source, id))?.label).toBe("Contract Renamed");
			});

			it("a form that isn't there is gone, for every kind of change", async () => {
				const source = await world.open("gomez");
				const missing = "tax-item-never-there";
				const body = { requestId: requestId(), basis: "none" };
				const answers = [
					await source.editTaxItem(missing, { ...body, item: form("Nothing") }),
					await source.moveTaxItem(missing, { ...body, requestId: requestId(), to: "received" }),
					await source.saveTaxValues(missing, { ...body, requestId: requestId(), values: nest() }),
					await source.removeTaxItem(missing, { ...body, requestId: requestId() }),
				];
				for (const answer of answers) expect(answer.result).toBe("gone");
				const year = await source.addTaxItem({
					requestId: requestId(),
					taxYear: 2002,
					item: form("Nowhere"),
				});
				expect(year.result).toBe("gone");
			});

			it("removing a form takes it off the page for both and frees its name; a second removal is gone", async () => {
				const source = await world.open("gomez");
				const label = unique("Contract Remove ");
				const id = await add(source, label);
				const basis = await basisOf(source, id);
				expect((await source.removeTaxItem(id, { requestId: requestId(), basis })).result).toBe("saved");
				expect(await itemOf(source, id)).toBeUndefined();
				expect((await read2025(source)).items[id]).toBeUndefined();
				expect((await source.removeTaxItem(id, { requestId: requestId(), basis })).result).toBe("gone");
				expect(await add(source, label)).not.toBe(id);
			});

			it("a Member can't start a year or add, change, move, fill in or remove a form: a 403, and nothing changes", async () => {
				const admin = await world.open("gomez");
				const id = await add(admin, unique("Contract Guard "));
				const before = await read2025(admin);
				const basis = before.items[id]?.basis ?? "";
				const member = await world.open("morticia");
				const writes = [
					() => member.startTaxYear({ requestId: requestId(), taxYear: 2026 }),
					() =>
						member.editTaxYear({
							requestId: requestId(),
							taxYear: 2025,
							basis: before.yearMeta?.basis ?? "",
							appointmentDate: "",
						}),
					() =>
						member.saveTaxYearResult({
							requestId: requestId(),
							taxYear: 2025,
							basis: before.yearMeta?.basis ?? "",
							result: { kind: "refund", cents: 1 },
						}),
					() => member.addTaxItem({ requestId: requestId(), taxYear: 2025, item: form("Contract Sneaky") }),
					() => member.editTaxItem(id, { requestId: requestId(), basis, item: form("Contract Sneaky") }),
					() => member.moveTaxItem(id, { requestId: requestId(), basis, to: "received" }),
					() => member.saveTaxValues(id, { requestId: requestId(), basis, values: nest() }),
					() => member.removeTaxItem(id, { requestId: requestId(), basis }),
					() =>
						member.setTaxYearAside({
							requestId: requestId(),
							taxYear: 2025,
							basis: before.yearMeta?.basis ?? "",
						}),
					() =>
						member.bringTaxYearBack({
							requestId: requestId(),
							taxYear: 2025,
							basis: before.yearMeta?.basis ?? "",
						}),
					() =>
						member.deleteTaxYear({
							requestId: requestId(),
							taxYear: 2025,
							basis: before.yearMeta?.basis ?? "",
						}),
				];
				for (const write of writes) {
					const error = await caught(write);
					expect(error).toBeInstanceOf(DataSourceError);
					expect(error instanceof DataSourceError && error.status).toBe(403);
				}
				const after = await read2025(admin);
				expect(after.snapshot.year?.items).toEqual(before.snapshot.year?.items);
				expect(after.snapshot.year?.appointmentDate).toEqual(before.snapshot.year?.appointmentDate);
			});

			it("a year is set aside (read-only, listed apart), brought back, and deleted only when set aside and more than 4 tax years old", async () => {
				const source = await world.open("gomez");
				// Tax year 2012 (14 years old) and 2022 (exactly 4 years old on the demo's 2026 day): each is started, given a form, set aside.
				for (const taxYear of [2012, 2022]) {
					expect(await source.startTaxYear({ requestId: requestId(), taxYear })).toMatchObject({
						result: "saved",
						taxYear,
					});
					const made = await source.addTaxItem({
						requestId: requestId(),
						taxYear,
						item: form(unique(`Contract Aside ${String(taxYear)} `)),
					});
					expect(made.result).toBe("saved");
				}
				const meta = async (taxYear: number) => (await source.taxes(taxYear)).yearMeta?.basis ?? "";
				const req = (taxYear: number) => async () => ({
					requestId: requestId(),
					taxYear,
					basis: await meta(taxYear),
				});
				// Not set aside yet: delete is refused, in words, however old.
				const notYet = await source.deleteTaxYear(await req(2012)());
				expect(notYet).toMatchObject({ result: "refused", first: "taxYear" });
				expect(notYet.result === "refused" ? notYet.errors.taxYear : "").toContain(
					"Set tax year 2012 aside first",
				);
				expect(await source.setTaxYearAside(await req(2012)())).toMatchObject({
					result: "saved",
					taxYear: 2012,
				});
				const aside = await source.taxes(2012);
				expect(aside.snapshot.years).not.toContain(2012);
				expect(aside.snapshot.archivedYears).toContain(2012);
				expect(aside.page).toMatchObject({ archived: true, canEdit: false });
				expect(Object.keys(aside.page.yearActions ?? {}).sort()).toEqual(["bringBack", "delete"]);
				expect(aside.page.reminders).toEqual([]);
				// Setting aside twice, and changing anything on a year set aside, is refused in words and writes nothing.
				expect(await source.setTaxYearAside(await req(2012)())).toMatchObject({
					result: "refused",
					first: "taxYear",
				});
				const late = await source.addTaxItem({
					requestId: requestId(),
					taxYear: 2012,
					item: form("Contract Late"),
				});
				expect(late).toMatchObject({
					result: "refused",
					message: "This tax year is set aside. Bring it back to change it.",
				});
				const itemId = aside.snapshot.year?.items.at(0)?.id ?? "";
				expect(
					await source.moveTaxItem(itemId, {
						requestId: requestId(),
						basis: aside.items[itemId]?.basis ?? "",
						to: "received",
					}),
				).toMatchObject({ result: "refused" });
				expect(await source.editTaxYear({ ...(await req(2012)()), appointmentDate: "" })).toMatchObject({
					result: "refused",
				});
				// A member still reads it, with no buttons.
				if (world.shared === true) {
					const member = await (await world.open("morticia")).taxes(2012);
					expect(member.page).toMatchObject({ archived: true, canEdit: false });
					expect(member.page.yearActions).toBeUndefined();
				}
				// Bring it back, and it is on the list again and can change.
				expect(await source.bringTaxYearBack(await req(2012)())).toMatchObject({ result: "saved" });
				expect(await source.bringTaxYearBack(await req(2012)())).toMatchObject({ result: "refused" });
				const back = await source.taxes(2012);
				expect(back.snapshot.years).toContain(2012);
				expect(back.page).toMatchObject({ archived: false, canEdit: true });
				// Exactly 4 tax years old: refused. Then 14 years old, set aside again: deleted, forms and all.
				await source.setTaxYearAside(await req(2022)());
				const four = await source.deleteTaxYear(await req(2022)());
				expect(four.result === "refused" ? four.errors.taxYear : "").toContain("can be deleted from 2027 on");
				expect((await source.taxes(2022)).snapshot.year?.taxYear).toBe(2022);
				await source.setTaxYearAside(await req(2012)());
				const stale = await source.deleteTaxYear({
					requestId: requestId(),
					taxYear: 2012,
					basis: `${await meta(2012)}-old`,
				});
				expect(stale.result).toBe("stale");
				const deletion = await req(2012)();
				expect(await source.deleteTaxYear(deletion)).toMatchObject({ result: "saved", taxYear: 2012 });
				// The same press again answers the same; the year and its forms are gone from every read.
				expect(await source.deleteTaxYear(deletion)).toMatchObject({ result: "saved", taxYear: 2012 });
				const gone = await source.taxes(2012);
				expect(gone.snapshot.year).toBeUndefined();
				expect(gone.snapshot.archivedYears ?? []).not.toContain(2012);
				expect(gone.snapshot.years).not.toContain(2012);
				expect(
					await source.deleteTaxYear({ requestId: requestId(), taxYear: 2012, basis: "none" }),
				).toMatchObject({
					result: "gone",
				});
			});

			it("the appointment is changed and cleared with the year's basis, a day in the wrong year is refused, and an old basis is stale", async () => {
				const source = await world.open("gomez");
				const first = await read2025(source);
				const basis = first.yearMeta?.basis ?? "";
				const moved = await source.editTaxYear({
					requestId: requestId(),
					taxYear: 2025,
					basis,
					appointmentDate: "2026-12-16",
				});
				expect(moved).toMatchObject({ result: "saved", taxYear: 2025 });
				expect((await read2025(source)).snapshot.year?.appointmentDate).toBe("2026-12-16");
				const wrong = await source.editTaxYear({
					requestId: requestId(),
					taxYear: 2025,
					basis: (await read2025(source)).yearMeta?.basis ?? "",
					appointmentDate: "2027-01-05",
				});
				expect(wrong).toMatchObject({ result: "refused", first: "appointmentDate" });
				const stale = await source.editTaxYear({
					requestId: requestId(),
					taxYear: 2025,
					basis: `${basis}-old`,
					appointmentDate: "",
				});
				expect(stale.result).toBe("stale");
				const cleared = await source.editTaxYear({
					requestId: requestId(),
					taxYear: 2025,
					basis: (await read2025(source)).yearMeta?.basis ?? "",
					appointmentDate: "",
				});
				expect(cleared.result).toBe("saved");
				expect((await read2025(source)).snapshot.year?.appointmentDate).toBeUndefined();
				const gone = await source.editTaxYear({
					requestId: requestId(),
					taxYear: 2002,
					basis: "none",
					appointmentDate: "",
				});
				expect(gone.result).toBe("gone");
			});

			it("a new year copies the newest earlier year's forms as expected, with their notes and no numbers; a year already there or still to come is refused", async () => {
				const source = await world.open("gomez");
				const dup = await source.startTaxYear({ requestId: requestId(), taxYear: 2025 });
				expect(dup).toMatchObject({ result: "refused", first: "taxYear" });
				const future = await source.startTaxYear({ requestId: requestId(), taxYear: 2027 });
				expect(future).toMatchObject({ result: "refused", first: "taxYear" });
				const wrongDay = await source.startTaxYear({
					requestId: requestId(),
					taxYear: 2026,
					appointmentDate: "2026-03-01",
				});
				expect(wrongDay).toMatchObject({ result: "refused", first: "appointmentDate" });
				const last = (await read2025(source)).snapshot.year?.items ?? [];
				const request = requestId();
				const started = await source.startTaxYear({
					requestId: request,
					taxYear: 2026,
					appointmentDate: "2027-02-20",
				});
				expect(started).toMatchObject({ result: "saved", taxYear: 2026 });
				const repeat = await source.startTaxYear({
					requestId: request,
					taxYear: 2026,
					appointmentDate: "2027-02-20",
				});
				expect(repeat).toEqual(started);
				const response = await source.taxes(2026);
				const items = response.snapshot.year?.items ?? [];
				expect(items.map((i) => [i.formKind, i.label, i.holder, i.whereItLives])).toEqual(
					last.map((i) => [i.formKind, i.label, i.holder, i.whereItLives]),
				);
				expect(items.every((i) => i.status === "expected" && i.carriedFrom && i.values === undefined)).toBe(
					true,
				);
				expect(response.snapshot.year?.appointmentDate).toBe("2027-02-20");
				expect(response.snapshot.years).toContain(2026);
				expect(response.page.items.every((i) => !i.newThisYear)).toBe(true);
				expect((await source.taxes()).snapshot.year?.taxYear).toBe(2026);
				const again = await source.startTaxYear({ requestId: requestId(), taxYear: 2026 });
				expect(again).toMatchObject({ result: "refused", first: "taxYear" });
			});

			it("every read and write rejects when the server can't be reached", async () => {
				const source = await world.failing();
				for (const run of [
					() => source.taxes(),
					() => source.startTaxYear({ requestId: requestId(), taxYear: 2026 }),
					() => source.addTaxItem({ requestId: requestId(), taxYear: 2025, item: form("Down") }),
				]) {
					expect(await caught(run)).toBeInstanceOf(DataSourceError);
				}
			});
		});

		describe("the Planned costs page: a person adds, changes and removes their own (MR-430 to MR-435)", () => {
			let n = 0;
			const requestId = (): string => `contract-planned-${unique("p")}-${String(++n)}`;
			const day = (iso: string) => parseIsoDate(iso);
			const save = (source: DataSource, over: Partial<PlannedSaveBody> = {}) =>
				source.savePlannedCost({
					requestId: requestId(),
					name: unique("Crypt roof"),
					amountCents: 25_000,
					kind: "need",
					date: day("2026-12-10"),
					event: null,
					...over,
				});
			const added = async (source: DataSource, over: Partial<PlannedSaveBody> = {}) => {
				const answer = await save(source, over);
				if (answer.kind !== "saved") throw new Error(`not saved: ${JSON.stringify(answer)}`);
				const found = (await source.plannedCosts()).costs.find((c) => c.id === answer.id);
				if (found === undefined) throw new Error("not listed");
				return found;
			};
			const edit = (c: PlannedCost, over: Partial<PlannedSaveBody> = {}): PlannedSaveBody => ({
				requestId: requestId(),
				id: c.id,
				basis: plannedBasis(c),
				name: c.name,
				amountCents: c.amountCents,
				kind: c.kind,
				date: c.date ?? null,
				event: c.event ?? null,
				...over,
			});

			it("reads the household's snapshot and the list, with who added each", async () => {
				for (const who of ["gomez", "morticia"] as const) {
					const source = await world.open(who);
					const mine = await added(source, { name: unique("Shared") });
					const read = await source.plannedCosts();
					expect(read.costs.find((c) => c.id === mine.id)).toEqual(mine);
					expect(read.snapshot.viewerId).toBe(who);
					expect(mine.addedBy).toBe(who);
				}
			});

			it("a need with a day is money out in the forecast every page reads; a want and an event-only need are not", async () => {
				const source = await world.open("gomez");
				const when = "2026-12-14";
				const forecastEnd = async (): Promise<number> => {
					const snapshot = (await source.plannedCosts()).snapshot;
					const forecast = buildForecast({ ...snapshot.ledger, today: day("2026-12-03") });
					return forecast.days.find((x) => x.date === when)?.endingCents ?? 0;
				};
				const before = await forecastEnd();
				await added(source, { amountCents: 33_300, date: day(when) });
				expect(await forecastEnd()).toBe(before - 33_300);
				await added(source, { kind: "want", amountCents: 44_400, date: day(when) });
				await added(source, { amountCents: 55_500, date: null, event: "Spring sale" });
				expect(await forecastEnd()).toBe(before - 33_300);
				// The Lynx Ledger's own read holds the same need.
				const ledger = await source.ledgerSnapshot();
				expect(ledger.ledger.plannedCosts?.some((c) => c.costCents === 33_300)).toBe(true);
			});

			it("refuses a mistake with core's words and writes nothing", async () => {
				const source = await world.open("gomez");
				const before = (await source.plannedCosts()).costs.length;
				const answer = await save(source, { name: " ", amountCents: 0, date: null, event: null });
				expect(answer).toMatchObject({ kind: "refused", first: "name" });
				expect((await source.plannedCosts()).costs.length).toBe(before);
			});

			it("a change from a page that is out of date is stale, a row that isn't there is gone, no change writes nothing", async () => {
				const source = await world.open("morticia");
				const row = await added(source);
				expect(await source.savePlannedCost(edit(row, { amountCents: 26_000 }))).toMatchObject({
					kind: "saved",
					change: "edited",
				});
				expect(await source.savePlannedCost(edit(row, { amountCents: 27_000 }))).toMatchObject({
					kind: "stale",
				});
				expect(await source.savePlannedCost(edit(row, { id: "planned-never-there" }))).toMatchObject({
					kind: "gone",
				});
				const now = (await source.plannedCosts()).costs.find((c) => c.id === row.id);
				if (now === undefined) throw new Error("not listed");
				expect(await source.savePlannedCost(edit(now))).toMatchObject({ kind: "saved", change: "same" });
			});

			it("a repeat of one press writes once; the same id for another request is a 409", async () => {
				const source = await world.open("gomez");
				const body: PlannedSaveBody = {
					requestId: requestId(),
					name: unique("Press once"),
					amountCents: 1_000,
					kind: "want",
					date: day("2026-12-20"),
					event: null,
				};
				const a = await source.savePlannedCost(body);
				const b = await source.savePlannedCost(body);
				expect(b).toEqual(a);
				expect((await source.plannedCosts()).costs.filter((c) => c.name === body.name).length).toBe(1);
				await expect(source.savePlannedCost({ ...body, amountCents: 2_000 })).rejects.toMatchObject({
					status: 409,
				});
			});

			it("remove takes a cost off the list and the forecast; a stale or repeated one is an answer; a repeat writes once", async () => {
				const source = await world.open("morticia");
				const mine = await added(source, { amountCents: 77_700, date: day("2026-12-16") });
				expect(
					await source.removePlannedCost(mine.id, { requestId: requestId(), basis: "stale" }),
				).toMatchObject({ kind: "stale" });
				const press = { requestId: requestId(), basis: plannedBasis(mine) };
				const a = await source.removePlannedCost(mine.id, press);
				expect(a).toEqual({ kind: "removed", same: false });
				expect(await source.removePlannedCost(mine.id, press)).toEqual(a);
				const read = await source.plannedCosts();
				expect(read.costs.some((c) => c.id === mine.id)).toBe(false);
				expect((read.snapshot.ledger.plannedCosts ?? []).some((c) => c.costCents === 77_700)).toBe(false);
				expect(
					await source.removePlannedCost(mine.id, { requestId: requestId(), basis: plannedBasis(mine) }),
				).toMatchObject({ kind: "gone" });
			});
		});

		describe("receipts: the household adds, checks and removes them (MR-502 to MR-506)", () => {
			const PNG = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0));
			const typed = (store: string): ReceiptSaveBody => ({
				requestId: requestId(),
				store,
				receiptNumber: "CT-7",
				boughtOn: parseIsoDate("2026-12-01"),
				totalCents: 2_150,
				taxCents: 150,
				lines: [{ description: "Candles", cents: 2_000 }],
				entryId: null,
				acceptGap: false,
			});
			const find = async (source: DataSource, id: string): Promise<Receipt> => {
				const found = (await source.receipts()).receipts.find((r) => r.id === id);
				if (found === undefined) throw new Error("not listed");
				return found;
			};
			const savedId = async (source: DataSource, body: ReceiptSaveBody): Promise<string> => {
				const answer = await source.saveReceipt(body);
				if (answer.kind !== "saved") throw new Error(`not saved: ${JSON.stringify(answer)}`);
				return answer.id;
			};

			it("a file is kept, listed as waiting with nothing read, and read back byte for byte", async () => {
				const source = await world.open("morticia");
				const body = { requestId: requestId(), type: "image/png", data: PNG } as const;
				const added = await source.uploadReceipt(body);
				if (added.kind !== "added") throw new Error(added.message);
				expect(await source.uploadReceipt(body)).toEqual(added);
				expect(await find(source, added.id)).toMatchObject({
					status: "review",
					store: null,
					totalCents: null,
					lines: [],
					createdBy: "morticia",
				});
				expect(await source.receiptFile(added.id)).toEqual({ type: "image/png", data: PNG });
				expect(
					await source.uploadReceipt({ requestId: requestId(), type: "application/pdf", data: PNG }),
				).toMatchObject({ kind: "refused" });
			});

			it("a typed one is saved once, confirmed, and can be attached to a charge", async () => {
				const source = await world.open("gomez");
				const body = typed(unique("Night Market "));
				const id = await savedId(source, body);
				expect(await savedId(source, body)).toBe(id);
				const first = await find(source, id);
				expect(first).toMatchObject({ status: "confirmed", file: null, entryId: null, createdBy: "gomez" });
				expect(first.receiptNumber).toBe("CT-7");
				const { charges } = await source.receipts();
				const [charge] = charges;
				if (charge === undefined) throw new Error("no charge to attach to");
				await savedId(source, {
					...typed(body.store),
					id,
					basis: first.updatedAt,
					entryId: charge.id,
				});
				expect((await find(source, id)).entryId).toBe(charge.id);
			});

			it("lines that don't add up need saying so; a stale page and a gone one are answers", async () => {
				const source = await world.open("gomez");
				const wrong = { ...typed(unique("Gap ")), totalCents: 9_999 };
				expect(await source.saveReceipt(wrong)).toMatchObject({ kind: "refused", first: "gap" });
				const id = await savedId(source, { ...wrong, requestId: requestId(), acceptGap: true });
				const row = await find(source, id);
				expect(
					await source.saveReceipt({ ...typed("x"), id, basis: "2020-01-01T00:00:00.000Z" }),
				).toMatchObject({ kind: "stale" });
				expect(
					await source.saveReceipt({ ...typed("x"), id: "receipt-never-there", basis: row.updatedAt }),
				).toMatchObject({ kind: "gone" });
				expect(await source.saveReceipt({ ...typed("x"), entryId: "no-such-charge" })).toMatchObject({
					kind: "refused",
					first: "entry",
				});
			});

			it("a removed one leaves the list", async () => {
				const source = await world.open("morticia");
				const id = await savedId(source, typed(unique("Gone soon ")));
				const press = { requestId: requestId() };
				expect(await source.removeReceipt(id, press)).toEqual({ kind: "removed" });
				expect(await source.removeReceipt(id, press)).toEqual({ kind: "removed" });
				expect((await source.receipts()).receipts.some((r) => r.id === id)).toBe(false);
				expect(await source.removeReceipt(id, { requestId: requestId() })).toMatchObject({ kind: "gone" });
			});
		});

		describe("the Reminders page: the household shares one list (MR-471 to MR-474)", () => {
			let n = 0;
			const requestId = (): string => `contract-reminder-${unique("r")}-${String(++n)}`;
			const day = (iso: string) => parseIsoDate(iso);
			const save = (source: DataSource, over: Partial<ReminderSaveBody> = {}) =>
				source.saveReminder({
					requestId: requestId(),
					text: unique("Cancel the trial "),
					date: day("2026-12-20"),
					...over,
				});
			const added = async (source: DataSource, over: Partial<ReminderSaveBody> = {}): Promise<Reminder> => {
				const answer = await save(source, over);
				if (answer.kind !== "saved") throw new Error(`not saved: ${JSON.stringify(answer)}`);
				const found = (await source.reminders()).reminders.find((r) => r.id === answer.id);
				if (found === undefined) throw new Error("not listed");
				return found;
			};

			it("reads the household's day and the list, with who added each", async () => {
				for (const who of ["gomez", "morticia"] as const) {
					const source = await world.open(who);
					const mine = await added(source, { text: unique("Shared ") });
					const read = await source.reminders();
					expect(read.today).toBe(dateInZone(source.now(), "America/New_York"));
					expect(read.reminders.find((r) => r.id === mine.id)).toEqual(mine);
					expect(mine).toMatchObject({ done: false, createdBy: who });
				}
			});

			it("refuses a mistake with core's words, and writes nothing", async () => {
				const source = await world.open("gomez");
				const before = (await source.reminders()).reminders.length;
				expect(await save(source, { text: "  ", date: day("2020-01-01") })).toMatchObject({
					kind: "refused",
					first: "text",
					errors: { date: "Pick today or a later day." },
				});
				expect((await source.reminders()).reminders.length).toBe(before);
			});

			it("a person changes a reminder; a stale page, a gone row and an unchanged save are answers", async () => {
				const gomez = await world.open("gomez");
				const row = await added(gomez);
				const body = (r: Reminder, over: Partial<ReminderSaveBody> = {}): ReminderSaveBody => ({
					requestId: requestId(),
					id: r.id,
					basis: reminderBasis(r),
					text: r.text,
					date: r.date,
					...over,
				});
				expect(await gomez.saveReminder(body(row, { text: unique("Reworded ") }))).toMatchObject({
					kind: "saved",
					change: "edited",
				});
				expect(await gomez.saveReminder(body(row, { date: day("2026-12-22") }))).toMatchObject({
					kind: "stale",
				});
				expect(await gomez.saveReminder(body(row, { id: "reminder-never-there" }))).toMatchObject({
					kind: "gone",
				});
				const now = (await gomez.reminders()).reminders.find((r) => r.id === row.id);
				if (now === undefined) throw new Error("not listed");
				expect(await gomez.saveReminder(body(now))).toMatchObject({ kind: "saved", change: "same" });
			});

			it("a repeat of one press writes once; the same id for another request is a 409", async () => {
				const source = await world.open("gomez");
				const body: ReminderSaveBody = {
					requestId: requestId(),
					text: unique("Press once "),
					date: day("2026-12-21"),
				};
				const a = await source.saveReminder(body);
				expect(await source.saveReminder(body)).toEqual(a);
				expect((await source.reminders()).reminders.filter((r) => r.text === body.text).length).toBe(1);
				await expect(source.saveReminder({ ...body, text: unique("Other ") })).rejects.toMatchObject({
					status: 409,
				});
			});

			it("ticks a reminder off and puts it back; ticking what is ticked changes nothing; a repeat writes once", async () => {
				const source = await world.open("morticia");
				const row = await added(source);
				const press = { requestId: requestId(), done: true };
				const a = await source.setReminderDone(row.id, press);
				expect(a).toEqual({ kind: "done", done: true, changed: true });
				expect(await source.setReminderDone(row.id, press)).toEqual(a);
				expect((await source.reminders()).reminders.find((r) => r.id === row.id)?.done).toBe(true);
				expect(await source.setReminderDone(row.id, { requestId: requestId(), done: true })).toEqual({
					kind: "done",
					done: true,
					changed: false,
				});
				expect(await source.setReminderDone(row.id, { requestId: requestId(), done: false })).toEqual({
					kind: "done",
					done: false,
					changed: true,
				});
				expect((await source.reminders()).reminders.find((r) => r.id === row.id)?.done).toBe(false);
				expect(
					await source.setReminderDone("reminder-never-there", { requestId: requestId(), done: true }),
				).toMatchObject({
					kind: "gone",
				});
			});

			it("remove takes a reminder off the list; a second remove is gone; a repeat writes once", async () => {
				const source = await world.open("gomez");
				const row = await added(source);
				const press = { requestId: requestId() };
				const a = await source.removeReminder(row.id, press);
				expect(a).toEqual({ kind: "removed" });
				expect(await source.removeReminder(row.id, press)).toEqual(a);
				expect((await source.reminders()).reminders.some((r) => r.id === row.id)).toBe(false);
				expect(await source.removeReminder(row.id, { requestId: requestId() })).toMatchObject({
					kind: "gone",
				});
			});
		});

		describe("Insights (the dashboard's five widgets share this one read)", () => {
			it("answers both people with a view the wire schema accepts, for the server's day and this month", async () => {
				for (const who of ["gomez", "morticia"] as const) {
					const source = await world.open(who);
					const view = insightsViewSchema.parse(await source.getInsights());
					expect(view.today).toBe(dateInZone(source.now(), view.timeZone));
					expect(view.months.at(-1)).toMatchObject({ current: true });
					expect(view.highlights.length).toBeGreaterThan(0);
				}
			});

			it("reads as many months as it is asked for, and the sentences don't change with them", async () => {
				const source = await world.open("gomez");
				const usual = await source.getInsights();
				const wide = await source.getInsights(12);
				const narrow = await source.getInsights(3);
				expect(narrow.months.length).toBeLessThanOrEqual(3);
				expect(wide.months.length).toBeGreaterThanOrEqual(usual.months.length);
				expect(wide.months.at(-1)).toMatchObject({ current: true });
				expect(wide.highlights).toEqual(usual.highlights);
			});

			it("never names another person's private envelope, and writes nothing", async () => {
				const source = await world.open("morticia");
				const before = JSON.stringify(await source.dashboardSnapshot());
				const view = await source.getInsights();
				// Gomez's train set is private to him: Morticia sees its amount as "Private" and not its name.
				expect(JSON.stringify(view)).not.toMatch(/train set/i);
				expect(JSON.stringify(await source.dashboardSnapshot())).toBe(before);
			});
		});

		describe("Year in review", () => {
			it("answers both people with a view the wire schema accepts, for this year up to the server's day", async () => {
				for (const who of ["gomez", "morticia"] as const) {
					const source = await world.open(who);
					const view = yearReviewViewSchema.parse(await source.getYearReview());
					expect(view.today).toBe(dateInZone(source.now(), view.timeZone));
					expect(view.period).toMatchObject({ toDate: true, end: view.today });
					expect(view.period.year).toBe(Number(view.today.slice(0, 4)));
					expect(view.insights.map((i) => i.id)).toEqual([
						"true-hourly-cost",
						"leak-finder",
						"annualized-subscriptions",
						"runway",
						"paycheck-drift",
						"envelope-honesty",
						"best-and-worst-weeks",
					]);
				}
			});

			it("answers a past year as a whole year, and the same year the same way twice", async () => {
				const source = await world.open("gomez");
				const thisYear = Number((await source.getYearReview()).today.slice(0, 4));
				const past = yearReviewViewSchema.parse(await source.getYearReview(thisYear - 1));
				expect(past.period).toMatchObject({ year: thisYear - 1, toDate: false });
				expect(past.period.end).toBe(`${String(thisYear - 1)}-12-31`);
				expect(await source.getYearReview(thisYear)).toEqual(await source.getYearReview());
			});

			it("refuses a year before 2000 or one that has not started", async () => {
				const source = await world.open("morticia");
				const thisYear = Number((await source.getYearReview()).today.slice(0, 4));
				for (const year of [1999, thisYear + 1]) {
					const refusal = await source.getYearReview(year).then(
						() => undefined,
						(e: unknown) => e,
					);
					expect(refusal).toBeInstanceOf(DataSourceError);
					expect(refusal instanceof DataSourceError && refusal.status).toBe(400);
					expect(refusal instanceof DataSourceError && refusal.message.length > 0).toBe(true);
				}
			});

			it("never names another person's private envelope, and writes nothing", async () => {
				const source = await world.open("morticia");
				const before = JSON.stringify(await source.dashboardSnapshot());
				const view = await source.getYearReview();
				// Gomez's train set is private to him: Morticia sees its amount as "Private" and not its name.
				expect(JSON.stringify(view)).not.toMatch(/train set/i);
				expect(JSON.stringify(await source.dashboardSnapshot())).toBe(before);
			});
		});

		describe("Sale events", () => {
			// A word no other run has used (letters and hyphens only: a tag word can't hold a digit).
			const wordFor = (): string => {
				counter += 1;
				const letters = "abcdefghijklmnopqrstuvwxyz";
				return `contract-${letters.charAt(counter % 26)}${letters.charAt(Math.floor(counter / 26) % 26)}-sale`;
			};
			const body = (tag: string, over: object = {}) => ({
				requestId: requestId(),
				name: `Contract ${tag}`,
				tag,
				start: "2027-06-01",
				end: "2027-06-03",
				budgetCents: 12_000,
				...over,
			});

			it("everyone reads the list; only the admin gets the form's data", async () => {
				const admin = await (await world.open("gomez")).saleEvents();
				expect(admin.view.canEdit).toBe(true);
				expect(admin.form).toBeDefined();
				const member = await (await world.open("morticia")).saleEvents();
				expect(member.view.canEdit).toBe(false);
				expect(member.form).toBeUndefined();
			});

			it("the admin adds an event, edits it in place, and a repeat of a press writes once", async () => {
				const source = await world.open("gomez");
				const tag = wordFor();
				const first = body(tag);
				const created = await source.saveSaleEvent(first);
				expect(created).toMatchObject({ kind: "saved", change: "created" });
				expect(await source.saveSaleEvent(first)).toEqual(created);
				const rows = (await source.saleEvents()).view.rows.filter((r) => r.tagText === `#${tag}`);
				expect(rows).toHaveLength(1);
				const row = rows.at(0);
				if (row === undefined) throw new Error("no row");
				expect(row).toMatchObject({
					status: "upcoming",
					spentCents: 0,
					remainingCents: 12_000,
					figuresText: "$120.00 left of $120.00",
				});
				const edit = {
					requestId: requestId(),
					id: row.id,
					basis: row.basis,
					...row.fields,
					budgetCents: 15_000,
				};
				expect(await source.saveSaleEvent(edit)).toEqual({ kind: "saved", id: row.id, change: "edited" });
				const after = (await source.saleEvents()).view.rows.find((r) => r.id === row.id);
				expect(after).toMatchObject({ budgetCents: 15_000, tagText: `#${tag}` });
				// The old read is stale now, and nothing is written.
				expect(await source.saveSaleEvent({ ...edit, requestId: requestId() })).toMatchObject({
					kind: "stale",
				});
				expect(
					await source.saveSaleEvent({ ...edit, requestId: requestId(), id: "sale-nope" }),
				).toMatchObject({
					kind: "gone",
				});
			});

			it("a word that already means something is refused in words and writes nothing", async () => {
				const source = await world.open("gomez");
				const before = (await source.saleEvents()).view.rows.length;
				const refused = await source.saveSaleEvent(body("groceries"));
				expect(refused).toMatchObject({ kind: "refused", first: "tag" });
				expect((await source.saleEvents()).view.rows.length).toBe(before);
			});

			it("a Member can't save one", async () => {
				const source = await world.open("morticia");
				const error: unknown = await source.saveSaleEvent(body(wordFor())).then(
					() => undefined,
					(e: unknown) => e,
				);
				expect(error).toBeInstanceOf(DataSourceError);
				if (error instanceof DataSourceError) expect(error.status).toBe(403);
			});

			it("an event on or coming is offered to the tag pickers", async () => {
				const source = await world.open("gomez");
				const tag = wordFor();
				await source.saveSaleEvent(body(tag));
				expect((await source.definedTags()).tags.map((t) => t.name)).toContain(tag);
			});
		});

		describe("Monthly recap", () => {
			it("answers both people with a view the wire schema accepts, for last month up to the server's day", async () => {
				for (const who of ["gomez", "morticia"] as const) {
					const source = await world.open(who);
					const view = recapViewSchema.parse(await source.getRecap());
					expect(view.today).toBe(dateInZone(source.now(), view.timeZone));
					expect(view.current).toBe(false);
					expect(view.ownerId).toBeNull();
					expect(view.choices.length).toBeGreaterThan(0);
					expect(view.owners.at(-1)).toEqual({ id: "household", name: "Household", person: false });
				}
			});

			it("takes a month, an owner or both, and answers the same ask the same way twice", async () => {
				const source = await world.open("gomez");
				const last = recapViewSchema.parse(await source.getRecap());
				const so_far = recapViewSchema.parse(await source.getRecap({ month: last.choices.at(0)?.month }));
				expect(so_far).toMatchObject({ current: true, month: last.choices.at(0)?.month });
				const hers = recapViewSchema.parse(await source.getRecap({ ownerId: "morticia" }));
				expect(hers.ownerId).toBe("morticia");
				expect(hers.whoSpent.every((o) => o.ownerId === "morticia")).toBe(true);
				const house = recapViewSchema.parse(await source.getRecap({ ownerId: "household" }));
				expect(house.whoSpent.every((o) => o.ownerId === "household")).toBe(true);
				expect(await source.getRecap({ month: last.month })).toEqual(last);
			});

			it("refuses a month that is not one or has not started, and a person who is not there", async () => {
				const source = await world.open("morticia");
				for (const ask of [{ month: "2026-13" }, { month: "2099-01" }, { ownerId: "nobody-here" }]) {
					const refusal = await source.getRecap(ask).then(
						() => undefined,
						(e: unknown) => e,
					);
					expect(refusal, JSON.stringify(ask)).toBeInstanceOf(DataSourceError);
					expect(refusal instanceof DataSourceError && refusal.status).toBe(400);
					expect(refusal instanceof DataSourceError && refusal.message.length > 0).toBe(true);
				}
			});

			it("never names another person's private envelope, and writes nothing", async () => {
				const source = await world.open("morticia");
				const before = JSON.stringify(await source.dashboardSnapshot());
				const view = await source.getRecap();
				expect(JSON.stringify(view)).not.toMatch(/train set/i);
				expect(JSON.stringify(await source.dashboardSnapshot())).toBe(before);
			});
		});

		describe("the College page: both people read it, only the admin changes it (MR-560 to MR-566)", () => {
			const requestId = (): string => unique("contract-college-");
			const kid = {
				name: "Kid D",
				birthYear: 2015,
				birthMonth: 4,
				goal: "four_year" as const,
				balanceCents: 100_000,
				balanceAsOf: "2026-12-01",
				monthlyCents: 5_000,
			};
			const added = async (source: DataSource) => {
				const answer = await source.addCollegeKid({ requestId: requestId(), kid });
				if (answer.result !== "saved") throw new Error(`not saved: ${JSON.stringify(answer)}`);
				const basis = (await source.college()).meta[answer.kidId]?.basis;
				if (basis === undefined) throw new Error("not listed");
				return { id: answer.kidId, basis };
			};
			const kidIn = async (source: DataSource, id: string) =>
				(await source.college()).snapshot.kids.find((k) => k.id === id);
			const status = (run: Promise<unknown>) =>
				run.then(
					() => 200,
					(e: unknown) => (e instanceof DataSourceError ? e.status : -1),
				);

			it("both people read the same kids and assumptions; only the admin may change them", async () => {
				const admin = await (await world.open("gomez")).college();
				const member = await (await world.open("morticia")).college();
				expect(admin.canEdit).toBe(true);
				expect(member.canEdit).toBe(false);
				expect(admin.snapshot.today).toBe("2026-12-03");
				expect(Object.keys(member.meta).toSorted()).toEqual(member.snapshot.kids.map((k) => k.id).toSorted());
			});

			it("a kid is added, changed and removed; an old read is stale and a removed kid is gone", async () => {
				const source = await world.open("gomez");
				const made = await added(source);
				expect(await kidIn(source, made.id)).toEqual({ id: made.id, ...kid });
				expect(
					await source.editCollegeKid(made.id, {
						requestId: requestId(),
						basis: "an old read",
						kid: { ...kid, name: "Kid E" },
					}),
				).toMatchObject({ result: "stale" });
				expect(
					await source.editCollegeKid(made.id, {
						requestId: requestId(),
						basis: made.basis,
						kid: { ...kid, name: "  Kid   E ", startYear: 2034, yearCostCents: 2_000_000 },
					}),
				).toMatchObject({ result: "saved", kidId: made.id });
				expect(await kidIn(source, made.id)).toEqual({
					id: made.id,
					...kid,
					name: "Kid E",
					startYear: 2034,
					yearCostCents: 2_000_000,
					// The server's: the school year running on Dec 3, 2026.
					yearCostPriceYear: 2026,
				});
				const basis = (await source.college()).meta[made.id]?.basis ?? "";
				expect(
					await source.removeCollegeKid(made.id, { requestId: requestId(), basis: "an old read" }),
				).toMatchObject({ result: "stale" });
				expect(await source.removeCollegeKid(made.id, { requestId: requestId(), basis })).toMatchObject({
					result: "saved",
				});
				expect(await kidIn(source, made.id)).toBeUndefined();
				expect(await source.removeCollegeKid(made.id, { requestId: requestId(), basis })).toMatchObject({
					result: "gone",
				});
				expect(await source.editCollegeKid(made.id, { requestId: requestId(), basis, kid })).toMatchObject({
					result: "gone",
				});
			});

			it("a mistake is refused in core's words and writes nothing", async () => {
				const source = await world.open("gomez");
				const before = (await source.college()).snapshot.kids.length;
				expect(
					await source.addCollegeKid({ requestId: requestId(), kid: { ...kid, name: " " } }),
				).toMatchObject({ result: "refused", first: "name", errors: { name: "Type a name." } });
				expect((await source.college()).snapshot.kids).toHaveLength(before);
			});

			it("a repeat of one press writes once; the same id for another request is a 409", async () => {
				const source = await world.open("gomez");
				const body = { requestId: requestId(), kid };
				const first = await source.addCollegeKid(body);
				const rows = (await source.college()).snapshot.kids.length;
				expect(await source.addCollegeKid(body)).toEqual(first);
				expect((await source.college()).snapshot.kids).toHaveLength(rows);
				expect(await status(source.addCollegeKid({ ...body, kid: { ...kid, name: "Kid F" } }))).toBe(409);
			});

			it("the assumptions are saved from a current read only", async () => {
				const source = await world.open("gomez");
				const { assumptionsBasis, snapshot } = await source.college();
				const { costIncreaseBp, fourYearCents, twoYearCents } = snapshot.assumptions;
				const assumptions = { growthBp: 450, costIncreaseBp, fourYearCents, twoYearCents };
				expect(
					await source.saveCollegeAssumptions({
						requestId: requestId(),
						basis: "an old read",
						assumptions,
					}),
				).toMatchObject({ result: "stale" });
				expect(
					await source.saveCollegeAssumptions({
						requestId: requestId(),
						basis: assumptionsBasis,
						assumptions: { ...assumptions, growthBp: 1_501 },
					}),
				).toMatchObject({ result: "refused", first: "growth" });
				expect(
					await source.saveCollegeAssumptions({
						requestId: requestId(),
						basis: assumptionsBasis,
						assumptions,
					}),
				).toMatchObject({ result: "saved" });
				expect((await source.college()).snapshot.assumptions).toEqual({
					...assumptions,
					fourYearPriceYear: 2026,
					twoYearPriceYear: 2026,
				});
			});

			it("a Member's writes are refused with a 403", async () => {
				const source = await world.open("morticia");
				const { growthBp, costIncreaseBp, fourYearCents, twoYearCents } = (await source.college()).snapshot
					.assumptions;
				const writes = [
					source.addCollegeKid({ requestId: requestId(), kid }),
					source.editCollegeKid("college-x", { requestId: requestId(), basis: "v1", kid }),
					source.removeCollegeKid("college-x", { requestId: requestId(), basis: "v1" }),
					source.saveCollegeAssumptions({
						requestId: requestId(),
						basis: "none",
						assumptions: { growthBp, costIncreaseBp, fourYearCents, twoYearCents },
					}),
				];
				for (const write of writes) expect(await status(write)).toBe(403);
			});
		});

		describe("the Christmas page: both people keep a gift list, the admin closes a year (MR-491 to MR-495)", () => {
			let n = 0;
			const requestId = (): string => `contract-xmas-${unique("x")}-${String(++n)}`;
			const save = (source: DataSource, over: Partial<ChristmasSaveBody> = {}) =>
				source.saveChristmasGift({
					requestId: requestId(),
					year: 2026,
					recipient: "Wednesday",
					item: unique("Crossbow kit"),
					links: [],
					plannedCents: 8_000,
					actualCents: null,
					buyer: "santa",
					store: null,
					wrapped: false,
					sent: false,
					purchasedOn: null,
					note: null,
					fundId: null,
					...over,
				});
			const added = async (source: DataSource, over: Partial<ChristmasSaveBody> = {}) => {
				const answer = await save(source, over);
				if (answer.kind !== "saved") throw new Error(`not saved: ${JSON.stringify(answer)}`);
				const found = (await source.christmas(over.year ?? 2026)).gifts.find((g) => g.id === answer.id);
				if (found === undefined) throw new Error("not listed");
				return found;
			};
			const edit = (g: ChristmasGift, over: Partial<ChristmasSaveBody> = {}): ChristmasSaveBody => ({
				requestId: requestId(),
				id: g.id,
				basis: christmasBasis(g),
				year: g.year,
				recipient: g.recipient,
				item: g.item,
				links: g.links,
				plannedCents: g.plannedCents ?? null,
				actualCents: g.actualCents ?? null,
				buyer: g.buyer ?? null,
				store: g.store ?? null,
				wrapped: g.wrapped,
				sent: g.sent,
				purchasedOn: g.purchasedOn ?? null,
				note: g.note ?? null,
				fundId: g.fundId ?? null,
				...over,
			});

			it("the admin adds a tagged buyer, a tagged line counts, and a member can neither change the list nor see tags", async () => {
				const admin = await world.open("gomez");
				const added = await admin.saveChristmasBuyer({
					requestId: requestId(),
					name: "Uncle Fester",
					tag: "#KringleRun",
				});
				if (added.kind !== "saved") throw new Error(added.kind);
				expect(added).toMatchObject({ change: "created", warnings: [] });
				expect(
					await admin.saveChristmasBuyer({ requestId: requestId(), name: "Lurch", tag: "kringlerun" }),
				).toMatchObject({ kind: "refused", first: "tag" });
				const written = await admin.addEntry({
					amountCents: 1_250,
					note: "Bows #kringlerun",
					date: "2026-12-03",
					requestId: requestId(),
				});
				if (written.kind !== "write") throw new Error(`not written: ${written.kind}`);
				// Sales tax is added to what was typed (MR-182).
				const charged = -written.plan.entry.amountCents;
				const seen = await admin.christmas(2026);
				expect(seen.tagged?.[added.id]).toBe(charged);
				expect(seen.buyers.at(-1)).toEqual({
					id: added.id,
					name: "Uncle Fester",
					tag: "kringlerun",
					archived: false,
				});
				const member = await world.open("morticia");
				const hers = await member.christmas(2026);
				expect(hers.buyers.length).toBeGreaterThanOrEqual(4);
				expect(hers.buyers.filter((b) => b.tag !== undefined)).toEqual([]);
				await expect(
					member.saveChristmasBuyer({ requestId: requestId(), name: "Cousin Itt", tag: null }),
				).rejects.toBeInstanceOf(DataSourceError);
				await expect(
					member.setChristmasBuyerRemoved(added.id, { requestId: requestId(), basis: "x", archived: true }),
				).rejects.toBeInstanceOf(DataSourceError);
			});

			it("a buyer is renamed, removed and restored; its gift stays under it and no new one can take it", async () => {
				const admin = await world.open("gomez");
				const added = await admin.saveChristmasBuyer({
					requestId: requestId(),
					name: "Grandmama",
					tag: null,
				});
				if (added.kind !== "saved") throw new Error(added.kind);
				const row = async () =>
					christmasPage(await admin.christmas(2026)).buyers.find((b) => b.id === added.id);
				const gift = {
					year: 2026,
					recipient: "Pugsley",
					item: "Cauldron",
					links: [],
					plannedCents: 900,
					actualCents: null,
					buyer: added.id,
					store: null,
					purchasedOn: null,
					wrapped: false,
					sent: false,
					note: null,
					fundId: null,
				};
				expect(await admin.saveChristmasGift({ ...gift, requestId: requestId() })).toMatchObject({
					kind: "saved",
				});
				expect(
					await admin.saveChristmasBuyer({
						requestId: requestId(),
						id: added.id,
						basis: (await row())?.basis ?? "",
						name: "Grandmama Frump",
						tag: null,
					}),
				).toMatchObject({ kind: "saved", change: "edited" });
				expect(
					await admin.saveChristmasBuyer({
						requestId: requestId(),
						id: added.id,
						basis: "old",
						name: "Frump",
						tag: null,
					}),
				).toMatchObject({ kind: "stale" });
				const basis = (await row())?.basis ?? "";
				expect(
					await admin.setChristmasBuyerRemoved(added.id, { requestId: requestId(), basis, archived: true }),
				).toEqual({ kind: "saved" });
				const removed = christmasPage(await admin.christmas(2026));
				expect(removed.buyerOptions.map((o) => o.value)).not.toContain(added.id);
				expect(removed.categories.find((c) => c.buyer === added.id)).toMatchObject({
					label: "Grandmama Frump",
					removed: true,
					giftCount: 1,
				});
				expect(
					await admin.saveChristmasGift({ ...gift, item: "Broom", requestId: requestId() }),
				).toMatchObject({ kind: "refused", first: "buyer" });
				expect(
					await admin.setChristmasBudget({ requestId: requestId(), year: 2026, buyer: added.id, cents: 100 }),
				).toMatchObject({ kind: "refused" });
				expect(
					await admin.setChristmasBuyerRemoved(added.id, {
						requestId: requestId(),
						basis: (await row())?.basis ?? "",
						archived: false,
					}),
				).toEqual({ kind: "saved" });
				expect((await row())?.archived).toBe(false);
			});

			it("reads the next Christmas by default, for both people, with the role", async () => {
				for (const who of ["gomez", "morticia"] as const) {
					const source = await world.open(who);
					const mine = await added(source);
					const read = await source.christmas();
					expect(read.year).toBe(2026);
					expect(read.viewerRole).toBe(who === "gomez" ? "admin" : "member");
					expect(read.gifts.find((g) => g.id === mine.id)).toEqual(mine);
					expect(read.years).toContain(2026);
					expect((await source.christmas(2026)).gifts.find((g) => g.id === mine.id)).toEqual(mine);
				}
			});

			it("refuses a mistake with core's words and writes nothing", async () => {
				const source = await world.open("gomez");
				const before = (await source.christmas()).gifts.length;
				expect(await save(source, { recipient: " ", plannedCents: 0 })).toMatchObject({
					kind: "refused",
					first: "recipient",
				});
				expect((await source.christmas()).gifts.length).toBe(before);
			});

			it("a change from a page that is out of date is stale, a gift that isn't there is gone, no change writes nothing", async () => {
				const source = await world.open("morticia");
				const gift = await added(source);
				expect(await source.saveChristmasGift(edit(gift, { plannedCents: 9_000 }))).toMatchObject({
					kind: "saved",
					change: "edited",
				});
				expect(await source.saveChristmasGift(edit(gift, { plannedCents: 1_000 }))).toMatchObject({
					kind: "stale",
				});
				const fresh = (await source.christmas()).gifts.find((g) => g.id === gift.id);
				if (fresh === undefined) throw new Error("not listed");
				expect(fresh.plannedCents).toBe(9_000);
				expect(await source.saveChristmasGift(edit(fresh))).toMatchObject({ kind: "saved", change: "same" });
				expect(await source.saveChristmasGift(edit(fresh, { id: "xmas-nope" }))).toMatchObject({
					kind: "gone",
				});
			});

			it("marks a gift bought and the price counts only while it is bought", async () => {
				const source = await world.open("gomez");
				const gift = await added(source);
				expect(
					await source.saveChristmasGift(
						edit(gift, { purchasedOn: parseIsoDate("2026-12-02"), actualCents: 7_000 }),
					),
				).toMatchObject({ change: "edited" });
				const bought = (await source.christmas()).gifts.find((g) => g.id === gift.id);
				expect(bought).toMatchObject({ purchasedOn: "2026-12-02", actualCents: 7_000 });
			});

			it("a repeat of one press writes once; the same id for another request is a 409", async () => {
				const source = await world.open("gomez");
				const body = {
					requestId: requestId(),
					year: 2026,
					recipient: "Pugsley",
					item: unique("Chess set"),
					links: [],
					plannedCents: 4_000,
					actualCents: null,
					buyer: "family" as const,
					store: null,
					wrapped: false,
					sent: false,
					purchasedOn: null,
					note: null,
					fundId: null,
				};
				const first = await source.saveChristmasGift(body);
				const rows = (await source.christmas()).gifts.length;
				expect(await source.saveChristmasGift(body)).toEqual(first);
				expect((await source.christmas()).gifts.length).toBe(rows);
				const other = await source.saveChristmasGift({ ...body, item: "Other" }).then(
					() => undefined,
					(e: unknown) => e,
				);
				expect(other).toBeInstanceOf(DataSourceError);
				if (other instanceof DataSourceError) expect(other.status).toBe(409);
			});

			it("removing archives: the gift stays, marked archived, and a second remove is gone", async () => {
				const source = await world.open("morticia");
				const gift = await added(source);
				const body = { requestId: requestId(), year: 2026, basis: christmasBasis(gift) };
				expect(await source.removeChristmasGift(gift.id, body)).toEqual({ kind: "removed" });
				expect((await source.christmas()).gifts.find((g) => g.id === gift.id)?.archived).toBe(true);
				expect(await source.removeChristmasGift(gift.id, { ...body, requestId: requestId() })).toMatchObject({
					kind: "gone",
				});
				expect(
					await source.removeChristmasGift("xmas-nope", { ...body, requestId: requestId() }),
				).toMatchObject({ kind: "gone" });
			});

			it("keeps links, a gift with no price or buyer, and the wrapped and sent ticks; a bad link is refused", async () => {
				const source = await world.open("morticia");
				const gift = await added(source, {
					links: ["example.com/toy"],
					plannedCents: null,
					buyer: null,
					store: "Bulb Barn",
				});
				expect(gift).toMatchObject({
					links: ["https://example.com/toy"],
					store: "Bulb Barn",
					wrapped: false,
				});
				expect(gift.plannedCents).toBeUndefined();
				expect(await source.saveChristmasGift(edit(gift, { wrapped: true, sent: true }))).toMatchObject({
					change: "edited",
				});
				expect((await source.christmas()).gifts.find((g) => g.id === gift.id)).toMatchObject({
					wrapped: true,
					sent: true,
				});
				expect(await save(source, { links: ["javascript:alert(1)"] })).toMatchObject({
					kind: "refused",
					first: "links",
				});
			});

			it("lists a person with no gifts and removes them as the page read them", async () => {
				const source = await world.open("gomez");
				const name = unique("Cousin");
				const added = await source.saveChristmasEntry({
					requestId: requestId(),
					year: 2026,
					entry: { list: "person", name },
				});
				if (added.kind !== "saved") throw new Error("not added");
				expect((await source.christmas()).people).toContainEqual({ id: added.id, year: 2026, name });
				expect(
					await source.saveChristmasEntry({
						requestId: requestId(),
						year: 2026,
						entry: { list: "person", name },
					}),
				).toMatchObject({ kind: "refused" });
				const basis = christmasEntryBasis({ list: "person", name });
				expect(
					await source.removeChristmasEntry(added.id, {
						requestId: requestId(),
						list: "person",
						year: 2026,
						basis,
					}),
				).toEqual({ kind: "removed" });
				expect((await source.christmas()).people.map((p) => p.id)).not.toContain(added.id);
			});

			it("adds, changes and removes a card and a plan, the same from both sources", async () => {
				const source = await world.open("morticia");
				const name = unique("Frump");
				const rows: readonly [ChristmasEntry, ChristmasEntry][] = [
					[
						{
							list: "card",
							name,
							delivery: "email",
							address: "frumps@example.com",
							fromBuyer: null,
							note: null,
							sent: false,
						},
						{
							list: "card",
							name,
							delivery: "shipping",
							address: null,
							fromBuyer: "santa",
							note: "Hand it over",
							sent: true,
						},
					],
					[
						{ list: "plan", day: 12, time: null, what: name, done: false },
						{ list: "plan", day: 13, time: "18:00", what: name, done: true },
					],
				];
				for (const [first, second] of rows) {
					const added = await source.saveChristmasEntry({ requestId: requestId(), year: 2026, entry: first });
					expect(added).toMatchObject({ kind: "saved", change: "created" });
					if (added.kind !== "saved") throw new Error("not added");
					const change = {
						requestId: requestId(),
						year: 2026,
						id: added.id,
						basis: christmasEntryBasis(first),
						entry: second,
					};
					expect(await source.saveChristmasEntry(change)).toMatchObject({ change: "edited" });
					expect(await source.saveChristmasEntry({ ...change, requestId: requestId() })).toMatchObject({
						kind: "stale",
					});
					const view = christmasPage(await source.christmas());
					const listed = [...view.cards.rows, ...view.plans.days.flatMap((d) => d.items)].find(
						(row) => row.id === added.id,
					);
					expect(listed?.entry).toEqual(second);
					expect(
						await source.removeChristmasEntry(added.id, {
							requestId: requestId(),
							list: second.list,
							year: 2026,
							basis: christmasEntryBasis(second),
						}),
					).toEqual({ kind: "removed" });
				}
			});

			it("sets a budget, says when it is the same, and keeps one per buyer", async () => {
				const source = await world.open("morticia");
				const set = (cents: number) =>
					source.setChristmasBudget({ requestId: requestId(), year: 2029, buyer: "family", cents });
				expect(await set(12_300)).toEqual({ kind: "saved", same: false });
				expect(await set(12_300)).toEqual({ kind: "saved", same: true });
				expect(await set(0)).toEqual({ kind: "saved", same: false });
				const budgets = (await source.christmas(2029)).budgets.filter((b) => b.buyer === "family");
				expect(budgets).toEqual([{ buyer: "family", cents: 0 }]);
				expect(await set(100_000_001)).toMatchObject({ kind: "refused" });
			});

			it("only the admin closes a year; bought gifts stay, the rest are archived, and it turns read-only", async () => {
				const member = await world.open("morticia");
				const admin = await world.open("gomez");
				const year = 2030;
				const bought = await added(admin, { year, purchasedOn: parseIsoDate("2026-12-01") });
				const waiting = await added(admin, { year });
				const refusal: unknown = await member.closeChristmasYear({ requestId: requestId(), year }).then(
					() => undefined,
					(e: unknown) => e,
				);
				expect(refusal).toBeInstanceOf(DataSourceError);
				if (refusal instanceof DataSourceError) expect(refusal.status).toBe(403);
				const closed = await admin.closeChristmasYear({ requestId: requestId(), year });
				expect(closed).toMatchObject({ kind: "closed", keptCount: 1, archivedCount: 1 });
				const read = await admin.christmas(year);
				expect(read.closedOn).toBeDefined();
				expect(read.gifts.find((g) => g.id === bought.id)?.archived).toBe(false);
				expect(read.gifts.find((g) => g.id === waiting.id)?.archived).toBe(true);
				expect(await admin.closeChristmasYear({ requestId: requestId(), year })).toMatchObject({
					kind: "already",
				});
				expect(await save(admin, { year })).toMatchObject({ kind: "closed" });
				expect(await admin.saveChristmasGift(edit(bought, { plannedCents: 1 }))).toMatchObject({
					kind: "closed",
				});
				expect(
					await admin.removeChristmasGift(bought.id, {
						requestId: requestId(),
						year,
						basis: christmasBasis(bought),
					}),
				).toMatchObject({ kind: "closed" });
				expect(
					await admin.setChristmasBudget({ requestId: requestId(), year, buyer: "santa", cents: 5 }),
				).toMatchObject({ kind: "closed" });
			});
		});

		describe("the Net worth card: both people read the same figures (MR-640)", () => {
			it("adds up the balances the other pages show", async () => {
				const source = await world.open("gomez");
				const view = netWorthViewSchema.parse(await source.getNetWorth());
				const [dashboard, debts, retirement, college] = await Promise.all([
					source.dashboardSnapshot(),
					source.debts(0),
					source.retirement(),
					source.college(),
				]);
				const group = (name: string) => view.groups.find((g) => g.group === name)?.cents ?? 0;
				const sum = (values: readonly number[]) => values.reduce((total, cents) => total + cents, 0);
				expect(view.state).toBe("figures");
				expect(group("checking")).toBe(dashboard.ledger.openingCents);
				expect(group("debt")).toBe(
					-sum(debts.snapshot.debts.filter((d) => d.status === "active").map((d) => d.balanceCents)),
				);
				expect(group("retirement")).toBe(sum(retirement.snapshot.accounts.map((a) => a.balance?.cents ?? 0)));
				expect(group("college")).toBe(sum(college.snapshot.kids.map((k) => k.balanceCents)));
				expect(view.totalCents).toBe(sum(view.groups.map((g) => g.cents)));
				expect(view.points.at(-1)).toMatchObject({ label: "Today", totalCents: view.totalCents });
			});

			it("is the same for the Member", async () => {
				const admin = await (await world.open("gomez")).getNetWorth();
				const member = await (await world.open("morticia")).getNetWorth();
				expect(member.totalCents).toBe(admin.totalCents);
				expect(member.groups).toEqual(admin.groups);
			});
		});

		describe("failures", () => {
			it("every read and write rejects with a DataSourceError that has words", async () => {
				const source = await world.failing();
				const attempts: Record<string, () => Promise<unknown>> = {
					partnerSnapshot: () => source.partnerSnapshot(),
					dashboardSnapshot: () => source.dashboardSnapshot(),
					getInsights: () => source.getInsights(),
					getYearReview: () => source.getYearReview(),
					getRecap: () => source.getRecap(),
					getNetWorth: () => source.getNetWorth(),
					saveDashboardLayout: () => source.saveDashboardLayout("wide", [{ id: "chart" }]),
					addEntry: () =>
						source.addEntry({ amountCents: 100, note: "x", date: "2026-12-03", requestId: requestId() }),
					addCharge: () =>
						source.addCharge({ amountCents: 100, note: "x", date: "2026-12-03", requestId: requestId() }),
					saveNote: () => source.saveNote({ entryId: "pay-1", amountCents: -1, text: "x" }),
					undo: () => source.undo("entry-x", requestId()),
					christmas: () => source.christmas(),
					saveChristmasGift: () =>
						source.saveChristmasGift({
							requestId: requestId(),
							year: 2026,
							recipient: "Wednesday",
							item: "x",
							links: [],
							plannedCents: 100,
							actualCents: null,
							buyer: "santa",
							store: null,
							wrapped: false,
							sent: false,
							purchasedOn: null,
							note: null,
							fundId: null,
						}),
					saveChristmasEntry: () =>
						source.saveChristmasEntry({
							requestId: requestId(),
							year: 2026,
							entry: { list: "person", name: "x" },
						}),
					removeChristmasEntry: () =>
						source.removeChristmasEntry("x", {
							requestId: requestId(),
							list: "person",
							year: 2026,
							basis: "x",
						}),
					setChristmasBudget: () =>
						source.setChristmasBudget({ requestId: requestId(), year: 2026, buyer: "santa", cents: 1 }),
					flagsSnapshot: () => source.flagsSnapshot(),
					dismissFlag: () => source.dismissFlag("flag-big-charge-zzzzzzzzzzz", requestId()),
					undoDismissFlag: () => source.undoDismissFlag("flag-big-charge-zzzzzzzzzzz", requestId()),
					accountProfile: () => source.accountProfile(),
					saveAccountProfile: () => source.saveAccountProfile({ field: "avatar", avatar: "initials" }),
					addAccountCard: () => source.addAccountCard("4321", requestId()),
					removeAccountCard: () => source.removeAccountCard("card-x"),
					plansSnapshot: () => source.plansSnapshot(),
					writePlan: () => source.writePlan(requestId(), { kind: "close", planId: "plan-x" }),
					ledgerSnapshot: () => source.ledgerSnapshot(),
					searchLedger: () =>
						source.searchLedger({ q: "", tag: "", envelope: "", direction: "any", offset: 0, limit: 10 }),
					bulkFixEnvelopes: () =>
						source.bulkFixEnvelopes({
							requestId: requestId(),
							envelopeId: "",
							lines: [{ id: "entry-x", updatedAt: "v0" }],
						}),
					undoBulkFix: () => source.undoBulkFix({ requestId: requestId(), batchId: "batch-xxxx" }),
					addTransaction: () =>
						source.addTransaction({
							direction: "out",
							amountText: "1",
							note: "x",
							date: "2026-12-03",
							private: false,
							requestId: requestId(),
						}),
					undoTransaction: () => source.undoTransaction("entry-x", requestId()),
					reconcileSnapshot: () => source.reconcileSnapshot(),
					reconcileAction: () =>
						source.reconcileAction({ itemId: "didnt-post:entry-x", action: "skip", requestId: requestId() }),
					moveBetweenEnvelopes: () =>
						source.moveBetweenEnvelopes({ fromEnvelopeId: "shopping", toEnvelopeId: "eatingout", cents: 1 }),
					college: () => source.college(),
					addCollegeKid: () =>
						source.addCollegeKid({
							requestId: requestId(),
							kid: {
								name: "x",
								birthYear: 2015,
								birthMonth: 1,
								goal: "undecided",
								balanceCents: 0,
								balanceAsOf: "2026-12-01",
								monthlyCents: 0,
							},
						}),
					saleEvents: () => source.saleEvents(),
					saveSaleEvent: () =>
						source.saveSaleEvent({
							requestId: requestId(),
							name: "x",
							tag: "xx",
							start: "2027-06-01",
							end: "2027-06-02",
							budgetCents: 100,
						}),
				};
				for (const [method, attempt] of Object.entries(attempts)) {
					const error: unknown = await attempt().then(
						() => undefined,
						(e: unknown) => e,
					);
					expect(error, method).toBeInstanceOf(DataSourceError);
					if (error instanceof DataSourceError) expect(error.message, method).not.toBe("");
				}
			});
		});
	});
}
