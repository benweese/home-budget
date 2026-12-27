/**
 * The Reminders page's states for `/gallery`: each is the pure `RemindersView` on the made-up household's reminders (read through core's
 * own view model, so the words are the real ones), with the form and the notices set by hand. Kept out of `Gallery.tsx` so that file
 * stays a list. Nothing here is real data (and no mock import: the gallery is in every build).
 */

import {
	parseIsoDate,
	reminderBlankForm,
	remindersPage,
	type Reminder,
	type RemindersPage,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import type { ReminderForm } from "./pages/reminders/reminders-controller.ts";
import { RemindersView, type RemindersUi } from "./pages/reminders/RemindersPage.tsx";
import { REMINDERS_WORDS as W } from "./pages/reminders/reminders-words.ts";

const none = (): void => undefined;
const FOCUS = { id: "status", seq: 0 } as const;
const d = parseIsoDate;
const TODAY = d("2026-12-05");

const ui = (over: Partial<RemindersUi> = {}): RemindersUi => ({
	form: undefined,
	saving: false,
	notice: undefined,
	confirmingRemove: undefined,
	busyId: undefined,
	stale: false,
	onAdd: none,
	onEdit: none,
	onField: none,
	onSave: none,
	onCancel: none,
	onGoToField: none,
	onDone: none,
	onAskRemove: none,
	onCancelRemove: none,
	onRemove: none,
	onRefresh: none,
	...over,
});

/** Made-up reminders: one that went by, one for today, one tomorrow, one later, and one ticked off. */
const fixtures = (): readonly Reminder[] => [
	{
		id: "r1",
		text: "Cancel the cauldron-polish trial",
		date: d("2026-11-30"),
		done: false,
		createdBy: "gomez",
	},
	{ id: "r2", text: "Call the crypt insurance guy", date: TODAY, done: false, createdBy: "morticia" },
	{
		id: "r3",
		text: "Renew the hearse parking permit",
		date: d("2026-12-06"),
		done: false,
		createdBy: "gomez",
	},
	{ id: "r4", text: "Book the family portrait", date: d("2026-12-19"), done: false, createdBy: "morticia" },
	{
		id: "r5",
		text: "Return the library book on poisons",
		date: d("2026-12-01"),
		done: true,
		createdBy: "morticia",
	},
];

const viewOf = (list: readonly Reminder[] = fixtures()): RemindersPage => remindersPage(list, TODAY);

function page(view: RemindersPage, over: Partial<RemindersUi> = {}): ComponentChildren {
	return (
		<div class="reminders">
			<h2>{W.title}</h2>
			<RemindersView state="ready" message="" view={view} ui={ui(over)} focus={FOCUS} onRetry={none} />
		</div>
	);
}

const typed = (over: Partial<ReturnType<typeof reminderBlankForm>>): ReminderForm => ({
	input: { ...reminderBlankForm(), ...over },
	errors: {},
});

/** Every `/gallery` state of the Reminders page: the list, the add and change forms and what follows a write. */
export function remindersStates(): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	const list = viewOf();
	const editing: ReminderForm = {
		input: list.open.at(1)?.form ?? reminderBlankForm(),
		errors: {},
	};
	return [
		{
			title: "Reminders: loading",
			node: (
				<div class="reminders">
					<h2>{W.title}</h2>
					<RemindersView state="loading" message="" view={undefined} ui={ui()} focus={FOCUS} onRetry={none} />
				</div>
			),
		},
		{
			title: "Reminders: error with Try again",
			node: (
				<div class="reminders">
					<h2>{W.title}</h2>
					<RemindersView
						state="error"
						message="Check the connection and try again."
						view={undefined}
						ui={ui()}
						focus={FOCUS}
						onRetry={none}
					/>
				</div>
			),
		},
		{ title: "Reminders: none yet", node: page(viewOf([])) },
		{ title: "Reminders: overdue, due today, coming and done", node: page(list) },
		{
			title: "Reminders: only coming ones (nothing due)",
			node: page(viewOf(fixtures().filter((r) => r.id === "r4"))),
		},
		{
			title: "Reminders: everything done",
			node: page(viewOf(fixtures().filter((r) => r.done))),
		},
		{ title: "Reminders: list full", node: page({ ...list, full: true, canAdd: false }) },
		{
			title: "Reminders: Remove asking first",
			node: page(list, { confirmingRemove: "r1" }),
		},
		{
			title: "Reminders: a tick on its way",
			node: page(list, { busyId: "r2", notice: { kind: "working", title: W.updating } }),
		},
		{ title: "Reminders: saved", node: page(list, { notice: { kind: "saved", title: W.saved } }) },
		{ title: "Reminders: marked done", node: page(list, { notice: { kind: "saved", title: W.markedDone } }) },
		{
			title: "Reminders: gone",
			node: page(list, {
				notice: {
					kind: "refused",
					title: "That reminder isn't there any more. The list has been read again.",
				},
			}),
		},
		{
			title: "Reminders: a save that failed",
			node: page(list, { notice: { kind: "problem", title: W.problemSave } }),
		},
		{ title: "Reminders: the list may be out of date", node: page(list, { stale: true }) },
		{ title: "Reminders: add form, nothing typed", node: page(list, { form: typed({}) }) },
		{
			title: "Reminders: add form, every field wrong",
			node: page(list, {
				form: {
					input: reminderBlankForm(),
					errors: {
						text: "Enter what to remember, like Cancel the trial.",
						date: "Pick the day it is for.",
					},
				},
			}),
		},
		{
			title: "Reminders: add form, filled in",
			node: page(list, { form: typed({ text: "Call the insurance guy", date: "2026-12-08" }) }),
		},
		{ title: "Reminders: change form", node: page(list, { form: editing }) },
		{
			title: "Reminders: a save on its way",
			node: page(list, {
				form: typed({ text: "Call the insurance guy", date: "2026-12-08" }),
				saving: true,
				notice: { kind: "working", title: W.saving },
			}),
		},
	];
}
