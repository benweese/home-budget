/**
 * Everything Find and fix does, as signals (MR-180): the search form, the paged results, which lines are picked, the envelope
 * to put them in, the one confirm step, the press, its answer and the Undo of the whole batch. It reads and writes only through a
 * {@link DataSource} and hands every rule to `@home-budget/core` (`searchFormCheck`, `bulkEnvelopeChoices`, `bulkFixPreview`);
 * nothing here searches, compares or counts money. The view only shows these signals, so this is also what the tests drive.
 *
 * Focus is a signal too (`focus`, an id and a counter): after a search the results heading takes focus, after a press the result,
 * after a mistake its field, after the question opens the question.
 */

import { batch, signal } from "@preact/signals";
import {
	BULK_FIX_MAX,
	bulkEnvelopeChoices,
	bulkFixPreview,
	bulkRuleMerchant,
	EMPTY_SEARCH_FORM,
	SEARCH_PAGE_DEFAULT,
	SEARCH_PAGE_MAX,
	SEARCH_WORDS,
	searchFormCheck,
	type BulkEnvelopeChoices,
	type BulkFixDone,
	type BulkFixPreview,
	type LedgerSearchQuery,
	type LedgerSearchRow,
	type SearchEnvelopeChoice,
	type SearchFormField,
	type SearchFormText,
	type IsoDate,
} from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../../data/data-source.ts";
import { newRequestId } from "../../spend/spend-controller.ts";
import { createRuleOffer } from "../../rule-offer/rule-offer-controller.ts";
import { FIND_WORDS } from "./find-fix-words.ts";

/** The value of the envelope picker before anything is chosen: there is no safe default, "No envelope" is a real choice. */
export const PICK = "pick";

/** Where a Find and fix search stands. */
export type SearchState =
	| { readonly kind: "idle" }
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready" };

/** What the last press said, in words. */
export type Outcome =
	| { readonly kind: "applied"; readonly answer: BulkFixDone }
	| { readonly kind: "undone"; readonly message: string }
	| { readonly kind: "problem"; readonly message: string };

/** Where focus goes next. */
export type FindFocusId =
	"results" | "status" | "confirm" | "envelope" | "close" | `field:${SearchFormField}`;
/** Where Find and fix should put focus next. */
export interface FindFocus {
	readonly id: FindFocusId;
	readonly seq: number;
}

/** The message under each search field that has a mistake. */
export type FormErrors = Readonly<Partial<Record<SearchFormField, string>>>;

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/** How a read ended: it answered, it failed, or a newer read took over before it finished (which is not a failure). */
type ReadEnd = "ok" | "failed" | "superseded";

/** The state and actions behind the admin's Find and fix. */
export function createFindFixController(
	source: DataSource,
	today: IsoDate,
	makeRequestId: () => string = newRequestId,
	/** Called after a press or an Undo that changed lines, so the Ledger behind the panel reads its days again. */
	onChanged: () => void = () => undefined,
) {
	// The panel opens on today and earlier: planned lines to come cannot be fixed, so they would only fill the first page.
	const START: SearchFormText = { ...EMPTY_SEARCH_FORM, to: today };
	const form = signal<SearchFormText>(START);
	const errors = signal<FormErrors>({});
	const summary = signal<string | undefined>(undefined);

	const state = signal<SearchState>({ kind: "idle" });
	const rows = signal<readonly LedgerSearchRow[]>([]);
	const total = signal(0);
	const nextOffset = signal<number | undefined>(undefined);
	const choices = signal<readonly SearchEnvelopeChoice[]>([]);
	/** What was searched (the form as it was sent): "Show more" and the refresh after a press ask the same again. */
	const lastQuery = signal<LedgerSearchQuery | undefined>(undefined);
	/** The search a replacing read last sent (the opening one, or the form's), good or failed: "Try again" runs this one. */
	let attempted: LedgerSearchQuery | undefined;
	const loadingMore = signal(false);
	const moreError = signal<string | undefined>(undefined);
	/** The list was read before a write whose own re-read failed: what shows may be out of date. */
	const stale = signal(false);

	const picked = signal<ReadonlySet<string>>(new Set());
	const envelopeChoice = signal(PICK);
	const choiceError = signal<string | undefined>(undefined);
	const confirm = signal<BulkFixPreview | undefined>(undefined);
	const applying = signal(false);
	const undoing = signal(false);
	const outcome = signal<Outcome | undefined>(undefined);
	/** The batch the last press made and that can still be undone (a press with something fixed). */
	const undoable = signal<string | undefined>(undefined);
	const focus = signal<FindFocus>({ id: "results", seq: 0 });
	/** "Always put X in Y?" after a press that moved lines of one place (the admin's own panel: always the admin). */
	const ruleOffer = createRuleOffer(source, makeRequestId);

	let generation = 0;
	let pressId = makeRequestId();
	let undoPress = makeRequestId();
	const focusOn = (id: FindFocusId): void => {
		focus.value = { id, seq: focus.value.seq + 1 };
	};

	const pickedRows = (): readonly LedgerSearchRow[] => rows.value.filter((r) => picked.value.has(r.id));
	const fixable = (): readonly LedgerSearchRow[] => rows.value.filter((r) => r.fix.ok);
	const labelOf = (value: string): string =>
		value === ""
			? FIND_WORDS.apply.noEnvelope
			: (choices.value.find((c) => c.value === value)?.label ?? value);
	const offered = (): BulkEnvelopeChoices => bulkEnvelopeChoices(pickedRows(), choices.value);

	/** Reads one page; `into` says whether it replaces the list or goes after it. */
	async function read(query: LedgerSearchQuery, into: "replace" | "append"): Promise<ReadEnd> {
		const mine = (generation += 1);
		try {
			const answer = await source.searchLedger(query);
			if (mine !== generation) return "superseded";
			batch(() => {
				const known = new Set(into === "append" ? rows.value.map((r) => r.id) : []);
				rows.value =
					into === "append" ? [...rows.value, ...answer.rows.filter((r) => !known.has(r.id))] : answer.rows;
				total.value = answer.total;
				nextOffset.value = answer.nextOffset;
				choices.value = answer.envelopes;
				lastQuery.value = query;
				state.value = { kind: "ready" };
				stale.value = false;
				// Lines that are not in the list any more can't stay picked.
				const there = new Set(rows.value.map((r) => r.id));
				picked.value = new Set([...picked.value].filter((id) => there.has(id)));
			});
			return "ok";
		} catch (error) {
			if (mine !== generation) return "superseded";
			if (into === "replace") {
				state.value = { kind: "error", message: messageOf(error, "Can't reach the server right now.") };
			} else {
				moreError.value = FIND_WORDS.moreFailed;
			}
			return "failed";
		}
	}

	/** Opens the panel: the newest lines up to today first, with nothing asked and nothing announced. */
	async function open(): Promise<void> {
		state.value = { kind: "loading" };
		attempted = { ...searchQueryOf(START), offset: 0, limit: SEARCH_PAGE_DEFAULT };
		await read(attempted, "replace");
	}

	/** Search from the form: a mistake goes on its field; a good search replaces the list and moves focus to its heading. */
	async function search(): Promise<void> {
		const checked = searchFormCheck(form.value);
		if (!checked.ok) {
			batch(() => {
				errors.value = Object.fromEntries(checked.problems.map((p) => [p.field, p.message]));
				summary.value = checked.summary;
			});
			focusOn(`field:${checked.firstField}`);
			return;
		}
		batch(() => {
			errors.value = {};
			summary.value = undefined;
			state.value = { kind: "loading" };
			picked.value = new Set();
			confirm.value = undefined;
			choiceError.value = undefined;
			moreError.value = undefined;
		});
		attempted = checked.query;
		const done = await read(checked.query, "replace");
		if (done === "ok") focusOn("results");
	}

	async function more(): Promise<void> {
		const query = lastQuery.value;
		const offset = nextOffset.value;
		if (query === undefined || offset === undefined || loadingMore.value) return;
		batch(() => {
			loadingMore.value = true;
			moreError.value = undefined;
		});
		await read({ ...query, offset }, "append");
		loadingMore.value = false;
	}

	/** Reads the list again after a write, as far as it was loaded, so what shows is what is stored. */
	async function refresh(): Promise<ReadEnd | undefined> {
		const query = lastQuery.value;
		if (query === undefined) return undefined;
		const limit = Math.min(SEARCH_PAGE_MAX, Math.max(SEARCH_PAGE_DEFAULT, rows.value.length));
		const end = await read({ ...query, offset: 0, limit }, "replace");
		// A newer search took over: its answer is the fresher one, so this read failing (or not) says nothing.
		if (end === "failed") {
			stale.value = true;
			state.value = { kind: "ready" };
		}
		return end;
	}

	/**
	 * "Try again". With the list showing a note that it may be out of date, it reads that list again (as far as it was loaded);
	 * after a search that failed it sends the same search again (the opening one, or the form's), never the opening list in place
	 * of what was asked.
	 */
	async function retry(): Promise<void> {
		if (stale.value) {
			await refresh();
			return;
		}
		const query = attempted;
		if (query === undefined) {
			await open();
			return;
		}
		state.value = { kind: "loading" };
		const done = await read(query, "replace");
		if (done === "ok") focusOn("results");
	}

	function setField<K extends keyof SearchFormText>(field: K, value: SearchFormText[K]): void {
		batch(() => {
			form.value = { ...form.value, [field]: value };
			const had = Object.entries(errors.value).filter(([name]) => name !== field);
			if (had.length !== Object.keys(errors.value).length) {
				errors.value = Object.fromEntries(had);
				if (had.length === 0) summary.value = undefined;
			}
		});
	}

	function pick(id: string, on: boolean): void {
		const next = new Set(picked.value);
		if (on) next.add(id);
		else next.delete(id);
		batch(() => {
			picked.value = next;
			confirm.value = undefined;
			choiceError.value = undefined;
		});
		pressId = makeRequestId();
	}

	function pickAll(on: boolean): void {
		batch(() => {
			picked.value = on ? new Set(fixable().map((r) => r.id)) : new Set();
			confirm.value = undefined;
			choiceError.value = undefined;
		});
		pressId = makeRequestId();
	}

	function chooseEnvelope(value: string): void {
		batch(() => {
			envelopeChoice.value = value;
			choiceError.value = undefined;
			confirm.value = undefined;
		});
		pressId = makeRequestId();
	}

	/** "Review the change": the question, with the count and the first five changes. Nothing is written. */
	function review(): void {
		if (picked.value.size === 0) return;
		if (picked.value.size > BULK_FIX_MAX) {
			choiceError.value = SEARCH_WORDS.tooMany;
			focusOn("envelope");
			return;
		}
		if (envelopeChoice.value === PICK) {
			choiceError.value = FIND_WORDS.apply.missing;
			focusOn("envelope");
			return;
		}
		const preview = bulkFixPreview(pickedRows(), envelopeChoice.value, labelOf(envelopeChoice.value));
		if (preview.count === 0) {
			choiceError.value = `Nothing would change. ${preview.notes.at(0) ?? ""}`.trim();
			focusOn("envelope");
			return;
		}
		batch(() => {
			choiceError.value = undefined;
			confirm.value = preview;
		});
		focusOn("confirm");
	}

	function keepThem(): void {
		confirm.value = undefined;
		focusOn("envelope");
	}

	/** The one press: every picked line, one request. A line that changed meanwhile is skipped and counted by the server. */
	async function apply(): Promise<void> {
		if (confirm.value === undefined || applying.value) return;
		const sent = pickedRows();
		const sentEnvelope = envelopeChoice.value;
		batch(() => {
			applying.value = true;
			// A new press takes the place of the last result, and of the last batch's Undo with it.
			outcome.value = undefined;
			undoable.value = undefined;
		});
		try {
			const answer = await source.bulkFixEnvelopes({
				requestId: pressId,
				envelopeId: envelopeChoice.value,
				lines: sent.map((r) => ({ id: r.id, updatedAt: r.updatedAt })),
			});
			batch(() => {
				confirm.value = undefined;
				if (answer.ok) {
					outcome.value = { kind: "applied", answer };
					undoable.value = answer.fixed > 0 ? answer.batchId : undefined;
					picked.value = new Set();
					envelopeChoice.value = PICK;
				} else {
					outcome.value = { kind: "problem", message: answer.message };
					undoable.value = undefined;
				}
			});
			pressId = makeRequestId();
			undoPress = makeRequestId();
			if (answer.ok && answer.fixed > 0) onChanged();
			if (answer.ok) await refresh();
			if (answer.ok && answer.fixed > 0) {
				// Only the lines that moved (not the ones already there or skipped), all money out and of one place.
				const moved = sent.filter(
					(r) => r.fix.ok && r.fix.envelopeIds.includes(sentEnvelope) && r.envelopeId !== sentEnvelope,
				);
				// The server says only how many it fixed: if that is not the number picked here, some were skipped, so ask nothing.
				const name =
					answer.fixed === moved.length && moved.every((r) => r.amountCents < 0)
						? bulkRuleMerchant(moved)
						: undefined;
				if (name !== undefined) {
					void ruleOffer.propose({
						role: "admin",
						merchant: name,
						renamed: false,
						fromEnvelopeId: moved.at(0)?.envelopeId ?? "",
						toEnvelopeId: sentEnvelope,
						moneyOut: true,
						private: false,
					});
				}
			}
		} catch (error) {
			// The same press is kept, so a retry writes once.
			outcome.value = { kind: "problem", message: messageOf(error, FIND_WORDS.unreachable) };
		} finally {
			applying.value = false;
		}
		focusOn("status");
	}

	async function undo(): Promise<void> {
		const batchId = undoable.value;
		if (batchId === undefined || undoing.value) return;
		undoing.value = true;
		try {
			const answer = await source.undoBulkFix({ requestId: undoPress, batchId });
			batch(() => {
				outcome.value = { kind: "undone", message: answer.message };
				undoable.value = undefined;
			});
			undoPress = makeRequestId();
			if (answer.kind === "undone" && answer.undone > 0) onChanged();
			await refresh();
		} catch (error) {
			outcome.value = { kind: "problem", message: messageOf(error, FIND_WORDS.undoUnreachable) };
		} finally {
			undoing.value = false;
		}
		focusOn("status");
	}

	/** "Done": the result goes away. */
	function dismiss(): void {
		batch(() => {
			outcome.value = undefined;
			undoable.value = undefined;
		});
		focusOn("results");
	}

	return {
		form,
		errors,
		summary,
		state,
		rows,
		total,
		nextOffset,
		choices,
		loadingMore,
		moreError,
		stale,
		picked,
		envelopeChoice,
		ruleOffer,
		choiceError,
		confirm,
		applying,
		undoing,
		outcome,
		undoable,
		focus,
		pickedRows,
		fixable,
		offered,
		open,
		search,
		more,
		setField,
		pick,
		pickAll,
		chooseEnvelope,
		review,
		keepThem,
		apply,
		undo,
		dismiss,
		retry,
	};
}

/** What the Find and fix panel is wired to. */
export type FindFixController = ReturnType<typeof createFindFixController>;

/** The query a form makes when nothing is typed. */
function searchQueryOf(text: SearchFormText): LedgerSearchQuery {
	const checked = searchFormCheck(text);
	if (!checked.ok) throw new RangeError("The empty form is always good.");
	return checked.query;
}
