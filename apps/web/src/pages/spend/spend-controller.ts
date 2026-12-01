/**
 * Everything Partner's page does, as signals: loading, the form, Check, the pull offers, Add it, "Needs a note".
 * It reads and writes only through a {@link DataSource} and hands every money rule to `@home-budget/core`
 * (parse the amount, `partnerHome`, `partnerCheck`); nothing here adds, compares or rounds money. The components
 * only show these signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import {
	dayFromText,
	parseAmountText,
	partnerCheck,
	partnerHome,
	recentlyAdded,
	type NeedsNoteRow,
	type PartnerCheckAnswer,
	type PartnerHome,
	type PullOffer,
	type RecentlyAdded,
	type SpendRequest,
} from "@home-budget/core";
import {
	DataSourceError,
	type AddEntryRequest,
	type DataSource,
	type Snapshot,
} from "../../data/data-source.ts";
import { resultView, type PullChoice, type ResultView } from "./result-view.ts";

export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| {
			readonly kind: "ready";
			readonly snapshot: Snapshot;
			readonly home: PartnerHome;
			/** The "Recently added" list, worked out by core from the snapshot. */
			readonly recent: RecentlyAdded;
	  };

/** A check that is on screen: what was asked, the answer, and where the person is with a pull offer. */
export interface Checked {
	/** Counts up with every new answer, so the page can move focus to it. */
	readonly seq: number;
	readonly request: SpendRequest;
	readonly answer: PartnerCheckAnswer;
	readonly choice: PullChoice;
	/** Makes a double tap or a retry of Add it write once. */
	readonly requestId: string;
	readonly view: ResultView;
}

/** What the last press told the person (shown in words, announced as a status). */
export type Notice =
	| {
			readonly kind: "added";
			readonly text: string;
			/** The entry just written, when it can still be undone: the notice offers Undo for it. */
			readonly undoEntryId?: string;
	  }
	/** An Undo that went through, or was refused (in the core's or the server's words). */
	| { readonly kind: "undone"; readonly text: string }
	| { readonly kind: "undo-refused"; readonly text: string }
	| { readonly kind: "changed"; readonly text: string }
	| { readonly kind: "problem"; readonly problems: readonly string[] };

export type When = "today" | "pick";

const UNREADABLE = "Can't load the numbers right now. Check the connection and try again.";
const UNWRITABLE = "Couldn't reach the server, so nothing was added. Try again.";
const BEHIND = " The numbers below may be out of date: reload the page.";
const withBehind = (text: string): string => `${text}${text.endsWith(".") ? "" : "."}${BEHIND}`;
const UNDO_UNWRITABLE = "Couldn't reach the server, so nothing was undone. Try again.";
const RECENT_UNREADABLE = "Couldn't reload the list. Check the connection and try again.";
const NOTE_UNWRITABLE = "Couldn't reach the server, so the note wasn't saved. Try again.";

/** A fresh id for one Add it (a retry reuses it). */
export function newRequestId(): string {
	return typeof crypto.randomUUID === "function"
		? crypto.randomUUID()
		: `${String(Date.now())}-${Math.random().toString(36).slice(2)}`;
}

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

export function createSpendController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });

	// The form.
	const amount = signal("");
	const note = signal("");
	const when = signal<When>("today");
	const day = signal("");
	const envelopeId = signal("");
	const amountError = signal<string | undefined>(undefined);
	const dayError = signal<string | undefined>(undefined);
	/** The core's reasons a request can't be checked (a day out of range, the app's limit…). */
	const problems = signal<readonly string[]>([]);
	/** After a Check that couldn't run: the field to move focus to (a new `seq` each time, so it moves again). */
	const invalid = signal<{ readonly field: "amount" | "day"; readonly seq: number } | undefined>(undefined);
	let invalidSeq = 0;

	// The answer and Add it.
	const checked = signal<Checked | undefined>(undefined);
	const confirmingLog = signal(false);
	const adding = signal(false);
	const notice = signal<Notice | undefined>(undefined);
	/** Counts up on each notice, so the page can move focus to it. */
	const noticeSeq = signal(0);
	let seq = 0;

	// Needs a note.
	const noteDrafts = signal<Readonly<Record<string, string>>>({});
	const noteErrors = signal<Readonly<Record<string, string>>>({});
	const savingNote = signal<string | undefined>(undefined);
	const noteNotice = signal<string | undefined>(undefined);
	const noteNoticeSeq = signal(0);

	// Recently added: the list reloads after a write or an Undo (the rows stay while it does).
	const recentLoading = signal(false);
	const recentError = signal<string | undefined>(undefined);
	/** The entry whose Undo is on its way: a second press does nothing, and its button says so. */
	const undoing = signal<string | undefined>(undefined);
	const listNotice = signal<Notice | undefined>(undefined);
	const listNoticeSeq = signal(0);
	/** The request id of each Undo press still waiting for an answer: a retry of it reuses the id, so it writes once. */
	const pendingUndos = new Map<string, string>();

	const readyData = (): { snapshot: Snapshot; home: PartnerHome; recent: RecentlyAdded } | undefined => {
		const state = load.value;
		return state.kind === "ready" ? state : undefined;
	};

	const readNow = async (): Promise<{ snapshot: Snapshot; home: PartnerHome; recent: RecentlyAdded }> => {
		const snapshot = await source.partnerSnapshot();
		const now = source.now();
		return { snapshot, home: partnerHome(snapshot, now), recent: recentlyAdded(snapshot, now) };
	};

	/** Reads the page's data. On a first load or a retry the page shows "Loading…" until it arrives. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		listNotice.value = undefined;
		try {
			const data = await readNow();
			batch(() => {
				load.value = { kind: "ready", ...data };
				recentError.value = undefined;
				day.value = data.home.today;
			});
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, UNREADABLE) };
		}
	};

	/**
	 * Reads again without hiding the page (after a write). A failure keeps what is on screen and says so by
	 * returning false: the write itself already happened, so the caller adds a line that the page may be behind.
	 */
	const refresh = async (): Promise<boolean> => {
		recentLoading.value = true;
		try {
			const data = await readNow();
			batch(() => {
				load.value = { kind: "ready", ...data };
				recentError.value = undefined;
			});
			return true;
		} catch {
			recentError.value = RECENT_UNREADABLE;
			return false;
		} finally {
			recentLoading.value = false;
		}
	};

	const clearAnswer = (): void => {
		checked.value = undefined;
		confirmingLog.value = false;
		notice.value = undefined;
		listNotice.value = undefined;
		problems.value = [];
	};

	const edit = <T>(field: { value: T }, value: T): void => {
		batch(() => {
			field.value = value;
			clearAnswer();
		});
	};

	const makeChecked = (request: SpendRequest, answer: PartnerCheckAnswer, choice: PullChoice): Checked => {
		seq += 1;
		return { seq, request, answer, choice, requestId: makeRequestId(), view: resultView(answer, choice) };
	};

	const check = (): void => {
		const data = readyData();
		if (data === undefined) return;
		const parsed = parseAmountText(amount.value);
		const picked = when.value === "pick" ? dayFromText(day.value) : data.home.today;
		batch(() => {
			clearAnswer();
			amountError.value = "problem" in parsed ? parsed.problem : undefined;
			dayError.value = picked === undefined ? "Pick a day." : undefined;
		});
		if ("problem" in parsed || picked === undefined) {
			invalidSeq += 1;
			invalid.value = { field: "problem" in parsed ? "amount" : "day", seq: invalidSeq };
			return;
		}
		const request: SpendRequest = {
			amountCents: parsed.cents,
			note: note.value,
			date: picked,
			...(envelopeId.value === "" ? {} : { envelopeId: envelopeId.value }),
		};
		const result = partnerCheck(data.snapshot, request, source.now());
		batch(() => {
			if (result.ok) checked.value = makeChecked(request, result, { kind: "open" });
			else problems.value = result.problems;
		});
	};

	const chooseOnPull = (choice: PullChoice): void => {
		const current = checked.value;
		if (current === undefined) return;
		seq += 1;
		checked.value = { ...current, seq, choice, view: resultView(current.answer, choice) };
	};

	const resetForm = (): void => {
		batch(() => {
			amount.value = "";
			note.value = "";
			when.value = "today";
			envelopeId.value = "";
			amountError.value = undefined;
			dayError.value = undefined;
			problems.value = [];
		});
	};

	const say = (next: Notice): void => {
		notice.value = next;
		noticeSeq.value += 1;
	};

	/** Writes the entry (and an accepted pull). A No asks "Already spent it? Log it anyway?" first. */
	const add = async (confirmed = false): Promise<void> => {
		const current = checked.value;
		if (current === undefined || adding.value) return;
		const { view } = current;
		if (view.plan === undefined || view.addProblems.length > 0) return;
		if (view.confirmFirst && !confirmed) {
			confirmingLog.value = true;
			return;
		}
		const request: AddEntryRequest = {
			...current.request,
			...(view.pull === undefined ? {} : { pull: view.pull }),
			requestId: current.requestId,
		};
		adding.value = true;
		listNotice.value = undefined;
		// The answer on screen when Add it was pressed: if the person has edited or re-checked since, a late reply
		// must not replace what they are now looking at.
		const stillShown = (): boolean => checked.value?.seq === current.seq;
		try {
			const result = await source.addEntry(request);
			if (result.kind === "write") {
				const fresh = await refresh();
				const text = fresh ? result.message : withBehind(result.message);
				// Undo is offered only when the list we just read says this entry can still be taken back.
				const row =
					fresh && result.entryId !== undefined
						? readyData()?.recent.rows.find((r) => r.entryId === result.entryId)
						: undefined;
				batch(() => {
					if (stillShown()) {
						clearAnswer();
						resetForm();
					}
					say({
						kind: "added",
						text,
						...(row?.canUndo === true ? { undoEntryId: row.entryId } : {}),
					});
				});
			} else if (result.kind === "changed") {
				// The numbers moved under the answer: read them again, so the next Check starts from fresh ones.
				await refresh();
				if (stillShown()) {
					batch(() => {
						confirmingLog.value = false;
						checked.value = makeChecked(current.request, result.check, { kind: "open" });
						say({ kind: "changed", text: result.message });
					});
				}
			} else if (stillShown()) {
				batch(() => {
					confirmingLog.value = false;
					say({ kind: "problem", problems: result.problems });
				});
			}
		} catch (error) {
			if (stillShown()) {
				batch(() => {
					confirmingLog.value = false;
					say({ kind: "problem", problems: [messageOf(error, UNWRITABLE)] });
				});
			}
		} finally {
			adding.value = false;
		}
	};

	/**
	 * Undo: takes back an entry added through the app. `where` is the status box that gets the words (and focus): the
	 * one under the form, when the button was in the "Added" message, or the one in the list.
	 */
	const undo = async (entryId: string, where: "notice" | "list"): Promise<void> => {
		if (undoing.value !== undefined) return;
		undoing.value = entryId;
		const tell = (next: Notice): void => {
			if (where === "notice") say(next);
			else {
				listNotice.value = next;
				listNoticeSeq.value += 1;
			}
		};
		// A press that never got an answer (the server was unreachable) is retried with the same id.
		const requestId = pendingUndos.get(entryId) ?? makeRequestId();
		pendingUndos.set(entryId, requestId);
		try {
			const result = await source.undo(entryId, requestId);
			pendingUndos.delete(entryId);
			// The entry is archived (or the refusal changed what the list says): read the list again either way.
			const fresh = await refresh();
			const text = fresh || result.kind === "refused" ? result.message : withBehind(result.message);
			batch(() => {
				tell(result.kind === "undone" ? { kind: "undone", text } : { kind: "undo-refused", text });
			});
		} catch (error) {
			tell({ kind: "problem", problems: [messageOf(error, UNDO_UNWRITABLE)] });
		} finally {
			undoing.value = undefined;
		}
	};

	const saveNote = async (row: NeedsNoteRow): Promise<void> => {
		if (savingNote.value !== undefined) return;
		savingNote.value = row.entryId;
		try {
			const result = await source.saveNote({
				entryId: row.entryId,
				amountCents: row.amountCents,
				text: noteDrafts.value[row.entryId] ?? "",
			});
			if (result.kind === "saved") {
				const fresh = await refresh();
				batch(() => {
					noteErrors.value = { ...noteErrors.value, [row.entryId]: "" };
					noteNotice.value = fresh ? result.message : withBehind(result.message);
					noteNoticeSeq.value += 1;
				});
			} else {
				noteErrors.value = { ...noteErrors.value, [row.entryId]: result.problems.join(" ") };
			}
		} catch (error) {
			noteErrors.value = { ...noteErrors.value, [row.entryId]: messageOf(error, NOTE_UNWRITABLE) };
		} finally {
			savingNote.value = undefined;
		}
	};

	return {
		load,
		start,
		amount,
		note,
		when,
		day,
		envelopeId,
		amountError,
		dayError,
		problems,
		invalid,
		checked,
		confirmingLog,
		adding,
		notice,
		noticeSeq,
		noteDrafts,
		noteErrors,
		savingNote,
		noteNotice,
		noteNoticeSeq,
		setAmount: (value: string) => {
			amountError.value = undefined;
			edit(amount, value);
		},
		setNote: (value: string) => {
			edit(note, value);
		},
		setWhen: (value: When) => {
			dayError.value = undefined;
			edit(when, value);
		},
		setDay: (value: string) => {
			dayError.value = undefined;
			edit(day, value);
		},
		setEnvelope: (value: string) => {
			edit(envelopeId, value);
		},
		setNoteDraft: (entryId: string, value: string) => {
			noteDrafts.value = { ...noteDrafts.value, [entryId]: value };
		},
		check,
		acceptPull: (offer: PullOffer) => {
			chooseOnPull({ kind: "accepted", offer });
		},
		declinePull: () => {
			chooseOnPull({ kind: "declined" });
		},
		add,
		cancelLog: () => {
			confirmingLog.value = false;
		},
		saveNote,
		recentLoading,
		recentError,
		undoing,
		listNotice,
		listNoticeSeq,
		undo,
		reloadRecent: async (): Promise<void> => {
			await refresh();
		},
	};
}

export type SpendController = ReturnType<typeof createSpendController>;
