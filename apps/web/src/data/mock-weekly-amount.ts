/**
 * The mock of a weekly envelope's Change amount (MR-183; dev, the demo and tests only). It answers what the Worker answers, with
 * core's own check on its own rows: a form that isn't good comes back `refused` with core's words, an envelope that isn't there is
 * `gone`, one that isn't a weekly envelope is `blocked`, a change made from an older version is `stale`. The same request id
 * answers the same and writes once; the same id for another change rejects with a 409. A Member's call rejects 403 first, with
 * the Worker's own words. A change that starts this week changes the amount and what is left of it now; one that starts next week
 * is kept as the change that is waiting (`later`) and changes nothing yet.
 */

import { amountText, weeklyAmountCheck, type EnvelopeFacts, type IsoDate } from "@home-budget/core";
import {
	ENVELOPE_GONE_WORDS,
	ENVELOPE_STALE_WORDS,
	WEEKLY_ONLY_WORDS,
	type WeeklyAmountBody,
	type WeeklyAmountResult,
} from "@home-budget/core/wire";
import { envelopesSnapshotFromFacts } from "@home-budget/mocks";
import { DataSourceError } from "./data-source.ts";

/** The Worker's refusal (`requireAdmin("weeklyAmounts")`) of a Member. */
export const WEEKLY_NOT_FOR_MEMBER = "Only an Admin can see or change weekly envelope amounts.";
const USED = "That request id was already used for something else. Make a new request.";

/** What Change amount borrows from the mock envelope editor. */
export interface WeeklyAmountMock {
	readonly isAdmin: boolean;
	readonly today: IsoDate;
	readonly personId: string;
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	readonly fail: () => Promise<never> | undefined;
	readonly facts: () => readonly EnvelopeFacts[];
	/** Puts the envelope back with `next` in place of what it was, one history line longer. */
	readonly replace: (id: string, next: (f: EnvelopeFacts) => EnvelopeFacts) => void;
	readonly audit: string[];
}

/** Builds the mock of changing a weekly envelope's amount; admin only. */
export function createMockWeeklyAmount(
	mock: WeeklyAmountMock,
): (id: string, body: WeeklyAmountBody) => Promise<WeeklyAmountResult> {
	const seen = new Map<string, { readonly request: string; readonly result: WeeklyAmountResult }>();
	return (id, body) => {
		if (!mock.isAdmin) return Promise.reject(new DataSourceError(WEEKLY_NOT_FOR_MEMBER, { status: 403 }));
		const down = mock.fail();
		if (down !== undefined) return down;
		const request = JSON.stringify([id, body.version, body.cents, body.start]);
		const first = seen.get(body.requestId);
		if (first !== undefined) {
			if (first.request !== request) return Promise.reject(new DataSourceError(USED, { status: 409 }));
			return Promise.resolve(first.result);
		}
		const done = (result: WeeklyAmountResult): Promise<WeeklyAmountResult> => Promise.resolve(result);
		const raw = mock.facts().find((f) => f.id === id);
		if (raw === undefined) return done({ kind: "gone", message: ENVELOPE_GONE_WORDS });
		if (!raw.builtIn || raw.cadence !== "weekly")
			return done({ kind: "blocked", message: WEEKLY_ONLY_WORDS });
		if (raw.version !== body.version) return done({ kind: "stale", message: ENVELOPE_STALE_WORDS });
		const record = envelopesSnapshotFromFacts(mock.personId, [raw], mock.today).envelopes.at(0);
		if (record === undefined) return done({ kind: "gone", message: ENVELOPE_GONE_WORDS });
		const checked = weeklyAmountCheck(
			{ today: mock.today, current: record },
			{ amountText: amountText(body.cents), start: body.start },
		);
		if (!checked.ok) return done({ kind: "refused", errors: checked.errors, first: checked.first });
		const { cents } = checked.request;
		mock.replace(id, (f) =>
			body.start === "this-week"
				? {
						...f,
						amountCents: cents,
						// What was moved in or out this week stays: left moves by exactly what the amount moved.
						leftCents:
							f.amountCents === null ? cents - f.spentCents : (f.leftCents ?? 0) + cents - f.amountCents,
					}
				: { ...f, later: { from: checked.from, cents } },
		);
		mock.audit.push(`${mock.personId}: weekly amount ${id}`);
		const result: WeeklyAmountResult = { kind: "saved", from: checked.from };
		seen.set(body.requestId, { request, result });
		return done(result);
	};
}
