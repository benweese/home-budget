/**
 * The warning flags' states for `/gallery`: the dashboard's To do card (reading, can't read, nothing raised, a list as Gomez sees it with
 * both answers on each flag, more than fit, after "It's fine", after "Remind me in a week", an answer that failed) and a Lynx Ledger
 * line's flag (closed, open with both answers, after each answer, a failure), a line someone marked "to look at later" (closed, open),
 * and the Edit form's "Look at this later" group (not marked, marked, a press on its way, just marked, just taken off, a failure).
 * The flags are written out here with made-up names and amounts (the gallery is in every build, so it does not import the demo
 * household), and read through core's `flagsFor` as the app does.
 */

import {
	RULE_WORDS,
	bigChargeReason,
	dueRemindersForFlags,
	doubleChargeReason,
	flagsFor,
	lookLaterReason,
	missingBillReason,
	newSubscriptionReason,
	paceReason,
	parseIsoDate,
	priceUpReason,
	remindInAWeek,
	type Flag,
	type FlagFacts,
	type JobHealthLine,
	type FlagSeverity,
	type FlagSubject,
	type FlagsView,
	type RawFlag,
	type Reminder,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import {
	FLAG_WORDS,
	createFlagsController,
	type DismissedLine,
	type FlagsController,
	type FlagsLoad,
} from "./pages/flags/flags-controller.ts";
import { FlagsContext } from "./pages/flags/flags-context.ts";
import { EntryFlag } from "./pages/flags/EntryFlag.tsx";
import { FlagsCard } from "./pages/flags/FlagsCard.tsx";

/** A bank whose latest pull failed, as the dashboard would hand it to the card. */
const SICK_BANK: JobHealthLine = {
	ok: false,
	icon: "alert",
	text: "The latest bank pull failed. The last good pull today, 5:00 AM.",
	warnings: ["The latest bank pull failed."],
	reconcile: { label: "Reconcile", enabled: true },
};

/** Thu Dec 3 2026, 10:00 in New York. */
const NOW = new Date("2026-12-03T15:00:00Z");

interface Draft {
	readonly id: string;
	readonly severity: FlagSeverity;
	readonly amountCents: number;
	readonly date: string;
	readonly subject: FlagSubject;
	readonly facts: FlagFacts;
	readonly name: string;
	readonly reasonFor: (name: string | undefined) => string;
	readonly privateTo?: string;
}

function draft(d: Draft): RawFlag {
	const words = RULE_WORDS[d.facts.rule];
	return {
		id: d.id,
		rule: d.facts.rule,
		severity: d.severity,
		title: words.title,
		chip: words.chip,
		reason: d.reasonFor(d.name),
		amountCents: d.amountCents,
		date: parseIsoDate(d.date),
		subject: d.subject,
		facts: d.facts,
		name: d.name,
		privateOwners: d.privateTo === undefined ? [] : [d.privateTo],
		masked: { reason: d.reasonFor(undefined), subject: { entryIds: d.subject.entryIds } },
	};
}

const day = parseIsoDate;
const raised: RawFlag[] = [
	draft({
		id: "flag-big-charge-gallery0001",
		severity: "high",
		amountCents: -11_200,
		date: "2026-11-27",
		subject: { entryIds: ["led-043"] },
		facts: { rule: "big-charge", chargeCents: 11_200, usualCents: 3_600, timesTenths: 31, priorCount: 4 },
		name: "Corner grocery",
		reasonFor: (name) => bigChargeReason(name, 11_200, 3_600, 31),
	}),
	draft({
		id: "flag-envelope-pace-gallery0002",
		severity: "high",
		amountCents: -12_500,
		date: "2026-12-03",
		subject: { entryIds: [], envelopeId: "groceries" },
		facts: {
			rule: "envelope-pace",
			basis: "pace",
			spentCents: 15_000,
			budgetCents: 22_500,
			leftCents: 7_500,
			expectedCents: 35_000,
			elapsedDays: 3,
			totalDays: 7,
		},
		name: "Groceries",
		reasonFor: (name) => paceReason(name, 15_000, 22_500, 3, 7, 35_000),
	}),
	draft({
		id: "flag-double-charge-gallery0003",
		severity: "medium",
		amountCents: -4_250,
		date: "2026-12-01",
		subject: { entryIds: ["led-101", "led-102"] },
		facts: {
			rule: "double-charge",
			chargeCents: 4_250,
			firstDate: day("2026-12-01"),
			secondDate: day("2026-12-01"),
		},
		name: "Raven Eats",
		reasonFor: (name) => doubleChargeReason(name, 4_250, day("2026-12-01"), day("2026-12-01")),
	}),
	draft({
		id: "flag-missing-bill-gallery0004",
		severity: "medium",
		amountCents: -21_350,
		date: "2026-11-20",
		subject: { entryIds: [], recurringId: "electric" },
		facts: {
			rule: "missing-bill",
			recurringId: "electric",
			amountCents: 21_350,
			dueDate: day("2026-11-20"),
			daysLate: 13,
		},
		name: "Electric",
		reasonFor: (name) => missingBillReason(name, 21_350, day("2026-11-20"), 13),
	}),
	draft({
		id: "flag-big-charge-gallery0005",
		severity: "medium",
		amountCents: -21_000,
		date: "2026-12-02",
		subject: { entryIds: ["led-201"] },
		facts: { rule: "big-charge", chargeCents: 21_000, usualCents: 4_000, timesTenths: 52, priorCount: 3 },
		name: "Hemlock & Co.",
		privateTo: "morticia",
		reasonFor: (name) => bigChargeReason(name, 21_000, 4_000, 52),
	}),
	draft({
		id: "flag-new-subscription-gallery0006",
		severity: "low",
		amountCents: -999,
		date: "2026-12-02",
		subject: { entryIds: ["led-301", "led-302"] },
		facts: {
			rule: "new-subscription",
			chargeCents: 999,
			every: "month",
			times: 2,
			firstDate: day("2026-11-02"),
			lastDate: day("2026-12-02"),
		},
		name: "Crypt Streaming",
		reasonFor: (name) => newSubscriptionReason(name, 999, "month", 2, day("2026-11-02")),
	}),
	draft({
		id: "flag-look-later-gallery0007",
		severity: "medium",
		amountCents: -3_480,
		date: "2026-12-02",
		subject: { entryIds: ["led-053"] },
		facts: { rule: "look-later", markedOn: day("2026-12-02") },
		name: "Nevermore Pharmacy",
		reasonFor: (name) => lookLaterReason("Morticia", name),
	}),
	draft({
		id: "flag-price-up-gallery0008",
		severity: "low",
		amountCents: -4_900,
		date: "2026-12-01",
		subject: { entryIds: ["led-401"], recurringId: "moat-fitness" },
		facts: {
			rule: "price-up",
			recurringId: "moat-fitness",
			chargeCents: 4_900,
			oldCents: 4_500,
			riseCents: 400,
			risePercent: 8,
			previousDate: day("2026-11-01"),
		},
		name: "Moat Fitness",
		reasonFor: (name) => priceUpReason(name, 4_500, 4_900, 400, 8, day("2026-11-01")),
	}),
];
const viewFor = (viewerId: string, dismissed: ReadonlySet<string> = new Set()): FlagsView =>
	flagsFor(raised, {
		viewerId,
		viewerIsAdmin: viewerId === "gomez",
		dismissed,
		now: NOW,
		timeZone: "America/New_York",
	});
const gomezView = (): FlagsView => viewFor("gomez");

/** A controller that holds what the gallery says and does nothing when pressed. */
function still(load: FlagsLoad, extra: (ctrl: FlagsController) => void = () => undefined): FlagsController {
	// A gallery state never reads, and it does not feed the sidebar's count either.
	const ctrl = createFlagsController(
		{
			flagsSnapshot: () => new Promise<FlagsView>(() => undefined),
			dismissFlag: () => new Promise(() => undefined),
			undoDismissFlag: () => new Promise(() => undefined),
			markEntryForLater: () => new Promise(() => undefined),
		},
		undefined,
		() => undefined,
	);
	ctrl.load.value = load;
	extra(ctrl);
	return ctrl;
}

const ready = (view: FlagsView): FlagsLoad => ({ kind: "ready", view });
const card = (
	ctrl: FlagsController,
	rest: { health?: JobHealthLine; reconcileNeeds?: number; needsNote?: string; isAdmin?: boolean } = {},
): ComponentChildren => <FlagsCard flags={ctrl} {...rest} />;

/** The Addams household's reminders on the gallery's Thursday: one overdue, one for today, one coming (never listed). */
const gardenReminders = (more = 0): readonly Reminder[] => [
	{
		id: "gr-trial",
		text: "Cancel the cauldron-polish trial",
		date: day("2026-11-28"),
		done: false,
		createdBy: "gomez",
	},
	{
		id: "gr-insurance",
		text: "Call the crypt insurance guy",
		date: day("2026-12-03"),
		done: false,
		createdBy: "morticia",
	},
	{
		id: "gr-permit",
		text: "Renew the hearse parking permit",
		date: day("2026-12-11"),
		done: false,
		createdBy: "gomez",
	},
	...Array.from({ length: more }, (_, i) => ({
		id: `gr-more-${String(i)}`,
		text: `Water the nightshade, row ${String(i + 1)}`,
		date: day("2026-12-02"),
		done: false,
		createdBy: "morticia",
	})),
];
/** The To do card's rows for these reminders, on the gallery's Thursday. */
const dueOn = (ctrl: FlagsController, reminders: readonly Reminder[]): void => {
	ctrl.dueReminders.value = dueRemindersForFlags(reminders, day("2026-12-03"));
};

/** The Undo line after "It's fine". */
const fineLine = (flag: Flag): DismissedLine => ({ flag, answer: "fine", text: FLAG_WORDS.fine(flag.title) });
/** The Undo line after "Remind me in a week", on the gallery's Thursday (a week on: Thu, Dec 10). */
const remindedLine = (flag: Flag): DismissedLine => ({
	flag,
	answer: "week",
	text: FLAG_WORDS.reminded(flag.title, remindInAWeek(gomezView().today).comesBackOn),
});

/** A Ledger line carrying a flag (the line itself is only a stand-in: its own states are the Ledger's). */
function ledgerLine(
	ctrl: FlagsController,
	open = false,
	entryId = "led-043",
	name = "Corner grocery",
): ComponentChildren {
	return (
		<FlagsContext.Provider value={ctrl}>
			<ul class="ledger-entries">
				<li class="ledger-entry ledger-entry--posted">
					<div class="ledger-entry-body">
						<span class="ledger-entry-name">{name}</span>
					</div>
					<EntryFlag entryId={entryId} open={open} />
				</li>
			</ul>
		</FlagsContext.Provider>
	);
}

/** Every `/gallery` state of the dashboard's To do card and of the flag under a Lynx Ledger line. */
export function flagsStates(): readonly { title: string; node: ComponentChildren }[] {
	const gomez = viewFor("gomez");
	const bigLine = gomez.flags.find((f) => f.subject.entryIds.includes("led-043"));
	if (bigLine === undefined) throw new Error("the demo has no flag on its Ledger line");
	const first = gomez.flags.at(0);
	const second = gomez.flags.at(1);
	if (first === undefined || second === undefined) throw new Error("the demo has too few flags");
	const dismissedFirst = viewFor("gomez", new Set([first.id]));
	return [
		{ title: "Card: checking for flags", node: card(still({ kind: "loading" })) },
		{
			title: "Card: couldn't read the flags, with Try again",
			node: card(still({ kind: "error", message: FLAG_WORDS.unreadable })),
		},
		{
			title: "Card: nothing to do, with when it was checked",
			node: card(still(ready({ ...gomez, flags: [], moreCount: 0 }))),
		},
		{
			title: "Card: no flags, only reminders due",
			node: card(
				still(ready({ ...gomez, flags: [], moreCount: 0 }), (ctrl) => {
					dueOn(ctrl, gardenReminders());
				}),
			),
		},
		{
			title: "Card: Gomez's list with reminders due (overdue and today, with the link to Reminders)",
			node: card(
				still(ready(gomez), (ctrl) => {
					dueOn(ctrl, gardenReminders());
				}),
			),
		},
		{
			title: "Card: more reminders due than fit",
			node: card(
				still(ready({ ...gomez, flags: [], moreCount: 0 }), (ctrl) => {
					dueOn(ctrl, gardenReminders(6));
				}),
			),
		},
		{
			title: "Card: Gomez's To do list with the bank on top, a reminder and a payment note",
			node: card(
				still(ready(gomez), (ctrl) => {
					dueOn(ctrl, gardenReminders());
				}),
				{ health: SICK_BANK, reconcileNeeds: 2, needsNote: "1 Venmo payment needs a note.", isAdmin: true },
			),
		},
		{
			title: "Card: after Mark done and Remind me in a week on reminders, with Undo",
			node: card(
				still(ready({ ...gomez, flags: [], moreCount: 0 }), (ctrl) => {
					ctrl.reminderLines.value = gardenReminders()
						.slice(0, 2)
						.map((r, i) => {
							const row = { id: r.id, text: r.text, statusText: "Due today", date: r.date, basis: "" };
							return i === 0
								? { row, text: FLAG_WORDS.done(r.text) }
								: { row, movedTo: day("2026-12-10"), text: FLAG_WORDS.moved(r.text, day("2026-12-10")) };
						});
				}),
			),
		},
		{
			title: "Card: Gomez's list (Morticia's Private charge shows its amount and no name)",
			node: card(still(ready(gomez))),
		},
		{
			title: "Card: Morticia's list (she sees the name of her own Private charge)",
			node: card(still(ready(viewFor("morticia")))),
		},
		{
			title: "Card: more than fit",
			node: card(still(ready({ ...gomez, flags: gomez.flags.slice(0, 3), moreCount: 4 }))),
		},
		{
			title: 'Card: after "It\'s fine", with Undo',
			node: card(
				still(ready(dismissedFirst), (ctrl) => {
					ctrl.dismissedLines.value = [fineLine(first)];
				}),
			),
		},
		{
			title: 'Card: after "Remind me in a week", with Undo and the day it comes back',
			node: card(
				still(ready(dismissedFirst), (ctrl) => {
					ctrl.dismissedLines.value = [remindedLine(first)];
				}),
			),
		},
		{
			title: "Card: both answers just given (an Undo line for each)",
			node: card(
				still(ready(viewFor("gomez", new Set([first.id, second.id]))), (ctrl) => {
					ctrl.dismissedLines.value = [remindedLine(second), fineLine(first)];
				}),
			),
		},
		{
			title: "Card: an answer that couldn't be sent",
			node: card(
				still(ready(gomez), (ctrl) => {
					ctrl.failure.value = { flagId: first.id, kind: "dismiss", text: FLAG_WORDS.dismissFailed };
				}),
			),
		},
		{
			title: "Ledger line: marked to look at later, closed",
			node: ledgerLine(still(ready(gomez)), false, "led-053", "Nevermore Pharmacy"),
		},
		{
			title: "Ledger line: marked to look at later, open, with both answers",
			node: ledgerLine(still(ready(gomez)), true, "led-053", "Nevermore Pharmacy"),
		},
		{
			title: "Ledger line: a price that went up, closed",
			node: ledgerLine(still(ready(gomez)), false, "led-401", "Moat Fitness"),
		},
		{
			title: "Ledger line: a price that went up, open, with both answers",
			node: ledgerLine(still(ready(gomez)), true, "led-401", "Moat Fitness"),
		},
		{ title: "Ledger line: a flag, closed", node: ledgerLine(still(ready(gomez))) },
		{ title: "Ledger line: a flag, open, with both answers", node: ledgerLine(still(ready(gomez)), true) },
		{
			title: 'Ledger line: after "It\'s fine", with Undo',
			node: ledgerLine(
				still(ready({ ...gomez, flags: gomez.flags.filter((f) => f.id !== bigLine.id) }), (ctrl) => {
					ctrl.dismissedLines.value = [fineLine(bigLine)];
				}),
			),
		},
		{
			title: 'Ledger line: after "Remind me in a week", with Undo and the day it comes back',
			node: ledgerLine(
				still(ready({ ...gomez, flags: gomez.flags.filter((f) => f.id !== bigLine.id) }), (ctrl) => {
					ctrl.dismissedLines.value = [remindedLine(bigLine)];
				}),
			),
		},
		{
			title: "Ledger line: an answer that couldn't be sent",
			node: ledgerLine(
				still(ready(gomez), (ctrl) => {
					ctrl.failure.value = { flagId: bigLine.id, kind: "dismiss", text: FLAG_WORDS.dismissFailed };
				}),
				true,
			),
		},
	];
}

/** The Edit form's "Look at this later" group, in the states `/gallery` draws: the flags controller each one is wrapped in, for this entry. */
export function lookLaterStates(entryId: string): readonly { title: string; ctrl: FlagsController }[] {
	const base = viewFor("gomez");
	const on = (marked: boolean): FlagsLoad => ready({ ...base, markedEntryIds: marked ? [entryId] : [] });
	return [
		{ title: "Edit transaction: Look at this later, not marked", ctrl: still(on(false)) },
		{ title: "Edit transaction: Look at this later, marked", ctrl: still(on(true)) },
		{
			title: "Edit transaction: Look at this later, a press on its way",
			ctrl: still(on(false), (ctrl) => {
				ctrl.markBusy.value = new Set([entryId]);
			}),
		},
		{
			title: "Edit transaction: Look at this later, just marked",
			ctrl: still(on(true), (ctrl) => {
				ctrl.markStatus.value = { entryId, text: FLAG_WORDS.markedOn, failed: false };
			}),
		},
		{
			title: "Edit transaction: Look at this later, the mark just taken off",
			ctrl: still(on(false), (ctrl) => {
				ctrl.markStatus.value = { entryId, text: FLAG_WORDS.markedOff, failed: false };
			}),
		},
		{
			title: "Edit transaction: Look at this later, a press that couldn't be saved",
			ctrl: still(on(false), (ctrl) => {
				ctrl.markStatus.value = { entryId, text: FLAG_WORDS.markFailed, failed: true };
			}),
		},
	];
}
