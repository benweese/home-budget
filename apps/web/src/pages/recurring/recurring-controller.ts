/**
 * Everything the Recurring items page does, as signals: loading the table, the filter, the add / change form, saving, the End box and
 * the two-step Remove. It reads and writes only through a {@link DataSource} and hands every rule to `@home-budget/core`
 * (`recurringPage` words the list, `recurringFormCheck` checks the form and says what saving does, `recurringPreview` shows when the
 * typed rule falls, `recurringEndCheck` checks an end day). Nothing here adds up money or places a day. The components only show these
 * signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import {
	compareDates,
	dayWithYear,
	isIsoDate,
	parseIsoDate,
	type IsoDate,
	planWords,
	recurringBasis,
	recurringBlankForm,
	recurringEndCheck,
	recurringFormCheck,
	recurringFormFor,
	recurringPage,
	recurringPreview,
	RECURRING_FIELD_ORDER,
	recurringSummary,
	recurringUpcoming,
	type PreviewReport,
	type RecurringEndCheck,
	type RecurringFormCheck,
	type RecurringFormField,
	type RecurringFormInput,
	type RecurringPage,
	type RecurringRecord,
	type RecurringRowView,
	type RecurringSnapshot,
	type RecurringSummary,
	type RecurringUpcoming,
	type UndoOutcome,
} from "@home-budget/core";
import type {
	RecurringEndResult,
	RecurringRemoveResult,
	RecurringSaveBody,
	RecurringSaveResult,
} from "@home-budget/core/wire";
import { ERROR_SUMMARY_FROM } from "../../components/list-kit.ts";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { announceChange, outcomeOfResult } from "../../toast/toasts.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { recurringList, type RecurringList } from "./recurring-list.ts";
import { RECURRING_WORDS as W } from "./recurring-words.ts";

export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly snapshot: RecurringSnapshot };

/** The form is open for a new item, or for the item `id` as the page read it (`basis`). */
export type Editing =
	{ readonly kind: "new" } | { readonly kind: "edit"; readonly id: string; readonly basis: string };

/** What is typed and picked in the form: core's form input without the row's identity. */
export type RecurringFormValues = Omit<RecurringFormInput, "id" | "basis">;

export type FormErrors = Readonly<Partial<Record<RecurringFormField, string>>>;

/** What the last press told the admin, in words (announced as a status). `lines` are extra sentences under the title. */
export interface Notice {
	readonly kind: "working" | "saved" | "removed" | "refused" | "stale" | "gone" | "problem";
	readonly title: string;
	readonly lines: readonly string[];
}

/** Which of the page's two views is open: what falls soon (the first look), or every item in a compact list. */
export type View = "upcoming" | "all";

/** Which rows the list shows: all, only the ones that need fixing, or only the ended ones (the "Show" choice). */
export type Show = "all" | "fixing" | "ended";

/**
 * Where focus goes next. `status`, `form` (a form just opened: the first field in the page, the panel's heading beside the list),
 * `summary` (the error summary), `add`, `find` (the Find field), `show` (the checked "Show" choice), `field:<field>`, `edit:<id>`,
 * `end:<id>`, `fix-end:<id>`, `endday:<id>`, `remove:<id>`, `keep:<id>`. A row's own target can be gone (Find or Show has hidden the row): the page
 * then falls back to `find`, then to the list's heading.
 */
export interface FocusTarget {
	readonly id: string;
	/** Counts up each time, so the page moves focus again even to the same place. */
	readonly seq: number;
}

/** The End box: the item and the day typed. */
export interface Ending {
	readonly id: string;
	readonly on: string;
}

/**
 * The form fields that are drawn: the weekday only while it repeats by week (the day of the month otherwise), and the day a new
 * rule starts only when the item has begun (its first day otherwise). An error on any other field has no field to show it on.
 */
export function drawnFields(unit: string, startedEdit: boolean): readonly RecurringFormField[] {
	return RECURRING_FIELD_ORDER.filter(
		(field) =>
			(field === "weekday" ? unit === "week" : field === "day" ? unit !== "week" : true) &&
			(field === "effective" ? startedEdit : field === "start" ? !startedEdit : true),
	);
}

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

export function createRecurringController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });
	const filter = signal("");
	/** The kind the list is narrowed to ("" = every kind). */
	const kindFilter = signal("");
	const showEnded = signal(false);
	const show = signal<Show>("all");
	/** The page opens on what falls soon; "All items" is the list for managing. State per mount, never saved. */
	const view = signal<View>("upcoming");
	const editing = signal<Editing | undefined>(undefined);
	const form = signal<RecurringFormValues>(blankValues(parseIsoDate("2000-01-01")));
	const errors = signal<FormErrors>({});
	const saving = signal(false);
	/** The End box, open on one item. */
	const ending = signal<Ending | undefined>(undefined);
	/** The item whose End is on its way. */
	const endingNow = signal<string | undefined>(undefined);
	/** The row asking "Remove?" before it goes through. */
	const confirmingRemove = signal<string | undefined>(undefined);
	/** The row whose removal is on its way. */
	const removing = signal<string | undefined>(undefined);
	const notice = signal<Notice | undefined>(undefined);
	const focusTarget = signal<FocusTarget>({ id: "status", seq: 0 });
	/** After a write whose list couldn't be read again (or a refresh that failed): the rows shown may be out of date. */
	const staleList = signal(false);
	/** The request id of each write that hasn't been answered yet: a retry of the very same press reuses it, so it writes once. */
	const requestIds = new Map<string, string>();

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	const snapshotOf = (): RecurringSnapshot | undefined => {
		const state = load.value;
		return state.kind === "ready" ? state.snapshot : undefined;
	};

	/** The list's words, kept for as long as the table and the filter are the same ones. */
	let pageMemo:
		| {
				readonly snapshot: RecurringSnapshot;
				readonly filter: string;
				readonly kind: string;
				readonly showEnded: boolean;
				readonly page: RecurringPage;
		  }
		| undefined;
	const page = (): RecurringPage | undefined => {
		const snapshot = snapshotOf();
		if (snapshot === undefined) return undefined;
		const text = filter.value;
		const kind = kindFilter.value;
		const ended = showEnded.value;
		if (
			pageMemo?.snapshot === snapshot &&
			pageMemo.filter === text &&
			pageMemo.kind === kind &&
			pageMemo.showEnded === ended
		) {
			return pageMemo.page;
		}
		const built = recurringPage(snapshot, { filter: text, kind, showEnded: ended });
		pageMemo = { snapshot, filter: text, kind, showEnded: ended, page: built };
		return built;
	};

	/** The items filed by type, with each group's share of a month; kept for as long as the table is the same one. */
	let summaryMemo: { readonly snapshot: RecurringSnapshot; readonly summary: RecurringSummary } | undefined;
	const summary = (): RecurringSummary | undefined => {
		const snapshot = snapshotOf();
		if (snapshot === undefined) return undefined;
		if (summaryMemo?.snapshot === snapshot) return summaryMemo.summary;
		const built = recurringSummary(snapshot);
		summaryMemo = { snapshot, summary: built };
		return built;
	};

	/** What falls in the next 30 days, from the snapshot's own today; kept for as long as the table is the same one. */
	let upcomingMemo:
		{ readonly snapshot: RecurringSnapshot; readonly upcoming: RecurringUpcoming } | undefined;
	const upcoming = (): RecurringUpcoming | undefined => {
		const snapshot = snapshotOf();
		if (snapshot === undefined) return undefined;
		if (upcomingMemo?.snapshot === snapshot) return upcomingMemo.upcoming;
		const built = recurringUpcoming(snapshot);
		upcomingMemo = { snapshot, upcoming: built };
		return built;
	};

	/** The rows to draw (core's page narrowed by "Show"), filed in groups; none until the table has loaded. */
	const list = (): RecurringList | undefined => {
		const snapshot = snapshotOf();
		const built = page();
		const grouped = summary();
		if (snapshot === undefined || built === undefined || grouped === undefined) return undefined;
		return recurringList(built, grouped, show.value, snapshot.items.length);
	};

	/** The form as core's input: the item being changed carries its id and what the page read of it. */
	const inputOf = (): RecurringFormInput => {
		const mode = editing.value;
		return { ...(mode?.kind === "edit" ? { id: mode.id, basis: mode.basis } : {}), ...form.value };
	};

	/** The item being changed, as the page read it. */
	const editedItem = (): RecurringRecord | undefined => {
		const mode = editing.value;
		return mode?.kind === "edit" ? snapshotOf()?.items.find((i) => i.id === mode.id) : undefined;
	};

	/**
	 * The item being changed in core's words, whatever Find or Show is narrowed to (the form's "Saved now" and its End / Remove need
	 * it even when the list hides the row, or while the Upcoming view is open); kept for the same table and the same item.
	 */
	let editedRowMemo:
		| {
				readonly snapshot: RecurringSnapshot;
				readonly id: string;
				readonly row: RecurringRowView | undefined;
		  }
		| undefined;
	const editedRow = (): RecurringRowView | undefined => {
		const snapshot = snapshotOf();
		const mode = editing.value;
		if (snapshot === undefined || mode?.kind !== "edit") return undefined;
		if (editedRowMemo?.snapshot === snapshot && editedRowMemo.id === mode.id) return editedRowMemo.row;
		const row = recurringPage(snapshot, { showEnded: true }).rows.find((r) => r.id === mode.id);
		editedRowMemo = { snapshot, id: mode.id, row };
		return row;
	};

	/** True when the item being changed has begun: its rule changes through a new row, from a day the form asks for. */
	const startedEdit = (): boolean => {
		const item = editedItem();
		const snapshot = snapshotOf();
		return (
			item !== undefined && snapshot !== undefined && compareDates(item.schedule.start, snapshot.today) <= 0
		);
	};

	/** What saving would do and warn about, read again on every keystroke (pure and cheap). */
	let checkMemo:
		| {
				readonly snapshot: RecurringSnapshot;
				readonly mode: Editing;
				readonly values: RecurringFormValues;
				readonly check: RecurringFormCheck;
		  }
		| undefined;
	const check = (): RecurringFormCheck | undefined => {
		const snapshot = snapshotOf();
		const mode = editing.value;
		if (snapshot === undefined || mode === undefined) return undefined;
		const values = form.value;
		if (checkMemo?.snapshot === snapshot && checkMemo.mode === mode && checkMemo.values === values) {
			return checkMemo.check;
		}
		const built = recurringFormCheck(snapshot, inputOf());
		checkMemo = { snapshot, mode, values, check: built };
		return built;
	};

	/** The warnings a good form carries; a form with mistakes has none to show yet. */
	const warnings = (): readonly string[] => {
		const c = check();
		return c?.ok === true ? c.warnings : [];
	};

	/** What saving does, in one sentence, once the form is good. */
	const plan = (): string | undefined => {
		const c = check();
		return c?.ok === true ? planWords(c.plan) : undefined;
	};

	let previewMemo:
		| {
				readonly snapshot: RecurringSnapshot;
				readonly mode: Editing;
				readonly values: RecurringFormValues;
				readonly preview: PreviewReport;
		  }
		| undefined;
	const preview = (): PreviewReport | undefined => {
		const snapshot = snapshotOf();
		const mode = editing.value;
		if (snapshot === undefined || mode === undefined) return undefined;
		const values = form.value;
		if (previewMemo?.snapshot === snapshot && previewMemo.mode === mode && previewMemo.values === values) {
			return previewMemo.preview;
		}
		const built = recurringPreview(snapshot, inputOf());
		previewMemo = { snapshot, mode, values, preview: built };
		return built;
	};

	/** The End box's check, read as the day is typed: refused in words, or the warnings it carries. */
	const endCheck = (): RecurringEndCheck | undefined => {
		const snapshot = snapshotOf();
		const box = ending.value;
		if (snapshot === undefined || box === undefined) return undefined;
		const item = snapshot.items.find((i) => i.id === box.id);
		const text = box.on.trim();
		if (item === undefined) return undefined;
		if (!isIsoDate(text)) {
			return { ok: false, kind: "refused", message: "Pick a real day." };
		}
		return recurringEndCheck(snapshot, { id: item.id, basis: recurringBasis(item), on: parseIsoDate(text) });
	};

	/**
	 * The "No end" button's check: only an item that has a last day can lose it (undefined otherwise, so the button isn't offered).
	 * Refused in words when the item would then run at the same time as another with its name.
	 */
	const clearCheck = (): RecurringEndCheck | undefined => {
		const snapshot = snapshotOf();
		const box = ending.value;
		if (snapshot === undefined || box === undefined) return undefined;
		const item = snapshot.items.find((i) => i.id === box.id);
		if (item?.schedule.end === undefined) return undefined;
		return recurringEndCheck(snapshot, { id: item.id, basis: recurringBasis(item), on: null });
	};

	/** A table that was read: shown, and "Show" goes back to "All" when the table is empty (no choice has anything to narrow). */
	const apply = (snapshot: RecurringSnapshot): void => {
		batch(() => {
			load.value = { kind: "ready", snapshot };
			staleList.value = false;
			if (snapshot.items.length === 0) show.value = "all";
		});
	};

	/** Reads the page's data. On a first load or a retry the page shows "Loading…" until it arrives. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			const snapshot = await source.recurringSnapshot();
			apply(snapshot);
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, W.unreadable) };
		}
	};

	/** Reads again without hiding the page. A failure keeps what is on screen and says so by returning false. */
	const refresh = async (): Promise<boolean> => {
		try {
			apply(await source.recurringSnapshot());
			return true;
		} catch {
			staleList.value = true;
			return false;
		}
	};

	const setFilter = (value: string): void => {
		filter.value = value;
	};

	const setKindFilter = (value: string): void => {
		kindFilter.value = value;
	};

	/** Ended items are shown, or hidden again (then the "Ended" choice has nothing to show, so it goes back to "All"). */
	const setShowEnded = (value: boolean): void => {
		batch(() => {
			showEnded.value = value;
			if (!value && show.value === "ended") show.value = "all";
		});
	};

	/** The "Show" choice. "Ended" needs the ended items to be in the list, so it turns "Show ended items" on. */
	const setShow = (value: Show): void => {
		batch(() => {
			show.value = value;
			if (value === "ended") showEnded.value = true;
		});
	};

	// The three buttons in the list's own states are gone once pressed (the rows come back, or the problem line has done its job),
	// so each sends focus to the control that now holds the answer.

	/** The View choice: Upcoming or All items. The choice itself keeps focus (the same radio, now checked). */
	const setView = (value: View): void => {
		batch(() => {
			view.value = value;
			// A question a row's problem opened (End this one) is drawn only in the All view: leave none half open and unseen in the other.
			// The ones in the open form (its End and Remove) stay.
			const open = editing.value?.kind === "edit" ? editing.value.id : undefined;
			if (ending.value !== undefined && ending.value.id !== open && endingNow.value === undefined)
				ending.value = undefined;
			if (
				confirmingRemove.value !== undefined &&
				confirmingRemove.value !== open &&
				removing.value === undefined
			)
				confirmingRemove.value = undefined;
		});
	};

	/** "Show the ones that need fixing": open All items narrowed to them, and focus the Show choice (now "Needs fixing"). */
	const showProblems = (): void => {
		batch(() => {
			view.value = "all";
			show.value = "fixing";
		});
		moveFocus("show");
	};

	/** "Clear the search" (nothing matched): empty the search and show every row again; focus goes to the Find field. */
	const clearSearch = (): void => {
		batch(() => {
			filter.value = "";
			kindFilter.value = "";
			show.value = "all";
		});
		moveFocus("find");
	};

	/** "Show all" (nothing needs fixing, or nothing has ended): back to every row (the search stays); focus goes to the Show choice. */
	const showAll = (): void => {
		show.value = "all";
		moveFocus("show");
	};

	/** A link in the error summary: focus goes to that field. */
	const goToField = (field: RecurringFormField): void => {
		moveFocus(`field:${field}`);
	};

	/**
	 * Focus after a form was refused: with two or more mistakes on drawn fields the summary at the top of the form, with one the
	 * field itself. A mistake on a field the form doesn't draw (the weekday while it repeats by month) has no link and no field, so
	 * it counts for neither.
	 */
	const focusMistakes = (mistakes: FormErrors): void => {
		const drawn = drawnFields(form.value.unit, startedEdit());
		const first = RECURRING_FIELD_ORDER.find(
			(field) => mistakes[field] !== undefined && drawn.includes(field),
		);
		const count = drawn.filter((field) => mistakes[field] !== undefined).length;
		moveFocus(first === undefined ? "form" : count >= ERROR_SUMMARY_FROM ? "summary" : `field:${first}`);
	};

	/** The form closes, and so does an End box or a Remove question that was open on the item it was changing (they live in the form). */
	const closeForm = (): void => {
		batch(() => {
			const open = editing.value;
			if (open?.kind === "edit") {
				if (confirmingRemove.value === open.id) confirmingRemove.value = undefined;
				if (ending.value?.id === open.id) ending.value = undefined;
			}
			editing.value = undefined;
			errors.value = {};
		});
	};

	/** While a save, an end or a removal is in flight the form and the rows stay as they are: the answer lands on what was sent. */
	const inFlight = (): boolean =>
		saving.value || removing.value !== undefined || endingNow.value !== undefined;

	const openAdd = (): void => {
		const snapshot = snapshotOf();
		if (snapshot === undefined || inFlight()) return;
		batch(() => {
			editing.value = { kind: "new" };
			form.value = blankValues(snapshot.today);
			errors.value = {};
			notice.value = undefined;
		});
		moveFocus("form");
	};

	const openEdit = (id: string): void => {
		const snapshot = snapshotOf();
		const row = snapshot?.items.find((i) => i.id === id);
		if (snapshot === undefined || row === undefined || inFlight()) return;
		batch(() => {
			editing.value = { kind: "edit", id, basis: recurringBasis(row) };
			form.value = valuesOf(recurringFormFor(row, snapshot.today));
			errors.value = {};
			notice.value = undefined;
			confirmingRemove.value = undefined;
			ending.value = undefined;
		});
		moveFocus("form");
	};

	/** Cancel: the form closes and focus goes back to the button that opened it. */
	const cancel = (): void => {
		const mode = editing.value;
		if (mode === undefined || inFlight()) return;
		closeForm();
		moveFocus(mode.kind === "new" ? "add" : `edit:${mode.id}`);
	};

	const setField = <K extends keyof RecurringFormValues>(field: K, value: RecurringFormValues[K]): void => {
		if (inFlight()) return;
		batch(() => {
			form.value = { ...form.value, [field]: value };
			// A mistake is cleared as soon as the field is touched; the form is checked again at the next save.
			const names: readonly RecurringFormField[] = fieldsFor(field);
			if (names.some((n) => errors.value[n] !== undefined)) {
				errors.value = Object.fromEntries(
					Object.entries(errors.value).filter(([name]) => !names.some((n) => n === name)),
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

	/** Only the press being retried keeps its id: a changed form is a new press, so older ids for other contents go. */
	const forgetOthers = (prefix: string, keep: string): void => {
		for (const known of [...requestIds.keys()])
			if (known.startsWith(prefix) && known !== keep) requestIds.delete(known);
	};

	// ----- The way back after a write (the change notice's Undo) -----

	/** The reversing write's answer as the notice's outcome; the list is read again either way. */
	const outcomeOf = async (
		run: () => Promise<RecurringSaveResult | RecurringEndResult | RecurringRemoveResult>,
		done: string,
	): Promise<UndoOutcome> => {
		const result = await run();
		await refresh();
		return outcomeOfResult(result, done, ["saved", "ended", "removed"]);
	};

	/** A saved item as the write that puts it there. */
	const requestOf = (item: RecurringRecord): Omit<RecurringSaveBody, "requestId"> => ({
		name: item.name,
		amountCents: item.amountCents,
		kind: item.kind,
		...(item.paycheck === undefined ? {} : { paycheck: item.paycheck }),
		schedule: item.schedule,
	});

	const itemOf = (id: string): RecurringRecord | undefined => snapshotOf()?.items.find((i) => i.id === id);

	/** After a change in place (a name, a kind, a last day): Undo saves what it was, against the item as the save left it. */
	const offerUndoSave = (id: string, before: RecurringRecord): void => {
		const after = itemOf(id);
		if (after === undefined) return;
		const basis = recurringBasis(after);
		announceChange("saved", before.name, () =>
			outcomeOf(
				() => source.saveRecurring({ ...requestOf(before), id, basis, requestId: makeRequestId() }),
				W.undoneSave(before.name),
			),
		);
	};

	/** After a new item: Undo removes it (archives it), against the item as the save left it. */
	const offerUndoCreate = (id: string, name: string): void => {
		const after = itemOf(id);
		if (after === undefined) return;
		const basis = recurringBasis(after);
		announceChange("saved", name, () =>
			outcomeOf(() => source.removeRecurring(id, makeRequestId(), basis), W.undoneCreate(name)),
		);
	};

	/** After an End: Undo puts the old last day (or none) back. */
	const offerUndoEnd = (id: string, before: RecurringRecord): void => {
		const after = itemOf(id);
		if (after === undefined) return;
		const basis = recurringBasis(after);
		const on = before.schedule.end ?? null;
		announceChange("saved", before.name, () =>
			outcomeOf(() => source.endRecurring(id, makeRequestId(), basis, on), W.undoneEnd(before.name)),
		);
	};

	const save = async (): Promise<void> => {
		const snapshot = snapshotOf();
		const mode = editing.value;
		if (snapshot === undefined || mode === undefined || saving.value) return;
		const checked = recurringFormCheck(snapshot, inputOf());
		if (!checked.ok) {
			batch(() => {
				errors.value = checked.errors;
				notice.value = undefined;
			});
			focusMistakes(checked.errors);
			return;
		}
		const before = mode.kind === "edit" ? snapshot.items.find((i) => i.id === mode.id) : undefined;
		const key = `save|${JSON.stringify(checked.request)}`;
		forgetOthers("save|", key);
		const requestId = requestIdFor(key);
		batch(() => {
			errors.value = {};
			saving.value = true;
			notice.value = { kind: "working", title: W.workingSave, lines: [] };
		});
		try {
			const result = await source.saveRecurring({ ...checked.request, requestId });
			// The press was answered (saved, refused, stale or gone): the next press is a new one.
			requestIds.delete(key);
			await refresh();
			if (result.kind === "saved") {
				const lines =
					result.change === "created"
						? [W.savedCreated(dayWithYear(checked.request.schedule.start))]
						: result.change === "edited"
							? [W.savedEdited]
							: result.change === "changed" && result.endedOn !== undefined
								? [W.savedChanged(dayWithYear(result.endedOn))]
								: [W.savedSame];
				batch(() => {
					closeForm();
					// A new item has to be seen: under "Needs fixing" or "Ended" it would be saved and out of sight.
					if (mode.kind === "new") show.value = "all";
					notice.value = {
						kind: "saved",
						title: W.saved(checked.request.name),
						lines: [...lines, ...checked.warnings],
					};
				});
				moveFocus("status");
				if (result.change === "created") offerUndoCreate(result.id, checked.request.name);
				else if (result.change === "edited" && before !== undefined) offerUndoSave(result.id, before);
				else if (result.change === "changed")
					announceChange("saved", checked.request.name, { cant: W.cantUndoChanged });
			} else if (result.kind === "refused") {
				batch(() => {
					errors.value = result.errors;
					notice.value = { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] };
				});
				focusMistakes(result.errors);
			} else {
				batch(() => {
					closeForm();
					notice.value =
						result.kind === "stale"
							? { kind: "stale", title: W.staleNoticeTitle, lines: [result.message] }
							: { kind: "gone", title: W.goneTitle, lines: [result.message] };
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

	/** Opens the End box on an item, with the day it already ends on, or today. */
	const openEnd = (id: string): void => {
		const snapshot = snapshotOf();
		const row = snapshot?.items.find((i) => i.id === id);
		if (snapshot === undefined || row === undefined || inFlight()) return;
		batch(() => {
			ending.value = { id, on: row.schedule.end ?? snapshot.today };
			confirmingRemove.value = undefined;
			notice.value = undefined;
		});
		moveFocus(`endday:${id}`);
	};

	const setEndDay = (value: string): void => {
		const box = ending.value;
		if (box === undefined || endingNow.value !== undefined) return;
		ending.value = { ...box, on: value };
	};

	const cancelEnd = (): void => {
		const box = ending.value;
		if (box === undefined || endingNow.value !== undefined) return;
		ending.value = undefined;
		// The End box of the open form goes back to the form's End button; one a row's same-name problem opened, to that problem's button.
		const inForm = editing.value?.kind === "edit" && editing.value.id === box.id;
		moveFocus(`${inForm ? "end" : "fix-end"}:${box.id}`);
	};

	/** Sends an end (a day) or a clear (`null`) for the item the End box is open on, once its check has passed. */
	const sendEnd = async (checked: RecurringEndCheck | undefined, on: IsoDate | null): Promise<void> => {
		const snapshot = snapshotOf();
		const box = ending.value;
		if (
			snapshot === undefined ||
			box === undefined ||
			checked === undefined ||
			endingNow.value !== undefined
		) {
			return;
		}
		const item = snapshot.items.find((i) => i.id === box.id);
		if (item === undefined) return;
		if (!checked.ok && checked.kind === "refused") {
			// The words are already on screen beside the day (or the button): put focus there.
			moveFocus(`endday:${box.id}`);
			return;
		}
		const basis = recurringBasis(item);
		const key = `end|${box.id}|${on ?? "none"}`;
		forgetOthers("end|", key);
		const requestId = requestIdFor(key);
		batch(() => {
			endingNow.value = box.id;
			notice.value = { kind: "working", title: W.endWorking, lines: [] };
		});
		try {
			const result = await source.endRecurring(box.id, requestId, basis, on);
			requestIds.delete(key);
			await refresh();
			batch(() => {
				ending.value = undefined;
				// The form was opened on the row as it was: an End that was answered (or found the row changed) leaves it behind.
				if (result.kind !== "refused" && editing.value?.kind === "edit" && editing.value.id === box.id)
					closeForm();
				if (result.kind === "ended") {
					const said = result.on === null ? undefined : dayWithYear(result.on);
					notice.value = {
						kind: "saved",
						title:
							said === undefined
								? result.same
									? W.clearedSame(item.name)
									: W.cleared(item.name)
								: result.same
									? W.endedSame(item.name, said)
									: W.ended(item.name, said),
						lines: checked.ok ? checked.warnings : [],
					};
					if (!result.same) offerUndoEnd(box.id, item);
				} else if (result.kind === "stale") {
					notice.value = { kind: "stale", title: W.staleNoticeTitle, lines: [result.message] };
				} else if (result.kind === "gone") {
					notice.value = { kind: "gone", title: W.goneTitle, lines: [result.message] };
				} else {
					notice.value = { kind: "refused", title: W.endRefusedTitle, lines: [result.message] };
				}
			});
			moveFocus("status");
		} catch (error) {
			if (error instanceof DataSourceError && error.status !== undefined) requestIds.delete(key);
			notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			moveFocus("status");
		} finally {
			endingNow.value = undefined;
		}
	};

	const confirmEnd = async (): Promise<void> => {
		const box = ending.value;
		if (box === undefined) return;
		const text = box.on.trim();
		await sendEnd(endCheck(), isIsoDate(text) ? parseIsoDate(text) : null);
	};

	/** "No end": clears the item's last day. */
	const clearEnd = async (): Promise<void> => {
		await sendEnd(clearCheck(), null);
	};

	/** The first press asks; "Yes, remove it" goes through. */
	const askRemove = (id: string): void => {
		if (snapshotOf() === undefined || inFlight()) return;
		batch(() => {
			confirmingRemove.value = id;
			ending.value = undefined;
		});
		moveFocus(`keep:${id}`);
	};

	const cancelRemove = (id: string): void => {
		confirmingRemove.value = undefined;
		// The question's buttons are gone: the Remove button that asked is the place to be.
		moveFocus(`remove:${id}`);
	};

	const remove = async (id: string): Promise<void> => {
		const snapshot = snapshotOf();
		if (snapshot === undefined || removing.value !== undefined) return;
		const item = snapshot.items.find((i) => i.id === id);
		if (item === undefined) return;
		const key = `remove|${id}`;
		const requestId = requestIdFor(key);
		batch(() => {
			confirmingRemove.value = undefined;
			removing.value = id;
			notice.value = { kind: "working", title: W.removing, lines: [] };
		});
		try {
			const result = await source.removeRecurring(id, requestId, recurringBasis(item));
			requestIds.delete(key);
			await refresh();
			batch(() => {
				const open = editing.value;
				if (open?.kind === "edit" && open.id === id) closeForm();
				notice.value =
					result.kind === "removed"
						? { kind: "removed", title: W.removed(item.name), lines: [W.removedBody] }
						: result.kind === "stale"
							? { kind: "stale", title: W.staleNoticeTitle, lines: [result.message] }
							: { kind: "gone", title: W.goneTitle, lines: [result.message] };
			});
			moveFocus("status");
			if (result.kind === "removed") announceChange("deleted", item.name, { cant: W.cantUndoRemove });
		} catch (error) {
			if (error instanceof DataSourceError && error.status !== undefined) requestIds.delete(key);
			batch(() => {
				notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			});
			// Nothing changed and the row is still listed; the question's buttons are gone, so go back to Remove.
			moveFocus(`remove:${id}`);
		} finally {
			removing.value = undefined;
		}
	};

	return {
		load,
		filter,
		kindFilter,
		showEnded,
		show,
		view,
		editing,
		form,
		errors,
		saving,
		ending,
		endingNow,
		confirmingRemove,
		removing,
		notice,
		focusTarget,
		staleList,
		page,
		summary,
		list,
		upcoming,
		check,
		warnings,
		plan,
		preview,
		endCheck,
		clearCheck,
		startedEdit,
		editedRow,
		start,
		refresh,
		setFilter,
		setKindFilter,
		setShowEnded,
		setShow,
		setView,
		showProblems,
		clearSearch,
		showAll,
		goToField,
		openAdd,
		openEdit,
		cancel,
		setField,
		save,
		openEnd,
		setEndDay,
		cancelEnd,
		confirmEnd,
		clearEnd,
		askRemove,
		cancelRemove,
		remove,
	};
}

export type RecurringController = ReturnType<typeof createRecurringController>;

/** The form's values: everything but the row's identity. */
function valuesOf(input: RecurringFormInput): RecurringFormValues {
	return {
		name: input.name,
		direction: input.direction,
		amount: input.amount,
		kind: input.kind,
		paycheck: input.paycheck,
		unit: input.unit,
		every: input.every,
		weekday: input.weekday,
		day: input.day,
		shift: input.shift,
		start: input.start,
		effective: input.effective,
		end: input.end,
	};
}

/** A blank form for a new item, as the values the page holds. */
function blankValues(today: ReturnType<typeof parseIsoDate>): RecurringFormValues {
	return valuesOf(recurringBlankForm(today));
}

/** The form fields a typed value can clear a mistake from (the amount and its direction share one error, for instance). */
function fieldsFor(field: keyof RecurringFormValues): readonly RecurringFormField[] {
	switch (field) {
		case "direction":
		case "amount":
			return ["amount"];
		case "unit":
			return ["unit", "weekday", "day"];
		default:
			return [field];
	}
}
