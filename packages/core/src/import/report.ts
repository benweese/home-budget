/** Plain-words text for the reports (import report, review list, compare report). No file or console access here. */

import { formatMoney } from "../format.ts";
import type { CheckResult } from "./check.ts";
import type { CompareResult } from "./compare.ts";
import type { ReviewList } from "./review.ts";
import type { ImportPlan } from "./plan.ts";

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

export interface ReportOptions {
	/** Most items to show in each list; the rest are counted. 0 = all. */
	readonly limit?: number;
}

function limited<T>(items: readonly T[], limit: number): { shown: readonly T[]; more: number } {
	if (limit <= 0 || items.length <= limit) return { shown: items, more: 0 };
	return { shown: items.slice(0, limit), more: items.length - limit };
}

/** The start month and the bank file's part, in plain words (nothing when the run was neither trimmed nor given bank lines). */
export function historyLines(plan: ImportPlan): string[] {
	const h = plan.history;
	const out: string[] = [];
	if (h.startMonth !== undefined) {
		out.push(
			`Loaded from ${h.startMonth} on: ${plural(h.leftOutTabs.length, "older month tab", "older month tabs")} left out${h.leftOutTabs.length === 0 ? "" : ` (${h.leftOutTabs.join(", ")})`}.`,
		);
		out.push(
			h.opening === undefined
				? "Opening balance: the file has none for the start month, so its balances can't be checked."
				: `Opening balance on ${h.opening.date}: ${formatMoney(h.opening.cents)} (${h.opening.source}).`,
		);
	}
	const b = h.bankFile;
	if (b !== undefined) {
		const range =
			b.firstDay !== undefined && b.lastDay !== undefined ? `, ${b.firstDay} to ${b.lastDay}` : "";
		out.push(
			`Bank file: ${plural(b.lines, "line", "lines")}${range}. ${String(b.alreadyInSheet)} already have a Sheet entry; ${String(b.addedBefore)} added as history before the start month; ${String(b.addedSince)} added since because the Sheet has no entry for them.`,
		);
	}
	return out;
}

/** What a run loaded, rejected and left out, tab by tab. */
export function importSummary(plan: ImportPlan, opts: ReportOptions = {}): string[] {
	const limit = opts.limit ?? 0;
	const out: string[] = [];
	out.push(`Download taken on ${plan.asOf} (from ${plan.asOfSource}).`);
	out.push(...historyLines(plan));
	out.push("");
	out.push("Tab by tab (rows in the file = loaded + rejected + left out on purpose):");
	for (const t of plan.tabs) {
		out.push(
			`  ${t.tab}: ${plural(t.inFile, "row", "rows")} = ${String(t.loaded)} loaded + ${String(t.rejected)} rejected + ${String(t.skipped)} left out`,
		);
	}
	out.push("");
	out.push(
		`Loaded: ${plural(plan.entries.length, "entry", "entries")}, ${plural(plan.aliases.length, "alias", "aliases")}, ${plural(plan.recurring.length, "recurring item", "recurring items")}, ${plural(plan.settings.length, "setting", "settings")}, ${plural(plan.weeklyAmounts.length, "weekly envelope amount", "weekly envelope amounts")}, ${plural(plan.cards.length, "card", "cards")}, ${plural(plan.accounts.length, "account", "accounts")}, ${plural(plan.moves.length, "envelope move", "envelope moves")}, ${plural(plan.movements.length, "money movement row", "money movement rows")}.`,
	);
	const rej = limited(plan.rejected, limit);
	out.push("");
	out.push(`Rejected (${String(plan.rejected.length)}), each with its reason:`);
	if (plan.rejected.length === 0) out.push("  none");
	for (const r of rej.shown) out.push(`  ${r.tab} row ${String(r.row)} (${r.label}): ${r.reason}`);
	if (rej.more > 0) out.push(`  … and ${String(rej.more)} more (the full list is in the report file)`);
	const skip = limited(plan.skipped, limit);
	out.push("");
	out.push(`Left out on purpose (${String(plan.skipped.length)}), each with its reason:`);
	if (plan.skipped.length === 0) out.push("  none");
	for (const r of skip.shown) out.push(`  ${r.tab} row ${String(r.row)} (${r.label}): ${r.reason}`);
	if (skip.more > 0) out.push(`  … and ${String(skip.more)} more (the full list is in the report file)`);
	if (plan.notices.length > 0) {
		out.push("");
		out.push("Notices:");
		for (const n of plan.notices) out.push(`  ${n}`);
	}
	if (plan.missingSettings.length > 0) {
		out.push("");
		out.push(
			`Settings the app needs that neither the file nor the household file gave (${plan.missingSettings.join(", ")}): add them to the household file, or the pages won't open.`,
		);
	}
	return out;
}

/** The one-time check as text, ending in a PASS or FAIL line. */
export function checkText(check: CheckResult, opts: ReportOptions = {}): string[] {
	const limit = opts.limit ?? 0;
	const out: string[] = ["One-time check", ""];
	out.push("1. Row counts per tab (the file's rows must all be accounted for):");
	for (const c of check.counts)
		out.push(
			`  ${c.ok ? "ok  " : "FAIL"} ${c.tab}: ${String(c.inFile)} in the file, ${String(c.accounted)} accounted for`,
		);
	out.push("");
	out.push("2. What the database holds from this run:");
	if (check.database.length === 0) out.push("  not checked (no database read-back in this report)");
	for (const d of check.database)
		out.push(
			`  ${d.ok ? "ok  " : "FAIL"} ${d.what}: expected ${String(d.expected)}, found ${String(d.found)}`,
		);
	if (check.database.length > 0) {
		const diffs = limited(check.databaseEntries, limit);
		if (check.databaseEntries.length === 0)
			out.push("  ok   every entry one by one: day, amount, owner, status and envelope parts are the file's");
		else
			out.push(
				`  FAIL ${plural(check.databaseEntries.length, "entry differs", "entries differ")}, entry by entry:`,
			);
		for (const e of diffs.shown) out.push(`    ${e}`);
		if (diffs.more > 0) out.push(`    … and ${String(diffs.more)} more`);
		for (const b of check.databaseBalances) {
			if (b.differences.length === 0)
				out.push(
					`  ok   ${b.tab}: ${plural(b.compared, "day", "days")} worked out again from the database's rows, all agree with the file`,
				);
			else {
				out.push(
					`  FAIL ${b.tab}: ${plural(b.differences.length, "day differs", "days differ")} when worked out again from the database's rows`,
				);
				for (const d of limited(b.differences, limit).shown)
					out.push(
						`    ${d.date}: the file says ${formatMoney(d.fileCents)}, the database's rows give ${formatMoney(d.appCents)} (${String(d.differenceCents)} cents)`,
					);
			}
		}
	}
	out.push("");
	out.push("3. Balances, day by day, against the month tabs:");
	for (const b of check.balances) {
		if (b.notCompared) out.push(`  skipped ${b.tab}: ${b.notCompared}`);
		else if (b.differences.length === 0)
			out.push(`  ok   ${b.tab}: ${plural(b.compared, "day", "days")} compared, all agree`);
		else {
			out.push(
				`  FAIL ${b.tab}: ${plural(b.differences.length, "day differs", "days differ")} out of ${String(b.compared)}`,
			);
			const diffs = limited(b.differences, limit);
			for (const d of diffs.shown) {
				out.push(
					`    ${d.date}: the file says ${formatMoney(d.fileCents)}, the loaded entries give ${formatMoney(d.appCents)} (the file is ${formatMoney(Math.abs(d.differenceCents))} ${d.differenceCents > 0 ? "higher" : "lower"}; ${String(d.differenceCents)} cents)`,
				);
				if (d.entries.length === 0)
					out.push(
						"      no entries on that day: the difference carries from an earlier day or the opening balance",
					);
				for (const e of d.entries)
					out.push(`      ${e.address} ${formatMoney(e.cents)} "${e.note}" [${e.how}]`);
			}
			if (diffs.more > 0) out.push(`    … and ${String(diffs.more)} more days`);
		}
	}
	if (check.continuity.length > 0) {
		out.push("");
		out.push("Months that don't open where the one before closed (said, not counted as a failure):");
		for (const c of check.continuity) out.push(`  ${c}`);
	}
	if (check.notes.length > 0) {
		out.push("");
		out.push("Notes (said, not counted as a failure):");
		for (const n of check.notes) out.push(`  ${n}`);
	}
	out.push("");
	out.push(check.pass ? passLine(check) : `FAIL: ${check.problems.join(" ")}`);
	return out;
}

/** The PASS line: exactly what was checked, and, when the database was not read, that it was not. */
function passLine(check: CheckResult): string {
	const rows = check.counts.reduce((sum, c) => sum + c.inFile, 0);
	const first = check.balances.at(0)?.tab ?? "";
	const last = check.balances.at(-1)?.tab ?? "";
	const months = check.balances.length;
	const days = check.balances.reduce((sum, b) => sum + b.compared, 0);
	const checkedDb = check.database.length > 0;
	const head = checkedDb ? "PASS" : "PASS (database not checked)";
	const database = checkedDb
		? `; the database holds what the plan loaded (${plural(check.database.length, "count", "counts")}, every entry one by one, and ${plural(
				check.databaseBalances.reduce((sum, b) => sum + b.compared, 0),
				"balance",
				"balances",
			)} worked out again from its rows)`
		: "; the database was not checked";
	return `${head}: ${plural(rows, "row", "rows")} on ${plural(check.counts.length, "tab", "tabs")} are all accounted for; the 6 list tabs (settings, aliases, recurring, cards, accounts, envelopes) were found and read; ${plural(months, "month tab", "month tabs")} (${first === last ? first : `${first} to ${last}`}) with no month missing, ${plural(days, "end-of-day balance", "end-of-day balances")} agree with the loaded entries${database}.`;
}

/** The review list as text. */
export function reviewText(review: ReviewList, opts: ReportOptions = {}): string[] {
	const limit = opts.limit ?? 0;
	const out: string[] = [
		`Review list (${String(review.total)} item${review.total === 1 ? "" : "s"} to look at; nothing here was changed or guessed)`,
	];
	for (const s of review.sections) {
		if (s.items.length === 0) continue;
		out.push("");
		out.push(`${s.title} (${String(s.items.length)}):`);
		const l = limited(s.items, limit);
		for (const i of l.shown) out.push(`  ${i.where}: ${i.text}`);
		if (l.more > 0) out.push(`  … and ${String(l.more)} more (the full list is in the report file)`);
	}
	if (review.total === 0) out.push("", "Nothing to review.");
	return out;
}

/** The reconcile compare as text. */
export function compareText(r: CompareResult, opts: ReportOptions = {}): string[] {
	const limit = opts.limit ?? 0;
	const out: string[] = [];
	out.push("Reconcile compare (a dry run of the app's reconcile; nothing was written)");
	out.push(`Days covered: ${r.window.from} to ${r.window.to}, run on ${r.window.today}.`);
	for (const p of r.problems) out.push(`Note: ${p}`);
	out.push("");
	out.push(
		`Matched ${String(r.counts.matched)}, added ${String(r.counts.added)}, amount differs ${String(r.counts["amount differs"])}, not at bank ${String(r.counts["not at bank"])}, didn't post ${String(r.counts["didn't post"])}. Entries outside those days: ${String(r.outsideWindow)}.`,
	);
	out.push(
		`Bank lines: ${String(r.bankLines.inFile)} in the file, ${String(r.bankLines.accounted)} accounted for.`,
	);
	if (!r.reconciled)
		out.push(
			"FAIL: the bank lines don't add up: a line is missing from the outcomes below, so this compare can't be trusted.",
		);
	out.push("");
	if (r.hasMarks) {
		out.push(
			`Compared with the Sheet's own marks, line by line: ${plural(r.differences.length, "difference", "differences")}.`,
		);
		const d = limited(r.differences, limit);
		for (const l of d.shown)
			out.push(
				`  DIFFERENT: ${l.words}${l.difference === undefined ? "" : ` ${l.difference.charAt(0).toUpperCase()}${l.difference.slice(1)}.`}`,
			);
		if (d.more > 0) out.push(`  … and ${String(d.more)} more`);
	} else {
		out.push(
			"The file keeps no marks on the cells, so there is nothing to compare line by line. Every outcome follows, in the order of the month tabs, to compare by eye:",
		);
	}
	out.push("");
	out.push("Every outcome, in month-tab order:");
	const all = limited(r.lines, limit);
	for (const l of all.shown)
		out.push(
			`  ${l.difference ? "DIFFERENT " : ""}${l.words}${l.sheetMark && !l.difference ? ` [Sheet: ${l.sheetMark}]` : ""}`,
		);
	if (all.more > 0) out.push(`  … and ${String(all.more)} more (the full list is in the report file)`);
	out.push("");
	out.push(
		!r.reconciled
			? "FAIL: the bank lines don't add up (see above)."
			: r.hasMarks
				? r.differences.length === 0
					? "SAME: the app's outcomes agree with the Sheet's marks."
					: `DIFFERENT: ${plural(r.differences.length, "line differs", "lines differ")} from the Sheet's marks.`
				: "No marks to compare: read the list above against the Sheet.",
	);
	return out;
}
