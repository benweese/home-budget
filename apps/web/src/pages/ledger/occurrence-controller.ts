/**
 * The Ledger's "Edit this one" panel for one planned date of a recurring item (MR-251, MR-252): its fields, its mistakes and what
 * the last press said. Core words and checks it (`occurrenceForm`, `occurrenceEditCheck`); the data source writes it. The page's
 * own ledger controller reads the snapshot, so this one only asks it to read again after a write.
 */

import { batch, computed, signal } from "@preact/signals";
import {
	formatDay,
	formatMoney,
	occurrenceForm,
	ruleAmountQuestion,
	ruleAmountRequest,
	type IsoDate,
	type LedgerEntryView,
	type OccurrenceField,
	type OccurrenceRef,
	type RuleAmountQuestion,
} from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import type { LedgerController } from "./ledger-controller.ts";

/** Said when a change to a planned date got no answer. */
export const OCCURRENCE_UNSAVABLE = "Couldn't reach the server, so nothing was changed. Try again.";

/** What the "Update the recurring amount from now on?" answers say (MR-256). */
export const RULE_WORDS = {
	kept: "Kept for this date only. The recurring amount is unchanged.",
	failed:
		"Couldn't update the recurring amount, so nothing changed. This date keeps its own amount. Try again.",
	gone: "That recurring item changed or is gone, so the recurring amount was not updated. This date keeps its own amount.",
	updated: (name: string, cents: number, from: IsoDate): string =>
		`${name} is now ${formatMoney(cents)} from ${formatDay(from)}. To change it back, use the Recurring page.`,
} as const;

/** The message under each field of the panel that has a mistake. */
export type OccurrenceFieldErrors = Readonly<Partial<Record<OccurrenceField, string>>>;

/** What the last press told the person. A skip or a change offers Put it back for the date it changed. */
export type OccurrenceNotice =
	| { readonly kind: "done"; readonly text: string; readonly putBack?: OccurrenceRef }
	| { readonly kind: "problem"; readonly text: string };

/** Where focus goes next: the line's button (after Close), or the status line (after a press that said something). */
export interface OccurrenceFocus {
	readonly target: "line" | "status";
	readonly lineId: string;
	readonly seq: number;
}

type Press = "edit" | "skip" | "restore" | "rule";

/** The state and actions behind editing or skipping one planned date. */
export function createOccurrenceController(
	source: DataSource,
	ledger: LedgerController,
	makeRequestId: () => string = newRequestId,
) {
	/** The planned date open for editing, and the id of its line (focus returns there). */
	const open = signal<(OccurrenceRef & { readonly lineId: string }) | undefined>(undefined);
	const amount = signal("");
	const name = signal("");
	const date = signal("");
	const errors = signal<OccurrenceFieldErrors>({});
	const summary = signal("");
	const invalid = signal<{ readonly field: OccurrenceField; readonly seq: number } | undefined>(undefined);
	const openSeq = signal(0);
	const busy = signal<Press | undefined>(undefined);
	const notice = signal<OccurrenceNotice | undefined>(undefined);
	const noticeSeq = signal(0);
	const focus = signal<OccurrenceFocus | undefined>(undefined);
	/** After a saved amount that is not the rule's, and only for a person who may change the rule: the question (MR-256). */
	const question = signal<
		| (RuleAmountQuestion & { readonly lineId: string; readonly name: string; readonly date: string })
		| undefined
	>(undefined);
	/** Whether this person may change the Recurring page's amount: an admin, on a source that has the Recurring calls. */
	const canChangeRule = signal<boolean | undefined>(undefined);
	let invalidSeq = 0;
	let focusSeq = 0;
	/** The id of each kind of press still waiting for an answer: a retry of it reuses the id, so a double tap writes once. */
	const pending = new Map<Press, string>();

	const form = computed(() => {
		const current = open.value;
		const state = ledger.load.value;
		if (current === undefined || state.kind !== "ready") return undefined;
		return occurrenceForm(state.snapshot, current, source.now());
	});
	/** The panel is on the page while a date is open or its last answer is still to be read. */
	const shown = computed(() => open.value !== undefined || notice.value !== undefined);

	const idFor = (press: Press): string => {
		const known = pending.get(press);
		if (known !== undefined) return known;
		const made = makeRequestId();
		pending.set(press, made);
		return made;
	};
	const sayFocus = (target: OccurrenceFocus["target"], lineId: string): void => {
		focusSeq += 1;
		focus.value = { target, lineId, seq: focusSeq };
	};
	const say = (next: OccurrenceNotice, lineId: string): void => {
		noticeSeq.value += 1;
		notice.value = next;
		sayFocus("status", lineId);
	};
	const edited = (): void => {
		pending.clear();
		errors.value = {};
		summary.value = "";
	};

	const openFor = (entry: LedgerEntryView): void => {
		const state = ledger.load.value;
		const where = entry.occurrence;
		if (state.kind !== "ready" || where === undefined || busy.value !== undefined) return;
		const ref = { itemId: where.itemId, scheduled: where.scheduled };
		const found = occurrenceForm(state.snapshot, ref, source.now());
		if (found === undefined) return;
		batch(() => {
			ledger.closeAdd();
			ledger.closeEdit();
			open.value = { ...ref, lineId: entry.id };
			amount.value = found.values.amountText;
			name.value = found.values.name;
			date.value = found.values.date;
			errors.value = {};
			summary.value = "";
			invalid.value = undefined;
			notice.value = undefined;
			focus.value = undefined;
			openSeq.value += 1;
			pending.clear();
		});
	};

	const close = (): void => {
		const current = open.value;
		batch(() => {
			open.value = undefined;
			notice.value = undefined;
			if (current !== undefined) sayFocus("line", current.lineId);
		});
	};

	/** The panel's line about what was done goes: focus goes to the day's heading, like the edit form's. */
	const dismiss = (): void => {
		batch(() => {
			notice.value = undefined;
			ledger.moved.value += 1;
		});
	};

	/** What an answer in words says: a mistake on a field, or a date that is not there any more. */
	const refuse = async (
		answer: Extract<Awaited<ReturnType<DataSource["editOccurrence"]>>, { readonly ok: false }>,
		lineId: string,
	): Promise<void> => {
		if (answer.kind === "fields") {
			invalidSeq += 1;
			batch(() => {
				errors.value = Object.fromEntries(answer.problems.map((p) => [p.field, p.message]));
				summary.value = answer.summary;
				invalid.value = { field: answer.firstField, seq: invalidSeq };
				notice.value = undefined;
			});
			return;
		}
		// Same: nothing differs, so the form stays open to change. Gone: the date isn't there, so the page reads again.
		if (answer.kind === "same") {
			say({ kind: "problem", text: answer.message }, lineId);
			return;
		}
		await ledger.refresh();
		batch(() => {
			open.value = undefined;
			say({ kind: "problem", text: answer.message }, lineId);
		});
	};

	const run = async (
		press: Press,
		ref: OccurrenceRef,
		lineId: string,
		send: (requestId: string) => ReturnType<DataSource["editOccurrence"]>,
	): Promise<"edit" | "skip" | "restore" | undefined> => {
		if (busy.value !== undefined) return undefined;
		busy.value = press;
		try {
			const answer = await send(idFor(press));
			pending.delete(press);
			if (!answer.ok) {
				await refuse(answer, lineId);
				return undefined;
			}
			const read = await ledger.refresh();
			batch(() => {
				open.value = undefined;
				say(
					{
						kind: "done",
						text: read ? answer.confirmation : `${answer.confirmation} Reload the page to see it.`,
						...(answer.kind === "restore" ? {} : { putBack: ref }),
					},
					lineId,
				);
			});
			return answer.kind;
		} catch (error) {
			// Nothing was saved: the form stays as it was, and the id stays for a retry.
			say(
				{
					kind: "problem",
					text:
						error instanceof DataSourceError && error.message !== "" ? error.message : OCCURRENCE_UNSAVABLE,
				},
				lineId,
			);
			return undefined;
		} finally {
			busy.value = undefined;
		}
	};

	const save = async (): Promise<void> => {
		const current = open.value;
		if (current === undefined) return;
		const { lineId, ...ref } = current;
		const before = form.value;
		const typed = amount.value;
		const [shownName, shownDate] = [name.value, date.value];
		const done = await run("edit", ref, lineId, (requestId) =>
			source.editOccurrence({ ...ref, amountText: typed, name: shownName, date: shownDate, requestId }),
		);
		// A new amount that is not the recurring item's: ask whether it should be from now on (an admin's question).
		if (done === "edit" && before !== undefined && (await mayChangeRule())) {
			const asked = ruleAmountQuestion(before, typed);
			if (asked !== undefined) question.value = { ...asked, lineId, name: shownName, date: shownDate };
		}
	};

	const mayChangeRule = async (): Promise<boolean> => {
		if (canChangeRule.value !== undefined) return canChangeRule.value;
		let may: boolean;
		try {
			may = (await source.session()).role === "admin";
		} catch {
			may = false;
		}
		canChangeRule.value = may;
		return may;
	};

	/** "No, just this time": the date keeps its own amount and the rule stays. */
	const keepThisTime = (): void => {
		const asked = question.value;
		if (asked === undefined) return;
		batch(() => {
			question.value = undefined;
			say({ kind: "done", text: RULE_WORDS.kept }, asked.lineId);
		});
	};

	/**
	 * "Yes, update the recurring amount": the same save the Recurring page sends for a new amount, from the date's own day on (core's
	 * `ruleAmountRequest`). The new rule is a new row, so this date's own change goes with the old row and the date reads the rule. A
	 * failure leaves the date as it was and the question open, so it can be tried again.
	 */
	const updateRule = async (): Promise<void> => {
		const asked = question.value;
		if (asked === undefined || busy.value !== undefined) return;
		busy.value = "rule";
		try {
			const snapshot = await source.recurringSnapshot();
			const record = snapshot.items.find((item) => item.id === asked.itemId);
			if (record === undefined) {
				batch(() => {
					question.value = undefined;
					say({ kind: "problem", text: RULE_WORDS.gone }, asked.lineId);
				});
				return;
			}
			const request = ruleAmountRequest(record, asked.newCents, asked.scheduled, snapshot.today);
			const result = await source.saveRecurring({ ...request, requestId: idFor("rule") });
			pending.delete("rule");
			if (result.kind !== "saved") {
				say(
					{ kind: "problem", text: result.kind === "refused" ? RULE_WORDS.failed : RULE_WORDS.gone },
					asked.lineId,
				);
				return;
			}
			// The new rule is a new row with an id of its own, so this date's change (kept under the old row's id) no longer applies:
			// the date reads the rule, which now says the same amount.
			const read = await ledger.refresh();
			batch(() => {
				question.value = undefined;
				say(
					{
						kind: "done",
						text: `${RULE_WORDS.updated(asked.name, asked.newCents, request.schedule.start)}${read ? "" : " Reload the page to see it."}`,
					},
					asked.lineId,
				);
			});
		} catch (error) {
			say(
				{
					kind: "problem",
					text: error instanceof DataSourceError && error.message !== "" ? error.message : RULE_WORDS.failed,
				},
				asked.lineId,
			);
		} finally {
			busy.value = undefined;
		}
	};
	const skip = async (): Promise<void> => {
		const current = open.value;
		if (current === undefined) return;
		const { lineId, ...ref } = current;
		await run("skip", ref, lineId, (requestId) => source.skipOccurrence({ ...ref, requestId }));
	};
	/** Put it back: from the panel, from the notice's own button, or from a skipped date's line. */
	const putBack = async (
		ref: OccurrenceRef,
		lineId = `skipped:${ref.itemId}:${ref.scheduled}`,
	): Promise<void> => {
		await run("restore", ref, lineId, (requestId) => source.restoreOccurrence({ ...ref, requestId }));
	};

	return {
		open,
		amount,
		name,
		date,
		errors,
		summary,
		invalid,
		openSeq,
		busy,
		notice,
		noticeSeq,
		focus,
		question,
		keepThisTime,
		updateRule,
		form,
		shown,
		openFor,
		close,
		dismiss,
		save,
		skip,
		putBack,
		setAmount: (value: string) => {
			edited();
			amount.value = value;
		},
		setName: (value: string) => {
			edited();
			name.value = value;
		},
		setDate: (value: string) => {
			edited();
			date.value = value;
		},
	};
}

/** What the planned-date panel is wired to. */
export type OccurrenceController = ReturnType<typeof createOccurrenceController>;

/** A skipped date's id on the page, for focus after Put it back. */
export const skippedId = (itemId: string, scheduled: IsoDate): string => `skipped:${itemId}:${scheduled}`;
