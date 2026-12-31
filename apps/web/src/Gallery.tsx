import {
	AVATAR_COLOUR_NAMES,
	AVATAR_COLOURS,
	AVATAR_KEYS,
	AVATAR_NAMES,
	auditHistoryView,
	ledgerPlaceForm,
	parseIsoDate,
	reconcilePage,
	type AuditFilter,
	type AuditLineFacts,
	type PartnerHelp,
	type RecentRow,
	type ReconcileSnapshot,
	bankAccountsView,
	type BankAccountFacts,
	type RecentlyAdded,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useState } from "preact/hooks";
import type { AvatarPerson } from "./avatar-model.ts";
import { AnswerCard } from "./components/AnswerCard.tsx";
import { AvatarName } from "./components/Avatar.tsx";
import { GALLERY_PICTURE } from "./gallery-picture.ts";
import { Banner } from "./components/Banner.tsx";
import { Button } from "./components/Button.tsx";
import { ChoiceField } from "./components/ChoiceField.tsx";
import { DateField } from "./components/DateField.tsx";
import { DemoLogin, type DemoPerson } from "./components/DemoLogin.tsx";
import { AppLink } from "./components/AppLink.tsx";
import { FooterLink } from "./components/FooterLink.tsx";
import { DesktopOnly } from "./components/DesktopOnly.tsx";
import { HelpLinks } from "./components/HelpLinks.tsx";
import { Icon, type IconName } from "./components/Icon.tsx";
import { LinkButton } from "./components/LinkButton.tsx";
import { MoneyGallery } from "./gallery-money.tsx";
import { AccountPage } from "./pages/account/AccountPage.tsx";
import { accountStates } from "./gallery-account.tsx";
import { setupBannerStates, setupStates } from "./gallery-setup.tsx";
import { aliasesStates } from "./gallery-aliases.tsx";
import { tidyStates } from "./gallery-tidy.tsx";
import { cleanupStates } from "./gallery-cleanup.tsx";
import { findStates } from "./gallery-find.tsx";
import { searchStates } from "./gallery-search.tsx";
import { cardsStates } from "./gallery-cards.tsx";
import { tagsStates } from "./gallery-tags.tsx";
import { recurringStates } from "./gallery-recurring.tsx";
import { envelopeChargesStates } from "./gallery-envelope-charges.tsx";
import { valuesStates } from "./gallery-values.tsx";
import { envelopeEditorStates } from "./gallery-envelope-editor.tsx";
import { saleEventsStates } from "./gallery-sale-events.tsx";
import { weeklyAmountStates } from "./gallery-weekly-amount.tsx";
import { dockStates } from "./gallery-bob-dock.tsx";
import { reportStates } from "./gallery-report.tsx";
import { flagsStates, lookLaterStates } from "./gallery-flags.tsx";
import { ruleOfferStates } from "./gallery-rule-offer.tsx";
import { FlagsContext } from "./pages/flags/flags-context.ts";
import { LineNoteContext } from "./pages/ledger/LineNote.tsx";
import { galleryLineNoteStates } from "./gallery-line-note.ts";
import { billCalendarStates } from "./gallery-bill-calendar.tsx";
import { debtsStates } from "./gallery-debts.tsx";
import { collegeStates } from "./gallery-college.tsx";
import { retirementStates } from "./gallery-retirement.tsx";
import { taxesStates } from "./gallery-taxes.tsx";
import { christmasStates } from "./gallery-christmas.tsx";
import { plannedStates } from "./gallery-planned.tsx";
import { receiptsStates } from "./gallery-receipts.tsx";
import { remindersStates } from "./gallery-reminders.tsx";
import { plansStates } from "./gallery-plans.tsx";
import { whatIfStates } from "./gallery-what-if.tsx";
import { insightsStates } from "./gallery-insights.tsx";
import { yearReviewStates } from "./gallery-year-review.tsx";
import { recapStates } from "./gallery-recap.tsx";
import { breakdownStates } from "./gallery-breakdown.tsx";
import { spendTaxStates } from "./gallery-spend.tsx";
import { movementsStates } from "./gallery-movements.tsx";
import { netWorthStates } from "./gallery-net-worth.tsx";
import { sidebarStates } from "./gallery-sidebar.tsx";
import { tabBarStates } from "./gallery-tab-bar.tsx";
import { accountLinks } from "./route-match.ts";
import { routes } from "./routes.tsx";
import { StateScope, useLabelledBy } from "./components/StateScope.tsx";
import { LoadStatus } from "./components/LoadStatus.tsx";
import { galleryDashboard, type GalleryDashboard } from "./gallery-dashboard.ts";
import { GALLERY_PARTS, type GalleryPartName } from "./gallery-parts.ts";
import {
	galleryAddUi,
	galleryLedger,
	galleryEdit,
	galleryLedgerUi,
	type GalleryAdd,
	type GalleryEdit,
	type GalleryLedger,
} from "./gallery-ledger.ts";
import { DashboardReady } from "./pages/dashboard/DashboardPage.tsx";
import { GalleryDashboardEdit, type EditScreen, type EditStep } from "./gallery-dashboard-edit.tsx";
import { BreaksCard } from "./pages/help/BreaksCard.tsx";
import { DayColumn } from "./pages/ledger/DayColumn.tsx";
import { LedgerReady, ReorderSwitch, type LedgerActions } from "./pages/ledger/LedgerView.tsx";
import { EditTransaction } from "./pages/ledger/EditTransaction.tsx";
import { galleryEnvelopes, type GalleryEnvelopes } from "./gallery-envelopes.ts";
import { EnvelopeCardsView } from "./pages/spend/EnvelopeCards.tsx";
import { MoveMoneyView, type MoveMoneyViewProps } from "./pages/spend/MoveMoney.tsx";
import { ReconcileView, type ReconcileUi } from "./pages/reconcile/ReconcilePage.tsx";
import type { ActivityState } from "./pages/reconcile/reconcile-controller.ts";
import { SettingsView, type SettingsUi } from "./pages/settings/SettingsPage.tsx";
import { SIMPLEFIN_REFUSAL_WORDS, type SimplefinStatus } from "@home-budget/core/wire";
import { RecentList, type RecentListProps } from "./pages/spend/RecentlyAdded.tsx";
import { SelectField } from "./components/SelectField.tsx";
import { TextField } from "./components/TextField.tsx";
import { createDragState } from "./move/drag-move.ts";
import { dayTarget } from "./pages/ledger/EntryButton.tsx";

const ICONS: readonly (readonly [IconName, string])[] = [
	["check", "Okay"],
	["alert", "Careful"],
	["cross", "Not okay"],
	["info", "Note"],
	["question", "Unknown"],
	["lock", "Locked"],
	["unlock", "Unlocked"],
	["planned", "Planned"],
	["charged", "Charged"],
	["pending", "Pending"],
	["posted", "Posted"],
	["eye-off", "Private"],
	["left", "Earlier"],
	["right", "Later"],
	["plus", "Add"],
	["calendar", "A day"],
	["recurring", "Recurring"],
];

/** Made-up people for the avatar section: each built-in avatar, initials only, and a name too long for one line. */
const AVATAR_PEOPLE: readonly AvatarPerson[] = AVATAR_KEYS.map((key, i) => ({
	id: `sample-${String(i + 1)}`,
	name: `Sample ${String(i + 1)}`,
	avatar: key,
}));
const INITIALS_PEOPLE: readonly AvatarPerson[] = [
	{ id: "sample-a", name: "Alex", avatar: null },
	{ id: "sample-b", name: "Wednesday", avatar: null },
	{ id: "sample-c", name: "Cam", avatar: null },
	{ id: "sample-d", name: "Dee Ellis", avatar: null },
];
/** Every palette colour, with the person's initials on it: the colour is never the only sign (the letters are always there). */
const COLOUR_PEOPLE: readonly AvatarPerson[] = AVATAR_COLOURS.map((colour, i) => ({
	id: `sample-colour-${String(i + 1)}`,
	name: `${AVATAR_COLOUR_NAMES[colour]} Sample`,
	avatar: null,
	colour,
}));
/** Every new icon on a picked colour, and an uploaded picture. */
const NEW_ICON_PEOPLE: readonly AvatarPerson[] = AVATAR_KEYS.slice(6).map((key, i) => ({
	id: `sample-icon-${String(i + 1)}`,
	name: `${AVATAR_NAMES[key]} on ${AVATAR_COLOUR_NAMES[AVATAR_COLOURS.at(i + 1) ?? "teal"]}`,
	avatar: key,
	colour: AVATAR_COLOURS.at(i + 1) ?? "teal",
}));
const PICTURE_PERSON: AvatarPerson = {
	id: "sample-picture",
	name: "Picture Sample",
	avatar: "bobcat",
	colour: "teal",
	picture: GALLERY_PICTURE,
};
const LONG_NAME: AvatarPerson = {
	id: "sample-long",
	name: "Maximilian Alexander Bartholomew Montgomery-Featherstonehaugh",
	avatar: null,
};
/** Where the gallery's example Log out links go: nowhere real (the gallery is in the public demo's build, which holds no login address). */
const EXAMPLE_LOG_OUT = "/gallery#example-log-out";
const ACCOUNT_ADMIN: AvatarPerson = { id: "sample-gomez", name: "Gomez", avatar: "badge-1" };
const ACCOUNT_MEMBER: AvatarPerson = { id: "sample-morticia", name: "Morticia", avatar: "badge-2" };
const ACCOUNT_REAL = {
	person: ACCOUNT_ADMIN,
	role: "admin",
	signOutUrl: EXAMPLE_LOG_OUT,
	demo: false,
} as const;
/** Made-up "Recently added" rows: one Undo-able, and one for each reason a row can't be undone. */
const RECENT_ROWS: readonly RecentRow[] = [
	{
		entryId: "sample-1",
		date: parseIsoDate("2026-12-03"),
		dayText: "Thu, Dec 3",
		label: "Garden gloves",
		amountCents: -1_500,
		amountText: "$15.00",
		envelope: "Shopping",
		addedBy: { id: "sample-1", name: "Sample 1", avatar: "badge-1" },
		addedText: "today, 9:00 AM",
		status: "charged",
		canUndo: true,
	},
	{
		entryId: "sample-2",
		date: parseIsoDate("2026-12-02"),
		dayText: "Wed, Dec 2",
		label: "Tea",
		amountCents: -700,
		amountText: "$7.00",
		addedBy: { id: "sample-b", name: "Wednesday", avatar: null },
		addedText: "yesterday, 2:00 PM",
		status: "charged",
		canUndo: false,
		undoReason: "not-yours",
		undoWords: "Only the person who added this, or the admin, can undo it.",
	},
	{
		entryId: "sample-3",
		date: parseIsoDate("2026-12-01"),
		dayText: "Tue, Dec 1",
		label: "A lunch with a very long note that has to wrap instead of running off the card",
		amountCents: -1_250,
		amountText: "$12.50",
		envelope: "Eating out",
		addedBy: { id: "sample-long", name: LONG_NAME.name, avatar: null },
		addedText: "Tue, Dec 1, 10:00 AM",
		status: "posted",
		canUndo: false,
		undoReason: "locked",
		undoWords: "The bank has already posted this one and reconcile locked it, so it can't be undone.",
	},
];
const RECENT_MANY: RecentlyAdded = { rows: RECENT_ROWS };
const RECENT_ONE: RecentlyAdded = { rows: RECENT_ROWS.slice(0, 1) };
const RECENT_NONE: RecentlyAdded = { rows: [] };

// Made-up Reconcile data for the gallery: a run history with every outcome and an item of each kind.
const RECON_NOW = new Date("2026-12-03T15:00:00Z");
const reconRun = (id: string, startedAt: string, over: Partial<ReconcileSnapshot["runs"][number]> = {}) => ({
	id,
	startedAt,
	mode: "live" as const,
	outcome: "ok" as const,
	matched: 12,
	amountDiffers: 0,
	missing: 0,
	extra: 0,
	pending: 1,
	added: 0,
	updated: 0,
	balanceDiffCents: 0,
	error: null,
	...over,
});
const reconPull = (runId: string, startedAt: string, ok = true) =>
	(["checking", "savings"] as const).map((accountRole) => ({
		id: `${runId}-${accountRole}`,
		runId,
		accountRole,
		pulledAt: startedAt,
		ok,
		itemCount: ok ? 9 : 0,
		pendingCount: 0,
		bankUpdatedOn: ok ? parseIsoDate(startedAt.slice(0, 10)) : null,
	}));
const reconEntry = (id: string, note: string, cents: number, date: string, over = {}) => ({
	id,
	date: parseIsoDate(date),
	amountCents: cents,
	previousAmountCents: null,
	note,
	status: "charged" as const,
	createdBy: null,
	...over,
});
const RECON_PEOPLE = [
	{ id: "sample-1", name: "Sample 1", avatar: "badge-3" as const },
	{ id: "sample-2", name: "Sample 2", avatar: null },
];
const RECON_RUNS = [
	reconRun("g1", "2026-12-03T08:00:00Z", { amountDiffers: 1, extra: 1, added: 1, updated: 1 }),
	reconRun("g2", "2026-12-02T20:00:00Z", { mode: "dry-run" }),
	reconRun("g3", "2026-12-02T14:00:00Z", { outcome: "error", balanceDiffCents: null }),
	reconRun("g4", "2026-12-02T08:00:00Z", { balanceDiffCents: -1_250 }),
];
const RECON_BASE: ReconcileSnapshot = {
	timeZone: "America/New_York",
	mode: "live",
	runs: RECON_RUNS,
	bankAccounts: [],
	pulls: [
		...reconPull("g1", "2026-12-03T08:00:00Z"),
		...reconPull("g3", "2026-12-02T14:00:00Z", false),
		...reconPull("g4", "2026-12-02T08:00:00Z"),
	],
	people: RECON_PEOPLE,
	needsAdmin: {
		amountDiffers: [
			reconEntry("e5", "Sample utility", -9_050, "2026-12-01", { previousAmountCents: -9_000 }),
		],
		dropAsks: [
			{
				id: "drop-ask:e3",
				kind: "drop-ask",
				entryId: "e3",
				actions: ["drop"],
				vanishedOn: parseIsoDate("2026-11-24"),
				days: 9,
				entry: reconEntry("e3", "Sample subscription", -1_200, "2026-11-20", { createdBy: "sample-1" }),
			},
		],
		didntPost: [
			{
				id: "didnt-post:e1",
				kind: "didnt-post",
				entryId: "e1",
				actions: ["still-coming", "skip", "ended"],
				origin: parseIsoDate("2026-11-23"),
				businessDays: 6,
				paycheck: false,
				entry: reconEntry("e1", "Sample service", -2_500, "2026-11-23"),
			},
			{
				id: "didnt-post:e2",
				kind: "didnt-post",
				entryId: "e2",
				actions: ["still-coming", "skip", "ended"],
				origin: parseIsoDate("2026-11-25"),
				businessDays: 5,
				paycheck: true,
				entry: reconEntry("e2", "Sample payroll", 90_000, "2026-11-25", { createdBy: "sample-2" }),
			},
		],
		notAtBank: [
			{
				id: "not-at-bank:e4",
				kind: "not-at-bank",
				entryId: "e4",
				actions: [],
				daysAgo: 8,
				entry: reconEntry("e4", "Sample shop", -1_875, "2026-11-25", { status: "posted" }),
			},
		],
	},
};
const RECON_EMPTY = { amountDiffers: [], dropAsks: [], didntPost: [], notAtBank: [] };
const RECON_CLEAN: ReconcileSnapshot = {
	...RECON_BASE,
	runs: RECON_RUNS.slice(0, 1).map((r) => ({ ...r, amountDiffers: 0, extra: 0 })),
	pulls: reconPull("g1", "2026-12-03T08:00:00Z"),
	needsAdmin: RECON_EMPTY,
};
const RECON_FAILED: ReconcileSnapshot = {
	...RECON_CLEAN,
	runs: [reconRun("g5", "2026-12-03T08:00:00Z", { outcome: "error", balanceDiffCents: null })],
	pulls: reconPull("g5", "2026-12-03T08:00:00Z", false),
};
const RECON_NONE: ReconcileSnapshot = { ...RECON_BASE, runs: [], pulls: [], needsAdmin: RECON_EMPTY };
const RECON_DRY: ReconcileSnapshot = {
	...RECON_BASE,
	mode: "dry-run",
	runs: RECON_RUNS.slice(1),
};
// Bank pulls are off in Settings: a warning in words, and the lists still show what the last live run left.
const RECON_OFF: ReconcileSnapshot = { ...RECON_BASE, mode: "off" };
// Read-only entries only: "Nothing needs you." with the For your information card under it.
const RECON_INFO_ONLY: ReconcileSnapshot = {
	...RECON_BASE,
	needsAdmin: {
		...RECON_EMPTY,
		amountDiffers: RECON_BASE.needsAdmin.amountDiffers,
		notAtBank: RECON_BASE.needsAdmin.notAtBank,
	},
};
// Thirty runs, a minute apart: the history shows 25 and offers Show more.
const RECON_MANY: ReconcileSnapshot = {
	...RECON_CLEAN,
	runs: Array.from({ length: 30 }, (_, i) =>
		reconRun(`m${String(i)}`, new Date(Date.UTC(2026, 11, 3, 8, 0) - i * 3_600_000).toISOString()),
	),
	pulls: [],
};
// "Undo the last reconcile" (MR-370): the offers the card shows, built on the same run as the history above.
const RECON_UNDO_RUN = {
	runId: "g1",
	startedAt: "2026-12-03T08:00:00Z",
	added: 3,
	changed: 2,
};
const RECON_UNDO_READY: ReconcileSnapshot = {
	...RECON_BASE,
	undo: { kind: "ready", run: RECON_UNDO_RUN, revertAdded: 3, revertChanged: 2, leftEdited: 0, leftGone: 0 },
};
const RECON_UNDO_PARTLY: ReconcileSnapshot = {
	...RECON_BASE,
	undo: { kind: "ready", run: RECON_UNDO_RUN, revertAdded: 2, revertChanged: 1, leftEdited: 2, leftGone: 1 },
};
const RECON_UNDO_DONE: ReconcileSnapshot = {
	...RECON_BASE,
	runs: RECON_RUNS.map((r) => (r.id === "g1" ? { ...r, undoneAt: "2026-12-03T09:30:00Z" } : r)),
	undo: { kind: "undone", run: RECON_UNDO_RUN, at: "2026-12-03T09:30:00Z", reverted: 3, leftAlone: 2 },
};
const RECON_UNDO_NOTHING: ReconcileSnapshot = {
	...RECON_BASE,
	undo: { kind: "none", reason: "nothing-left", run: RECON_UNDO_RUN },
};
const RECON_UNDO_OLD: ReconcileSnapshot = { ...RECON_BASE, undo: { kind: "none", reason: "not-recorded" } };
const RECON_UNDO_NEVER: ReconcileSnapshot = { ...RECON_NONE, undo: { kind: "none", reason: "never" } };

// The change history (MR-371): lines are who, what kind of thing and when. No amounts, notes or names.
const reconLine = (
	n: number,
	at: string,
	actor: string | null,
	area: AuditLineFacts["area"],
	verb: AuditLineFacts["verb"],
	noun: AuditLineFacts["noun"],
	counts?: readonly [number, number],
): AuditLineFacts => ({
	id: `a${String(n)}`,
	at,
	actor,
	area,
	verb,
	noun,
	...(counts === undefined ? {} : { counts }),
});
const RECON_LINES: AuditLineFacts[] = [
	reconLine(1, "2026-12-03T09:30:00Z", "sample-1", "reconcile", "undid", "reconcile-run", [3, 2]),
	reconLine(2, "2026-12-03T08:00:00Z", null, "reconcile", "ran", "reconcile-run", [3, 2]),
	reconLine(3, "2026-12-02T22:30:00Z", "sample-2", "lines", "changed", "line"),
	reconLine(4, "2026-12-02T20:00:00Z", null, "reconcile", "failed", "reconcile-run"),
	reconLine(5, "2026-12-02T18:10:00Z", "sample-1", "rules", "added", "alias"),
	reconLine(6, "2026-12-02T16:00:00Z", "sample-1", "settings", "changed", "setting"),
	reconLine(7, "2026-12-02T15:00:00Z", "sample-2", "envelopes", "added", "envelope-move"),
];
const RECON_LINES_MANY: AuditLineFacts[] = Array.from({ length: 40 }, (_, i) =>
	reconLine(
		100 + i,
		new Date(Date.UTC(2026, 11, 3, 8, 0) - i * 3_600_000).toISOString(),
		i % 3 === 0 ? null : "sample-1",
		i % 3 === 0 ? "reconcile" : "lines",
		i % 3 === 0 ? "ran" : "added",
		i % 3 === 0 ? "reconcile-run" : "line",
		i % 3 === 0 ? [1, 0] : undefined,
	),
);
const reconActivity = (
	state: ActivityState,
	over: Partial<ReconcileUi["activity"]> = {},
	filter: AuditFilter = "all",
): ReconcileUi["activity"] => ({
	state,
	view:
		state.kind === "ready"
			? auditHistoryView(
					{ lines: state.lines, total: state.total, hasMore: state.hasMore },
					filter,
					RECON_NOW,
					"America/New_York",
				)
			: undefined,
	people: RECON_PEOPLE,
	onOpen: () => {},
	onFilter: () => {},
	onMore: () => {},
	onRetry: () => {},
	...over,
});
const RECON_ACTIVITY_READY = reconActivity({
	kind: "ready",
	lines: RECON_LINES,
	total: RECON_LINES.length,
	hasMore: false,
	loadingMore: false,
});

const RECON_UI: ReconcileUi = {
	pressed: undefined,
	confirming: undefined,
	notice: undefined,
	pullNotice: undefined,
	pulling: false,
	onPullNow: () => {},
	stale: false,
	onPress: () => {},
	onCancelConfirm: () => {},
	onFilter: () => {},
	onShowMore: () => {},
	onRefresh: () => {},
	undo: { step: "idle", notice: undefined, onAsk: () => {}, onConfirm: () => {}, onCancel: () => {} },
	activity: reconActivity({ kind: "closed" }),
};
// Made-up SimpleFIN settings for the gallery: the status and what the page says after each kind of press.
const SET_STATUS: SimplefinStatus = {
	connected: false,
	key: "ready",
	unreadable: false,
	lastTestAt: null,
	needsRelogin: false,
};
const SET_UI: SettingsUi = {
	token: "",
	tokenError: undefined,
	connecting: false,
	disconnecting: false,
	confirming: false,
	notice: undefined,
	noticeFrom: "connect",
	onToken: () => {},
	onConnect: () => {},
	onAskDisconnect: () => {},
	onCancelDisconnect: () => {},
	onDisconnect: () => {},
};
const SET_FOCUS = { id: "status", seq: 0 } as const;
const setView = (status: SimplefinStatus, ui: Partial<SettingsUi> = {}) => (
	<SettingsView
		state="ready"
		message=""
		status={status}
		ui={{ ...SET_UI, ...ui }}
		focus={SET_FOCUS}
		onRetry={() => {}}
	/>
);

// Made-up connected accounts for the gallery: all fine, and one of each kind of trouble.
const bankAccount = (over: Partial<BankAccountFacts>): BankAccountFacts => ({
	id: "checking",
	name: "Checking",
	institution: "Nevermore Credit Union",
	last4: "1101",
	balanceCents: 421_863,
	balanceAt: "2026-12-03T09:00:00Z",
	state: "ok",
	stuckSince: null,
	...over,
});
const BANK_FINE = [
	bankAccount({}),
	bankAccount({ id: "savings", name: "Savings", last4: "7702", balanceCents: 840_000 }),
	bankAccount({ id: "retirement", name: "Retirement", last4: null, balanceCents: 6_231_000 }),
];
const BANK_TROUBLE = [
	bankAccount({
		id: "card",
		name: "Raven card",
		institution: "Crypt Bank",
		last4: "4404",
		balanceCents: -61_240,
		state: "needs-login",
		stuckSince: "2026-11-27T09:00:00Z",
	}),
	bankAccount({
		id: "college",
		name: "College fund",
		last4: "6606",
		balanceCents: 712_000,
		balanceAt: "2026-11-27T09:00:00Z",
		state: "stuck",
		stuckSince: "2026-11-27T09:00:00Z",
	}),
	...BANK_FINE,
];
const bankView = (accounts: readonly BankAccountFacts[]) =>
	bankAccountsView(accounts, {
		now: new Date("2026-12-03T15:00:00Z"),
		timeZone: "America/Chicago",
		mode: "live",
		pullFailed: false,
	});

const reconView = (snapshot: ReconcileSnapshot, filter: "all" | "dry-run" | "failed" = "all", limit = 25) =>
	reconcilePage(snapshot, RECON_NOW, filter, limit);
const RECON_FOCUS = { id: "status", seq: 0 } as const;

const RECENT_PROPS: Omit<RecentListProps, "recent"> = {
	loading: false,
	error: undefined,
	undoing: undefined,
	notice: undefined,
	noticeSeq: 0,
	onUndo: () => undefined,
	onRetry: () => undefined,
};

/** Made-up move form: two weekly envelopes (and a third) with what each has left, this week. */
const MOVE_PROPS: MoveMoneyViewProps = {
	form: {
		options: [
			{ value: "a", label: "Groceries", leftText: "$120.00 left", leftCents: 12_000 },
			{ value: "b", label: "Shopping", leftText: "$45.50 left", leftCents: 4_550 },
			{ value: "c", label: "Eating out", leftText: "$20.00 over", leftCents: 0 },
		],
		week: { start: parseIsoDate("2026-12-01"), end: parseIsoDate("2026-12-07") },
	},
	askAdmin: "Sample 1",
	from: "",
	to: "",
	amount: "",
	errors: {},
	busy: false,
	notice: undefined,
	noticeSeq: 0,
	focus: undefined,
	onFrom: () => undefined,
	onTo: () => undefined,
	onAmount: () => undefined,
	onSubmit: () => undefined,
};

/** Made-up facts for the Help card: a named admin and a ready-made text link (the number stays in the link). */
const HELP_FACTS: PartnerHelp = {
	admin: { id: "sample-1", name: "Sample 1", known: true },
	viewer: { id: "sample-b", name: "Wednesday", isAdmin: false },
	textAdmin: {
		label: "Text Sample 1",
		message: "Hi Sample 1, I need help with the budget app.",
		smsHref: "sms:?&body=Hi%20Sample%201",
	},
};

/** The demo's two people, as the demo login flips between them (the second has initials, no avatar). */
const LOGIN_PAIR: readonly DemoPerson[] = [
	{ as: "admin", id: "sample-1", name: "Sample 1", avatar: "badge-1" },
	{ as: "member", id: "sample-b", name: "Wednesday", avatar: null },
];
/** A name too long for one line: the button wraps it and grows taller. */
const LOGIN_LONG: readonly DemoPerson[] = [
	{ as: "admin", id: "sample-long", name: LONG_NAME.name, avatar: null },
	{ as: "member", id: "sample-b", name: "Wednesday", avatar: null },
];

/** The demo login as the header has it, flipping between the two people like the real one (without a page change). */
function GalleryLogin({ people }: { people: readonly DemoPerson[] }) {
	const [current, setCurrent] = useState<DemoPerson["as"]>("admin");
	return (
		<DemoLogin
			people={people}
			current={current}
			onChoose={(p) => {
				setCurrent(p.as);
			}}
		/>
	);
}

const DASH_STATES: readonly (readonly [GalleryDashboard, string])[] = [
	["okay", "You're okay, with Groceries over its week"],
	["tight", "It's tight: one day below zero"],
	["bad", "Not okay: a long stretch below zero"],
	["two-stretches", "Not okay: two stretches below zero"],
	["no-paycheck", "Nothing to judge yet: no paycheck is set up"],
	["no-paycheck-overdrawn", "Not okay: no paycheck is set up, but the account is below zero today"],
	["never-read", "Nothing to judge yet: the bank was never read"],
	["dry-run-only", "Nothing to judge yet: only dry-run pulls have worked"],
	["member-never-read", "Nothing to judge yet: Partner's variant, the bank was never read"],
	["stale", "Numbers that may be out of date"],
	["member", "Partner's variant (Bank unavailable)"],
	["dry-run", "A dry-run setting with a failed pull"],
	["no-lender", "No lender's name in Settings: the card says Owed to family"],
	["not-set-up", "Savings, Owed to family and the escrow target not set up"],
	["owed-credit", "More paid back than was owed: the lender owes the household (green, no sign)"],
	["owed-credit-no-lender", "The same with no lender's name: Family owes the household"],
	["owed-paid-off", "Paid off to the cent: Owed to the lender, $0.00, neutral"],
];

/** The dashboard being edited (made-up data, in memory): what is done to it first, and whether saving fails. */
const DASH_EDIT_STATES: readonly {
	readonly title: string;
	readonly steps: readonly EditStep[];
	readonly failSaves?: boolean;
	readonly screen?: EditScreen;
}[] = [
	{ title: "Edit dashboard: off (the button above the cards)", steps: [] },
	{
		title: "Edit dashboard: on, no card picked (the edit bar, Hide on every card and the Hidden cards list)",
		steps: ["edit"],
	},
	{
		title: "Edit dashboard: on, Savings picked (Move, Width and Height for it, and its Hide)",
		steps: ["edit", "pick-savings"],
	},
	{
		title: "Edit dashboard: Savings hidden (Undo, and Add under Hidden cards)",
		steps: ["edit", "hide-savings"],
	},
	{
		title: "Edit dashboard on five columns (a wide window): Hide on every card, one fifth of the row wide",
		steps: ["edit"],
		screen: "five",
	},
	{
		title: "Phone: Savings hidden (its note and Undo where the card was, Hide in every other card's bar)",
		steps: ["edit", "hide-savings"],
		screen: "phone",
	},
	{
		title: "Edit dashboard: a move that couldn't be saved (the layout goes back, the status line says so)",
		steps: ["edit", "move-chart"],
		failSaves: true,
	},
];

const LEDGER_STATES: readonly (readonly [GalleryLedger, string])[] = [
	["default", "Under the cushion on one day: a yellow Danger zone button"],
	["red", "Below zero: a red Danger zone button"],
	["clear", "All clear: no Danger zone, a calm Danger zone line"],
	["locked-day", "A locked day (the day before today, Posted and confirmed by the bank)"],
	["stale", "The ledger with numbers that may be out of date"],
	["empty", "Nothing on the calendar"],
	["member", "The other person's view (a Private note of the viewer's own, the admin's withheld)"],
];

const LEDGER_ADD_STATES: readonly (readonly [GalleryAdd, string])[] = [
	["empty", "Add a transaction: empty, a charge"],
	["errors", "Add a transaction: a mistake on every field"],
	["locked-day", "Add a transaction: a locked day"],
	["income", "Add a transaction: income (the envelope is off, with its reason)"],
	["adding", "Add a transaction: adding (the button is busy)"],
	["added", "Add a transaction: added, with Undo"],
];

/** The tag picker's states (MR-194), after the other form states so their places stay as they were. */
const LEDGER_TAG_STATES: readonly (readonly [GalleryAdd, string])[] = [
	["tags", "Add a transaction: the tag picker under the note, nothing ticked"],
	["tags-picked", "Add a transaction: tags typed in the note show ticked, a word on no list stays text"],
	["tags-none", "Add a transaction: no tags on the list, so no picker"],
];

const LEDGER_EDIT_STATES: readonly (readonly [GalleryEdit, string])[] = [
	["planned", "Edit transaction: a Planned charge (every field, Remove offered)"],
	[
		"pending",
		"Edit transaction: a Pending charge from the bank (its amount is open until it posts, Remove offered)",
	],
	["posted-by-hand", "Edit transaction: Posted by hand, Awaiting the bank (still open, no Remove)"],
	[
		"locked-note",
		"Edit transaction: locked, and it needed a note, seen by a member (Private and the note are open)",
	],
	[
		"locked-no-note",
		"Edit transaction: locked, no note field, seen by a member (Private and the envelope are open)",
	],
	["private-own", "Edit transaction: the viewer's own Private charge"],
	["private-other", "Edit transaction: another person's Private charge (read-only, only they can undo it)"],
	["income", "Edit transaction: income (no envelope, with its reason)"],
	["remove-confirm", "Edit transaction: Remove asks first, with Undo to follow"],
	["errors", "Edit transaction: a mistake on every field"],
	["locked-day", "Edit transaction: moved onto a locked day"],
	["saving", "Edit transaction: saving (the button is busy)"],
	["saved", "Edit transaction: saved, with Undo"],
	["removed", "Edit transaction: removed for good, with Undo"],
	["unlock-ask", "Edit transaction: the admin's Unlock this line asks first"],
	["unlocking", "Edit transaction: unlocking (the button is busy)"],
	[
		"unlocked",
		"Edit transaction: unlocked, open to edit, with Lock it again (the amount and day stay the bank's)",
	],
	["locked-member", "Edit transaction: locked, seen by a member (says who can unlock it, no button)"],
	[
		"locked-admin",
		"Edit transaction: locked, seen by the admin (the envelope and the note are open to fix with no unlock)",
	],
];

/** The "What is it?" type-ahead and the offer after a rename (MR-201, MR-202). */
const LEDGER_ALIAS_ADD_STATES: readonly (readonly [GalleryAdd, string])[] = [
	["type-ahead", "Add a transaction: typing a name, with the browser's list of alias names under the field"],
];

const LEDGER_ALIAS_EDIT_STATES: readonly (readonly [GalleryEdit, string])[] = [
	[
		"rename-add",
		"Edit transaction: the admin renamed a bank line to an alias that exists (offer to add the bank's name to it)",
	],
	["rename-add-ticked", "Edit transaction: the same offer, ticked"],
	["rename-new", "Edit transaction: renamed to a new name (offer to make one alias)"],
	[
		"rename-blocked",
		"Edit transaction: renamed, but the bank's words are another alias's (the offer says why not)",
	],
	["rename-member", "Edit transaction: a member typing a name (the list, and no offer)"],
];

/** The Reorder lines button and bars (made-up data: nothing is saved). */
const LEDGER_REORDER_STATES: readonly (readonly [GalleryLedger, "off" | "on" | "failed", string])[] = [
	["default", "off", "Reorder lines: off (one button above the days)"],
	["default", "on", "Reorder lines: on (a handle, the place and Move up and Move down on each line)"],
	["reordered", "on", "Reorder lines: a day in its own order (Back to the usual order is open)"],
	["default", "failed", "Reorder lines: a move that couldn't be saved (the status line says so)"],
];

const LEDGER_NO_ACTIONS: LedgerActions = {
	go: () => {},
	jumpDanger: () => {},
	pick: () => {},
	typePick: () => {},
	toggleAdd: () => {},
	openAdd: () => {},
	closeAdd: () => {},
	setDirection: () => {},
	setAmount: () => {},
	setNote: () => {},
	setDay: () => {},
	setEnvelope: () => {},
	setPrivate: () => {},
	setOwner: () => {},
	add: () => {},
	undo: () => {},
	openEntry: () => {},
	edit: {
		setAmount: () => {},
		setNote: () => {},
		setDay: () => {},
		setEnvelope: () => {},
		setStatus: () => {},
		setPrivate: () => {},
		setOwner: () => {},
		setRename: () => {},
		save: () => {},
		askRemove: () => {},
		keepIt: () => {},
		removeIt: () => {},
		askUnlock: () => {},
		keepLocked: () => {},
		unlockIt: () => {},
		relockIt: () => {},
		close: () => {},
		undo: () => {},
		dismiss: () => {},
	},
};

const LEDGER_REORDER_ACTIONS: LedgerActions = {
	...LEDGER_NO_ACTIONS,
	reorder: {
		drag: createDragState(),
		toggle: () => {},
		step: () => {},
		onto: () => {},
		onDay: () => {},
		reset: () => {},
		place: { open: () => {}, day: () => {}, position: () => {}, move: () => {}, cancel: () => {} },
	},
};

/** The Move to a day button and form, and a drag in progress (made-up data: nothing is saved). */
const LEDGER_PLACE_STATES: readonly (readonly [
	"open" | "other-day" | "refused" | "same-place" | "locked-line" | "dragging" | "dragging-over-day",
	string,
])[] = [
	["open", "Move to a day: open on a line (Day, Place in the day, Move and Cancel)"],
	["other-day", "Move to a day: another day picked (the end of it is the place)"],
	["same-place", "Move to a day: the pick is where the line already is (Move says why it can't)"],
	["refused", "Move to a day: refused (the reason is in the form)"],
	["locked-line", "Move to a day: a bank-confirmed line stays on its day (the other days are not listed)"],
	["dragging", "Dragging a line: held (dashed outline), over a line of another day (brand outline)"],
	[
		"dragging-over-day",
		"Dragging a line: over the empty part of another day (that day has the brand outline)",
	],
];

/** Each state of the shared envelope widget: made-up facts, a phone or a wide screen (whatever the real one is), open or not. */
const ENVELOPE_STATES: readonly {
	readonly which: GalleryEnvelopes;
	readonly title: string;
	readonly narrow: boolean;
	readonly startOpen: boolean;
}[] = [
	{ which: "week", title: "Phone, collapsed: the toggle and the Open total", narrow: true, startOpen: false },
	{
		which: "week",
		title: "Phone, open: the cards (Partner's page starts here)",
		narrow: true,
		startOpen: true,
	},
	{ which: "week", title: "From 60rem: no toggle, the cards always shown", narrow: false, startOpen: false },
	{ which: "over", title: "Phone, collapsed, an envelope over its week", narrow: true, startOpen: false },
	{ which: "over", title: "Phone, open, an envelope over its week", narrow: true, startOpen: true },
	{
		which: "closed",
		title: "Phone, open, two weekly envelopes closed for the week",
		narrow: true,
		startOpen: true,
	},
	{
		which: "closed",
		title: "Phone, collapsed, two weekly envelopes closed (the Open total leaves them out)",
		narrow: true,
		startOpen: false,
	},
	{
		which: "closed",
		title: "From 60rem: closed for the week, the cards always shown",
		narrow: false,
		startOpen: false,
	},
	{
		which: "closed-over",
		title: "Phone, open, an envelope over its week and closed for it",
		narrow: true,
		startOpen: true,
	},
	{
		which: "no-amount",
		title: "Phone, open, a weekly envelope with no amount",
		narrow: true,
		startOpen: true,
	},
	{
		which: "stale",
		title: "Phone, collapsed, numbers that may be out of date",
		narrow: true,
		startOpen: false,
	},
	{
		which: "stale",
		title: "Phone, open, numbers that may be out of date (dimmed)",
		narrow: true,
		startOpen: true,
	},
	{
		which: "private-owner",
		title: "Phone, open, a private envelope seen by its owner",
		narrow: true,
		startOpen: true,
	},
	{
		which: "private-other",
		title: "Phone, open, a private envelope seen by the other person",
		narrow: true,
		startOpen: true,
	},
	{ which: "empty", title: "No envelopes set up", narrow: true, startOpen: false },
];

/** One envelope widget in a named card, as a page makes it. */
function EnvelopeState({ which, narrow, startOpen }: Omit<(typeof ENVELOPE_STATES)[number], "title">) {
	const titleId = useId();
	return (
		<section class="card spend-envelopes-card" aria-labelledby={useLabelledBy(titleId)}>
			<EnvelopeCardsView
				home={galleryEnvelopes(which)}
				titleId={titleId}
				narrow={narrow}
				{...(startOpen ? { startOpen } : {})}
			/>
		</section>
	);
}

/**
 * One state of a view that the gallery shows several times: a visible caption, which also names the view's landmarks
 * (see StateScope), so a screen reader can tell the copies apart.
 */
/** One state of the Move to a day form or of a drag in progress, on two days of the made-up ledger. */
function GalleryPlaceState({
	mode,
	title,
}: {
	mode: (typeof LEDGER_PLACE_STATES)[number][0];
	title: string;
}) {
	const { view } = galleryLedger("default");
	const days = view.columns.filter((day) => day.order.movable.length >= 1).slice(0, 2);
	const first = days.at(0);
	const second = days.at(1);
	const locked = view.columns.flatMap((day) => day.entries).find((e) => e.lock);
	const held =
		mode === "locked-line" ? locked : first?.entries.find((e) => first.order.movable.includes(e.id));
	const drag = createDragState();
	if (held !== undefined && mode.startsWith("dragging")) drag.dragging.value = held.id;
	if (mode === "dragging") drag.over.value = second?.entries.at(0)?.id;
	if (mode === "dragging-over-day" && second !== undefined) drag.over.value = dayTarget(second.key);
	const own = held === undefined ? undefined : ledgerPlaceForm(view.columns, held.id);
	const pick =
		mode === "open"
			? { position: own?.position === 1 ? 2 : 1 }
			: mode === "other-day" || mode === "refused"
				? { dayKey: second?.key }
				: {};
	const open = mode.startsWith("dragging") || mode === "same-place" ? undefined : held;
	const form =
		held === undefined || open === undefined
			? undefined
			: ledgerPlaceForm(view.columns, held.id, mode === "locked-line" ? {} : pick);
	const withPlace = () => {
		const reorder = LEDGER_REORDER_ACTIONS.reorder;
		if (reorder === undefined) return undefined;
		return {
			drag,
			onStep: reorder.step,
			onOnto: reorder.onto,
			onDay: reorder.onDay,
			onReset: reorder.reset,
			place: {
				onOpen: reorder.place.open,
				onDay: reorder.place.day,
				onPosition: reorder.place.position,
				onMove: reorder.place.move,
				onCancel: reorder.place.cancel,
				openId: held?.id,
				form: mode === "same-place" ? own : form,
				error:
					mode === "refused"
						? `Not moved. ${second?.weekdayText ?? ""} ${second?.dateText ?? ""} is posted and locked, so nothing can be moved onto it. Pick another day.`
						: "",
			},
		};
	};
	return (
		<State title={title}>
			<div class="ledger">
				<div class="ledger-days">
					{days.map((day) => (
						<DayColumn
							key={day.key}
							day={day}
							focused
							onAdd={() => {}}
							onOpenEntry={() => {}}
							reorder={withPlace()}
						/>
					))}
				</div>
			</div>
		</State>
	);
}

function State({ title, children }: { title: string; children: ComponentChildren }) {
	const id = useId();
	return (
		<div class="gallery-state">
			<p class="gallery-state-title" id={id}>
				{title}
			</p>
			<StateScope.Provider value={id}>{children}</StateScope.Provider>
		</div>
	);
}

/**
 * Every component in every state, on one page, so the app CI job checks them all (axe, 44px targets, CSP,
 * largest text, forced colours). Not linked from the app; noindex. Made-up sample data only. `part` (from
 * `/gallery?part=<name>`, see gallery-parts.ts) shows only that part's sections: the same page in pieces the CI scan
 * reads in parallel.
 */
export function Gallery({ part }: { part?: GalleryPartName | undefined } = {}) {
	const sections: readonly string[] | undefined =
		part === undefined ? undefined : GALLERY_PARTS[part].sections;
	const shown = (id: string) => sections === undefined || sections.includes(id);
	const [name, setName] = useState("Weekend market");
	const [note, setNote] = useState("");
	const [choice, setChoice] = useState("weekly");
	const [when, setWhen] = useState("today");
	const [day, setDay] = useState("2026-12-03");
	const [presses, setPresses] = useState(0);

	useEffect(() => {
		document.title = "Component gallery";
		const meta = document.createElement("meta");
		meta.name = "robots";
		meta.content = "noindex";
		document.head.append(meta);
		return () => {
			meta.remove();
		};
	}, []);

	return (
		<>
			<h1 class="page-title">
				{part === undefined ? "Component gallery" : `Component gallery: ${GALLERY_PARTS[part].title}`}
			</h1>

			{shown("g-buttons") && (
				<section class="card gallery-section" aria-labelledby="g-buttons">
					<h2 id="g-buttons">Buttons</h2>
					<div class="gallery-row">
						<Button
							onPress={() => {
								setPresses((n) => n + 1);
							}}
						>
							Save
						</Button>
						<Button variant="secondary" onPress={() => {}}>
							Cancel
						</Button>
					</div>
					<div class="gallery-row">
						<Button onPress={() => {}} unavailableReason="Fill in a name first.">
							Add it
						</Button>
					</div>
					<div class="gallery-row">
						<LinkButton href="sms:?&body=Hello">Text a friend</LinkButton>
						<LinkButton href="/" variant="primary">
							Go home
						</LinkButton>
					</div>
					<p>Pressed {presses} times.</p>
				</section>
			)}

			{shown("g-fields") && (
				<section class="card gallery-section" aria-labelledby="g-fields">
					<h2 id="g-fields">Fields</h2>
					<TextField label="List name" value={name} onInput={setName} autoComplete="off" />
					<TextField
						label="Note"
						hint="Optional. Shown under the entry."
						value={note}
						onInput={setNote}
						autoComplete="off"
					/>
					<TextField
						label="Store"
						value=""
						onInput={() => {}}
						error="Type a store name."
						autoComplete="off"
					/>
					<TextField
						label="Amount"
						hint="Dollars and cents, like 12.50."
						value=""
						onInput={() => {}}
						error="Type an amount."
						inputMode="decimal"
						autoComplete="off"
					/>
					<ChoiceField
						legend="When?"
						value={when}
						onChange={setWhen}
						options={[
							{ value: "today", label: "Today" },
							{ value: "pick", label: "Pick a day" },
						]}
					/>
					<DateField label="Which day?" value={day} onInput={setDay} min="2026-11-05" max="2027-04-02" />
					<DateField label="Another day" value="" onInput={() => {}} error="Pick a day." />
					<TextField label="Short note" value="" onInput={() => {}} maxLength={20} autoComplete="off" />
					<SelectField
						label="How often"
						hint="Pick the closest."
						value={choice}
						onChange={setChoice}
						options={[
							{ value: "weekly", label: "Every week" },
							{ value: "monthly", label: "Every month" },
							{ value: "once", label: "Just once" },
						]}
					/>
				</section>
			)}

			{shown("g-answers") && (
				<section class="card gallery-section" aria-labelledby="g-answers">
					<h2 id="g-answers">Answer cards</h2>
					<AnswerCard tone="good" heading="Yes" level={3}>
						<p>There's room for this one.</p>
					</AnswerCard>
					<AnswerCard tone="tight" heading="Check first" level={3}>
						<p>It fits, but it's close.</p>
					</AnswerCard>
					<AnswerCard tone="bad" heading="Not right now" level={3}>
						<p>Try again after the next payday.</p>
					</AnswerCard>
					<AnswerCard tone="neutral" heading="Not sure" level={3}>
						<p>It's too far ahead to say.</p>
					</AnswerCard>
					<AnswerCard tone="tight" icon="question" heading="Ask someone" level={3}>
						<p>Same colour as a warning, with a question mark.</p>
					</AnswerCard>
				</section>
			)}

			{shown("g-banners") && (
				<section class="card gallery-section" aria-labelledby="g-banners">
					<h2 id="g-banners">Banners</h2>
					<Banner tone="info" title="New: weekly summary">
						<p>It's on the home page.</p>
					</Banner>
					<Banner tone="good" title="Saved">
						<p>It's in the list now.</p>
					</Banner>
					<Banner tone="caution" title="Numbers may be out of date">
						<p>The last update was a while ago.</p>
					</Banner>
					<Banner tone="bad" title="Couldn't save">
						<p>Check the connection and try again.</p>
					</Banner>
				</section>
			)}

			{shown("g-links") && (
				<section class="card gallery-section" aria-labelledby="g-links">
					<h2 id="g-links">Footer link</h2>
					<FooterLink href="/">Back to home</FooterLink>
					<div class="gallery-row">
						<AppLink href="/gallery" current class="hb-footer-link">
							Link to this page
						</AppLink>
						<AppLink href="/dashboard" class="hb-footer-link">
							Link inside the app
						</AppLink>
						<LinkButton href="/dashboard" internal>
							Link button inside the app
						</LinkButton>
					</div>
				</section>
			)}

			{shown("g-people") && (
				<section class="card gallery-section" aria-labelledby="g-people">
					<h2 id="g-people">People</h2>
					<p>An avatar is decoration: the name is always written beside it.</p>
					<ul class="gallery-row">
						{AVATAR_PEOPLE.map((p) => (
							<li key={p.id}>
								<AvatarName person={p} />
							</li>
						))}
					</ul>
					<p>No avatar picked: initials, in a colour chosen from the person.</p>
					<ul class="gallery-row">
						{INITIALS_PEOPLE.map((p) => (
							<li key={p.id}>
								<AvatarName person={p} />
							</li>
						))}
					</ul>
					<p>
						The palette: each colour carries the person's initials, so no one is told apart by colour alone.
					</p>
					<ul class="gallery-row">
						{COLOUR_PEOPLE.map((p) => (
							<li key={p.id}>
								<AvatarName person={p} />
							</li>
						))}
					</ul>
					<p>The animals and shapes added with the colour picker, each on a picked colour.</p>
					<ul class="gallery-row">
						{NEW_ICON_PEOPLE.map((p) => (
							<li key={p.id}>
								<AvatarName person={p} />
							</li>
						))}
					</ul>
					<p>An uploaded picture instead of a colour and an icon: round, with the same ring.</p>
					<p>
						<AvatarName person={PICTURE_PERSON} />
					</p>
					<p>
						<AvatarName person={LONG_NAME} />
					</p>
				</section>
			)}

			{shown("g-money") && (
				<section class="gallery-section" aria-labelledby="g-money">
					<h2 id="g-money">Money</h2>
					<MoneyGallery />
				</section>
			)}

			{shown("g-header") && (
				<section class="gallery-section" aria-labelledby="g-header">
					<h2 id="g-header">Sidebar: the flat page list, the Account link and the demo login</h2>
					<p>
						The pages are one flat list in a sidebar: no groups, nothing to open or close. The page you are on
						has a bar at its left edge and bold words. A page with a count draws a badge after its name. At
						the foot is one plain link to the Account page (the avatar, the name and a second line); the
						Account page lists the admin's editors, Settings, Help and Log out. From 74rem the sidebar is a
						column beside the page; below it the header's "Menu" button opens the same sidebar as a panel over
						the left of the screen. The demo login is one button, "Logged in as" and the name, with the avatar
						after the name; pressing it flips to the other person and back.
					</p>
					{sidebarStates().map(([title, view]) => (
						<State key={title} title={title}>
							{view}
						</State>
					))}
					{tabBarStates().map(([title, view]) => (
						<State key={title} title={title}>
							{view}
						</State>
					))}
					<State title="Demo login as a person with an avatar (press it to flip)">
						<GalleryLogin people={LOGIN_PAIR} />
					</State>
					<State title="Demo login with a name too long for one line">
						<GalleryLogin people={LOGIN_LONG} />
					</State>
				</section>
			)}

			{shown("g-recent") && (
				<section class="gallery-section" aria-labelledby="g-recent">
					<h2 id="g-recent">Recently added states</h2>
					<p>
						Empty, one row, many rows (one Undo, a row that isn't theirs, a locked one), loading, an error,
						and the words after an Undo.
					</p>
					<State title="Nothing added lately">
						<RecentList headingLevel={3} recent={RECENT_NONE} {...RECENT_PROPS} />
					</State>
					<State title="One row, with Undo">
						<RecentList headingLevel={3} recent={RECENT_ONE} {...RECENT_PROPS} />
					</State>
					<State title="Many rows (Undo, not theirs, locked, changed, private)">
						<RecentList headingLevel={3} recent={RECENT_MANY} {...RECENT_PROPS} />
					</State>
					<State title="Many rows, the list updating">
						<RecentList headingLevel={3} recent={RECENT_MANY} {...RECENT_PROPS} loading={true} />
					</State>
					<State title="Many rows, the update failed">
						<RecentList
							headingLevel={3}
							recent={RECENT_MANY}
							{...RECENT_PROPS}
							error="Couldn't reload the list. Check the connection and try again."
						/>
					</State>
					<State title="One row, an Undo refused">
						<RecentList
							headingLevel={3}
							recent={RECENT_ONE}
							{...RECENT_PROPS}
							undoing="sample-1"
							notice={{
								kind: "undo-refused",
								text: "This one changed after it was added, so it can't be undone here.",
							}}
						/>
					</State>
					<State title="Nothing added lately, after an Undo">
						<RecentList
							headingLevel={3}
							recent={RECENT_NONE}
							{...RECENT_PROPS}
							notice={{ kind: "undone", text: "Undone. The entry is archived, not deleted." }}
						/>
					</State>
				</section>
			)}

			{shown("g-spend-tax") && (
				<section class="gallery-section" aria-labelledby="g-spend-tax">
					<h2 id="g-spend-tax">Can I spend this? with sales tax</h2>
					<p>
						The form with its "No sales tax on this" box, then the answer with the price, the sales tax and
						the total: tax added, the box ticked, a household with no tax, the tax tipping a purchase over its
						envelope, a No, an amount that can't be read, and a purchase the app can't check.
					</p>
					{spendTaxStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-move") && (
				<section class="gallery-section" aria-labelledby="g-move">
					<h2 id="g-move">Move money states</h2>
					<p>
						Empty, filled in, every field wrong at once, a move on its way, the words after a move, a refusal,
						a server that can't be reached, and nothing to move between.
					</p>
					<State title="Empty form">
						<MoveMoneyView {...MOVE_PROPS} />
					</State>
					<State title="Filled in">
						<MoveMoneyView {...MOVE_PROPS} from="a" to="b" amount="12.50" />
					</State>
					<State title="Every field wrong at once">
						<MoveMoneyView
							{...MOVE_PROPS}
							from="b"
							to="b"
							amount="0"
							errors={{
								from: "Pick the envelope to take it from.",
								to: "Pick a different envelope to put it in.",
								amount: "Enter an amount more than $0.",
							}}
						/>
					</State>
					<State title="A move on its way">
						<MoveMoneyView {...MOVE_PROPS} from="a" to="b" amount="12.50" busy={true} />
					</State>
					<State title="After a move">
						<MoveMoneyView
							{...MOVE_PROPS}
							notice={{ kind: "moved", text: "Moved $12.50 from Groceries to Shopping." }}
						/>
					</State>
					<State title="A refused move">
						<MoveMoneyView
							{...MOVE_PROPS}
							from="b"
							to="a"
							amount="50"
							notice={{
								kind: "refused",
								problems: ["Numbers may be out of date, so nothing was moved."],
							}}
						/>
					</State>
					<State title="A server that can't be reached">
						<MoveMoneyView
							{...MOVE_PROPS}
							from="a"
							to="b"
							amount="5"
							notice={{ kind: "error", text: "Couldn't reach the server, so nothing was moved. Try again." }}
						/>
					</State>
					<State title="Nothing to move between">
						<MoveMoneyView
							{...MOVE_PROPS}
							form={{ ...MOVE_PROPS.form, options: MOVE_PROPS.form.options.slice(0, 1) }}
						/>
					</State>
				</section>
			)}

			{shown("g-reconcile") && (
				<section class="gallery-section" aria-labelledby="g-reconcile">
					<h2 id="g-reconcile">Bank page states</h2>
					<p>
						Items waiting (every kind), only entries to read, bank pulls off in Settings, a long history with
						Show more (and with every run shown), a clean run, no runs yet, a failed latest pull, a dry-run
						setting with a filtered history, Drop this? asking first, the words after a press (done, refused,
						a problem), a button on its way, a list that may be out of date, Undo the last reconcile (ready,
						asking first, on its way, done, partly skipped, refused, a problem and every reason for nothing to
						undo), the change history (a short list, Show more, an empty area, loading, an error), loading and
						an error.
					</p>
					<State title="Connected accounts, all up to date">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_CLEAN)}
							bank={bankView(BANK_FINE)}
							ui={RECON_UI}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Accounts in trouble">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_BASE)}
							bank={bankView(BANK_TROUBLE)}
							ui={RECON_UI}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="No connected accounts yet">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_NONE)}
							bank={bankView([])}
							ui={RECON_UI}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Items waiting, every kind">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_BASE)}
							ui={RECON_UI}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Only entries to read">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_INFO_ONLY)}
							ui={RECON_UI}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="A long history with Show more">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_MANY)}
							ui={RECON_UI}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="A long history, every run shown">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_MANY, "all", 50)}
							ui={RECON_UI}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="A clean run">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_CLEAN)}
							ui={RECON_UI}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="No runs yet">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_NONE)}
							ui={RECON_UI}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="A failed latest pull">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_FAILED)}
							ui={RECON_UI}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Dry-run setting, filtered history">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_DRY, "dry-run")}
							ui={RECON_UI}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Bank pulls are off in Settings">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_OFF)}
							ui={RECON_UI}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="After Pull now: the bank didn't answer">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_BASE)}
							ui={{
								...RECON_UI,
								pullNotice: {
									kind: "problem",
									text: "The bank didn't answer, so nothing changed.",
								},
							}}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Drop this? asking first">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_BASE)}
							ui={{ ...RECON_UI, confirming: "drop-ask:e3" }}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="After Skip: done">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_BASE)}
							ui={{
								...RECON_UI,
								notice: {
									kind: "done",
									text: "Skipped. It's archived, not deleted, and the item it came from carries on.",
								},
							}}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="After a refusal">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_BASE)}
							ui={{
								...RECON_UI,
								notice: {
									kind: "refused",
									text: "That item isn't waiting on you any more. Reload the page.",
								},
							}}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="After a problem">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_BASE)}
							ui={{
								...RECON_UI,
								notice: {
									kind: "problem",
									text: "Couldn't reach the server, so nothing changed. Try again.",
								},
							}}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="A button on its way">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_BASE)}
							ui={{
								...RECON_UI,
								pressed: { itemId: "didnt-post:e1", action: "skip" },
								notice: { kind: "working", text: "Saving…" },
							}}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="A list that may be out of date">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_BASE)}
							ui={{ ...RECON_UI, stale: true }}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Undo the last reconcile: ready">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_UNDO_READY)}
							ui={RECON_UI}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Undo: asking first">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_UNDO_READY)}
							ui={{ ...RECON_UI, undo: { ...RECON_UI.undo, step: "confirming", notice: undefined } }}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Undo: asking first, some lines will be left alone">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_UNDO_PARTLY)}
							ui={{ ...RECON_UI, undo: { ...RECON_UI.undo, step: "confirming", notice: undefined } }}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Undo: on its way">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_UNDO_READY)}
							ui={{
								...RECON_UI,
								undo: { ...RECON_UI.undo, step: "working", notice: { kind: "working", text: "Undoing…" } },
							}}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Undo: done, some lines left alone">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_UNDO_DONE)}
							ui={{
								...RECON_UI,
								undo: {
									...RECON_UI.undo,
									step: "idle",
									notice: {
										kind: "done",
										text: "Undone. 3 lines taken back. 2 lines were edited since, so they were left alone.",
									},
								},
							}}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Undo: refused, already undone">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_UNDO_DONE)}
							ui={{
								...RECON_UI,
								undo: {
									...RECON_UI.undo,
									step: "idle",
									notice: { kind: "refused", text: "That run was already undone." },
								},
							}}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Undo: couldn't reach the server">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_UNDO_READY)}
							ui={{
								...RECON_UI,
								undo: {
									...RECON_UI.undo,
									step: "confirming",
									notice: {
										kind: "problem",
										text: "Couldn't reach the server, so nothing changed. Try again.",
									},
								},
							}}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Undo: nothing left to take back">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_UNDO_NOTHING)}
							ui={RECON_UI}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Undo: the last run is from before Undo existed">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_UNDO_OLD)}
							ui={RECON_UI}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Undo: nothing has been written yet">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_UNDO_NEVER)}
							ui={RECON_UI}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Activity: who changed what">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_CLEAN)}
							ui={{ ...RECON_UI, activity: RECON_ACTIVITY_READY }}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Activity: a long list with Show more">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_CLEAN)}
							ui={{
								...RECON_UI,
								activity: reconActivity({
									kind: "ready",
									lines: RECON_LINES_MANY.slice(0, 25),
									total: 40,
									hasMore: true,
									loadingMore: false,
								}),
							}}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Activity: every change shown">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_CLEAN)}
							ui={{
								...RECON_UI,
								activity: reconActivity({
									kind: "ready",
									lines: RECON_LINES_MANY.slice(0, 7),
									total: 7,
									hasMore: false,
									loadingMore: false,
								}),
							}}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Activity: nothing in this area">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_CLEAN)}
							ui={{
								...RECON_UI,
								activity: reconActivity(
									{ kind: "ready", lines: [], total: 0, hasMore: false, loadingMore: false },
									{},
									"rules",
								),
							}}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Activity: loading">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_CLEAN)}
							ui={{ ...RECON_UI, activity: reconActivity({ kind: "loading" }) }}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Activity: couldn't load">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_CLEAN)}
							ui={{
								...RECON_UI,
								activity: reconActivity({
									kind: "error",
									message: "Can't load the change history right now. Check the connection and try again.",
								}),
							}}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Activity: the next page couldn't be read">
						<ReconcileView
							state="ready"
							message=""
							view={reconView(RECON_CLEAN)}
							ui={{
								...RECON_UI,
								activity: reconActivity({
									kind: "ready",
									lines: RECON_LINES,
									total: 40,
									hasMore: true,
									loadingMore: false,
									problem: "Can't load the change history right now. Check the connection and try again.",
								}),
							}}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="Loading">
						<ReconcileView
							state="loading"
							message=""
							view={undefined}
							ui={RECON_UI}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="An error">
						<ReconcileView
							state="error"
							message="Can't load the Bank page right now. Check the connection and try again."
							view={undefined}
							ui={RECON_UI}
							focus={RECON_FOCUS}
							onRetry={() => {}}
						/>
					</State>
				</section>
			)}

			{shown("g-settings") && (
				<section class="gallery-section" aria-labelledby="g-settings">
					<h2 id="g-settings">Settings page states</h2>
					<p>
						Not connected, a token on its way, connected, Disconnect asking first, the words after a press
						(connected, a token already used, SimpleFIN not reachable, a call that failed), the encryption key
						missing or unusable, a saved connection the key can't open, loading and an error. The connection
						itself is never on screen: only whether there is one.
					</p>
					<State title="Not connected">{setView(SET_STATUS)}</State>
					<State title="A token on its way">
						{setView(SET_STATUS, {
							token: "(pasted)",
							connecting: true,
							notice: { kind: "working", text: "Connecting…" },
						})}
					</State>
					<State title="Connected">{setView({ ...SET_STATUS, connected: true })}</State>
					<State title="Disconnect asking first">
						{setView({ ...SET_STATUS, connected: true }, { confirming: true })}
					</State>
					<State title="After connecting">
						{setView({ ...SET_STATUS, connected: true }, { notice: { kind: "connected" } })}
					</State>
					<State title="After disconnecting">
						{setView(SET_STATUS, { notice: { kind: "disconnected" } })}
					</State>
					<State title="A token that was already used">
						{setView(SET_STATUS, {
							notice: {
								kind: "refused",
								reason: "already-used",
								text: SIMPLEFIN_REFUSAL_WORDS["already-used"],
							},
						})}
					</State>
					<State title="SimpleFIN not reachable">
						{setView(SET_STATUS, {
							notice: { kind: "refused", reason: "unreachable", text: SIMPLEFIN_REFUSAL_WORDS.unreachable },
						})}
					</State>
					<State title="A call that failed">
						{setView(SET_STATUS, {
							notice: { kind: "problem", text: "Couldn't reach the server, so nothing changed. Try again." },
						})}
					</State>
					<State title="An empty paste">
						{setView(SET_STATUS, { tokenError: "Paste the setup token first." })}
					</State>
					<State title="No encryption key">{setView({ ...SET_STATUS, key: "missing" })}</State>
					<State title="An encryption key that can't be used">
						{setView({ ...SET_STATUS, key: "invalid" })}
					</State>
					<State title="A saved connection the key can't open">
						{setView({ ...SET_STATUS, unreadable: true })}
					</State>
					<State title="Loading">
						<SettingsView
							state="loading"
							message=""
							status={undefined}
							ui={SET_UI}
							focus={SET_FOCUS}
							onRetry={() => {}}
						/>
					</State>
					<State title="An error">
						<SettingsView
							state="error"
							message="Can't load the SimpleFIN settings right now. Check the connection and try again."
							status={undefined}
							ui={SET_UI}
							focus={SET_FOCUS}
							onRetry={() => {}}
						/>
					</State>
				</section>
			)}

			{shown("g-account") && (
				<section class="gallery-section" aria-labelledby="g-account">
					<h2 id="g-account">Account page states</h2>
					<p>
						Who is signed in and their role, the lists of pages it leads to (the admin's Manage list and
						Settings; Help for everyone), then Log out and how to switch person on the real app (as the admin
						and as a Member), the demo (no login, no Log out) and a setup with no login at all. Then the
						person's own details: name, picture, phone and cards, with every mistake, question and answer.
					</p>
					<State title="The real app, the admin">
						<AccountPage facts={{ ...ACCOUNT_REAL, role: "admin" }} links={accountLinks(routes, "admin")} />
					</State>
					<State title="The real app, a Member">
						<AccountPage
							facts={{ ...ACCOUNT_REAL, person: ACCOUNT_MEMBER, role: "member" }}
							links={accountLinks(routes, "member")}
						/>
					</State>
					<State title="The demo: no Log out, the demo's own switch explained">
						<AccountPage facts={{ ...ACCOUNT_REAL, signOutUrl: undefined, demo: true }} />
					</State>
					<State title="A setup with no login: no Log out">
						<AccountPage facts={{ ...ACCOUNT_REAL, signOutUrl: undefined }} />
					</State>
					<State title="A long name">
						<AccountPage facts={{ ...ACCOUNT_REAL, person: LONG_NAME }} />
					</State>
					{accountStates().map(([title, node]) => (
						<State key={title} title={`Your details: ${title}`}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-setup") && (
				<section class="gallery-section" aria-labelledby="g-setup">
					<h2 id="g-setup">Household setup states</h2>
					<p>
						The admin's first-run wizard, one step at a time: Welcome and who is in the household, the bank,
						paydays, envelopes, settings and the summary, each with nothing done, done and with mistakes, then
						saving, saved, someone else's change and a list that may be out of date. Then the Finish setting
						up notice on Can I spend this? and the dashboard, and what a Member is shown.
					</p>
					{setupStates().map(([title, node]) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
					{setupBannerStates().map(([title, node]) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-find") && (
				<section class="gallery-section" aria-labelledby="g-find">
					<h2 id="g-find">Find and fix states</h2>
					<p>
						The admin's panel on the Ledger: the results with nothing picked, searching, an error, no match, a
						mistake in the form, more lines to show, lines picked, an envelope chosen, none chosen, the
						question before fixing, fixing, fixed, some skipped, undone, a call that failed and a list that
						may be out of date.
					</p>
					{findStates().map(([title, node]) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-search") && (
				<section class="gallery-section" aria-labelledby="g-search">
					<h2 id="g-search">Search the Ledger states</h2>
					<p>
						The Ledger's Search page: nothing searched yet, searching, a call that failed, the matches by day,
						more to show, loading more, a failed load of more, no match, no transactions at all, More filters
						with every field filled in, one mistake and two (with the summary).
					</p>
					{searchStates().map(([title, node]) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-aliases") && (
				<section class="gallery-section" aria-labelledby="g-aliases">
					<h2 id="g-aliases">Aliases page states</h2>
					<p>
						The list (with rows that need fixing, a filter, none shown and none at all), the add and edit form
						(nothing typed, every field wrong, what its words would catch: becomes, another alias wins, a tie,
						a money movement wins), a save on its way, after saving, a refusal, Remove asking first, after
						removing, a row already gone, a call that failed, a list that may be out of date, every answer of
						Try a bank line, loading and an error.
					</p>
					{aliasesStates().map(([title, node]) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-tidy") && (
				<section class="gallery-section" aria-labelledby="g-tidy">
					<h2 id="g-tidy">Tidy up with Bob states</h2>
					<p>
						On the Aliases page: idle (what is sent, and that it only suggests), Bob reading, resting, the
						model not available, an answer that couldn't be read, the server not reached, nothing to tidy (the
						last batch, and with more batches left), the suggestions (nothing ticked, some ticked with one
						that can't be applied, one left, a check that couldn't run), checking, the summary (with a group
						refused, and with nothing to apply), applying, and done (more waiting, a next batch, and some
						groups left undone).
					</p>
					{tidyStates().map(([title, node]) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-cleanup") && (
				<section class="gallery-section" aria-labelledby="g-cleanup">
					<h2 id="g-cleanup">Merchant cleanup states</h2>
					<p>
						The wizard on the Merchant cleanup page: loading and couldn't load, a step (nothing typed, a name
						and words typed with "also apply" ticked, a place that exists picked, the fields refused, no place
						picked), Bob's name idea (a chip, reading, resting, no idea), saving, saved with the next step, a
						save that failed, a skipped and a saved step seen again, the last step, a single name, the end,
						nothing to clean up and only names an alias can't fix.
					</p>
					{cleanupStates().map(([title, node]) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-cards") && (
				<section class="gallery-section" aria-labelledby="g-cards">
					<h2 id="g-cards">Cards page states</h2>
					<p>
						The list as compact rows and as a table (with rows that need fixing, ended cards shown, a filter,
						Show with nothing to show, none shown and none at all), the add and change form (nothing typed,
						every field wrong, ready, with its heads-up and its End or remove section, beside the table), a
						save on its way, after saving, a refusal, the End box in the form (a card in use, one with a last
						day, a day that isn't allowed), after ending, Remove asking first, after removing, a card that
						changed, a call that failed, a list that may be out of date, every answer of the look-up, loading
						and an error.
					</p>
					{cardsStates().map(([title, node]) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-tags") && (
				<section class="gallery-section" aria-labelledby="g-tags">
					<h2 id="g-tags">Tags page states</h2>
					<p>
						The list as compact rows and as a table (with words from notes to add, rows that need fixing,
						archived tags shown, a filter, Show with nothing to show, none shown, every tag archived and none
						at all), the add and change form (nothing typed, every field wrong, a word that already means
						something, ready, from a word in notes, the name fixed, beside the table), a save on its way,
						after saving, a refusal, Archive asking first, an archived tag with Restore, after archiving and
						restoring, a tag that changed, a call that failed, a list that may be out of date, loading and an
						error.
					</p>
					{tagsStates().map(([title, node]) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-recurring") && (
				<section class="gallery-section" aria-labelledby="g-recurring">
					<h2 id="g-recurring">Recurring items page states</h2>
					<p>
						The list (with ended items shown, none yet, rows that need fixing, a filter, none shown), the add
						and edit form (nothing typed, every field wrong, a new amount that ends the old row and starts a
						new one, a name-only change, an item that has not begun, entries already placed), a save on its
						way, after saving, a refusal, the End box, Remove asking first, after removing, an item that
						changed first or is already gone, a call that failed, a list that may be out of date, loading and
						an error.
					</p>
					{recurringStates().map(([title, node]) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-values") && (
				<section class="gallery-section" aria-labelledby="g-values">
					<h2 id="g-values">Settings editor states</h2>
					<p>
						The list of sections (Money, Bank, Jobs, People, Words the app looks for, Household, then the
						risky changes), each with a one-line sum-up and a flag when something needs a value or a look;
						each section open (a phone shows it as a page of its own with Back, a wide screen beside the list)
						with every key's value in force, history and what waits for a day; Find a setting (a match, no
						match, a missing setting that stays); the connection in Bank and Disconnect with the risky changes
						(asking first, and a Disconnect that failed); the change form (a good change from today and from a
						later day, every kind of mistake in words, two mistakes at once with the error summary, a fixed
						list, the hours, the admin's number that is never shown whole); going live asking first; a save on
						its way, after saving, a refusal, someone changing it first, a key that isn't offered, a call that
						failed, rows that may be out of date, required settings with no value, loading and an error.
					</p>
					{valuesStates().map(([title, node]) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-envelopes-page") && (
				<section class="gallery-section" aria-labelledby="g-envelopes-page">
					<h2 id="g-envelopes-page">Envelopes page states</h2>
					<p>
						The list (open, closed and the weekly envelopes, every status; a Member's view of it, with the
						Admin's private envelope as a row with only its amount, spent and left, and the Admin's view, with
						a Member's private envelope the same way), the add and edit form (nothing typed, filled in, a
						fund, every field wrong, a tag that is taken, a save on its way, a total under what is spent, a
						closed envelope), after adding, saving, closing and reopening, a refusal, an envelope that changed
						first, one already gone, one that can't be changed, Close asking first, a call that failed, a list
						that may be out of date, loading and an error.
					</p>
					{envelopeEditorStates().map(([title, node]) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-weekly-amount") && (
				<section class="gallery-section" aria-labelledby="g-weekly-amount">
					<h2 id="g-weekly-amount">Weekly amount states</h2>
					<p>
						The weekly envelopes with a Change amount button for the admin (a change waiting for a later week
						named in words), the same as a table, a Member's view with no buttons, the form (nothing typed, a
						change waiting, the amount wrong, every field wrong, an amount under what is spent, beside the
						table), a save on its way, after saving, a refusal, an envelope that changed first and a call that
						failed.
					</p>
					{weeklyAmountStates().map(([title, node]) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-sale-events") && (
				<section class="gallery-section" aria-labelledby="g-sale-events">
					<h2 id="g-sale-events">Sale events states</h2>
					<p>
						The Sale events section of the Envelopes page: loading, a list that could not be read, empty (for
						the admin and a member), a sale on now, one coming, one closed with a leftover and one over its
						budget, the form (blank, filled in, wrong, a word that clashes over the days, changing a saved
						sale), a save on its way, after saving, a refusal, a sale that changed first and a call that
						failed.
					</p>
					{saleEventsStates().map(([title, node]) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-envelope-charges") && (
				<section class="gallery-section" aria-labelledby="g-envelope-charges">
					<h2 id="g-envelope-charges">Envelope charges states</h2>
					<p>
						The page an envelope card opens: its week (or its own dates) with the totals, the lines counted in
						them with their day, owner, status and amount (money out red with a minus sign, money in green
						with none), the lines that are listed apart because they are not counted (a refund on a weekly
						envelope, a line dated later), a rolled charge in the week it was spent, another person's private
						line, a custom envelope, a fund, another person's private envelope (totals only), over budget,
						nothing counted, not found, loading and an error.
					</p>
					{envelopeChargesStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-insights") && (
				<section class="gallery-section" aria-labelledby="g-insights">
					<h2 id="g-insights">Insights widget states</h2>
					<p>
						Each of the five dashboard widgets (Highlights, This month vs last month, Spend by envelope, Top
						stores, Last few months) with four months of figures, loading, an error with Try again and "not
						enough history yet"; and the one-month and part-way histories where they change what is said; and
						Last few months set to 3 and to 12 months.
					</p>
					{insightsStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-year-review") && (
				<section class="gallery-section" aria-labelledby="g-year-review">
					<h2 id="g-year-review">Year in review page states</h2>
					<p>
						The page for a full year (the numbers, the seven insights each with its sentence first and its
						figures under it, spending by envelope, top stores and what the funds saved), a history that began
						part-way, the hours a week not set, one month on record, no history yet, a past year, loading, an
						error with Try again, and the year picker while another year loads. After them, the dashboard's
						Year in review card: figures, a history that began part-way, the hours not set, not enough history
						yet, loading and an error with Try again.
					</p>
					{yearReviewStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-net-worth") && (
				<section class="gallery-section" aria-labelledby="g-net-worth">
					<h2 id="g-net-worth">Net worth card states</h2>
					<p>
						The dashboard's Net worth card: the demo household with its month ends, a first day with a balance
						missing and another old, a total below zero, nothing to add up, loading and an error with Try
						again.
					</p>
					{netWorthStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-breakdown") && (
				<section class="gallery-section" aria-labelledby="g-breakdown">
					<h2 id="g-breakdown">Spending breakdown page states</h2>
					<p>
						The page that turns one fund or one tag into a PDF to send: nothing picked, a fund with its lines,
						a tag with money that came back and notes, a PDF ready to download or share, a pick that is gone,
						days the wrong way round, loading and an error with Try again.
					</p>
					{breakdownStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-recap") && (
				<section class="gallery-section" aria-labelledby="g-recap">
					<h2 id="g-recap">Monthly recap page states</h2>
					<p>
						The page for a full recap (the month against the average of the six before it, by envelope and
						store, Flex and who spent it), one person only, the household's own spending only, a month still
						going, a short history, not enough earlier months to compare, a history that began part-way,
						nothing spent, no history for the month, loading, an error with Try again, and another month while
						the pickers stay.
					</p>
					{recapStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-report") && (
				<section class="gallery-section" aria-labelledby="g-report">
					<h2 id="g-report">Report a problem page states</h2>
					<p>
						A first visit with the page filled in, none to fill in, words typed, near and at the limit, Send
						pressed with nothing typed, sending, sent with the number it was logged under, too many reports
						this hour, GitHub not taking it, no connection, not set up (found on load and when sending) and
						the demo.
					</p>
					{reportStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-bob") && (
				<section class="gallery-section" aria-labelledby="g-bob">
					<h2 id="g-bob">Ask Bob states</h2>
					<p>
						The box under a page's heading (Can I spend this?, Dashboard, Lynx Ledger, Envelopes): idle with
						its suggested questions in a shut fold, the fold open, the questions loading or failing, a
						question typed or near the length limit, Ask pressed with nothing typed, Bob thinking, an answer,
						a multi-line answer, a suggestion at each step from offered to saved, undone or refused, resting,
						refused, the demo's answer to a typed question, unavailable and a network error with Ask again.
						Both people see the same box.
					</p>
					{dockStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-flags") && (
				<section class="gallery-section" aria-labelledby="g-flags">
					<h2 id="g-flags">Warning flags states</h2>
					<p>
						The dashboard's To do card (checking, couldn't read, nothing to do, the bank and reminders on the
						list, Gomez's list with a Private charge that shows its amount and no name, Morticia's list, more
						than fit, after &quot;It's fine&quot; and after &quot;Remind me in a week&quot; with Undo, an
						answer that couldn't be sent) and the flag under a Lynx Ledger line (closed, open with both
						answers, after each answer with Undo, an answer that couldn't be sent, and a line marked to look
						at later, closed and open).
					</p>
					{flagsStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-rule-offer") && (
				<section class="gallery-section" aria-labelledby="g-rule-offer">
					<h2 id="g-rule-offer">Always put it there? (the offer after a fix)</h2>
					<p>
						After the admin moves a charge to another envelope (the Lynx Ledger edit form, or Find and fix
						when the lines are one place) the offer asks whether to make it a rule: a new one, or a change to
						the rule that already reads it. Nothing is drawn for a Member, a Private line, money in, a line
						renamed in the same save, or a name no alias can take.
					</p>
					{ruleOfferStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-what-if") && (
				<section class="gallery-section" aria-labelledby="g-what-if">
					<h2 id="g-what-if">What if page states</h2>
					<p>
						A first visit with no changes, one that helps, a raise, a job loss, changes that send the account
						below zero, a mix of good and bad, a change that does nothing, a bill moved, several at once, the
						form for each kind (with mistakes), and a household with no bills.
					</p>
					{whatIfStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-plans") && (
				<section class="gallery-section" aria-labelledby="g-plans">
					<h2 id="g-plans">Savings plans page states</h2>
					<p>
						Loading, an error with Try again, no plans yet, Morticia's list (on track, ahead, behind and a
						closed plan), Gomez's list with Morticia's private plan as an amount only, a write on its way,
						Close asking first, every notice, a list that may be out of date, and the form: nothing typed,
						every field wrong, the options when they fit comfortably, when they are tight, when nothing fits,
						a date too soon and a date that fits, a plan kept in savings, a private plan, changing someone
						else's shared plan, changing your own, and a save on its way.
					</p>
					{plansStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-debts") && (
				<section class="gallery-section" aria-labelledby="g-debts">
					<h2 id="g-debts">Debts page states</h2>
					<p>
						Loading, an error with Try again, no debts yet (the admin and a Member), the admin's list and a
						Member's read-only list, one of every kind, store deal reminders at 30 days and past the deadline,
						a debt that never pays off, extra money typed and one that is not an amount, a write on its way,
						Mark paid off asking first, every notice, a list that may be out of date, and the form: nothing
						typed, every field wrong, a store deal, a loan, money owed to a person, a payment plan, a refused
						link, an unread Recurring items list, changing a debt and a save on its way.
					</p>
					{debtsStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-college") && (
				<section class="gallery-section" aria-labelledby="g-college">
					<h2 id="g-college">College page states</h2>
					<p>
						Loading, an error with Try again, no kids yet (the admin and a Member), the admin's page with two
						kids in college at once and a Member's read-only page, a kid in college now, finished and with a
						start year set by hand, Remove asking first, every notice, a page that may be out of date, and the
						forms: add a kid, every field wrong, change a kid, the assumptions and a save on its way.
					</p>
					{collegeStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-retirement") && (
				<section class="gallery-section" aria-labelledby="g-retirement">
					<h2 id="g-retirement">Retirement page states</h2>
					<p>
						Loading, an error with Try again, nothing entered (the admin and a Member), both people filled in,
						a Member's read-only view, a slider moved, the January reminder, over a contribution limit with
						stale balances, missing figures, Remove asking first, a write on its way, every notice, figures
						that may be out of date, and the forms: a birth month, a new account, every field wrong, changing
						an IRA, this month's balance, Social Security estimates and the assumptions.
					</p>
					{retirementStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-taxes") && (
				<section class="gallery-section" aria-labelledby="g-taxes">
					<h2 id="g-taxes">Taxes page states</h2>
					<p>
						Loading, an error with Try again, no year yet (the admin offered the start, and a Member), a year
						with no forms, the admin's list and a Member's read-only list with the reminders and the
						worksheet, every form entered, reminders overdue, a week before the appointment and the January
						kickoff, a write on its way, removing a form asking first, every notice, a list that may be out of
						date, and the forms: the numbers off each of the eight kinds of form, a W-2 with saved numbers and
						every kind of mistake, a refused save, add and change a form's details, start a tax year and the
						appointment.
					</p>
					{taxesStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-christmas") && (
				<section class="gallery-section" aria-labelledby="g-christmas">
					<h2 id="g-christmas">Christmas page states</h2>
					<p>
						Loading, an error with Try again, nothing yet, Gomez's list with the days to go and Morticia's (no
						close button), a buyer over budget, a closed year (read-only), Remove and Close asking first,
						every notice, a list that may be out of date, the budget form with a mistake, and the gift form:
						nothing typed, every field wrong, a Fund gift filled in, changing a gift and a save on its way.
					</p>
					{christmasStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-planned") && (
				<section class="gallery-section" aria-labelledby="g-planned">
					<h2 id="g-planned">Planned costs page states</h2>
					<p>
						Loading, an error with Try again, none yet, Gomez's list and Morticia's (who changes only her own
						rows), numbers out of date, a want that needs Gomez's yes, a want past the forecast, a full list,
						Remove asking first, every notice, a list that may be out of date, and the form: nothing typed,
						every field wrong, filled in, changing a row, and a save on its way.
					</p>
					{plannedStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-reminders") && (
				<section class="gallery-section" aria-labelledby="g-reminders">
					<h2 id="g-reminders">Reminders page states</h2>
					<p>
						Loading, an error with Try again, none yet, one overdue and one due today beside coming and done
						ones, nothing due, everything done, a full list, Remove asking first, every notice, a list that
						may be out of date, and the form: nothing typed, every field wrong, filled in, changing a
						reminder, and a save on its way.
					</p>
					{remindersStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-receipts") && (
				<section class="gallery-section" aria-labelledby="g-receipts">
					<h2 id="g-receipts">Receipts page states</h2>
					<p>
						Loading, an error with Try again, none yet, nowhere to keep photos, the ones to check beside the
						saved ones, Remove asking first, every notice, and the form: what was read beside its photo, lines
						that don't add up, a PDF, a photo loading or missing, typing one in, every mistake, and a save on
						its way.
					</p>
					{receiptsStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-bill-calendar") && (
				<section class="gallery-section" aria-labelledby="g-bill-calendar">
					<h2 id="g-bill-calendar">Bill calendar page states</h2>
					<p>
						Loading, an error with Try again, a month as a list of weeks and as a table (where the page is
						wide enough), a month with a day under the cushion and a day below zero, a month with nothing due,
						a month where the forecast ends partway, and a month wholly beyond the forecast. After them, the
						dashboard's This week card: bills, a day under the cushion, nothing due, and more bills than it
						lists.
					</p>
					{billCalendarStates().map(({ title, node }) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-movements") && (
				<section class="gallery-section" aria-labelledby="g-movements">
					<h2 id="g-movements">Money movements page states</h2>
					<p>
						The list (with rows that need fixing, a filter, none shown and none at all), the add and edit form
						(nothing typed, every field wrong, an allowance for a person, what its words would catch, an alias
						using the same words, another money movement winning, the words fitting the other way), a save on
						its way, after saving, a refusal, Remove asking first, after removing, a row already gone, a call
						that failed, a list that may be out of date, every answer of Try a bank line, loading and an
						error.
					</p>
					{movementsStates().map(([title, node]) => (
						<State key={title} title={title}>
							{node}
						</State>
					))}
				</section>
			)}

			{shown("g-dash") && (
				<section class="gallery-section" aria-labelledby="g-dash">
					<h2 id="g-dash">Dashboard states</h2>
					<p>
						The dashboard read from made-up facts through core's view model, without its form (the form's
						states are checked on the page itself). Each state shows its verdict in words with an icon: okay,
						tight, not okay (one stretch, then two, so each gets its own "Below zero" label), and nothing to
						judge yet (no paycheck, or the bank never read). Also numbers that may be out of date, the
						Member's variant (the Bank link is there but unavailable), a dry-run setting with a failed pull,
						and Savings, Owed to family and the mortgage target not set up.
					</p>
					{DASH_STATES.map(([which, title]) => (
						<State key={which} title={title}>
							<div class="dash">
								<DashboardReady home={galleryDashboard(which)} />
							</div>
						</State>
					))}
				</section>
			)}

			{shown("g-dash-edit") && (
				<section class="gallery-section" aria-labelledby="g-dash-edit">
					<h2 id="g-dash-edit">Edit dashboard states</h2>
					<p>
						The dashboard with its Edit dashboard button, from a made-up household kept in memory: nothing is
						saved. On a wide screen the cards are a three-column grid (five on a big window) with a name tab,
						a corner to drag and one edit bar (Move, Width, Height, Hide) that acts on the picked card; on a
						phone each card has its own bar. The drag editor loads when editing starts.
					</p>
					{DASH_EDIT_STATES.map((state) => (
						<State key={state.title} title={state.title}>
							<div class="dash">
								<GalleryDashboardEdit
									steps={state.steps}
									failSaves={state.failSaves === true}
									screen={state.screen ?? "window"}
								/>
							</div>
						</State>
					))}
				</section>
			)}

			{shown("g-ledger") && (
				<section class="gallery-section" aria-labelledby="g-ledger">
					<h2 id="g-ledger">Lynx Ledger states</h2>
					<p>
						The ledger read from made-up facts through core's view model: the Danger zone button as yellow,
						red and all clear, a locked day, numbers that may be out of date, an empty calendar and the other
						person's view. Then the "Add a transaction" form in each state, entries that open for editing, and
						the page loading and failed, the "Reorder lines" button off and on (a day in its own order, a move
						that couldn't be saved), and the Edit form's "Look at this later" group (not marked, marked, a
						press on its way, just marked, the mark just taken off, a press that couldn't be saved). The page
						shows one day on a phone and five on a wide screen.
					</p>
					{LEDGER_STATES.map(([which, title]) => {
						const { view, form, adminName } = galleryLedger(which);
						return (
							<State key={which} title={title}>
								<div class="ledger">
									<LedgerReady
										view={view}
										form={form}
										adminName={adminName}
										ui={galleryLedgerUi()}
										actions={LEDGER_NO_ACTIONS}
									/>
								</div>
							</State>
						);
					})}
					{LEDGER_ADD_STATES.map(([which, title]) => {
						const { view, form, adminName } = galleryLedger("default");
						return (
							<State key={which} title={title}>
								<div class="ledger">
									<LedgerReady
										view={view}
										form={form}
										adminName={adminName}
										ui={galleryLedgerUi(galleryAddUi(which))}
										actions={LEDGER_NO_ACTIONS}
									/>
								</div>
							</State>
						);
					})}
					{LEDGER_EDIT_STATES.map(([which, title]) => {
						const { view, form, adminName } = galleryLedger(
							which === "posted-by-hand" ? "hand-set" : "default",
						);
						const edit = galleryEdit(which);
						return (
							<State key={which} title={title}>
								<div class="ledger">
									<LedgerReady
										view={view}
										form={form}
										editForm={edit.form}
										adminName={adminName}
										ui={galleryLedgerUi(undefined, edit)}
										actions={LEDGER_NO_ACTIONS}
									/>
								</div>
							</State>
						);
					})}
					{LEDGER_REORDER_STATES.map(([which, mode, title]) => {
						const { view } = galleryLedger(which);
						const reorder = mode === "off" ? undefined : LEDGER_REORDER_ACTIONS.reorder;
						return (
							<State key={title} title={title}>
								<div class="ledger">
									<ReorderSwitch on={mode !== "off"} onToggle={() => {}} />
									{mode === "failed" && (
										<EditTransaction
											form={undefined}
											ui={galleryLedgerUi(undefined, undefined, "failed").edit}
											actions={LEDGER_NO_ACTIONS.edit}
											titleId="g-reorder-failed-title"
										/>
									)}
									<div class="ledger-days">
										{view.columns
											.filter((day) => day.order.movable.length >= 2)
											.slice(0, 2)
											.map((day) => (
												<DayColumn
													key={day.key}
													day={day}
													focused
													onAdd={() => {}}
													onOpenEntry={() => {}}
													reorder={
														reorder === undefined
															? undefined
															: {
																	drag: reorder.drag,
																	onStep: reorder.step,
																	onOnto: reorder.onto,
																	onDay: reorder.onDay,
																	onReset: reorder.reset,
																	place: {
																		onOpen: reorder.place.open,
																		onDay: reorder.place.day,
																		onPosition: reorder.place.position,
																		onMove: reorder.place.move,
																		onCancel: reorder.place.cancel,
																		openId: undefined,
																		form: undefined,
																		error: "",
																	},
																}
													}
												/>
											))}
									</div>
								</div>
							</State>
						);
					})}
					{LEDGER_PLACE_STATES.map(([mode, title]) => (
						<GalleryPlaceState key={title} mode={mode} title={title} />
					))}
					{LEDGER_ALIAS_ADD_STATES.map(([which, title]) => {
						const { view, form, adminName } = galleryLedger("default");
						return (
							<State key={which} title={title}>
								<div class="ledger">
									<LedgerReady
										view={view}
										form={form}
										adminName={adminName}
										ui={galleryLedgerUi(galleryAddUi(which))}
										actions={LEDGER_NO_ACTIONS}
									/>
								</div>
							</State>
						);
					})}
					{LEDGER_ALIAS_EDIT_STATES.map(([which, title]) => {
						const { view, form, adminName } = galleryLedger("default");
						const edit = galleryEdit(which);
						return (
							<State key={which} title={title}>
								<div class="ledger">
									<LedgerReady
										view={view}
										form={form}
										editForm={edit.form}
										adminName={adminName}
										ui={galleryLedgerUi(undefined, edit)}
										actions={LEDGER_NO_ACTIONS}
									/>
								</div>
							</State>
						);
					})}
					<State title="Entries that open for editing (each is a button)">
						<div class="ledger">
							<div class="ledger-days">
								{galleryLedger("default")
									.view.columns.filter((day) => day.entries.length > 0)
									.slice(2, 4)
									.map((day) => (
										<DayColumn key={day.key} day={day} focused onAdd={() => {}} onOpenEntry={() => {}} />
									))}
							</div>
						</div>
					</State>
					{LEDGER_TAG_STATES.map(([which, title]) => {
						const { view, form, adminName } = galleryLedger("default");
						return (
							<State key={which} title={title}>
								<div class="ledger">
									<LedgerReady
										view={view}
										form={form}
										adminName={adminName}
										ui={galleryLedgerUi(galleryAddUi(which))}
										actions={LEDGER_NO_ACTIONS}
									/>
								</div>
							</State>
						);
					})}
					{(() => {
						const { view, form, adminName } = galleryLedger("default");
						const edit = galleryEdit("tags");
						return (
							<State title="Edit transaction: the tag picker, with a tag in the note ticked">
								<div class="ledger">
									<LedgerReady
										view={view}
										form={form}
										editForm={edit.form}
										adminName={adminName}
										ui={galleryLedgerUi(undefined, edit)}
										actions={LEDGER_NO_ACTIONS}
									/>
								</div>
							</State>
						);
					})()}
					{(() => {
						const { view, form, adminName } = galleryLedger("default");
						const edit = galleryEdit("planned");
						return lookLaterStates(edit.form?.entryId ?? "").map(({ title, ctrl }) => (
							<State key={title} title={title}>
								<FlagsContext.Provider value={ctrl}>
									<div class="ledger">
										<LedgerReady
											view={view}
											form={form}
											editForm={edit.form}
											adminName={adminName}
											ui={galleryLedgerUi(undefined, edit)}
											actions={LEDGER_NO_ACTIONS}
										/>
									</div>
								</FlagsContext.Provider>
							</State>
						));
					})()}
					{(() => {
						const { view, form, adminName } = galleryLedger("default");
						const edit = galleryEdit("planned");
						const entryId = edit.form?.entryId ?? "";
						return galleryLineNoteStates(entryId).map(({ title, context }) => (
							<State key={title} title={title}>
								<LineNoteContext.Provider value={context}>
									<div class="ledger">
										<LedgerReady
											view={view}
											form={form}
											editForm={edit.form}
											adminName={adminName}
											ui={galleryLedgerUi(undefined, edit)}
											actions={LEDGER_NO_ACTIONS}
										/>
									</div>
								</LineNoteContext.Provider>
							</State>
						));
					})()}
					<State title="Loading">
						<LoadStatus state="loading" title="Couldn't load the page" message="" onRetry={() => {}} />
					</State>
					<State title="An error">
						<LoadStatus
							state="error"
							title="Couldn't load the page"
							message="Can't load the ledger right now. Check the connection and try again."
							onRetry={() => {}}
						/>
					</State>
				</section>
			)}

			{shown("g-envelopes") && (
				<section class="gallery-section" aria-labelledby="g-envelopes">
					<h2 id="g-envelopes">Envelope cards states</h2>
					<p>
						The envelope cards the dashboard and Partner's page share, each state drawn with the phone layout
						or the wide one whatever this screen is: a toggle button with the Open total when collapsed, the
						cards when open, and from 60rem no toggle at all. Also an envelope over its week, one with no
						amount, numbers that may be out of date, a private envelope seen by each person, and none set up.
					</p>
					{ENVELOPE_STATES.map(({ title, ...state }) => (
						<State key={title} title={title}>
							<EnvelopeState {...state} />
						</State>
					))}
				</section>
			)}

			{shown("g-desktop") && (
				<section class="gallery-section" aria-labelledby="g-desktop">
					<h2 id="g-desktop">Desktop-only card</h2>
					<p>
						The card a phone shows in place of a page that needs a wide screen (here shown at every width). It
						has no links: the sidebar is the way to the pages that fit.
					</p>
					<DesktopOnly title="Sample page" showCard>
						<p>The page itself.</p>
					</DesktopOnly>
				</section>
			)}

			{shown("g-help") && (
				<section class="gallery-section" aria-labelledby="g-help">
					<h2 id="g-help">Help links and card</h2>
					<p>
						The links at the end of Partner's page and the dashboard, and the card both pages carry. The full
						pages (with the admin's name, without it, as each role, loading and failed) are checked at /help
						and /emergency.
					</p>
					<HelpLinks />
					<BreaksCard help={HELP_FACTS} here="help" />
				</section>
			)}

			{shown("g-icons") && (
				<section class="card gallery-section" aria-labelledby="g-icons">
					<h2 id="g-icons">Icons</h2>
					<p>Every icon is decorative: the words next to it say the same thing.</p>
					<ul class="gallery-row">
						{ICONS.map(([name, words]) => (
							<li key={name}>
								<Icon name={name} /> {words}
							</li>
						))}
					</ul>
				</section>
			)}
		</>
	);
}
