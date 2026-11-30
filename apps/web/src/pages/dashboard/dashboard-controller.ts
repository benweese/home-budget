/**
 * Everything the dashboard does, as signals: loading, and the "Add a charge" form. It reads and writes only through a
 * {@link DataSource} and hands every money rule to `@home-budget/core` (`dashboardHome`, `parseAmountText`,
 * `dayFromText`; the write itself is core's `dashboardAddCharge`, run by the source). Nothing here adds, compares or
 * rounds money. The components only show these signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import {
	dashboardHome,
	dayFromText,
	parseAmountText,
	type DashboardHome,
	type DashboardSnapshot,
	type SpendRequest,
} from "@home-budget/core";
import { DataSourceError, type AddChargeRequest, type DataSource } from "../../data/data-source.ts";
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

	const readNow = async (): Promise<{ snapshot: DashboardSnapshot; home: DashboardHome }> => {
		const snapshot = await source.dashboardSnapshot();
		return { snapshot, home: dashboardHome(snapshot, source.now()) };
	};

	/** Reads the page's data. On a first load or a retry the page shows "Loading…" until it arrives. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			const data = await readNow();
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
			load.value = { kind: "ready", ...(await readNow()) };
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

	return {
		load,
		start,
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
