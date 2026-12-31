/**
 * Everything the dashboard does, as signals: loading, the "Add a charge" form, and customizing the cards (order, width, hide and add, what a card shows). It reads and writes only through a
 * {@link DataSource} and hands every money rule to `@home-budget/core` (`dashboardHome`, `parseAmountText`,
 * `dayFromText`, `moveWidgetStep`, `hideWidget`; the write itself is core's `dashboardAddCharge`, run by the source). Nothing here adds, compares or
 * rounds money. The components only show these signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import {
	ARRANGE_WORDS,
	dashboardHome,
	dayFromText,
	addWidget,
	applyGridChange,
	hideWidget,
	INSIGHTS_DEFAULT_MONTHS,
	isMovableWidget,
	LEGACY_COLUMNS,
	MOVABLE_WIDGETS,
	moveWidgetBy,
	moveWidgetStep,
	parseAmountText,
	setWidgetRows,
	setWidgetShow,
	setWidgetSpan,
	type Direction,
	type RowsNeeded,
	type DashboardHome,
	type DashboardMode,
	type DashboardSnapshot,
	type GridColumns,
	type InsightsView,
	type LayoutEdit,
	type MovableWidgetId,
	type ShowChange,
	type SpendRequest,
	type StoredEntry,
	type StoredLayout,
	type WidgetSpan,
	type NetWorthView,
	type YearReviewView,
	widgetTitle,
} from "@home-budget/core";
import { DataSourceError, type AddChargeRequest, type DataSource } from "../../data/data-source.ts";
import { createFlagsController, type FlagsSource } from "../flags/flags-controller.ts";
import { newRequestId } from "../spend/spend-controller.ts";

/** Where reading the dashboard stands. */
export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly snapshot: DashboardSnapshot; readonly home: DashboardHome };

/**
 * What the Insights widgets share (MR-230): one read for all of them. `idle` is before any Insights widget is on the page,
 * so a dashboard without one never asks.
 */
export type InsightsState =
	| { readonly kind: "idle" }
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly view: InsightsView };

/**
 * What the Year in review card reads (MR-301): the same view the page reads, asked for only once the card is on the dashboard. `idle`
 * is before the card is on the page, so a dashboard without it never asks.
 */
export type YearReviewState =
	| { readonly kind: "idle" }
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly view: YearReviewView };

/** What the Net worth card reads (MR-640 to MR-643): asked for only once the card is on the dashboard. */
export type NetWorthState =
	| { readonly kind: "idle" }
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly view: NetWorthView };

/** What the last press told the person (in words, announced as a status). */
export type Notice =
	| { readonly kind: "added"; readonly text: string }
	| { readonly kind: "problem"; readonly problems: readonly string[] };

const UNREADABLE = "Can't load the numbers right now. Check the connection and try again.";
const INSIGHTS_UNREADABLE = "Can't load the insights right now. Check the connection and try again.";
const YEAR_REVIEW_UNREADABLE = "Can't load the year in review right now. Check the connection and try again.";
const NET_WORTH_UNREADABLE = "Can't load net worth right now. Check the connection and try again.";
const UNWRITABLE = "Couldn't reach the server, so nothing was added. Try again.";
const BEHIND = " The numbers on this page may be out of date: reload the page.";

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/** The part of the data source the dashboard reads and writes through (the gallery gives it a small in-memory one). */
export type DashboardSource = Pick<
	DataSource,
	| "dashboardSnapshot"
	| "saveDashboardLayout"
	| "addCharge"
	| "now"
	| "getInsights"
	| "getYearReview"
	| "getNetWorth"
>;

/** The state and actions behind the dashboard. */
export function createDashboardController(
	source: DashboardSource,
	makeRequestId: () => string = newRequestId,
	/** What the To do card reads and writes through (the page's own source); none = no To do card content. */
	flagsSource?: FlagsSource,
	/** How many columns a wide screen draws now (three, or five from 90rem of page): the wide layout is the person's on that many. */
	initialColumns: GridColumns = LEGACY_COLUMNS,
) {
	const load = signal<LoadState>({ kind: "loading" });
	/** The columns the wide layout is drawn on. The saved layout is never changed by it; only what an edit saves counts in it. */
	const columns = signal<GridColumns>(initialColumns);
	const flags = flagsSource === undefined ? undefined : createFlagsController(flagsSource, makeRequestId);

	// The Insights widgets' one shared read. Every widget on the page asks for it when it appears; only the first ask reads.
	const insights = signal<InsightsState>({ kind: "idle" });
	/** How many months the view on screen was read with (0 until one has been): a card that shows more waits for a wider read. */
	const insightsRead = signal(0);
	let insightsRun = 0;
	/** How many months the read that is on screen (or on its way) covers: a card that shows more months than it asks for a wider one. */
	let insightsMonths = 0;
	/**
	 * Reads the insights unless they are already read or being read (`force`: Try again after a failure). A newer ask makes an
	 * older answer that arrives late be ignored. `months` is how many the asking card shows: the read covers at least the usual
	 * six, and more when a card needs them (twelve), so it reads again only when a card asks for more than it has. A wider read
	 * keeps the view that is on screen (every Insights card stays as it was) until the new one lands, and a failure keeps it too:
	 * only a first read shows "Loading".
	 */
	const loadInsights = async (force = false, months = INSIGHTS_DEFAULT_MONTHS): Promise<void> => {
		const now = insights.value.kind;
		const wanted = Math.max(INSIGHTS_DEFAULT_MONTHS, months);
		if (!force && (now === "loading" || now === "ready") && insightsMonths >= wanted) return;
		const run = (insightsRun += 1);
		const keep = now === "ready";
		const before = insightsMonths;
		insightsMonths = wanted;
		if (!keep) insights.value = { kind: "loading" };
		try {
			const view = await source.getInsights(wanted);
			if (run === insightsRun) {
				insights.value = { kind: "ready", view };
				insightsRead.value = wanted;
			}
		} catch (error) {
			if (run !== insightsRun) return;
			// The six months that were on screen stay, and the next ask for twelve tries again.
			if (keep) insightsMonths = before;
			else insights.value = { kind: "error", message: messageOf(error, INSIGHTS_UNREADABLE) };
		}
	};
	/** After a write that changes spending: reads again without hiding what is on screen; a failure keeps what was there. */
	const refreshInsights = async (): Promise<void> => {
		if (insights.value.kind !== "ready") return;
		const run = (insightsRun += 1);
		try {
			const view = await source.getInsights(insightsMonths);
			if (run === insightsRun) insights.value = { kind: "ready", view };
		} catch {
			// The old figures stay; they were true when read.
		}
	};

	// The Year in review card's read. Only the card asks, when it appears; a newer ask makes an older answer that arrives late be ignored.
	const yearReview = signal<YearReviewState>({ kind: "idle" });
	let yearReviewRun = 0;
	const loadYearReview = async (force = false): Promise<void> => {
		const now = yearReview.value.kind;
		if (!force && (now === "loading" || now === "ready")) return;
		const run = (yearReviewRun += 1);
		yearReview.value = { kind: "loading" };
		try {
			const view = await source.getYearReview();
			if (run === yearReviewRun) yearReview.value = { kind: "ready", view };
		} catch (error) {
			if (run === yearReviewRun)
				yearReview.value = { kind: "error", message: messageOf(error, YEAR_REVIEW_UNREADABLE) };
		}
	};
	/** After a write that changes spending: reads again without hiding what is on screen; a failure keeps what was there. */
	const refreshYearReview = async (): Promise<void> => {
		if (yearReview.value.kind !== "ready") return;
		const run = (yearReviewRun += 1);
		try {
			const view = await source.getYearReview();
			if (run === yearReviewRun) yearReview.value = { kind: "ready", view };
		} catch {
			// The old figures stay; they were true when read.
		}
	};

	// The Net worth card's read, asked for by the card when it appears; a newer ask makes an older answer that arrives late be ignored.
	const netWorth = signal<NetWorthState>({ kind: "idle" });
	let netWorthRun = 0;
	const loadNetWorth = async (force = false): Promise<void> => {
		const now = netWorth.value.kind;
		if (!force && (now === "loading" || now === "ready")) return;
		const run = (netWorthRun += 1);
		netWorth.value = { kind: "loading" };
		try {
			const view = await source.getNetWorth();
			if (run === netWorthRun) netWorth.value = { kind: "ready", view };
		} catch (error) {
			if (run === netWorthRun)
				netWorth.value = { kind: "error", message: messageOf(error, NET_WORTH_UNREADABLE) };
		}
	};
	/** After a charge is added: reads again without hiding what is on screen; a failure keeps what was there. */
	const refreshNetWorth = async (): Promise<void> => {
		if (netWorth.value.kind !== "ready") return;
		const run = (netWorthRun += 1);
		try {
			const view = await source.getNetWorth();
			if (run === netWorthRun) netWorth.value = { kind: "ready", view };
		} catch {
			// The old figures stay; they were true when read.
		}
	};

	// The form.
	const amount = signal("");
	const note = signal("");
	const day = signal("");
	const envelopeId = signal("");
	const amountError = signal<string | undefined>(undefined);
	const dayError = signal<string | undefined>(undefined);
	/** After an Add that couldn't run: the field to move focus to (a new `seq` each time, so it moves again). */
	const invalid = signal<{ readonly field: "amount" | "day"; readonly seq: number } | undefined>(undefined);
	let invalidSeq = 0;
	const adding = signal(false);
	const notice = signal<Notice | undefined>(undefined);
	/** Counts up on each notice, so the page can move focus to it. */
	const noticeSeq = signal(0);
	/** The id of the Add that is on screen: a retry of the same form reuses it, so a double tap writes once. */
	let requestId = makeRequestId();

	// Customizing the cards: an edit shows at once and is saved behind it, one write at a time. A save that fails puts the
	// screen back to the last layouts the server has and says so; writes queued behind it are dropped.
	const arranging = signal(false);
	/** What the last edit said, for the live region. */
	const arrangeSay = signal("");
	/**
	 * After an edit that moves a control: where focus goes (a new `seq` each time, so it moves again). "bar" is a card's bar
	 * (the Move up or Move down button), "hidden" is the Add button of a card in the hidden list.
	 */
	const arrangeFocus = signal<
		| {
				readonly where: "bar";
				readonly id: MovableWidgetId;
				readonly dir: "up" | "down";
				readonly seq: number;
		  }
		| { readonly where: "hidden"; readonly id: MovableWidgetId; readonly seq: number }
		| { readonly where: "card"; readonly id: MovableWidgetId; readonly seq: number }
		| { readonly where: "toolbar"; readonly seq: number }
		| { readonly where: "undo"; readonly seq: number }
		| { readonly where: "edit"; readonly seq: number }
		| undefined
	>(undefined);
	let arrangeFocusSeq = 0;
	/** The card picked on the grid (a wide screen): the edit buttons act on it. */
	const selected = signal<MovableWidgetId | undefined>(undefined);
	/** The rows each card's words need on the grid, as the page measured them (a card is drawn at least this tall). */
	const needed = signal<RowsNeeded>({});
	/** Counts up after every drag or resize, so the grid is drawn from the layout again even when the layout didn't change. */
	const gridEpoch = signal(0);
	/** The last card taken off, with the layouts to go back to: the Undo line under the edit controls. */
	const undoable = signal<
		| {
				readonly mode: DashboardMode;
				readonly entries: readonly StoredEntry[] | null;
				readonly id: MovableWidgetId;
				readonly title: string;
		  }
		| undefined
	>(undefined);
	/** The edit that couldn't be saved (the screen went back to what the server has): Try again saves it again. */
	const failed = signal<
		{ readonly mode: DashboardMode; readonly entries: readonly StoredEntry[] | null } | undefined
	>(undefined);
	/** What the server has for each screen: the saved entries, or null for the app's own layout. */
	let confirmed: Record<DashboardMode, readonly StoredEntry[] | null> = { wide: null, phone: null };
	let saving: Promise<void> = Promise.resolve();
	let epoch = 0;
	/** The newest layout still being saved for a screen, while any save is queued or out; a read that comes back meanwhile keeps it. */
	const pending: Partial<Record<DashboardMode, readonly StoredEntry[] | null>> = {};
	let inFlight = 0;
	/** Counts the edits made, so a read can tell whether one happened while it was out. */
	let moves = 0;
	/** Whether the status line holds a failure (Done customizing leaves that one up). */
	let sayIsFailure = false;

	/** The snapshot with these layouts for the two screens (null = the app's own). */
	const withLayouts = (
		snapshot: DashboardSnapshot,
		layouts: Record<DashboardMode, readonly StoredEntry[] | null>,
	): DashboardSnapshot => {
		const dashboardLayout: StoredLayout = {
			...(layouts.wide === null ? {} : { wide: layouts.wide }),
			...(layouts.phone === null ? {} : { phone: layouts.phone }),
		};
		return { ...snapshot, dashboardLayout };
	};

	const readNow = async (): Promise<{ snapshot: DashboardSnapshot; home: DashboardHome }> => {
		const snapshot = await source.dashboardSnapshot();
		return { snapshot, home: dashboardHome(snapshot, source.now(), columns.value) };
	};

	/**
	 * What a read brings: the server's layouts, unless the person edited while it was out or a save is still going: then the
	 * read may have been answered before that save landed, so the screen keeps the layouts the saves have reached (the
	 * newest one still going for a screen, else the last the server confirmed) and leaves `confirmed` for the saves to set.
	 */
	const adopt = (data: { snapshot: DashboardSnapshot; home: DashboardHome }, movesBefore: number) => {
		if (inFlight === 0 && moves === movesBefore) {
			confirmed = {
				wide: data.snapshot.dashboardLayout?.wide ?? null,
				phone: data.snapshot.dashboardLayout?.phone ?? null,
			};
			return data;
		}
		const snapshot = withLayouts(data.snapshot, {
			wide: pending.wide === undefined ? confirmed.wide : pending.wide,
			phone: pending.phone === undefined ? confirmed.phone : pending.phone,
		});
		return { snapshot, home: dashboardHome(snapshot, source.now(), columns.value) };
	};

	/** Reads the page's data. On a first load or a retry the page shows "Loading…" until it arrives. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		// The To do card reads on its own and is never waited for: the page's numbers come first.
		void flags?.start();
		void flags?.startReminders();
		try {
			const before = moves;
			const data = adopt(await readNow(), before);
			batch(() => {
				load.value = { kind: "ready", ...data };
				day.value = data.home.addCharge.defaultDate;
			});
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, UNREADABLE) };
		}
	};

	/** Reads again without hiding the page (after a write). A failure keeps what is on screen and says so by returning false. */
	const refresh = async (): Promise<boolean> => {
		try {
			// Let a save in flight finish first, so the read can't bring back the order from before it.
			await saving;
			const before = moves;
			load.value = { kind: "ready", ...adopt(await readNow(), before) };
			return true;
		} catch {
			return false;
		}
	};

	const edit = (field: { value: string }, value: string): void => {
		field.value = value;
		requestId = makeRequestId();
	};

	/** Add charge: checks the form's own fields, then writes through the source. */
	const add = async (): Promise<void> => {
		const current = load.value;
		if (current.kind !== "ready" || adding.value) return;
		const parsed = parseAmountText(amount.value);
		const picked = dayFromText(day.value);
		batch(() => {
			notice.value = undefined;
			amountError.value = "problem" in parsed ? parsed.problem : undefined;
			dayError.value = picked === undefined ? "Pick a day." : undefined;
		});
		if ("problem" in parsed || picked === undefined) {
			invalidSeq += 1;
			invalid.value = { field: "problem" in parsed ? "amount" : "day", seq: invalidSeq };
			return;
		}
		const spend: SpendRequest = {
			amountCents: parsed.cents,
			note: note.value,
			date: picked,
			...(envelopeId.value === "" ? {} : { envelopeId: envelopeId.value }),
		};
		const request: AddChargeRequest = { ...spend, requestId };
		adding.value = true;
		// What was sent: a field the person has edited while the write was out is theirs, and is kept.
		const sent = { amount: amount.value, note: note.value, day: day.value, envelope: envelopeId.value };
		const say = (next: Notice): void => {
			notice.value = next;
			noticeSeq.value += 1;
		};
		try {
			const result = await source.addCharge(request);
			if (result.kind === "write") {
				const fresh = await refresh();
				void refreshInsights();
				void refreshYearReview();
				void refreshNetWorth();
				batch(() => {
					if (amount.value === sent.amount) amount.value = "";
					if (note.value === sent.note) note.value = "";
					if (envelopeId.value === sent.envelope) envelopeId.value = "";
					if (day.value === sent.day) day.value = current.home.addCharge.defaultDate;
					amountError.value = undefined;
					dayError.value = undefined;
					requestId = makeRequestId();
					say({
						kind: "added",
						text: fresh
							? result.message
							: `${result.message}${result.message.endsWith(".") ? "" : "."}${BEHIND}`,
					});
				});
			} else {
				say({ kind: "problem", problems: result.problems });
			}
		} catch (error) {
			say({ kind: "problem", problems: [messageOf(error, UNWRITABLE)] });
		} finally {
			adding.value = false;
		}
	};

	/** Shows these layouts without asking the server. */
	const showLayouts = (layouts: Record<DashboardMode, readonly StoredEntry[] | null>): void => {
		const current = load.value;
		if (current.kind !== "ready") return;
		const snapshot = withLayouts(current.snapshot, layouts);
		load.value = { kind: "ready", snapshot, home: dashboardHome(snapshot, source.now(), columns.value) };
	};

	/** Says something in the live region; the same words twice in a row still announce (a trailing no-break space changes the text). */
	const arrangeWords = (text: string, failure = false): void => {
		sayIsFailure = failure;
		arrangeSay.value = arrangeSay.value === text ? `${text}\u00a0` : text;
	};

	/** The layouts on screen: what the snapshot says now (the usual ones are null). */
	const shownLayouts = (): Record<DashboardMode, readonly StoredEntry[] | null> => {
		const current = load.value;
		const saved = current.kind === "ready" ? current.snapshot.dashboardLayout : undefined;
		return { wide: saved?.wide ?? null, phone: saved?.phone ?? null };
	};

	const saveLayout = (mode: DashboardMode, entries: readonly StoredEntry[] | null): void => {
		showLayouts({ ...shownLayouts(), [mode]: entries });
		const mine = epoch;
		pending[mode] = entries;
		moves += 1;
		inFlight += 1;
		saving = saving.then(async () => {
			try {
				if (mine !== epoch) return;
				try {
					await source.saveDashboardLayout(mode, entries);
					confirmed = { ...confirmed, [mode]: entries };
				} catch (error) {
					epoch += 1;
					// What was being saved is not going to be: a read must not bring it back.
					delete pending.wide;
					delete pending.phone;
					showLayouts(confirmed);
					batch(() => {
						failed.value = { mode, entries };
						arrangeWords(messageOf(error, ARRANGE_WORDS.saveFailed), true);
					});
				}
			} finally {
				inFlight -= 1;
				if (inFlight === 0) {
					delete pending.wide;
					delete pending.phone;
				}
			}
		});
	};

	/** Takes an edit in: says it, saves it, moves focus. Returns whether it was an edit at all. */
	const takeEdit = (
		mode: DashboardMode,
		edit: LayoutEdit,
		focus?: NonNullable<typeof arrangeFocus.value>,
	): boolean => {
		if (!edit.ok) {
			if (edit.kind !== "same") arrangeWords(edit.words);
			return false;
		}
		batch(() => {
			arrangeWords(edit.words);
			undoable.value = undefined;
			failed.value = undefined;
			if (focus !== undefined) {
				arrangeFocusSeq += 1;
				arrangeFocus.value = { ...focus, seq: arrangeFocusSeq };
			}
		});
		saveLayout(mode, edit.entries);
		return true;
	};

	/** The layout shown for a screen, once the page has loaded. */
	const layoutOf = (mode: DashboardMode) => {
		const current = load.value;
		return current.kind === "ready" ? current.home.layouts[mode] : undefined;
	};

	/** Move up (-1) or down (1) one place among the cards drawn (a phone's step, and a wide screen's step by order). */
	const moveCard = (mode: DashboardMode, id: string, step: -1 | 1, focusDir?: "up" | "down"): void => {
		const layout = layoutOf(mode);
		if (layout === undefined || !isMovableWidget(id)) return;
		takeEdit(mode, moveWidgetStep(layout, mode, id, step, columns.value), {
			where: "bar",
			id,
			dir: focusDir ?? (step < 0 ? "up" : "down"),
			seq: 0,
		});
	};

	/** Moves a card one step left, right, up or down on the wide grid; focus stays on the button (or the card) that asked. */
	const moveBy = (id: MovableWidgetId, dir: Direction, focus?: "card"): void => {
		const layout = layoutOf("wide");
		if (layout === undefined) return;
		takeEdit(
			"wide",
			moveWidgetBy(layout, "wide", id, dir, columns.value),
			focus === "card" ? { where: "card", id, seq: 0 } : undefined,
		);
	};

	/** Gives a card a width (a wide screen). */
	const setSpan = (mode: DashboardMode, id: MovableWidgetId, span: WidgetSpan): void => {
		const layout = layoutOf(mode);
		if (layout !== undefined) takeEdit(mode, setWidgetSpan(layout, mode, id, span, columns.value));
	};

	/**
	 * Gives a card a height in rows (a wide screen). The grid draws a card at least as tall as its words need, so a step
	 * is taken from the height it is drawn at, and a card can't be made shorter than its words allow.
	 */
	const setRows = (id: MovableWidgetId, rows: number): void => {
		const layout = layoutOf("wide");
		const card = layout?.find((w) => w.id === id);
		if (layout === undefined || card === undefined) return;
		const least = needed.value[id] ?? 0;
		if (rows < least) {
			arrangeWords(`${widgetTitle(id)} is as short as its words allow.`);
			return;
		}
		takeEdit("wide", setWidgetRows(layout, "wide", id, rows, columns.value));
	};

	/** The height a card is drawn at now: what it is stored with, or what its words need if that is more. */
	const rowsDrawn = (id: MovableWidgetId): number | undefined => {
		const card = layoutOf("wide")?.find((w) => w.id === id);
		return card === undefined ? undefined : Math.max(card.h, needed.value[id] ?? 0);
	};

	/**
	 * What the grid reported after a drag or a resize of `id`: every card as the grid has it. It is read by core, which
	 * clamps and settles it, and only that is shown and saved; the page then draws the grid from the result.
	 */
	const gridChange = (id: string, raw: readonly unknown[]): void => {
		const layout = layoutOf("wide");
		gridEpoch.value += 1;
		if (layout === undefined || !isMovableWidget(id)) return;
		const taken = takeEdit("wide", applyGridChange(layout, "wide", id, raw, needed.value, columns.value), {
			where: "card",
			id,
			seq: 0,
		});
		// A drag that changed nothing still hands focus back to the card.
		if (!taken) {
			arrangeFocusSeq += 1;
			arrangeFocus.value = { where: "card", id, seq: arrangeFocusSeq };
		}
	};

	/**
	 * Hides a card straight from the card (no need to pick it first). Where focus goes: on a phone, to the Undo that takes
	 * the card's place in the page; on the wide grid, to the card that follows it (or the one before, when it was last), so
	 * a keyboard user can go on down the page. The status line says what happened and where the card went; Undo is offered.
	 */
	const hideCard = (mode: DashboardMode, id: MovableWidgetId): void => {
		const layout = layoutOf(mode);
		if (layout === undefined) return;
		const before = shownLayouts()[mode];
		const drawn = layout.filter((w) => w.shown && !w.hidden && isMovableWidget(w.id));
		const at = drawn.findIndex((w) => w.id === id);
		const next = (drawn.at(at + 1) ?? drawn.at(at - 1))?.id;
		const focus: NonNullable<typeof arrangeFocus.value> | undefined =
			mode === "phone"
				? { where: "undo", seq: 0 }
				: next !== undefined && isMovableWidget(next)
					? { where: "card", id: next, seq: 0 }
					: undefined;
		const taken = takeEdit(mode, hideWidget(layout, mode, id, columns.value), focus);
		if (!taken) return;
		batch(() => {
			if (selected.value === id)
				selected.value = next !== undefined && isMovableWidget(next) ? next : undefined;
			undoable.value = { mode, entries: before, id, title: widgetTitle(id) };
		});
	};

	/** Saves the edit that failed again: the screen shows it once more, and it is written behind it. */
	const retrySave = (): void => {
		const last = failed.value;
		if (last === undefined) return;
		batch(() => {
			failed.value = undefined;
			arrangeWords(ARRANGE_WORDS.retrying);
			// The Try again button is going away: focus goes to the edit switch, which stays.
			arrangeFocusSeq += 1;
			arrangeFocus.value = { where: "edit", seq: arrangeFocusSeq };
		});
		saveLayout(last.mode, last.entries);
	};

	/** Takes the last Hide back: the layout goes to what it was, with the card where it was. */
	const undoHide = (): void => {
		const last = undoable.value;
		if (last === undefined) return;
		batch(() => {
			undoable.value = undefined;
			arrangeWords(`${last.title} ${ARRANGE_WORDS.undone}`);
			// The Undo button is going away: focus goes to the card that came back (its button on the grid, its bar on a phone).
			arrangeFocusSeq += 1;
			arrangeFocus.value =
				last.mode === "wide"
					? { where: "card", id: last.id, seq: arrangeFocusSeq }
					: { where: "bar", id: last.id, dir: "up", seq: arrangeFocusSeq };
		});
		saveLayout(last.mode, last.entries);
	};

	/** Puts a hidden card back (first free place on a wide screen, the end on a phone); focus goes to it. */
	const addCard = (mode: DashboardMode, id: MovableWidgetId): void => {
		const layout = layoutOf(mode);
		if (layout === undefined) return;
		const taken = takeEdit(
			mode,
			addWidget(layout, mode, id, columns.value),
			mode === "wide" ? { where: "card", id, seq: 0 } : { where: "bar", id, dir: "up", seq: 0 },
		);
		if (taken && mode === "wide") selected.value = id;
	};

	/** Changes what a card shows. */
	const setShow = (mode: DashboardMode, id: MovableWidgetId, change: ShowChange): void => {
		const layout = layoutOf(mode);
		if (layout !== undefined) takeEdit(mode, setWidgetShow(layout, mode, id, change, columns.value));
	};

	/** Back to the app's own layout for one screen (saved as none). */
	const resetLayout = (mode: DashboardMode): void => {
		const current = load.value;
		if (current.kind !== "ready" || !current.home.customized[mode]) return;
		batch(() => {
			undoable.value = undefined;
			failed.value = undefined;
			arrangeWords(ARRANGE_WORDS.resetDone);
		});
		saveLayout(mode, null);
	};

	/** Picks a card on the grid, or none. Focus goes to the edit buttons when a card is picked (they are what it is for). */
	const select = (id: MovableWidgetId | undefined, focus = false): void => {
		batch(() => {
			selected.value = id;
			if (id !== undefined && focus) {
				arrangeFocusSeq += 1;
				arrangeFocus.value = { where: "toolbar", seq: arrangeFocusSeq };
			}
		});
	};

	/** What the grid measured: the rows each card's words need. A change draws the grid again. */
	const setNeeded = (next: RowsNeeded): void => {
		const now = needed.value;
		if (MOVABLE_WIDGETS.every((w) => now[w.id] === next[w.id])) return;
		needed.value = next;
	};

	/** Draws the wide layout on this many columns (the window crossed 90rem of page): what is saved is not touched. */
	const setColumns = (next: GridColumns): void => {
		if (columns.value === next) return;
		batch(() => {
			columns.value = next;
			selected.value = undefined;
			const current = load.value;
			if (current.kind === "ready") {
				load.value = {
					kind: "ready",
					snapshot: current.snapshot,
					home: dashboardHome(current.snapshot, source.now(), next),
				};
			}
		});
	};

	return {
		load,
		flags,
		columns,
		setColumns,
		start,
		/** Something was saved from outside the page's own form (Bob's box): everything a charge changes is read again. */
		changedElsewhere: async (): Promise<void> => {
			await refresh();
			void refreshInsights();
			void refreshYearReview();
		},
		insights,
		loadInsights,
		insightsRead,
		yearReview,
		loadYearReview,
		netWorth,
		loadNetWorth,
		arranging,
		arrangeSay,
		arrangeFocus,
		selected,
		select,
		needed,
		setNeeded,
		gridEpoch,
		undoable,
		undoHide,
		failed,
		retrySave,
		toggleArranging: (mode: DashboardMode) => {
			const on = !arranging.value;
			batch(() => {
				arranging.value = on;
				selected.value = undefined;
				undoable.value = undefined;
				failed.value = undefined;
				arrangeFocus.value = undefined;
				// Said as the controls appear (the hint is not live); on Done the old line goes, unless it is a failure.
				if (on) arrangeWords(ARRANGE_WORDS.on[mode]);
				else if (!sayIsFailure) arrangeSay.value = "";
			});
		},
		moveCard,
		moveBy,
		setSpan,
		setRows,
		rowsDrawn,
		gridChange,
		hideCard,
		addCard,
		setShow,
		resetLayout,
		amount,
		note,
		day,
		envelopeId,
		amountError,
		dayError,
		invalid,
		adding,
		notice,
		noticeSeq,
		setAmount: (value: string) => {
			amountError.value = undefined;
			edit(amount, value);
		},
		setNote: (value: string) => {
			edit(note, value);
		},
		setDay: (value: string) => {
			dayError.value = undefined;
			edit(day, value);
		},
		setEnvelope: (value: string) => {
			edit(envelopeId, value);
		},
		add,
	};
}

/** What the dashboard's cards and editor are wired to. */
export type DashboardController = ReturnType<typeof createDashboardController>;
