/**
 * The import plan: everything a download holds, turned into the rows the app stores, with nothing left unaccounted
 * for. Pure: the workbook and what the household already has come in as arguments; the script writes the rows.
 * Row ids are not made here (the script gives each run its own), so rows point at each other by position.
 */

import { addDays, dateInZone, parseIsoDate, type IsoDate, type Weekday } from "../dates.ts";
import {
	aliasRowProblems,
	matchWords,
	movementRowProblems,
	type AliasRow,
	type BankLineWords,
	type MovementKind,
	type MovementRow,
} from "../matching.ts";
import { formatMoney } from "../format.ts";
import type { BankItem } from "../reconcile.ts";
import { BANK_FILE_TAB, bankFileEntries, type BankFileSummary } from "./history.ts";
import { accountRowProblems, type AccountRow } from "../accounts.ts";
import { cardRowProblems } from "../owners.ts";
import { resolveMerchant, type Resolution } from "../merchants.ts";
import { resolveOwner } from "../owners.ts";
import { scheduledDates, type Schedule } from "../schedule.ts";
import {
	noteTags,
	readNoteTags,
	stripNoteTags,
	withTagAliases,
	type NoteTags,
	type TagAliases,
	type TagVocabulary,
} from "../tags.ts";
import {
	isMonthTab,
	looksLikeMonthTab,
	monthDay,
	monthLabel,
	monthOfTabName,
	readMonthTab,
	type FillKind,
	type MonthTab,
} from "./grid.ts";
import {
	HOUSEHOLD_OWNER,
	ownerFor,
	parseAccounts,
	parseAliases,
	parseCards,
	parseEnvelopes,
	parseRecurring,
	parseSettings,
	type AccountImport,
	type AliasImport,
	type CardImport,
	type MoveImport,
	type Outcome,
	type OwnerNames,
	type PersonRef,
	type RecurringImport,
} from "./tables.ts";
import { columnLetters, isBlank, sheetExtent, type Sheet, type Workbook } from "./workbook.ts";

export type Role = "admin" | "member";

/** What the household file (kept outside the repo) says about things the download can't. */
export interface HouseholdFacts {
	readonly timeZone?: string;
	readonly people: readonly (PersonRef & { readonly role?: Role })[];
	readonly ownerNames?: OwnerNames;
	readonly virtualCardOwner?: string;
	readonly familyLoanOwedCents?: number;
	readonly mortgageWords?: readonly string[];
	readonly paycheckWords?: readonly string[];
	readonly bankLineWords?: BankLineWords;
	readonly moneyMovements?: readonly (MovementRow & { readonly match: string })[];
	readonly checkingLast4?: string;
	readonly tagAliases?: TagAliases;
}

/** What the local database already has (read by the script). */
export interface ExistingFacts {
	readonly people: readonly (PersonRef & { readonly role?: Role })[];
	readonly envelopes: readonly { readonly id: string; readonly tag: string; readonly name: string }[];
}

export interface PlanInput {
	readonly workbook: Workbook;
	readonly household: HouseholdFacts;
	readonly existing: ExistingFacts;
	/** The day the download was taken; default: the day the file says it was saved. */
	readonly asOf?: IsoDate;
	/** The months the download should have a tab for (`YYYY-MM`, first and last); default: first to last tab found. */
	readonly expectedMonths?: { readonly from: string; readonly to: string };
	/** The first month to load (`YYYY-MM`). Month tabs before it are left out (the one before only gives the opening balance). */
	readonly startMonth?: string;
	/** Instead of `startMonth`: load this many months, ending with the month of the download's day. */
	readonly recentMonths?: number;
	/** The bank file's lines: they fill the months before the start month and any gap since (see `history.ts`). */
	readonly bankLines?: readonly BankItem[];
}

export type EntryStatusName = "planned" | "charged" | "pending" | "posted";

export interface PlanEntry {
	/** Position in the plan (the first entry is 0). */
	readonly seq: number;
	readonly tab: string;
	readonly address: string;
	readonly row: number;
	readonly date: IsoDate;
	readonly cents: number;
	readonly note: string;
	readonly status: EntryStatusName;
	readonly source: "typed" | "bank";
	readonly confirmed: boolean;
	readonly owner: string;
	readonly merchant?: string;
	readonly movementKind?: MovementKind;
	readonly parts: readonly { readonly envelopeId: string; readonly cents: number }[];
	/** Index into `recurring` and the day the schedule said. */
	readonly recurringSeq?: number;
	readonly scheduledDate?: IsoDate;
	/** The look the Sheet gave the cell. */
	readonly marks: { readonly fill: FillKind; readonly underline: boolean; readonly italic: boolean };
	readonly tags: NoteTags;
	readonly resolution: Resolution;
}

/** A cell that is an envelope placeholder: in the Sheet's balances, not an entry in the app. */
export interface PlaceholderCell {
	readonly tab: string;
	readonly address: string;
	readonly date: IsoDate;
	readonly cents: number;
	readonly name: string;
}

export interface PlanSetting {
	readonly key: string;
	readonly value: string;
	readonly label: string;
	readonly from: IsoDate;
	readonly notes: string;
	readonly source: "sheet" | "household file";
}

export interface PlanWeeklyAmount {
	/** The Sheet's setting key (`envelope_groceries`). */
	readonly sheetKey: string;
	readonly from: IsoDate;
	readonly cents: number;
}

export interface PlanEnvelope {
	readonly sheetKey: string;
	readonly tag: string;
	readonly name: string;
	/** Id of an envelope the household already has, or undefined when the import creates it. */
	readonly existingId?: string;
}

export interface PlanAccount {
	readonly role: "checking" | "savings" | "trust";
	readonly last4: string;
	readonly name: string;
	readonly balanceCents?: number;
	readonly availableCents?: number;
	readonly asOf?: string;
	readonly words: readonly string[];
}

export interface PlanMove {
	readonly row: number;
	readonly week: IsoDate;
	readonly fromKey: string;
	readonly toKey: string;
	readonly cents: number;
	readonly by: string;
	readonly madeOn: IsoDate;
}

/** How many rows a tab has in the file and where each ended up. */
export interface TabCount {
	readonly tab: string;
	readonly kind: string;
	/** Rows (or amount cells) the file has. */
	readonly inFile: number;
	readonly loaded: number;
	readonly rejected: number;
	readonly skipped: number;
}

export interface ImportPlan {
	readonly asOf: IsoDate;
	readonly asOfSource: string;
	readonly peopleToAdd: readonly (PersonRef & { readonly role?: Role })[];
	readonly people: readonly PersonRef[];
	readonly envelopes: readonly PlanEnvelope[];
	readonly weeklyAmounts: readonly PlanWeeklyAmount[];
	readonly settings: readonly PlanSetting[];
	readonly aliases: readonly AliasImport[];
	/** The same aliases as the matching rules read them (envelope ids as the plan names them). */
	readonly aliasRows: readonly AliasRow[];
	readonly movements: readonly (MovementRow & { readonly match: string })[];
	readonly cards: readonly CardImport[];
	readonly accounts: readonly PlanAccount[];
	readonly recurring: readonly RecurringImport[];
	readonly entries: readonly PlanEntry[];
	readonly moves: readonly PlanMove[];
	readonly placeholders: readonly PlaceholderCell[];
	readonly rejected: readonly Outcome[];
	readonly skipped: readonly Outcome[];
	readonly tabs: readonly TabCount[];
	readonly monthTabs: readonly MonthTab[];
	/** Month tabs that couldn't be read, with why. */
	readonly unreadableTabs: readonly { readonly tab: string; readonly reason: string }[];
	/** Things worth saying that aren't a row: a tab that couldn't be read, a setting forced to dry-run, … */
	readonly notices: readonly string[];
	/** Settings the app needs that neither the download nor the household file gave. */
	readonly missingSettings: readonly string[];
	/** List tabs (or tables on them) that are missing, in words: nothing from them was read, so the check fails. */
	readonly listProblems: readonly string[];
	/** Months with no tab between the first and last month tab (or in the expected months), as "March 2026". */
	readonly missingMonths: readonly string[];
	/** Where the missing months were looked for, in words ("between the first month tab (…) and the last (…)"). */
	readonly monthRangeNote: string;
	/** Entries' amounts seen under each look, for the review list. */
	readonly otherFills: ReadonlyMap<string, number>;
	readonly tagAliasProblems: readonly string[];
	/** What was left out before the start month and what the bank file added. */
	readonly history: PlanHistory;
	/** Amount cells whose note slot held a comment thread: left out of the entry's note (addresses only, never the text). */
	readonly threadCells: readonly { readonly tab: string; readonly address: string }[];
}

export interface PlanHistory {
	/** The first month loaded (`YYYY-MM`), when the import was trimmed to recent months. */
	readonly startMonth?: string;
	/** Month tabs left out because they come before the start month. */
	readonly leftOutTabs: readonly string[];
	/** The balance the start month opens with: the day before it, and where the number came from. */
	readonly opening?: { readonly date: IsoDate; readonly cents: number; readonly source: string };
	readonly bankFile?: BankFileSummary;
}

const EMPTY_WORDS: BankLineWords = {
	virtualCard: { start: "", marker: "" },
	debitLeads: [],
	cardWord: "",
	placeCodes: [],
	transferWords: [],
};

/** The words the bank-line matching reads (empty when the household file has none). */
export const bankWordsOf = (h: HouseholdFacts): BankLineWords => h.bankLineWords ?? EMPTY_WORDS;

const WEEKDAYS: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];

const STANDARD_ENVELOPE_KEYS = ["envelope_groceries", "envelope_shopping", "envelope_eating_out"] as const;

const titleCase = (s: string): string => s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const tagOfKey = (key: string): string => key.replace(/^envelope_/, "").replace(/_/g, "");

/** The settings every household needs before the pages open (the Worker throws without them). */
export const REQUIRED_SETTINGS = [
	"time_zone",
	"cushion",
	"escrow",
	"family_loan_owed",
	"mortgage_words",
	"paycheck_words",
	"virtual_card_owner",
	"reconcile_mode",
	"roll_cap_days",
	"bank_virtual_card_start",
	"bank_virtual_card_marker",
	"bank_debit_leads",
	"bank_card_word",
	"bank_place_codes",
	"bank_transfer_words",
] as const;

const findSheet = (wb: Workbook, name: string): Sheet | undefined =>
	wb.sheets.find((s) => s.name.trim().toLowerCase() === name.toLowerCase());

const count = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** Builds the plan. Never throws on bad data in the file: a problem becomes a rejected row or a notice. */
export function buildImportPlan(input: PlanInput): ImportPlan {
	const { workbook, household, existing } = input;
	const d1904 = workbook.dates1904 === true;
	const notices: string[] = [];
	if (workbook.formulasWithoutValues !== undefined && workbook.formulasWithoutValues > 0)
		notices.push(
			`The file has formulas without saved values (${count(workbook.formulasWithoutValues, "cell", "cells")}): open and re-save it, or the balances can't be read.`,
		);
	const listProblems: string[] = [];
	const rejected: Outcome[] = [];
	const skipped: Outcome[] = [];
	const tabs: TabCount[] = [];
	if (workbook.cellsWithoutAddress !== undefined && workbook.cellsWithoutAddress > 0) {
		const n = workbook.cellsWithoutAddress;
		notices.push(
			`The file has ${count(n, "cell", "cells")} with no usable address, so the reader couldn't place them: open and re-save it.`,
		);
		listProblems.push(
			`The file has ${count(n, "cell", "cells")} with no usable address, so nothing from them was read.`,
		);
	}

	// People: the household file's, then those the database already has.
	const peopleToAdd = household.people.filter(
		(p) => !existing.people.some((e) => e.id === p.id || e.tag === p.tag),
	);
	const people: PersonRef[] = [...existing.people, ...peopleToAdd];
	const names = household.ownerNames ?? {};

	/** A list tab the check needs: missing, or there but with no table found in it, is a failure (nothing was read). */
	const listTabProblem = (
		name: string,
		sheet: Sheet | undefined,
		parsed: { missing?: string } | undefined,
	): void => {
		if (sheet === undefined)
			listProblems.push(`There is no ${name} tab in the file, so none of its rows were read.`);
		else if (parsed?.missing !== undefined)
			listProblems.push(`${name}: ${parsed.missing}, so none of its rows were read.`);
	};

	// Settings first: they name the envelopes and the accounts' last 4s.
	const settingsSheet = findSheet(workbook, "Settings");
	const settingsParsed = settingsSheet ? parseSettings(settingsSheet, d1904) : undefined;
	if (!settingsSheet) notices.push("There is no Settings tab in the file.");
	else if (settingsParsed?.missing) notices.push(`Settings: ${settingsParsed.missing}.`);
	listTabProblem("Settings", settingsSheet, settingsParsed);
	const sheetSettings = settingsParsed?.rows ?? [];
	const envelopeKeys = [
		...new Set([
			...STANDARD_ENVELOPE_KEYS,
			...sheetSettings.filter((s) => s.goes === "weekly").map((s) => s.sheetKey),
		]),
	];

	const planSettings: PlanSetting[] = [];
	const weeklyAmounts: PlanWeeklyAmount[] = [];
	const lastFours = new Map<string, string>();
	for (const s of sheetSettings) {
		if (s.goes === "weekly")
			weeklyAmounts.push({ sheetKey: s.sheetKey, from: s.from, cents: Number(s.value) });
		else if (s.goes === "account") lastFours.set(s.sheetKey, s.value);
		else if (s.goes === "mode") {
			planSettings.push({
				key: s.key,
				value: "dry-run",
				label: s.label,
				from: s.from,
				notes: "the import never switches the app on",
				source: "sheet",
			});
			if (s.value !== "dry-run")
				notices.push(
					`The Sheet's reconcile mode is ${s.value}; the app starts in dry-run (the import never goes live).`,
				);
		} else
			planSettings.push({
				key: s.key,
				value: s.value,
				label: s.label,
				from: s.from,
				notes: s.notes,
				source: "sheet",
			});
	}

	// Envelopes the household has: by tag.
	const envelopes: PlanEnvelope[] = envelopeKeys.map((key) => {
		const label =
			sheetSettings.find((s) => s.sheetKey === key && s.label !== "")?.label ??
			titleCase(key.replace(/^envelope_/, ""));
		const tag = tagOfKey(key);
		const found = existing.envelopes.find((e) => e.tag === tag);
		return { sheetKey: key, tag, name: found?.name ?? label, ...(found ? { existingId: found.id } : {}) };
	});
	const keyToTag = new Map(envelopes.map((e) => [e.sheetKey, e.tag]));
	const tagToId = (tag: string): string => envelopes.find((e) => e.tag === tag)?.existingId ?? `new:${tag}`;
	const keyToId = (key: string): string | undefined => {
		const tag = keyToTag.get(key);
		return tag === undefined ? undefined : tagToId(tag);
	};

	// Aliases.
	const aliasSheet = findSheet(workbook, "Aliases");
	const aliasParsed = aliasSheet ? parseAliases(aliasSheet, people, names, envelopeKeys) : undefined;
	if (!aliasSheet) notices.push("There is no Aliases tab in the file.");
	else if (aliasParsed?.missing) notices.push(`Aliases: ${aliasParsed.missing}.`);
	listTabProblem("Aliases", aliasSheet, aliasParsed);
	const aliasRows = aliasParsed?.rows ?? [];
	const aliasCore: AliasRow[] = aliasRows.map((a) => {
		const id = a.envelopeKey === undefined || a.envelopeKey === "none" ? undefined : keyToId(a.envelopeKey);
		return {
			match: a.match,
			merchant: a.merchant,
			...(id === undefined ? {} : { envelopeId: id }),
			...(a.owner === undefined ? {} : { owner: a.owner }),
		};
	});
	const aliasProblems = aliasRowProblems(
		aliasCore,
		envelopes.map((e) => tagToId(e.tag)),
		[...people.map((p) => p.id), HOUSEHOLD_OWNER],
	);
	const aliasOk: AliasImport[] = [];
	const aliasCoreOk: AliasRow[] = [];
	const aliasRejected: Outcome[] = [...(aliasParsed?.rejected ?? [])];
	aliasRows.forEach((a, i) => {
		const p = aliasProblems.get(i);
		const core = aliasCore.at(i);
		if (p !== undefined || core === undefined)
			aliasRejected.push({
				tab: aliasSheet?.name ?? "Aliases",
				row: a.row,
				label: a.match,
				reason: (p ?? []).join("; "),
			});
		else {
			aliasOk.push(a);
			aliasCoreOk.push(core);
		}
	});

	// Money movements from the household file.
	const movementSpecs = household.moneyMovements ?? [];
	const movementProblems = movementRowProblems(
		movementSpecs,
		people.map((p) => p.id),
	);
	const movements: (MovementRow & { match: string })[] = [];
	movementSpecs.forEach((m, i) => {
		const p = movementProblems.get(i);
		if (p) rejected.push({ tab: "household file", row: i + 1, label: m.match, reason: p.join("; ") });
		else movements.push(m);
	});

	// Cards.
	const cardsSheet = findSheet(workbook, "Cards");
	const cardsParsed = cardsSheet ? parseCards(cardsSheet, people, names, d1904) : undefined;
	if (cardsParsed?.missing) notices.push(`Cards: ${cardsParsed.missing}.`);
	listTabProblem("Cards", cardsSheet, cardsParsed);
	const cardProblems = cardRowProblems(
		(cardsParsed?.rows ?? []).map((c) => ({
			last4: c.last4,
			owner: c.owner,
			...(c.from ? { from: c.from } : {}),
			...(c.to ? { to: c.to } : {}),
		})),
	);
	const cardsOk: CardImport[] = [];
	const cardRejected: Outcome[] = [...(cardsParsed?.rejected ?? [])];
	(cardsParsed?.rows ?? []).forEach((c, i) => {
		const p = cardProblems.get(i);
		if (p)
			cardRejected.push({
				tab: cardsSheet?.name ?? "Cards",
				row: c.row,
				label: `card row ${String(c.row)}`,
				reason: p.join("; "),
			});
		else cardsOk.push(c);
	});

	// Recurring.
	const recurringSheet = findSheet(workbook, "Recurring");
	const recurringParsed = recurringSheet ? parseRecurring(recurringSheet, d1904) : undefined;
	if (!recurringSheet) notices.push("There is no Recurring tab in the file.");
	else if (recurringParsed?.missing) notices.push(`Recurring: ${recurringParsed.missing}.`);
	listTabProblem("Recurring", recurringSheet, recurringParsed);
	const recurring = recurringParsed?.rows ?? [];

	// Accounts.
	const accountsSheet = findSheet(workbook, "Accounts");
	const accountsParsed = accountsSheet ? parseAccounts(accountsSheet, d1904, household.timeZone) : undefined;
	if (accountsParsed?.missing) notices.push(`Accounts: ${accountsParsed.missing}.`);
	listTabProblem("Accounts", accountsSheet, accountsParsed);
	if (household.timeZone === undefined && accountsParsed?.rows.some((a) => a.asOf !== undefined))
		notices.push(
			'No time zone in the household file: an account\'s "as of" is read as UTC (a day with no time of day as noon).',
		);
	const accountRejected: Outcome[] = [...(accountsParsed?.rejected ?? [])];
	const accountsOk: PlanAccount[] = [];
	for (const a of accountsParsed?.rows ?? []) {
		const last4 = a.role === "checking" ? household.checkingLast4 : lastFours.get(`${a.role}_last4`);
		if (last4 === undefined) {
			accountRejected.push({
				tab: accountsSheet?.name ?? "Accounts",
				row: a.row,
				label: a.role,
				reason:
					a.role === "checking"
						? "the checking account's last 4 digits aren't in the household file"
						: `the ${a.role} account's last 4 digits aren't in the Settings tab`,
			});
			continue;
		}
		accountsOk.push(toPlanAccount(a, last4));
	}
	const acctRows: AccountRow[] = accountsOk.map((a) => ({
		role: a.role,
		last4: a.last4,
		bankAccountId: `import-${a.role}`,
	}));
	const acctProblems = accountRowProblems(acctRows);
	const accountsFinal = accountsOk.filter((a, i) => {
		const p = acctProblems.get(i);
		if (p)
			accountRejected.push({
				tab: accountsSheet?.name ?? "Accounts",
				row: 0,
				label: a.role,
				reason: p.join("; "),
			});
		return !p;
	});

	// Envelope moves.
	const envSheet = findSheet(workbook, "Envelopes");
	const envParsed = envSheet ? parseEnvelopes(envSheet, d1904) : undefined;
	if (envParsed?.missing.length) notices.push(`Envelopes: not found: ${envParsed.missing.join(", ")}.`);
	if (envSheet === undefined)
		listProblems.push("There is no Envelopes tab in the file, so none of its rows were read.");
	else if (envParsed?.missing.length)
		listProblems.push(
			`Envelopes: not found: ${envParsed.missing.join(", ")}, so none of those rows were read.`,
		);
	const nameToKey = new Map<string, string>();
	for (const e of envelopes) {
		nameToKey.set(e.name.toLowerCase(), e.sheetKey);
		nameToKey.set(e.tag, e.sheetKey);
		nameToKey.set(e.sheetKey, e.sheetKey);
	}
	for (const s of sheetSettings)
		if (s.goes === "weekly" && s.label !== "") nameToKey.set(s.label.toLowerCase(), s.sheetKey);
	const moves: PlanMove[] = [];
	const moveRejected: Outcome[] = [...(envParsed?.moves.rejected ?? [])];
	for (const m of envParsed?.moves.rows ?? []) {
		const problem = moveProblem(m, nameToKey, people, names);
		if (typeof problem === "string")
			moveRejected.push({
				tab: envSheet?.name ?? "Envelopes",
				row: m.row,
				label: `move row ${String(m.row)}`,
				reason: problem,
			});
		else
			moves.push({
				row: m.row,
				week: m.week,
				fromKey: problem.fromKey,
				toKey: problem.toKey,
				cents: m.cents,
				by: problem.by,
				madeOn: m.madeOn,
			});
	}
	if (envParsed) {
		for (const t of envParsed.totals.rows) {
			const key = nameToKey.get(t.name.toLowerCase());
			const set = key === undefined ? undefined : latestWeekly(weeklyAmounts, key);
			if (t.weeklyCents !== undefined && set !== undefined && t.weeklyCents !== set) {
				notices.push(
					`Envelopes table: "${t.name}" says a weekly amount of ${String(t.weeklyCents)} cents but Settings says ${String(set)}.`,
				);
			}
		}
	}

	// Month tabs.
	const unreadableTabs: { tab: string; reason: string }[] = [];
	const rejectTab = (sheet: Sheet, why: string): void => {
		unreadableTabs.push({ tab: sheet.name, reason: why });
		const rows = sheetExtent(sheet).rows;
		rejected.push({
			tab: sheet.name,
			row: 0,
			label: sheet.name,
			reason: `${why} (${count(rows, "row", "rows")} in the tab not loaded)`,
		});
		tabs.push({
			tab: sheet.name,
			kind: "month",
			inFile: Math.max(rows, 1),
			loaded: 0,
			rejected: Math.max(rows, 1),
			skipped: 0,
		});
	};
	// Read every month tab, then decide which ones to load (the start month on).
	interface Candidate {
		readonly sheet: Sheet;
		readonly key: number;
		readonly read: ReturnType<typeof readMonthTab>;
	}
	const candidates: Candidate[] = [];
	for (const sheet of workbook.sheets) {
		const month = monthOfTabName(sheet.name);
		if (month === undefined) {
			if (looksLikeMonthTab(sheet.name))
				rejectTab(
					sheet,
					'the name looks like a month tab but isn\'t written "Month YYYY" (like "March 2026"), so its entries were not loaded: rename the tab and download again',
				);
			continue;
		}
		candidates.push({ sheet, key: month.year * 12 + month.monthIndex, read: readMonthTab(sheet) });
	}

	// The day the download was taken.
	let asOf: IsoDate | undefined = input.asOf;
	let asOfSource = "given";
	if (asOf === undefined && workbook.savedAt !== undefined) {
		const when = new Date(workbook.savedAt);
		if (!Number.isNaN(when.getTime())) {
			asOf = dateInZone(when, household.timeZone ?? "UTC");
			asOfSource = `the day the file was saved${household.timeZone ? "" : " (UTC: no time zone in the household file)"}`;
		}
	}
	if (asOf === undefined) {
		const readTabs = candidates.flatMap((c) => (isMonthTab(c.read) ? [c.read] : []));
		const cleared = readTabs
			.flatMap((t) => t.cells.filter((c) => c.fill === "dark" || c.fill === "yellow").map((c) => c.date))
			.sort();
		const first = readTabs.at(0);
		asOf = cleared.at(-1) ?? (first ? monthDay(first.year, first.monthIndex, 1) : parseIsoDate("2000-01-01"));
		asOfSource = "the last cleared cell (the file has no saved date)";
	}
	const today: IsoDate = asOf;

	// The start month: given, or the last few months up to the download's day, or none (everything).
	const givenStart = input.startMonth === undefined ? undefined : monthKeyOf(input.startMonth);
	const recent = input.recentMonths;
	const startKey =
		givenStart ??
		(recent !== undefined && recent >= 1
			? Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1 - (recent - 1)
			: undefined);
	if (input.startMonth !== undefined && givenStart === undefined)
		notices.push(
			`The start month "${input.startMonth}" isn't written YYYY-MM, so every month tab was loaded.`,
		);

	const monthSeen = new Map<number, string>();
	const monthTabs: MonthTab[] = [];
	const leftOut: Sheet[] = [];
	let priorTab: MonthTab | undefined;
	for (const c of candidates) {
		if (startKey !== undefined && c.key < startKey) {
			// Not loaded, not checked: the bank file covers these months. The tab just before the start month still
			// gives the opening balance.
			leftOut.push(c.sheet);
			if (isMonthTab(c.read) && (priorTab === undefined || c.key > priorTab.year * 12 + priorTab.monthIndex))
				priorTab = c.read;
			continue;
		}
		const twin = monthSeen.get(c.key);
		if (twin !== undefined) {
			rejectTab(c.sheet, `the file already has a tab for this month ("${twin}"), and two would load twice`);
			continue;
		}
		monthSeen.set(c.key, c.sheet.name);
		if (isMonthTab(c.read)) monthTabs.push(c.read);
		else rejectTab(c.sheet, c.read.reason);
	}
	monthTabs.sort((a, b) => a.year * 12 + a.monthIndex - (b.year * 12 + b.monthIndex));
	const expected =
		input.expectedMonths !== undefined && startKey !== undefined
			? (() => {
					const from = monthKeyOf(input.expectedMonths.from);
					return from !== undefined && from < startKey
						? { from: keyText(startKey), to: input.expectedMonths.to }
						: input.expectedMonths;
				})()
			: input.expectedMonths;
	const coverage = monthCoverage([...monthSeen], expected);
	notices.push(...coverage.notices);
	let opening: PlanHistory["opening"];
	if (startKey !== undefined) {
		const dayBefore = addDays(monthDay(Math.floor(startKey / 12), startKey % 12, 1), -1);
		const found = monthTabs.at(0);
		// The balances can only open from the start month's own tab: when it is missing, nothing is said.
		const first = found && found.year * 12 + found.monthIndex === startKey ? found : undefined;
		const carried = first?.openingCents;
		const prior =
			priorTab && priorTab.year * 12 + priorTab.monthIndex + 1 === startKey ? priorTab : undefined;
		const lastClose = prior?.eodCents.at(-1) ?? undefined;
		if (first && carried !== undefined)
			opening = {
				date: dayBefore,
				cents: carried,
				source: `the balance carried over at the top of ${first.tab}`,
			};
		else if (prior && first && lastClose !== undefined) {
			opening = {
				date: dayBefore,
				cents: lastClose,
				source: `the end-of-day balance on the last day of ${prior.tab}`,
			};
			// The tab has no carried-over balance of its own: the balances are worked from the month before's close.
			monthTabs[0] = { ...first, openingCents: lastClose };
		}
		if (prior && first && carried !== undefined && lastClose !== undefined && lastClose !== carried)
			notices.push(
				`${first.tab} opens with ${formatMoney(carried)} but ${prior.tab} closes with ${formatMoney(lastClose)}: the balances follow the opening on ${first.tab}.`,
			);
		for (const sheet of leftOut) {
			const rows = countRows(sheet);
			tabs.push({ tab: sheet.name, kind: "month", inFile: rows, loaded: 0, rejected: 0, skipped: rows });
			skipped.push({
				tab: sheet.name,
				row: 0,
				label: sheet.name,
				reason: `before the start month (${labelOfKey(startKey)}): not loaded, the bank file covers these months (${count(rows, "row", "rows")})`,
			});
		}
	}

	// Vocabulary for tags.
	const baseVocab: TagVocabulary = {
		envelopes: envelopes.map((e) => ({ tag: e.tag, envelopeId: tagToId(e.tag) })),
		owners: [
			...people.map((p) => ({ tag: p.tag, ownerId: p.id })),
			{ tag: HOUSEHOLD_OWNER, ownerId: HOUSEHOLD_OWNER },
		],
	};
	const tagged = withTagAliases(baseVocab, household.tagAliases ?? {});
	const words = bankWordsOf(household);
	const placeholderKeys = new Set(
		(recurringParsed?.placeholderNames ?? []).map((n) => matchWords(n).join(" ")),
	);
	const virtualCardOwner = household.virtualCardOwner ?? HOUSEHOLD_OWNER;

	// Entries.
	const entries: PlanEntry[] = [];
	const placeholders: PlaceholderCell[] = [];
	const otherFills = new Map<string, number>();
	const entryRejected: Outcome[] = [];
	for (const tab of monthTabs) {
		const inFile = tab.rawCells;
		let loaded = 0;
		let rej = 0;
		let skip = 0;
		for (const o of tab.outside) {
			rej++;
			entryRejected.push({
				tab: tab.tab,
				row: o.row,
				label: o.address,
				reason: `outside the grid: column ${columnLetters(o.col)} is past the last day of the month (${String(tab.days)})`,
			});
		}
		for (const cell of [...tab.cells, ...tab.below]) {
			const isBelow = tab.below.includes(cell);
			const label = cell.address;
			const reject = (reason: string): void => {
				rej++;
				entryRejected.push({ tab: tab.tab, row: cell.row, label: `${label} (${cell.date})`, reason });
			};
			if (isBelow) {
				reject("below the totals: the Sheet's own balances don't count it");
				continue;
			}
			const c = cell.cell;
			if (c.kind === "error") reject(`an error value (${String(c.value)}), not an amount`);
			else if (c.kind === "date") reject("a date, not an amount");
			else if (c.kind === "text" || c.kind === "bool") {
				reject(String(c.value).trim() === "" ? "a note with no amount" : "text where an amount goes");
			} else if (cell.problem !== undefined) reject(cell.problem);
			else if (cell.cents === undefined) reject("a zero amount");
			else {
				const cents = cell.cents;
				const noteKey = matchWords(stripNoteTags(cell.note)).join(" ");
				if (
					noteTags(cell.note).length === 0 &&
					noteKey !== "" &&
					placeholderKeys.has(noteKey) &&
					!cell.underline &&
					cell.fill !== "dark" &&
					cell.fill !== "yellow"
				) {
					placeholders.push({ tab: tab.tab, address: cell.address, date: cell.date, cents, name: noteKey });
					skip++;
					skipped.push({
						tab: tab.tab,
						row: cell.row,
						label: `${label} (${cell.date})`,
						reason: "an envelope placeholder: the app works out the envelope reserve itself",
					});
					continue;
				}
				if (cell.fill === "other") {
					const rgb = c.fill ?? "?";
					otherFills.set(rgb, (otherFills.get(rgb) ?? 0) + 1);
				}
				const marks = { fill: cell.fill, underline: cell.underline, italic: cell.italic };
				const tags = readNoteTags(cell.note, cents, tagged.vocabulary);
				const resolution = resolveMerchant(stripNoteTags(cell.note), aliasCoreOk, movements, {
					amountCents: cents,
					words,
					note: cell.note,
					...(household.mortgageWords ? { mortgageWords: household.mortgageWords } : {}),
				});
				const alias = resolution.resolved ? resolution.alias : undefined;
				const ownerResult = resolveOwner(
					{
						...(tags.owner === undefined ? {} : { manual: { owner: tags.owner, imported: true } }),
						...(alias?.owner === undefined ? {} : { alias: { name: alias.merchant, owner: alias.owner } }),
					},
					cell.date,
					[],
					{ virtualCardOwner },
				);
				const { status, source, confirmed } = statusOf(marks, cell.date, today);
				const movementKind = resolution.resolved ? resolution.movement : undefined;
				let parts: { envelopeId: string; cents: number }[] = [];
				if (cents < 0 && movementKind === undefined) {
					if (tags.envelopeParts !== undefined)
						parts = tags.envelopeParts.map((p) => ({ envelopeId: p.envelopeId, cents: p.cents }));
					else if (alias?.envelopeId !== undefined && !hasEnvelopeTagProblem(tags))
						parts = [{ envelopeId: alias.envelopeId, cents: -cents }];
				}
				entries.push({
					seq: entries.length,
					tab: tab.tab,
					address: cell.address,
					row: cell.row,
					date: cell.date,
					cents,
					note: cell.note,
					status,
					source,
					confirmed,
					owner: ownerResult.owner,
					...(resolution.resolved ? { merchant: resolution.canonical } : {}),
					...(movementKind === undefined ? {} : { movementKind }),
					parts,
					marks,
					tags,
					resolution,
				});
				loaded++;
			}
		}
		tabs.push({ tab: tab.tab, kind: "month", inFile, loaded, rejected: rej, skipped: skip });
	}
	rejected.push(...entryRejected);
	const threadCells = monthTabs.flatMap((t) =>
		[...t.cells, ...t.below]
			.filter((c) => c.thread === true)
			.map((c) => ({ tab: t.tab, address: c.address })),
	);
	const unreadFills = [...otherFills.values()].reduce((sum, c) => sum + c, 0);
	if (unreadFills > 0) notices.push(unreadFillsSentence(unreadFills, otherFills.size));

	// Link entries to the recurring item that placed them.
	const linked = linkRecurring(entries, recurring);

	// The bank file: the months before the start month, and any line since that no entry stands for.
	let bankFile: BankFileSummary | undefined;
	let bankEntries: PlanEntry[] = [];
	const bankLines = input.bankLines ?? [];
	// Without a start month the whole Sheet is loaded, so the bank file only feeds the compare (as it always did).
	if (bankLines.length > 0 && startKey !== undefined) {
		const built = bankFileEntries({
			entries: linked,
			aliasRows: aliasCoreOk,
			movements,
			accounts: accountsFinal,
			household,
			words,
			bankLines,
			today,
			cards: cardsOk,
			virtualCardOwner,
			startDay: monthDay(Math.floor(startKey / 12), startKey % 12, 1),
			firstSeq: linked.length,
		});
		bankEntries = built.entries;
		bankFile = built.summary;
		const lacking = [
			...(accountsFinal.length === 0 ? ["accounts (the Accounts tab has no usable rows)"] : []),
			...(movements.length === 0 ? ["money movement rows (the household file has none)"] : []),
		];
		if (bankEntries.length > 0 && lacking.length > 0)
			notices.push(
				`The bank file added ${count(bankEntries.length, "entry", "entries")}, but the plan has no ${lacking.join(" and no ")}: transfer lines (the trust, savings, the mortgage) load as ordinary merchants until those are filled in and the import is run again.`,
			);
		tabs.push({
			tab: BANK_FILE_TAB,
			kind: "bank lines",
			inFile: bankLines.length,
			loaded: bankEntries.length,
			rejected: 0,
			skipped: bankLines.length - bankEntries.length,
		});
	}

	// Settings from the household file.
	const from = monthTabs[0] ? monthDay(monthTabs[0].year, monthTabs[0].monthIndex, 1) : today;
	const fileSetting = (key: string, value: string | undefined): void => {
		if (value !== undefined)
			planSettings.push({
				key,
				value,
				label: "",
				from,
				notes: "from the household file",
				source: "household file",
			});
	};
	fileSetting("time_zone", household.timeZone);
	fileSetting("virtual_card_owner", household.virtualCardOwner);
	fileSetting(
		"family_loan_owed",
		household.familyLoanOwedCents === undefined ? undefined : String(household.familyLoanOwedCents),
	);
	fileSetting(
		"mortgage_words",
		household.mortgageWords === undefined ? undefined : JSON.stringify(household.mortgageWords),
	);
	fileSetting(
		"paycheck_words",
		household.paycheckWords === undefined ? undefined : JSON.stringify(household.paycheckWords),
	);
	fileSetting(
		"tag_aliases",
		household.tagAliases === undefined ? undefined : JSON.stringify(household.tagAliases),
	);
	if (household.bankLineWords) {
		const w = household.bankLineWords;
		fileSetting("bank_virtual_card_start", w.virtualCard.start);
		fileSetting("bank_virtual_card_marker", w.virtualCard.marker);
		fileSetting("bank_debit_leads", JSON.stringify(w.debitLeads));
		fileSetting("bank_card_word", w.cardWord);
		fileSetting("bank_place_codes", JSON.stringify(w.placeCodes));
		fileSetting("bank_transfer_words", JSON.stringify(w.transferWords));
	}
	const have = new Set(planSettings.map((s) => s.key));
	const missingSettings = REQUIRED_SETTINGS.filter((k) => !have.has(k));

	// Tab counts for the list tabs, and the tabs the import doesn't read at all.
	const listTab = (
		sheet: Sheet | undefined,
		kind: string,
		parsed: { dataRows: number } | undefined,
		loaded: number,
		rejectedN: number,
		skippedN: number,
	): void => {
		if (sheet && parsed)
			tabs.push({
				tab: sheet.name,
				kind,
				inFile: parsed.dataRows,
				loaded,
				rejected: rejectedN,
				skipped: skippedN,
			});
	};
	const recSkipped = recurringParsed?.skipped ?? [];
	skipped.push(...recSkipped);
	skipped.push(...(settingsParsed?.skipped ?? []));
	listTab(aliasSheet, "aliases", aliasParsed, aliasOk.length, aliasRejected.length, 0);
	listTab(
		recurringSheet,
		"recurring",
		recurringParsed,
		recurring.length,
		recurringParsed?.rejected.length ?? 0,
		recSkipped.length,
	);
	listTab(
		settingsSheet,
		"settings",
		settingsParsed,
		sheetSettings.length,
		settingsParsed?.rejected.length ?? 0,
		settingsParsed?.skipped.length ?? 0,
	);
	listTab(cardsSheet, "cards", cardsParsed, cardsOk.length, cardRejected.length, 0);
	listTab(accountsSheet, "accounts", accountsParsed, accountsFinal.length, accountRejected.length, 0);
	if (envSheet && envParsed) {
		const tableSkips = [...envParsed.totals.skipped, ...envParsed.counted.skipped];
		skipped.push(...tableSkips);
		tabs.push({
			tab: envSheet.name,
			kind: "envelopes",
			inFile: envParsed.moves.dataRows + tableSkips.length,
			loaded: moves.length,
			rejected: moveRejected.length,
			skipped: tableSkips.length,
		});
	}
	rejected.push(
		...aliasRejected,
		...cardRejected,
		...accountRejected,
		...moveRejected,
		...(recurringParsed?.rejected ?? []),
		...(settingsParsed?.rejected ?? []),
	);

	const known = new Set(tabs.map((t) => t.tab));
	for (const sheet of workbook.sheets) {
		if (known.has(sheet.name)) continue;
		const rows = countRows(sheet);
		tabs.push({ tab: sheet.name, kind: "not read", inFile: rows, loaded: 0, rejected: 0, skipped: rows });
		notices.push(
			`The tab "${sheet.name}" (${count(rows, "row", "rows")}) isn't one the import reads: ${notReadReason(sheet.name)}.`,
		);
	}

	return {
		asOf,
		asOfSource,
		peopleToAdd,
		people,
		envelopes,
		weeklyAmounts,
		settings: planSettings,
		aliases: aliasOk,
		aliasRows: aliasCoreOk,
		movements,
		cards: cardsOk,
		accounts: accountsFinal,
		recurring,
		entries: [...linked, ...bankEntries],
		moves,
		placeholders,
		rejected,
		skipped,
		tabs,
		monthTabs,
		unreadableTabs,
		notices,
		missingSettings,
		listProblems,
		missingMonths: coverage.missing,
		monthRangeNote: coverage.rangeNote,
		otherFills,
		tagAliasProblems: tagged.problems,
		threadCells,
		history: {
			...(startKey === undefined ? {} : { startMonth: keyText(startKey) }),
			leftOutTabs: leftOut.map((l) => l.name),
			...(opening === undefined ? {} : { opening }),
			...(bankFile === undefined ? {} : { bankFile }),
		},
	};
}

const KEY_OF_MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const monthKeyOf = (text: string): number | undefined => {
	const m = KEY_OF_MONTH.exec(text);
	return m ? Number(m[1]) * 12 + Number(m[2]) - 1 : undefined;
};
const keyText = (key: number): string =>
	`${String(Math.floor(key / 12)).padStart(4, "0")}-${String((key % 12) + 1).padStart(2, "0")}`;
const labelOfKey = (key: number): string => monthLabel(Math.floor(key / 12), key % 12);

/**
 * The months that should have a tab and don't: those between the first and last month tab, or, when the household
 * says which months the download should hold, every month in that range (a tab outside it is only said).
 */
function monthCoverage(
	seen: readonly (readonly [number, string])[],
	expected: { readonly from: string; readonly to: string } | undefined,
): { missing: string[]; notices: string[]; rangeNote: string } {
	const keys = seen.map(([k]) => k).sort((a, b) => a - b);
	const from = expected === undefined ? undefined : monthKeyOf(expected.from);
	const to = expected === undefined ? undefined : monthKeyOf(expected.to);
	if (from !== undefined && to !== undefined && to >= from && to - from <= 600) {
		const present = new Set(keys);
		const range = `${labelOfKey(from)} to ${labelOfKey(to)}`;
		const missing: string[] = [];
		for (let k = from; k <= to; k++) if (!present.has(k)) missing.push(labelOfKey(k));
		const outside = seen
			.filter(([k]) => k < from || k > to)
			.sort((a, b) => a[0] - b[0])
			.map(([, name]) => `The tab "${name}" is outside the expected months (${range}).`);
		return { missing, notices: outside, rangeNote: `in the expected months (${range})` };
	}
	const first = keys[0];
	const last = keys.at(-1);
	if (first === undefined || last === undefined) return { missing: [], notices: [], rangeNote: "" };
	const present = new Set(keys);
	const missing: string[] = [];
	for (let k = first; k <= last; k++) if (!present.has(k)) missing.push(labelOfKey(k));
	return {
		missing,
		notices: [],
		rangeNote: `between the first month tab (${labelOfKey(first)}) and the last (${labelOfKey(last)})`,
	};
}

/** What to say when cells carry a fill colour the import can't read as cleared or changed. */
export const unreadFillsSentence = (cells: number, colours: number): string =>
	`${count(cells, "amount cell has", "amount cells have")} a fill colour (${count(colours, "colour", "colours")}) that the import doesn't read as cleared or as changed to the bank's: ${cells === 1 ? "it loads" : "they load"} with no mark, so a cell the Sheet showed as cleared would load as charged. The review list names them.`;

function hasEnvelopeTagProblem(tags: NoteTags): boolean {
	return tags.splitProblems.length > 0;
}

function toPlanAccount(a: AccountImport, last4: string): PlanAccount {
	return {
		role: a.role,
		last4,
		name: a.name,
		...(a.balanceCents === undefined ? {} : { balanceCents: a.balanceCents }),
		...(a.availableCents === undefined ? {} : { availableCents: a.availableCents }),
		...(a.asOf === undefined ? {} : { asOf: a.asOf }),
		words: [],
	};
}

function latestWeekly(rows: readonly PlanWeeklyAmount[], key: string): number | undefined {
	return rows
		.filter((r) => r.sheetKey === key)
		.sort((a, b) => (a.from < b.from ? 1 : -1))
		.at(0)?.cents;
}

function moveProblem(
	m: MoveImport,
	nameToKey: ReadonlyMap<string, string>,
	people: readonly PersonRef[],
	names: OwnerNames,
): string | { fromKey: string; toKey: string; by: string } {
	const fromKey = nameToKey.get(m.from.toLowerCase());
	const toKey = nameToKey.get(m.to.toLowerCase());
	const by = ownerFor(m.who, people, names);
	const problems: string[] = [];
	if (fromKey === undefined) problems.push(`From "${m.from}" isn't an envelope`);
	if (toKey === undefined) problems.push(`To "${m.to}" isn't an envelope`);
	if (by === undefined || by === HOUSEHOLD_OWNER)
		problems.push(`Who "${m.who}" isn't a person in the app yet`);
	if (problems.length > 0 || fromKey === undefined || toKey === undefined || by === undefined)
		return problems.join("; ");
	if (fromKey === toKey) return "From and To are the same envelope";
	return { fromKey, toKey, by };
}

/** The status a cell's marks give it, on the day the download was taken. */
export function statusOf(
	marks: { fill: FillKind; underline: boolean },
	date: IsoDate,
	today: IsoDate,
): { status: EntryStatusName; source: "typed" | "bank"; confirmed: boolean } {
	if (marks.fill === "yellow") return { status: "posted", source: "typed", confirmed: true };
	if (marks.fill === "dark")
		return marks.underline
			? { status: "posted", source: "bank", confirmed: true }
			: { status: "posted", source: "typed", confirmed: false };
	if (marks.underline) return { status: "pending", source: "bank", confirmed: false };
	return { status: date > today ? "planned" : "charged", source: "typed", confirmed: false };
}

function countRows(sheet: Sheet): number {
	const rows = new Set<number>();
	for (const [key, cell] of sheet.cells) if (!isBlank(cell)) rows.add(Math.floor(key / 100_000));
	return rows.size;
}

function notReadReason(name: string): string {
	const n = name.toLowerCase();
	if (n === "reconcile") return "it is the Sheet's own run report, which the app keeps in its own tables";
	if (n === "dashboard") return "it is a page of numbers the app works out";
	if (n.includes("report")) return "it is a report the Sheet writes";
	return "it holds nothing the app stores";
}

/**
 * Links each entry to the recurring item whose name it carries and whose schedule fell within a week of it, one
 * entry per occurrence, nearest first, so the forecast doesn't count the same bill twice.
 */
export function linkRecurring(
	entries: readonly PlanEntry[],
	recurring: readonly RecurringImport[],
): PlanEntry[] {
	if (entries.length === 0 || recurring.length === 0) return [...entries];
	const dates = entries.map((e) => e.date).sort();
	const lo = addDays(dates[0] ?? entries[0]?.date ?? parseIsoDate("2000-01-01"), -7);
	const hi = addDays(dates.at(-1) ?? lo, 7);
	const keyOf = (s: string): string => matchWords(stripNoteTags(s)).join(" ");
	const noteKeys = new Map(entries.map((e) => [e.seq, keyOf(e.note)]));
	const taken = new Map<number, { recurringSeq: number; scheduledDate: IsoDate }>();
	recurring.forEach((item, rIdx) => {
		const schedule: Schedule =
			item.unit === "week"
				? {
						unit: "week",
						every: item.every,
						weekday: WEEKDAYS.find((w) => w === item.weekday) ?? 0,
						start: item.start,
						...(item.end ? { end: item.end } : {}),
						shift: item.shift,
					}
				: {
						unit: item.unit,
						every: item.every,
						day: item.lastDay ? "last" : (item.dayOfMonth ?? 1),
						start: item.start,
						...(item.end ? { end: item.end } : {}),
						shift: item.shift,
					};
		const name = keyOf(item.name);
		if (name === "") return;
		for (const occ of scheduledDates(schedule, lo, hi)) {
			let best: { seq: number; gap: number } | undefined;
			for (const e of entries) {
				if (taken.has(e.seq) || noteKeys.get(e.seq) !== name) continue;
				const gap = Math.abs(Date.parse(e.date) - Date.parse(occ.actual)) / 86_400_000;
				if (gap <= 7 && (best === undefined || gap < best.gap)) best = { seq: e.seq, gap };
			}
			if (best) taken.set(best.seq, { recurringSeq: rIdx, scheduledDate: occ.scheduled });
		}
	});
	return entries.map((e) => {
		const link = taken.get(e.seq);
		if (link === undefined) return e;
		return {
			...e,
			...link,
			owner:
				e.tags.owner !== undefined || (e.resolution.resolved && e.resolution.alias?.owner !== undefined)
					? e.owner
					: HOUSEHOLD_OWNER,
		};
	});
}
