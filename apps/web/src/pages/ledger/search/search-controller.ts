/**
 * Everything the Ledger's Search page does, as signals (MR-196 to MR-199): the form, the pages of matches read one after another,
 * and where focus goes next. It reads only through a {@link DataSource} and hands every rule to `@home-budget/core`
 * (`findFormCheck`, `findChoices`, `mergeFoundDays`); nothing here searches, compares or adds money. The view only shows these
 * signals, so this is also what the tests drive.
 *
 * Focus is a signal too (an id and a counter): after a search the results heading, after a mistake its field (or the error summary
 * from two mistakes), after Clear the Find box, and after the last page is read the heading again (the button that was pressed is gone).
 */

import { batch, signal } from "@preact/signals";
import {
	EMPTY_FIND_FORM,
	FIND_PAGE_DEFAULT,
	findChoices,
	findFormCheck,
	hasFilters,
	mergeFoundDays,
	type FindChoices,
	type FindFormField,
	type FindFormText,
	type FoundDay,
	type LedgerFilters,
	type LedgerFound,
} from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../../data/data-source.ts";
import { ERROR_SUMMARY_FROM } from "../../../components/list-kit.ts";
import { SEARCH_WORDS } from "./search-words.ts";

/** Where reading the search's choices stands. */
export type OpenState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly choices: FindChoices };

/** Where a search stands. */
export type SearchState =
	| { readonly kind: "idle" }
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready" };

/** A place on the Search page that focus can be sent to. */
export type FindFocusId = "find" | "results" | "summary" | `field:${FindFormField}`;
/** Where the Search page should put focus next. */
export interface SearchFocus {
	readonly id: FindFocusId;
	readonly seq: number;
}

/** The message under each search field that has a mistake. */
export type FormErrors = Readonly<Partial<Record<FindFormField, string>>>;

/** The fields that sit inside More filters (the page opens it when one of them is wrong). */
export const FILTER_FIELDS: readonly FindFormField[] = ["from", "to", "min", "max", "tag"];

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/** The state and actions behind the Ledger's Search page. */
export function createLedgerSearchController(source: DataSource) {
	const open = signal<OpenState>({ kind: "loading" });
	const form = signal<FindFormText>(EMPTY_FIND_FORM);
	const errors = signal<FormErrors>({});
	/** More filters is open: by hand, or because a mistake is in it. */
	const moreOpen = signal(false);

	const state = signal<SearchState>({ kind: "idle" });
	const days = signal<readonly FoundDay[]>([]);
	/** The newest answer: the count and totals are of every match, whatever pages have been read. */
	const found = signal<LedgerFound | undefined>(undefined);
	const nextCursor = signal<string | undefined>(undefined);
	/**
	 * What was last asked on a first page (the form as it was checked), set BEFORE the call is made: "Show more" and "Try again" ask
	 * that again. So when the form is changed and the new search fails, Try again reads the one that failed, never the one before it.
	 */
	const searched = signal<LedgerFilters | undefined>(undefined);
	const loadingMore = signal(false);
	const moreError = signal<string | undefined>(undefined);
	const focus = signal<SearchFocus>({ id: "find", seq: 0 });

	let generation = 0;
	const focusOn = (id: FindFocusId): void => {
		focus.value = { id, seq: focus.value.seq + 1 };
	};

	/** Reads what the Ledger offers to choose from: its envelopes and people. */
	async function start(): Promise<void> {
		open.value = { kind: "loading" };
		try {
			const snapshot = await source.ledgerSnapshot();
			open.value = { kind: "ready", choices: findChoices(snapshot, source.now()) };
		} catch (error) {
			open.value = { kind: "error", message: messageOf(error, "Can't reach the server right now.") };
		}
	}

	/** Reads one page of `filters`; `cursor` says it goes after the pages already read. */
	async function read(
		filters: LedgerFilters,
		cursor: string | undefined,
	): Promise<"ok" | "failed" | "superseded"> {
		const mine = (generation += 1);
		try {
			const answer = await source.findLedgerLines({
				...filters,
				limit: FIND_PAGE_DEFAULT,
				...(cursor === undefined ? {} : { cursor }),
			});
			if (mine !== generation) return "superseded";
			batch(() => {
				days.value = cursor === undefined ? answer.days : mergeFoundDays(days.value, answer.days);
				found.value = answer;
				nextCursor.value = answer.nextCursor;
				state.value = { kind: "ready" };
			});
			return "ok";
		} catch (error) {
			if (mine !== generation) return "superseded";
			if (cursor === undefined) {
				state.value = { kind: "error", message: messageOf(error, "Can't reach the server right now.") };
			} else {
				moreError.value = SEARCH_WORDS.moreFailed;
			}
			return "failed";
		}
	}

	function setField<K extends keyof FindFormText>(field: K, value: FindFormText[K]): void {
		form.value = { ...form.value, [field]: value };
	}

	/** Search from the form: a mistake goes on its field; a good search replaces the list and moves focus to its heading. */
	async function search(): Promise<void> {
		const checked = findFormCheck(form.value);
		if (!checked.ok) {
			batch(() => {
				errors.value = Object.fromEntries(checked.problems.map((p) => [p.field, p.message]));
				if (checked.problems.some((p) => FILTER_FIELDS.includes(p.field))) moreOpen.value = true;
			});
			focusOn(checked.problems.length >= ERROR_SUMMARY_FROM ? "summary" : `field:${checked.firstField}`);
			return;
		}
		batch(() => {
			errors.value = {};
			searched.value = checked.filters;
			state.value = { kind: "loading" };
			moreError.value = undefined;
		});
		const done = await read(checked.filters, undefined);
		if (done === "ok") focusOn("results");
	}

	/** Reads the search that failed (or the one that is showing) again from its first page. */
	async function retry(): Promise<void> {
		const filters =
			searched.value ??
			(() => {
				const checked = findFormCheck(form.value);
				return checked.ok ? checked.filters : undefined;
			})();
		if (filters === undefined) return;
		batch(() => {
			searched.value = filters;
			state.value = { kind: "loading" };
			moreError.value = undefined;
		});
		const done = await read(filters, undefined);
		if (done === "ok") focusOn("results");
	}

	async function more(): Promise<void> {
		const filters = searched.value;
		const cursor = nextCursor.value;
		if (filters === undefined || cursor === undefined || loadingMore.value) return;
		batch(() => {
			loadingMore.value = true;
			moreError.value = undefined;
		});
		const done = await read(filters, cursor);
		loadingMore.value = false;
		// The last page: the button that was pressed is gone, so focus goes to the heading.
		if (done === "ok" && nextCursor.value === undefined) focusOn("results");
	}

	/** Asks for one tag (a chip under a Ledger line): puts it in the Tag field, opens More filters, and searches. */
	async function searchTag(tag: string): Promise<void> {
		batch(() => {
			form.value = { ...EMPTY_FIND_FORM, tag };
			moreOpen.value = true;
		});
		await search();
	}

	/** Puts the form back to nothing typed, reads every line again, and sends focus to the Find box. */
	async function clear(): Promise<void> {
		batch(() => {
			form.value = EMPTY_FIND_FORM;
			errors.value = {};
		});
		await search();
		focusOn("find");
	}

	return {
		open,
		searchTag,
		form,
		errors,
		moreOpen,
		state,
		days,
		found,
		nextCursor,
		searched,
		loadingMore,
		moreError,
		focus,
		start,
		setField,
		search,
		retry,
		more,
		clear,
		/** Whether the search that is showing narrowed anything (No match and "no transactions at all" read differently). */
		narrowed: (): boolean => {
			const filters = searched.value;
			return filters !== undefined && hasFilters(filters);
		},
	};
}

/** What the Search page is wired to. */
export type LedgerSearchController = ReturnType<typeof createLedgerSearchController>;
