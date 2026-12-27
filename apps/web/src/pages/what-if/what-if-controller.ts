/**
 * Everything the What if page does, as signals: the snapshot, the list of changes, the form and its mistakes, and what the last press
 * said. It reads only through a {@link DataSource} (`partnerSnapshot`) and writes nothing anywhere: the changes live in this
 * controller and go when the page does. Every money rule is core's (`whatIf`, `whatIfCuts`, `whatIfProblem`, `parsePercentText`,
 * `parseAmountText`, `scenariosFromQuery`); the only thing here is turning what was typed into a scenario. A link from Ask Bob
 * (`/what-if?raise=5`) opens with its changes already in the list, read strictly by core, still removable, and never saved. The
 * components only show these signals, so this is also what the tests drive.
 */

import { batch, computed, signal } from "@preact/signals";
import {
	dateInZone,
	dayFromText,
	parseAmountText,
	parsePercentText,
	scenariosFromQuery,
	whatIf,
	whatIfBills,
	whatIfCuts,
	whatIfProblem,
	WHAT_IF_MAX_SCENARIOS,
	type IsoDate,
	type WhatIfCuts,
	type WhatIfInput,
	type WhatIfScenario,
	type WhatIfView,
} from "@home-budget/core";
import type { DataSource } from "../../data/data-source.ts";
import { WHAT_IF_WORDS as W } from "./what-if-words.ts";

/** The kinds of change What if can try. */
export type FormKind =
	"skip-bill" | "move-bill" | "raise" | "job-loss" | "income-stops" | "new-recurring" | "one-off";
/** Every kind of change, as the picker offers them. */
export const FORM_KINDS: readonly FormKind[] = [
	"skip-bill",
	"move-bill",
	"raise",
	"job-loss",
	"income-stops",
	"new-recurring",
	"one-off",
];
/** Narrows a picker's value to a {@link FormKind}. */
export const isFormKind = (value: string): value is FormKind => FORM_KINDS.some((k) => k === value);

/** What the form holds: every field as typed (a day as `YYYY-MM-DD` or ""). */
export interface Draft {
	readonly kind: FormKind;
	readonly billId: string;
	readonly which: "next" | "all";
	readonly to: string;
	readonly raiseKind: "percent" | "amount";
	readonly percent: string;
	readonly amount: string;
	/** "" is everyone. */
	readonly whose: string;
	readonly from: string;
	readonly personId: string;
	readonly label: string;
	readonly direction: "out" | "in";
	readonly every: "week" | "2 weeks" | "month";
	readonly first: string;
	readonly on: string;
}

/** A field of the What if form, for its mistake and for focus. */
export type FieldId =
	| "kind"
	| "bill"
	| "to"
	| "percent"
	| "raise-amount"
	| "from"
	| "person"
	| "label"
	| "amount"
	| "first"
	| "on";

/** The message under each field that has a mistake. */
export type Errors = Readonly<Partial<Record<FieldId, string>>>;

/** The order a form's fields come in: the first one with a mistake gets focus. */
const FIELD_ORDER: readonly FieldId[] = [
	"kind",
	"bill",
	"to",
	"person",
	"percent",
	"raise-amount",
	"label",
	"amount",
	"from",
	"first",
	"on",
];
const firstFieldOf = (found: Errors): FieldId => FIELD_ORDER.find((f) => found[f] !== undefined) ?? "kind";
const only = (field: FieldId, text: string): Errors => ({ [field]: text });

/** Where focus goes next: the status box or a field. `seq` counts up so the page moves focus again to the same place. */
export interface FocusTarget {
	readonly id: "none" | "status" | FieldId;
	readonly seq: number;
}

/** The facts What if works from once the snapshot is read. */
export interface Ready {
	readonly input: WhatIfInput;
	readonly today: IsoDate;
	readonly bills: readonly { readonly id: string; readonly name: string }[];
	readonly people: readonly { readonly id: string; readonly name: string }[];
}

/** The ways to cut for the changes on the list: core's `whatIfCuts`, or nothing yet, or that it could not be worked out. */
export type CutsState =
	| { readonly kind: "loading" }
	| { readonly kind: "error" }
	| { readonly kind: "ready"; readonly cuts: WhatIfCuts };

/** Where reading the snapshot stands. */
export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error" }
	| { readonly kind: "ready"; readonly ready: Ready };

/** A fresh form for a kind, every day set to today. */
export function blankDraft(kind: FormKind, today: string, ready?: Ready): Draft {
	return {
		kind,
		billId: ready?.bills.at(0)?.id ?? "",
		which: "next",
		to: today,
		raiseKind: "percent",
		percent: "",
		amount: "",
		whose: "",
		from: today,
		personId: ready?.people.at(0)?.id ?? "",
		label: "",
		direction: "out",
		every: "month",
		first: today,
		on: today,
	};
}

/** The field a core problem belongs to, by what the problem says. */
function fieldOf(kind: FormKind, problem: string): FieldId {
	if (/name/i.test(problem)) return "label";
	if (/day/i.test(problem)) {
		return kind === "move-bill"
			? "to"
			: kind === "one-off"
				? "on"
				: kind === "new-recurring"
					? "first"
					: "from";
	}
	if (/percent|%/.test(problem)) return "percent";
	return kind === "raise" ? "raise-amount" : "amount";
}

/** The state and actions behind What if; nothing it does is saved. */
export function createWhatIfController(source: DataSource) {
	const load = signal<LoadState>({ kind: "loading" });
	const scenarios = signal<readonly WhatIfScenario[]>([]);
	const draft = signal<Draft>(blankDraft("skip-bill", ""));
	const errors = signal<Errors>({});
	const status = signal("");
	const focus = signal<FocusTarget>({ id: "none", seq: 0 });
	let counter = 0;

	const focusOn = (id: FocusTarget["id"]): void => {
		focus.value = { id, seq: focus.value.seq + 1 };
	};
	const ready = (): Ready | undefined => (load.value.kind === "ready" ? load.value.ready : undefined);

	const view = computed((): WhatIfView | undefined => {
		const r = ready();
		return r === undefined ? undefined : whatIf(r.input, scenarios.value);
	});

	/** The ways to cut for what is on the list now. */
	const cutsState = computed((): CutsState => {
		const r = ready();
		if (r === undefined) return { kind: "loading" };
		try {
			return { kind: "ready", cuts: whatIfCuts(r.input, scenarios.value) };
		} catch {
			return { kind: "error" };
		}
	});

	/** The scenario the form holds, or the mistakes in it. */
	function scenarioOf(d: Draft, r: Ready, id: string): { scenario: WhatIfScenario } | { errors: Errors } {
		const day = (text: string, field: FieldId): IsoDate | Errors =>
			dayFromText(text) ?? only(field, W.pickDay);
		const isErrors = (value: IsoDate | Errors): value is Errors => typeof value !== "string";
		const amountOf = (field: FieldId): number | Errors => {
			if (d.amount.trim() === "") return only(field, W.pickAmount);
			const parsed = parseAmountText(d.amount);
			return "problem" in parsed ? only(field, parsed.problem) : parsed.cents;
		};
		switch (d.kind) {
			case "skip-bill":
				return d.billId === ""
					? { errors: { bill: W.pickBill } }
					: { scenario: { id, kind: "skip-bill", itemId: d.billId, which: d.which } };
			case "move-bill": {
				if (d.billId === "") return { errors: { bill: W.pickBill } };
				const to = day(d.to, "to");
				if (isErrors(to)) return { errors: to };
				return { scenario: { id, kind: "move-bill", itemId: d.billId, to } };
			}
			case "raise": {
				const from = day(d.from, "from");
				if (isErrors(from)) return { errors: from };
				const person = d.whose === "" ? {} : { personId: d.whose };
				if (d.raiseKind === "percent") {
					const parsed = parsePercentText(d.percent);
					if ("problem" in parsed) return { errors: { percent: parsed.problem } };
					return {
						scenario: {
							id,
							kind: "raise",
							...person,
							from,
							change: { kind: "percent", basisPoints: parsed.basisPoints },
						},
					};
				}
				const cents = d.amount.trim() === "" ? undefined : parseAmountText(d.amount);
				if (cents === undefined) return { errors: { "raise-amount": W.pickAmount } };
				if ("problem" in cents) return { errors: { "raise-amount": cents.problem } };
				return {
					scenario: { id, kind: "raise", ...person, from, change: { kind: "amount", cents: cents.cents } },
				};
			}
			case "job-loss": {
				if (d.personId === "" || !r.people.some((p) => p.id === d.personId)) {
					return { errors: { person: W.pickPerson } };
				}
				const from = day(d.from, "from");
				if (isErrors(from)) return { errors: from };
				return { scenario: { id, kind: "job-loss", personId: d.personId, from } };
			}
			case "income-stops": {
				const from = day(d.from, "from");
				if (isErrors(from)) return { errors: from };
				return { scenario: { id, kind: "income-stops", from } };
			}
			case "new-recurring":
			case "one-off": {
				const when = d.kind === "one-off" ? day(d.on, "on") : day(d.first, "first");
				const cents = amountOf("amount");
				const found: Errors = {
					...(isErrors(when) ? when : {}),
					...(typeof cents === "number" ? {} : cents),
				};
				if (Object.keys(found).length > 0 || isErrors(when) || typeof cents !== "number")
					return { errors: found };
				const amountCents = d.direction === "out" ? -cents : cents;
				return d.kind === "one-off"
					? { scenario: { id, kind: "one-off", label: d.label, amountCents, on: when } }
					: {
							scenario: {
								id,
								kind: "new-recurring",
								label: d.label,
								amountCents,
								every: d.every,
								first: when,
							},
						};
			}
		}
	}

	/** Puts scenarios on the list (each with a new id), as many as fit; says so on the status, or says the list is full. */
	function addMany(list: readonly WhatIfScenario[]): void {
		if (list.length === 0) return;
		const room = WHAT_IF_MAX_SCENARIOS - scenarios.value.length;
		if (room <= 0) {
			status.value = W.limit(WHAT_IF_MAX_SCENARIOS);
			focusOn("status");
			return;
		}
		const made = list.slice(0, room).map((scenario): WhatIfScenario => {
			counter += 1;
			return { ...scenario, id: `change-${String(counter)}` };
		});
		scenarios.value = [...scenarios.value, ...made];
		const labels = made.map((m) => view.value?.items.find((i) => i.id === m.id)?.label ?? "");
		status.value =
			made.length === 1
				? W.added(labels.at(0) ?? "")
				: made.length < list.length
					? `${W.addedMany(made.length)} ${W.limit(WHAT_IF_MAX_SCENARIOS)}`
					: W.addedMany(made.length);
		focusOn("status");
	}

	return {
		load,
		scenarios,
		draft,
		errors,
		status,
		focus,
		view,
		cuts: cutsState,
		/**
		 * Reads the snapshot (and says so when it can't). `search` is the page's query string: the changes a link from Ask Bob carries are
		 * read by core (strictly: whatever it can't read is left out) and put on the list, unless the list already has changes.
		 */
		async open(search = ""): Promise<void> {
			load.value = { kind: "loading" };
			try {
				const snapshot = await source.partnerSnapshot();
				const today = dateInZone(source.now(), snapshot.timeZone);
				const people = snapshot.people.map((p) => ({ id: p.id, name: p.name }));
				const next: Ready = {
					input: { forecast: { ...snapshot.ledger, today }, people },
					today,
					bills: whatIfBills(snapshot.ledger.recurring),
					people,
				};
				const fromLink = scenarios.value.length === 0 ? scenariosFromQuery(search, today) : [];
				batch(() => {
					load.value = { kind: "ready", ready: next };
					draft.value = blankDraft(draft.value.kind, today, next);
					if (fromLink.length > 0) {
						scenarios.value = fromLink;
						status.value = W.loadedFromLink(fromLink.length);
					}
				});
			} catch {
				load.value = { kind: "error" };
			}
		},
		/** Changes one field; its mistake goes away. */
		set<K extends keyof Draft>(key: K, value: Draft[K]): void {
			batch(() => {
				draft.value = { ...draft.value, [key]: value };
				errors.value = {};
			});
		},
		/** Picks what to try: a fresh form for it. */
		setKind(kind: FormKind): void {
			const r = ready();
			batch(() => {
				draft.value = blankDraft(kind, r?.today ?? "", r);
				errors.value = {};
			});
		},
		/** Adds the change the form holds, or says what is wrong on its field. */
		add(): void {
			const r = ready();
			if (r === undefined) return;
			if (scenarios.value.length >= WHAT_IF_MAX_SCENARIOS) {
				batch(() => {
					errors.value = { kind: W.limit(WHAT_IF_MAX_SCENARIOS) };
				});
				focusOn("kind");
				return;
			}
			counter += 1;
			const made = scenarioOf(draft.value, r, `change-${String(counter)}`);
			if ("errors" in made) {
				errors.value = made.errors;
				focusOn(firstFieldOf(made.errors));
				return;
			}
			const problem = whatIfProblem(made.scenario, r.today);
			if (problem !== undefined) {
				const field = fieldOf(draft.value.kind, problem);
				errors.value = only(field, problem);
				focusOn(field);
				return;
			}
			const next = [...scenarios.value, made.scenario];
			batch(() => {
				scenarios.value = next;
				errors.value = {};
				draft.value = blankDraft(draft.value.kind, r.today, r);
			});
			const label = view.value?.items.find((i) => i.id === made.scenario.id)?.label ?? "";
			status.value = W.added(label);
			focusOn("status");
		},
		/** Takes one change off the list. */
		remove(id: string): void {
			const label = view.value?.items.find((i) => i.id === id)?.label ?? "";
			batch(() => {
				scenarios.value = scenarios.value.filter((s) => s.id !== id);
				status.value = W.removed(label);
			});
			focusOn("status");
		},
		/** Puts one way to cut on the list (by its id from {@link CutsState}), as a change that can be removed like any other. */
		addCut(id: string): void {
			const state = cutsState.value;
			if (state.kind !== "ready") return;
			const cut = state.cuts.cuts.find((c) => c.id === id);
			if (cut !== undefined) addMany([cut.scenario]);
		},
		/** Puts the smallest set of cuts core chose on the list. */
		addChosenCuts(): void {
			const state = cutsState.value;
			if (state.kind !== "ready") return;
			addMany(state.cuts.chosen.map((c) => c.scenario));
		},
		/** Takes every change off the list. */
		clear(): void {
			batch(() => {
				scenarios.value = [];
				status.value = W.removedAll;
			});
			focusOn("status");
		},
	};
}

/** What the What if page is wired to. */
export type WhatIfController = ReturnType<typeof createWhatIfController>;
