/**
 * Everything the dashboard does, as signals: loading, the "Add a charge" form, and rearranging the cards. It reads and writes only through a
 * {@link DataSource} and hands every money rule to `@home-budget/core` (`dashboardHome`, `parseAmountText`,
 * `dayFromText`, `moveWidgetStep`; the write itself is core's `dashboardAddCharge`, run by the source). Nothing here adds, compares or
 * rounds money. The components only show these signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import {
	ARRANGE_WORDS,
	dashboardHome,
	dayFromText,
	isMovableWidget,
	moveWidgetOnto,
	moveWidgetStep,
	parseAmountText,
	type DashboardHome,
	type DashboardSnapshot,
	type MovableWidgetId,
	type SpendRequest,
	type WidgetMove,
} from "@home-budget/core";
import { DataSourceError, type AddChargeRequest, type DataSource } from "../../data/data-source.ts";
import { createDragState } from "../../move/drag-move.ts";
import { newRequestId } from "../spend/spend-controller.ts";

export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly snapshot: DashboardSnapshot; readonly home: DashboardHome };

/** What the last press told the person (in words, announced as a status). */
export type Notice =
	| { readonly kind: "added"; readonly text: string }
	| { readonly kind: "problem"; readonly problems: readonly string[] };

const UNREADABLE = "Can't load the numbers right now. Check the connection and try again.";
const UNWRITABLE = "Couldn't reach the server, so nothing was added. Try again.";
const BEHIND = " The numbers on this page may be out of date: reload the page.";

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

export function createDashboardController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });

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

	// Rearranging the cards: a move shows at once and is saved behind it, one write at a time. A save that fails puts the
	// screen back to the last order the server has and says so; writes queued behind it are dropped.
	const arranging = signal(false);
	/** What the last move said, for the live region. */
	const arrangeSay = signal("");
	/** After a move by button or key: which button to give focus back to (a new `seq` each time, so it moves again). */
	const arrangeFocus = signal<
		{ readonly id: MovableWidgetId; readonly dir: "up" | "down"; readonly seq: number } | undefined
	>(undefined);
	let arrangeFocusSeq = 0;
	const drag = createDragState();
	let confirmed: readonly string[] = [];
	let saving: Promise<void> = Promise.resolve();
	let epoch = 0;
	/** The order still being saved (the newest), while any save is queued or out; a read that comes back meanwhile keeps it. */
	let pending: readonly MovableWidgetId[] | undefined;
	let inFlight = 0;
	/** Counts the moves made, so a read can tell whether one happened while it was out. */
	let moves = 0;
	/** Whether the status line holds a failure (Done rearranging leaves that one up). */
	let sayIsFailure = false;

	const readNow = async (): Promise<{ snapshot: DashboardSnapshot; home: DashboardHome }> => {
		const snapshot = await source.dashboardSnapshot();
		return { snapshot, home: dashboardHome(snapshot, source.now()) };
	};

	/**
	 * What a read brings: the server's order, unless the person moved a card while it was out or a save is still going: then
	 * the read may have been answered before that save landed, so the screen keeps the order the saves have reached (the
	 * newest one still going, else the last the server confirmed) and leaves `confirmed` for the saves to set.
	 */
	const adopt = (data: { snapshot: DashboardSnapshot; home: DashboardHome }, movesBefore: number) => {
		if (pending === undefined && moves === movesBefore) {
			confirmed = data.snapshot.dashboardOrder ?? [];
			return data;
		}
		const snapshot: DashboardSnapshot = { ...data.snapshot, dashboardOrder: pending ?? confirmed };
		return { snapshot, home: dashboardHome(snapshot, source.now()) };
	};

	/** Reads the page's data. On a first load or a retry the page shows "Loading…" until it arrives. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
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

	/** Shows an order of the cards (empty is the app's own) without asking the server. */
	const showOrder = (order: readonly string[]): void => {
		const current = load.value;
		if (current.kind !== "ready") return;
		const snapshot: DashboardSnapshot = { ...current.snapshot, dashboardOrder: order };
		load.value = { kind: "ready", snapshot, home: dashboardHome(snapshot, source.now()) };
	};

	/** Says something in the live region; the same words twice in a row still announce (a trailing no-break space changes the text). */
	const arrangeWords = (text: string, failure = false): void => {
		sayIsFailure = failure;
		arrangeSay.value = arrangeSay.value === text ? `${text}\u00a0` : text;
	};

	const saveOrder = (order: readonly MovableWidgetId[]): void => {
		showOrder(order);
		const mine = epoch;
		pending = order;
		moves += 1;
		inFlight += 1;
		saving = saving.then(async () => {
			try {
				if (mine !== epoch) return;
				try {
					await source.saveDashboardOrder(order);
					confirmed = order;
				} catch (error) {
					epoch += 1;
					showOrder(confirmed);
					arrangeWords(messageOf(error, ARRANGE_WORDS.saveFailed), true);
				}
			} finally {
				inFlight -= 1;
				if (inFlight === 0) pending = undefined;
			}
		});
	};

	const takeMove = (move: WidgetMove, focus?: { id: MovableWidgetId; dir: "up" | "down" }): void => {
		if (!move.ok) {
			if (move.kind === "end") arrangeWords(move.words);
			return;
		}
		batch(() => {
			arrangeWords(move.words);
			if (focus !== undefined) {
				arrangeFocusSeq += 1;
				arrangeFocus.value = { ...focus, seq: arrangeFocusSeq };
			}
		});
		saveOrder(move.order);
	};

	/** Move up (-1) or down (1) one place among the cards seen (`wide`: the desktop-only ones count). */
	const moveCard = (id: string, step: -1 | 1, wide: boolean, focusDir?: "up" | "down"): void => {
		const current = load.value;
		if (current.kind !== "ready" || !isMovableWidget(id)) return;
		takeMove(moveWidgetStep(current.home.layout, id, step, wide), {
			id,
			dir: focusDir ?? (step < 0 ? "up" : "down"),
		});
	};

	/** A card dropped onto another's place. */
	const dropCard = (id: string, onto: string, wide: boolean): void => {
		const current = load.value;
		if (current.kind !== "ready" || !isMovableWidget(id) || !isMovableWidget(onto)) return;
		takeMove(moveWidgetOnto(current.home.layout, id, onto, wide));
	};

	/** Back to the app's own order (saved as none). */
	const resetOrder = (): void => {
		const current = load.value;
		if (current.kind !== "ready" || !current.home.arranged) return;
		arrangeWords(ARRANGE_WORDS.resetDone);
		saveOrder([]);
	};

	return {
		load,
		start,
		arranging,
		arrangeSay,
		arrangeFocus,
		drag,
		toggleArranging: () => {
			const on = !arranging.value;
			batch(() => {
				arranging.value = on;
				drag.dragging.value = undefined;
				drag.over.value = undefined;
				arrangeFocus.value = undefined;
				// Said as the bars appear (the hint is not live); on Done the old line goes, unless it is a failure.
				if (on) arrangeWords(ARRANGE_WORDS.on);
				else if (!sayIsFailure) arrangeSay.value = "";
			});
		},
		moveCard,
		dropCard,
		resetOrder,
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

export type DashboardController = ReturnType<typeof createDashboardController>;
