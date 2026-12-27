/**
 * The canary guard: a Worker secret `CANARY_TOKENS` (comma-separated made-up strings, 8 characters or more each) is a tripwire.
 * If one is in the messages Bob is about to send to the model, the model is NOT called: the caller is stopped, one audit line
 * records it (when, the channel and the token's first 3 characters, never the token), and the Flags card shows a high flag
 * (`flags-data.ts`, MR-246). Every use of the model is wrapped (a typed question, a request picked by the model, the alias tidy-up),
 * because the wrap is where the messages are all in one place.
 *
 * No secret, an empty one, or only tokens under 8 characters: the guard does nothing and the model comes back untouched. Nothing
 * here logs, and the error it throws carries no text from the messages.
 */

import { canaryPrefix, findCanary, parseCanaries, type BobChannel, type BobModel } from "@home-budget/core";
import type { Bindings } from "../api/env.ts";
import type { Db } from "../db/index.ts";
import { auditLog } from "../db/schema.ts";

/** The audit line's action and table name for a catch; the flags read them back by these. */
export const CANARY_ACTION = "canary_block";
/** The audit table name a canary catch is filed under; the Flags card reads it back. */
export const CANARY_TABLE = "bob";
/** The audit record id of a canary catch. */
export const CANARY_RECORD = "canary";

/** A model call that was stopped because the messages held a canary token. The text says nothing of them. */
export class CanaryBlocked extends Error {
	constructor() {
		super("canary-blocked");
		this.name = "CanaryBlocked";
	}
}

/** A model with the guard around it, and whether it has stopped anything (so a caller can answer "unavailable" and give back its place). */
export interface GuardedModel {
	readonly model: BobModel;
	readonly tripped: () => boolean;
}

/**
 * Writes the catch down: one append-only audit line, `after` holding only the channel and the token's first 3 characters.
 * The question and the messages are never part of it.
 */
export async function recordCanaryHit(db: Db, at: Date, channel: BobChannel, token: string): Promise<void> {
	await db.insert(auditLog).values({
		at: at.toISOString(),
		actorKind: "system",
		action: CANARY_ACTION,
		tableName: CANARY_TABLE,
		recordId: CANARY_RECORD,
		before: null,
		after: JSON.stringify({ prefix: canaryPrefix(token), channel }),
	});
}

/**
 * Wraps `model` so a call whose messages hold one of `canaries` is stopped before it is made. The first catch is reported through
 * `onHit` (given the token's first 3 characters); once stopped, every later call on the same guard is stopped too and reported
 * no more, so one question can't write the same catch twice. A report that fails still stops the call. With no tokens the model
 * is returned as it is.
 */
export function guardModel(
	model: BobModel,
	canaries: readonly string[],
	onHit: (prefix: string) => Promise<void>,
): GuardedModel {
	if (canaries.length === 0) return { model, tripped: () => false };
	let stopped = false;
	return {
		tripped: () => stopped,
		model: {
			complete: async (messages) => {
				if (!stopped) {
					const found = findCanary(messages.map((message) => message.content).join("\n"), canaries);
					if (found !== undefined) {
						stopped = true;
						try {
							await onHit(canaryPrefix(found));
						} catch {
							// Nothing to say: the call is stopped either way, and nothing may reach a log.
						}
					}
				}
				if (stopped) throw new CanaryBlocked();
				return model.complete(messages);
			},
		},
	};
}

/** The guard for this deployment's secret, reporting to the audit log at `at`. */
export const canaryGuardFor = (
	env: Bindings,
	db: Db,
	model: BobModel,
	at: Date,
	channel: BobChannel,
): GuardedModel =>
	guardModel(model, parseCanaries(env.CANARY_TOKENS), (prefix) => recordCanaryHit(db, at, channel, prefix));
