/**
 * Warning flags on the mock data source (the public demo and every test): core's `computeFlags` and `flagsFor` run on the Addams
 * household's flags input (`@home-budget/mocks`, one planted flag of each kind), with the dismissals kept in memory. It answers
 * what the Worker answers: a dismiss or an undo of an id that nothing raises is `unknown` and writes nothing, the same request id
 * answers `repeat`, another press under it is a conflict, and a dismissal hides the flag for both people (it is the household's).
 * A dismissal may carry a last day (a reminder): it hides through that day, is raised again the day after, and a day that is not
 * after today or is more than a year out is refused as the Worker refuses it. The newest answer for a flag decides.
 * The flags are worked out for the demo's Thursday and do not follow today's date (the household's lines are fixed days).
 */

import {
	SNOOZE_REFUSED_WORDS,
	computeFlags,
	dateInZone,
	flagsFor,
	hidesOn,
	snoozeAllowed,
	type FlagsView,
	type IsoDate,
} from "@home-budget/core";
import { FLAG_UNKNOWN_WORDS, type FlagWriteAnswer } from "@home-budget/core/wire";
import { flagsInput } from "@home-budget/mocks";
import { DataSourceError } from "./data-source.ts";

export interface MockFlagsParts {
	/** The signed-in person. */
	readonly personId: string;
	/** The moment the flags are checked at (the demo's Thursday). */
	readonly now: Date;
	readonly timeZone: string;
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	readonly fail: () => Promise<never> | undefined;
}

export interface MockFlags {
	flagsSnapshot(): Promise<FlagsView>;
	dismissFlag(flagId: string, requestId: string, snoozeUntil?: IsoDate): Promise<FlagWriteAnswer>;
	undoDismissFlag(flagId: string, requestId: string): Promise<FlagWriteAnswer>;
}

const USED = "That request id was already used. Make a new request.";

export function createMockFlags(parts: MockFlagsParts): MockFlags {
	const raised = computeFlags(flagsInput());
	/** The newest answer for each flag (a reminder's last day, or none for good); an Undo is the newest answer `undone`. */
	const newest = new Map<
		string,
		{ readonly kind: "dismissed" | "undone"; readonly snoozeUntil: IsoDate | null }
	>();
	const today = (): IsoDate => dateInZone(parts.now, parts.timeZone);
	/** What each request id did, so a repeat writes nothing and another press under it is refused. */
	const seen = new Map<string, { readonly kind: "dismissed" | "undone"; readonly flagId: string }>();
	const write = (
		kind: "dismissed" | "undone",
		flagId: string,
		requestId: string,
		snoozeUntil?: IsoDate,
	): Promise<FlagWriteAnswer> => {
		const failed = parts.fail();
		if (failed !== undefined) return failed;
		const before = seen.get(requestId);
		if (before !== undefined) {
			if (before.kind !== kind || before.flagId !== flagId) {
				return Promise.reject(new DataSourceError(USED, { status: 409, code: "conflict" }));
			}
			return Promise.resolve({ kind: "done", flagId, repeat: true });
		}
		if (snoozeUntil !== undefined && !snoozeAllowed(today(), snoozeUntil)) {
			return Promise.reject(
				new DataSourceError(SNOOZE_REFUSED_WORDS, { status: 400, code: "invalid_request" }),
			);
		}
		if (!raised.some((flag) => flag.id === flagId)) {
			return Promise.resolve({ kind: "unknown", message: FLAG_UNKNOWN_WORDS });
		}
		seen.set(requestId, { kind, flagId });
		newest.set(flagId, { kind, snoozeUntil: snoozeUntil ?? null });
		return Promise.resolve({ kind: "done", flagId, repeat: false });
	};
	return {
		flagsSnapshot: () =>
			parts.fail() ??
			Promise.resolve(
				flagsFor(raised, {
					viewerId: parts.personId,
					dismissed: new Set(
						[...newest].filter(([, row]) => hidesOn(row, today())).map(([flagId]) => flagId),
					),
					now: parts.now,
					timeZone: parts.timeZone,
				}),
			),
		dismissFlag: (flagId, requestId, snoozeUntil) => write("dismissed", flagId, requestId, snoozeUntil),
		undoDismissFlag: (flagId, requestId) => write("undone", flagId, requestId),
	};
}
