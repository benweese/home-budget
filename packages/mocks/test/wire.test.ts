import { describe, expect, it } from "vitest";
import {
	dashboardAddCharge,
	partnerAdd,
	partnerCheck,
	partnerMove,
	partnerSaveNote,
} from "@home-budget/core";
import {
	addChargeResultSchema,
	addEntryRequestSchema,
	addChargeRequestSchema,
	dashboardSnapshotSchema,
	ledgerSnapshotSchema,
	MAX_REQUEST_CENTS,
	moveRequestSchema,
	moveResultSchema,
	partnerAddResultSchema,
	partnerSnapshotSchema,
	reconcileActionBodySchema,
	reconcileActionResultSchema,
	reconcileSnapshotSchema,
	saveNoteRequestSchema,
	saveNoteResultSchema,
	undoBodySchema,
	undoResultSchema,
} from "@home-budget/core/wire";
import {
	dashboardSnapshot,
	demoAdminPhone,
	demoNow,
	ledgerSnapshot,
	overSnapshot,
	partnerSnapshot,
	recentSnapshot,
	reconcileSnapshot,
} from "../src/index.ts";

/** What travels: JSON text out and back, the way the Worker answers and the app reads. */
const overTheWire = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

/** Checks at run time that `value` is a plain object, so a test can spread it without a cast. */
function plainObject(value: unknown): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value))
		throw new Error("Expected an object");
	return Object.fromEntries(Object.entries(value));
}

describe("the wire schemas accept exactly what core produces", () => {
	it("Partner's snapshot survives JSON unchanged, for both people", () => {
		for (const who of ["morticia", "gomez"] as const) {
			const snapshot = partnerSnapshot(who);
			expect(partnerSnapshotSchema.parse(overTheWire(snapshot))).toEqual(snapshot);
		}
	});

	it("the Lynx Ledger's snapshot survives JSON unchanged, for both people, and its facts are checked", () => {
		for (const who of ["gomez", "morticia"] as const) {
			const snapshot = ledgerSnapshot(who);
			expect(snapshot.entryFacts.length).toBeGreaterThan(100);
			expect(ledgerSnapshotSchema.parse(overTheWire(snapshot))).toEqual(snapshot);
		}
		const snapshot = ledgerSnapshot("gomez");
		const first = snapshot.entryFacts.at(0);
		// A fact that names an unknown source, or an entry with two sets of facts, is refused.
		expect(
			ledgerSnapshotSchema.safeParse(
				overTheWire({ ...snapshot, entryFacts: [{ ...first, source: "elsewhere" }] }),
			).success,
		).toBe(false);
		expect(
			ledgerSnapshotSchema.safeParse(overTheWire({ ...snapshot, entryFacts: [first, first] })).success,
		).toBe(false);
		const noFacts = plainObject(overTheWire(snapshot));
		delete noFacts["entryFacts"];
		expect(ledgerSnapshotSchema.safeParse(noFacts).success).toBe(false);
		// Not strict: the Worker may say more.
		expect(ledgerSnapshotSchema.safeParse(overTheWire({ ...snapshot, extra: 1 })).success).toBe(true);
	});

	it("the Recently-added facts survive JSON unchanged, for both people", () => {
		for (const who of ["morticia", "gomez"] as const) {
			const snapshot = recentSnapshot(partnerSnapshot(who));
			expect(snapshot.added?.length).toBeGreaterThan(0);
			expect(partnerSnapshotSchema.parse(overTheWire(snapshot))).toEqual(snapshot);
		}
	});

	it("a fact whose moment isn't a date and time, or an entry listed twice, is refused", () => {
		const snapshot = recentSnapshot(partnerSnapshot("morticia"));
		const first = snapshot.added?.at(0);
		const badMoment = overTheWire({ ...snapshot, added: [{ ...first, addedAt: "yesterday" }] });
		expect(partnerSnapshotSchema.safeParse(badMoment).success).toBe(false);
		const twice = overTheWire({ ...snapshot, added: [first, first] });
		expect(partnerSnapshotSchema.safeParse(twice).success).toBe(false);
		// A moment with an offset is fine.
		const offset = overTheWire({ ...snapshot, added: [{ ...first, addedAt: "2026-12-03T10:00:00-05:00" }] });
		expect(partnerSnapshotSchema.safeParse(offset).success).toBe(true);
	});

	it("a fact with a missing field or an odd one is refused", () => {
		const snapshot = recentSnapshot(partnerSnapshot("morticia"));
		const first = snapshot.added?.at(0);
		const broken = overTheWire({ ...snapshot, added: [{ ...first, confirmed: "yes" }] });
		expect(partnerSnapshotSchema.safeParse(broken).success).toBe(false);
	});

	it("the dashboard's snapshot survives JSON unchanged", () => {
		const snapshot = dashboardSnapshot("gomez");
		expect(dashboardSnapshotSchema.parse(overTheWire(snapshot))).toEqual(snapshot);
	});

	it("every kind of answer round-trips: a write, a changed answer, a problem", () => {
		const snapshot = partnerSnapshot("morticia");
		const spend = { amountCents: 4_000, note: "shoes", date: "2026-12-03" };
		const written = partnerAdd(snapshot, spend, demoNow);
		expect(written.kind).toBe("write");
		expect(partnerAddResultSchema.parse(overTheWire(written))).toEqual(written);

		const over = overSnapshot(snapshot);
		const pulled = partnerAdd(
			over,
			{ amountCents: 3_000, note: "snacks", date: "2026-12-03", envelopeId: "groceries" },
			demoNow,
		);
		expect(partnerAddResultSchema.parse(overTheWire(pulled))).toEqual(pulled);
		const check = partnerCheck(
			over,
			{ amountCents: 3_000, note: "snacks", date: "2026-12-03", envelopeId: "groceries" },
			demoNow,
		);
		const offer = check.ok ? check.pulls.at(0) : undefined;
		expect(offer).toBeDefined();
		const changed = partnerAdd(
			snapshot,
			{
				amountCents: 3_000,
				note: "snacks",
				date: "2026-12-03",
				envelopeId: "groceries",
				pull: { fromEnvelopeId: "shopping", cents: 2_000 },
			},
			demoNow,
		);
		expect(partnerAddResultSchema.parse(overTheWire(changed))).toEqual(changed);

		const problem = partnerAdd(snapshot, { ...spend, amountCents: 0 }, demoNow);
		expect(problem.kind).toBe("problem");
		expect(partnerAddResultSchema.parse(overTheWire(problem))).toEqual(problem);

		const charge = dashboardAddCharge(dashboardSnapshot("gomez"), spend, demoNow);
		expect(addChargeResultSchema.parse(overTheWire(charge))).toEqual(charge);
	});

	it("note and move answers round-trip", () => {
		const snapshot = partnerSnapshot("morticia");
		const saved = partnerSaveNote(snapshot, { entryId: "pay-1", amountCents: -2_000, text: "swim" }, demoNow);
		expect(saved.kind).toBe("saved");
		expect(saveNoteResultSchema.parse(overTheWire(saved))).toEqual(saved);
		const moved = partnerMove(
			snapshot,
			{ fromEnvelopeId: "shopping", toEnvelopeId: "groceries", cents: 500 },
			demoNow,
		);
		expect(moved.kind).toBe("write");
		expect(moveResultSchema.parse(overTheWire(moved))).toEqual(moved);
	});
});

describe("the wire schemas refuse what isn't the shape", () => {
	it("a snapshot with a day that isn't a day, or a missing field", () => {
		const snapshot = partnerSnapshot("morticia");
		const bad = overTheWire({ ...snapshot, freshness: { ...snapshot.freshness, bankDate: "2026-02-30" } });
		expect(partnerSnapshotSchema.safeParse(bad).success).toBe(false);
		const without: Record<string, unknown> = { ...snapshot };
		delete without.viewerId;
		expect(partnerSnapshotSchema.safeParse(overTheWire(without)).success).toBe(false);
	});

	it("an optional field is absent or right, never null", () => {
		const snapshot = overTheWire({ ...partnerSnapshot("morticia"), adminSmsLink: null });
		expect(partnerSnapshotSchema.safeParse(snapshot).success).toBe(false);
	});

	it("the text-message link is a ready-made start, and the bare number is never a field", () => {
		const snapshot = partnerSnapshot("morticia");
		expect(snapshot.adminSmsLink).toBe(`sms:${demoAdminPhone}?&body=`);
		expect(Object.keys(snapshot)).not.toContain("adminPhone");
		const ok = (link: unknown) =>
			partnerSnapshotSchema.safeParse(overTheWire({ ...snapshot, adminSmsLink: link })).success;
		expect(ok(`sms:${demoAdminPhone}?&body=`)).toBe(true);
		expect(ok(`sms:${demoAdminPhone}?&body=hello`)).toBe(false);
		expect(ok(`tel:${demoAdminPhone}`)).toBe(false);
		expect(ok("https://example.com/?&body=")).toBe(false);
		expect(ok(demoAdminPhone)).toBe(false);
		// Left out entirely is fine: no link, the message can still be copied.
		const without: Record<string, unknown> = { ...snapshot };
		delete without.adminSmsLink;
		expect(partnerSnapshotSchema.safeParse(overTheWire(without)).success).toBe(true);
	});

	it("a person's avatar is a built-in key or null, never a path or an image", () => {
		const snapshot = partnerSnapshot("morticia");
		const withAvatar = (avatar: unknown) =>
			partnerSnapshotSchema.safeParse(
				overTheWire({ ...snapshot, people: snapshot.people.map((p) => ({ ...p, avatar })) }),
			).success;
		expect(snapshot.people.map((p) => p.avatar)).toEqual(["badge-1", "badge-2"]);
		expect(withAvatar("badge-3")).toBe(true);
		expect(withAvatar(null)).toBe(true);
		expect(withAvatar("badge-9")).toBe(false);
		expect(withAvatar("data:image/png;base64,AAAA")).toBe(false);
		expect(withAvatar(undefined)).toBe(false);
	});

	it("a Member's pull facts are the small shape only: one flag and a time, nothing else allowed", () => {
		const snapshot = partnerSnapshot("morticia");
		const small = { trouble: false, lastLiveOkAt: 1_700_000_000_000 };
		const parse = (freshness: unknown) =>
			partnerSnapshotSchema.safeParse(overTheWire({ ...snapshot, freshness }));
		expect(parse(small).success).toBe(true);
		expect(parse({ trouble: true }).success).toBe(true);
		for (const extra of [
			{ mode: "live" },
			{ needsReauth: false },
			{ lastGoodPullAt: 1 },
			{ bankDate: "2026-12-02" },
		]) {
			expect(parse({ ...small, ...extra }).success).toBe(false);
		}
		const dash = dashboardSnapshot("morticia");
		const dashParse = (freshness: unknown) =>
			dashboardSnapshotSchema.safeParse(overTheWire({ ...dash, freshness }));
		expect(dashParse(small).success).toBe(true);
		expect(dashParse({ ...small, lastFailedAt: 1 }).success).toBe(false);
		// The Admin's full facts still pass, with the last failure.
		expect(dashParse({ ...partnerSnapshot("gomez").freshness, lastFailedAt: 1 }).success).toBe(true);
	});

	it("requests: fractional cents, unknown fields (an owner), a bad request id", () => {
		const good = { amountCents: 100, note: "x", date: "2026-12-03", requestId: "request-0001" };
		expect(addEntryRequestSchema.safeParse(good).success).toBe(true);
		expect(addEntryRequestSchema.safeParse({ ...good, amountCents: 1.5 }).success).toBe(false);
		expect(addEntryRequestSchema.safeParse({ ...good, ownerId: "gomez" }).success).toBe(false);
		expect(addEntryRequestSchema.safeParse({ ...good, createdBy: "gomez" }).success).toBe(false);
		expect(addEntryRequestSchema.safeParse({ ...good, requestId: "short" }).success).toBe(false);
		expect(addEntryRequestSchema.safeParse({ ...good, requestId: "has spaces here" }).success).toBe(false);
		expect(addChargeRequestSchema.safeParse(good).success).toBe(true);
		expect(
			addChargeRequestSchema.safeParse({ ...good, pull: { fromEnvelopeId: "a", cents: 1 } }).success,
		).toBe(false);
		expect(
			saveNoteRequestSchema.safeParse({ entryId: "pay-1", amountCents: -2_000, text: "x" }).success,
		).toBe(true);
		expect(
			moveRequestSchema.safeParse({ fromEnvelopeId: "a", toEnvelopeId: "b", cents: 1, by: "x" }).success,
		).toBe(false);
	});

	it("requests: cents are bounded, either way (a number near the safe-integer limit is refused)", () => {
		const good = { amountCents: 100, note: "x", date: "2026-12-03", requestId: "request-0001" };
		expect(MAX_REQUEST_CENTS).toBe(1_000_000_000);
		expect(addEntryRequestSchema.safeParse({ ...good, amountCents: MAX_REQUEST_CENTS }).success).toBe(true);
		expect(addEntryRequestSchema.safeParse({ ...good, amountCents: MAX_REQUEST_CENTS + 1 }).success).toBe(
			false,
		);
		expect(addEntryRequestSchema.safeParse({ ...good, amountCents: -MAX_REQUEST_CENTS - 1 }).success).toBe(
			false,
		);
		expect(addChargeRequestSchema.safeParse({ ...good, amountCents: Number.MAX_SAFE_INTEGER }).success).toBe(
			false,
		);
		const pull = { fromEnvelopeId: "a", cents: MAX_REQUEST_CENTS + 1 };
		expect(addEntryRequestSchema.safeParse({ ...good, pull }).success).toBe(false);
		expect(
			saveNoteRequestSchema.safeParse({ entryId: "p", amountCents: MAX_REQUEST_CENTS + 1, text: "x" })
				.success,
		).toBe(false);
		expect(
			moveRequestSchema.safeParse({ fromEnvelopeId: "a", toEnvelopeId: "b", cents: MAX_REQUEST_CENTS + 1 })
				.success,
		).toBe(false);
	});
});

describe("the undo and Reconcile button wire shapes", () => {
	it("undo: a strict body with a request id; answers round-trip (undone, and each refusal)", () => {
		expect(undoBodySchema.safeParse({ requestId: "request-0001" }).success).toBe(true);
		expect(undoBodySchema.safeParse({ requestId: "short" }).success).toBe(false);
		expect(undoBodySchema.safeParse({ requestId: "request-0001", entryId: "x" }).success).toBe(false);
		const done = { kind: "undone", entryId: "entry-1", movedBack: true, message: "Undone." };
		expect(undoResultSchema.parse(overTheWire(done))).toEqual(done);
		for (const reason of [
			"not-found",
			"already-undone",
			"not-added-by-person",
			"not-yours",
			"locked",
			"changed",
		]) {
			const refused = { kind: "refused", reason, message: "No." };
			expect(undoResultSchema.parse(overTheWire(refused))).toEqual(refused);
		}
		expect(undoResultSchema.safeParse({ kind: "refused", reason: "because", message: "No." }).success).toBe(
			false,
		);
	});

	it("Reconcile buttons: a strict body naming one of the four buttons; answers round-trip", () => {
		const body = { itemId: "didnt-post:entry-006", action: "still-coming", requestId: "request-0001" };
		expect(reconcileActionBodySchema.safeParse(body).success).toBe(true);
		for (const action of ["skip", "ended", "drop"]) {
			expect(reconcileActionBodySchema.safeParse({ ...body, action }).success).toBe(true);
		}
		expect(reconcileActionBodySchema.safeParse({ ...body, action: "delete" }).success).toBe(false);
		expect(reconcileActionBodySchema.safeParse({ ...body, by: "gomez" }).success).toBe(false);
		const done = { kind: "done", itemId: body.itemId, action: "skip", message: "Skipped." };
		expect(reconcileActionResultSchema.parse(overTheWire(done))).toEqual(done);
		expect(reconcileActionResultSchema.parse({ kind: "refused", message: "No." })).toEqual({
			kind: "refused",
			message: "No.",
		});
	});

	it("the Reconcile page's data survives JSON unchanged in every state, and drops what the page never reads", () => {
		for (const scenario of ["items", "clean", "none", "failed"] as const) {
			const snapshot = reconcileSnapshot(scenario);
			expect(reconcileSnapshotSchema.parse(overTheWire(snapshot))).toEqual(snapshot);
		}
		const withExtras = plainObject(overTheWire(reconcileSnapshot("clean")));
		expect(
			reconcileSnapshotSchema.safeParse({ ...withExtras, note: "the server may say more" }).success,
		).toBe(true);
		expect(reconcileSnapshotSchema.safeParse({ ...withExtras, mode: "paused" }).success).toBe(false);
	});

	it("the Reconcile page's data is refused when a moment isn't a moment or the zone isn't a zone", () => {
		const good = reconcileSnapshot("items");
		expect(good.runs.length).toBeGreaterThan(0);
		expect(good.pulls.length).toBeGreaterThan(0);
		const parses = (snapshot: unknown): boolean => reconcileSnapshotSchema.safeParse(snapshot).success;
		expect(parses(good)).toBe(true);
		expect(parses({ ...good, runs: good.runs.map((r) => ({ ...r, startedAt: "yesterday" })) })).toBe(false);
		expect(parses({ ...good, runs: good.runs.map((r) => ({ ...r, startedAt: "2026-12-03" })) })).toBe(false);
		expect(parses({ ...good, pulls: good.pulls.map((p) => ({ ...p, pulledAt: "3:00 AM" })) })).toBe(false);
		expect(parses({ ...good, timeZone: "Nowhere/Land" })).toBe(false);
		expect(parses({ ...good, timeZone: "" })).toBe(false);
		expect(parses({ ...good, timeZone: "Europe/London" })).toBe(true);
	});
});
