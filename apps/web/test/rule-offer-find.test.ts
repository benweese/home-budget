import { describe, expect, it } from "vitest";
import { demoNow } from "@home-budget/mocks";
import { parseIsoDate, ruleFromFix, type LedgerSearchQuery, type LedgerSearchRow } from "@home-budget/core";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createFindFixController } from "../src/pages/ledger/find/find-fix-controller.ts";

// Find and fix: the offer after a press, only when the lines that moved are one place (the mixed-places rule is core's
// `bulkRuleMerchant`, tested there).

const ids = (): (() => string) => {
	let n = 0;
	return () => `req-${String((n += 1))}`;
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (): Promise<void> => {
	for (let i = 0; i < 8; i += 1) await tick();
};
const NO_LIMIT = parseIsoDate("2999-12-31");
const ALL: LedgerSearchQuery = { q: "", tag: "", envelope: "", direction: "any", offset: 0, limit: 200 };

const movable = (r: LedgerSearchRow): boolean =>
	r.fix.ok &&
	r.amountCents < 0 &&
	r.private !== true &&
	r.fix.envelopeIds.some((e) => e !== r.envelopeId && e !== "");

async function press(pick: (rows: readonly LedgerSearchRow[]) => readonly LedgerSearchRow[], q?: string) {
	const mock = createMockDataSource({ now: demoNow, as: "admin" });
	const ctrl = createFindFixController(mock, NO_LIMIT, ids());
	await ctrl.open();
	if (q === undefined) {
		const first = (await mock.searchLedger(ALL)).rows.find(movable);
		ctrl.setField("q", first?.name ?? "");
	} else ctrl.setField("q", q);
	await ctrl.search();
	const chosen = pick(ctrl.rows.value);
	const first = chosen.at(0);
	if (first === undefined || !first.fix.ok) throw new Error("no line");
	const second = chosen.at(1);
	const target =
		first.fix.envelopeIds.find(
			(e) =>
				e !== "" &&
				e !== first.envelopeId &&
				(second === undefined || e !== second.envelopeId) &&
				(second === undefined || (second.fix.ok && second.fix.envelopeIds.includes(e))),
		) ?? "";
	for (const r of chosen) ctrl.pick(r.id, true);
	ctrl.chooseEnvelope(target);
	ctrl.review();
	await ctrl.apply();
	await settle();
	return { ctrl, mock, first, target };
}

describe("the offer after Find and fix", () => {
	it("is what core says for the place the lines share, and asks nothing else", async () => {
		const { ctrl, mock, first, target } = await press((rows) =>
			[rows.filter(movable).at(0)].flatMap((r) => (r ? [r] : [])),
		);
		const expected = ruleFromFix({
			role: "admin",
			merchant: first.name,
			renamed: false,
			fromEnvelopeId: first.envelopeId,
			toEnvelopeId: target,
			moneyOut: true,
			private: false,
			table: await mock.aliasesSnapshot(),
		});
		expect(ctrl.ruleOffer.question.value?.question).toBe(
			expected.kind === "nothing" ? undefined : expected.question,
		);
	});
});
