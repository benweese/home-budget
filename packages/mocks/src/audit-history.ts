/**
 * The change history the Reconcile page shows (MR-251) for the Addams household, newest first, at the demo's Thursday Dec 3. Every
 * line is who, what kind of thing and when: no names of merchants, envelopes or notes, and no amounts, because the real list has none.
 * 32 lines across every area, so the list pages ("Show more") and every filter has something to show.
 */

import type { AuditArea, AuditLineFacts, AuditNoun, AuditVerb } from "@home-budget/core";

const line = (
	n: number,
	at: string,
	actor: string | null,
	area: AuditArea,
	verb: AuditVerb,
	noun: AuditNoun,
	counts?: readonly [number, number],
): AuditLineFacts => ({
	id: `audit-${String(1000 - n).padStart(12, "0")}`,
	at,
	actor,
	area,
	verb,
	noun,
	...(counts === undefined ? {} : { counts }),
});

/** Newest first. */
export function auditHistoryLines(): AuditLineFacts[] {
	const rows: AuditLineFacts[] = [
		line(1, "2026-12-03T08:00:00Z", null, "reconcile", "ran", "reconcile-run", [1, 1]),
		line(2, "2026-12-03T07:40:00Z", "gomez", "reconcile", "pressed", "pull-now"),
		line(3, "2026-12-03T00:05:00Z", "morticia", "lines", "added", "line"),
		line(4, "2026-12-02T22:30:00Z", "morticia", "lines", "changed", "line"),
		line(5, "2026-12-02T20:00:00Z", null, "reconcile", "failed", "reconcile-run"),
		line(6, "2026-12-02T18:10:00Z", "gomez", "rules", "added", "alias"),
		line(7, "2026-12-02T18:05:00Z", "gomez", "rules", "changed", "alias"),
		line(8, "2026-12-02T16:00:00Z", "gomez", "settings", "changed", "setting"),
		line(9, "2026-12-02T15:00:00Z", "morticia", "envelopes", "added", "envelope-move"),
		line(10, "2026-12-02T13:00:00Z", "gomez", "reconcile", "changed", "waiting-item"),
		line(11, "2026-12-02T08:00:00Z", null, "reconcile", "ran", "reconcile-run", [2, 0]),
		line(12, "2026-12-01T21:00:00Z", "morticia", "lines", "removed", "line"),
		line(13, "2026-12-01T20:00:00Z", "gomez", "lines", "unlocked", "line"),
		line(14, "2026-12-01T19:00:00Z", "gomez", "rules", "added", "recurring"),
		line(15, "2026-12-01T18:00:00Z", "gomez", "rules", "changed", "card"),
		line(16, "2026-12-01T17:00:00Z", "morticia", "envelopes", "changed", "envelope"),
		line(17, "2026-12-01T16:00:00Z", "gomez", "envelopes", "closed", "envelope"),
		line(18, "2026-12-01T15:00:00Z", "gomez", "settings", "connected", "bank"),
		line(19, "2026-12-01T14:00:00Z", "gomez", "accounts", "changed", "account"),
		line(20, "2026-12-01T13:00:00Z", "morticia", "accounts", "changed", "person"),
		line(21, "2026-11-30T21:00:00Z", "morticia", "lines", "added", "line"),
		line(22, "2026-11-30T20:00:00Z", "morticia", "lines", "added", "line"),
		line(23, "2026-11-30T19:00:00Z", "gomez", "rules", "added", "tag"),
		line(24, "2026-11-30T18:00:00Z", "gomez", "rules", "removed", "movement"),
		line(25, "2026-11-30T17:00:00Z", "gomez", "settings", "changed", "setting"),
		line(26, "2026-11-30T16:00:00Z", "morticia", "envelopes", "added", "plan-deposit"),
		line(27, "2026-11-30T15:00:00Z", "gomez", "other", "changed", "flag"),
		line(28, "2026-11-30T14:00:00Z", "morticia", "other", "added", "bob"),
		line(29, "2026-11-30T13:00:00Z", "gomez", "lines", "changed", "line"),
		line(30, "2026-11-30T12:00:00Z", "gomez", "lines", "added", "line"),
		line(31, "2026-11-29T21:00:00Z", null, "reconcile", "ran", "reconcile-run", [3, 0]),
		line(32, "2026-11-29T20:00:00Z", "gomez", "rules", "added", "alias"),
	];
	return rows;
}
