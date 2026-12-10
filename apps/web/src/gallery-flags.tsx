/**
 * The warning flags' states for `/gallery`: the dashboard's Flags card (reading, can't read, nothing raised, a list as Gomez sees it,
 * more than fit, after a Dismiss, a Dismiss that failed) and a Lynx Ledger line's flag (closed, open, after a Dismiss, a failure).
 * The flags are the demo household's (`@home-budget/mocks`, made-up names and amounts), worked out by core as the app does.
 */

import { computeFlags, flagsFor, type Flag, type FlagsView } from "@home-budget/core";
import { flagsInput } from "@home-budget/mocks";
import type { ComponentChildren } from "preact";
import {
	FLAG_WORDS,
	createFlagsController,
	type FlagsController,
	type FlagsLoad,
} from "./pages/flags/flags-controller.ts";
import { FlagsContext } from "./pages/flags/flags-context.ts";
import { EntryFlag } from "./pages/flags/EntryFlag.tsx";
import { FlagsCard } from "./pages/flags/FlagsCard.tsx";

/** Thu Dec 3 2026, 10:00 in New York. */
const NOW = new Date("2026-12-03T15:00:00Z");

const raised = computeFlags(flagsInput());
const viewFor = (viewerId: string, dismissed: ReadonlySet<string> = new Set()): FlagsView =>
	flagsFor(raised, { viewerId, dismissed, now: NOW, timeZone: "America/New_York" });

/** A controller that holds what the gallery says and does nothing when pressed. */
function still(load: FlagsLoad, extra: (ctrl: FlagsController) => void = () => undefined): FlagsController {
	const ctrl = createFlagsController({
		flagsSnapshot: () => new Promise<FlagsView>(() => undefined),
		dismissFlag: () => new Promise(() => undefined),
		undoDismissFlag: () => new Promise(() => undefined),
	});
	ctrl.load.value = load;
	extra(ctrl);
	return ctrl;
}

const ready = (view: FlagsView): FlagsLoad => ({ kind: "ready", view });
const card = (ctrl: FlagsController): ComponentChildren => <FlagsCard flags={ctrl} />;

const lineFor = (flag: Flag) => ({ flag, text: FLAG_WORDS.dismissed(flag.title) });

/** A Ledger line carrying a flag (the line itself is only a stand-in: its own states are the Ledger's). */
function ledgerLine(ctrl: FlagsController, open = false): ComponentChildren {
	return (
		<FlagsContext.Provider value={ctrl}>
			<ul class="ledger-entries">
				<li class="ledger-entry ledger-entry--posted">
					<div class="ledger-entry-body">
						<span class="ledger-entry-name">Graveside Grocer</span>
					</div>
					<EntryFlag entryId="led-043" open={open} />
				</li>
			</ul>
		</FlagsContext.Provider>
	);
}

export function flagsStates(): readonly { title: string; node: ComponentChildren }[] {
	const gomez = viewFor("gomez");
	const bigLine = gomez.flags.find((f) => f.subject.entryIds.includes("led-043"));
	if (bigLine === undefined) throw new Error("the demo has no flag on its Ledger line");
	const first = gomez.flags.at(0);
	if (first === undefined) throw new Error("the demo has no flags");
	const dismissedFirst = viewFor("gomez", new Set([first.id]));
	return [
		{ title: "Card: checking for flags", node: card(still({ kind: "loading" })) },
		{
			title: "Card: couldn't read the flags, with Try again",
			node: card(still({ kind: "error", message: FLAG_WORDS.unreadable })),
		},
		{
			title: "Card: nothing looks off, with when it was checked",
			node: card(still(ready({ ...gomez, flags: [], moreCount: 0 }))),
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
			title: "Card: after a Dismiss, with Undo",
			node: card(
				still(ready(dismissedFirst), (ctrl) => {
					ctrl.dismissedLines.value = [lineFor(first)];
				}),
			),
		},
		{
			title: "Card: a Dismiss that couldn't be sent",
			node: card(
				still(ready(gomez), (ctrl) => {
					ctrl.failure.value = { flagId: first.id, kind: "dismiss", text: FLAG_WORDS.dismissFailed };
				}),
			),
		},
		{ title: "Ledger line: a flag, closed", node: ledgerLine(still(ready(gomez))) },
		{ title: "Ledger line: a flag, open", node: ledgerLine(still(ready(gomez)), true) },
		{
			title: "Ledger line: after a Dismiss, with Undo",
			node: ledgerLine(
				still(ready({ ...gomez, flags: gomez.flags.filter((f) => f.id !== bigLine.id) }), (ctrl) => {
					ctrl.dismissedLines.value = [lineFor(bigLine)];
				}),
			),
		},
		{
			title: "Ledger line: a Dismiss that couldn't be sent",
			node: ledgerLine(
				still(ready(gomez), (ctrl) => {
					ctrl.failure.value = { flagId: bigLine.id, kind: "dismiss", text: FLAG_WORDS.dismissFailed };
				}),
				true,
			),
		},
	];
}
