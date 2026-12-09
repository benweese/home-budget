/**
 * The write behind a fund's "Money back from savings" and "Give money back" (MR-135): one typed entry tagged to the fund, a deposit as money in, a
 * check back as money out marked as a return. Core decides what the entry is (`fundMoneyCheck`, `fundEntryNote`, `fundEntryAmount`,
 * `newTypedEntry`); this file persists exactly that in one `db.batch`: the entry, its one part for the fund, and one audit line that
 * also keeps the answer, so a repeat of the same request id gets the first answer back and writes nothing. Like Add it, the entry's
 * owner is the household, `created_by` is the session person, and nothing is replaced or deleted.
 */

import { HOUSEHOLD, type EntryStatus, type FundMoneyRequest } from "@home-budget/core";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";

/** The entry a fund's money request makes: its own prefix, so it never meets an Add it entry or a seeded id. */
export const fundEntryIdFor = (requestId: string): string => `fund-${requestId}`;

export interface FundMoneyWrite {
	readonly requestId: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	readonly fundId: string;
	readonly request: Pick<FundMoneyRequest, "kind" | "cents" | "day">;
	/** What core made of the request: the signed amount, the words and the status for the day. */
	readonly amountCents: number;
	readonly note: string;
	readonly status: EntryStatus;
	/** What the person is told; kept with the audit line so a repeat says the same. */
	readonly answer: unknown;
}

/** Writes the entry, its part and the audit line. Returns the new entry's id. A second copy of the request throws (the id is taken). */
export async function persistFundMoney(db: Db, write: FundMoneyWrite): Promise<string> {
	const { requestId, viewer, clock, fundId, request, amountCents, note, status, answer } = write;
	const id = fundEntryIdFor(requestId);
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		db.insert(t.entries).values({
			id,
			date: request.day,
			amountCents,
			status,
			source: "typed",
			confirmed: false,
			note,
			owner: HOUSEHOLD,
			createdBy: viewer.id,
			fundReturn: request.kind === "return" ? 1 : null,
			createdAt: at,
			updatedAt: at,
		}),
		db.insert(t.entryParts).values({ entryId: id, position: 0, envelopeId: fundId, cents: request.cents }),
		db.insert(t.auditLog).values({
			at,
			actorKind: "person",
			actorId: viewer.id,
			action: "create",
			tableName: "entries",
			recordId: id,
			before: null,
			after: JSON.stringify({ requestId, fundId, kind: request.kind, answer }),
		}),
	];
	await db.batch(statements);
	return id;
}
