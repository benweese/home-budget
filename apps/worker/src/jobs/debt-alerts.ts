/**
 * The Discord ping for a debt payment that hasn't shown up (MR-624): at most ONE message per tick, once for each debt's missed pay
 * day, from the hourly tick, only when the webhook secret is set and only between 07:00 and 21:00 household time. The flag and the
 * Debts page say it too; this is the part that comes to you. What remembers a ping is `debt_bank_watch.alerted_due`, written only
 * after Discord took the post. Never throws, never logs, never changes what the tick did.
 */

import { debtAlerts, formatDay, formatMoney, momentInZone } from "@home-budget/core";
import { eq } from "drizzle-orm";
import { clockAt } from "../api/clock.ts";
import { loadDebtBank } from "../api/debt-bank-data.ts";
import { loadDebtRows } from "../api/debts-data.ts";
import { debtOfRow } from "../api/load.ts";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { parseWebhook, sendText } from "../notify/discord.ts";
import type { Fetch } from "../simplefin/client.ts";
import { inAlertWindow } from "./low-balance.ts";

export type DebtAlertOutcome = "off" | "not-now" | "none" | "sent" | "failed";

/** Posts the missed debt payments nobody has been told about. See the file's comment. */
export async function postDebtAlerts(
	db: Db,
	webhookUrl: string | undefined,
	now: Date,
	send?: Fetch,
): Promise<DebtAlertOutcome> {
	try {
		if (parseWebhook(webhookUrl) === undefined) return "off";
		const settings = await db.select(t.settingColumns).from(t.settings);
		const { timeZone, today } = clockAt(now, false, settings);
		if (!inAlertWindow(momentInZone(now, timeZone).hour)) return "not-now";
		const bank = await loadDebtBank(db, today);
		if (Object.keys(bank).length === 0) return "none";
		const debts = (await loadDebtRows(db)).map(debtOfRow);
		const told = new Map(
			(await db.select().from(t.debtBankWatch)).map((watch) => [watch.debtId, watch.alertedDue ?? ""]),
		);
		const news = debtAlerts(debts, bank, today).missedPayments.filter(
			(missed) => missed.dueDate > (told.get(missed.debtId) ?? ""),
		);
		if (news.length === 0) return "none";
		const text = news
			.map(
				(m) =>
					`Debt payment not showing: ${formatMoney(m.monthlyCents)} to ${m.debtName}, due ${formatDay(m.dueDate)}.`,
			)
			.join("\n");
		if ((await sendText(webhookUrl, text, send)) !== "sent") return "failed";
		for (const debtId of new Set(news.map((m) => m.debtId))) {
			const newest = news
				.filter((m) => m.debtId === debtId)
				.reduce((a, m) => (m.dueDate > a ? m.dueDate : a), "");
			await db.update(t.debtBankWatch).set({ alertedDue: newest }).where(eq(t.debtBankWatch.debtId, debtId));
		}
		return "sent";
	} catch {
		return "failed";
	}
}
