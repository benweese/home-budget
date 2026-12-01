/**
 * One contract, every data source. `describeDataSourceContract` is a list of tests written against the `DataSource`
 * interface and nothing else: the mock runs it in Node (`test/data-source-contract.test.ts`), the API source runs it
 * against the real Worker and a seeded D1 inside workerd (`apps/worker/test/api/data-source-contract.test.ts`). A page
 * that works on one works on the other because both pass this.
 *
 * The household differs (the mock's numbers are made up separately from the seed's), so nothing here asserts a figure:
 * it asserts what a write does, what a read shows afterwards, who sees what, and how failures read.
 */

import { dashboardHome, dateInZone, partnerCheck, partnerHome, recentlyAdded } from "@home-budget/core";
import { dashboardSnapshotSchema, partnerSnapshotSchema } from "@home-budget/core/wire";
import { describe, expect, it } from "vitest";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";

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
				expect(first.plan.entry).toMatchObject({
					amountCents: -1_250,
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

		describe("failures", () => {
			it("every read and write rejects with a DataSourceError that has words", async () => {
				const source = await world.failing();
				const attempts: Record<string, () => Promise<unknown>> = {
					partnerSnapshot: () => source.partnerSnapshot(),
					dashboardSnapshot: () => source.dashboardSnapshot(),
					addEntry: () =>
						source.addEntry({ amountCents: 100, note: "x", date: "2026-12-03", requestId: requestId() }),
					addCharge: () =>
						source.addCharge({ amountCents: 100, note: "x", date: "2026-12-03", requestId: requestId() }),
					saveNote: () => source.saveNote({ entryId: "pay-1", amountCents: -1, text: "x" }),
					undo: () => source.undo("entry-x", requestId()),
					moveBetweenEnvelopes: () =>
						source.moveBetweenEnvelopes({ fromEnvelopeId: "shopping", toEnvelopeId: "eatingout", cents: 1 }),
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
