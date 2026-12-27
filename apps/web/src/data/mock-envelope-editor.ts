/**
 * The mock of the Envelopes page's data (dev, the demo and tests only: nothing here is real, and nothing is stored anywhere but
 * memory). It answers what the Worker answers, with the same core checks on its own rows: a save is checked again by
 * `envelopeFormCheck` (a form that isn't good comes back `refused` with core's words), an envelope that isn't there is `gone`,
 * a weekly one is `blocked`, another person's private one is `gone` (nobody but its maker reads it), a save made from an older version is `stale`, and a close keeps the row
 * (it sets the closed day; nothing is deleted). The same request id answers the same and writes once; the same id for something
 * else rejects with a 409. An open custom budget envelope with nothing left closes by itself after each write, as the Worker does
 * (a fund never does). A closed envelope whose closing week has passed is archived: the page doesn't list it and every write
 * for it answers `blocked` in plain words (MR-136). A fund takes money in and a check back (MR-135): the same checks as the Worker.
 * The household starts as `?envelopes=list|empty` says. Both people read the page and both change custom and fund envelopes
 * (MR-132): the Member's calls go through the same checks, with the one difference the Worker has: a weekly envelope's `blocked`
 * words say only the Admin changes its amount. Another person's private envelope has an opaque id for the Admin as for her, so it
 * is `gone` to both. What stays the Admin's is a fund's money (back from savings, a check back: MR-135; a correction and its
 * Undo: MR-138): a Member's rejects 403 with the Worker's words.
 */

import {
	amountText,
	dateInZone,
	envelopeFormCheck,
	envelopeWeek,
	fundCorrectionCheck,
	fundCorrectionDone,
	fundGoalCheck,
	fundGoalDone,
	fundGoalText,
	fundLeftText,
	fundMoneyCheck,
	isArchived,
	isEnvelopeLocked,
	reopenCheck,
	weekChangeCheck,
	WEEKLY_LOCKED,
	type EnvelopeFacts,
	type EnvelopeRecord,
	type EnvelopesSnapshot,
	type TakenTag,
	type WeekAction,
} from "@home-budget/core";
import {
	ENVELOPE_ARCHIVED_WORDS,
	ENVELOPE_GONE_WORDS,
	ENVELOPE_STALE_WORDS,
	FUND_CORRECTION_GONE_WORDS,
	FUND_CORRECTION_ONLY_WORDS,
	FUND_GOAL_ONLY_WORDS,
	FUND_ONLY_WORDS,
	WEEK_ROLLED_WORDS,
	type EnvelopeChangeBody,
	type WeekChangeBody,
	type EnvelopeChangeResult,
	type EnvelopeSaveBody,
	type EnvelopeSaveResult,
	type FundCorrectionBody,
	type FundCorrectionResult,
	type FundCorrectionUndoBody,
	type FundCorrectionUndoResult,
	type FundGoalBody,
	type FundGoalResult,
	type FundMoneyBody,
	type FundMoneyResult,
	type WeeklyAmountBody,
	type WeeklyAmountResult,
} from "@home-budget/core/wire";
import {
	envelopeFacts,
	envelopeReservedWords,
	envelopesSnapshotFromFacts,
	settings,
	shiftDay,
	type EnvelopesScenario,
} from "@home-budget/mocks";
import { DataSourceError, type Role } from "./data-source.ts";
import { createMockWeeklyAmount } from "./mock-weekly-amount.ts";

/** What has moved an envelope's numbers since the page loaded. */
export interface EnvelopeDrift {
	readonly spentCents: number;
	readonly leftCents: number;
}

/**
 * The Envelopes page's calls as the mock answers them, plus `envelopeAudit` for tests; `mock-data-source.ts` spreads them
 * into the whole mock source.
 */
export interface MockEnvelopeEditor {
	envelopesEditorSnapshot(): Promise<EnvelopesSnapshot>;
	saveEnvelope(body: EnvelopeSaveBody): Promise<EnvelopeSaveResult>;
	closeEnvelope(id: string, body: EnvelopeChangeBody): Promise<EnvelopeChangeResult>;
	reopenEnvelope(id: string, body: EnvelopeChangeBody): Promise<EnvelopeChangeResult>;
	closeEnvelopeWeek(id: string, body: WeekChangeBody): Promise<EnvelopeChangeResult>;
	reopenEnvelopeWeek(id: string, body: WeekChangeBody): Promise<EnvelopeChangeResult>;
	fundMoney(id: string, body: FundMoneyBody): Promise<FundMoneyResult>;
	saveWeeklyAmount(id: string, body: WeeklyAmountBody): Promise<WeeklyAmountResult>;
	fundCorrection(id: string, body: FundCorrectionBody): Promise<FundCorrectionResult>;
	fundGoal(id: string, body: FundGoalBody): Promise<FundGoalResult>;
	undoFundCorrection(
		id: string,
		correctionId: string,
		body: FundCorrectionUndoBody,
	): Promise<FundCorrectionUndoResult>;
	/** What the Worker would write in the audit log, in order: who did what to which envelope (never what it held). */
	envelopeAudit(): readonly string[];
}

/** A call that throws (a reused request id) rejects instead, as a call to the Worker does. */
const attempt = <T>(run: () => Promise<T>): Promise<T> => {
	try {
		return run();
	} catch (error) {
		return Promise.reject(error instanceof Error ? error : new Error(String(error)));
	}
};

/** The Worker's refusal for the week buttons (`requireAdmin("closeWeek")`). */
const NOT_FOR_YOU_WEEK = "Only an Admin can close a weekly envelope for the week, or reopen it.";
const USED = "That request id was already used for something else. Make a new request.";
/** The Worker's refusal for a fund's money (`requireAdmin("fundMoney")`): back from savings, a check back, a correction and its Undo. */
const NOT_FOR_YOU =
	"Only an Admin can change a fund's money: money back from savings, giving money back, or correcting what it has left.";

/**
 * The mock envelopes for one signed-in person, kept in memory. As in the Worker, a Member is refused (403) a fund's money
 * and corrections, closing or reopening a week, and weekly amounts.
 */
export function createMockEnvelopeEditor(options: {
	readonly personId: string;
	readonly role: Role;
	readonly start: EnvelopesScenario | undefined;
	readonly clock: Date;
	/** Whole days the public demo follows today by (0 for a scenario). */
	readonly days: number;
	/** The public demo's own envelope numbers, instead of the scenario's. */
	readonly facts?: readonly EnvelopeFacts[];
	/** The public demo: what the other pages have changed, added to the numbers on each read. */
	readonly drift?: () => ReadonlyMap<string, EnvelopeDrift>;
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	readonly fail: () => Promise<never> | undefined;
}): MockEnvelopeEditor {
	const { personId, role, fail } = options;
	/** Both roles write; the mock's own failure switch is the only guard. */
	const guard = (): Promise<never> | undefined => fail();
	/** A fund's money and its correction are the Admin's (MR-135, MR-138): a Member is refused first (403), like the Worker's guard. */
	const adminGuard = (): Promise<never> | undefined =>
		role === "admin" ? fail() : Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
	const today = dateInZone(options.clock, settings.timeZone);
	let facts: readonly EnvelopeFacts[] = (options.facts ?? envelopeFacts(options.start ?? "list")).map(
		(f) => ({
			...f,
			...(f.start === undefined ? {} : { start: shiftDay(f.start, options.days) }),
			...(f.end === undefined ? {} : { end: shiftDay(f.end, options.days) }),
			...(f.closedOn === undefined ? {} : { closedOn: shiftDay(f.closedOn, options.days) }),
		}),
	);
	const audit: string[] = [];
	const seenSaves = new Map<string, { readonly request: string; readonly result: EnvelopeSaveResult }>();
	const seenChanges = new Map<string, { readonly request: string; readonly result: EnvelopeChangeResult }>();
	const seenMoney = new Map<string, FundMoneyResult>();
	const seenCorrections = new Map<string, FundCorrectionResult>();
	const seenGoals = new Map<string, FundGoalResult>();
	const seenUndos = new Map<string, FundCorrectionUndoResult>();
	/** A fund's corrections (MR-138), in the order made: the signed difference each took off Left, and whether Undo has stopped it. */
	const corrections: { id: string; fundId: string; cents: number; undone: boolean }[] = [];

	const drifted = (): readonly EnvelopeFacts[] => {
		const drift = options.drift?.();
		if (drift === undefined) return facts;
		return facts.map((f) => {
			const moved = drift.get(f.id);
			if (moved === undefined) return f;
			return {
				...f,
				spentCents: f.spentCents + moved.spentCents,
				leftCents: f.leftCents === null ? null : f.leftCents + moved.leftCents,
			};
		});
	};
	const snapshot = (): EnvelopesSnapshot => envelopesSnapshotFromFacts(personId, drifted(), today);
	const allTaken = (): TakenTag[] => [
		...facts.map((f) => ({
			tag: f.tag,
			...(f.private && f.createdBy !== personId ? {} : { by: f.name }),
		})),
		...envelopeReservedWords().filter((w) => !facts.some((f) => f.tag === w.tag)),
	];
	const replace = (id: string, next: (f: EnvelopeFacts) => EnvelopeFacts): void => {
		facts = facts.map((f) => (f.id === id ? { ...next(f), version: f.version + 1 } : f));
	};
	/** Puts a fund's counted corrections into its numbers again (a fund none was made on carries none, as in the Worker). */
	const applyCorrections = (id: string): void => {
		const counted = corrections.filter((c) => c.fundId === id && !c.undone);
		const adjusted = counted.reduce((sum, c) => sum + c.cents, 0);
		facts = facts.map((f) => {
			if (f.id !== id || f.fund === undefined) return f;
			const { startCents, spentCents, returnedCents, paidBackCents } = f.fund;
			const fund: NonNullable<EnvelopeFacts["fund"]> = {
				startCents,
				spentCents,
				returnedCents,
				paidBackCents,
				...(counted.length === 0 ? {} : { adjustedCents: adjusted }),
				...(f.fund.goal === undefined ? {} : { goal: f.fund.goal }),
			};
			return {
				...f,
				fund,
				spentCents: spentCents + returnedCents + adjusted,
				leftCents: startCents - spentCents - returnedCents - adjusted,
			};
		});
	};
	/** Closes each open custom envelope with nothing left, by itself. */
	const closeUsedUp = (): void => {
		for (const f of facts) {
			if (
				f.cadence === "custom" &&
				f.kind === "budget" &&
				!f.builtIn &&
				f.closedOn === undefined &&
				f.leftCents !== null &&
				f.leftCents <= 0
			) {
				replace(f.id, (g) => ({ ...g, closedOn: today }));
				audit.push(`system: close ${f.id}`);
			}
		}
	};

	/**
	 * The numbers an envelope shows after a save: a budget's total and what is left of it; a fund's tally from what it started
	 * with (its Total), less what was spent and given back, and what has been paid back. The Worker reads them back from the entries.
	 */
	const numbersOf = (
		kind: EnvelopeFacts["kind"],
		cents: number,
		before: EnvelopeFacts | undefined,
	): Pick<EnvelopeFacts, "amountCents" | "spentCents" | "leftCents" | "fund"> => {
		const spent = before?.spentCents ?? 0;
		if (kind === "budget") {
			return { amountCents: cents, spentCents: spent, leftCents: cents - spent, fund: undefined };
		}
		const fund = {
			startCents: cents,
			spentCents: before?.fund?.spentCents ?? spent,
			returnedCents: before?.fund?.returnedCents ?? 0,
			paidBackCents: before?.fund?.paidBackCents ?? 0,
			// A fund keeps its goal through an edit (MR-320).
			...(before?.fund?.goal === undefined ? {} : { goal: before.fund.goal }),
		};
		return {
			amountCents: fund.startCents,
			spentCents: fund.spentCents + fund.returnedCents,
			leftCents: fund.startCents - fund.spentCents - fund.returnedCents,
			fund,
		};
	};

	/** The envelope a request names, as this person may change it. */
	const target = (
		id: string,
		version: number | undefined,
	):
		| { readonly kind: "ok"; readonly record: EnvelopeRecord }
		| { readonly kind: "gone" | "stale" | "blocked"; readonly message: string } => {
		const raw = facts.find((f) => f.id === id);
		if (raw === undefined) return { kind: "gone", message: ENVELOPE_GONE_WORDS };
		if (
			isArchived(
				{ builtIn: raw.builtIn, ...(raw.closedOn === undefined ? {} : { closedOn: raw.closedOn }) },
				today,
			)
		)
			return { kind: "blocked", message: ENVELOPE_ARCHIVED_WORDS };
		const record = snapshot().envelopes.find((e) => e.id === id);
		if (record === undefined) return { kind: "gone", message: ENVELOPE_GONE_WORDS };
		if (isEnvelopeLocked(record)) return { kind: "blocked", message: WEEKLY_LOCKED };
		if (version !== undefined && raw.version !== version)
			return { kind: "stale", message: ENVELOPE_STALE_WORDS };
		return { kind: "ok", record };
	};

	/** The answer a request id got before, for the same request; the same id for another request is a 409. */
	const replay = <T>(
		seen: ReadonlyMap<string, { readonly request: string; readonly result: T }>,
		other: ReadonlyMap<string, unknown>,
		requestId: string,
		request: string,
	): T | undefined => {
		// One id belongs to one press, whichever kind of write it was (the Worker keeps them in one audit log).
		if (other.has(requestId)) throw new DataSourceError(USED, { status: 409 });
		const first = seen.get(requestId);
		if (first === undefined) return undefined;
		if (first.request !== request) throw new DataSourceError(USED, { status: 409 });
		return first.result;
	};

	return {
		envelopesEditorSnapshot: () => fail() ?? Promise.resolve(snapshot()),

		saveEnvelope: (body) =>
			attempt(() => {
				const blocked = guard();
				if (blocked !== undefined) return blocked;
				const request = JSON.stringify([
					body.id ?? null,
					body.version ?? null,
					body.name,
					body.tag,
					body.kind,
					body.start,
					body.end,
					body.cents,
					body.private,
				]);
				const again = replay(seenSaves, seenChanges, body.requestId, request);
				if (again !== undefined) return Promise.resolve(again);
				let current: EnvelopeRecord | undefined;
				if (body.id !== undefined) {
					const found = target(body.id, body.version ?? 0);
					if (found.kind !== "ok") return Promise.resolve({ kind: found.kind, message: found.message });
					current = found.record;
				}
				const checked = envelopeFormCheck(
					{ today, taken: allTaken(), ...(current === undefined ? {} : { current }) },
					{
						...(body.id === undefined ? {} : { id: body.id }),
						name: body.name,
						tag: body.tag,
						kind: body.kind,
						start: body.start,
						end: body.end,
						amountText: amountText(body.cents),
						private: body.private,
					},
				);
				if (!checked.ok)
					return Promise.resolve({ kind: "refused", errors: checked.errors, first: checked.first });
				const r = checked.request;
				let id: string;
				if (current === undefined) {
					id = `env-req-${body.requestId}`;
					facts = [
						...facts,
						{
							id,
							name: r.name,
							tag: r.tag,
							kind: r.kind,
							cadence: "custom",
							start: r.start,
							end: r.end,
							...numbersOf(r.kind, r.cents, undefined),
							private: r.private,
							createdBy: personId,
							builtIn: false,
							version: 1,
						},
					];
					audit.push(`${personId}: create ${id}`);
				} else {
					id = current.id;
					replace(id, (f) => ({
						...f,
						name: r.name,
						kind: r.kind,
						start: r.start,
						end: r.end,
						...numbersOf(r.kind, r.cents, f),
						private: r.private,
					}));
					audit.push(`${personId}: update ${id}`);
				}
				closeUsedUp();
				const result: EnvelopeSaveResult = { kind: "saved", id };
				seenSaves.set(body.requestId, { request, result });
				return Promise.resolve(result);
			}),

		fundMoney: (id, body) =>
			attempt(() => {
				const blocked = adminGuard();
				if (blocked !== undefined) return blocked;
				const first = seenMoney.get(body.requestId);
				if (first !== undefined) return Promise.resolve(first);
				const found = target(id, undefined);
				if (found.kind !== "ok")
					return Promise.resolve({
						kind: found.kind === "gone" ? "gone" : "blocked",
						message: found.message,
					});
				const raw = facts.find((f) => f.id === id);
				if (raw?.fund === undefined || raw.start === undefined)
					return Promise.resolve({ kind: "blocked", message: FUND_ONLY_WORDS });
				const checked = fundMoneyCheck(
					body.kind,
					{ today, start: raw.start, tallyCents: raw.leftCents ?? 0 },
					{ amountText: amountText(body.cents), day: body.day, note: body.note },
				);
				if (!checked.ok)
					return Promise.resolve({ kind: "refused", errors: checked.errors, first: checked.first });
				const { fund } = raw;
				const deposit = body.kind === "deposit";
				const next = deposit
					? { ...fund, paidBackCents: fund.paidBackCents + body.cents }
					: { ...fund, returnedCents: fund.returnedCents + body.cents };
				// The version counts the envelope's own history; an entry added to it doesn't move it (as in the Worker).
				facts = facts.map((f) =>
					f.id === id
						? {
								...f,
								fund: next,
								amountCents: next.startCents,
								spentCents: next.spentCents + next.returnedCents + (next.adjustedCents ?? 0),
								leftCents: next.startCents - next.spentCents - next.returnedCents - (next.adjustedCents ?? 0),
							}
						: f,
				);
				audit.push(`${personId}: ${deposit ? "deposit" : "check back"} ${id}`);
				const result: FundMoneyResult = { kind: "recorded", entryId: `fund-${body.requestId}` };
				seenMoney.set(body.requestId, result);
				return Promise.resolve(result);
			}),

		fundGoal: (id, body) =>
			attempt(() => {
				const first = seenGoals.get(body.requestId);
				if (first !== undefined) return Promise.resolve(first);
				const found = target(id, undefined);
				if (found.kind !== "ok")
					return Promise.resolve({
						kind: found.kind === "gone" ? "gone" : "blocked",
						message: found.message,
					});
				const raw = facts.find((f) => f.id === id);
				if (raw?.fund === undefined)
					return Promise.resolve({ kind: "blocked", message: FUND_GOAL_ONLY_WORDS });
				if (raw.closedOn !== undefined)
					return Promise.resolve({
						kind: "blocked",
						message: "A closed fund takes no goal. Reopen it first.",
					});
				const checked = fundGoalCheck(
					{ today },
					{ targetText: fundGoalText(body.goal ?? undefined), dateText: body.goal?.date ?? "" },
				);
				if (!checked.ok)
					return Promise.resolve({ kind: "refused", errors: checked.errors, first: checked.first });
				const { goal } = checked.request;
				const { startCents, spentCents, returnedCents, paidBackCents, adjustedCents } = raw.fund;
				replace(id, (f) => ({
					...f,
					fund: {
						startCents,
						spentCents,
						returnedCents,
						paidBackCents,
						...(adjustedCents === undefined ? {} : { adjustedCents }),
						...(goal === null ? {} : { goal }),
					},
				}));
				audit.push(`${personId}: goal ${id}`);
				const result: FundGoalResult = { kind: "saved", message: fundGoalDone(checked.request) };
				seenGoals.set(body.requestId, result);
				return Promise.resolve(result);
			}),

		fundCorrection: (id, body) =>
			attempt(() => {
				const blocked = adminGuard();
				if (blocked !== undefined) return blocked;
				const first = seenCorrections.get(body.requestId);
				if (first !== undefined) return Promise.resolve(first);
				const found = target(id, undefined);
				if (found.kind !== "ok")
					return Promise.resolve({
						kind: found.kind === "gone" ? "gone" : "blocked",
						message: found.message,
					});
				const raw = facts.find((f) => f.id === id);
				if (raw?.fund === undefined || raw.start === undefined)
					return Promise.resolve({ kind: "blocked", message: FUND_CORRECTION_ONLY_WORDS });
				const checked = fundCorrectionCheck(
					{ today, start: raw.start, startCents: raw.fund.startCents, leftCents: raw.leftCents ?? 0 },
					{ leftText: fundLeftText(body.leftCents), day: body.day, note: body.note },
				);
				if (!checked.ok)
					return Promise.resolve({ kind: "refused", errors: checked.errors, first: checked.first });
				const correctionId = `fcor-${body.requestId}`;
				corrections.push({ id: correctionId, fundId: id, cents: checked.request.deltaCents, undone: false });
				applyCorrections(id);
				audit.push(`${personId}: correct ${id}`);
				const result: FundCorrectionResult = {
					kind: "recorded",
					correctionId,
					message: fundCorrectionDone(checked.request),
				};
				seenCorrections.set(body.requestId, result);
				return Promise.resolve(result);
			}),

		undoFundCorrection: (id, correctionId, body) =>
			attempt(() => {
				const blocked = adminGuard();
				if (blocked !== undefined) return blocked;
				const first = seenUndos.get(body.requestId);
				if (first !== undefined) return Promise.resolve(first);
				const found = target(id, undefined);
				if (found.kind !== "ok")
					return Promise.resolve({
						kind: found.kind === "gone" ? "gone" : "blocked",
						message: found.message,
					});
				const own = corrections.find((c) => c.id === correctionId && c.fundId === id);
				if (own === undefined || own.undone)
					return Promise.resolve({ kind: "gone", message: FUND_CORRECTION_GONE_WORDS });
				own.undone = true;
				applyCorrections(id);
				audit.push(`${personId}: undo correction ${id}`);
				const result: FundCorrectionUndoResult = {
					kind: "undone",
					message: "The correction is undone. The fund's numbers are back as they were.",
				};
				seenUndos.set(body.requestId, result);
				return Promise.resolve(result);
			}),

		closeEnvelope: (id, body) => attempt(() => change("close", id, body)),
		reopenEnvelope: (id, body) => attempt(() => change("reopen", id, body)),
		closeEnvelopeWeek: (id, body) => attempt(() => changeWeek("close", id, body)),
		reopenEnvelopeWeek: (id, body) => attempt(() => changeWeek("reopen", id, body)),
		saveWeeklyAmount: createMockWeeklyAmount({
			isAdmin: role === "admin",
			today,
			personId,
			fail,
			facts: () => facts,
			replace,
			audit,
		}),
		envelopeAudit: () => audit,
	};

	/** Closes a weekly envelope for this week, or reopens it (MR-184, MR-185): the checks are core's, the write is the mock's own. */
	function changeWeek(action: WeekAction, id: string, body: WeekChangeBody): Promise<EnvelopeChangeResult> {
		const blocked =
			role === "admin" ? fail() : Promise.reject(new DataSourceError(NOT_FOR_YOU_WEEK, { status: 403 }));
		if (blocked !== undefined) return blocked;
		const request = `${action}-week|${id}|${String(body.version)}|${body.weekStart}`;
		const again = replay(seenChanges, seenSaves, body.requestId, request);
		if (again !== undefined) return Promise.resolve(again);
		// The week the page showed is over (the mock's day moves with the public demo): nothing is changed.
		if (body.weekStart !== envelopeWeek(today).start) {
			return Promise.resolve({ kind: "stale", message: WEEK_ROLLED_WORDS });
		}
		const raw = facts.find((f) => f.id === id);
		const record = snapshot().envelopes.find((e) => e.id === id);
		if (raw === undefined || record === undefined) {
			return Promise.resolve({ kind: "gone", message: ENVELOPE_GONE_WORDS });
		}
		if (raw.version !== body.version)
			return Promise.resolve({ kind: "stale", message: ENVELOPE_STALE_WORDS });
		const checked = weekChangeCheck(record, action, "admin");
		if (!checked.ok) return Promise.resolve({ kind: "blocked", message: checked.message });
		replace(id, (f) => ({ ...f, closedThisWeek: action === "close" ? true : undefined }));
		audit.push(`${personId}: ${action}-week ${id}`);
		const result: EnvelopeChangeResult = { kind: action === "close" ? "closed" : "reopened" };
		seenChanges.set(body.requestId, { request, result });
		return Promise.resolve(result);
	}

	function change(
		action: "close" | "reopen",
		id: string,
		body: EnvelopeChangeBody,
	): Promise<EnvelopeChangeResult> {
		const blocked = guard();
		if (blocked !== undefined) return blocked;
		const request = `${action}|${id}|${String(body.version)}`;
		const again = replay(seenChanges, seenSaves, body.requestId, request);
		if (again !== undefined) return Promise.resolve(again);
		const found = target(id, body.version);
		if (found.kind !== "ok") return Promise.resolve({ kind: found.kind, message: found.message });
		if (action === "close") {
			if (found.record.closedOn !== null) {
				return Promise.resolve({
					kind: "blocked",
					message: "It is already closed. The list has been read again.",
				});
			}
			replace(id, (f) => ({ ...f, closedOn: today }));
		} else {
			const allowed = reopenCheck(found.record, today);
			if (!allowed.ok) return Promise.resolve({ kind: "blocked", message: allowed.message });
			replace(id, (f) => {
				return { ...f, closedOn: undefined };
			});
		}
		audit.push(`${personId}: ${action} ${id}`);
		closeUsedUp();
		const result: EnvelopeChangeResult = { kind: action === "close" ? "closed" : "reopened" };
		seenChanges.set(body.requestId, { request, result });
		return Promise.resolve(result);
	}
}
