/**
 * Warning flags on the mock data source (the public demo and every test): core's `computeFlags` and `flagsFor` run on the Addams
 * household's flags input (`@home-budget/mocks`, one planted flag of each kind), with the dismissals kept in memory. It answers
 * what the Worker answers: a dismiss or an undo of an id that nothing raises is `unknown` and writes nothing, the same request id
 * answers `repeat`, another press under it is a conflict, and a dismissal hides the flag for both people (it is the household's).
 * The flags are worked out for the demo's Thursday and do not follow today's date (the household's lines are fixed days).
 */

import { computeFlags, flagsFor, type FlagsView } from "@home-budget/core";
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
	dismissFlag(flagId: string, requestId: string): Promise<FlagWriteAnswer>;
	undoDismissFlag(flagId: string, requestId: string): Promise<FlagWriteAnswer>;
}

const USED = "That request id was already used. Make a new request.";

export function createMockFlags(parts: MockFlagsParts): MockFlags {
	const raised = computeFlags(flagsInput());
	const dismissed = new Set<string>();
	/** What each request id did, so a repeat writes nothing and another press under it is refused. */
	const seen = new Map<string, { readonly kind: "dismissed" | "undone"; readonly flagId: string }>();
	const write = (
		kind: "dismissed" | "undone",
		flagId: string,
		requestId: string,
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
		if (!raised.some((flag) => flag.id === flagId)) {
			return Promise.resolve({ kind: "unknown", message: FLAG_UNKNOWN_WORDS });
		}
		seen.set(requestId, { kind, flagId });
		if (kind === "dismissed") dismissed.add(flagId);
		else dismissed.delete(flagId);
		return Promise.resolve({ kind: "done", flagId, repeat: false });
	};
	return {
		flagsSnapshot: () =>
			parts.fail() ??
			Promise.resolve(
				flagsFor(raised, {
					viewerId: parts.personId,
					dismissed,
					now: parts.now,
					timeZone: parts.timeZone,
				}),
			),
		dismissFlag: (flagId, requestId) => write("dismissed", flagId, requestId),
		undoDismissFlag: (flagId, requestId) => write("undone", flagId, requestId),
	};
}
