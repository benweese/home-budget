import { describe, expect, it } from "vitest";
import { canUndo, UNDO_MESSAGES, type UndoFacts, type UndoRefusal, type UndoViewer } from "../src/index.ts";

const added: UndoFacts = {
	id: "entry-1",
	source: "typed",
	status: "charged",
	confirmed: false,
	createdBy: "morticia",
	createdAt: "2026-12-03T15:00:00.000Z",
	updatedAt: "2026-12-03T15:00:00.000Z",
	archived: false,
};
const morticia: UndoViewer = { id: "morticia", role: "member" };
const gomez: UndoViewer = { id: "gomez", role: "admin" };

describe("canUndo", () => {
	it("the person who added it may undo it while it's untouched; so may the admin", () => {
		expect(canUndo(added, morticia)).toEqual({ ok: true });
		expect(canUndo(added, gomez)).toEqual({ ok: true });
		expect(canUndo({ ...added, status: "planned" }, morticia)).toEqual({ ok: true });
		expect(canUndo({ ...added, createdBy: "gomez" }, gomez)).toEqual({ ok: true });
	});

	const refused = (entry: UndoFacts | undefined, viewer: UndoViewer, reason: UndoRefusal): void => {
		expect(canUndo(entry, viewer)).toEqual({ ok: false, reason, message: UNDO_MESSAGES[reason] });
	};

	it("a Member can't undo someone else's entry", () => {
		refused({ ...added, createdBy: "gomez" }, morticia, "not-yours");
	});

	it("refuses an entry that isn't there or is already archived", () => {
		refused(undefined, gomez, "not-found");
		refused({ ...added, archived: true }, morticia, "already-undone");
		refused({ ...added, archived: true }, gomez, "already-undone");
	});

	it("a Member who didn't add it is told only 'not yours', whatever the entry is (nothing to probe)", () => {
		const rows: (UndoFacts | undefined)[] = [
			undefined,
			{ ...added, createdBy: "gomez" },
			{ ...added, createdBy: "gomez", archived: true },
			{ ...added, createdBy: "gomez", source: "bank" },
			{ ...added, createdBy: null },
			{ ...added, createdBy: "gomez", status: "posted", confirmed: true },
		];
		for (const row of rows) refused(row, morticia, "not-yours");
		// Her own, though, still reads as it is.
		refused({ ...added, archived: true }, morticia, "already-undone");
	});

	it("refuses an entry no person added, even for the admin", () => {
		refused({ ...added, source: "bank" }, gomez, "not-added-by-person");
		refused({ ...added, createdBy: null }, gomez, "not-added-by-person");
		const none: UndoFacts = {
			id: added.id,
			source: added.source,
			status: added.status,
			confirmed: added.confirmed,
			createdAt: added.createdAt,
			updatedAt: added.updatedAt,
			archived: false,
		};
		refused(none, gomez, "not-added-by-person");
	});

	it("refuses a locked entry (Posted and confirmed) before it says changed", () => {
		refused({ ...added, status: "posted", confirmed: true }, morticia, "locked");
		refused({ ...added, status: "posted", confirmed: true }, gomez, "locked");
	});

	it("refuses anything changed since: a new status, a touched row or a later audit line", () => {
		refused({ ...added, status: "pending" }, morticia, "changed");
		refused({ ...added, status: "posted" }, morticia, "changed");
		refused({ ...added, updatedAt: "2026-12-03T15:00:00.001Z" }, morticia, "changed");
		refused({ ...added, changedSince: true }, morticia, "changed");
		expect(canUndo({ ...added, changedSince: false }, morticia)).toEqual({ ok: true });
	});

	it("checks who is asking before it tells what changed", () => {
		refused({ ...added, createdBy: "gomez", status: "posted", confirmed: true }, morticia, "not-yours");
	});

	it("the words are plain and never say her or him", () => {
		for (const message of Object.values(UNDO_MESSAGES))
			expect(message).not.toMatch(/\b(her|him|his|she|he)\b/i);
	});
});
