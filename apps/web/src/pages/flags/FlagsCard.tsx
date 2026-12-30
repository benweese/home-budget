import {
	bankTodo,
	settingsTodo,
	FLAG_SEVERITY_WORDS,
	formatDay,
	formatMoney,
	todoRows,
	TODO_EMPTY_TEXT,
	TODO_TITLE,
	type Flag,
	type FlagSeverity,
	type FlagsReminderRow,
	type JobHealthLine,
	type TodoBankRow,
	type TodoSettingsRow,
	type TodoRow,
} from "@home-budget/core";
import { useId } from "preact/hooks";
import { Button } from "../../components/Button.tsx";
import { Chip } from "../../components/Chip.tsx";
import { Icon } from "../../components/Icon.tsx";
import { LinkButton } from "../../components/LinkButton.tsx";
import { Money } from "../../components/Money.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { PATHS } from "../../paths.ts";
import type { FlagsController, FlagsLoad } from "./flags-controller.ts";
import { useFlagFocus } from "./use-flag-focus.ts";

/** What a flag's answer buttons say, in full: the visible words, then which flag (two of one kind differ by amount and day). */
const answerLabel = (words: string, flag: Flag): string =>
	flag.amountCents === 0
		? `${words}: ${flag.title}, ${formatDay(flag.date)}`
		: `${words}: ${flag.title}, ${formatMoney(Math.abs(flag.amountCents))}, ${formatDay(flag.date)}`;

/** The visible words of the two answers. */
export const FINE_WORDS = "It's fine";
/** The button that puts a flag away for a week. */
export const REMIND_WORDS = "Remind me in a week";
/** The admin's third answer on a price that went up: the rule changes from the charge's day on (MR-256). */
export const UPDATE_RULE_WORDS = "Yes, update the recurring amount";
/** The visible words of the two answers that leave the recurring amount alone: "It's fine" is "No, just this time". */
export const NO_JUST_THIS_WORDS = "No, just this time";
/** A Member's way to ask the admin for that update (MR-282): one press, the flag then says who asked. */
export const ASK_ADMIN_WORDS = "Ask the admin to update it";
/** The admin's answers on a bill that probably ended (MR-390): it gets a last day, or it goes on. */
export const ENDED_WORDS = "Yes, it ended";
/** The admin's "no" to whether a bill has ended. */
export const STILL_GOING_WORDS = "No, it's still going";
/** Screen reader name of the "it ended" button, telling flags apart. */
export const endedLabel = (flag: Flag): string => answerLabel(ENDED_WORDS, flag);
/** Screen reader name of a Member's ask-the-admin button. */
export const askAdminLabel = (flag: Flag): string => answerLabel(ASK_ADMIN_WORDS, flag);
/** Screen reader name of the admin's update-the-amount button. */
export const updateRuleLabel = (flag: Flag): string => answerLabel(UPDATE_RULE_WORDS, flag);

/** The name of a flag's "It's fine" button for a screen reader: it starts with the visible words and tells two flags of one kind apart. */
export const fineLabel = (flag: Flag): string => answerLabel(FINE_WORDS, flag);
/** The name of a flag's "Remind me in a week" button, made the same way. */
export const remindLabel = (flag: Flag): string => answerLabel(REMIND_WORDS, flag);

/**
 * The two answers to a flag, side by side where they fit and stacked where they don't (they wrap, so the largest text and a 320px
 * screen never push the page sideways). "It's fine" carries `data-flag-item` when `itemRef` is set, so after an Undo focus comes back
 * to the flag's own control.
 */
export function FlagAnswers({
	flag,
	flags,
	itemRef = false,
}: {
	flag: Flag;
	flags: FlagsController;
	itemRef?: boolean;
}) {
	const busy = flags.busy.value.has(flag.id);
	const updatable = flag.facts.rule === "price-up" && flags.canChangeRule.value;
	const askable = flag.facts.rule === "price-up" && flag.asked === undefined && flags.canAsk.value;
	const endable = flag.facts.rule === "probably-ended" && flags.canEndRule.value;
	const askedText = flag.facts.rule === "price-up" ? flags.askedText(flag) : undefined;
	return (
		<>
			{askedText !== undefined && (
				<p
					class="flag-asked"
					tabIndex={-1}
					ref={(element) => {
						element?.setAttribute("data-flag-ask", flag.id);
					}}
				>
					<Icon name="info" />
					<span>{askedText}</span>
				</p>
			)}
			<div class="flag-actions">
				{askable && (
					<Button
						variant="secondary"
						label={askAdminLabel(flag)}
						busy={busy}
						onPress={() => {
							void flags.askAdmin(flag);
						}}
					>
						{ASK_ADMIN_WORDS}
					</Button>
				)}
				{endable && (
					<Button
						variant="secondary"
						label={endedLabel(flag)}
						busy={busy}
						onPress={() => {
							void flags.endRule(flag);
						}}
					>
						{ENDED_WORDS}
					</Button>
				)}
				{updatable && (
					<Button
						variant="secondary"
						label={updateRuleLabel(flag)}
						busy={busy}
						onPress={() => {
							void flags.updateRule(flag);
						}}
					>
						{UPDATE_RULE_WORDS}
					</Button>
				)}
				<Button
					variant="secondary"
					label={
						updatable
							? answerLabel(NO_JUST_THIS_WORDS, flag)
							: endable
								? answerLabel(STILL_GOING_WORDS, flag)
								: fineLabel(flag)
					}
					busy={busy}
					{...(itemRef
						? {
								buttonRef: (element: HTMLButtonElement | null) => {
									element?.setAttribute("data-flag-item", flag.id);
								},
							}
						: {})}
					onPress={() => {
						void flags.dismiss(flag);
					}}
				>
					{updatable ? NO_JUST_THIS_WORDS : endable ? STILL_GOING_WORDS : FINE_WORDS}
				</Button>
				<Button
					variant="secondary"
					label={remindLabel(flag)}
					busy={busy}
					onPress={() => {
						void flags.remind(flag);
					}}
				>
					{REMIND_WORDS}
				</Button>
			</div>
		</>
	);
}

/** How much a row wants attention, in words with an icon. */
function SeverityChip({ severity }: { severity: FlagSeverity }) {
	return (
		<Chip tone={severity === "low" ? "neutral" : "caution"} icon={severity === "low" ? "info" : "alert"}>
			{FLAG_SEVERITY_WORDS[severity]}
		</Chip>
	);
}

/** A failed press says so here, beside the buttons that were pressed, not only at the top of a card that may be out of sight. */
function RowFailure({ id, flags }: { id: string; flags: FlagsController }) {
	if (flags.failure.value?.flagId !== id) return null;
	return (
		<p class="flag-failure" role="alert">
			<Icon name="alert" />
			<span>{flags.failure.value.text}</span>
		</p>
	);
}

/** One flag: how much it matters in words, what it is, why, the amount, and its two answers. */
function FlagItem({ flag, flags }: { flag: Flag; flags: FlagsController }) {
	return (
		<li class={`flag-item flag-item--${flag.severity}`}>
			<p class="flag-top">
				<SeverityChip severity={flag.severity} />
				{/* A flag about no money (a canary token was caught) has no amount to show. */}
				{flag.amountCents !== 0 && (
					<span class="flag-amount">
						<Money cents={flag.amountCents} flow />
					</span>
				)}
			</p>
			<h3 class="flag-title">{flag.title}</h3>
			<p class="flag-reason">{flag.reason}</p>
			<FlagAnswers flag={flag} flags={flags} itemRef />
			<RowFailure id={flag.id} flags={flags} />
		</li>
	);
}

/** An answered flag (It's fine or Remind me), with the way back. */
export function UndoLine({
	flags,
	id,
	text,
	onUndo,
}: {
	flags: FlagsController;
	id: string;
	text: string;
	/** A reminder's line brings back its own way; a flag's (the default) goes through `flags.undo`. */
	onUndo?: () => void;
}) {
	const busy = flags.busy.value.has(id);
	return (
		<li class="flag-undo">
			<span>{text}</span>
			<Button
				variant="secondary"
				label={`Undo. ${text}`}
				busy={busy}
				buttonRef={(element) => {
					element?.setAttribute("data-flag-undo", id);
				}}
				onPress={
					onUndo ??
					(() => {
						void flags.undo(id);
					})
				}
			>
				Undo
			</Button>
		</li>
	);
}

/** Said in place of "Nothing to do." while the reminders aren't known. */
export const NO_FLAGS_WORDS = "No flags to answer.";

/** What a reminder's buttons say, in full: the visible words, then which reminder. */
export const MARK_DONE_WORDS = "Mark done";
/** Screen reader name of a reminder's "Mark done". */
export const doneLabel = (row: FlagsReminderRow): string => `${MARK_DONE_WORDS}: ${row.text}`;
/** Screen reader name of a reminder's "Remind me in a week". */
export const moveLabel = (row: FlagsReminderRow): string => `${REMIND_WORDS}: ${row.text}`;

/** A due reminder: how late in words, its text, and its two answers. */
function ReminderItem({ row, flags }: { row: FlagsReminderRow; flags: FlagsController }) {
	const busy = flags.busy.value.has(row.id);
	return (
		<li class="flag-item flag-item--reminder">
			<p class="flag-top">
				<Chip tone="caution" icon="alert">
					{row.statusText}
				</Chip>
			</p>
			<h3 class="flag-title">{row.text}</h3>
			<div class="flag-actions">
				<Button
					variant="secondary"
					label={doneLabel(row)}
					busy={busy}
					buttonRef={(element) => {
						element?.setAttribute("data-flag-item", row.id);
					}}
					onPress={() => {
						void flags.reminderDone(row);
					}}
				>
					{MARK_DONE_WORDS}
				</Button>
				<Button
					variant="secondary"
					label={moveLabel(row)}
					busy={busy}
					onPress={() => {
						void flags.reminderSnooze(row);
					}}
				>
					{REMIND_WORDS}
				</Button>
			</div>
			<RowFailure id={row.id} flags={flags} />
		</li>
	);
}

/** What is wrong or waiting at the bank, and the way to the page that fixes it. */
function BankItem({ bank }: { bank: TodoBankRow }) {
	return (
		<li class={`flag-item flag-item--bank flag-item--${bank.severity}`}>
			<p class="flag-top">
				<SeverityChip severity={bank.severity} />
			</p>
			<h3 class="flag-title">{bank.title}</h3>
			{bank.lines.map((line) => (
				<p key={line} class="flag-reason">
					{line}
				</p>
			))}
			<div class="flag-actions">
				<LinkButton href={PATHS.reconcile} internal>
					{bank.linkText}
				</LinkButton>
			</div>
		</li>
	);
}

/** Settings rows that want filling in, in the warnings' own words. */
function SettingsItem({ settings }: { settings: TodoSettingsRow }) {
	return (
		<li class="flag-item flag-item--settings flag-item--high">
			<p class="flag-top">
				<SeverityChip severity="high" />
			</p>
			<h3 class="flag-title">{settings.title}</h3>
			{settings.lines.map((line) => (
				<p key={line} class="flag-reason">
					{line}
				</p>
			))}
		</li>
	);
}

/** One row of the list, by what it is. */
function TodoItem({ row, flags, isAdmin }: { row: TodoRow; flags: FlagsController; isAdmin: boolean }) {
	switch (row.kind) {
		case "bank":
			return <BankItem bank={row.bank} />;
		case "settings":
			return <SettingsItem settings={row.settings} />;
		case "flag":
			return <FlagItem flag={row.flag} flags={flags} />;
		case "reminder":
			return <ReminderItem row={row.reminder} flags={flags} />;
		case "retirement":
			return (
				<li class="flag-item">
					<p class="flag-top">
						<Chip tone="caution" icon="alert">
							Due
						</Chip>
					</p>
					<h3 class="flag-title">{row.nudge.title}</h3>
					<p class="flag-reason">{row.nudge.text} The page is listed on your Account page.</p>
				</li>
			);
		case "needs-note":
			return (
				<li class="flag-item">
					<p class="flag-top">
						{/* The Member writes the notes, so it is hers to do; the admin only hears of it. */}
						<SeverityChip severity={isAdmin ? "low" : "medium"} />
					</p>
					<h3 class="flag-title">Payment notes</h3>
					<p class="flag-reason">{row.text}</p>
				</li>
			);
	}
}

/** What the inside of the To do card is drawn from. */
export interface FlagsBodyProps {
	readonly load: FlagsLoad;
	readonly flags: FlagsController;
	/** The bank status the dashboard already has; with it the admin's bank problems and Settings warnings are rows. */
	readonly health?: JobHealthLine | undefined;
	/** Entries waiting on the Reconcile page (the admin's). */
	readonly reconcileNeeds?: number | undefined;
	/** "1 Venmo payment needs a note …", "" when none. */
	readonly needsNote?: string | undefined;
	readonly isAdmin?: boolean | undefined;
}

/** The list and what goes with it: the flags' read may still be out (or have failed), and the other rows show all the same. */
export function FlagsBody({
	load,
	flags,
	health,
	reconcileNeeds = 0,
	needsNote,
	isAdmin = false,
}: FlagsBodyProps) {
	const view = load.kind === "ready" ? load.view : undefined;
	const due = flags.dueReminders.value;
	const rows = todoRows({
		bank: health === undefined ? undefined : bankTodo(health, reconcileNeeds, isAdmin),
		settings: health === undefined ? undefined : settingsTodo(health, isAdmin),
		flags: view?.flags,
		reminders: due?.rows,
		nudge: flags.retirementNudge.value,
		needsNote,
	});
	const lines = flags.dismissedLines.value;
	const reminderLines = flags.reminderLines.value;
	const ruleLines = flags.ruleLines.value;
	const back = flags.reminderBack.value;
	const failure = flags.failure.value;
	return (
		<>
			{load.kind === "loading" && <p role="status">Checking for flags…</p>}
			{load.kind === "error" && (
				<div class="flag-error" role="alert">
					<p>{load.message}</p>
					<Button
						onPress={() => {
							void flags.start();
						}}
					>
						Try again
					</Button>
				</div>
			)}
			{failure !== undefined && !rows.some((row) => row.key === failure.flagId) && (
				<p
					class="flag-failure"
					role="alert"
					tabIndex={-1}
					ref={(element) => {
						element?.setAttribute("data-flag-failure", failure.flagId);
					}}
				>
					<Icon name="alert" />
					<span>{failure.text}</span>
				</p>
			)}
			{rows.length > 0 && (
				<ul class="flag-list">
					{rows.map((row) => (
						<TodoItem key={row.key} row={row} flags={flags} isAdmin={isAdmin} />
					))}
				</ul>
			)}
			{view !== undefined && rows.length === 0 && (
				<div class="flag-empty">
					<p class="flag-empty-words">
						<Icon name="check" />
						{/* Without the reminders read, only the flags are known to be clear. */}
						<span>{flags.remindersKnown.value ? TODO_EMPTY_TEXT : NO_FLAGS_WORDS}</span>
					</p>
				</div>
			)}
			{view !== undefined && view.moreCount > 0 && (
				<p class="flag-more">{`And ${String(view.moreCount)} more flags. Answer one to see the next.`}</p>
			)}
			{due !== undefined && (
				<div class="flag-reminders">
					{due.moreText !== "" && <p class="flag-more">{due.moreText}</p>}
					<LinkButton href={PATHS.reminders} internal>
						Open Reminders
					</LinkButton>
				</div>
			)}
			{view !== undefined && <p class="dash-widget-sub">{view.checkedText}</p>}
			{ruleLines.length > 0 && (
				<ul class="flag-undo-list" aria-label="Recurring amounts updated just now">
					{ruleLines.map((line) => (
						<li
							key={line.flagId}
							class="flag-undo"
							tabIndex={-1}
							ref={(element) => {
								element?.setAttribute("data-flag-rule", line.flagId);
							}}
						>
							<span>{line.text}</span>
						</li>
					))}
				</ul>
			)}
			{back !== undefined && (
				<p
					class="flag-undo"
					tabIndex={-1}
					ref={(element) => {
						element?.setAttribute("data-flag-item", back.id);
					}}
				>
					{back.text}
				</p>
			)}
			{lines.length + reminderLines.length > 0 && (
				<ul class="flag-undo-list" aria-label="Answered just now">
					{reminderLines.map((line) => (
						<UndoLine
							key={line.row.id}
							flags={flags}
							id={line.row.id}
							text={line.text}
							onUndo={() => {
								void flags.reminderUndo(line.row.id);
							}}
						/>
					))}
					{lines.map((line) => (
						<UndoLine key={line.flag.id} flags={flags} id={line.flag.id} text={line.text} />
					))}
				</ul>
			)}
		</>
	);
}

/** The dashboard's To do card (MR-475). A controller of its own page is handed in (the dashboard's, the gallery's). */
export function FlagsCard({ flags, ...rest }: Omit<FlagsBodyProps, "load">) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	useFlagFocus(flags);
	const load = flags.load.value;
	return (
		<section class="card dash-flags" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{TODO_TITLE}</h2>
			<FlagsBody load={load} flags={flags} {...rest} />
			<p class="visually-hidden" role="status">
				{flags.say.value}
			</p>
		</section>
	);
}
