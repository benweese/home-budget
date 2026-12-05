/**
 * The mock of the Envelopes page's data (dev, the demo and tests only: nothing here is real, and nothing is stored anywhere but
 * memory). It answers what the Worker answers, with the same core checks on its own rows: a save is checked again by
 * `envelopeFormCheck` (a form that isn't good comes back `refused` with core's words), an envelope that isn't there is `gone`,
 * another person's private one or a weekly one is `blocked`, a save made from an older version is `stale`, and a close keeps the row
 * (it sets the closed day; nothing is deleted). The same request id answers the same and writes once; the same id for something
 * else rejects with a 409. An open custom envelope with nothing left closes by itself after each write, as the Worker does.
 * The household starts as `?envelopes=list|empty` says; both people use the page.
 */

import {
	amountText,
	dateInZone,
	envelopeFormCheck,
	hiddenEnvelopeWords,
	isEnvelopeLocked,
	reopenCheck,
	type EnvelopeFacts,
	type EnvelopeRecord,
	type EnvelopesSnapshot,
	type TakenTag,
} from "@home-budget/core";
import {
	ENVELOPE_GONE_WORDS,
	ENVELOPE_STALE_WORDS,
	type EnvelopeChangeBody,
	type EnvelopeChangeResult,
	type EnvelopeSaveBody,
	type EnvelopeSaveResult,
} from "@home-budget/core/wire";
import { WEEKLY_LOCKED } from "@home-budget/core";
import {
	envelopeFacts,
	envelopeReservedWords,
	envelopesSnapshotFromFacts,
	people,
	settings,
	shiftDay,
	type EnvelopesScenario,
} from "@home-budget/mocks";
import { DataSourceError } from "./data-source.ts";

export interface MockEnvelopeEditor {
	envelopesEditorSnapshot(): Promise<EnvelopesSnapshot>;
	saveEnvelope(body: EnvelopeSaveBody): Promise<EnvelopeSaveResult>;
	closeEnvelope(id: string, body: EnvelopeChangeBody): Promise<EnvelopeChangeResult>;
	reopenEnvelope(id: string, body: EnvelopeChangeBody): Promise<EnvelopeChangeResult>;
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

const USED = "That request id was already used for something else. Make a new request.";

export function createMockEnvelopeEditor(options: {
	readonly personId: string;
	readonly start: EnvelopesScenario | undefined;
	readonly clock: Date;
	/** Whole days the public demo follows today by (0 for a scenario). */
	readonly days: number;
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	readonly fail: () => Promise<never> | undefined;
}): MockEnvelopeEditor {
	const { personId, fail } = options;
	const today = dateInZone(options.clock, settings.timeZone);
	let facts: readonly EnvelopeFacts[] = envelopeFacts(options.start ?? "list").map((f) => ({
		...f,
		...(f.start === undefined ? {} : { start: shiftDay(f.start, options.days) }),
		...(f.end === undefined ? {} : { end: shiftDay(f.end, options.days) }),
		...(f.closedOn === undefined ? {} : { closedOn: shiftDay(f.closedOn, options.days) }),
	}));
	const audit: string[] = [];
	const seenSaves = new Map<string, { readonly request: string; readonly result: EnvelopeSaveResult }>();
	const seenChanges = new Map<string, { readonly request: string; readonly result: EnvelopeChangeResult }>();
	const nameOf = (id: string): string => people.find((p) => p.id === id)?.name ?? id;

	const snapshot = (): EnvelopesSnapshot => envelopesSnapshotFromFacts(personId, facts, today);
	const allTaken = (): TakenTag[] => [
		...facts.map((f) => ({ tag: f.tag, ...(f.private && f.createdBy !== personId ? {} : { by: f.name }) })),
		...envelopeReservedWords().filter((w) => !facts.some((f) => f.tag === w.tag)),
	];
	const replace = (id: string, next: (f: EnvelopeFacts) => EnvelopeFacts): void => {
		facts = facts.map((f) => (f.id === id ? { ...next(f), version: f.version + 1 } : f));
	};
	/** Closes each open custom envelope with nothing left, by itself. */
	const closeUsedUp = (): void => {
		for (const f of facts) {
			if (
				f.cadence === "custom" &&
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

	/** The envelope a request names, as this person may change it. */
	const target = (
		id: string,
		version: number,
	):
		| { readonly kind: "ok"; readonly record: EnvelopeRecord }
		| { readonly kind: "gone" | "stale" | "blocked"; readonly message: string } => {
		const raw = facts.find((f) => f.id === id);
		const record = snapshot().envelopes.find((e) => e.id === id);
		if (raw === undefined) return { kind: "gone", message: ENVELOPE_GONE_WORDS };
		if (record === undefined || record.hidden)
			return { kind: "blocked", message: hiddenEnvelopeWords(nameOf(raw.createdBy)) };
		if (isEnvelopeLocked(record)) return { kind: "blocked", message: WEEKLY_LOCKED };
		if (raw.version !== version) return { kind: "stale", message: ENVELOPE_STALE_WORDS };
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
				const blocked = fail();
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
							amountCents: r.cents,
							spentCents: 0,
							leftCents: r.cents,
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
						amountCents: r.cents,
						leftCents: r.cents - f.spentCents,
						private: r.private,
					}));
					audit.push(`${personId}: update ${id}`);
				}
				closeUsedUp();
				const result: EnvelopeSaveResult = { kind: "saved", id };
				seenSaves.set(body.requestId, { request, result });
				return Promise.resolve(result);
			}),

		closeEnvelope: (id, body) => attempt(() => change("close", id, body)),
		reopenEnvelope: (id, body) => attempt(() => change("reopen", id, body)),
		envelopeAudit: () => audit,
	};

	function change(
		action: "close" | "reopen",
		id: string,
		body: EnvelopeChangeBody,
	): Promise<EnvelopeChangeResult> {
		const blocked = fail();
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
			const allowed = reopenCheck(found.record);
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
