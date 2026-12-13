import { beforeEach, describe, expect, it } from "vitest";
import { parseIsoDate } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { changeToasts, clearToasts, pressUndo } from "../src/toast/toasts.ts";
import { createLedgerController, type LedgerController } from "../src/pages/ledger/ledger-controller.ts";

// The Ledger's "What is it?" type-ahead (MR-201) and the offer after a rename (MR-202), on the controller.

const ids = (): (() => string) => {
	let n = 0;
	return () => `req-${String((n += 1))}`;
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (): Promise<void> => {
	await tick();
	await tick();
	await tick();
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

/** A line the bank made, still open (Pending): its note is "The Raven's Roost". */
const openRaven = async (ctrl: LedgerController) => {
	ctrl.openEntry(entryOf(ctrl, "The Raven's Roost", "2026-12-02"));
	await settle();
};

/**
 * In the demo an alias already reads that note, so a rename is never offered (the note is the alias's own name, not the bank's
 * words). Most tests need a line no alias reads: change that alias's Match so the note is free text.
 */
async function readyWithFreeRaven() {
	const made = await ready();
	const row = (await made.mock.aliasesSnapshot()).aliases.find((a) => a.merchant === "The Raven's Roost");
	if (row === undefined) throw new Error("no alias for the line");
	const saved = await made.mock.saveAlias({
		requestId: "free-raven",
		id: row.id,
		match: "Roost Diner",
		merchant: row.merchant,
		...(row.envelopeId === undefined ? {} : { envelopeId: row.envelopeId }),
		cardPayment: false,
		notes: "",
	});
	if (saved.kind !== "saved") throw new Error("could not change the alias");
	// A fresh controller, so the page reads the table as it is now.
	const ctrl = createLedgerController(made.mock, ids());
	await ctrl.start();
	return { ctrl, mock: made.mock };
}

describe("the type-ahead on the Add form", () => {
	it("suggests alias names for what is typed, for the admin", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		await settle();
		expect(ctrl.suggestions.value).toEqual([]);
		ctrl.setNote("grave");
		expect(ctrl.suggestions.value).toEqual(["Graveside Fuel", "Graveside Grocer"]);
		ctrl.setNote("ravens");
		expect(ctrl.suggestions.value).toEqual(["The Raven's Roost"]);
		ctrl.setNote("Graveside Grocer");
		expect(ctrl.suggestions.value).toEqual([]);
		ctrl.setNote("grave #gifts");
		expect(ctrl.suggestions.value).toEqual([]);
	});

	it("suggests the same names to a Member, who never gets a Match", async () => {
		const { ctrl } = await ready("member");
		ctrl.openAdd();
		await settle();
		ctrl.setNote("grave");
		expect(ctrl.suggestions.value).toEqual(["Graveside Fuel", "Graveside Grocer"]);
		expect(ctrl.aliasNames.value.every((n) => n.match === undefined)).toBe(true);
		// The bank's words are not names: a Member typing one gets nothing.
		ctrl.setNote("crypt card");
		expect(ctrl.suggestions.value).toEqual(["Crypt Card"]);
		ctrl.setNote("atm");
		expect(ctrl.suggestions.value).toEqual([]);
	});

	it("reads the names once, and a failure just means no suggestions", async () => {
		const mock = createMockDataSource({ now: demoNow, as: "admin" });
		let reads = 0;
		const counted = new Proxy(mock, {
			get(target, key, receiver) {
				if (key === "aliasNames") {
					return () => {
						reads += 1;
						return reads === 1 ? Promise.reject(new Error("down")) : target.aliasNames();
					};
				}
				return Reflect.get(target, key, receiver) as unknown;
			},
		});
		const ctrl = createLedgerController(counted, ids());
		await ctrl.start();
		ctrl.openAdd();
		await settle();
		ctrl.setNote("grave");
		expect(ctrl.suggestions.value).toEqual([]);
		// Opening again tries again; once read, it is not read a third time.
		ctrl.closeAdd();
		ctrl.openAdd();
		await settle();
		ctrl.closeAdd();
		ctrl.openAdd();
		await settle();
		expect(reads).toBe(2);
		expect(ctrl.suggestions.value).toEqual(["Graveside Fuel", "Graveside Grocer"]);
	});
});

describe("the type-ahead on the edit form", () => {
	it("suggests as the name is changed, and not the name it already has", async () => {
		const { ctrl } = await ready();
		await openRaven(ctrl);
		expect(ctrl.eSuggestions.value).toEqual([]);
		ctrl.setEditNote("hem");
		expect(ctrl.eSuggestions.value).toEqual(["Hemlock & Co."]);
	});
});

describe("the offer after a rename (admin, a line the bank made)", () => {
	it("offers nothing until the name changes", async () => {
		const { ctrl } = await readyWithFreeRaven();
		await openRaven(ctrl);
		expect(ctrl.renameOffer.value).toEqual({ kind: "none" });
		ctrl.setEditNote("The Raven's Roost #fun");
		expect(ctrl.renameOffer.value).toEqual({ kind: "none" });
	});

	it("offers one new alias when no alias has the new name, and writes it only when ticked, after the line is saved", async () => {
		const { ctrl, mock } = await readyWithFreeRaven();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		const offer = ctrl.renameOffer.value;
		expect(offer).toMatchObject({ kind: "new-alias", label: 'Make "Raven Roost Cafe" an alias' });
		expect(ctrl.renameChecked.value).toBe(false);
		const before = (await mock.aliasesSnapshot()).aliases.length;
		await ctrl.saveEdit();
		// Not ticked: the line is saved and no alias is written.
		expect((await mock.aliasesSnapshot()).aliases).toHaveLength(before);
		expect(ctrl.eNotice.value).toMatchObject({ kind: "saved" });
		expect(ctrl.eNotice.value?.text).not.toContain("alias");
	});

	it("writes the new alias after the line, says so in the same notice, and reads the alias table again", async () => {
		const { ctrl, mock } = await readyWithFreeRaven();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		ctrl.setRename(true);
		expect(ctrl.renameChecked.value).toBe(true);
		await ctrl.saveEdit();
		const rows = (await mock.aliasesSnapshot()).aliases;
		const made = rows.find((a) => a.merchant === "Raven Roost Cafe");
		expect(made).toMatchObject({ match: "The Raven's Roost", cardPayment: false, notes: "" });
		expect(ctrl.eNotice.value).toMatchObject({ kind: "saved" });
		expect(ctrl.eNotice.value?.text).toContain('Made "Raven Roost Cafe" an alias.');
		// The page's names now include it, for the next line.
		await settle();
		expect(ctrl.aliasNames.value.map((n) => n.name)).toContain("Raven Roost Cafe");
	});

	it("adds the bank's name to the alias that already has the new name: one alias per place, never a second", async () => {
		const { ctrl, mock } = await readyWithFreeRaven();
		await openRaven(ctrl);
		ctrl.setEditNote("hemlock & co");
		expect(ctrl.renameOffer.value).toMatchObject({
			kind: "add-spelling",
			merchant: "Hemlock & Co.",
			label: "Also add the bank's name as another match for Hemlock & Co.",
		});
		const before = (await mock.aliasesSnapshot()).aliases;
		ctrl.setRename(true);
		await ctrl.saveEdit();
		const after = (await mock.aliasesSnapshot()).aliases;
		expect(after).toHaveLength(before.length);
		expect(after.find((a) => a.merchant === "Hemlock & Co.")?.match).toBe("Hemlock & Co | The Raven's Roost");
		expect(ctrl.eNotice.value?.text).toContain(
			'Added "The Raven\'s Roost" as another match for Hemlock & Co..',
		);
	});

	it("says so, and writes nothing, when the Aliases changed while the form was open", async () => {
		const { ctrl, mock } = await readyWithFreeRaven();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		ctrl.setRename(true);
		// Someone made that alias while the form was open: the offer to make one is now an offer to add to theirs.
		await mock.saveAlias({
			requestId: "other",
			match: "Roost Cafe",
			merchant: "Raven Roost Cafe",
			cardPayment: false,
			notes: "",
		});
		const before = (await mock.aliasesSnapshot()).aliases;
		await ctrl.saveEdit();
		expect(ctrl.eNotice.value).toMatchObject({ kind: "saved" });
		expect(ctrl.eNotice.value?.text).toContain(
			"The Aliases changed while this was open, so the alias was not added. Check the Aliases page.",
		);
		expect((await mock.aliasesSnapshot()).aliases).toEqual(before);
	});

	it("writes nothing when the name now belongs to a different alias than the one offered", async () => {
		const { ctrl, mock } = await readyWithFreeRaven();
		await openRaven(ctrl);
		ctrl.setEditNote("hemlock & co");
		ctrl.setRename(true);
		// Meanwhile "Hemlock & Co." is renamed, and another alias takes the name.
		const rows = (await mock.aliasesSnapshot()).aliases;
		const hemlock = rows.find((a) => a.merchant === "Hemlock & Co.");
		const fuel = rows.find((a) => a.merchant === "Graveside Fuel");
		if (hemlock === undefined || fuel === undefined) throw new Error("no alias");
		const keep = { cardPayment: false, notes: "" };
		await mock.saveAlias({
			requestId: "r1",
			id: hemlock.id,
			match: hemlock.match,
			merchant: "Hemlock Old",
			...keep,
		});
		await mock.saveAlias({
			requestId: "r2",
			id: fuel.id,
			match: fuel.match,
			merchant: "Hemlock & Co.",
			...keep,
		});
		const before = (await mock.aliasesSnapshot()).aliases;
		await ctrl.saveEdit();
		expect(ctrl.eNotice.value?.text).toContain("The Aliases changed while this was open");
		expect((await mock.aliasesSnapshot()).aliases).toEqual(before);
	});

	it("says why in words when, by the time of the write, an alias already reads the old name", async () => {
		const { ctrl, mock } = await readyWithFreeRaven();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		ctrl.setRename(true);
		const raven = (await mock.aliasesSnapshot()).aliases.find((a) => a.merchant === "The Raven's Roost");
		if (raven === undefined) throw new Error("no alias");
		await mock.saveAlias({
			requestId: "back",
			id: raven.id,
			match: "Ravens Roost",
			merchant: raven.merchant,
			cardPayment: false,
			notes: "",
		});
		await ctrl.saveEdit();
		expect(ctrl.eNotice.value?.text).toContain(
			"The alias was not added. \"The Raven's Roost\" is already caught by the alias The Raven's Roost.",
		);
	});

	it("adds the spelling to the row as the server has it now, not as it was when the form opened", async () => {
		const { ctrl, mock } = await readyWithFreeRaven();
		await openRaven(ctrl);
		ctrl.setEditNote("hemlock & co");
		ctrl.setRename(true);
		// Meanwhile someone gives that alias another envelope and a note.
		const row = (await mock.aliasesSnapshot()).aliases.find((a) => a.merchant === "Hemlock & Co.");
		if (row === undefined) throw new Error("no alias");
		await mock.saveAlias({
			requestId: "newer",
			id: row.id,
			match: row.match,
			merchant: row.merchant,
			envelopeId: "eatingout",
			cardPayment: true,
			notes: "Changed meanwhile",
		});
		await ctrl.saveEdit();
		const after = (await mock.aliasesSnapshot()).aliases.find((a) => a.id === row.id);
		expect(after).toMatchObject({
			match: "Hemlock & Co | The Raven's Roost",
			envelopeId: "eatingout",
			cardPayment: true,
			notes: "Changed meanwhile",
		});
	});

	it("says in words when the server refuses the alias, and the line is still saved", async () => {
		const mock = (await readyWithFreeRaven()).mock;
		const refusing = new Proxy(mock, {
			get(target, key, receiver) {
				if (key === "saveAlias") {
					return () =>
						Promise.resolve({ kind: "refused", errors: { match: "Those words are taken." }, first: "match" });
				}
				return Reflect.get(target, key, receiver) as unknown;
			},
		});
		const ctrl = createLedgerController(refusing, ids());
		await ctrl.start();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		ctrl.setRename(true);
		await ctrl.saveEdit();
		expect(ctrl.eNotice.value).toMatchObject({ kind: "saved" });
		expect(ctrl.eNotice.value?.text).toContain("The alias was not added. Those words are taken.");
	});

	it("says the alias may not have been added, and where to look, when the connection drops during the write", async () => {
		const mock = (await readyWithFreeRaven()).mock;
		const dropping = new Proxy(mock, {
			get(target, key, receiver) {
				if (key === "saveAlias") return () => Promise.reject(new Error("offline"));
				return Reflect.get(target, key, receiver) as unknown;
			},
		});
		const ctrl = createLedgerController(dropping, ids());
		await ctrl.start();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		ctrl.setRename(true);
		await ctrl.saveEdit();
		expect(ctrl.eNotice.value).toMatchObject({ kind: "saved" });
		expect(ctrl.eNotice.value?.text).toContain(
			"Couldn't reach the server, so the alias may not have been added: check the Aliases page.",
		);
		expect(ctrl.eNotice.value?.text).not.toContain("was not added");
	});

	it("says nothing was sent when the table can't be read again before the write", async () => {
		const mock = (await readyWithFreeRaven()).mock;
		let reads = 0;
		const flaky = new Proxy(mock, {
			get(target, key, receiver) {
				if (key === "aliasesSnapshot") {
					return () => {
						reads += 1;
						// The first read (opening the form) works; the one before the write does not.
						return reads === 1 ? target.aliasesSnapshot() : Promise.reject(new Error("offline"));
					};
				}
				return Reflect.get(target, key, receiver) as unknown;
			},
		});
		const ctrl = createLedgerController(flaky, ids());
		await ctrl.start();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		ctrl.setRename(true);
		const before = (await mock.aliasesSnapshot()).aliases;
		await ctrl.saveEdit();
		expect(ctrl.eNotice.value?.text).toContain(
			"Couldn't reach the server, so the alias was not added. Check the Aliases page.",
		);
		expect((await mock.aliasesSnapshot()).aliases).toEqual(before);
	});

	it("does not offer to move the name of an alias that already reads the line (the demo's own Raven line)", async () => {
		const { ctrl } = await ready();
		await openRaven(ctrl);
		ctrl.setEditNote("hemlock & co");
		expect(ctrl.renameOffer.value).toMatchObject({
			kind: "blocked",
			message: expect.stringContaining("already caught by the alias The Raven's Roost") as unknown,
		});
		expect(ctrl.renameChecked.value).toBe(false);
	});

	it("counts the tick for the offer it was made on only: change the name and it is unticked", async () => {
		const { ctrl } = await readyWithFreeRaven();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		ctrl.setRename(true);
		ctrl.setEditNote("Raven Roost Diner");
		expect(ctrl.renameChecked.value).toBe(false);
		ctrl.setEditNote("Raven Roost Cafe");
		expect(ctrl.renameChecked.value).toBe(true);
		ctrl.setRename(false);
		expect(ctrl.renameChecked.value).toBe(false);
	});

	it("is not offered for a line a person typed, or to a Member", async () => {
		const { ctrl } = await readyWithFreeRaven();
		ctrl.openEntry(entryOf(ctrl, "Lurch Hardware", "2026-12-03"));
		await settle();
		ctrl.setEditNote("Lurch Tools");
		expect(ctrl.renameOffer.value).toEqual({ kind: "none" });
		const member = await ready("member");
		member.ctrl.openEntry(entryOf(member.ctrl, "The Raven's Roost", "2026-12-02"));
		await settle();
		member.ctrl.setEditNote("Raven Roost Cafe");
		expect(member.ctrl.renameOffer.value).toEqual({ kind: "none" });
	});

	it("reads the alias table only for a line the admin could rename", async () => {
		const reads: string[] = [];
		const watch = (as: "admin" | "member") =>
			new Proxy(createMockDataSource({ now: demoNow, as }), {
				get(target, key, receiver) {
					if (key === "aliasesSnapshot") {
						return () => {
							reads.push(as);
							return target.aliasesSnapshot();
						};
					}
					return Reflect.get(target, key, receiver) as unknown;
				},
			});
		const admin = createLedgerController(watch("admin"), ids());
		await admin.start();
		admin.openEntry(entryOf(admin, "Lurch Hardware", "2026-12-03"));
		await settle();
		expect(reads).toEqual([]);
		await openRaven(admin);
		expect(reads).toEqual(["admin"]);
		const member = createLedgerController(watch("member"), ids());
		await member.start();
		member.openEntry(entryOf(member, "The Raven's Roost", "2026-12-02"));
		await settle();
		expect(reads).toEqual(["admin"]);
	});

	it("forgets the offer when the form closes, and starts unticked on the next one", async () => {
		const { ctrl } = await readyWithFreeRaven();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		ctrl.setRename(true);
		ctrl.closeEdit();
		expect(ctrl.renameOffer.value).toEqual({ kind: "none" });
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		expect(ctrl.renameChecked.value).toBe(false);
	});

	it("keeps the offer out of the way when the alias table can't be read", async () => {
		const mock = createMockDataSource({ now: demoNow, as: "admin" });
		const broken = new Proxy(mock, {
			get(target, key, receiver) {
				if (key === "aliasesSnapshot") return () => Promise.reject(new Error("down"));
				return Reflect.get(target, key, receiver) as unknown;
			},
		});
		const ctrl = createLedgerController(broken, ids());
		await ctrl.start();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		expect(ctrl.renameOffer.value).toEqual({ kind: "none" });
		await ctrl.saveEdit();
		expect(ctrl.eNotice.value).toMatchObject({ kind: "saved" });
	});
});

describe("the change notice after the Ledger taught the aliases a name", () => {
	beforeEach(clearToasts);
	const last = () => changeToasts.value.toasts.at(-1);

	it("a new alias: Undo removes it again", async () => {
		const { ctrl, mock } = await readyWithFreeRaven();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		ctrl.setRename(true);
		await ctrl.saveEdit();
		await settle();
		expect(last()).toMatchObject({ phase: "offered", text: "Saved Raven Roost Cafe." });
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toBe("Undone. Raven Roost Cafe is back as it was.");
		expect((await mock.aliasesSnapshot()).aliases.some((a) => a.merchant === "Raven Roost Cafe")).toBe(false);
	});

	it("an added spelling: Undo takes the bank's name off the Match again", async () => {
		const { ctrl, mock } = await readyWithFreeRaven();
		await openRaven(ctrl);
		ctrl.setEditNote("hemlock & co");
		ctrl.setRename(true);
		await ctrl.saveEdit();
		await settle();
		await pressUndo(last()?.id ?? 0);
		expect(last()?.phase).toBe("undone");
		const row = (await mock.aliasesSnapshot()).aliases.find((a) => a.merchant === "Hemlock & Co.");
		expect(row?.match).toBe("Hemlock & Co");
	});

	it("Undo after the alias was changed since writes nothing and says so", async () => {
		const { ctrl, mock } = await readyWithFreeRaven();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		ctrl.setRename(true);
		await ctrl.saveEdit();
		await settle();
		const made = (await mock.aliasesSnapshot()).aliases.find((a) => a.merchant === "Raven Roost Cafe");
		await mock.saveAlias({
			requestId: "other-0001",
			id: made?.id ?? "",
			match: "Something else",
			merchant: "Raven Roost Cafe",
			cardPayment: false,
			notes: "",
		});
		await pressUndo(last()?.id ?? 0);
		expect(last()).toMatchObject({ phase: "failed", canRetry: false });
	});

	it("Undo refuses when any other field of the alias was changed since, not only the Match", async () => {
		const { ctrl, mock } = await readyWithFreeRaven();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		ctrl.setRename(true);
		await ctrl.saveEdit();
		await settle();
		const made = (await mock.aliasesSnapshot()).aliases.find((a) => a.merchant === "Raven Roost Cafe");
		await mock.saveAlias({
			requestId: "other-0002",
			id: made?.id ?? "",
			match: made?.match ?? "",
			merchant: "Raven Roost Cafe",
			cardPayment: true,
			notes: "someone else's note",
		});
		await pressUndo(last()?.id ?? 0);
		expect(last()).toMatchObject({ phase: "failed", canRetry: false });
		expect(last()?.text).toContain("It was changed again since, so nothing was put back.");
		expect((await mock.aliasesSnapshot()).aliases.find((a) => a.id === made?.id)?.notes).toBe(
			"someone else's note",
		);
	});

	it("Undo says the server's words for the field when it refuses the old values", async () => {
		const { ctrl, mock } = await readyWithFreeRaven();
		await openRaven(ctrl);
		ctrl.setEditNote("hemlock & co");
		ctrl.setRename(true);
		await ctrl.saveEdit();
		await settle();
		// The mock is the source of the controller; make its next save (the Undo) refuse in the server's words.
		const real = mock.saveAlias.bind(mock);
		mock.saveAlias = () =>
			Promise.resolve({ kind: "refused", errors: { match: "That match is already used." }, first: "match" });
		await pressUndo(last()?.id ?? 0);
		mock.saveAlias = real;
		expect(last()).toMatchObject({ phase: "failed", canRetry: false });
		expect(last()?.text).toBe("Couldn't undo. That match is already used.");
	});

	it("a rename that wasn't ticked offers nothing", async () => {
		const { ctrl } = await readyWithFreeRaven();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		await ctrl.saveEdit();
		await settle();
		expect(changeToasts.value.toasts).toEqual([]);
	});
});
