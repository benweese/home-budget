import { describe, expect, it } from "vitest";
import {
	COLLEGE_DEFAULTS,
	cleanupWizardSnapshot,
	buildMonthlyRecap,
	buildYearReview,
	debtCheck,
	promoReminders,
	netWorthView,
	simulatePayoff,
	type Debt,
	type ForecastEntry,
	type ForecastRecurring,
	dashboardAddCharge,
	MAX_SETTING_TEXT,
	partnerAdd,
	partnerCheck,
	partnerMove,
	partnerSaveNote,
	parseIsoDate,
	planBorrow,
	plannedNeedsOf,
	taxesPage,
	breakdownPage,
} from "@home-budget/core";
import {
	addChargeResultSchema,
	aliasApplyPreviewBodySchema,
	aliasApplyPreviewResultSchema,
	aliasCleanupBodySchema,
	aliasCleanupResultSchema,
	cleanupWizardSnapshotSchema,
	aliasMergeBodySchema,
	aliasMergePreviewBodySchema,
	aliasMergePreviewResultSchema,
	aliasMergeResultSchema,
	aliasRemoveBodySchema,
	aliasRemoveResultSchema,
	aliasSaveBodySchema,
	aliasSaveResultSchema,
	aliasesSnapshotSchema,
	cardEndBodySchema,
	cardEndResultSchema,
	cardRemoveBodySchema,
	cardRemoveResultSchema,
	cardSaveBodySchema,
	cardSaveResultSchema,
	cardsSnapshotSchema,
	definedTagsListSchema,
	pickerTagOf,
	tagArchiveBodySchema,
	tagArchiveResultSchema,
	tagSaveBodySchema,
	tagSaveResultSchema,
	saleEventSaveBodySchema,
	saleEventSaveResultSchema,
	saleEventsPageSchema,
	tagsSnapshotSchema,
	plannedCostsDataSchema,
	christmasDataSchema,
	collegeAssumptionsBodySchema,
	collegeAssumptionsResultSchema,
	collegeKidCreateBodySchema,
	collegeKidEditBodySchema,
	collegeKidRemoveBodySchema,
	collegeKidResultSchema,
	collegeResponseSchema,
	christmasSaveBodySchema,
	christmasSaveResultSchema,
	christmasRemoveBodySchema,
	christmasRemoveResultSchema,
	christmasBudgetBodySchema,
	christmasBudgetResultSchema,
	christmasCloseBodySchema,
	christmasCloseResultSchema,
	christmasEntryBodySchema,
	christmasEntryResultSchema,
	christmasEntryRemoveBodySchema,
	christmasEntryRemoveResultSchema,
	remindersDataSchema,
	reminderSaveBodySchema,
	reminderSaveResultSchema,
	reminderDoneBodySchema,
	reminderDoneResultSchema,
	reminderRemoveBodySchema,
	reminderRemoveResultSchema,
	receiptFileSchema,
	receiptReadBodySchema,
	receiptReadResultSchema,
	receiptRemoveBodySchema,
	receiptRemoveResultSchema,
	receiptSaveBodySchema,
	receiptSaveResultSchema,
	receiptUploadBodySchema,
	receiptUploadResultSchema,
	receiptsDataSchema,
	plannedRemoveBodySchema,
	plannedRemoveResultSchema,
	plannedSaveBodySchema,
	plannedSaveResultSchema,
	recurringEndBodySchema,
	recurringEndResultSchema,
	recurringRemoveBodySchema,
	recurringRemoveResultSchema,
	recurringSaveBodySchema,
	recurringSaveResultSchema,
	recurringSnapshotSchema,
	envelopeChangeBodySchema,
	envelopeChangeResultSchema,
	envelopeSaveBodySchema,
	envelopeSaveResultSchema,
	envelopesSnapshotSchema,
	movementRemoveBodySchema,
	movementRemoveResultSchema,
	movementSaveBodySchema,
	movementSaveResultSchema,
	movementsSnapshotSchema,
	addEntryRequestSchema,
	addChargeRequestSchema,
	dashboardSnapshotSchema,
	ledgerSnapshotSchema,
	lineNoteAnswerSchema,
	lineNoteBodySchema,
	MAX_REQUEST_CENTS,
	moveRequestSchema,
	moveResultSchema,
	partnerAddResultSchema,
	partnerSnapshotSchema,
	reconcileActionBodySchema,
	reconcileActionResultSchema,
	reconcileSnapshotSchema,
	reconcileUndoBodySchema,
	reconcileUndoResultSchema,
	auditHistoryPageSchema,
	auditHistoryQuerySchema,
	undoOfferSchema,
	saveNoteRequestSchema,
	saveNoteResultSchema,
	settingEditBodySchema,
	settingEditResultSchema,
	settingOffBodySchema,
	settingRemoveBodySchema,
	settingRemoveResultSchema,
	settingSaveBodySchema,
	settingSaveResultSchema,
	settingsSnapshotSchema,
	undoBodySchema,
	undoResultSchema,
	recapViewSchema,
	yearReviewViewSchema,
	breakdownPageSchema,
	breakdownParamsOf,
	breakdownQuerySchema,
	borrowCommitBodySchema,
	borrowCommitResultSchema,
	borrowPlanSchema,
	debtInputSchema,
	debtSchema,
	debtsSnapshotSchema,
	payoffResultSchema,
	promoReminderSchema,
	taxItemArchiveBodySchema,
	taxItemCreateBodySchema,
	taxItemEditBodySchema,
	taxItemSchema,
	taxItemStatusBodySchema,
	taxItemValuesBodySchema,
	taxValuesSchema,
	taxWriteResultSchema,
	taxYearAsideBodySchema,
	taxYearCreateBodySchema,
	taxYearEditBodySchema,
	taxesQuerySchema,
	taxesResponseSchema,
	taxesSnapshotSchema,
	worksheetSchema,
	retirementAccountCreateBodySchema,
	retirementEstimateBodySchema,
	netWorthViewSchema,
	retirementProfileBodySchema,
	retirementResponseSchema,
	retirementWriteResultSchema,
} from "@home-budget/core/wire";
import {
	aliases,
	bankLineWords,
	envelopes,
	movementRows,
	settings,
	aliasesSnapshot,
	cardsSnapshot,
	saleEventContext,
	saleEventsPageView,
	tagsSnapshot,
	recurringSnapshot,
	envelopesSnapshot,
	movementsSnapshot,
	auditHistoryLines,
	dashboardSnapshot,
	demoAdminPhone,
	demoNow,
	ledgerSnapshot,
	overSnapshot,
	demoToday,
	partnerSnapshot,
	recentSnapshot,
	reconcileSnapshot,
	settingsSnapshot,
	cleanupWizardLines,
	cleanupWizardRead,
	plannedCostFixtures,
	christmasFixtures,
	collegeScenario,
	COLLEGE_SCENARIOS,
	receiptChargeFixtures,
	receiptFixtures,
	reminderFixtures,
	recapInput,
	taxItems2025,
	taxesSnapshot,
	retirementFixture,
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

	it("a person's note rides in the facts and the note's request and answer are checked (MR-270)", () => {
		const snapshot = ledgerSnapshot("gomez");
		const [first] = snapshot.entryFacts;
		if (first === undefined) throw new Error("the demo has facts");
		const noted = { ...snapshot, entryFacts: [{ ...first, userNote: "Team coffee #xmas" }] };
		expect(ledgerSnapshotSchema.parse(overTheWire(noted))).toEqual(noted);
		const tooLong = { ...snapshot, entryFacts: [{ ...first, userNote: "a".repeat(201) }] };
		expect(ledgerSnapshotSchema.safeParse(overTheWire(tooLong)).success).toBe(false);
		expect(lineNoteBodySchema.safeParse({ note: "Hi", requestId: "request-0001" }).success).toBe(true);
		expect(lineNoteBodySchema.safeParse({ note: "Hi", requestId: "request-0001", extra: 1 }).success).toBe(
			false,
		);
		expect(lineNoteBodySchema.safeParse({ note: "a".repeat(801), requestId: "request-0001" }).success).toBe(
			false,
		);
		const kept = { ok: true, note: "Hi", repeat: false, message: "Note saved." };
		expect(lineNoteAnswerSchema.parse(kept)).toEqual(kept);
		expect(lineNoteAnswerSchema.parse({ ok: false, message: "No." })).toEqual({ ok: false, message: "No." });
		expect(lineNoteAnswerSchema.safeParse({ ok: true, note: "Hi" }).success).toBe(false);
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
		// The lender's name has the Settings editor's cap (the Worker leaves a longer one out, so this never fires live).
		const named = (name: string) =>
			dashboardSnapshotSchema.safeParse(overTheWire({ ...snapshot, familyLenderName: name })).success;
		expect(named("A".repeat(MAX_SETTING_TEXT))).toBe(true);
		expect(named("A".repeat(MAX_SETTING_TEXT + 1))).toBe(false);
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

	it("the Reconcile page's undo offer survives JSON in every state, and a run's undone date comes with it", () => {
		for (const scenario of ["items", "clean", "none", "failed", "undone"] as const) {
			const snapshot = reconcileSnapshot(scenario);
			expect(snapshot.undo).toBeDefined();
			expect(undoOfferSchema.parse(overTheWire(snapshot.undo))).toEqual(snapshot.undo);
			expect(reconcileSnapshotSchema.parse(overTheWire(snapshot))).toEqual(snapshot);
		}
		expect(reconcileSnapshot("undone").runs.some((r) => r.undoneAt !== undefined)).toBe(true);
	});

	it("Undo (MR-370): a strict body with a request id and the run the question named; answers round-trip; a refusal names one of three reasons", () => {
		const body = { requestId: "request-0001", runId: "run-1" };
		expect(reconcileUndoBodySchema.safeParse(body).success).toBe(true);
		expect(reconcileUndoBodySchema.safeParse({ ...body, extra: 1 }).success).toBe(false);
		// Both are required: a press that names no run can't be checked against the newest one.
		expect(reconcileUndoBodySchema.safeParse({ requestId: "request-0001" }).success).toBe(false);
		expect(reconcileUndoBodySchema.safeParse({ runId: "run-1" }).success).toBe(false);
		expect(reconcileUndoBodySchema.safeParse({}).success).toBe(false);
		const done = { kind: "done", reverted: 2, leftEdited: 1, leftGone: 0, message: "Done." } as const;
		expect(reconcileUndoResultSchema.parse(overTheWire(done))).toEqual(done);
		for (const reason of ["nothing", "already", "stale"] as const) {
			const refused = { kind: "refused", reason, message: "No." } as const;
			expect(reconcileUndoResultSchema.parse(overTheWire(refused))).toEqual(refused);
		}
		expect(
			reconcileUndoResultSchema.safeParse({ kind: "refused", reason: "other", message: "No." }).success,
		).toBe(false);
	});

	it("the change history (MR-371): the query has defaults and limits; the page round-trips and carries nothing but facts", () => {
		expect(auditHistoryQuerySchema.parse({})).toEqual({ area: "all", skip: 0 });
		expect(auditHistoryQuerySchema.parse({ area: "rules", skip: "25" })).toEqual({ area: "rules", skip: 25 });
		expect(auditHistoryQuerySchema.safeParse({ area: "money" }).success).toBe(false);
		expect(auditHistoryQuerySchema.safeParse({ skip: "-1" }).success).toBe(false);
		const lines = auditHistoryLines();
		const page = { lines: lines.slice(0, 25), total: lines.length, hasMore: true };
		expect(auditHistoryPageSchema.parse(overTheWire(page))).toEqual(page);
		const first = page.lines.at(0);
		if (first === undefined) throw new Error("no lines");
		const sneaky = { ...page, lines: [{ ...first, note: "a memo" }] };
		expect(JSON.stringify(auditHistoryPageSchema.parse(overTheWire(sneaky)))).not.toContain("memo");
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

describe("the Aliases page on the wire", () => {
	it("every state of the snapshot survives JSON unchanged", () => {
		for (const scenario of ["list", "empty", "problems"] as const) {
			const snapshot = aliasesSnapshot(scenario);
			expect(aliasesSnapshotSchema.parse(overTheWire(snapshot))).toEqual(snapshot);
		}
	});

	it("carries a store's numbers, and refuses numbers that make no sense", () => {
		const snapshot = aliasesSnapshot();
		expect(snapshot.varying?.length).toBe(1);
		const bad = plainObject(overTheWire(snapshot));
		const parses = (varying: unknown): boolean =>
			aliasesSnapshotSchema.safeParse({ ...bad, varying }).success;
		expect(parses(overTheWire(snapshot.varying))).toBe(true);
		expect(parses([{ ...plainObject(overTheWire(snapshot.varying?.at(0))), count: -1 }])).toBe(false);
		expect(parses([{ ...plainObject(overTheWire(snapshot.varying?.at(0))), months: "none" }])).toBe(false);
		expect(parses([{ ...plainObject(overTheWire(snapshot.varying?.at(0))), lowestCents: null }])).toBe(false);
	});

	it("refuses a snapshot with a money movement kind that doesn't exist", () => {
		const bad = plainObject(overTheWire(aliasesSnapshot()));
		expect(
			aliasesSnapshotSchema.safeParse({ ...bad, movements: [{ match: "x", moneyIn: "free money" }] }).success,
		).toBe(false);
	});

	it("takes a save with or without a row id, and nothing extra", () => {
		const body = { requestId: "r1", match: "Cobweb", merchant: "Cobweb Box", cardPayment: false, notes: "" };
		expect(aliasSaveBodySchema.safeParse(body).success).toBe(true);
		expect(
			aliasSaveBodySchema.safeParse({ ...body, id: "alias-1", envelopeId: "groceries", owner: "gomez" })
				.success,
		).toBe(true);
		expect(aliasSaveBodySchema.safeParse({ ...body, extra: 1 }).success).toBe(false);
		expect(aliasSaveBodySchema.safeParse({ ...body, requestId: "" }).success).toBe(false);
		expect(aliasSaveBodySchema.safeParse({ ...body, cardPayment: "yes" }).success).toBe(false);
		expect(aliasSaveBodySchema.safeParse({ ...body, match: "x".repeat(801) }).success).toBe(false);
		// A Match may hold several spellings: the schema allows twice the 400 the form checks, so the form's own words are what a person reads.
		expect(aliasSaveBodySchema.safeParse({ ...body, match: "x".repeat(800) }).success).toBe(true);
		// A new row's id is made from the request id, and an id is at most 64 characters: 54 plus the Worker's prefix.
		expect(aliasSaveBodySchema.safeParse({ ...body, requestId: "r".repeat(54) }).success).toBe(true);
		expect(aliasSaveBodySchema.safeParse({ ...body, requestId: "r".repeat(55) }).success).toBe(false);
	});

	it("takes an apply on a save, and refuses a bad one", () => {
		const body = { requestId: "r1", match: "Cobweb", merchant: "Cobweb Box", cardPayment: false, notes: "" };
		const apply = { asOf: "2026-12-03T15:00:00.000Z", count: 3 };
		expect(aliasSaveBodySchema.safeParse({ ...body, apply }).success).toBe(true);
		expect(aliasSaveBodySchema.safeParse({ ...body, apply: { ...apply, count: 0 } }).success).toBe(false);
		expect(aliasSaveBodySchema.safeParse({ ...body, apply: { ...apply, count: 201 } }).success).toBe(false);
		expect(aliasSaveBodySchema.safeParse({ ...body, apply: { ...apply, count: 200 } }).success).toBe(true);
		expect(aliasSaveBodySchema.safeParse({ ...body, apply: { ...apply, count: 1.5 } }).success).toBe(false);
		expect(aliasSaveBodySchema.safeParse({ ...body, apply: { ...apply, asOf: "" } }).success).toBe(false);
		expect(aliasSaveBodySchema.safeParse({ ...body, apply: { ...apply, extra: 1 } }).success).toBe(false);
		const applied = {
			applied: 2,
			skipped: 1,
			rest: 0,
			words: "2 applied, 1 changed meanwhile and was skipped.",
		};
		expect(aliasSaveResultSchema.safeParse({ kind: "saved", id: "alias-9", applied }).success).toBe(true);
		expect(
			aliasSaveResultSchema.safeParse({ kind: "saved", id: "alias-9", applied: { ...applied, rest: -1 } })
				.success,
		).toBe(false);
	});

	it("takes a preview of the question and reads its three answers", () => {
		const body = { match: "Cobweb", merchant: "Cobweb Box", cardPayment: false, notes: "" };
		expect(aliasApplyPreviewBodySchema.safeParse(body).success).toBe(true);
		expect(aliasApplyPreviewBodySchema.safeParse({ ...body, id: "alias-1", again: true }).success).toBe(true);
		expect(aliasApplyPreviewBodySchema.safeParse({ ...body, requestId: "r1" }).success).toBe(false);
		const preview = {
			kind: "preview",
			asOf: "2026-12-03T15:00:00.000Z",
			count: 1,
			total: 1,
			rest: 0,
			question: "Also apply to 1 earlier entry?",
			sample: ["Tue, Dec 1: x"],
			sampleMore: "",
			heldWords: [],
			capWords: "",
		};
		expect(aliasApplyPreviewResultSchema.safeParse(preview).success).toBe(true);
		expect(aliasApplyPreviewResultSchema.safeParse({ ...preview, count: -1 }).success).toBe(false);
		expect(
			aliasApplyPreviewResultSchema.safeParse({ kind: "refused", errors: { match: "No." }, first: "match" })
				.success,
		).toBe(true);
		expect(aliasApplyPreviewResultSchema.safeParse({ kind: "gone", message: "Gone." }).success).toBe(true);
		expect(aliasApplyPreviewResultSchema.safeParse({ kind: "other" }).success).toBe(false);
	});

	it("takes a merge, with or without the apply, and reads its answers (MR-175)", () => {
		const body = { requestId: "r1", ids: ["a", "b"], keepId: "a", merchant: "Funko", removeCovered: true };
		expect(aliasMergeBodySchema.safeParse(body).success).toBe(true);
		expect(aliasMergeBodySchema.safeParse({ ...body, envelopeId: "hobbies", owner: "gomez" }).success).toBe(
			true,
		);
		const apply = { asOf: "2026-12-03T15:00:00.000Z", count: 3 };
		expect(aliasMergeBodySchema.safeParse({ ...body, apply }).success).toBe(true);
		expect(aliasMergeBodySchema.safeParse({ ...body, apply: { ...apply, count: 201 } }).success).toBe(false);
		expect(aliasMergeBodySchema.safeParse({ ...body, apply: { ...apply, count: 0 } }).success).toBe(false);
		expect(aliasMergeBodySchema.safeParse({ ...body, requestId: "" }).success).toBe(false);
		expect(aliasMergeBodySchema.safeParse({ ...body, extra: 1 }).success).toBe(false);
		expect(aliasMergeBodySchema.safeParse({ ...body, removeCovered: "yes" }).success).toBe(false);
		expect(aliasMergeBodySchema.safeParse({ ...body, ids: [""] }).success).toBe(false);
		// Core says "Pick at least 2" in words, so the body may carry fewer; it may not be huge.
		expect(aliasMergeBodySchema.safeParse({ ...body, ids: [] }).success).toBe(true);
		expect(
			aliasMergeBodySchema.safeParse({ ...body, ids: Array.from({ length: 201 }, () => "a") }).success,
		).toBe(false);
		expect(aliasMergeBodySchema.safeParse({ ...body, merchant: "x".repeat(161) }).success).toBe(false);
		// The preview takes the request without the press's id.
		const { requestId, ...request } = body;
		expect(requestId).toBe(body.requestId);
		expect(aliasMergePreviewBodySchema.safeParse(request).success).toBe(true);
		expect(aliasMergePreviewBodySchema.safeParse({ ...request, again: true }).success).toBe(true);
		expect(aliasMergePreviewBodySchema.safeParse(body).success).toBe(false);
		const applied = { applied: 2, skipped: 0, rest: 0, words: "Applied to 2 entries." };
		expect(
			aliasMergeResultSchema.safeParse({ kind: "merged", id: "a", removed: 1, changed: 2 }).success,
		).toBe(true);
		expect(
			aliasMergeResultSchema.safeParse({ kind: "merged", id: "a", removed: 1, changed: 2, applied }).success,
		).toBe(true);
		expect(
			aliasMergeResultSchema.safeParse({ kind: "merged", id: "a", removed: -1, changed: 2 }).success,
		).toBe(false);
		expect(
			aliasMergeResultSchema.safeParse({ kind: "refused", errors: { ids: "No." }, first: "ids" }).success,
		).toBe(true);
		expect(
			aliasMergeResultSchema.safeParse({ kind: "refused", errors: { match: "No." }, first: "ids" }).success,
		).toBe(false);
		expect(aliasMergeResultSchema.safeParse({ kind: "gone", message: "Gone." }).success).toBe(true);
		expect(aliasMergePreviewResultSchema.safeParse({ kind: "gone", message: "Gone." }).success).toBe(true);
		expect(
			aliasMergePreviewResultSchema.safeParse({ kind: "refused", errors: { keep: "No." }, first: "keep" })
				.success,
		).toBe(true);
		expect(aliasMergePreviewResultSchema.safeParse({ kind: "other" }).success).toBe(false);
		expect(
			aliasMergePreviewResultSchema.safeParse({
				kind: "preview",
				asOf: "2026-12-03T15:00:00.000Z",
				count: 1,
				total: 1,
				rest: 0,
				question: "Also apply to 1 earlier entry?",
				sample: [],
				sampleMore: "",
				heldWords: [],
				capWords: "",
			}).success,
		).toBe(true);
	});

	it("takes a remove with only the press's id", () => {
		expect(aliasRemoveBodySchema.safeParse({ requestId: "r2" }).success).toBe(true);
		expect(aliasRemoveBodySchema.safeParse({}).success).toBe(false);
		expect(aliasRemoveBodySchema.safeParse({ requestId: "r2", id: "a" }).success).toBe(false);
	});

	it("reads each answer, and refuses a refusal naming a field that isn't on the form", () => {
		expect(aliasSaveResultSchema.safeParse({ kind: "saved", id: "alias-9" }).success).toBe(true);
		expect(
			aliasSaveResultSchema.safeParse({ kind: "refused", errors: { match: "No." }, first: "match" }).success,
		).toBe(true);
		expect(aliasSaveResultSchema.safeParse({ kind: "gone", message: "Gone." }).success).toBe(true);
		expect(
			aliasSaveResultSchema.safeParse({ kind: "refused", errors: { colour: "No." }, first: "match" }).success,
		).toBe(false);
		expect(aliasRemoveResultSchema.safeParse({ kind: "removed" }).success).toBe(true);
		expect(aliasRemoveResultSchema.safeParse({ kind: "gone", message: "Gone." }).success).toBe(true);
		expect(aliasRemoveResultSchema.safeParse({ kind: "saved" }).success).toBe(false);
	});
});

describe("the Sale events section on the wire", () => {
	it("every state of the page survives JSON unchanged, for the admin (with the form's data) and a member (without)", () => {
		for (const scenario of ["list", "empty"] as const) {
			const admin = { view: saleEventsPageView(scenario, true), form: saleEventContext() };
			expect(saleEventsPageSchema.parse(overTheWire(admin))).toEqual(admin);
			const member = { view: saleEventsPageView(scenario, false) };
			expect(saleEventsPageSchema.parse(overTheWire(member))).toEqual(member);
		}
	});

	it("refuses a page with a status that doesn't exist, a day that isn't a day or a percent past 100", () => {
		const good = plainObject(overTheWire({ view: saleEventsPageView("list", false) }));
		expect(saleEventsPageSchema.safeParse(good).success).toBe(true);
		const view = plainObject(good["view"]);
		const row = plainObject(Array.isArray(view["rows"]) ? view["rows"][0] : undefined);
		const withRow = (over: Record<string, unknown>) => ({ view: { ...view, rows: [{ ...row, ...over }] } });
		expect(saleEventsPageSchema.safeParse(withRow({ status: "mystery" })).success).toBe(false);
		expect(saleEventsPageSchema.safeParse(withRow({ usedPercent: 101 })).success).toBe(false);
		expect(
			saleEventsPageSchema.safeParse(withRow({ fields: { ...plainObject(row["fields"]), start: "soon" } }))
				.success,
		).toBe(false);
	});

	it("takes a save with the press's id and nothing extra, and every answer kind", () => {
		const save = {
			requestId: "r1",
			name: "Cyber Week",
			tag: "cyber-week",
			start: "2026-12-01",
			end: "2026-12-07",
			budgetCents: 15000,
		};
		expect(saleEventSaveBodySchema.safeParse(save).success).toBe(true);
		expect(saleEventSaveBodySchema.safeParse({ ...save, id: "sale-1", basis: "b" }).success).toBe(true);
		expect(saleEventSaveBodySchema.safeParse({ ...save, extra: 1 }).success).toBe(false);
		expect(saleEventSaveBodySchema.safeParse({ ...save, budgetCents: 1.5 }).success).toBe(false);
		expect(saleEventSaveBodySchema.safeParse({ ...save, budgetCents: -1 }).success).toBe(false);
		for (const answer of [
			{ kind: "saved", id: "sale-1", change: "created" },
			{ kind: "refused", errors: { budget: "No." }, first: "budget" },
			{ kind: "stale", message: "Changed." },
			{ kind: "gone", message: "Gone." },
		]) {
			expect(saleEventSaveResultSchema.parse(answer)).toEqual(answer);
		}
		expect(
			saleEventSaveResultSchema.safeParse({ kind: "refused", errors: { colour: "No." }, first: "name" })
				.success,
		).toBe(false);
		expect(saleEventSaveResultSchema.safeParse({ kind: "saved", id: "x", change: "deleted" }).success).toBe(
			false,
		);
	});
});

describe("the Tags page on the wire", () => {
	it("every state of the snapshot survives JSON unchanged, and the pickers' list is the same rows", () => {
		for (const scenario of ["list", "empty", "problems"] as const) {
			const snapshot = tagsSnapshot(scenario);
			expect(tagsSnapshotSchema.parse(overTheWire(snapshot))).toEqual(snapshot);
			expect(definedTagsListSchema.parse(overTheWire({ tags: snapshot.tags.map(pickerTagOf) }))).toEqual({
				tags: snapshot.tags.map(pickerTagOf),
			});
			// A row that still carries the admin's note is refused: the picker's shape has no room for it.
			expect(definedTagsListSchema.safeParse(overTheWire({ tags: snapshot.tags })).success).toBe(
				snapshot.tags.length === 0,
			);
		}
	});

	it("refuses a snapshot with a word kind that doesn't exist or a count of zero", () => {
		const good = plainObject(overTheWire(tagsSnapshot()));
		expect(tagsSnapshotSchema.safeParse(good).success).toBe(true);
		expect(tagsSnapshotSchema.safeParse({ ...good, words: [{ tag: "x", kind: "mystery" }] }).success).toBe(
			false,
		);
		expect(tagsSnapshotSchema.safeParse({ ...good, unlisted: [{ name: "x", count: 0 }] }).success).toBe(
			false,
		);
		expect(tagsSnapshotSchema.safeParse({ ...good, tags: [{ id: "t", name: "x" }] }).success).toBe(false);
	});

	it("takes a save and an archive with the press's id and nothing extra", () => {
		const save = { requestId: "r1", name: "pets", label: "Pets", note: "" };
		expect(tagSaveBodySchema.safeParse(save).success).toBe(true);
		expect(tagSaveBodySchema.safeParse({ ...save, id: "tag-1", basis: "b" }).success).toBe(true);
		expect(tagSaveBodySchema.safeParse({ ...save, extra: 1 }).success).toBe(false);
		expect(tagSaveBodySchema.safeParse({ ...save, requestId: "" }).success).toBe(false);
		const archive = { requestId: "r2", basis: "b", archived: true };
		expect(tagArchiveBodySchema.safeParse(archive).success).toBe(true);
		expect(tagArchiveBodySchema.safeParse({ ...archive, archived: "yes" }).success).toBe(false);
		expect(tagArchiveBodySchema.safeParse({ ...archive, extra: 1 }).success).toBe(false);
	});

	it("reads each answer a save or an archive can give, and nothing else", () => {
		for (const answer of [
			{ kind: "saved", id: "tag-1", change: "created" },
			{ kind: "refused", errors: { name: "Words." }, first: "name" },
			{ kind: "stale", message: "Changed." },
			{ kind: "gone", message: "Gone." },
		]) {
			expect(tagSaveResultSchema.safeParse(answer).success).toBe(true);
		}
		expect(tagSaveResultSchema.safeParse({ kind: "saved", id: "t", change: "deleted" }).success).toBe(false);
		expect(
			tagSaveResultSchema.safeParse({ kind: "refused", errors: { colour: "x" }, first: "name" }).success,
		).toBe(false);
		expect(tagArchiveResultSchema.safeParse({ kind: "archived", archived: false, same: true }).success).toBe(
			true,
		);
		expect(tagArchiveResultSchema.safeParse({ kind: "saved" }).success).toBe(false);
	});
});

describe("the Cards page on the wire", () => {
	it("every state of the snapshot survives JSON unchanged", () => {
		for (const scenario of ["list", "empty", "problems"] as const) {
			const snapshot = cardsSnapshot(scenario);
			expect(cardsSnapshotSchema.parse(overTheWire(snapshot))).toEqual(snapshot);
		}
	});

	it("refuses a snapshot with a day that isn't a day or a money movement kind that doesn't exist", () => {
		const good = plainObject(overTheWire(cardsSnapshot()));
		expect(cardsSnapshotSchema.safeParse(good).success).toBe(true);
		expect(cardsSnapshotSchema.safeParse({ ...good, today: "soon" }).success).toBe(false);
		expect(
			cardsSnapshotSchema.safeParse({
				...good,
				cards: [{ id: "c", last4: "1111", owner: "x", from: "x", notes: "" }],
			}).success,
		).toBe(false);
		expect(
			cardsSnapshotSchema.safeParse({ ...good, movements: [{ match: "x", moneyIn: "free money" }] }).success,
		).toBe(false);
	});

	it("takes a save with the press's id, nothing extra, and an id short enough to make a row id from", () => {
		const body = { requestId: "r1", last4: "4242", owner: "gomez", notes: "" };
		expect(cardSaveBodySchema.safeParse(body).success).toBe(true);
		expect(
			cardSaveBodySchema.safeParse({
				...body,
				id: "card-1",
				basis: "[]",
				from: "2026-12-04",
				to: "2027-01-31",
			}).success,
		).toBe(true);
		expect(cardSaveBodySchema.safeParse({ ...body, extra: 1 }).success).toBe(false);
		expect(cardSaveBodySchema.safeParse({ ...body, requestId: "" }).success).toBe(false);
		expect(cardSaveBodySchema.safeParse({ ...body, from: "soon" }).success).toBe(false);
		expect(cardSaveBodySchema.safeParse({ ...body, notes: "x".repeat(401) }).success).toBe(false);
		expect(cardSaveBodySchema.safeParse({ ...body, notes: "x".repeat(400) }).success).toBe(true);
		expect(cardSaveBodySchema.safeParse({ ...body, requestId: "r".repeat(50) }).success).toBe(true);
		expect(cardSaveBodySchema.safeParse({ ...body, requestId: "r".repeat(51) }).success).toBe(false);
		expect(cardSaveBodySchema.safeParse({ ...body, last4: "1".repeat(21) }).success).toBe(false);
	});

	it("takes an end (a day or null) and a remove with the press's id and what the page saw", () => {
		const end = { requestId: "r2", basis: "[1]", on: "2026-12-31" };
		expect(cardEndBodySchema.safeParse(end).success).toBe(true);
		expect(cardEndBodySchema.safeParse({ ...end, on: null }).success).toBe(true);
		expect(cardEndBodySchema.safeParse({ ...end, on: "" }).success).toBe(false);
		expect(cardEndBodySchema.safeParse({ ...end, on: "soon" }).success).toBe(false);
		expect(cardEndBodySchema.safeParse({ requestId: "r2", on: "2026-12-31" }).success).toBe(false);
		expect(cardRemoveBodySchema.safeParse({ requestId: "r2", basis: "[1]" }).success).toBe(true);
		expect(cardRemoveBodySchema.safeParse({ requestId: "r2" }).success).toBe(false);
		expect(cardRemoveBodySchema.safeParse({ requestId: "r2", basis: "[1]", id: "a" }).success).toBe(false);
	});

	it("reads each answer, and refuses one that isn't an answer", () => {
		const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) =>
			schema.safeParse(value).success;
		expect(ok(cardSaveResultSchema, { kind: "saved", id: "card-1", change: "created" })).toBe(true);
		expect(ok(cardSaveResultSchema, { kind: "saved", id: "card-1", change: "sideways" })).toBe(false);
		expect(ok(cardSaveResultSchema, { kind: "refused", errors: { last4: "No." }, first: "last4" })).toBe(
			true,
		);
		expect(ok(cardSaveResultSchema, { kind: "refused", errors: { colour: "No." }, first: "last4" })).toBe(
			false,
		);
		expect(ok(cardSaveResultSchema, { kind: "stale", message: "Old." })).toBe(true);
		expect(ok(cardSaveResultSchema, { kind: "gone", message: "Gone." })).toBe(true);
		expect(ok(cardEndResultSchema, { kind: "ended", on: "2026-12-31", same: false })).toBe(true);
		expect(ok(cardEndResultSchema, { kind: "ended", on: null, same: true })).toBe(true);
		expect(ok(cardEndResultSchema, { kind: "ended", on: "2026-12-31" })).toBe(false);
		expect(ok(cardEndResultSchema, { kind: "refused", message: "No." })).toBe(true);
		expect(ok(cardRemoveResultSchema, { kind: "removed" })).toBe(true);
		expect(ok(cardRemoveResultSchema, { kind: "stale", message: "Old." })).toBe(true);
		expect(ok(cardRemoveResultSchema, { kind: "unknown" })).toBe(false);
	});
});

describe("the Recurring items page on the wire", () => {
	it("every state of the snapshot survives JSON unchanged", () => {
		for (const scenario of ["list", "empty", "problems", "history", "subscriptions"] as const) {
			const snapshot = recurringSnapshot(scenario);
			expect(recurringSnapshotSchema.parse(overTheWire(snapshot))).toEqual(snapshot);
		}
	});

	it("refuses a snapshot with a kind that doesn't exist (there is no envelope kind), or a day that isn't one", () => {
		const bad = plainObject(overTheWire(recurringSnapshot()));
		const first = plainObject(Array.isArray(bad["items"]) ? bad["items"].at(0) : undefined);
		expect(
			recurringSnapshotSchema.safeParse({ ...bad, items: [{ ...first, kind: "envelope" }] }).success,
		).toBe(false);
		expect(recurringSnapshotSchema.safeParse({ ...bad, today: "2026-02-30" }).success).toBe(false);
		expect(
			recurringSnapshotSchema.safeParse({ ...bad, items: [{ ...first, entriesAhead: -1 }] }).success,
		).toBe(false);
	});

	const week = { unit: "week", every: 2, weekday: 5, start: "2026-12-14", shift: "before" };
	const save = {
		requestId: "r1",
		name: "Crypt insurance",
		amountCents: -9_800,
		kind: "fixed",
		schedule: week,
	};

	it("takes a save with or without a row, and nothing extra", () => {
		expect(recurringSaveBodySchema.safeParse(save).success).toBe(true);
		expect(
			recurringSaveBodySchema.safeParse({ ...save, id: "recurring-004", basis: "[1]", paycheck: "paycheck" })
				.success,
		).toBe(true);
		expect(recurringSaveBodySchema.safeParse({ ...save, extra: 1 }).success).toBe(false);
		expect(recurringSaveBodySchema.safeParse({ ...save, requestId: "" }).success).toBe(false);
		expect(recurringSaveBodySchema.safeParse({ ...save, kind: "envelope" }).success).toBe(false);
		expect(recurringSaveBodySchema.safeParse({ ...save, amountCents: -1.5 }).success).toBe(false);
		expect(recurringSaveBodySchema.safeParse({ ...save, amountCents: 100_000_001 }).success).toBe(false);
		expect(recurringSaveBodySchema.safeParse({ ...save, schedule: { ...week, weekday: 7 } }).success).toBe(
			false,
		);
		expect(
			recurringSaveBodySchema.safeParse({ ...save, schedule: { ...week, start: "2026-13-01" } }).success,
		).toBe(false);
		expect(recurringSaveBodySchema.safeParse({ ...save, schedule: { ...week, extra: 1 } }).success).toBe(
			false,
		);
		expect(
			recurringSaveBodySchema.safeParse({
				...save,
				schedule: { unit: "month", every: 1, day: "last", start: "2026-12-14", shift: "none" },
			}).success,
		).toBe(true);
		// A new row's id is made from the request id, and an id is at most 64 characters.
		expect(recurringSaveBodySchema.safeParse({ ...save, requestId: "r".repeat(50) }).success).toBe(true);
		expect(recurringSaveBodySchema.safeParse({ ...save, requestId: "r".repeat(51) }).success).toBe(false);
	});

	it("takes an end and a remove with the press's id and what the page saw", () => {
		expect(
			recurringEndBodySchema.safeParse({ requestId: "r2", basis: "[1]", on: "2026-12-31" }).success,
		).toBe(true);
		expect(recurringEndBodySchema.safeParse({ requestId: "r2", basis: "[1]", on: "soon" }).success).toBe(
			false,
		);
		// No last day is `null`, never a missing field or an empty string.
		expect(recurringEndBodySchema.safeParse({ requestId: "r2", basis: "[1]", on: null }).success).toBe(true);
		expect(recurringEndBodySchema.safeParse({ requestId: "r2", basis: "[1]", on: "" }).success).toBe(false);
		expect(recurringEndBodySchema.safeParse({ requestId: "r2", on: "2026-12-31" }).success).toBe(false);
		expect(recurringRemoveBodySchema.safeParse({ requestId: "r2", basis: "[1]" }).success).toBe(true);
		expect(recurringRemoveBodySchema.safeParse({ requestId: "r2" }).success).toBe(false);
		expect(recurringRemoveBodySchema.safeParse({ requestId: "r2", basis: "[1]", id: "a" }).success).toBe(
			false,
		);
	});

	it("reads each answer, and refuses a refusal naming a field that isn't on the form", () => {
		expect(recurringSaveResultSchema.safeParse({ kind: "saved", id: "a", change: "created" }).success).toBe(
			true,
		);
		expect(
			recurringSaveResultSchema.safeParse({
				kind: "saved",
				id: "a",
				change: "changed",
				endedOn: "2026-12-13",
			}).success,
		).toBe(true);
		expect(recurringSaveResultSchema.safeParse({ kind: "saved", id: "a", change: "merged" }).success).toBe(
			false,
		);
		expect(
			recurringSaveResultSchema.safeParse({
				kind: "refused",
				errors: { effective: "No." },
				first: "effective",
			}).success,
		).toBe(true);
		expect(
			recurringSaveResultSchema.safeParse({ kind: "refused", errors: { colour: "No." }, first: "name" })
				.success,
		).toBe(false);
		expect(recurringSaveResultSchema.safeParse({ kind: "stale", message: "Old." }).success).toBe(true);
		expect(recurringSaveResultSchema.safeParse({ kind: "gone", message: "Gone." }).success).toBe(true);
		expect(recurringEndResultSchema.safeParse({ kind: "ended", on: "2026-12-31", same: false }).success).toBe(
			true,
		);
		expect(recurringEndResultSchema.safeParse({ kind: "ended", on: null, same: false }).success).toBe(true);
		expect(recurringEndResultSchema.safeParse({ kind: "refused", message: "No." }).success).toBe(true);
		expect(recurringEndResultSchema.safeParse({ kind: "ended", on: "2026-12-31" }).success).toBe(false);
		expect(recurringRemoveResultSchema.safeParse({ kind: "removed" }).success).toBe(true);
		expect(recurringRemoveResultSchema.safeParse({ kind: "stale", message: "Old." }).success).toBe(true);
		expect(recurringRemoveResultSchema.safeParse({ kind: "unknown" }).success).toBe(false);
	});
});

describe("the Envelopes page on the wire", () => {
	it("every state of the snapshot survives JSON unchanged, for both people", () => {
		for (const scenario of ["list", "empty"] as const) {
			for (const who of ["gomez", "morticia"]) {
				const snapshot = envelopesSnapshot(who, scenario);
				expect(envelopesSnapshotSchema.parse(overTheWire(snapshot))).toEqual(snapshot);
			}
		}
	});

	it("a fund's goal survives JSON (with and without a day) and a bad amount or day is refused (MR-320)", () => {
		const snapshot = envelopesSnapshot("gomez", "goals");
		const goals = snapshot.envelopes.flatMap((e) => (e.fund?.goal === undefined ? [] : [e.fund.goal]));
		expect(goals.length).toBeGreaterThanOrEqual(5);
		expect(goals.some((g) => g.date === undefined)).toBe(true);
		expect(envelopesSnapshotSchema.parse(overTheWire(snapshot))).toEqual(snapshot);
		const good = plainObject(overTheWire(snapshot));
		const fund = snapshot.envelopes.find((e) => e.fund?.goal !== undefined);
		const withGoal = (goal: object) => ({
			...good,
			envelopes: [{ ...fund, fund: { ...fund?.fund, goal } }],
		});
		expect(envelopesSnapshotSchema.safeParse(withGoal({ cents: 100, date: "2026-12-20" })).success).toBe(
			true,
		);
		expect(envelopesSnapshotSchema.safeParse(withGoal({ cents: 0 })).success).toBe(false);
		expect(envelopesSnapshotSchema.safeParse(withGoal({ cents: 1.5 })).success).toBe(false);
		expect(envelopesSnapshotSchema.safeParse(withGoal({ cents: 100_000_001 })).success).toBe(false);
		expect(envelopesSnapshotSchema.safeParse(withGoal({ cents: 100, date: "soon" })).success).toBe(false);
	});

	it("refuses a row with a kind that doesn't exist or a day that isn't one", () => {
		const good = plainObject(overTheWire(envelopesSnapshot("gomez")));
		const rows = envelopesSnapshot("gomez").envelopes;
		const first = rows.at(3);
		expect(
			envelopesSnapshotSchema.safeParse({ ...good, envelopes: [{ ...first, kind: "gift" }] }).success,
		).toBe(false);
		expect(
			envelopesSnapshotSchema.safeParse({ ...good, envelopes: [{ ...first, start: "soon" }] }).success,
		).toBe(false);
		expect(
			envelopesSnapshotSchema.safeParse({ ...good, envelopes: [{ ...first, version: -1 }] }).success,
		).toBe(false);
	});

	it("takes a new envelope (no id, no version) or an edit (both), and nothing extra", () => {
		const body = {
			requestId: "r1",
			name: "Pumpkin patch",
			tag: "pumpkin",
			kind: "budget",
			start: "2026-12-10",
			end: "2026-12-20",
			cents: 7_500,
			private: false,
		};
		expect(envelopeSaveBodySchema.safeParse(body).success).toBe(true);
		expect(envelopeSaveBodySchema.safeParse({ ...body, id: "env-1", version: 2 }).success).toBe(true);
		expect(envelopeSaveBodySchema.safeParse({ ...body, id: "env-1" }).success).toBe(false);
		expect(envelopeSaveBodySchema.safeParse({ ...body, version: 2 }).success).toBe(false);
		expect(envelopeSaveBodySchema.safeParse({ ...body, extra: 1 }).success).toBe(false);
		expect(envelopeSaveBodySchema.safeParse({ ...body, cents: 0 }).success).toBe(false);
		expect(envelopeSaveBodySchema.safeParse({ ...body, cents: 1.5 }).success).toBe(false);
		expect(envelopeSaveBodySchema.safeParse({ ...body, kind: "weekly" }).success).toBe(false);
		expect(envelopeSaveBodySchema.safeParse({ ...body, requestId: "" }).success).toBe(false);
		expect(envelopeSaveBodySchema.safeParse({ ...body, requestId: "r".repeat(55) }).success).toBe(false);
	});

	it("takes a close or reopen with the press's id and the version, and nothing extra", () => {
		expect(envelopeChangeBodySchema.safeParse({ requestId: "r", version: 0 }).success).toBe(true);
		expect(envelopeChangeBodySchema.safeParse({ requestId: "r" }).success).toBe(false);
		expect(envelopeChangeBodySchema.safeParse({ requestId: "r", version: 0, id: "x" }).success).toBe(false);
	});

	it("reads each answer, and refuses one that is made up", () => {
		for (const answer of [
			{ kind: "saved", id: "env-1" },
			{ kind: "refused", errors: { tag: "x" }, first: "tag" },
			{ kind: "gone", message: "m" },
			{ kind: "stale", message: "m" },
			{ kind: "blocked", message: "m" },
		]) {
			expect(envelopeSaveResultSchema.safeParse(answer).success, answer.kind).toBe(true);
		}
		expect(
			envelopeSaveResultSchema.safeParse({ kind: "refused", errors: { colour: "x" }, first: "tag" }).success,
		).toBe(false);
		expect(envelopeSaveResultSchema.safeParse({ kind: "closed" }).success).toBe(false);
		for (const answer of [
			{ kind: "closed" },
			{ kind: "reopened" },
			{ kind: "gone", message: "m" },
			{ kind: "stale", message: "m" },
			{ kind: "blocked", message: "m" },
		]) {
			expect(envelopeChangeResultSchema.safeParse(answer).success, answer.kind).toBe(true);
		}
		expect(envelopeChangeResultSchema.safeParse({ kind: "saved", id: "x" }).success).toBe(false);
	});
});

describe("the Settings editor on the wire", () => {
	it("every state of the snapshot survives JSON unchanged", () => {
		for (const scenario of ["list", "bare", "scheduled", "off"] as const) {
			const snapshot = settingsSnapshot(scenario);
			expect(settingsSnapshotSchema.parse(overTheWire(snapshot))).toEqual(snapshot);
		}
	});

	it("refuses a snapshot with a day that isn't one", () => {
		const bad = plainObject(overTheWire(settingsSnapshot()));
		expect(settingsSnapshotSchema.safeParse({ ...bad, today: "2026-02-30" }).success).toBe(false);
	});

	it("takes a save with or without confirmed, and nothing extra", () => {
		const body = { requestId: "r1", value: "600", effectiveFrom: "2026-12-20", expected: "2@2026-01-01" };
		expect(settingSaveBodySchema.safeParse(body).success).toBe(true);
		expect(settingSaveBodySchema.safeParse({ ...body, confirmed: true }).success).toBe(true);
		expect(settingSaveBodySchema.safeParse({ ...body, confirmed: "yes" }).success).toBe(false);
		expect(settingSaveBodySchema.safeParse({ ...body, extra: 1 }).success).toBe(false);
		expect(settingSaveBodySchema.safeParse({ ...body, requestId: "" }).success).toBe(false);
		expect(settingSaveBodySchema.safeParse({ ...body, expected: "" }).success).toBe(false);
		expect(settingSaveBodySchema.safeParse({ ...body, value: "x".repeat(4001) }).success).toBe(false);
	});

	it("reads each answer a save can give, and nothing else", () => {
		const answers = [
			{ kind: "saved", key: "cushion", effectiveFrom: "2026-12-20" },
			{ kind: "refused", errors: { value: "No." }, first: "value" },
			{ kind: "stale", message: "Changed." },
			{ kind: "confirm", confirm: { title: "Sure?", lines: ["a"] } },
			{ kind: "unknown", message: "Not here." },
		];
		for (const answer of answers) expect(settingSaveResultSchema.parse(answer)).toEqual(answer);
		expect(
			settingSaveResultSchema.safeParse({ kind: "saved", key: "cushion", effectiveFrom: "soon" }).success,
		).toBe(false);
		expect(
			settingSaveResultSchema.safeParse({ kind: "refused", errors: { notes: "x" }, first: "notes" }).success,
		).toBe(false);
		expect(settingSaveResultSchema.safeParse({ kind: "other" }).success).toBe(false);
	});

	it("takes a turn-off, an edit and a remove, each strict", () => {
		const off = { requestId: "r1", effectiveFrom: "2026-12-20", expected: "2@2026-01-01#0badcafe" };
		expect(settingOffBodySchema.safeParse(off).success).toBe(true);
		expect(settingOffBodySchema.safeParse({ ...off, value: "" }).success).toBe(false);
		expect(settingOffBodySchema.safeParse({ ...off, requestId: "" }).success).toBe(false);
		expect(settingOffBodySchema.safeParse({ ...off, expected: "" }).success).toBe(false);
		expect(settingOffBodySchema.safeParse({ requestId: "r1", expected: "x" }).success).toBe(false);

		const edit = { requestId: "r1", value: "650", expected: "2@2026-12-20#0badcafe" };
		expect(settingEditBodySchema.safeParse(edit).success).toBe(true);
		expect(settingEditBodySchema.safeParse({ ...edit, confirmed: true }).success).toBe(true);
		expect(settingEditBodySchema.safeParse({ ...edit, confirmed: "yes" }).success).toBe(false);
		expect(settingEditBodySchema.safeParse({ ...edit, effectiveFrom: "2026-12-20" }).success).toBe(false);
		expect(settingEditBodySchema.safeParse({ ...edit, value: "x".repeat(4001) }).success).toBe(false);
		expect(settingEditBodySchema.safeParse({ requestId: "r1", value: "1" }).success).toBe(false);

		const remove = { requestId: "r1", expected: "2@2026-12-20#0badcafe" };
		expect(settingRemoveBodySchema.safeParse(remove).success).toBe(true);
		expect(settingRemoveBodySchema.safeParse({ ...remove, value: "1" }).success).toBe(false);
		expect(settingRemoveBodySchema.safeParse({ ...remove, requestId: "" }).success).toBe(false);
		expect(settingRemoveBodySchema.safeParse({ requestId: "r1" }).success).toBe(false);
	});

	it("reads each answer an edit and a remove can give, and nothing else", () => {
		const edits = [
			{ kind: "saved", key: "cushion", effectiveFrom: "2026-12-20" },
			{ kind: "refused", errors: { value: "No." }, first: "value" },
			{ kind: "stale", message: "Changed." },
			{ kind: "confirm", confirm: { title: "Sure?", lines: ["a"] } },
			{ kind: "unknown", message: "Not here." },
			{ kind: "gone", message: "Removed." },
		];
		for (const answer of edits) expect(settingEditResultSchema.parse(answer)).toEqual(answer);
		expect(settingEditResultSchema.safeParse({ kind: "removed" }).success).toBe(false);
		// A plain save never answers "gone": that is the edit's word.
		expect(settingSaveResultSchema.safeParse({ kind: "gone", message: "x" }).success).toBe(false);

		const removes = [
			{ kind: "removed", key: "cushion", effectiveFrom: "2026-12-20" },
			{ kind: "stale", message: "Changed." },
			{ kind: "gone", message: "Removed." },
			{ kind: "unknown", message: "Not here." },
		];
		for (const answer of removes) expect(settingRemoveResultSchema.parse(answer)).toEqual(answer);
		expect(
			settingRemoveResultSchema.safeParse({ kind: "removed", key: "cushion", effectiveFrom: "soon" }).success,
		).toBe(false);
		expect(
			settingRemoveResultSchema.safeParse({ kind: "saved", key: "x", effectiveFrom: "2026-12-20" }).success,
		).toBe(false);
		expect(settingRemoveResultSchema.safeParse({ kind: "refused", errors: {}, first: "value" }).success).toBe(
			false,
		);
	});
});

describe("Plan a borrow on the wire (MR-285)", () => {
	const ledger = partnerSnapshot("gomez").ledger;
	const withEscrow = { ...ledger, mortgageMonthly: [{ from: parseIsoDate("2026-01-01"), cents: 145_000 }] };
	const planFor = (date: string, cents: number) =>
		planBorrow(withEscrow, demoToday, 20_000, { date: parseIsoDate(date), cents });

	it("every kind of plan survives JSON unchanged, and the commit answers carry it", () => {
		for (const plan of [
			planFor("2026-12-10", 15_000),
			planFor("2026-12-03", 15_000),
			planFor("2026-12-10", 0),
		]) {
			expect(borrowPlanSchema.parse(overTheWire(plan))).toEqual(plan);
			expect(borrowCommitResultSchema.parse(overTheWire({ kind: "refused", plan }))).toEqual({
				kind: "refused",
				plan,
			});
			expect(borrowCommitResultSchema.parse(overTheWire({ kind: "saved", entryId: "e1", plan }))).toEqual({
				kind: "saved",
				entryId: "e1",
				plan,
			});
		}
	});

	it("takes a commit body with a whole amount and nothing extra, and refuses the rest", () => {
		const body = { requestId: "r1", date: "2026-12-10", cents: 15_000, acknowledged: false };
		expect(borrowCommitBodySchema.safeParse(body).success).toBe(true);
		expect(borrowCommitBodySchema.safeParse({ ...body, extra: 1 }).success).toBe(false);
		expect(borrowCommitBodySchema.safeParse({ ...body, cents: 0 }).success).toBe(false);
		expect(borrowCommitBodySchema.safeParse({ ...body, cents: 1.5 }).success).toBe(false);
		expect(borrowCommitBodySchema.safeParse({ ...body, cents: 100_000_001 }).success).toBe(false);
		expect(borrowCommitBodySchema.safeParse({ ...body, cents: 100_000_000 }).success).toBe(true);
		expect(borrowCommitBodySchema.safeParse({ ...body, requestId: "" }).success).toBe(false);
		expect(borrowCommitBodySchema.safeParse({ ...body, requestId: "x".repeat(55) }).success).toBe(false);
		expect(borrowCommitBodySchema.safeParse({ ...body, acknowledged: undefined }).success).toBe(false);
	});

	it("refuses a plan with a status or an issue code that doesn't exist, or a day that isn't one", () => {
		const plan = plainObject(overTheWire(planFor("2026-12-10", 15_000)));
		expect(borrowPlanSchema.safeParse({ ...plan, status: "maybe" }).success).toBe(false);
		expect(
			borrowPlanSchema.safeParse({ ...plan, issues: [{ code: "x", severity: "note", text: "t" }] }).success,
		).toBe(false);
		expect(borrowPlanSchema.safeParse({ ...plan, request: { date: "2026-02-30", cents: 1 } }).success).toBe(
			false,
		);
	});
});

describe("the Money movements page on the wire", () => {
	it("every state of the snapshot survives JSON unchanged", () => {
		for (const scenario of ["list", "empty", "problems"] as const) {
			const snapshot = movementsSnapshot(scenario);
			expect(movementsSnapshotSchema.parse(overTheWire(snapshot))).toEqual(snapshot);
		}
	});

	it("refuses a snapshot row with a kind that doesn't exist", () => {
		const bad = plainObject(overTheWire(movementsSnapshot()));
		expect(
			movementsSnapshotSchema.safeParse({
				...bad,
				movements: [{ id: "m", match: "x", moneyIn: "free money" }],
			}).success,
		).toBe(false);
	});

	it("takes a save with or without a row id, and nothing extra", () => {
		const body = { requestId: "r1", match: "to trust", moneyOut: "hobby transfer" };
		expect(movementSaveBodySchema.safeParse(body).success).toBe(true);
		expect(
			movementSaveBodySchema.safeParse({
				...body,
				id: "movement-1",
				moneyIn: "trust return",
				personId: "gomez",
			}).success,
		).toBe(true);
		expect(movementSaveBodySchema.safeParse({ ...body, extra: 1 }).success).toBe(false);
		expect(movementSaveBodySchema.safeParse({ ...body, requestId: "" }).success).toBe(false);
		expect(movementSaveBodySchema.safeParse({ ...body, moneyOut: "free money" }).success).toBe(false);
		expect(movementSaveBodySchema.safeParse({ ...body, match: "x".repeat(161) }).success).toBe(false);
		// A new row's id is made from the request id, and an id is at most 64 characters: 54 plus the Worker's prefix.
		expect(movementSaveBodySchema.safeParse({ ...body, requestId: "r".repeat(54) }).success).toBe(true);
		expect(movementSaveBodySchema.safeParse({ ...body, requestId: "r".repeat(55) }).success).toBe(false);
	});

	it("takes a remove with only the press's id", () => {
		expect(movementRemoveBodySchema.safeParse({ requestId: "r2" }).success).toBe(true);
		expect(movementRemoveBodySchema.safeParse({}).success).toBe(false);
		expect(movementRemoveBodySchema.safeParse({ requestId: "r2", id: "a" }).success).toBe(false);
	});

	it("reads each answer, and refuses a refusal naming a field that isn't on the form", () => {
		expect(movementSaveResultSchema.safeParse({ kind: "saved", id: "movement-9" }).success).toBe(true);
		expect(
			movementSaveResultSchema.safeParse({ kind: "refused", errors: { person: "No." }, first: "person" })
				.success,
		).toBe(true);
		expect(movementSaveResultSchema.safeParse({ kind: "gone", message: "Gone." }).success).toBe(true);
		expect(
			movementSaveResultSchema.safeParse({ kind: "refused", errors: { colour: "No." }, first: "match" })
				.success,
		).toBe(false);
		expect(movementRemoveResultSchema.safeParse({ kind: "removed" }).success).toBe(true);
		expect(movementRemoveResultSchema.safeParse({ kind: "gone", message: "Gone." }).success).toBe(true);
		expect(movementRemoveResultSchema.safeParse({ kind: "saved" }).success).toBe(false);
	});
});

describe("Tidy up with Bob on the wire (MR-212 to MR-214)", () => {
	it("the request is nothing or one cursor, and nothing else", () => {
		expect(aliasCleanupBodySchema.safeParse({}).success).toBe(true);
		expect(aliasCleanupBodySchema.safeParse({ cursor: "after-this" }).success).toBe(true);
		for (const bad of [{ cursor: "" }, { cursor: "x".repeat(601) }, { cursor: 4 }, { limit: 5 }, "x", null]) {
			expect(aliasCleanupBodySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
		}
	});

	it("each kind of answer reads, and an odd one does not", () => {
		const group = {
			id: "g1",
			keepId: "alias-1",
			name: "Cobweb",
			aliasIds: ["alias-1", "alias-2"],
			bankNames: [],
		};
		const answers = [
			{ kind: "proposal", groups: [group], dropped: 0, looked: 4, remaining: 0 },
			{ kind: "proposal", groups: [], dropped: 2, looked: 120, remaining: 9, next: "cursor" },
			{ kind: "resting", text: "Resting.", back: "2026-12-04T00:00:00.000Z" },
			{ kind: "unavailable", text: "No model." },
			{ kind: "junk", text: "No." },
		];
		for (const answer of answers) expect(aliasCleanupResultSchema.safeParse(answer).success).toBe(true);
		for (const odd of [
			{ kind: "proposal", groups: [{ ...group, name: "" }], dropped: 0, looked: 1, remaining: 0 },
			{ kind: "proposal", groups: [group], dropped: -1, looked: 1, remaining: 0 },
			{
				kind: "proposal",
				groups: Array.from({ length: 31 }, () => group),
				dropped: 0,
				looked: 1,
				remaining: 0,
			},
			{ kind: "resting", text: "Resting." },
			{ kind: "maybe" },
		]) {
			expect(aliasCleanupResultSchema.safeParse(odd).success, JSON.stringify(odd)).toBe(false);
		}
	});
});

describe("The merchant cleanup wizard on the wire (MR-228)", () => {
	const snapshot = cleanupWizardSnapshot({
		read: cleanupWizardRead,
		snapshot: aliasesSnapshot("list"),
		lines: cleanupWizardLines("list"),
	});

	it("the Worker's answer round-trips, and every state reads", () => {
		for (const scenario of ["list", "one", "empty", "elsewhere"] as const) {
			const answer = cleanupWizardSnapshot({
				read: cleanupWizardRead,
				snapshot: aliasesSnapshot("list"),
				lines: cleanupWizardLines(scenario),
			});
			expect(cleanupWizardSnapshotSchema.parse(JSON.parse(JSON.stringify(answer)))).toEqual(answer);
		}
	});

	it("an odd answer does not read", () => {
		const [group] = snapshot.groups;
		for (const odd of [
			{ ...snapshot, looked: -1 },
			{ ...snapshot, groups: [{ ...group, count: 0 }] },
			{ ...snapshot, groups: [{ ...group, examples: [{ date: "12/01", text: "x", amountCents: 1 }] }] },
			{ ...snapshot, groups: [{ ...group, match: "x".repeat(81) }] },
			{ ...snapshot, merchants: [{ aliasId: "", name: "x" }] },
			{ groups: [] },
		]) {
			expect(cleanupWizardSnapshotSchema.safeParse(odd).success, JSON.stringify(odd)).toBe(false);
		}
	});
});

describe("the year in review on the wire (MR-291 to MR-300)", () => {
	const d = parseIsoDate;
	const out = (id: string, day: string, cents: number, note: string, envelopeId: string): ForecastEntry => ({
		id,
		date: d(day),
		amountCents: -cents,
		status: "posted",
		note,
		parts: [{ envelopeId, cents }],
	});
	const gallery: ForecastRecurring = {
		id: "gallery",
		name: "Morticia's gallery",
		amountCents: 145_000,
		kind: "income",
		paycheck: "paycheck",
		schedule: { unit: "month", every: 1, day: 15, start: d("2025-01-01"), shift: "none" },
	};
	const chronicle: ForecastRecurring = {
		id: "chronicle",
		name: "Crypt Chronicle",
		amountCents: -1_299,
		kind: "subscription",
		schedule: { unit: "month", every: 1, day: 3, start: d("2025-01-01"), shift: "none" },
	};
	// A groceries week every Monday from Jul 7, and a small purchase at the Raven's Roost every Tuesday of it, so every insight has figures.
	const entries: ForecastEntry[] = [];
	for (let week = 0; week < 22; week++) {
		const monday = new Date(Date.UTC(2025, 6, 7 + week * 7)).toISOString().slice(0, 10);
		const tuesday = new Date(Date.UTC(2025, 6, 8 + week * 7)).toISOString().slice(0, 10);
		entries.push(out(`g${String(week)}`, monday, 21_000 + (week % 5) * 900, "Graveside 101", "groceries"));
		entries.push(out(`r${String(week)}`, tuesday, 450 + (week % 3) * 100, "Ravens Roost 12", "eatingout"));
	}
	for (const [i, m] of ["07", "08", "09", "10", "11"].entries()) {
		entries.push({
			id: `p${m}`,
			date: d(`2025-${m}-15`),
			amountCents: i < 2 ? 145_000 : 160_000,
			status: "posted",
			note: "Morticia's gallery",
			parts: [],
			recurring: { itemId: "gallery", scheduled: d(`2025-${m}-15`) },
		});
	}
	const base = {
		viewerId: "gomez",
		timeZone: settings.timeZone,
		envelopes: [
			...envelopes.slice(0, 3).map((e) => ({
				...e,
				cadence: { kind: "weekly" as const, amounts: [{ from: d("2025-01-01"), cents: 18_000 }] },
			})),
			...envelopes.slice(3),
		],
		entryFacts: [],
		aliases,
		movements: movementRows,
		words: bankLineWords,
		historyStart: d("2025-07-01"),
	};

	it("round-trips a year with figures in every insight, an empty one, and a past one", () => {
		const full = buildYearReview(
			{
				...base,
				entries,
				recurring: [gallery, chronicle],
				hoursPerWeek: 40,
				balances: { checkingCents: 400_000, heldBackCents: 50_000 },
			},
			{ now: new Date("2025-12-10T17:00:00Z") },
		);
		expect(full.insights.map((i) => i.state)).toEqual(Array(7).fill("figures"));
		expect(yearReviewViewSchema.parse(overTheWire(full))).toEqual(full);
		const empty = buildYearReview(
			{ ...base, entries: [], recurring: [], historyStart: d("2025-07-01") },
			{ now: new Date("2025-12-10T17:00:00Z") },
		);
		expect(empty.history.state).toBe("empty");
		expect(yearReviewViewSchema.parse(overTheWire(empty))).toEqual(empty);
		const past = buildYearReview(
			{ ...base, entries, recurring: [gallery, chronicle] },
			{ now: new Date("2026-02-10T17:00:00Z"), year: 2025 },
		);
		expect(past.insights.at(0)?.state).toBe("needs-setting");
		expect(yearReviewViewSchema.parse(overTheWire(past))).toEqual(past);
	});

	it("refuses what is not the shape", () => {
		const view = buildYearReview(
			{ ...base, entries, recurring: [gallery], hoursPerWeek: 40 },
			{ now: new Date("2025-12-10T17:00:00Z") },
		);
		const wire = (): Record<string, unknown> => {
			const parsed: unknown = JSON.parse(JSON.stringify(view));
			if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
				throw new Error("not an object");
			return Object.fromEntries(Object.entries(parsed));
		};
		const refused = (change: (v: Record<string, unknown>) => void): boolean => {
			const v = wire();
			change(v);
			return yearReviewViewSchema.safeParse(v).success;
		};
		expect(refused((v) => (v.extra = 1))).toBe(false);
		expect(refused((v) => (v.totalCents = 1.5))).toBe(false);
		expect(refused((v) => (v.insights = [{ id: "mystery", state: "figures", sentence: "x" }]))).toBe(false);
		expect(refused((v) => (v.insights = [{ id: "runway", state: "maybe", sentence: "x" }]))).toBe(false);
		expect(
			refused(
				(v) =>
					(v.insights = [{ id: "runway", state: "figures", sentence: "x", figures: { spendableCents: 1 } }]),
			),
		).toBe(false);
		expect(refused(() => undefined)).toBe(true);
	});
});

describe("debts on the wire (MR-420 to MR-425)", () => {
	const debts: Debt[] = [
		{
			id: "card",
			name: "Example Card",
			kind: "revolving",
			balanceCents: 120_000,
			balanceAsOf: parseIsoDate("2026-12-01"),
			aprBp: 2499,
			minimumCents: 3500,
			deferredInterestCents: 0,
			status: "active",
		},
		{
			id: "auto",
			name: "Sample Auto Loan",
			kind: "fixed_term",
			balanceCents: 900_000,
			balanceAsOf: parseIsoDate("2026-11-20"),
			aprBp: 0,
			minimumCents: 30_000,
			endDate: parseIsoDate("2029-06-30"),
			deferredInterestCents: 0,
			status: "active",
		},
		{
			id: "sofa",
			name: "Sample Furniture",
			kind: "promo_purchase",
			balanceCents: 60_000,
			balanceAsOf: parseIsoDate("2026-12-03"),
			aprBp: 2999,
			minimumCents: 2000,
			promoDeadline: parseIsoDate("2027-01-15"),
			deferredInterestCents: 5000,
			status: "active",
		},
		{
			id: "friend",
			name: "Loan from a friend",
			kind: "informal",
			balanceCents: 25_000,
			balanceAsOf: parseIsoDate("2026-10-28"),
			aprBp: 0,
			minimumCents: 0,
			deferredInterestCents: 0,
			status: "active",
		},
		{
			id: "old",
			name: "Old Card",
			kind: "revolving",
			balanceCents: 0,
			balanceAsOf: parseIsoDate("2026-10-01"),
			aprBp: 1999,
			minimumCents: 2500,
			deferredInterestCents: 0,
			status: "paid_off",
			endedAt: parseIsoDate("2026-10-01"),
		},
	];

	it("a debt and the snapshot survive JSON unchanged, with and without the optional days", () => {
		for (const debt of debts) expect(debtSchema.parse(overTheWire(debt))).toEqual(debt);
		const snapshot = { today: demoToday, debts, extraCents: 20_000, paychecksLeft: { sofa: 2 } };
		expect(debtsSnapshotSchema.parse(overTheWire(snapshot))).toEqual(snapshot);
	});

	it("refuses a debt with a bad kind, day, rate or amount", () => {
		const good = plainObject(overTheWire(debts.at(2)));
		expect(debtSchema.safeParse(good).success).toBe(true);
		for (const change of [
			{ kind: "gift" },
			{ promoDeadline: "soon" },
			{ aprBp: 10_001 },
			{ aprBp: 24.5 },
			{ balanceCents: -1 },
			{ balanceCents: 1.5 },
			{ balanceAsOf: "soon" },
			{ balanceAsOf: "2026-02-30" },
			{ balanceAsOf: undefined },
			{ status: "gone" },
			{ name: "" },
		]) {
			expect(debtSchema.safeParse({ ...good, ...change }).success).toBe(false);
		}
	});

	it("what the form sends survives JSON, and a bad kind is refused", () => {
		const input = {
			name: "Sample Furniture",
			kind: "promo_purchase",
			balanceCents: 60_000,
			aprBp: 2999,
			minimumCents: 2000,
			promoDeadline: "2027-01-15",
			deferredInterestCents: 5000,
		};
		expect(debtInputSchema.parse(overTheWire(input))).toEqual(input);
		expect(debtCheck(debtInputSchema.parse(input)).ok).toBe(true);
		expect(debtInputSchema.safeParse({ ...input, kind: "gift" }).success).toBe(false);
		expect(debtInputSchema.safeParse({ ...input, aprBp: 1.5 }).success).toBe(false);
	});

	it("the payoff plans and the reminders survive JSON, with a warning of each kind", () => {
		const result = simulatePayoff({ today: demoToday, debts, extraCents: 20_000 });
		expect(result.plan.warnings.map((w) => w.kind)).toContain("no_payment");
		expect(payoffResultSchema.parse(overTheWire(result))).toEqual(result);
		const missed = simulatePayoff({
			today: demoToday,
			debts: debts.filter((x) => x.id === "sofa"),
			extraCents: 0,
		});
		expect(missed.plan.warnings.map((w) => w.kind)).toContain("deferred_interest");
		expect(payoffResultSchema.parse(overTheWire(missed))).toEqual(missed);
		const never = simulatePayoff({
			today: demoToday,
			debts: debts.slice(0, 1).map((x) => ({ ...x, minimumCents: 100 })),
			extraCents: 0,
		});
		expect(never.plan.status).toBe("never");
		expect(never.savedInterestCents).toBeUndefined();
		expect(payoffResultSchema.parse(overTheWire(never))).toEqual(never);
		const reminders = promoReminders(debts, demoToday, { sofa: 2 });
		expect(reminders.length).toBeGreaterThan(0);
		for (const r of reminders) expect(promoReminderSchema.parse(overTheWire(r))).toEqual(r);
		expect(payoffResultSchema.safeParse({ ...plainObject(overTheWire(result)), snowball: 1 }).success).toBe(
			false,
		);
	});
});

describe("taxes on the wire (MR-444 to MR-453)", () => {
	const snapshots = (["list", "none", "empty", "done", "aside", "old"] as const).map((scenario) =>
		taxesSnapshot(scenario),
	);

	it("every scenario's snapshot, page and worksheet survive JSON unchanged", () => {
		for (const snapshot of snapshots) {
			expect(taxesSnapshotSchema.parse(overTheWire(snapshot))).toEqual(snapshot);
			for (const role of ["admin", "member"] as const) {
				const page = taxesPage(snapshot, role, demoToday);
				const items = Object.fromEntries(
					(snapshot.year?.items ?? []).map((item) => [item.id, { basis: "v1" }]),
				);
				const response = {
					snapshot,
					page,
					items,
					yearMeta: snapshot.year === undefined ? null : { basis: "v1" },
				};
				expect(taxesResponseSchema.parse(overTheWire(response))).toEqual(response);
				if (page.worksheet !== null)
					expect(worksheetSchema.parse(overTheWire(page.worksheet))).toEqual(page.worksheet);
			}
		}
	});

	it("every item and every kind of values survive JSON, and a key a form does not have is refused", () => {
		for (const item of taxItems2025()) {
			expect(taxItemSchema.parse(overTheWire(item))).toEqual(item);
			if (item.values !== undefined) {
				expect(taxValuesSchema.parse(overTheWire(item.values))).toEqual(item.values);
				expect(taxValuesSchema.safeParse({ ...item.values, ssn: "no" }).success).toBe(false);
			}
		}
		expect(taxValuesSchema.safeParse({ kind: "w2" }).success).toBe(false);
		expect(taxValuesSchema.safeParse({ kind: "1040", amountCents: 1 }).success).toBe(false);
		expect(
			taxItemSchema.safeParse({ ...plainObject(overTheWire(taxItems2025().at(0))), status: "done" }).success,
		).toBe(false);
		expect(
			taxItemSchema.safeParse({ ...plainObject(overTheWire(taxItems2025().at(0))), formKind: "1040" })
				.success,
		).toBe(false);
	});

	it("the query takes a four-digit year and nothing else", () => {
		expect(taxesQuerySchema.parse({ year: "2025" })).toEqual({ year: 2025 });
		expect(taxesQuerySchema.parse({})).toEqual({});
		for (const bad of [
			{ year: "25" },
			{ year: "2025x" },
			{ year: "1900" },
			{ year: "2101" },
			{ year: "2025", extra: "1" },
		]) {
			expect(taxesQuerySchema.safeParse(bad).success).toBe(false);
		}
	});

	it("the bodies take what the page sends and refuse a key they don't know", () => {
		const values = taxItems2025().at(0)?.values;
		const item = { formKind: "w2", label: "Example Works", holder: "gomez", whereItLives: "Filen" };
		const ok: [{ safeParse: (v: unknown) => { success: boolean } }, unknown][] = [
			[taxYearCreateBodySchema, { requestId: "r1", taxYear: 2026 }],
			[taxYearCreateBodySchema, { requestId: "r1", taxYear: 2026, appointmentDate: "2027-03-01" }],
			[taxYearEditBodySchema, { requestId: "r1", taxYear: 2026, basis: "b", appointmentDate: "" }],
			[taxItemCreateBodySchema, { requestId: "r1", taxYear: 2025, item }],
			[taxItemEditBodySchema, { requestId: "r1", basis: "b", item }],
			[taxItemStatusBodySchema, { requestId: "r1", basis: "b", to: "received" }],
			[taxItemValuesBodySchema, { requestId: "r1", basis: "b", values }],
			[taxItemArchiveBodySchema, { requestId: "r1", basis: "b" }],
			[taxYearAsideBodySchema, { requestId: "r1", taxYear: 2024, basis: "b" }],
		];
		for (const [schema, body] of ok) {
			expect(schema.safeParse(body).success).toBe(true);
			expect(schema.safeParse({ ...plainObject(body), surprise: 1 }).success).toBe(false);
			expect(schema.safeParse({ ...plainObject(body), requestId: "" }).success).toBe(false);
		}
		expect(taxItemStatusBodySchema.safeParse({ requestId: "r1", basis: "b", to: "done" }).success).toBe(
			false,
		);
		expect(
			taxItemCreateBodySchema.safeParse({
				requestId: "r1",
				taxYear: 2025,
				item: { ...item, formKind: "1040" },
			}).success,
		).toBe(false);
	});

	it("a write's answer is saved, refused, stale or gone", () => {
		const answers = [
			{ result: "saved", message: "Saved.", itemId: "tax-item-201", taxYear: 2025 },
			{ result: "saved", message: "Saved." },
			{ result: "refused", message: "Fix the form.", errors: { box1: "Enter an amount." }, first: "box1" },
			{ result: "refused", message: "No.", errors: {}, first: null },
			{ result: "stale", message: "Reload." },
			{ result: "gone", message: "Gone." },
		];
		for (const answer of answers) expect(taxWriteResultSchema.parse(overTheWire(answer))).toEqual(answer);
		expect(
			taxWriteResultSchema.safeParse({ result: "refused", message: "x", errors: { ssn: "no" }, first: null })
				.success,
		).toBe(false);
		expect(taxWriteResultSchema.safeParse({ result: "maybe", message: "x" }).success).toBe(false);
	});
});

describe("the Planned costs page on the wire (MR-430 to MR-435)", () => {
	const costs = plannedCostFixtures("list");

	it("the page's data survives JSON unchanged, with the needs in the ledger", () => {
		const snapshot = partnerSnapshot("gomez");
		const data = {
			snapshot: { ...snapshot, ledger: { ...snapshot.ledger, plannedCosts: plannedNeedsOf(costs) } },
			costs,
		};
		expect(plannedCostsDataSchema.parse(overTheWire(data))).toEqual(data);
		expect(plannedCostsDataSchema.parse(overTheWire({ snapshot, costs: [] })).costs).toEqual([]);
	});

	it("refuses a cost that isn't one", () => {
		const snapshot = partnerSnapshot("gomez");
		const bad = (cost: object) => plannedCostsDataSchema.safeParse({ snapshot, costs: [cost] }).success;
		const good = costs.at(0);
		expect(bad({ ...good })).toBe(true);
		expect(bad({ ...good, amountCents: 0 })).toBe(false);
		expect(bad({ ...good, amountCents: 1.5 })).toBe(false);
		expect(bad({ ...good, kind: "maybe" })).toBe(false);
		expect(bad({ ...good, date: "2026-02-30" })).toBe(false);
		const withNeedOfZero = {
			snapshot: {
				...snapshot,
				ledger: {
					...snapshot.ledger,
					plannedCosts: [{ id: "a", name: "A", costCents: 0, date: "2026-12-10" }],
				},
			},
			costs: [],
		};
		expect(plannedCostsDataSchema.safeParse(withNeedOfZero).success).toBe(false);
	});

	it("takes a save and a remove with the press's id and nothing extra", () => {
		const save = {
			requestId: "r1",
			name: "Repair",
			amountCents: 100,
			kind: "need",
			date: "2026-12-10",
			event: null,
		};
		expect(plannedSaveBodySchema.safeParse(save).success).toBe(true);
		expect(plannedSaveBodySchema.safeParse({ ...save, id: "p1", basis: "b" }).success).toBe(true);
		expect(plannedSaveBodySchema.safeParse({ ...save, extra: 1 }).success).toBe(false);
		expect(plannedSaveBodySchema.safeParse({ ...save, kind: "x" }).success).toBe(false);
		expect(plannedSaveBodySchema.safeParse({ ...save, date: "tomorrow" }).success).toBe(false);
		expect(plannedSaveBodySchema.safeParse({ ...save, requestId: "" }).success).toBe(false);
		expect(plannedRemoveBodySchema.safeParse({ requestId: "r2", basis: "b" }).success).toBe(true);
		expect(plannedRemoveBodySchema.safeParse({ requestId: "r2" }).success).toBe(false);
	});

	it("every answer round-trips", () => {
		const saves = [
			{ kind: "saved", id: "p1", change: "created" },
			{ kind: "refused", errors: { name: "x" }, first: "name" },
			{ kind: "stale", message: "m" },
			{ kind: "gone", message: "m" },
			{ kind: "not yours", message: "m" },
			{ kind: "full", message: "m" },
		];
		for (const answer of saves) expect(plannedSaveResultSchema.parse(overTheWire(answer))).toEqual(answer);
		const removes = [
			{ kind: "removed", same: false },
			{ kind: "stale", message: "m" },
			{ kind: "not yours", message: "m" },
		];
		for (const answer of removes)
			expect(plannedRemoveResultSchema.parse(overTheWire(answer))).toEqual(answer);
		expect(plannedRemoveResultSchema.safeParse({ kind: "full", message: "m" }).success).toBe(false);
	});
});

describe("the monthly recap on the wire", () => {
	const now = new Date("2026-12-03T17:00:00Z");
	it("round trips each state and each viewer", () => {
		for (const scenario of ["full", "short", "thin", "one-month", "empty"] as const) {
			for (const viewer of ["gomez", "morticia"] as const) {
				const view = buildMonthlyRecap(recapInput(demoToday, scenario, viewer), { now });
				expect(recapViewSchema.parse(overTheWire(view))).toEqual(view);
			}
		}
		const hers = buildMonthlyRecap(recapInput(demoToday, "full"), { now, ownerId: "morticia" });
		expect(recapViewSchema.parse(overTheWire(hers))).toEqual(hers);
		const current = buildMonthlyRecap(recapInput(demoToday, "full"), { now, month: "2026-12" });
		expect(recapViewSchema.parse(overTheWire(current))).toEqual(current);
	});

	it("refuses what is not the shape", () => {
		const view = buildMonthlyRecap(recapInput(demoToday, "full"), { now });
		const refused = (change: (v: Record<string, unknown>) => void): boolean => {
			const parsed: unknown = JSON.parse(JSON.stringify(view));
			if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
				throw new Error("not an object");
			const v = Object.fromEntries(Object.entries(parsed));
			change(v);
			return recapViewSchema.safeParse(v).success;
		};
		expect(refused(() => undefined)).toBe(true);
		expect(refused((v) => (v.extra = 1))).toBe(false);
		expect(refused((v) => (v.totalCents = 1.5))).toBe(false);
		expect(refused((v) => (v.month = "2026-13"))).toBe(false);
		expect(refused((v) => (v.state = "maybe"))).toBe(false);
		expect(
			refused((v) => (v.sentences = [{ kind: "mystery", text: "x", namesPerson: false, facts: {} }])),
		).toBe(false);
	});
});

describe("the Reminders page on the wire (MR-471 to MR-474)", () => {
	const reminders = reminderFixtures("list");

	it("the page's data survives JSON unchanged", () => {
		const data = { today: parseIsoDate("2026-12-03"), reminders };
		expect(remindersDataSchema.parse(overTheWire(data))).toEqual(data);
		expect(remindersDataSchema.parse(overTheWire({ ...data, reminders: [] })).reminders).toEqual([]);
	});

	it("refuses a reminder that isn't one", () => {
		const today = "2026-12-03";
		const bad = (reminder: object) => remindersDataSchema.safeParse({ today, reminders: [reminder] }).success;
		const good = reminders.at(0);
		expect(bad({ ...good })).toBe(true);
		expect(bad({ ...good, text: "" })).toBe(false);
		expect(bad({ ...good, date: "2026-02-30" })).toBe(false);
		expect(bad({ ...good, done: "yes" })).toBe(false);
		expect(remindersDataSchema.safeParse({ today: "soon", reminders: [] }).success).toBe(false);
	});

	it("takes a save, a tick and a remove with the press's id and nothing extra", () => {
		const save = { requestId: "r1", text: "Call the insurance guy", date: "2026-12-04" };
		expect(reminderSaveBodySchema.safeParse(save).success).toBe(true);
		expect(reminderSaveBodySchema.safeParse({ ...save, id: "a", basis: "b" }).success).toBe(true);
		expect(reminderSaveBodySchema.safeParse({ ...save, createdBy: "gomez" }).success).toBe(false);
		expect(reminderSaveBodySchema.safeParse({ ...save, date: "2026-02-30" }).success).toBe(false);
		expect(reminderSaveBodySchema.safeParse({ ...save, requestId: "" }).success).toBe(false);
		expect(reminderDoneBodySchema.safeParse({ requestId: "r1", done: true }).success).toBe(true);
		expect(reminderDoneBodySchema.safeParse({ requestId: "r1" }).success).toBe(false);
		expect(reminderRemoveBodySchema.safeParse({ requestId: "r1" }).success).toBe(true);
		expect(reminderRemoveBodySchema.safeParse({ requestId: "r1", id: "x" }).success).toBe(false);
	});

	it("reads each answer back", () => {
		const saved = [
			{ kind: "saved", id: "a", change: "created" },
			{ kind: "refused", errors: { text: "No." }, first: "text" },
			{ kind: "stale", message: "m" },
			{ kind: "gone", message: "m" },
			{ kind: "full", message: "m" },
		];
		for (const answer of saved) expect(reminderSaveResultSchema.parse(overTheWire(answer))).toEqual(answer);
		expect(reminderSaveResultSchema.safeParse({ kind: "saved", id: "a", change: "moved" }).success).toBe(
			false,
		);
		for (const answer of [
			{ kind: "done", done: true, changed: false },
			{ kind: "gone", message: "m" },
		])
			expect(reminderDoneResultSchema.parse(overTheWire(answer))).toEqual(answer);
		for (const answer of [{ kind: "removed" }, { kind: "gone", message: "m" }])
			expect(reminderRemoveResultSchema.parse(overTheWire(answer))).toEqual(answer);
		expect(reminderRemoveResultSchema.safeParse({ kind: "stale", message: "m" }).success).toBe(false);
	});
});

describe("the Christmas page on the wire (MR-491 to MR-495)", () => {
	it("every season's data survives JSON unchanged", () => {
		for (const scenario of ["list", "empty", "over", "closed"] as const) {
			const data = christmasFixtures(scenario, "member");
			expect(christmasDataSchema.parse(overTheWire(data))).toEqual(data);
		}
	});

	it("refuses data that isn't a season", () => {
		const data = christmasFixtures("list");
		const bad = (over: object) => christmasDataSchema.safeParse({ ...data, ...over }).success;
		expect(bad({})).toBe(true);
		expect(bad({ today: "2026-02-31" })).toBe(false);
		expect(bad({ year: 1999 })).toBe(false);
		expect(bad({ viewerRole: "owner" })).toBe(false);
		expect(bad({ gifts: [{ ...data.gifts[0], buyer: "" }] })).toBe(false);
		expect(bad({ gifts: [{ ...data.gifts[0], plannedCents: 1.5 }] })).toBe(false);
		expect(bad({ budgets: [{ buyer: "santa", cents: -1 }] })).toBe(false);
	});

	it("the people list's writes and answers round trip", () => {
		const add = { requestId: "p1", year: 2026, entry: { list: "person", name: "Lurch" } };
		expect(christmasEntryBodySchema.parse(overTheWire(add))).toEqual(add);
		expect(christmasEntryBodySchema.safeParse({ ...add, entry: { list: "x", name: "n" } }).success).toBe(
			false,
		);
		for (const a of [
			{ kind: "saved", id: "p", change: "created" },
			{ kind: "refused", errors: { name: "No." }, first: "name" },
			{ kind: "full", message: "m" },
		]) {
			expect(christmasEntryResultSchema.parse(overTheWire(a))).toEqual(a);
		}
		const remove = { requestId: "p2", year: 2026, list: "person", basis: "[1]" };
		expect(christmasEntryRemoveBodySchema.parse(remove)).toEqual(remove);
		expect(christmasEntryRemoveResultSchema.parse({ kind: "refused", message: "m" })).toEqual({
			kind: "refused",
			message: "m",
		});
	});

	it("the writes and their answers round trip, and strict bodies refuse extras", () => {
		const save = {
			requestId: "r1",
			year: 2026,
			recipient: "Pugsley",
			item: "Chess set",
			links: ["https://example.com/chess"],
			plannedCents: null,
			actualCents: null,
			buyer: null,
			store: "Bulb Barn",
			wrapped: true,
			sent: false,
			purchasedOn: null,
			note: null,
			fundId: null,
		};
		expect(christmasSaveBodySchema.parse(overTheWire(save))).toEqual(save);
		expect(christmasSaveBodySchema.safeParse({ ...save, addedBy: "x" }).success).toBe(false);
		expect(christmasSaveBodySchema.safeParse({ ...save, purchasedOn: "2026-13-01" }).success).toBe(false);
		const answers = [
			{ kind: "saved", id: "g", change: "created" },
			{ kind: "refused", errors: { planned: "No." }, first: "planned" },
			{ kind: "closed", message: "m" },
		];
		for (const a of answers) expect(christmasSaveResultSchema.parse(overTheWire(a))).toEqual(a);
		expect(
			christmasSaveResultSchema.safeParse({ kind: "refused", errors: { size: "x" }, first: "size" }).success,
		).toBe(false);
		const remove = { requestId: "r2", year: 2026, basis: "[1]" };
		expect(christmasRemoveBodySchema.parse(remove)).toEqual(remove);
		expect(christmasRemoveResultSchema.parse({ kind: "removed" })).toEqual({ kind: "removed" });
		expect(christmasRemoveResultSchema.safeParse({ kind: "removed", extra: 1 }).success).toBe(true);
		const budget = { requestId: "r3", year: 2026, buyer: "santa", cents: 0 };
		expect(christmasBudgetBodySchema.parse(budget)).toEqual(budget);
		expect(christmasBudgetBodySchema.safeParse({ ...budget, buyer: "" }).success).toBe(false);
		expect(christmasBudgetResultSchema.parse({ kind: "saved", same: true })).toEqual({
			kind: "saved",
			same: true,
		});
		const close = { requestId: "r4", year: 2026 };
		expect(christmasCloseBodySchema.parse(close)).toEqual(close);
		const closed = { kind: "closed", keptCount: 1, archivedCount: 2, words: "w" };
		expect(christmasCloseResultSchema.parse(closed)).toEqual(closed);
	});
});

describe("the spending breakdown", () => {
	it("goes out and comes back the same, the report and the choices alike", () => {
		const snapshot = ledgerSnapshot("gomez");
		const now = new Date("2026-12-03T15:00:00Z");
		for (const query of [
			{},
			{ pick: { kind: "fund", id: "fester" } },
			{ pick: { kind: "fund", id: "no" } },
		] as const) {
			const page = breakdownPage(snapshot, now, query);
			expect(breakdownPageSchema.parse(overTheWire(page))).toEqual(page);
		}
	});

	it("carries the query both ways", () => {
		for (const query of [
			{},
			{ pick: { kind: "fund", id: "fester" }, from: parseIsoDate("2026-11-01") },
			{
				pick: { kind: "tag", tag: "sandals" },
				from: parseIsoDate("2026-11-01"),
				to: parseIsoDate("2026-11-01"),
			},
		] as const) {
			expect(breakdownQuerySchema.parse(breakdownParamsOf(query))).toEqual(query);
		}
	});
});

describe("receipts on the wire (MR-502)", () => {
	const data = {
		today: "2026-12-03",
		receipts: receiptFixtures("list"),
		charges: receiptChargeFixtures(),
		storage: true,
	};

	it("the page's data survives JSON", () => {
		expect(receiptsDataSchema.parse(JSON.parse(JSON.stringify(data)))).toEqual(data);
		expect(receiptsDataSchema.safeParse({ ...data, storage: "yes" }).success).toBe(false);
	});

	it("takes the four presses with their ids and nothing extra", () => {
		const upload = { requestId: "contract-request-1", type: "image/png", data: "aGk=" };
		const save = {
			requestId: "contract-request-1",
			store: "Night Market",
			receiptNumber: null,
			boughtOn: "2026-12-01",
			totalCents: 500,
			taxCents: null,
			lines: [{ description: "Candle", cents: 500 }],
			entryId: null,
			acceptGap: false,
		};
		const id = { requestId: "contract-request-1" };
		for (const [schema, body] of [
			[receiptUploadBodySchema, upload],
			[receiptSaveBodySchema, save],
			[receiptReadBodySchema, id],
			[receiptRemoveBodySchema, id],
		] as const) {
			expect(schema.safeParse(body).success).toBe(true);
			expect(schema.safeParse({ ...body, createdBy: "gomez" }).success).toBe(false);
			expect(schema.safeParse({ ...body, requestId: "" }).success).toBe(false);
		}
		expect(receiptUploadBodySchema.safeParse({ ...upload, type: "image/gif" }).success).toBe(false);
		expect(receiptSaveBodySchema.safeParse({ ...save, totalCents: 1.5 }).success).toBe(false);
		expect(receiptSaveBodySchema.safeParse({ ...save, boughtOn: "2026-02-30" }).success).toBe(false);
	});

	it("reads each answer back", () => {
		for (const [schema, answers] of [
			[
				receiptUploadResultSchema,
				[
					{ kind: "added", id: "a" },
					{ kind: "refused", message: "No." },
				],
			],
			[
				receiptReadResultSchema,
				[
					{ kind: "read" },
					{ kind: "unread", message: "No." },
					{ kind: "resting", message: "No." },
					{ kind: "gone", message: "No." },
				],
			],
			[
				receiptSaveResultSchema,
				[
					{ kind: "saved", id: "a" },
					{ kind: "refused", errors: { gap: "No." }, first: "gap" },
					{ kind: "stale", message: "No." },
					{ kind: "gone", message: "No." },
				],
			],
			[receiptRemoveResultSchema, [{ kind: "removed" }, { kind: "gone", message: "No." }]],
			[receiptFileSchema, [{ type: "application/pdf", data: "aGk=" }]],
		] as const) {
			for (const answer of answers) expect(schema.parse(answer)).toEqual(answer);
			expect(schema.safeParse({ kind: "other" }).success).toBe(false);
		}
	});
});

describe("the retirement wire", () => {
	it("carries the Addams household's snapshot both ways", () => {
		const answer = {
			snapshot: retirementFixture(),
			meta: {
				people: {},
				accounts: { "ret-001": "2026-12-01T00:00:00.000Z" },
				estimates: {},
				assumptions: "",
			},
			canEdit: true,
		};
		expect(retirementResponseSchema.parse(JSON.parse(JSON.stringify(answer)))).toEqual(answer);
	});

	it("reads each write and each answer, and refuses a figure that isn't whole", () => {
		const profile = { requestId: "r1", basis: "", birthMonth: null, targetAge: 65 };
		expect(retirementProfileBodySchema.parse(profile)).toEqual(profile);
		const create = {
			requestId: "r2",
			personId: "gomez",
			account: { name: "IRA", kind: "ira", ownMonthlyCents: 1, employerMonthlyCents: 0, last4: "" },
			balance: { cents: 100, asOf: "2026-12-03" },
		};
		expect(retirementAccountCreateBodySchema.parse(create)).toEqual(create);
		expect(
			retirementAccountCreateBodySchema.safeParse({ ...create, balance: { cents: 1.5, asOf: "2026-12-03" } })
				.success,
		).toBe(false);
		const estimate = {
			requestId: "r3",
			personId: "gomez",
			basis: "",
			at62Cents: 1,
			at67Cents: 2,
			at70Cents: 3,
		};
		expect(retirementEstimateBodySchema.parse(estimate)).toEqual(estimate);
		for (const answer of [
			{ result: "saved", message: "Saved." },
			{ result: "refused", message: "No.", errors: { at67: "No." }, first: "at67" },
			{ result: "stale", message: "No." },
			{ result: "gone", message: "No." },
		]) {
			expect(retirementWriteResultSchema.parse(answer)).toEqual(answer);
		}
	});
});

describe("college on the wire (MR-560 to MR-566)", () => {
	const kid = {
		name: "Kid D",
		birthYear: 2015,
		birthMonth: 4,
		goal: "undecided",
		startYear: 2033,
		balanceCents: 0,
		balanceAsOf: "2026-12-03",
		monthlyCents: 1_000,
		yearCostCents: 100_000,
	};

	it("the read survives JSON, with and without the optional figures", () => {
		for (const scenario of COLLEGE_SCENARIOS) {
			const response = {
				snapshot: collegeScenario(scenario),
				canEdit: true,
				meta: { "college-001": { basis: "v1" } },
				assumptionsBasis: "none",
			};
			expect(collegeResponseSchema.parse(overTheWire(response))).toEqual(response);
		}
		expect(collegeResponseSchema.safeParse({ canEdit: true }).success).toBe(false);
	});

	it("the four writes survive JSON, and an unknown field or a fraction of a cent is refused", () => {
		const requestId = "req-1";
		const bodies = [
			[collegeKidCreateBodySchema, { requestId, kid }],
			[collegeKidEditBodySchema, { requestId, basis: "v1", kid }],
			[collegeKidRemoveBodySchema, { requestId, basis: "v1" }],
			[
				collegeAssumptionsBodySchema,
				{
					requestId,
					basis: "none",
					assumptions: { growthBp: 500, costIncreaseBp: 300, fourYearCents: 100, twoYearCents: 100 },
				},
			],
		] as const;
		for (const [schema, body] of bodies) {
			expect(schema.parse(overTheWire(body))).toEqual(body);
			expect(schema.safeParse({ ...body, extra: 1 }).success).toBe(false);
			expect(schema.safeParse({ ...body, requestId: "x".repeat(55) }).success).toBe(false);
		}
		// A price year is the server's to set, so a write can't send one.
		expect(
			collegeAssumptionsBodySchema.safeParse({ ...bodies[3][1], assumptions: COLLEGE_DEFAULTS }).success,
		).toBe(false);
		for (const change of [
			{ balanceCents: 1.5 },
			{ balanceCents: 1_000_000_001 },
			{ yearCostPriceYear: 2026 },
			{ birthDay: 3 },
			{ name: "x".repeat(201) },
		]) {
			expect(collegeKidCreateBodySchema.safeParse({ requestId, kid: { ...kid, ...change } }).success).toBe(
				false,
			);
		}
	});

	it("each answer survives JSON", () => {
		const kidAnswers = [
			{ result: "saved", kidId: "college-1", message: "Saved." },
			{ result: "refused", message: "No.", errors: { name: "Type a name." }, first: "name" },
			{ result: "refused", message: "The list is full.", errors: {}, first: null },
			{ result: "stale", message: "Old." },
			{ result: "gone", message: "Gone." },
		];
		for (const answer of kidAnswers)
			expect(collegeKidResultSchema.parse(overTheWire(answer))).toEqual(answer);
		const answers = [
			{ result: "saved", message: "Saved." },
			{ result: "refused", message: "No.", errors: { growth: "Too high." }, first: "growth" },
			{ result: "stale", message: "Old." },
		];
		for (const answer of answers)
			expect(collegeAssumptionsResultSchema.parse(overTheWire(answer))).toEqual(answer);
		expect(collegeKidResultSchema.safeParse({ result: "other" }).success).toBe(false);
	});
});

describe("the Net worth card on the wire (MR-640 to MR-643)", () => {
	const today = parseIsoDate("2027-03-15");
	const from = parseIsoDate("2026-01-01");
	const then = parseIsoDate("2027-01-31");
	// Every optional part at once: a change with something left out, a missing balance, an old one and a point's note.
	const view = netWorthView({
		today,
		recordingSince: then,
		items: [
			{
				key: "account:c",
				group: "checking",
				name: "Checking",
				from,
				now: { cents: 200, asOf: then },
				records: [{ day: then, asOf: then, cents: 100 }],
			},
			{ key: "account:s", group: "savings", name: "Savings", from, records: [] },
			{ key: "college:1", group: "college", name: "A", from, now: { cents: 5, asOf: today }, records: [] },
		],
	});

	it("survives JSON with every optional part", () => {
		expect([view.change?.leftOut, view.missing, view.old, view.points.at(0)?.note]).not.toContain(undefined);
		expect(netWorthViewSchema.parse(overTheWire(view))).toEqual(view);
	});

	it("survives JSON when empty, and refuses a stray field or a fraction of a cent", () => {
		const empty = netWorthView({ today, items: [] });
		expect(netWorthViewSchema.parse(overTheWire(empty))).toEqual(empty);
		expect(netWorthViewSchema.safeParse({ ...view, extra: 1 }).success).toBe(false);
		expect(netWorthViewSchema.safeParse({ ...view, totalCents: 1.5 }).success).toBe(false);
	});
});
