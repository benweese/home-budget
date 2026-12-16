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

describe("the offer after Find and fix, with a Private line in the press", () => {
	const run = async (makePrivate: boolean, serverCount?: (fixed: number) => number) => {
		const mock = createMockDataSource({ now: demoNow, as: "admin" });
		if (serverCount !== undefined) {
			const real = mock.bulkFixEnvelopes.bind(mock);
			mock.bulkFixEnvelopes = async (body) => {
				const answer = await real(body);
				return answer.ok ? { ...answer, fixed: serverCount(answer.fixed) } : answer;
			};
		}
		const target = (await mock.searchLedger(ALL)).rows.find(movable);
		if (target === undefined || !target.fix.ok) throw new Error("no line");
		const envelope = target.fix.envelopeIds.find((e) => e !== "" && e !== target.envelopeId) ?? "";
		if (makePrivate) await mock.setPrivate({ entryId: target.id, private: true, requestId: "priv" });
		const ctrl = createFindFixController(mock, NO_LIMIT, ids());
		await ctrl.open();
		ctrl.setField("q", target.name);
		await ctrl.search();
		const row = ctrl.rows.value.find((r) => r.id === target.id);
		if (row === undefined) throw new Error("not found");
		ctrl.pick(row.id, true);
		ctrl.chooseEnvelope(envelope);
		ctrl.review();
		await ctrl.apply();
		await settle();
		return { ctrl, row };
	};

	it("asks when the line is not Private", async () => {
		const { ctrl, row } = await run(false);
		expect(row.private).toBeUndefined();
		expect(ctrl.ruleOffer.question.value).toBeDefined();
	});

	it("asks nothing, and says nothing, when the line that moved is Private", async () => {
		const { ctrl, row } = await run(true);
		expect(row.private).toBe(true);
		expect(ctrl.ruleOffer.question.value).toBeUndefined();
		expect(ctrl.ruleOffer.said.value).toBe("");
	});

	it("asks nothing when the server fixed another number of lines than the ones that moved (some were skipped)", async () => {
		const { ctrl } = await run(false, (fixed) => fixed + 1);
		expect(ctrl.ruleOffer.question.value).toBeUndefined();
	});
});
