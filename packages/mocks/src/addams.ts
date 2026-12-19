/**
 * The Addams household: the fictional family for mocks, local seeds, tests and the demo. Every name, date and
 * amount here is made up. Gomez is the admin, Morticia the member; Wednesday and Pugsley are the kids.
 */

import {
	DEFAULT_TAX_PLACE_ID,
	HOUSEHOLD,
	withTagAliases,
	type AvatarKey,
	type TagAliases,
	type AccountRow,
	type AliasRow,
	type BankItem,
	type BankLineWords,
	type MovementRow,
	parseIsoDate,
	type CardRow,
	type Envelope,
	type EnvelopeEntry,
	type EnvelopeMove,
	type IsoDate,
	type MortgageEntry,
	type OwnerSettings,
	type Schedule,
	type TagVocabulary,
} from "@home-budget/core";

const d = parseIsoDate;

/** A person in the household, with their role in the app. */
export interface MockPerson {
	readonly id: string;
	readonly name: string;
	readonly role: "admin" | "member" | "kid";
	/** One of the built-in avatar keys; left out = show initials. */
	readonly avatar?: AvatarKey;
}

export const people: readonly MockPerson[] = [
	{ id: "gomez", name: "Gomez", role: "admin", avatar: "badge-1" },
	{ id: "morticia", name: "Morticia", role: "member", avatar: "badge-2" },
	{ id: "wednesday", name: "Wednesday", role: "kid" },
	{ id: "pugsley", name: "Pugsley", role: "kid" },
];

/** Household settings, in cents where they're money. */
export const settings: {
	readonly timeZone: string;
	readonly cushionCents: number;
	readonly escrowCents: number;
	/** What the family loan debt (the Debts page) owes on the demo's first day. */
	readonly familyLoanOwedCents: number;
	/** The household's default tax place (the optional `sales_tax_place` row): the app's own default, so the demo shows tax. */
	readonly salesTaxPlace: string;
	/** Who the family loan is owed to: the name of the family loan debt (a made-up relative). */
	readonly familyLenderName: string;
	/** The backup fund target (the optional `backup_fund_target` row), in cents. */
	readonly backupFundTargetCents: number;
	/** Words that make a note or transfer memo mortgage money (typos included). */
	readonly mortgageWords: readonly string[];
	/** Words that make money in a paycheck, which reconcile keeps on its posted day. */
	readonly paycheckWords: readonly string[];
	/** The household's hours of work in a week: the optional `hours_per_week` row Year in review reads. */
	readonly hoursPerWeek: number;
	/** The admin's number for "Text <admin>" (a Settings row, never a column on people). Made up. */
	readonly adminPhone: string;
	/** Other spellings of tags: a tag the household uses -> the ways people type it. */
	readonly tagAliases: TagAliases;
} = {
	timeZone: "America/New_York",
	cushionCents: 50_000,
	escrowCents: 150_000,
	familyLoanOwedCents: 1_300_000,
	salesTaxPlace: DEFAULT_TAX_PLACE_ID,
	familyLenderName: "Uncle Fester",
	backupFundTargetCents: 1_000_000,
	hoursPerWeek: 40,
	mortgageWords: ["mortgage", "mortage"],
	paycheckWords: ["payroll", "direct dep", "nightshade holdings"],
	// Built from parts so no number-shaped run sits in the source: a made-up 555 line.
	adminPhone: ["+1", "555", "010", "0199"].join(""),
	tagAliases: { groceries: ["grocery", "grocer"], eatingout: ["restaurants"] },
};

export const ownerSettings: OwnerSettings = { virtualCardOwner: "gomez" };

/** The Cards registry: Morticia's card was replaced in the autumn (both rows inclusive). */
export const cards: readonly CardRow[] = [
	{ last4: "1313", owner: "gomez" },
	{ last4: "0666", owner: "morticia", to: d("2026-09-30") },
	{ last4: "1031", owner: "morticia", from: d("2026-10-01") },
];

/** A recurring item: a bill, a paycheck or a transfer, on a schedule. */
export interface MockRecurringItem {
	readonly name: string;
	/** Negative = money out. */
	readonly amountCents: number;
	readonly kind: "fixed" | "variable bill" | "flex" | "subscription" | "transfer" | "income" | "other";
	/** Paychecks drive the paydays; a mortgage paycheck also moves the lock window. */
	readonly paycheck?: "paycheck" | "mortgage paycheck";
	readonly schedule: Schedule;
}

export const recurring: readonly MockRecurringItem[] = [
	{
		name: "Gomez's dividends",
		amountCents: 310_000,
		kind: "income",
		paycheck: "mortgage paycheck",
		schedule: { unit: "week", every: 2, weekday: 5, start: d("2026-01-02"), shift: "before" },
	},
	{
		name: "Morticia's gallery",
		amountCents: 145_000,
		kind: "income",
		paycheck: "paycheck",
		schedule: { unit: "month", every: 1, day: 15, start: d("2026-01-01"), shift: "before" },
	},
	{
		name: "Mortgage set-aside",
		amountCents: -72_500,
		kind: "fixed",
		schedule: { unit: "week", every: 2, weekday: 5, start: d("2026-01-02"), shift: "before" },
	},
	{
		name: "Electric (Fester's light bulbs)",
		amountCents: -21_350,
		kind: "variable bill",
		schedule: { unit: "month", every: 1, day: 20, start: d("2026-01-01"), shift: "none" },
	},
	{
		name: "Crypt insurance",
		amountCents: -9_800,
		kind: "fixed",
		schedule: { unit: "month", every: 1, day: "last", start: d("2026-01-01"), shift: "none" },
	},
	{
		name: "Thing's manicure",
		amountCents: -3_500,
		kind: "flex",
		schedule: { unit: "week", every: 3, weekday: 6, start: d("2026-01-03"), shift: "none" },
	},
	{
		name: "Pugsley's allowance",
		amountCents: -1_000,
		kind: "transfer",
		schedule: { unit: "week", every: 1, weekday: 0, start: d("2026-01-04"), shift: "none" },
	},
	{
		// The Recurring page still says $9.99: the price flag (flags.ts) is for the $12.99 charge of Dec 2, and its "Yes, update the recurring amount" changes this.
		name: "Gargoyle Gazette",
		amountCents: -999,
		kind: "subscription",
		schedule: { unit: "month", every: 1, day: 2, start: d("2026-01-01"), shift: "none" },
	},
];

const weekly = (id: string, name: string, cents: number): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents }] },
	private: false,
	createdBy: "gomez",
	builtIn: true,
});

/** The three standing weekly envelopes, a custom one, a private one and a fund. */
export const envelopes: readonly Envelope[] = [
	weekly("groceries", "Groceries", 22_500),
	weekly("shopping", "Shopping", 9_000),
	weekly("eatingout", "Eating out", 7_500),
	{
		id: "halloween",
		name: "Halloween 2026",
		tag: "halloween",
		kind: "budget",
		cadence: { kind: "custom", start: d("2026-10-01"), end: d("2026-10-31"), cents: 66_600 },
		private: false,
		createdBy: "morticia",
		builtIn: false,
		closedOn: d("2026-11-02"),
	},
	{
		// Closed on Tue Dec 1, so still in the week it can be reopened (Halloween's closing week is over: it is archived).
		id: "science",
		name: "Science fair",
		tag: "science",
		kind: "budget",
		cadence: { kind: "custom", start: d("2026-11-10"), end: d("2026-11-30"), cents: 12_000 },
		private: false,
		createdBy: "gomez",
		builtIn: false,
		closedOn: d("2026-12-01"),
	},
	{
		id: "trains",
		name: "Gomez's train set",
		tag: "trains",
		kind: "budget",
		cadence: { kind: "custom", start: d("2026-12-01"), end: d("2026-12-31"), cents: 40_000 },
		private: true,
		createdBy: "gomez",
		builtIn: false,
	},
	{
		id: "fester",
		name: "Uncle Fester's gift",
		tag: "fester",
		kind: "fund",
		cadence: { kind: "custom", start: d("2026-10-30"), end: d("2027-01-31"), cents: 25_000 },
		private: false,
		createdBy: "morticia",
		builtIn: false,
	},
];

/** Tags the household uses, before any other spellings. */
const ownTags: TagVocabulary = {
	envelopes: envelopes.map((e) => ({ tag: e.tag, envelopeId: e.id })),
	owners: [
		{ tag: "gomez", ownerId: "gomez" },
		{ tag: "morticia", ownerId: "morticia" },
		{ tag: "household", ownerId: HOUSEHOLD },
	],
};

/** Tags the household uses, with the other spellings from `settings.tagAliases` added (the Worker does the same). */
export const tagVocabulary: TagVocabulary = withTagAliases(ownTags, settings.tagAliases).vocabulary;

/** A note, an owner and envelope parts on top of what the envelope rules read. */
export interface MockEntry extends EnvelopeEntry {
	readonly note: string;
	readonly owner: string;
	readonly status: "planned" | "charged" | "pending" | "posted";
}

/** The week of Tue 2026-12-01 as of Thu 2026-12-03: what the demo opens on. */
export const demoToday = d("2026-12-03");

export const entries: readonly MockEntry[] = [
	{
		date: d("2026-12-01"),
		amountCents: -8_740,
		note: "Graveside Grocer",
		owner: HOUSEHOLD,
		status: "posted",
		parts: [{ envelopeId: "groceries", cents: 8_740 }],
	},
	{
		date: d("2026-12-01"),
		amountCents: -4_200,
		note: "Hemlock & Co. #groceries:30 #shopping",
		owner: "morticia",
		status: "posted",
		parts: [
			{ envelopeId: "groceries", cents: 3_000 },
			{ envelopeId: "shopping", cents: 1_200 },
		],
	},
	{
		date: d("2026-12-02"),
		amountCents: -2_650,
		note: "The Raven's Roost",
		owner: HOUSEHOLD,
		status: "pending",
		parts: [{ envelopeId: "eatingout", cents: 2_650 }],
	},
	{
		date: d("2026-12-02"),
		amountCents: -12_900,
		note: "Model Rail Emporium #trains",
		owner: "gomez",
		status: "charged",
		parts: [{ envelopeId: "trains", cents: 12_900 }],
	},
	{
		date: d("2026-12-04"),
		amountCents: 310_000,
		note: "Gomez's dividends",
		owner: HOUSEHOLD,
		status: "planned",
		parts: [],
	},
	{
		date: d("2026-12-05"),
		amountCents: -3_500,
		note: "Thing's manicure",
		owner: HOUSEHOLD,
		status: "planned",
		parts: [],
	},
	{
		// A transfer from savings with no envelope: a money movement, internal to the fund (MR-135). Uncle Fester's gift fund starts
		// with $250.00 that sits in savings, so the fund itself is never in the Ledger.
		date: d("2026-10-30"),
		amountCents: 25_000,
		note: "Transfer from savings",
		owner: HOUSEHOLD,
		status: "posted",
		parts: [],
	},
];

/** Gomez moved money from Shopping to Groceries on Wednesday. */
export const moves: readonly EnvelopeMove[] = [
	{
		periodStart: d("2026-12-01"),
		from: "shopping",
		to: "groceries",
		cents: 2_000,
		by: "gomez",
		madeOn: d("2026-12-02"),
	},
];

/**
 * Set-asides on December's mortgage paydays, and a borrow paid back. The 2027-01-01 payday is a bank holiday, so it
 * lands on Thu 12-31; its set-aside counts toward January (a shifted payday).
 */
export const mortgageEntries: readonly MortgageEntry[] = [
	{ date: d("2026-12-04"), amountCents: -72_500, kind: "set-aside" },
	{ date: d("2026-12-16"), amountCents: 15_000, kind: "borrow" },
	{ date: d("2026-12-18"), amountCents: -72_500, kind: "set-aside" },
	{ date: d("2026-12-23"), amountCents: -15_000, kind: "payback" },
	{ date: d("2026-12-31"), amountCents: -72_500, kind: "set-aside" },
];

/** The household's bank-line words: how its bank writes virtual-card charges and debit-card lines. */
export const bankLineWords: BankLineWords = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on", "Recurring payment authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ", "NY", "PA"],
	transferWords: ["transfer"],
};

/** The Aliases table. */
export const aliases: readonly AliasRow[] = [
	{ match: "Graveside", merchant: "Graveside Grocer", envelopeId: "groceries" },
	{ match: "Graveside Fuel", merchant: "Graveside Fuel" },
	{ match: "Hemlock & Co", merchant: "Hemlock & Co.", envelopeId: "shopping" },
	{ match: "Ravens Roost", merchant: "The Raven's Roost", envelopeId: "eatingout" },
	{ match: "Model Rail", merchant: "Model Rail Emporium", owner: "gomez" },
	{ match: "Crypt Card", merchant: "Crypt Card", owner: HOUSEHOLD, cardPayment: true },
	{ match: "ATM", merchant: "Cash" },
];

/** The Money movements table. */
export const movementRows: readonly MovementRow[] = [
	{ match: "borrow mortgage", moneyIn: "mortgage borrow" },
	{ match: "to mortgage", moneyOut: "mortgage payback" },
	{ match: "to trust", moneyOut: "hobby transfer" },
	{ match: "from trust", moneyIn: "trust return" },
	{ match: "overdraft protection", moneyIn: "savings in", moneyOut: "savings out" },
	{ match: "Fester loan", moneyIn: "family loan in", moneyOut: "family loan payback" },
	{ match: "Coffin Cash", moneyOut: "allowance", personId: "pugsley" },
];

/** The Accounts list. The bank calls savings and the trust both "Vault Savings"; the last 4 tell them apart. */
export const accounts: readonly AccountRow[] = [
	{ role: "checking", last4: "4401", bankAccountId: "acct-checking" },
	{ role: "savings", last4: "7702", bankAccountId: "acct-savings", words: ["savings"] },
	{ role: "trust", last4: "9903", bankAccountId: "acct-trust", words: ["trust"] },
];

/** A line on a bank account (negative = money out of that account). */
export interface MockBankLine {
	readonly date: IsoDate;
	readonly text: string;
	readonly amountCents: number;
}

/**
 * Checking-account transfer lines for December. The trust lines match the mortgage pot's set-aside and borrow;
 * the last one has no digits. The savings move on Dec 9 never shows up in savings (the check reports it).
 */
export const checkingTransferLines: readonly MockBankLine[] = [
	{ date: d("2026-12-02"), text: "Online transfer to Vault Savings xxxxxx7702", amountCents: -10_000 },
	{
		date: d("2026-12-04"),
		text: "Online transfer to Vault Savings xxxxxx9903 Mortgage",
		amountCents: -72_500,
	},
	{ date: d("2026-12-09"), text: "Online transfer from Vault Savings xxxxxx7702", amountCents: 20_000 },
	{
		date: d("2026-12-11"),
		text: "Online transfer to Vault Savings xxxxxx9903 model rail",
		amountCents: -5_000,
	},
	{
		date: d("2026-12-16"),
		text: "Online transfer from Vault Savings xxxxxx9903 borrow mortgage",
		amountCents: 15_000,
	},
	{ date: d("2026-12-21"), text: "Online transfer from trust", amountCents: 2_000 },
];

/** The savings account's own lines (positive = into savings). */
export const savingsAccountLines: readonly MockBankLine[] = [
	{ date: d("2026-12-03"), text: "Online transfer from checking xxxxxx4401", amountCents: 10_000 },
];

/**
 * Checking-account bank items for Dec 1–4, in the bank's order. The grocer's pending charge reposted under a new id
 * once it posted; Gomez's dividends arrived in two parts; the Raven's Roost is still pending.
 */
export const checkingBankItems: readonly BankItem[] = [
	{
		id: "chk-1001",
		amountCents: -8_740,
		description: "Purchase authorized on 12/01 Graveside Grocer Gloomsville NJ S100000001 Card 1313",
		posted: d("2026-12-02"),
		pending: false,
	},
	{
		id: "chk-1002",
		amountCents: -2_650,
		description: "Purchase authorized on 12/02 Ravens Roost Gloomsville NJ Card 1313",
		pending: true,
	},
	{
		id: "chk-1003",
		amountCents: -4_200,
		description: "Purchase authorized on 12/01 Hemlock & Co Gloomsville NJ S100000002 Card 1031",
		posted: d("2026-12-03"),
		pending: false,
	},
	{
		id: "chk-1004",
		amountCents: 200_000,
		description: "NIGHTSHADE HOLDINGS DIVIDEND 120426 REF 0001",
		posted: d("2026-12-04"),
		pending: false,
	},
	{
		id: "chk-1005",
		amountCents: 110_000,
		description: "NIGHTSHADE HOLDINGS DIVIDEND 120426 REF 0002",
		posted: d("2026-12-04"),
		pending: false,
	},
];

const monday = (id: string, cents: number, description: string): BankItem => ({
	id,
	amountCents: cents,
	description,
	posted: d("2026-12-07"),
	pending: false,
});

/**
 * Checking-account bank items posted Monday Dec 7 after the weekend, in the bank's order: seven card charges from
 * Sat Dec 5 to Mon Dec 7, and a dividend.
 */
export const mondayBankItems: readonly BankItem[] = [
	monday(
		"chk-2001",
		-3_150,
		"Purchase authorized on 12/05 Graveside Grocer Gloomsville NJ S100000011 Card 1313",
	),
	monday("chk-2002", -1_200, "Purchase authorized on 12/05 Ravens Roost Gloomsville NJ Card 1031"),
	monday("chk-2003", -4_480, "Purchase authorized on 12/05 Graveside Fuel Gloomsville NJ Card 1313"),
	monday("chk-2004", -2_600, "Purchase authorized on 12/06 Hemlock & Co Gloomsville NJ S100000012 Card 1031"),
	monday("chk-2005", 200_000, "NIGHTSHADE HOLDINGS DIVIDEND 120726 REF 0003"),
	monday("chk-2006", -950, "Purchase authorized on 12/06 Ravens Roost Gloomsville NJ Card 1313"),
	monday(
		"chk-2007",
		-1_875,
		"Purchase authorized on 12/07 Graveside Grocer Gloomsville NJ S100000013 Card 1031",
	),
	monday("chk-2008", -700, "Purchase authorized on 12/07 Ravens Roost Gloomsville NJ Card 1031"),
];
