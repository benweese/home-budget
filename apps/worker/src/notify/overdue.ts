/**
 * The channel's words for an overdue bank pull, and how they join the tick's own message. The lines hold a slot's day and
 * hour (a schedule, not household data) and a count: never a value.
 */

import type { MissedPull } from "@home-budget/core";
import type { Notice, NoticeLevel } from "./discord.ts";

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** The notice for a missed slot; `inARow` is how many slots have gone by since the last pull that worked. */
export function overdueNotice(slot: MissedPull, inARow: number): Notice {
	const several = inARow > 1 ? ` ${String(inARow)} pulls in a row have been missed.` : "";
	return {
		level: "error",
		text:
			`The bank pull is overdue: the ${pad2(slot.slotHour)}:00 pull on ${slot.slotDate} hasn't worked.${several} ` +
			"If the hourly trigger has stopped, no job will run until it is turned back on in Cloudflare.",
	};
}

const SEVERITY: Record<NoticeLevel, number> = { ok: 0, info: 1, warn: 2, error: 3 };

/** One message from two notices (one post per tick): their lines in order, at the worse level. */
export function joinNotices(first: Notice | undefined, second: Notice | undefined): Notice | undefined {
	if (first === undefined) return second;
	if (second === undefined) return first;
	const level = SEVERITY[second.level] > SEVERITY[first.level] ? second.level : first.level;
	return { level, text: `${first.text}\n${second.text}` };
}
