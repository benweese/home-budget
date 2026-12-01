import { describe, expect, it } from "vitest";
import { isLocked, resolveSplit, setBankAmount, type Entry } from "@home-budget/core";
import {
	accountBalances,
	accounts,
	aliases,
	entries,
	entryRecords,
	jobHealth,
	mortgageEntries,
	people,
	pullLog,
	reconcileRuns,
	recurring,
} from "../src/index.ts";

const personIds = new Set([...people.map((p) => p.id), "household"]);
const asEntry = (r: (typeof entryRecords)[number]): Entry => ({
	date: r.date,
	amountCents: r.amountCents,
	status: r.status,
	source: r.source,
	confirmed: r.confirmed,
	...(r.previousAmountCents === undefined ? {} : { previousAmountCents: r.previousAmountCents }),
});

describe("the stored entries of the Addams household", () => {
	it("hold every demo entry and every mortgage entry once, with unique ids", () => {
		expect(entryRecords).toHaveLength(entries.length + mortgageEntries.length);
		expect(new Set(entryRecords.map((r) => r.id)).size).toBe(entryRecords.length);
		for (const e of entries) {
			const record = entryRecords.find((r) => r.date === e.date && r.note === e.note);
			expect(record, `${e.date} ${e.note}`).toMatchObject({
				amountCents: e.amountCents,
				owner: e.owner,
				status: e.status,
				parts: e.parts,
			});
		}
	});

	it("follow the entry rules: confirmed only when Posted, amount changed only after a bank amount, expected final only when Pending", () => {
		for (const r of entryRecords) {
			if (r.confirmed) expect(r.status, r.id).toBe("posted");
			if (r.previousAmountCents !== undefined) {
				expect(r.status, r.id).not.toBe("planned");
				expect(r.previousAmountCents, r.id).not.toBe(r.amountCents);
				// What reconcile would have done: the bank's amount over the typed one, keeping the typed one.
				const typed: Entry = { ...asEntry(r), amountCents: r.previousAmountCents };
				const { ok, ...change } = setBankAmount({ ...typed, confirmed: false }, r.amountCents);
				expect(ok).toBe(true);
				expect("entry" in change && change.entry.previousAmountCents).toBe(r.previousAmountCents);
			}
			if (r.expectedFinalCents !== undefined) expect(r.status, r.id).toBe("pending");
			for (const cents of [r.amountCents, r.previousAmountCents, r.expectedFinalCents])
				expect(cents === undefined || Number.isSafeInteger(cents), r.id).toBe(true);
		}
	});

	it("show a locked entry, an amount-changed one, a pending one with an expected final, and a bank-sourced one", () => {
		expect(entryRecords.some((r) => isLocked(asEntry(r)))).toBe(true);
		expect(entryRecords.some((r) => r.previousAmountCents !== undefined)).toBe(true);
		expect(entryRecords.some((r) => r.status === "pending" && r.expectedFinalCents !== undefined)).toBe(true);
		expect(entryRecords.some((r) => r.source === "bank")).toBe(true);
	});

	it("point at people, recurring items and merchants that exist", () => {
		const names = new Set(recurring.map((r) => r.name));
		const merchants = new Set(aliases.map((a) => a.merchant));
		for (const r of entryRecords) {
			expect(personIds.has(r.owner), r.id).toBe(true);
			if (r.createdBy !== undefined) expect(personIds.has(r.createdBy), r.id).toBe(true);
			if (r.recurring !== undefined) expect(names.has(r.recurring), r.id).toBe(true);
			if (r.merchant !== undefined) expect(merchants.has(r.merchant), r.id).toBe(true);
		}
	});

	it("keep splits that add up to the entry", () => {
		for (const r of entryRecords.filter((e) => e.parts.length > 0))
			expect(resolveSplit(r.amountCents, r.parts), r.id).toEqual({ parts: r.parts });
	});

	it("keep the mortgage entries of the demo month as they are, a shifted payday counting toward its scheduled day", () => {
		const kindOf = (r: (typeof entryRecords)[number]): string | undefined =>
			r.movementKind === "mortgage borrow"
				? "borrow"
				: r.movementKind === "mortgage payback"
					? "payback"
					: r.recurring === "Mortgage set-aside"
						? "set-aside"
						: undefined;
		const stored = entryRecords.flatMap((r) => {
			const kind = kindOf(r);
			return kind === undefined ? [] : [{ date: r.date, amountCents: r.amountCents, kind }];
		});
		expect(stored).toEqual(mortgageEntries);
		const shifted = entryRecords.find((r) => r.date === "2026-12-31");
		expect(shifted?.scheduledDate).toBe("2027-01-01");
	});
});

describe("the account balances, runs and pulls of the Addams household", () => {
	it("have a balance for every account in the Accounts list, in whole cents", () => {
		for (const a of accounts) {
			const b = accountBalances[a.role];
			expect(Number.isSafeInteger(b.balanceCents) && Number.isSafeInteger(b.availableCents)).toBe(true);
		}
	});

	it("list runs with unique ids, a dry run that wrote nothing, and a pull for each account in each run", () => {
		expect(new Set(reconcileRuns.map((r) => r.id)).size).toBe(reconcileRuns.length);
		for (const run of reconcileRuns) {
			if (run.mode === "dry-run") expect(run.added + run.updated).toBe(0);
			expect(run.windowFrom <= run.windowTo).toBe(true);
			const pulls = pullLog.filter((p) => p.runId === run.id);
			expect(pulls.map((p) => p.accountRole).sort()).toEqual(accounts.map((a) => a.role).sort());
		}
		expect(new Set(pullLog.map((p) => p.id)).size).toBe(pullLog.length);
	});

	it("say the job is healthy, as of the last good live run", () => {
		const lastLive = reconcileRuns.filter((r) => r.mode === "live" && r.outcome === "ok").at(-1);
		expect(jobHealth.lastGoodLiveRunAt).toBe(lastLive?.finishedAt);
		expect(jobHealth.needsRelogin).toBe(false);
	});
});
