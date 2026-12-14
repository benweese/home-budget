import { describe, expect, it } from "vitest";
import { parseIsoDate, ruleApplyWords } from "@home-budget/core";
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

	it("asks about what was saved, even if the form changes while the save is on its way", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openEntry(entryOf(ctrl, "The Raven's Roost", "2026-12-02"));
		await settle();
		const state = ctrl.load.value;
		if (state.kind !== "ready" || state.edit === undefined) throw new Error("no form");
		const [saved, other] = state.edit.envelope.options.filter(
			(o) => o.value !== "" && o.value !== state.edit?.values.envelopeId,
		);
		if (saved === undefined || other === undefined) throw new Error("fixture");
		ctrl.setEditEnvelope(saved.value);
		let release: () => void = () => undefined;
		const edit = mock.editTransaction.bind(mock);
		mock.editTransaction = async (body) => {
			await new Promise<void>((r) => {
				release = r;
			});
			return edit(body);
		};
		const pending = ctrl.saveEdit();
		await settle();
		ctrl.setEditEnvelope(other.value);
		release();
		await pending;
		await settle();
		expect(ctrl.ruleOffer.question.value?.question).toContain(`to ${saved.label}?`);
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

	it("ticking the box shows how many earlier entries would change before Yes, and Yes applies exactly that", async () => {
		const { ctrl, mock } = await ready();
		await moveLine(ctrl, "The Raven's Roost", "2026-12-02");
		expect(ctrl.ruleOffer.applyEarlier.value).toBe(false);
		expect(ctrl.ruleOffer.preview.value).toBeUndefined();
		let asked = 0;
		const original = mock.previewAliasApply.bind(mock);
		mock.previewAliasApply = async (body) => {
			asked += 1;
			return original(body);
		};
		const saved: (number | undefined)[] = [];
		const save = mock.saveAlias.bind(mock);
		mock.saveAlias = async (body) => {
			saved.push(body.apply?.count);
			return save(body);
		};
		ctrl.ruleOffer.setApplyEarlier(true);
		expect(ctrl.ruleOffer.preview.value?.kind).toBe("counting");
		await settle();
		const shown = ctrl.ruleOffer.preview.value;
		if (shown?.kind !== "ready") throw new Error("no preview");
		expect(shown.words).toBe(ruleApplyWords(shown.count));
		expect(asked).toBe(1);
		await ctrl.ruleOffer.yes();
		// Yes did not ask again: it applies the count that was shown.
		expect(asked).toBe(1);
		expect(saved).toEqual([shown.count > 0 ? shown.count : undefined]);
		expect(ctrl.ruleOffer.said.value.startsWith("Done.")).toBe(true);
	});

	it("unticking takes the count away and Yes then writes the rule alone", async () => {
		const { ctrl, mock } = await ready();
		await moveLine(ctrl, "The Raven's Roost", "2026-12-02");
		ctrl.ruleOffer.setApplyEarlier(true);
		await settle();
		ctrl.ruleOffer.setApplyEarlier(false);
		expect(ctrl.ruleOffer.preview.value).toBeUndefined();
		const saved: unknown[] = [];
		const save = mock.saveAlias.bind(mock);
		mock.saveAlias = async (body) => {
			saved.push(body.apply);
			return save(body);
		};
		await ctrl.ruleOffer.yes();
		expect(saved).toEqual([undefined]);
	});

	it("Yes waits for the count, and says so when it could not be had, saving nothing", async () => {
		const { ctrl, mock } = await ready();
		await moveLine(ctrl, "The Raven's Roost", "2026-12-02");
		let release: () => void = () => undefined;
		const original = mock.previewAliasApply.bind(mock);
		mock.previewAliasApply = async (body) => {
			await new Promise<void>((r) => {
				release = r;
			});
			return original(body);
		};
		let writes = 0;
		const save = mock.saveAlias.bind(mock);
		mock.saveAlias = async (body) => {
			writes += 1;
			return save(body);
		};
		ctrl.ruleOffer.setApplyEarlier(true);
		await ctrl.ruleOffer.yes();
		expect(writes).toBe(0);
		expect(ctrl.ruleOffer.question.value).toBeDefined();
		// Still counting: Yes is quiet, it does not say the count failed.
		expect(ctrl.ruleOffer.said.value).toBe("");
		release();
		await settle();
		mock.previewAliasApply = () => Promise.reject(new Error("offline"));
		ctrl.ruleOffer.setApplyEarlier(false);
		ctrl.ruleOffer.setApplyEarlier(true);
		await settle();
		expect(ctrl.ruleOffer.preview.value?.kind).toBe("problem");
		await ctrl.ruleOffer.yes();
		expect(writes).toBe(0);
		expect(ctrl.ruleOffer.question.value).toBeDefined();
		expect(ctrl.ruleOffer.said.value).toContain("Couldn't count the earlier entries");
	});

	it("a second offer that opens while Yes is in flight is not clobbered by the first answer", async () => {
		const { ctrl, mock } = await ready();
		await moveLine(ctrl, "The Raven's Roost", "2026-12-02");
		const first = ctrl.ruleOffer.question.value;
		let release: () => void = () => undefined;
		const save = mock.saveAlias.bind(mock);
		mock.saveAlias = async (body) => {
			await new Promise<void>((r) => {
				release = r;
			});
			return save(body);
		};
		const pending = ctrl.ruleOffer.yes();
		await settle();
		// A new fix proposes while the first Yes waits on the server.
		await ctrl.ruleOffer.propose({
			role: "admin",
			merchant: "Gloom Coffee",
			renamed: false,
			fromEnvelopeId: "",
			toEnvelopeId: first?.envelopeId ?? "",
			moneyOut: true,
			private: false,
		});
		const second = ctrl.ruleOffer.question.value;
		expect(second?.merchant).toBe("Gloom Coffee");
		const seq = ctrl.ruleOffer.saidSeq.value;
		release();
		await pending;
		await settle();
		// The new question stays, and focus is not pulled away from it.
		expect(ctrl.ruleOffer.question.value).toBe(second);
		expect(ctrl.ruleOffer.saidSeq.value).toBe(seq);
		expect(ctrl.ruleOffer.busy.value).toBe(false);
	});

	it("a Yes pressed on a question that was replaced before the table came back writes nothing", async () => {
		const { ctrl, mock } = await ready();
		await moveLine(ctrl, "The Raven's Roost", "2026-12-02");
		const first = ctrl.ruleOffer.question.value;
		let writes = 0;
		const save = mock.saveAlias.bind(mock);
		mock.saveAlias = async (body) => {
			writes += 1;
			return save(body);
		};
		let release: () => void = () => undefined;
		const table = mock.aliasesSnapshot.bind(mock);
		mock.aliasesSnapshot = async () => {
			await new Promise<void>((r) => {
				release = r;
			});
			return table();
		};
		const pending = ctrl.ruleOffer.yes();
		await ctrl.ruleOffer.propose({
			role: "member",
			merchant: "x",
			renamed: false,
			fromEnvelopeId: "",
			toEnvelopeId: first?.envelopeId ?? "",
			moneyOut: true,
			private: false,
		});
		release();
		await pending;
		expect(writes).toBe(0);
		expect(ctrl.ruleOffer.said.value).toBe("");
	});

	it("applies exactly the count shown: none when it was 0, and nothing is saved if the row changed since", async () => {
		const stub = (count: number) => (mock: Awaited<ReturnType<typeof ready>>["mock"]) => {
			const original = mock.previewAliasApply.bind(mock);
			mock.previewAliasApply = async (body) => {
				const real = await original(body);
				return real.kind === "preview" ? { ...real, count } : real;
			};
		};
		const zero = await ready();
		await moveLine(zero.ctrl, "The Raven's Roost", "2026-12-02");
		stub(0)(zero.mock);
		zero.ctrl.ruleOffer.setApplyEarlier(true);
		await settle();
		expect(zero.ctrl.ruleOffer.preview.value?.words).toBe("No earlier entries would change.");
		const sent: unknown[] = [];
		const save = zero.mock.saveAlias.bind(zero.mock);
		zero.mock.saveAlias = async (body) => {
			sent.push(body.apply);
			return save(body);
		};
		await zero.ctrl.ruleOffer.yes();
		expect(sent).toEqual([undefined]);

		const moved = await ready();
		await moveLine(moved.ctrl, "The Raven's Roost", "2026-12-02");
		stub(3)(moved.mock);
		moved.ctrl.ruleOffer.setApplyEarlier(true);
		await settle();
		expect(moved.ctrl.ruleOffer.preview.value?.words).toBe("3 earlier entries would change.");
		// Someone edits the same row's notes after the count was shown: the count is for another row, so nothing is saved.
		const row = (await moved.mock.aliasesSnapshot()).aliases.find((a) => a.merchant === "The Raven's Roost");
		if (row === undefined) throw new Error("fixture");
		const writes: unknown[] = [];
		const write = moved.mock.saveAlias.bind(moved.mock);
		await write({
			...row,
			cardPayment: row.cardPayment === true,
			notes: "edited meanwhile",
			requestId: "other",
		});
		moved.mock.saveAlias = async (body) => {
			writes.push(body);
			return write(body);
		};
		await moved.ctrl.ruleOffer.yes();
		expect(writes).toEqual([]);
		expect(moved.ctrl.ruleOffer.said.value).toContain("The Aliases changed while this was open");
	});

	it("a count that comes back after the box was cleared is dropped", async () => {
		const { ctrl, mock } = await ready();
		await moveLine(ctrl, "The Raven's Roost", "2026-12-02");
		let release: () => void = () => undefined;
		const original = mock.previewAliasApply.bind(mock);
		mock.previewAliasApply = async (body) => {
			await new Promise<void>((r) => {
				release = r;
			});
			return original(body);
		};
		ctrl.ruleOffer.setApplyEarlier(true);
		ctrl.ruleOffer.setApplyEarlier(false);
		release();
		await settle();
		expect(ctrl.ruleOffer.preview.value).toBeUndefined();
	});

	it("a retry after a failed Yes reuses the press id only for the same row", async () => {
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
		// Someone edits that alias's notes meanwhile: the row Yes would write is no longer the one the first try sent.
		const row = (await mock.aliasesSnapshot()).aliases.find((a) => a.merchant === "The Raven's Roost");
		if (row === undefined) throw new Error("fixture");
		fail = false;
		const direct = original.bind(mock);
		await direct({
			...row,
			cardPayment: row.cardPayment === true,
			notes: "edited meanwhile",
			requestId: "other",
		});
		await ctrl.ruleOffer.yes();
		expect(sent).toHaveLength(2);
		expect(sent[1]).not.toBe(sent[0]);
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
