import { describe, expect, it } from "vitest";
import {
	accountRowProblems,
	aliasRowProblems,
	isAvatarKey,
	parseTagAliases,
	smsLinkFor,
	withTagAliases,
	mortgageNoteKind,
	readTransferLine,
	savingsTransferCheck,
	transferPotKind,
	HOUSEHOLD,
	matchLine,
	movementRowProblems,
	overlappingMatches,
	cardRowProblems,
	envelopeProblems,
	envelopeSummary,
	moveProblems,
	readNoteTags,
	resolveOwner,
	resolveSplit,
	scheduleProblems,
	dateInZone,
	mortgagePaydayShifts,
	mortgagePot,
	parseIsoDate,
	scheduledDates,
} from "@home-budget/core";
import {
	accounts,
	aliases,
	bankLineWords,
	checkingTransferLines,
	savingsAccountLines,
	movementRows,
	cards,
	demoToday,
	entries,
	envelopes,
	mortgageEntries,
	moves,
	ownerSettings,
	people,
	recurring,
	settings,
	tagVocabulary,
} from "../src/index.ts";

const wholeCents = (n: number): boolean => Number.isSafeInteger(n);

describe("the Addams household is valid by the core rules", () => {
	it("has one admin and one member", () => {
		expect(people.filter((p) => p.role === "admin").map((p) => p.id)).toEqual(["gomez"]);
		expect(people.filter((p) => p.role === "member").map((p) => p.id)).toEqual(["morticia"]);
	});

	it("uses a real time zone", () => {
		expect(() => dateInZone(new Date("2026-12-03T12:00:00Z"), settings.timeZone)).not.toThrow();
	});

	it("has no Cards registry, envelope, schedule or move problems", () => {
		expect(cardRowProblems(cards).size).toBe(0);
		expect(envelopeProblems(envelopes).size).toBe(0);
		for (const item of recurring) expect(scheduleProblems(item.schedule)).toEqual([]);
		for (const move of moves) expect(moveProblems(move, envelopes)).toEqual([]);
	});

	it("keeps every amount in whole cents", () => {
		const amounts = [
			...Object.values(settings).filter((v) => typeof v === "number"),
			...recurring.map((r) => r.amountCents),
			...entries.flatMap((e) => [e.amountCents, ...e.parts.map((p) => p.cents)]),
			...moves.map((m) => m.cents),
			...mortgageEntries.map((m) => m.amountCents),
		];
		expect(amounts.every(wholeCents)).toBe(true);
	});

	it("has entries whose parts add up, and whose note tags agree with their parts", () => {
		for (const entry of entries) {
			if (entry.parts.length === 0) continue;
			expect(resolveSplit(entry.amountCents, entry.parts)).toEqual({ parts: entry.parts });
			const tags = readNoteTags(entry.note, entry.amountCents, tagVocabulary);
			expect(tags.splitProblems).toEqual([]);
			if (entry.note.includes("#")) expect(tags.envelopeParts).toEqual(entry.parts);
			else expect(tags.envelopeParts).toBeUndefined();
		}
	});

	it("has people, cards and owners that the owner rules know", () => {
		const ids = new Set([...people.map((p) => p.id), HOUSEHOLD]);
		for (const card of cards) expect(ids.has(card.owner)).toBe(true);
		for (const entry of entries) expect(ids.has(entry.owner)).toBe(true);
		const line = (last4: string) => ({ bankLine: { virtualCard: false, cardPayment: false, last4 } });
		expect(resolveOwner(line("1031"), demoToday, cards, ownerSettings).owner).toBe("morticia");
		expect(resolveOwner(line("0666"), parseIsoDate("2026-09-30"), cards, ownerSettings).owner).toBe(
			"morticia",
		);
		expect(resolveOwner(line("0666"), parseIsoDate("2026-10-01"), cards, ownerSettings).reason).toEqual({
			rule: "default",
			unknownCard: "0666",
		});
		expect(resolveOwner(line("1031"), parseIsoDate("2026-10-01"), cards, ownerSettings).owner).toBe(
			"morticia",
		);
	});

	it("puts the mortgage set-asides and the dividends on scheduled mortgage paydays", () => {
		const paycheck = recurring.find((r) => r.paycheck === "mortgage paycheck");
		if (!paycheck) throw new Error("no mortgage paycheck");
		const occurrences = scheduledDates(
			paycheck.schedule,
			parseIsoDate("2026-12-01"),
			parseIsoDate("2026-12-31"),
		);
		const paydays = occurrences.map((o) => o.actual);
		expect(paydays).toEqual(["2026-12-04", "2026-12-18", "2026-12-31"]);
		// The 2027-01-01 holiday payday shifts into December, and its set-aside counts toward January.
		expect(mortgagePaydayShifts(occurrences)).toEqual(new Map([["2026-12-31", "2027-01-01"]]));
		expect(mortgagePot(mortgageEntries, parseIsoDate("2026-12-31"), mortgagePaydayShifts(occurrences))).toBe(
			145_000,
		);
		for (const m of mortgageEntries.filter((e) => e.kind === "set-aside")) expect(paydays).toContain(m.date);
		const dividends = entries.find((e) => e.note === paycheck.name);
		expect(dividends && paydays.includes(dividends.date)).toBe(true);
	});

	it("has Aliases and Money movements tables with no problems or overlaps, matching its own entries", () => {
		const ids = [...people.map((p) => p.id), HOUSEHOLD];
		expect(
			aliasRowProblems(
				aliases,
				envelopes.map((e) => e.id),
				ids,
			).size,
		).toBe(0);
		expect(
			movementRowProblems(
				movementRows,
				people.map((p) => p.id),
			).size,
		).toBe(0);
		expect(overlappingMatches(aliases, movementRows)).toEqual([]);
		const line = "Purchase authorized on 12/01 Graveside Grocer Gloomsville NJ S100000001 Card 1313";
		expect(matchLine(line, -8_740, aliases, movementRows, bankLineWords)).toMatchObject({
			merchant: "Graveside Grocer",
			last4: "1313",
		});
		expect(matchLine("Coffin Cash sent", -1_000, aliases, movementRows, bankLineWords)).toMatchObject({
			kind: "movement",
			movement: "allowance",
		});
	});

	it("has an Accounts list whose transfer lines read right and agree with the pot", () => {
		expect(accountRowProblems(accounts).size).toBe(0);
		for (const a of accounts) expect(cards.map((c) => c.last4)).not.toContain(a.last4);
		const read = checkingTransferLines.map((line) => ({
			line,
			result: readTransferLine(line.text, line.amountCents, accounts, bankLineWords, settings.mortgageWords),
		}));
		expect(read.map(({ result }) => (result?.kind === "movement" ? result.movement : result?.kind))).toEqual([
			"savings out",
			"set-aside",
			"savings in",
			"hobby transfer",
			"mortgage borrow",
			"trust return",
		]);
		for (const { line, result } of read) {
			const kind = transferPotKind(result);
			if (kind)
				expect(mortgageEntries).toContainEqual({ date: line.date, amountCents: line.amountCents, kind });
		}
		const toSavings = read.filter(({ result }) => result?.account.role === "savings").map(({ line }) => line);
		const check = savingsTransferCheck(toSavings, savingsAccountLines);
		expect(check.confirmed).toBe(1);
		expect(check.unconfirmed.map((l) => l.date)).toEqual(["2026-12-09"]);
		expect(mortgageNoteKind("Mortgage", -72_500, movementRows, settings.mortgageWords)).toBe("set-aside");
	});

	it("opens the demo week with sensible envelope numbers", () => {
		const groceries = envelopes.find((e) => e.id === "groceries");
		if (!groceries) throw new Error("no groceries envelope");
		expect(envelopeSummary(groceries, demoToday, demoToday, entries, moves, envelopes)).toMatchObject({
			budget: 22_500,
			spent: 11_740,
			moved: 2_000,
			left: 12_760,
			over: false,
		});
	});

	it("gives the two logins a built-in avatar each (different ones), and the kids none", () => {
		const keys = people.filter((p) => p.role !== "kid").map((p) => p.avatar);
		expect(keys.every((key) => isAvatarKey(key))).toBe(true);
		expect(new Set(keys).size).toBe(2);
		expect(people.filter((p) => p.role === "kid").map((p) => p.avatar)).toEqual([undefined, undefined]);
	});

	it("has a made-up 555 phone number for the admin that makes a text link", () => {
		expect(settings.adminPhone).toMatch(/^\+1555\d{7}$/);
		expect(smsLinkFor(settings.adminPhone)).toBe(`sms:${settings.adminPhone}?&body=`);
	});

	it("has tag spellings that read cleanly and reach the vocabulary", () => {
		const parsed = parseTagAliases(JSON.stringify(settings.tagAliases));
		expect(parsed.problems).toEqual([]);
		const own = {
			envelopes: envelopes.map((e) => ({ tag: e.tag, envelopeId: e.id })),
			owners: tagVocabulary.owners,
		};
		const { vocabulary, problems } = withTagAliases(own, settings.tagAliases);
		expect(problems).toEqual([]);
		expect(vocabulary).toEqual(tagVocabulary);
		expect(readNoteTags("Corner shop #grocery", -2_000, tagVocabulary).envelopeParts).toEqual([
			{ envelopeId: "groceries", cents: 2_000 },
		]);
	});
});
