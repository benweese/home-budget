import { describe, expect, it } from "vitest";
import {
	CARD_GONE_WORDS,
	CARD_MAX_NOTES,
	CARD_STALE_WORDS,
	cardBasis,
	cardBlankForm,
	cardDaysText,
	cardEndCheck,
	cardFormCheck,
	cardFormFor,
	cardFormOfRequest,
	cardLookup,
	cardPlanWords,
	cardRemoveCheck,
	cardSaveCheck,
	cardsPage,
	parseIsoDate,
	pullReconcile,
	type AliasRow,
	type BankLineWords,
	type CardFormInput,
	type CardRecord,
	type CardsSnapshot,
	type MovementRow,
} from "../src/index.ts";

const d = parseIsoDate;
const TODAY = d("2026-12-03");

const words: BankLineWords = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ"],
	transferWords: ["transfer"],
};
const aliases: AliasRow[] = [
	{ match: "graveside", merchant: "Graveside Grocer" },
	{ match: "model rail", merchant: "Model Rail Emporium", owner: "gomez" },
	{ match: "crypt card payment", merchant: "Crypt Card", cardPayment: true },
	{ match: "ravens roost", merchant: "Ravens Roost", owner: "household" },
];
const movements: MovementRow[] = [{ match: "payroll", moneyIn: "allowance" }];

const card = (id: string, last4: string, owner: string, over: Partial<CardRecord> = {}): CardRecord => ({
	id,
	last4,
	owner,
	notes: "",
	...over,
});

const gomezCard = card("card-1", "1313", "gomez");
const oldCard = card("card-2", "0666", "morticia", { to: d("2026-09-30"), notes: "Replaced in the autumn." });
const newCard = card("card-3", "1031", "morticia", { from: d("2026-10-01") });
const people = [
	{ value: "gomez", label: "Gomez" },
	{ value: "morticia", label: "Morticia" },
];

const snapshot = (cards: readonly CardRecord[] = [gomezCard, oldCard, newCard]): CardsSnapshot => ({
	today: TODAY,
	cards,
	people,
	aliases,
	movements,
	words,
	virtualCardOwner: "gomez",
});

const form = (over: Partial<CardFormInput> = {}): CardFormInput => ({
	...cardBlankForm(),
	last4: "4242",
	owner: "gomez",
	...over,
});

describe("cardDaysText and cardBasis", () => {
	it("says which days a row covers, both ends inclusive", () => {
		expect(cardDaysText(gomezCard)).toBe("Every day, no first or last day");
		expect(cardDaysText(newCard)).toBe("From Oct 1, 2026, still in use");
		expect(cardDaysText(oldCard)).toBe("Through Sep 30, 2026");
		expect(cardDaysText(card("x", "1111", "gomez", { from: d("2026-01-05"), to: d("2026-02-28") }))).toBe(
			"Jan 5, 2026 through Feb 28, 2026",
		);
	});

	it("is a different text for a different row, and the same for the same one", () => {
		expect(cardBasis(gomezCard)).toBe(cardBasis({ ...gomezCard }));
		for (const other of [
			{ ...gomezCard, last4: "1314" },
			{ ...gomezCard, owner: "morticia" },
			{ ...gomezCard, from: d("2026-01-01") },
			{ ...gomezCard, to: d("2026-01-01") },
			{ ...gomezCard, notes: "x" },
		]) {
			expect(cardBasis(other)).not.toBe(cardBasis(gomezCard));
		}
	});
});

describe("cardsPage", () => {
	it("lists open rows by card, then ended ones, hides ended rows until asked, and counts what is open", () => {
		const page = cardsPage(snapshot());
		expect(page.rows.map((r) => r.id)).toEqual(["card-3", "card-1"]);
		expect(page.countText).toBe("2 cards.");
		expect(page.endedCount).toBe(1);
		expect(page.endedText).toBe("1 ended card is hidden.");
		expect(page.problemText).toBe("");
		expect(page.empty).toBe(false);
		expect(page.noneShown).toBe(false);
		expect(page.ownerChoices.map((c) => c.value)).toEqual(["", "gomez", "morticia"]);
		const all = cardsPage(snapshot(), { showEnded: true });
		expect(all.rows.map((r) => r.id)).toEqual(["card-3", "card-1", "card-2"]);
		expect(all.endedText).toBe("Showing the 1 ended card.");
	});

	it("words each row: title, owner, days and status", () => {
		const rows = cardsPage(snapshot(), { showEnded: true }).rows;
		expect(rows.map((r) => [r.title, r.ownerLabel, r.status, r.statusText])).toEqual([
			["Card ending 1031", "Morticia", "in use", "In use"],
			["Card ending 1313", "Gomez", "in use", "In use"],
			["Card ending 0666", "Morticia", "ended", "Ended Sep 30, 2026"],
		]);
		expect(rows.at(0)?.daysText).toBe("From Oct 1, 2026, still in use");
		expect(rows.at(2)?.notes).toBe("Replaced in the autumn.");
		// Only a row with a last day offers "No last day".
		expect(rows.map((r) => [r.id, r.hasLastDay])).toEqual([
			["card-3", false],
			["card-1", false],
			["card-2", true],
		]);
	});

	it("puts a row that starts later after the ones in use, and says when an end is still ahead", () => {
		const later = card("card-4", "2222", "gomez", { from: d("2027-01-15") });
		const runs = card("card-5", "3333", "gomez", { to: d("2026-12-31") });
		const rows = cardsPage(snapshot([later, runs, gomezCard])).rows;
		expect(rows.map((r) => [r.id, r.status, r.statusText])).toEqual([
			["card-1", "in use", "In use"],
			["card-5", "in use", "In use through Dec 31, 2026"],
			["card-4", "upcoming", "Starts Jan 15, 2027"],
		]);
	});

	it("an item ending today is in use, and one that ended yesterday is ended", () => {
		const today = card("a", "1111", "gomez", { to: TODAY });
		const yesterday = card("b", "2222", "gomez", { to: d("2026-12-02") });
		const startsToday = card("c", "3333", "gomez", { from: TODAY });
		const startsTomorrow = card("e", "4444", "gomez", { from: d("2026-12-04") });
		const status = (c: CardRecord) => cardsPage(snapshot([c]), { showEnded: true }).rows.at(0)?.status;
		expect(status(today)).toBe("in use");
		expect(status(yesterday)).toBe("ended");
		expect(status(startsToday)).toBe("in use");
		expect(status(startsTomorrow)).toBe("upcoming");
	});

	it("orders by card, then first day, then id", () => {
		const a = card("z", "1111", "gomez", { from: d("2026-05-01") });
		const b = card("y", "1111", "gomez", { to: d("2026-04-30") });
		const c = card("x", "1111", "gomez", { from: d("2026-05-01") });
		const e = card("w", "0999", "gomez");
		expect(cardsPage(snapshot([a, b, c, e]), { showEnded: true }).rows.map((r) => r.id)).toEqual([
			"w",
			"x",
			"z",
			"y",
		]);
	});

	it("narrows by words in the card, owner or notes; the counts keep covering the whole table", () => {
		const page = cardsPage(snapshot(), { filter: "morticia" });
		expect(page.rows.map((r) => r.id)).toEqual(["card-3"]);
		expect(page.countText).toBe("Showing 1 of 2.");
		expect(cardsPage(snapshot(), { filter: "1313" }).rows.map((r) => r.id)).toEqual(["card-1"]);
		expect(cardsPage(snapshot(), { filter: "autumn", showEnded: true }).rows.map((r) => r.id)).toEqual([
			"card-2",
		]);
		expect(cardsPage(snapshot(), { filter: "  morticia   1031 " }).rows).toHaveLength(1);
		expect(cardsPage(snapshot(), { filter: "morticia 1313" }).rows).toHaveLength(0);
		const none = cardsPage(snapshot(), { filter: "zzzz" });
		expect(none.noneShown).toBe(true);
		expect(none.empty).toBe(false);
		expect(none.endedText).toBe("");
	});

	it("says there are no cards yet, and counts one card in the singular", () => {
		const empty = cardsPage(snapshot([]));
		expect(empty.empty).toBe(true);
		expect(empty.countText).toBe("No cards yet.");
		expect(empty.noneShown).toBe(false);
		expect(cardsPage(snapshot([gomezCard])).countText).toBe("1 card.");
	});

	it("flags a card that isn't four digits, a last day before the first, an owner who is gone, and an overlap", () => {
		const bad = card("b1", "12", "gomez");
		const reversed = card("b2", "5555", "gomez", { from: d("2026-06-01"), to: d("2026-05-01") });
		const stranger = card("b3", "6666", "nobody");
		const a = card("b4", "7777", "gomez", { to: d("2026-06-30") });
		const b = card("b5", "7777", "morticia", { from: d("2026-06-30") });
		const page = cardsPage(snapshot([bad, reversed, stranger, a, b]), { showEnded: true });
		const problems = (id: string) => page.rows.find((r) => r.id === id)?.problems;
		expect(problems("b1")).toEqual(["The card has to be exactly 4 digits, so reconcile ignores this row."]);
		expect(problems("b2")).toEqual(["The last day is before the first day, so reconcile ignores this row."]);
		expect(problems("b3")).toEqual([
			"The owner is not one of the people any more. Pick who the card belongs to.",
		]);
		expect(problems("b4")).toEqual([
			"Its days overlap another row for this card (From Jun 30, 2026, still in use), so reconcile ignores both until one is fixed.",
		]);
		expect(problems("b5")).toEqual([
			"Its days overlap another row for this card (Through Jun 30, 2026), so reconcile ignores both until one is fixed.",
		]);
		expect(page.problemText).toBe("5 need fixing.");
		expect(cardsPage(snapshot([bad])).problemText).toBe("1 needs fixing.");
	});

	it("an ended row with a problem is shown even while ended rows are hidden", () => {
		const reversed = card("b2", "5555", "gomez", { from: d("2026-06-01"), to: d("2026-05-01") });
		expect(cardsPage(snapshot([reversed])).rows.map((r) => r.id)).toEqual(["b2"]);
		expect(cardsPage(snapshot([reversed])).endedText).toBe("");
	});

	it("names the other row's days even when the table is not in list order", () => {
		const first = card("m1", "8888", "gomez", { from: d("2026-01-01"), to: d("2026-03-31") });
		const second = card("m2", "8888", "gomez", { from: d("2026-03-01") });
		const page = cardsPage(snapshot([second, first]));
		expect(page.rows.find((r) => r.id === "m1")?.problems.at(0)).toContain("From Mar 1, 2026, still in use");
		expect(page.rows.find((r) => r.id === "m2")?.problems.at(0)).toContain(
			"Jan 1, 2026 through Mar 31, 2026",
		);
	});

	it("does not call two different cards, or two rows that meet only on no day, overlapping", () => {
		const a = card("n1", "9999", "gomez", { to: d("2026-06-30") });
		const b = card("n2", "9999", "morticia", { from: d("2026-07-01") });
		const c = card("n3", "9998", "morticia");
		expect(cardsPage(snapshot([a, b, c]), { showEnded: true }).problemText).toBe("");
	});
});

describe("cardFormCheck", () => {
	it("turns a good form into the request to send, trimmed, with no empty days", () => {
		const check = cardFormCheck(snapshot(), form({ last4: " 4242 ", notes: "  Debit.  " }));
		expect(check).toEqual({
			ok: true,
			request: { last4: "4242", owner: "gomez", notes: "Debit." },
			warnings: [],
		});
		const dated = cardFormCheck(snapshot(), form({ from: "2026-12-04", to: "2027-03-31" }));
		expect(dated.ok && dated.request).toMatchObject({ from: "2026-12-04", to: "2027-03-31" });
	});

	it("keeps a zero at the start of the digits", () => {
		const check = cardFormCheck(snapshot(), form({ last4: "0042" }));
		expect(check.ok && check.request.last4).toBe("0042");
	});

	it("says what is wrong with the digits", () => {
		const blank = cardFormCheck(snapshot(), form({ last4: "  " }));
		expect(!blank.ok && blank.errors.last4).toBe("Enter the last 4 digits of the card.");
		for (const bad of ["123", "12345", "12a4", "١٢٣٤", "12 34", "-123"]) {
			const check = cardFormCheck(snapshot(), form({ last4: bad }));
			expect(!check.ok && check.errors.last4, bad).toBe(
				"Use exactly 4 digits, 0 to 9. Keep a zero at the start if the card has one.",
			);
		}
	});

	it("needs an owner from the list", () => {
		const none = cardFormCheck(snapshot(), form({ owner: "" }));
		expect(!none.ok && none.errors.owner).toBe("Pick who the card belongs to.");
		const stranger = cardFormCheck(snapshot(), form({ owner: "household" }));
		expect(!stranger.ok && stranger.errors.owner).toBe("Pick one of the people in the list.");
	});

	it("checks the days: real, from 2000 through 2100, the last not before the first", () => {
		const bad = (over: Partial<CardFormInput>) => {
			const check = cardFormCheck(snapshot(), form(over));
			return check.ok ? undefined : check.errors;
		};
		expect(bad({ from: "soon" })?.from).toBe("Pick a real day, or leave it empty for since always.");
		expect(bad({ to: "2026-13-01" })?.to).toBe("Pick a real day, or leave it empty for still in use.");
		expect(bad({ from: "1999-12-31" })?.from).toBe("Pick a day from 2000 through 2100.");
		expect(bad({ to: "2101-01-01" })?.to).toBe("Pick a day from 2000 through 2100.");
		expect(bad({ from: "2000-01-01" })).toBeUndefined();
		expect(bad({ to: "2100-12-31" })).toBeUndefined();
		expect(bad({ from: "2026-05-02", to: "2026-05-01" })?.to).toBe(
			"The last day can't be before the first day.",
		);
		expect(bad({ from: "2026-05-01", to: "2026-05-01" })).toBeUndefined();
	});

	it("limits the notes", () => {
		expect(cardFormCheck(snapshot(), form({ notes: "n".repeat(CARD_MAX_NOTES) })).ok).toBe(true);
		const long = cardFormCheck(snapshot(), form({ notes: "n".repeat(CARD_MAX_NOTES + 1) }));
		expect(!long.ok && long.errors.notes).toBe("Keep the notes to 200 characters or fewer.");
	});

	it("refuses days that overlap another row for the same card, and allows days that meet none", () => {
		const overlap = cardFormCheck(snapshot(), form({ last4: "1313" }));
		expect(!overlap.ok && overlap.errors.last4).toBe(
			"This card already has a row for some of these days (Every day, no first or last day). End that one first, or pick other days here.",
		);
		// The card was replaced: the new row starts the day after the old one ends.
		const old = card("card-9", "4242", "gomez", { to: d("2026-12-10") });
		const snap = snapshot([...snapshot().cards, old]);
		expect(cardFormCheck(snap, form({ from: "2026-12-11" })).ok).toBe(true);
		const touching = cardFormCheck(snap, form({ from: "2026-12-10" }));
		expect(!touching.ok && touching.first).toBe("last4");
		// Editing the row itself never clashes with itself.
		expect(
			cardFormCheck(snap, { ...form({ to: "2026-12-10" }), id: "card-9", basis: cardBasis(old) }).ok,
		).toBe(true);
	});

	it("gives every error in the order of the form and names the first", () => {
		const check = cardFormCheck(
			snapshot(),
			form({ last4: "", owner: "", from: "x", to: "y", notes: "n".repeat(300) }),
		);
		expect(check.ok).toBe(false);
		if (check.ok) return;
		expect(Object.keys(check.errors)).toEqual(["last4", "owner", "from", "to", "notes"]);
		expect(check.first).toBe("last4");
		const second = cardFormCheck(snapshot(), form({ owner: "", to: "y" }));
		expect(!second.ok && second.first).toBe("owner");
		const third = cardFormCheck(snapshot(), form({ to: "y" }));
		expect(!third.ok && third.first).toBe("to");
	});

	it("warns when a row is changed, that entries already placed keep their owner", () => {
		const check = cardFormCheck(snapshot(), {
			...cardFormFor(gomezCard),
			id: "card-1",
			basis: cardBasis(gomezCard),
		});
		expect(check.ok && check.warnings).toEqual([
			"Entries already placed keep the owner they have. Only bank lines read from now on use this change.",
		]);
	});

	it("fills the form from a row", () => {
		expect(cardFormFor(newCard)).toEqual({
			last4: "1031",
			owner: "morticia",
			from: "2026-10-01",
			to: "",
			notes: "",
		});
		expect(cardBlankForm()).toEqual({ last4: "", owner: "", from: "", to: "", notes: "" });
	});
});

describe("cardSaveCheck", () => {
	it("adds a new row", () => {
		const check = cardSaveCheck(snapshot(), { last4: "4242", owner: "gomez", notes: "" });
		expect(check.ok && check.plan).toEqual({
			kind: "create",
			fields: { last4: "4242", owner: "gomez", notes: "" },
		});
		expect(cardPlanWords({ kind: "create", fields: { last4: "4242", owner: "gomez", notes: "" } })).toBe(
			"A new row for this card.",
		);
	});

	it("changes a row where it is, keeping what it was", () => {
		const check = cardSaveCheck(snapshot(), {
			id: "card-3",
			basis: cardBasis(newCard),
			last4: "1031",
			owner: "gomez",
			from: d("2026-10-01"),
			notes: "Moved to Gomez.",
		});
		expect(check.ok && check.plan).toEqual({
			kind: "edit",
			id: "card-3",
			before: { last4: "1031", owner: "morticia", from: "2026-10-01", notes: "" },
			fields: { last4: "1031", owner: "gomez", from: "2026-10-01", notes: "Moved to Gomez." },
		});
		expect(check.ok && cardPlanWords(check.plan)).toBe("The row is changed where it is.");
	});

	it("knows when nothing is different", () => {
		const check = cardSaveCheck(snapshot(), {
			id: "card-1",
			basis: cardBasis(gomezCard),
			last4: "1313",
			owner: "gomez",
			notes: "",
		});
		expect(check).toEqual({ ok: true, plan: { kind: "same", id: "card-1" }, warnings: [] });
		expect(cardPlanWords({ kind: "same", id: "card-1" })).toBe(
			"Nothing is different, so nothing will change.",
		);
	});

	it("says gone for a row that isn't there and stale for one that changed or came with no basis", () => {
		const gone = cardSaveCheck(snapshot(), {
			id: "zz",
			basis: "[]",
			last4: "1313",
			owner: "gomez",
			notes: "",
		});
		expect(gone).toEqual({ ok: false, kind: "gone", message: CARD_GONE_WORDS });
		const stale = cardSaveCheck(snapshot(), {
			id: "card-1",
			basis: "[]",
			last4: "1313",
			owner: "gomez",
			notes: "",
		});
		expect(stale).toEqual({ ok: false, kind: "stale", message: CARD_STALE_WORDS });
		const none = cardSaveCheck(snapshot(), { id: "card-1", last4: "1313", owner: "gomez", notes: "" });
		expect(none).toMatchObject({ ok: false, kind: "stale" });
	});

	it("refuses a bad form with the form's own words", () => {
		const check = cardSaveCheck(snapshot(), { last4: "12", owner: "gomez", notes: "" });
		expect(check).toMatchObject({ ok: false, kind: "refused", first: "last4" });
		const form = cardFormCheck(snapshot(), { ...cardBlankForm(), last4: "12", owner: "gomez" });
		expect(!check.ok && check.kind === "refused" && !form.ok && check.errors).toEqual(
			form.ok ? undefined : form.errors,
		);
	});
});

describe("cardEndCheck", () => {
	const ask = (id: string, on: string | null, record = gomezCard) =>
		cardEndCheck(snapshot(), { id, basis: cardBasis(record), on: on === null ? null : d(on) });

	it("ends a row on a day, keeping what it was, and says when a replacement can start", () => {
		const check = ask("card-1", "2026-12-31");
		expect(check.ok && check.plan).toEqual({
			id: "card-1",
			before: { last4: "1313", owner: "gomez", notes: "" },
			endOn: "2026-12-31",
		});
		expect(check.ok && check.same).toBe(false);
		expect(check.ok && check.warnings).toEqual([
			"A replacement card can start on Jan 1, 2027, the day after.",
		]);
	});

	it("allows the row's first day itself and refuses a day before it or outside 2000 to 2100", () => {
		expect(ask("card-3", "2026-10-01", newCard).ok).toBe(true);
		expect(ask("card-3", "2026-09-30", newCard)).toEqual({
			ok: false,
			kind: "refused",
			message: "It can't end before it starts (Oct 1, 2026).",
		});
		expect(ask("card-1", "1999-12-31")).toEqual({
			ok: false,
			kind: "refused",
			message: "Pick a last day from 2000 through 2100.",
		});
		expect(ask("card-1", "2101-01-01")).toMatchObject({ ok: false, kind: "refused" });
		expect(ask("card-1", "2000-01-01").ok).toBe(true);
		expect(ask("card-1", "2100-12-31").ok).toBe(true);
	});

	it("knows the day it already has", () => {
		const same = ask("card-2", "2026-09-30", oldCard);
		expect(same.ok && same.same).toBe(true);
	});

	it("refuses an end that would leave the days overlapping another row for the card", () => {
		const a = card("a", "7777", "gomez");
		const b = card("b", "7777", "morticia", { from: d("2026-10-01") });
		const snap = snapshot([a, b]);
		const stillOverlaps = cardEndCheck(snap, { id: "a", basis: cardBasis(a), on: d("2026-12-31") });
		expect(stillOverlaps).toEqual({
			ok: false,
			kind: "refused",
			message:
				"Its days would still overlap another row for this card (From Oct 1, 2026, still in use). End or change that one first.",
		});
		// The day before the other row starts leaves them side by side.
		expect(cardEndCheck(snap, { id: "a", basis: cardBasis(a), on: d("2026-09-30") }).ok).toBe(true);
		expect(cardEndCheck(snap, { id: "a", basis: cardBasis(a), on: d("2026-10-01") }).ok).toBe(false);
	});

	it("clears a last day (No end), and refuses it when another row for the card starts inside the days", () => {
		const cleared = ask("card-2", null, oldCard);
		expect(cleared.ok && cleared.plan.endOn).toBeNull();
		expect(cleared.ok && cleared.same).toBe(false);
		expect(cleared.ok && cleared.warnings).toEqual([]);
		const open = ask("card-1", null);
		expect(open.ok && open.same).toBe(true);
		const a = card("a", "7777", "gomez", { to: d("2026-09-30") });
		const b = card("b", "7777", "morticia", { from: d("2026-10-01") });
		const refused = cardEndCheck(snapshot([a, b]), { id: "a", basis: cardBasis(a), on: null });
		expect(refused).toMatchObject({ ok: false, kind: "refused" });
	});

	it("says gone and stale", () => {
		expect(cardEndCheck(snapshot(), { id: "zz", basis: "[]", on: null })).toEqual({
			ok: false,
			kind: "gone",
			message: CARD_GONE_WORDS,
		});
		expect(cardEndCheck(snapshot(), { id: "card-1", basis: "[]", on: d("2026-12-31") })).toEqual({
			ok: false,
			kind: "stale",
			message: CARD_STALE_WORDS,
		});
	});

	it("can fix a row that overlaps by ending it where the other begins", () => {
		const a = card("a", "7777", "gomez");
		const b = card("b", "7777", "morticia", { from: d("2026-10-01") });
		// Both are flagged today; ending a on the day before b starts clears it.
		expect(cardEndCheck(snapshot([a, b]), { id: "a", basis: cardBasis(a), on: d("2026-09-30") }).ok).toBe(
			true,
		);
	});
});

describe("cardRemoveCheck", () => {
	it("keeps what the row was and says what changes", () => {
		const check = cardRemoveCheck(snapshot(), { id: "card-3", basis: cardBasis(newCard) });
		expect(check.ok && check.before).toEqual({
			last4: "1031",
			owner: "morticia",
			from: "2026-10-01",
			notes: "",
		});
		expect(check.ok && check.warnings).toHaveLength(1);
	});

	it("says gone and stale", () => {
		expect(cardRemoveCheck(snapshot(), { id: "zz", basis: "[]" })).toMatchObject({ ok: false, kind: "gone" });
		expect(cardRemoveCheck(snapshot(), { id: "card-3", basis: "[]" })).toEqual({
			ok: false,
			kind: "stale",
			message: CARD_STALE_WORDS,
		});
	});
});

describe("cardLookup", () => {
	const debit = (merchant: string, last4: string) =>
		`Purchase authorized on 12/01 ${merchant} NJ S0000 Card ${last4}`;
	const look = (text: string, day = "", moneyIn = false, snap = snapshot()) =>
		cardLookup(snap, { text, day, moneyIn });

	it("asks for a line, and for a real day", () => {
		expect(look("   ")).toEqual({ kind: "empty", text: "Paste a bank line to see who it belongs to." });
		expect(look("x", "tomorrow")).toEqual({
			kind: "badDay",
			text: "Pick a real day, or leave the day empty for today.",
		});
		expect(look("x", "2026-02-30").kind).toBe("badDay");
	});

	it("finds the owner by the card on the day, and says since when", () => {
		const result = look(debit("HEMLOCK CO", "1031"));
		expect(result).toMatchObject({
			kind: "read",
			cardText: "Card ending 1031",
			last4: "1031",
			ownerLabel: "Morticia",
			owner: "morticia",
			rule: "card",
			ruleText: "Card ending 1031 has belonged to Morticia since Oct 1, 2026.",
			dayText: "Dec 3, 2026",
		});
		const always = look(debit("HEMLOCK CO", "1313"));
		expect(always).toMatchObject({ rule: "card", ruleText: "Card ending 1313 belongs to Gomez." });
	});

	it("reads the card as of the day typed: the old card before it was replaced, the new one after", () => {
		expect(look(debit("HEMLOCK CO", "0666"), "2026-09-30")).toMatchObject({
			owner: "morticia",
			rule: "card",
		});
		expect(look(debit("HEMLOCK CO", "0666"), "2026-10-01")).toMatchObject({
			owner: "household",
			rule: "default",
		});
		expect(look(debit("HEMLOCK CO", "1031"), "2026-09-30")).toMatchObject({
			owner: "household",
			rule: "default",
		});
		expect(look(debit("HEMLOCK CO", "1031"), "2026-10-01")).toMatchObject({
			owner: "morticia",
			rule: "card",
		});
		expect(look(debit("HEMLOCK CO", "1031"), " 2026-10-01 ").kind).toBe("read");
	});

	it("flags a card no row covers on the day: whose is it", () => {
		const result = look(debit("HEMLOCK CO", "7777"));
		expect(result).toMatchObject({ kind: "read", owner: "household", rule: "default" });
		expect(result.kind === "read" && result.ruleText).toBe(
			"No row says whose card ending 7777 is on Dec 3, 2026, so it counts as the household's and reconcile flags it: whose card is this? Add a row for it.",
		);
	});

	it("says a row with a problem is ignored", () => {
		const twin = card("card-8", "1313", "morticia", { from: d("2026-11-01") });
		const result = look(debit("HEMLOCK CO", "1313"), "", false, snapshot([gomezCard, twin]));
		expect(result).toMatchObject({ kind: "read", owner: "household", rule: "default" });
		expect(result.kind === "read" && result.ruleText).toContain("it has a problem, so reconcile ignores it");
	});

	it("reads a line with no card as the household's", () => {
		const result = look("Graveside Grocer online order");
		expect(result).toMatchObject({
			kind: "read",
			cardText: "No card number on the line",
			last4: undefined,
			owner: "household",
			rule: "default",
		});
		expect(result.kind === "read" && result.ruleText).toBe(
			"There is no card number on the line, and no alias or card rule names an owner, so it is the household's.",
		);
	});

	it("a virtual-card line belongs to the virtual-card owner, and a card payment to the household", () => {
		const virtual = look("VCX Moonmart VCARDCO 00000");
		expect(virtual).toMatchObject({ owner: "gomez", ownerLabel: "Gomez", rule: "virtual-card" });
		expect(virtual.kind === "read" && virtual.ruleText).toBe(
			"A virtual-card charge: Gomez is the virtual-card owner (a Settings row).",
		);
		const payment = look("Crypt Card payment thank you");
		expect(payment).toMatchObject({ owner: "household", rule: "card-payment" });
		expect(payment.kind === "read" && payment.ruleText).toBe(
			"A payment to a household credit card, so it is the household's.",
		);
	});

	it("an alias's owner speaks for a line with no registered card, and the card used beats it", () => {
		expect(look(debit("MODEL RAIL EMPORIUM", "1031"))).toMatchObject({ owner: "morticia", rule: "card" });
		const result = look(debit("MODEL RAIL EMPORIUM", "9999"));
		expect(result).toMatchObject({ owner: "gomez", rule: "alias", cardText: "Card ending 9999" });
		expect(result.kind === "read" && result.ruleText).toBe(
			'The alias "Model Rail Emporium" gives it to Gomez.',
		);
		// An alias that gives the line to the household says Household.
		expect(look(debit("RAVENS ROOST", "9999"))).toMatchObject({
			owner: "household",
			ownerLabel: "Household",
			rule: "alias",
		});
	});

	it("two aliases that tie give no alias owner (nothing is guessed)", () => {
		const tied: AliasRow[] = [
			{ match: "moon", merchant: "Moon One", owner: "gomez" },
			{ match: "moon", merchant: "Moon Two", owner: "morticia" },
		];
		const result = look(debit("MOON", "1031"), "", false, { ...snapshot(), aliases: tied });
		expect(result).toMatchObject({ owner: "morticia", rule: "card" });
	});

	it("a money movement has no card owner", () => {
		const result = look("Payroll Nightshade Holdings", "", true);
		expect(result).toMatchObject({ kind: "read", rule: "movement", owner: "household", last4: undefined });
		expect(result.kind === "read" && result.ruleText).toBe("A money movement: allowance.");
		// The same words going out are not that movement, so they read as an ordinary line.
		expect(look("Payroll Nightshade Holdings", "", false)).toMatchObject({ rule: "default" });
	});

	it("an owner who is not listed any more is named as such", () => {
		const result = look(debit("HEMLOCK CO", "1031"), "", false, {
			...snapshot([newCard]),
			people: [{ value: "gomez", label: "Gomez" }],
		});
		expect(result).toMatchObject({ owner: "morticia", ownerLabel: "Someone who isn't listed" });
	});

	it("uses today when no day is typed, and the typed day otherwise", () => {
		expect(look(debit("HEMLOCK CO", "1031"))).toMatchObject({ dayText: "Dec 3, 2026" });
		expect(look(debit("HEMLOCK CO", "1031"), "2027-01-05")).toMatchObject({ dayText: "Jan 5, 2027" });
	});

	it("agrees with the owner reconcile gives the same line on the same day", () => {
		const day = d("2026-12-02");
		const lines = [
			debit("HEMLOCK CO", "1031"),
			debit("HEMLOCK CO", "1313"),
			debit("HEMLOCK CO", "0666"),
			debit("HEMLOCK CO", "7777"),
			debit("MODEL RAIL EMPORIUM", "1031"),
			debit("RAVENS ROOST", "1313"),
			"VCX Moonmart VCARDCO 00000",
			"Crypt Card payment thank you",
			"Graveside Grocer online order",
		];
		const snap = snapshot();
		for (const [i, line] of lines.entries()) {
			const pulled = pullReconcile({
				bankItems: [
					{ id: `b${String(i)}`, amountCents: -1_234, description: line, pending: false, posted: day },
				],
				entries: [],
				aliases: snap.aliases,
				movements: snap.movements,
				words: snap.words,
				accounts: [],
				cards: snap.cards,
				mortgageWords: [],
				paycheckWords: [],
				virtualCardOwner: snap.virtualCardOwner,
				today: d("2026-12-03"),
				windowFrom: d("2026-11-25"),
				rollState: new Map(),
				rollCapDays: 3,
			});
			const looked = cardLookup(snap, { text: line, day: day, moneyIn: false });
			expect(pulled.adds, line).toHaveLength(1);
			expect(looked.kind === "read" && looked.owner, line).toBe(pulled.adds.at(0)?.owner);
		}
	});

	it("never keeps the line: the result holds words, not the pasted text", () => {
		const line = debit("HEMLOCK CO", "1031");
		const result = look(line);
		expect(JSON.stringify(result)).not.toContain("HEMLOCK");
		expect(JSON.stringify(result)).not.toContain("S0000");
	});
});

describe("edges the mutation sweep found", () => {
	const earlier = card("card-6", "0666", "morticia", { to: d("2026-03-31"), notes: "first" });
	const later = card("card-7", "0666", "morticia", {
		from: d("2026-04-01"),
		to: d("2026-06-30"),
		notes: "second",
	});

	it("two ended rows for one card list by first day, whatever order they were read in", () => {
		for (const rows of [
			[later, earlier],
			[earlier, later],
		]) {
			const listed = cardsPage(snapshot(rows), { showEnded: true }).rows;
			expect(listed.map((r) => r.id)).toEqual(["card-6", "card-7"]);
		}
	});

	it("an empty table is the empty state, not 'a filter hides everything'", () => {
		const page = cardsPage(snapshot([]));
		expect(page.empty).toBe(true);
		expect(page.noneShown).toBe(false);
		expect(cardsPage(snapshot(), { filter: "zzzz" })).toMatchObject({ empty: false, noneShown: true });
		// A filter that hides the only row is "none shown" too.
		expect(cardsPage(snapshot([gomezCard]), { filter: "zzzz" })).toMatchObject({
			empty: false,
			noneShown: true,
		});
	});

	it("a change's request carries the row's id and basis exactly when it has them, and reads back as the same form", () => {
		const basis = cardBasis(oldCard);
		const changing = cardFormCheck(
			snapshot(),
			form({ id: "card-2", basis, last4: "0666", to: "2026-09-30" }),
		);
		expect(changing.ok && changing.request).toStrictEqual({
			id: "card-2",
			basis,
			last4: "0666",
			owner: "gomez",
			to: d("2026-09-30"),
			notes: "",
		});
		const adding = cardFormCheck(snapshot(), form({ last4: "7777", from: "2026-11-01" }));
		expect(adding.ok && adding.request).toStrictEqual({
			last4: "7777",
			owner: "gomez",
			from: d("2026-11-01"),
			notes: "",
		});
		if (!changing.ok || !adding.ok) throw new Error("both forms are good");
		expect(cardFormOfRequest(changing.request)).toStrictEqual({
			id: "card-2",
			basis,
			last4: "0666",
			owner: "gomez",
			from: "",
			to: "2026-09-30",
			notes: "",
		});
		expect(cardFormOfRequest(adding.request)).toStrictEqual({
			last4: "7777",
			owner: "gomez",
			from: "2026-11-01",
			to: "",
			notes: "",
		});
	});

	it("a replacement that starts the day after the old row ends is fine; one that starts on its last day overlaps", () => {
		expect(cardFormCheck(snapshot(), form({ last4: "0666", from: "2026-10-01" })).ok).toBe(true);
		const overlap = cardFormCheck(snapshot(), form({ last4: "0666", from: "2026-09-30" }));
		expect(!overlap.ok && Object.keys(overlap.errors)).toEqual(["last4"]);
		expect(!overlap.ok && overlap.errors.last4).toContain("Through Sep 30, 2026");
	});

	it("a row that ends before another begins is fine; one that ends on its first day overlaps", () => {
		expect(cardFormCheck(snapshot(), form({ last4: "1031", to: "2026-09-30" })).ok).toBe(true);
		const overlap = cardFormCheck(snapshot(), form({ last4: "1031", to: "2026-10-01" }));
		expect(!overlap.ok && overlap.errors.last4).toContain("From Oct 1, 2026, still in use");
	});

	it("an overlap is only looked for once the card and both days are good: a bad day or card gets only its own words", () => {
		const badFrom = cardFormCheck(snapshot(), form({ last4: "1313", from: "2026-13-45" }));
		expect(!badFrom.ok && Object.keys(badFrom.errors)).toEqual(["from"]);
		const badTo = cardFormCheck(snapshot(), form({ last4: "1313", to: "soon" }));
		expect(!badTo.ok && Object.keys(badTo.errors)).toEqual(["to"]);
		const badCard = cardFormCheck(snapshot(), form({ last4: "13" }));
		expect(!badCard.ok && Object.keys(badCard.errors)).toEqual(["last4"]);
		expect(!badCard.ok && badCard.errors.last4).toContain("exactly 4 digits");
	});

	it("a save plan keeps the first and last day of the row it changes, before and after", () => {
		const both = card("card-8", "5151", "gomez", { from: d("2026-01-01"), to: d("2026-06-30"), notes: "n" });
		const check = cardSaveCheck(snapshot([both]), {
			id: "card-8",
			basis: cardBasis(both),
			last4: "5151",
			owner: "morticia",
			from: d("2026-01-01"),
			to: d("2026-06-30"),
			notes: "n",
		});
		expect(check.ok && check.plan).toStrictEqual({
			kind: "edit",
			id: "card-8",
			before: { last4: "5151", owner: "gomez", from: d("2026-01-01"), to: d("2026-06-30"), notes: "n" },
			fields: { last4: "5151", owner: "morticia", from: d("2026-01-01"), to: d("2026-06-30"), notes: "n" },
		});
		const open = cardSaveCheck(snapshot([gomezCard]), {
			id: "card-1",
			basis: cardBasis(gomezCard),
			last4: "1313",
			owner: "morticia",
			notes: "",
		});
		expect(open.ok && open.plan).toStrictEqual({
			kind: "edit",
			id: "card-1",
			before: { last4: "1313", owner: "gomez", notes: "" },
			fields: { last4: "1313", owner: "morticia", notes: "" },
		});
	});

	it("ending a later row keeps its first day, so it doesn't run into the earlier row; clearing a last day still sees the later one", () => {
		const first = card("card-9", "7007", "gomez", { to: d("2026-07-31") });
		const second = card("card-10", "7007", "gomez", { from: d("2026-08-01") });
		const ended = cardEndCheck(snapshot([first, second]), {
			id: "card-10",
			basis: cardBasis(second),
			on: d("2026-09-30"),
		});
		expect(ended.ok).toBe(true);
		const cleared = cardEndCheck(snapshot([first, second]), {
			id: "card-9",
			basis: cardBasis(first),
			on: null,
		});
		expect(!cleared.ok && cleared.kind === "refused" && cleared.message).toContain(
			"From Aug 1, 2026, still in use",
		);
		const bounded = card("card-11", "7007", "gomez", { from: d("2026-05-01"), to: d("2026-06-30") });
		const before = card("card-12", "7007", "gomez", { to: d("2026-04-30") });
		const moved = cardEndCheck(snapshot([before, bounded]), {
			id: "card-11",
			basis: cardBasis(bounded),
			on: d("2026-12-31"),
		});
		expect(moved.ok).toBe(true);
	});
});
