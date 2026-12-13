import { describe, expect, it } from "vitest";
import { parseIsoDate } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createLedgerController, type LedgerController } from "../src/pages/ledger/ledger-controller.ts";

// "Always put X in Y?" after a line is moved to another envelope: the Ledger's edit form, on the controller.

const ids = (): (() => string) => {
	let n = 0;
	return () => `req-${String((n += 1))}`;
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (): Promise<void> => {
	for (let i = 0; i < 8; i += 1) await tick();
};

async function ready(as: "admin" | "member" = "admin") {
	const mock = createMockDataSource({ now: demoNow, as });
	const ctrl = createLedgerController(mock, ids());
	await ctrl.start();
	return { ctrl, mock };
}

const entryOf = (ctrl: LedgerController, name: string, date: string) => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error("not ready");
	const found = state.view.columns
		.flatMap((c) => c.entries)
		.find((e) => e.name === name && e.date === parseIsoDate(date));
	if (found === undefined) throw new Error(`no entry ${name}`);
	return found;
};

/** Opens the line and picks the first envelope that is not the one it has; returns that envelope's label. */
async function moveLine(
	ctrl: LedgerController,
	name: string,
	date: string,
	mutate?: () => void,
): Promise<string> {
	ctrl.openEntry(entryOf(ctrl, name, date));
	await settle();
	const state = ctrl.load.value;
	if (state.kind !== "ready" || state.edit === undefined) throw new Error("no form");
	const other = state.edit.envelope.options.find(
		(o) => o.value !== "" && o.value !== state.edit?.values.envelopeId,
	);
	if (other === undefined) throw new Error("no other envelope");
	ctrl.setEditEnvelope(other.value);
	mutate?.();
	await ctrl.saveEdit();
	await settle();
	return other.label;
}

describe("the offer after an edit moves a line to another envelope", () => {
	it("offers a change to the alias that already reads the line, and says nothing to a Member", async () => {
		const admin = await ready();
		const label = await moveLine(admin.ctrl, "The Raven's Roost", "2026-12-02");
		const asked = admin.ctrl.ruleOffer.question.value;
		expect(asked?.kind).toBe("change");
		expect(asked?.question).toContain("Change the rule for The Raven's Roost from");
		expect(asked?.question).toContain(`to ${label}?`);
		expect(admin.ctrl.ruleOffer.applyEarlier.value).toBe(false);

		const member = await ready("member");
		await moveLine(member.ctrl, "The Raven's Roost", "2026-12-02");
		expect(member.ctrl.ruleOffer.question.value).toBeUndefined();
		expect(member.ctrl.ruleOffer.said.value).toBe("");
	});

	it("Yes changes that one alias (no second one), and says so", async () => {
		const { ctrl, mock } = await ready();
		const before = (await mock.aliasesSnapshot()).aliases;
		const label = await moveLine(ctrl, "The Raven's Roost", "2026-12-02");
		await ctrl.ruleOffer.yes();
		const after = (await mock.aliasesSnapshot()).aliases;
		expect(after).toHaveLength(before.length);
		const row = after.find((a) => a.merchant === "The Raven's Roost");
		const envelopes = (await mock.aliasesSnapshot()).envelopes;
		expect(envelopes.find((e) => e.value === row?.envelopeId)?.label).toBe(label);
		expect(ctrl.ruleOffer.question.value).toBeUndefined();
		expect(ctrl.ruleOffer.said.value).toBe(`Done. The Raven's Roost now goes to ${label}.`);
		expect(ctrl.ruleOffer.saidSeq.value).toBeGreaterThan(0);
	});

	it("Just this once writes nothing and says so", async () => {
		const { ctrl, mock } = await ready();
		const before = JSON.stringify((await mock.aliasesSnapshot()).aliases);
		await moveLine(ctrl, "The Raven's Roost", "2026-12-02");
		ctrl.ruleOffer.once();
		expect(ctrl.ruleOffer.question.value).toBeUndefined();
		expect(ctrl.ruleOffer.said.value).toBe("Okay, just this once. No rule for The Raven's Roost.");
		expect(JSON.stringify((await mock.aliasesSnapshot()).aliases)).toBe(before);
	});

	it("offers a new alias for a line nothing reads, and Yes makes exactly one", async () => {
		const { mock } = await ready();
		// Free the line: no alias reads this name any more.
		const snap = await mock.aliasesSnapshot();
		const row = snap.aliases.find((a) => a.merchant === "The Raven's Roost");
		if (row === undefined) throw new Error("fixture");
		await mock.removeAlias(row.id, "gone");
		const fresh = createLedgerController(mock, ids());
		await fresh.start();
		const label = await moveLine(fresh, "The Raven's Roost", "2026-12-02");
		const asked = fresh.ruleOffer.question.value;
		expect(asked?.kind).toBe("offer");
		expect(asked?.question).toBe(`Always put The Raven's Roost in ${label}?`);
		await fresh.ruleOffer.yes();
		const after = (await mock.aliasesSnapshot()).aliases.filter((a) => a.merchant === "The Raven's Roost");
		expect(after).toHaveLength(1);
		expect(fresh.ruleOffer.said.value).toBe(`Done. Later charges from The Raven's Roost go to ${label}.`);
	});

	it("is not offered when the name changed in the same save, or the line is Private", async () => {
		const a = await ready();
		await moveLine(a.ctrl, "The Raven's Roost", "2026-12-02", () => {
			a.ctrl.setEditNote("Raven Roost Cafe");
		});
		expect(a.ctrl.ruleOffer.question.value).toBeUndefined();
		const b = await ready();
		await moveLine(b.ctrl, "The Raven's Roost", "2026-12-02", () => {
			b.ctrl.setEditPrivate(true);
		});
		expect(b.ctrl.ruleOffer.question.value).toBeUndefined();
	});

	it("Yes says so when the Aliases changed meanwhile, and writes nothing", async () => {
		const { ctrl, mock } = await ready();
		await moveLine(ctrl, "The Raven's Roost", "2026-12-02");
		const row = (await mock.aliasesSnapshot()).aliases.find((a) => a.merchant === "The Raven's Roost");
		if (row === undefined) throw new Error("fixture");
		await mock.removeAlias(row.id, "gone2");
		await ctrl.ruleOffer.yes();
		expect(ctrl.ruleOffer.said.value).toContain("The Aliases changed while this was open");
		expect((await mock.aliasesSnapshot()).aliases.some((a) => a.merchant === "The Raven's Roost")).toBe(
			false,
		);
	});

	it("Yes with the box ticked asks about earlier entries first and applies them; the box starts off", async () => {
		const { ctrl, mock } = await ready();
		await moveLine(ctrl, "The Raven's Roost", "2026-12-02");
		expect(ctrl.ruleOffer.applyEarlier.value).toBe(false);
		ctrl.ruleOffer.setApplyEarlier(true);
		let asked = 0;
		const original = mock.previewAliasApply.bind(mock);
		mock.previewAliasApply = async (body) => {
			asked += 1;
			return original(body);
		};
		await ctrl.ruleOffer.yes();
		expect(asked).toBe(1);
		expect(ctrl.ruleOffer.said.value.startsWith("Done.")).toBe(true);
	});

	it("keeps the question and says so when the server can't be reached; a retry is the same press", async () => {
		const { ctrl, mock } = await ready();
		await moveLine(ctrl, "The Raven's Roost", "2026-12-02");
		const sent: string[] = [];
		const original = mock.saveAlias.bind(mock);
		let fail = true;
		mock.saveAlias = async (body) => {
			sent.push(body.requestId);
			if (fail) throw new Error("offline");
			return original(body);
		};
		await ctrl.ruleOffer.yes();
		expect(ctrl.ruleOffer.question.value).toBeDefined();
		expect(ctrl.ruleOffer.said.value).toContain("Couldn't reach the server");
		fail = false;
		await ctrl.ruleOffer.yes();
		expect(sent).toHaveLength(2);
		expect(sent[0]).toBe(sent[1]);
		expect(ctrl.ruleOffer.question.value).toBeUndefined();
	});
});
