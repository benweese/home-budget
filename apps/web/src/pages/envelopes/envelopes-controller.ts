/**
 * Everything the Envelopes page does, as signals: loading the list, the add / edit form, saving, the two-step Close and
 * Reopen. It reads and writes only through a {@link DataSource} and hands every rule to `@home-budget/core` (`envelopesPage`
 * words the list, `envelopeFormCheck` checks the form, `reopenCheck` says what can reopen). Nothing here adds up money or
 * decides who may change what. The components only show these signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import {
	blankEnvelopeForm,
	blankFundCorrectionForm,
	blankFundMoneyForm,
	envelopeDay,
	envelopeFormCheck,
	envelopeWeek,
	envelopesPage,
	formFromRecord,
	fundCorrectionCheck,
	fundMoneyCheck,
	suggestEnvelopeTag,
	weekOpensAgain,
	type EnvelopeFormField,
	type EnvelopeFormInput,
	type EnvelopeRecord,
	type EnvelopeRowView,
	type EnvelopesPage,
	type EnvelopesSnapshot,
	type FundMoneyField,
	type FundMoneyInput,
	type FundMoneyKind,
	type IsoDate,
	type UndoOutcome,
	type WeekAction,
} from "@home-budget/core";
import type { EnvelopeChangeResult, EnvelopeSaveBody, EnvelopeSaveResult } from "@home-budget/core/wire";
import { announceChange, outcomeOfResult } from "../../toast/toasts.ts";
import { ERROR_SUMMARY_FROM } from "../../components/list-kit.ts";
import { DataSourceError, type DataSource, type Role } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { ENVELOPES_WORDS as W } from "./envelopes-words.ts";

export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly snapshot: EnvelopesSnapshot };

/** The form is open for a new envelope, or for the envelope `id`. */
export type Editing = { readonly kind: "new" } | { readonly kind: "edit"; readonly id: string };

export type FormErrors = Readonly<Partial<Record<EnvelopeFormField, string>>>;

/**
 * The "Money back from savings", "Give money back" or "Correct what's left" form is open on the fund `id`. A correction reuses the
 * form's three fields: `amountText` is what the fund should have LEFT.
 */
export type MoneyFormKind = FundMoneyKind | "correct";
export interface MoneyForm {
	readonly id: string;
	readonly kind: MoneyFormKind;
	readonly input: FundMoneyInput;
}

/** The correction just made, so the status box can offer its Undo. */
export interface MadeCorrection {
	readonly fundId: string;
	readonly correctionId: string;
}

export type MoneyErrors = Readonly<Partial<Record<FundMoneyField, string>>>;

/** What the last press told the person, in words (announced as a status). `lines` are extra sentences under the title. */
export interface Notice {
	readonly kind: "working" | "saved" | "closed" | "refused" | "gone" | "problem";
	readonly title: string;
	readonly lines: readonly string[];
}

/**
 * Where focus goes next. `status`, `add`, `form` (the open editor's heading, beside the list or covering it), `summary` (the error
 * summary), `field:<field>`, `edit:<id>`, `close:<id>`, `keep:<id>`, `reopen:<id>`, and for a fund's money form `money-form` (its
 * heading), `money:<field>`, `deposit:<id>`, `giveback:<id>`.
 */
export interface FocusTarget {
	readonly id: string;
	/** Counts up each time, so the page moves focus again even to the same place. */
	readonly seq: number;
}

/** The correction form's field names as the money form's inputs know them: what Left should be sits in the "amount" input. */
const toMoneyErrors = (errors: Readonly<Partial<Record<"left" | "day" | "note", string>>>): MoneyErrors => ({
	...(errors.left === undefined ? {} : { amount: errors.left }),
	...(errors.day === undefined ? {} : { day: errors.day }),
	...(errors.note === undefined ? {} : { note: errors.note }),
});

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/**
 * `role` is who is looking. Both people change custom and fund envelopes (MR-132), so every press works for both; the role only
 * picks core's words (the weekly envelopes' reason names the admin for a member), and a fund's money (back from savings, a check
 * back, a correction and its Undo: MR-135, MR-138) is the admin's alone: the controller ignores it for a member (core's rows give a member no `canDeposit`, `canReturn` or `canCorrect`). What nobody may change (a weekly or archived
 * envelope, another person's private one) has no button in core's rows, and the Worker answers a press on it with words.
 */
export function createEnvelopesController(
	source: DataSource,
	role: Role,
	makeRequestId: () => string = newRequestId,
) {
	/** A fund's money (back from savings, a check back: MR-135; a correction and its Undo: MR-138) is the admin's; every other press works for both people. */
	const mayMoveMoney = role === "admin";
	/** Closing a weekly envelope for the week stays the admin's (MR-184). */
	const mayCloseWeek = role === "admin";
	const load = signal<LoadState>({ kind: "loading" });
	const editing = signal<Editing | undefined>(undefined);
	const form = signal<EnvelopeFormInput | undefined>(undefined);
	const errors = signal<FormErrors>({});
	const saving = signal(false);
	/** A fund's money form (put money in, or give some back), and its mistakes. */
	const moneyForm = signal<MoneyForm | undefined>(undefined);
	const moneyErrors = signal<MoneyErrors>({});
	const moneySaving = signal(false);
	/** The correction the last press made, until something else is done: the status box offers its Undo. */
	const madeCorrection = signal<MadeCorrection | undefined>(undefined);
	/** The envelope asking "Close?" before it goes through. */
	const confirmingClose = signal<string | undefined>(undefined);
	/** The envelope whose close or reopen is on its way. */
	const changing = signal<string | undefined>(undefined);
	const notice = signal<Notice | undefined>(undefined);
	const focusTarget = signal<FocusTarget>({ id: "status", seq: 0 });
	/** After a write whose list couldn't be read again: what shows may be out of date. */
	const staleList = signal(false);
	/** The tag was typed by hand, so the name no longer fills it in. */
	const tagTouched = signal(false);
	/** The request id of each write that hasn't been answered yet: a retry of the very same press reuses it, so it writes once. */
	const requestIds = new Map<string, string>();

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	const snapshotOf = (): EnvelopesSnapshot | undefined => {
		const state = load.value;
		return state.kind === "ready" ? state.snapshot : undefined;
	};

	let pageMemo: { readonly snapshot: EnvelopesSnapshot; readonly page: EnvelopesPage } | undefined;
	const page = (): EnvelopesPage | undefined => {
		const snapshot = snapshotOf();
		if (snapshot === undefined) return undefined;
		if (pageMemo?.snapshot === snapshot) return pageMemo.page;
		const built = envelopesPage(snapshot, role);
		pageMemo = { snapshot, page: built };
		return built;
	};

	/** The envelope being edited, as the list has it now. */
	const currentOf = (): EnvelopeRecord | undefined => {
		const mode = editing.value;
		return mode?.kind === "edit" ? snapshotOf()?.envelopes.find((e) => e.id === mode.id) : undefined;
	};

	/** The row (open, closed or weekly) the page words for `id`: what a form is open on. */
	const rowOf = (id: string): EnvelopeRowView | undefined => {
		const words = page();
		return words === undefined
			? undefined
			: [...words.open, ...words.closed, ...words.weekly].find((r) => r.id === id);
	};

	/** The row the open form (or money form) is on, in core's words; none while a new envelope is being made. */
	const editedRow = (): EnvelopeRowView | undefined => {
		const mode = editing.value;
		const open = moneyForm.value;
		if (mode?.kind === "edit") return rowOf(mode.id);
		return open === undefined ? undefined : rowOf(open.id);
	};

	/** The form as the check reads it. */
	const check = () => {
		const snapshot = snapshotOf();
		const values = form.value;
		if (snapshot === undefined || values === undefined) return undefined;
		const current = currentOf();
		return envelopeFormCheck(
			{ today: snapshot.today, taken: snapshot.taken, ...(current === undefined ? {} : { current }) },
			values,
		);
	};

	/** The warnings a good form carries (a total under what is spent); a form with mistakes has none to show yet. */
	const warnings = (): readonly string[] => {
		const checked = check();
		return checked?.ok === true ? checked.warnings : [];
	};

	const read = async (): Promise<EnvelopesSnapshot> => source.envelopesEditorSnapshot();

	/** Reads the page's data. On a first load or a retry the page shows "Loading…" until it arrives. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			const snapshot = await read();
			batch(() => {
				load.value = { kind: "ready", snapshot };
				staleList.value = false;
			});
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, W.unreadable) };
		}
	};

	/** Reads again without hiding the page. A failure keeps what is on screen and says so by returning false. */
	const refresh = async (): Promise<boolean> => {
		try {
			const snapshot = await read();
			batch(() => {
				load.value = { kind: "ready", snapshot };
				staleList.value = false;
			});
			return true;
		} catch {
			staleList.value = true;
			return false;
		}
	};

	const closeForm = (): void => {
		batch(() => {
			editing.value = undefined;
			form.value = undefined;
			errors.value = {};
			tagTouched.value = false;
		});
	};

	/** While a save or a change is in flight the form and the rows stay as they are: the answer lands on what was sent. */
	const inFlight = (): boolean => saving.value || changing.value !== undefined || moneySaving.value;

	const openAdd = (): void => {
		const snapshot = snapshotOf();
		if (snapshot === undefined || inFlight()) return;
		batch(() => {
			editing.value = { kind: "new" };
			form.value = blankEnvelopeForm(snapshot.today);
			errors.value = {};
			notice.value = undefined;
			tagTouched.value = false;
			confirmingClose.value = undefined;
			moneyForm.value = undefined;
			madeCorrection.value = undefined;
		});
		moveFocus("form");
	};

	const openEdit = (id: string): void => {
		const row = snapshotOf()?.envelopes.find((e) => e.id === id);
		if (row === undefined || row.hidden || inFlight()) return;
		batch(() => {
			editing.value = { kind: "edit", id };
			form.value = formFromRecord(row);
			errors.value = {};
			notice.value = undefined;
			tagTouched.value = true;
			confirmingClose.value = undefined;
			moneyForm.value = undefined;
		});
		moveFocus("form");
	};

	/** After a refused form: with two or more mistakes focus goes to the summary, with one to its field. */
	const focusMistakes = (
		mistakes: Readonly<Record<string, string | undefined>>,
		first: string,
		field: string,
	): void => {
		const count = Object.values(mistakes).filter((message) => message !== undefined).length;
		moveFocus(count >= ERROR_SUMMARY_FROM ? "summary" : `${field}:${first}`);
	};

	/** A link in the error summary: focus goes to that field. */
	const goToField = (field: EnvelopeFormField): void => {
		moveFocus(`field:${field}`);
	};
	const goToMoneyField = (field: FundMoneyField): void => {
		moveFocus(`money:${field}`);
	};

	/** Cancel: the form closes and focus goes back to the button that opened it. */
	const cancel = (): void => {
		const mode = editing.value;
		if (mode === undefined || inFlight()) return;
		closeForm();
		moveFocus(mode.kind === "new" ? "add" : `edit:${mode.id}`);
	};

	const setField = <K extends keyof EnvelopeFormInput>(field: K, value: EnvelopeFormInput[K]): void => {
		const values = form.value;
		if (values === undefined || inFlight()) return;
		batch(() => {
			let next: EnvelopeFormInput = { ...values, [field]: value };
			// A new envelope's tag follows its name until the tag is typed by hand.
			const followsName = field === "name" && editing.value?.kind === "new" && !tagTouched.value;
			if (followsName) next = { ...next, tag: suggestEnvelopeTag(String(value)) };
			if (field === "tag") tagTouched.value = true;
			// A fund is always shared, so choosing one clears the private box.
			if (field === "kind" && value === "fund") next = { ...next, private: false };
			form.value = next;
			// A mistake is cleared as soon as its field is touched; the form is checked again at the next save.
			const touched: readonly (EnvelopeFormField | undefined)[] = [
				field === "amountText" ? "amount" : field === "id" ? undefined : field,
				followsName ? "tag" : undefined,
			];
			if (touched.some((key) => key !== undefined && errors.value[key] !== undefined)) {
				errors.value = Object.fromEntries(
					Object.entries(errors.value).filter(([name]) => !touched.some((key) => key === name)),
				);
			}
		});
	};

	/** The request id for this exact write: the same press sent again reuses it; any change to what is sent makes a new one. */
	const requestIdFor = (key: string): string => {
		const known = requestIds.get(key);
		if (known !== undefined) return known;
		const made = makeRequestId();
		requestIds.set(key, made);
		return made;
	};

	// -----------------------------------------------------------------------------------------------------------------
	// The way back after a write (the change notice's Undo)

	/** The reversing write's answer as the notice's outcome; the list is read again either way. */
	const outcomeOf = async (
		run: () => Promise<EnvelopeSaveResult | EnvelopeChangeResult>,
		done: string,
	): Promise<UndoOutcome> => {
		const result = await run();
		await refresh();
		return outcomeOfResult(result, done, ["saved", "closed", "reopened"]);
	};

	const recordOf = (id: string): EnvelopeRecord | undefined =>
		snapshotOf()?.envelopes.find((e) => e.id === id);

	/** A saved envelope as the form's write puts it there, or nothing for one whose fields this person can't see. */
	const requestOf = (row: EnvelopeRecord): Omit<EnvelopeSaveBody, "requestId" | "version"> | undefined =>
		row.name === null ||
		row.tag === null ||
		row.kind === null ||
		row.start === null ||
		row.end === null ||
		row.amountCents === null
			? undefined
			: {
					id: row.id,
					name: row.name,
					tag: row.tag,
					kind: row.kind,
					start: row.start,
					end: row.end,
					cents: row.amountCents,
					private: row.private,
				};

	/** After a change to an envelope: Undo saves what it was, against the version the save left (a later change stops it). */
	const offerUndoSave = (id: string, before: EnvelopeRecord): void => {
		const after = recordOf(id);
		const old = requestOf(before);
		// A save that changed nothing the form holds has nothing to undo.
		if (after === undefined || old === undefined || JSON.stringify(old) === JSON.stringify(requestOf(after)))
			return;
		const version = after.version;
		const name = before.name ?? "";
		announceChange("saved", name, () =>
			outcomeOf(
				() => source.saveEnvelope({ ...old, version, requestId: makeRequestId() }),
				W.undoneSave(name),
			),
		);
	};

	/** After Close or Reopen: Undo does the other one, against the version it left. */
	const offerUndoChange = (id: string, name: string, action: "close" | "reopen"): void => {
		const after = recordOf(id);
		if (after === undefined) return;
		const version = after.version;
		announceChange("saved", name, () =>
			outcomeOf(
				() => {
					const body = { requestId: makeRequestId(), version };
					return action === "close" ? source.reopenEnvelope(id, body) : source.closeEnvelope(id, body);
				},
				action === "close" ? W.undoneClose(name) : W.undoneReopen(name),
			),
		);
	};

	/** After Close this week or Reopen: Undo does the other one for the same week, against the version it left. */
	const offerUndoWeek = (id: string, name: string, action: WeekAction, weekStart: IsoDate): void => {
		const after = recordOf(id);
		if (after === undefined) return;
		const version = after.version;
		announceChange("saved", name, () =>
			outcomeOf(
				() => {
					const body = { requestId: makeRequestId(), version, weekStart };
					return action === "close"
						? source.reopenEnvelopeWeek(id, body)
						: source.closeEnvelopeWeek(id, body);
				},
				action === "close" ? W.undoneWeekClose(name) : W.undoneWeekReopen(name),
			),
		);
	};

	const save = async (): Promise<void> => {
		const mode = editing.value;
		const checked = check();
		if (mode === undefined || checked === undefined || saving.value || moneySaving.value) return;
		if (!checked.ok) {
			batch(() => {
				errors.value = checked.errors;
				notice.value = undefined;
			});
			focusMistakes(checked.errors, checked.first, "field");
			return;
		}
		const current = currentOf();
		const request = checked.request;
		const beforeRow = current;
		const sent = { ...request, ...(current === undefined ? {} : { version: current.version }) };
		const key = `save|${JSON.stringify(sent)}`;
		// Only the press being retried keeps its id: a changed form is a new press, so older ids for other contents go.
		for (const known of [...requestIds.keys()])
			if (known.startsWith("save|") && known !== key) requestIds.delete(known);
		const requestId = requestIdFor(key);
		batch(() => {
			errors.value = {};
			saving.value = true;
			notice.value = { kind: "working", title: W.workingSave, lines: [] };
		});
		try {
			const result = await source.saveEnvelope({ ...sent, requestId });
			// The press was answered (saved, refused, gone, stale or blocked): the next press is a new one.
			requestIds.delete(key);
			await refresh();
			if (result.kind === "saved") {
				batch(() => {
					closeForm();
					notice.value = {
						kind: "saved",
						title: mode.kind === "new" ? W.added(request.name) : W.saved(request.name),
						lines: checked.warnings,
					};
				});
				moveFocus("status");
				if (mode.kind === "new") announceChange("saved", request.name, { cant: W.cantUndoAdded });
				else if (beforeRow !== undefined) offerUndoSave(result.id, beforeRow);
			} else if (result.kind === "refused") {
				batch(() => {
					errors.value = result.errors;
					notice.value = { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] };
				});
				moveFocus(`field:${result.first}`);
			} else {
				batch(() => {
					closeForm();
					notice.value = {
						kind: "gone",
						title:
							result.kind === "gone"
								? W.goneTitle
								: result.kind === "stale"
									? W.staleDoneTitle
									: W.blockedTitle,
						lines: [result.message],
					};
				});
				moveFocus("status");
			}
		} catch (error) {
			// The form stays as it was, with what was typed. A lost connection keeps the request id, so a retry of the same press
			// writes once; an answer from the server (an error status) ends the press, so the next one is new.
			if (error instanceof DataSourceError && error.status !== undefined) requestIds.delete(key);
			notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			moveFocus("status");
		} finally {
			saving.value = false;
		}
	};

	/** The first press asks; "Yes, close it" goes through. */
	const askClose = (id: string): void => {
		if (snapshotOf() === undefined || inFlight()) return;
		confirmingClose.value = id;
		moveFocus(`keep:${id}`);
	};

	const cancelClose = (id: string): void => {
		confirmingClose.value = undefined;
		// The question's buttons are gone: the Close button that asked is the place to be.
		moveFocus(`close:${id}`);
	};

	// -----------------------------------------------------------------------------------------------------------------
	// A fund's money in and its check back (MR-135)

	/** The fund a money form is open on, as the list has it now. */
	const moneyTarget = (): EnvelopeRecord | undefined => {
		const open = moneyForm.value;
		return open === undefined ? undefined : snapshotOf()?.envelopes.find((e) => e.id === open.id);
	};

	const openMoney = (id: string, kind: MoneyFormKind): void => {
		const snapshot = snapshotOf();
		const row = snapshot?.envelopes.find((e) => e.id === id);
		if (snapshot === undefined || row === undefined || row.fund === null || row.hidden || inFlight()) return;
		if (!mayMoveMoney) return;
		batch(() => {
			moneyForm.value = {
				id,
				kind,
				input:
					kind === "correct"
						? (() => {
								const left = blankFundCorrectionForm(snapshot.today, row.leftCents ?? 0);
								return { amountText: left.leftText, day: left.day, note: left.note };
							})()
						: blankFundMoneyForm(snapshot.today),
			};
			moneyErrors.value = {};
			madeCorrection.value = undefined;
			notice.value = undefined;
			confirmingClose.value = undefined;
			editing.value = undefined;
			form.value = undefined;
			errors.value = {};
		});
		moveFocus("money-form");
	};

	const cancelMoney = (): void => {
		const open = moneyForm.value;
		if (open === undefined || inFlight()) return;
		batch(() => {
			moneyForm.value = undefined;
			moneyErrors.value = {};
		});
		// The button that opened it sat in the edit form, which this form replaced: the row's Edit is the place to be.
		moveFocus(`edit:${open.id}`);
	};

	const setMoneyField = <K extends keyof FundMoneyInput>(field: K, value: FundMoneyInput[K]): void => {
		const open = moneyForm.value;
		if (open === undefined || inFlight()) return;
		batch(() => {
			moneyForm.value = { ...open, input: { ...open.input, [field]: value } };
			const key: FundMoneyField = field === "amountText" ? "amount" : field === "day" ? "day" : "note";
			if (moneyErrors.value[key] !== undefined) {
				moneyErrors.value = Object.fromEntries(
					Object.entries(moneyErrors.value).filter(([name]) => name !== key),
				);
			}
		});
	};

	/** The correction form's Save: core checks it, the source writes it, and the status box says what changed and offers Undo. */
	const saveCorrection = async (
		open: MoneyForm,
		today: EnvelopesSnapshot["today"],
		row: EnvelopeRecord,
	): Promise<void> => {
		const checked = fundCorrectionCheck(
			{
				today,
				start: row.start ?? today,
				startCents: row.fund?.startCents ?? row.amountCents ?? 0,
				leftCents: row.leftCents ?? 0,
			},
			{ leftText: open.input.amountText, day: open.input.day, note: open.input.note },
		);
		if (!checked.ok) {
			const errors = toMoneyErrors(checked.errors);
			batch(() => {
				moneyErrors.value = errors;
				notice.value = undefined;
			});
			focusMistakes(errors, checked.first === "left" ? "amount" : checked.first, "money");
			return;
		}
		const { request } = checked;
		const key = `correct|${open.id}|${JSON.stringify(request)}`;
		for (const known of [...requestIds.keys()])
			if (known.startsWith("correct|") && known !== key) requestIds.delete(known);
		const requestId = requestIdFor(key);
		batch(() => {
			moneyErrors.value = {};
			moneySaving.value = true;
			notice.value = { kind: "working", title: W.workingMoney, lines: [] };
		});
		try {
			const result = await source.fundCorrection(open.id, {
				requestId,
				leftCents: request.leftCents,
				day: request.day,
				note: request.note,
			});
			requestIds.delete(key);
			await refresh();
			if (result.kind === "recorded") {
				batch(() => {
					moneyForm.value = undefined;
					madeCorrection.value = { fundId: open.id, correctionId: result.correctionId };
					notice.value = { kind: "saved", title: W.corrected(row.name ?? ""), lines: [result.message] };
				});
				moveFocus("status");
			} else if (result.kind === "refused") {
				const errors = toMoneyErrors(result.errors);
				batch(() => {
					moneyErrors.value = errors;
					notice.value = { kind: "refused", title: W.refusedTitle, lines: [W.moneyRefusedBody] };
				});
				moveFocus(`money:${result.first === "left" ? "amount" : result.first}`);
			} else {
				batch(() => {
					moneyForm.value = undefined;
					notice.value = {
						kind: "gone",
						title: result.kind === "gone" ? W.goneTitle : W.blockedTitle,
						lines: [result.message],
					};
				});
				moveFocus("status");
			}
		} catch (error) {
			if (error instanceof DataSourceError && error.status !== undefined) requestIds.delete(key);
			notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			moveFocus("status");
		} finally {
			moneySaving.value = false;
		}
	};

	/** The status box's Undo for the correction just made: one press, kept to one request id until it is answered. */
	const undoCorrection = async (): Promise<void> => {
		const made = madeCorrection.value;
		if (!mayMoveMoney || made === undefined || inFlight()) return;
		const key = `undo|${made.correctionId}`;
		const requestId = requestIdFor(key);
		batch(() => {
			moneySaving.value = true;
			notice.value = { kind: "working", title: W.workingUndo, lines: [] };
		});
		try {
			const result = await source.undoFundCorrection(made.fundId, made.correctionId, { requestId });
			requestIds.delete(key);
			await refresh();
			batch(() => {
				madeCorrection.value = undefined;
				notice.value =
					result.kind === "undone"
						? { kind: "saved", title: W.undone, lines: [result.message] }
						: {
								kind: "gone",
								title: result.kind === "gone" ? W.goneTitle : W.blockedTitle,
								lines: [result.message],
							};
			});
			moveFocus("status");
		} catch (error) {
			if (error instanceof DataSourceError && error.status !== undefined) requestIds.delete(key);
			notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			moveFocus("status");
		} finally {
			moneySaving.value = false;
		}
	};

	const saveMoney = async (): Promise<void> => {
		const open = moneyForm.value;
		const snapshot = snapshotOf();
		const row = moneyTarget();
		if (open === undefined || snapshot === undefined || row === undefined || inFlight()) return;
		if (open.kind === "correct") {
			await saveCorrection(open, snapshot.today, row);
			return;
		}
		const checked = fundMoneyCheck(
			open.kind,
			{ today: snapshot.today, start: row.start ?? snapshot.today, tallyCents: row.leftCents ?? 0 },
			open.input,
		);
		if (!checked.ok) {
			batch(() => {
				moneyErrors.value = checked.errors;
				notice.value = undefined;
			});
			focusMistakes(checked.errors, checked.first, "money");
			return;
		}
		const { request } = checked;
		const key = `money|${open.id}|${JSON.stringify(request)}`;
		for (const known of [...requestIds.keys()])
			if (known.startsWith("money|") && known !== key) requestIds.delete(known);
		const requestId = requestIdFor(key);
		const name = row.name ?? "";
		batch(() => {
			moneyErrors.value = {};
			moneySaving.value = true;
			notice.value = { kind: "working", title: W.workingMoney, lines: [] };
		});
		try {
			const result = await source.fundMoney(open.id, { ...request, requestId });
			requestIds.delete(key);
			await refresh();
			if (result.kind === "recorded") {
				batch(() => {
					moneyForm.value = undefined;
					notice.value = {
						kind: "saved",
						title: request.kind === "deposit" ? W.deposited(name) : W.givenBack(name),
						lines: [request.kind === "deposit" ? W.depositedBody : W.givenBackBody],
					};
				});
				moveFocus("status");
				announceChange("saved", name, { cant: W.cantUndoMoney });
			} else if (result.kind === "refused") {
				batch(() => {
					moneyErrors.value = result.errors;
					notice.value = { kind: "refused", title: W.refusedTitle, lines: [W.moneyRefusedBody] };
				});
				moveFocus(`money:${result.first}`);
			} else {
				batch(() => {
					moneyForm.value = undefined;
					notice.value = {
						kind: "gone",
						title: result.kind === "gone" ? W.goneTitle : W.blockedTitle,
						lines: [result.message],
					};
				});
				moveFocus("status");
			}
		} catch (error) {
			if (error instanceof DataSourceError && error.status !== undefined) requestIds.delete(key);
			notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			moveFocus("status");
		} finally {
			moneySaving.value = false;
		}
	};

	/** Close or reopen: one press, kept to one request id until it is answered. */
	const change = async (action: "close" | "reopen", id: string): Promise<void> => {
		const row = snapshotOf()?.envelopes.find((e) => e.id === id);
		if (row === undefined || changing.value !== undefined || saving.value || moneySaving.value) return;
		const name = row.name ?? "";
		const key = `${action}|${id}|${String(row.version)}`;
		const requestId = requestIdFor(key);
		batch(() => {
			confirmingClose.value = undefined;
			changing.value = id;
			notice.value = { kind: "working", title: action === "close" ? W.closing : W.reopening, lines: [] };
		});
		try {
			const body = { requestId, version: row.version };
			const result =
				action === "close" ? await source.closeEnvelope(id, body) : await source.reopenEnvelope(id, body);
			requestIds.delete(key);
			await refresh();
			batch(() => {
				const open = editing.value;
				if (open?.kind === "edit" && open.id === id) closeForm();
				if (moneyForm.value?.id === id) moneyForm.value = undefined;
				if (result.kind === "closed") {
					notice.value = { kind: "closed", title: W.closed(name), lines: [W.closedBody] };
					offerUndoChange(id, name, "close");
				} else if (result.kind === "reopened") {
					notice.value = { kind: "closed", title: W.reopened(name), lines: [W.reopenedBody] };
					offerUndoChange(id, name, "reopen");
				} else {
					notice.value = {
						kind: "gone",
						title:
							result.kind === "gone"
								? W.goneTitle
								: result.kind === "stale"
									? W.staleDoneTitle
									: W.blockedTitle,
						lines: [result.message],
					};
				}
			});
			moveFocus("status");
		} catch (error) {
			if (error instanceof DataSourceError && error.status !== undefined) requestIds.delete(key);
			notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			// Nothing changed and the row is still listed; the question's buttons are gone, so go back to its button.
			moveFocus(`${action}:${id}`);
		} finally {
			changing.value = undefined;
		}
	};

	/** The day a week closed now opens again, in words ("Dec 8, 2026"). */
	const weekReopensOn = (): string => {
		const today = snapshotOf()?.today;
		return today === undefined ? "next week" : envelopeDay(weekOpensAgain(today));
	};

	/**
	 * Close a weekly envelope for this week, or reopen it (MR-184, MR-185): one press, kept to one request id until it is answered.
	 * It is its own press (not a close for good), so the list is read again, a notice says what happened and when it opens again, and
	 * focus stays on the row's week button (which has just become Reopen, or Close this week) so a keyboard user is where they were.
	 */
	const changeWeek = async (action: WeekAction, id: string): Promise<void> => {
		const snapshot = snapshotOf();
		const row = snapshot?.envelopes.find((e) => e.id === id);
		if (
			!mayCloseWeek ||
			snapshot === undefined ||
			row === undefined ||
			changing.value !== undefined ||
			saving.value ||
			moneySaving.value
		)
			return;
		const name = row.name ?? "";
		// The week this page is showing: the Worker answers "stale" when it is no longer the current one (the week rolled over).
		const weekStart = envelopeWeek(snapshot.today).start;
		const key = `${action}-week|${id}|${String(row.version)}|${weekStart}`;
		const requestId = requestIdFor(key);
		batch(() => {
			changing.value = id;
			notice.value = {
				kind: "working",
				title: action === "close" ? W.closingWeek : W.reopeningWeek,
				lines: [],
			};
		});
		try {
			const body = { requestId, version: row.version, weekStart };
			const result =
				action === "close"
					? await source.closeEnvelopeWeek(id, body)
					: await source.reopenEnvelopeWeek(id, body);
			requestIds.delete(key);
			await refresh();
			batch(() => {
				if (result.kind === "closed") {
					notice.value = {
						kind: "closed",
						title: W.weekClosed(name),
						lines: [W.weekClosedBody(weekReopensOn())],
					};
					offerUndoWeek(id, name, "close", weekStart);
				} else if (result.kind === "reopened") {
					notice.value = { kind: "closed", title: W.weekReopened(name), lines: [W.weekReopenedBody] };
					offerUndoWeek(id, name, "reopen", weekStart);
				} else {
					notice.value = {
						kind: "gone",
						title:
							result.kind === "gone"
								? W.goneTitle
								: result.kind === "stale"
									? W.staleDoneTitle
									: W.blockedTitle,
						lines: [result.message],
					};
				}
			});
			moveFocus(`week:${id}`);
		} catch (error) {
			if (error instanceof DataSourceError && error.status !== undefined) requestIds.delete(key);
			notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			// Nothing changed and the row is still listed.
			moveFocus(`week:${id}`);
		} finally {
			changing.value = undefined;
		}
	};

	return {
		load,
		editing,
		form,
		errors,
		saving,
		moneyForm,
		moneyErrors,
		moneySaving,
		madeCorrection,
		confirmingClose,
		changing,
		notice,
		focusTarget,
		staleList,
		page,
		warnings,
		currentOf,
		editedRow,
		goToField,
		goToMoneyField,
		start,
		refresh,
		openAdd,
		openEdit,
		cancel,
		setField,
		save,
		openMoney,
		cancelMoney,
		setMoneyField,
		saveMoney,
		undoCorrection,
		askClose,
		cancelClose,
		close: (id: string) => change("close", id),
		reopen: (id: string) => change("reopen", id),
		closeWeek: (id: string) => changeWeek("close", id),
		reopenWeek: (id: string) => changeWeek("reopen", id),
	};
}

export type EnvelopesController = ReturnType<typeof createEnvelopesController>;
