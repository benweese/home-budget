/**
 * Everything the Merchant cleanup page does, as signals: loading the steps, the position (core's `wizardMove`), the step's form (a
 * place that exists or a new name, the bank words, "also apply to earlier entries"), Save and Skip and Back, and Bob's optional name
 * ideas. It reads and writes only through a {@link DataSource} and hands every rule to `@home-budget/core`: `cleanupWizardView`
 * words the step, `cleanupWizardPlan` says what Save writes (ONE alias, checked by the Aliases page's own rules on the table read
 * fresh). The write is the admin pressing Save, through `saveAlias` (and `previewAliasApply` first when the box is ticked), the
 * Aliases page's own routes; a model's name is a chip the admin may press and is never saved by itself.
 */

import { batch, signal } from "@preact/signals";
import {
	bobNameFor,
	cleanupWizardPlan,
	cleanupWizardView,
	wizardMove,
	WIZARD_START,
	type CleanupWizardSnapshot,
	type TidyGroup,
	type WizardChoice,
	type WizardMove,
	type WizardState,
	type WizardView,
} from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { CLEANUP_WORDS as W } from "./cleanup-words.ts";

export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly snapshot: CleanupWizardSnapshot };

export type ChoiceKind = "new" | "existing";

/** What is typed and picked on the step. */
export interface StepForm {
	readonly kind: ChoiceKind;
	readonly name: string;
	readonly existingId: string;
	readonly match: string;
	readonly apply: boolean;
}

export type FormErrors = Readonly<Partial<Record<"choice" | "name" | "match", string>>>;

/** What the last press told the admin (announced as a status). */
export interface Notice {
	readonly kind: "working" | "saved" | "refused" | "gone" | "problem" | "info";
	readonly title: string;
	readonly lines: readonly string[];
}

export type BobState =
	| { readonly kind: "idle" }
	| { readonly kind: "running" }
	| { readonly kind: "ready"; readonly proposals: readonly TidyGroup[] }
	| { readonly kind: "problem"; readonly text: string };

/**
 * Where focus goes next: `heading` (the step's or the end's heading), `status`, `field:name|existing|match|choice`, `bob`,
 * `empty`. `seq` counts up so focus moves even to the same place.
 */
export interface FocusTarget {
	readonly id: string;
	readonly seq: number;
}

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

const BLANK: StepForm = { kind: "new", name: "", existingId: "", match: "", apply: false };

export function createCleanupController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });
	const position = signal<WizardState>(WIZARD_START);
	const form = signal<StepForm>(BLANK);
	const errors = signal<FormErrors>({});
	const saving = signal(false);
	const notice = signal<Notice | undefined>(undefined);
	const bob = signal<BobState>({ kind: "idle" });
	const focusTarget = signal<FocusTarget>({ id: "", seq: 0 });
	/** Request ids of writes that were sent, so a press sent again writes once. */
	const requestIds = new Map<string, string>();

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};
	const requestIdFor = (key: string): string => {
		const known = requestIds.get(key);
		if (known !== undefined) return known;
		const made = makeRequestId();
		requestIds.set(key, made);
		return made;
	};
	const snapshot = (): CleanupWizardSnapshot | undefined =>
		load.value.kind === "ready" ? load.value.snapshot : undefined;
	const view = (): WizardView | undefined => {
		const snap = snapshot();
		return snap === undefined ? undefined : cleanupWizardView(snap, position.value);
	};

	/** A new step starts with its own bank words and nothing picked; "also apply" is the admin's standing choice. */
	const openStep = (snap: CleanupWizardSnapshot, state: WizardState): void => {
		const group = snap.groups.at(Math.min(Math.max(state.at, 0), snap.groups.length));
		batch(() => {
			position.value = state;
			form.value = { ...BLANK, apply: form.value.apply, match: group?.match ?? "" };
			errors.value = {};
		});
	};

	const start = async (): Promise<void> => {
		batch(() => {
			load.value = { kind: "loading" };
			notice.value = undefined;
		});
		try {
			const snap = await source.cleanupWizard();
			batch(() => {
				load.value = { kind: "ready", snapshot: snap };
			});
			openStep(snap, WIZARD_START);
			moveFocus(snap.groups.length === 0 ? "empty" : "heading");
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, W.unreadable) };
		}
	};

	const go = (move: WizardMove): void => {
		const snap = snapshot();
		if (snap === undefined || saving.value) return;
		const next = wizardMove(snap, position.value, move);
		batch(() => {
			notice.value = undefined;
		});
		openStep(snap, next);
		moveFocus("heading");
	};

	const back = (): void => {
		go({ kind: "back" });
	};
	const skip = (): void => {
		go({ kind: "skip" });
	};
	const next = (): void => {
		go({ kind: "next" });
	};
	const review = (): void => {
		go({ kind: "review" });
	};

	const setKind = (kind: ChoiceKind): void => {
		form.value = { ...form.value, kind };
		errors.value = {};
	};
	const setName = (name: string): void => {
		form.value = { ...form.value, name };
	};
	const setExisting = (existingId: string): void => {
		form.value = { ...form.value, existingId };
	};
	const setMatch = (match: string): void => {
		form.value = { ...form.value, match };
	};
	const setApply = (apply: boolean): void => {
		form.value = { ...form.value, apply };
	};

	const choiceOf = (): WizardChoice =>
		form.value.kind === "existing"
			? { kind: "existing", aliasId: form.value.existingId }
			: { kind: "new", name: form.value.name };

	const showErrors = (next: FormErrors, field: "choice" | "name" | "match"): void => {
		batch(() => {
			errors.value = next;
			notice.value = undefined;
		});
		moveFocus(`field:${field === "choice" ? "existing" : field}`);
	};

	/** The merchants list is read again after a save, so a place just made can be picked on the next step. */
	const refreshPlaces = async (): Promise<void> => {
		try {
			const fresh = await source.cleanupWizard();
			const snap = snapshot();
			if (snap === undefined) return;
			load.value = { kind: "ready", snapshot: { ...snap, merchants: fresh.merchants } };
		} catch {
			// The places stay as they were; the next save checks everything again anyway.
		}
	};

	/** Save and next: ONE alias write, then on to the next step. */
	const save = async (): Promise<void> => {
		const snap = snapshot();
		const current = view();
		const group = current?.group;
		if (snap === undefined || group === undefined || saving.value) return;
		batch(() => {
			saving.value = true;
			errors.value = {};
			notice.value = { kind: "working", title: W.working, lines: [] };
		});
		try {
			// The table as it is now, so a name another press just made is seen.
			const table = await source.aliasesSnapshot();
			const plan = cleanupWizardPlan(table, { match: form.value.match }, choiceOf());
			if (!plan.ok) {
				showErrors({ [plan.field]: plan.reason }, plan.field);
				return;
			}
			let apply: { readonly asOf: string; readonly count: number } | undefined;
			if (form.value.apply) {
				const preview = await source.previewAliasApply({ ...plan.request });
				if (preview.kind === "refused") {
					showErrors({ match: preview.errors.match ?? preview.errors.merchant ?? W.refusedBody }, "match");
					return;
				}
				if (preview.kind === "gone") {
					batch(() => {
						notice.value = { kind: "gone", title: W.goneTitle, lines: [preview.message] };
					});
					moveFocus("status");
					return;
				}
				if (preview.count > 0) apply = { asOf: preview.asOf, count: preview.count };
			}
			const key = `save|${JSON.stringify(plan.request)}|${apply === undefined ? "alone" : `${apply.asOf}|${String(apply.count)}`}`;
			// Only the press being retried keeps its id: a changed form is a new press.
			for (const known of [...requestIds.keys()]) if (known !== key) requestIds.delete(known);
			const requestId = requestIdFor(key);
			const result = await source.saveAlias({
				...plan.request,
				requestId,
				...(apply === undefined ? {} : { apply }),
			});
			requestIds.delete(key);
			if (result.kind === "saved") {
				const lines = [
					...(plan.note === undefined ? [] : [plan.note]),
					form.value.apply ? (result.applied?.words ?? W.nothingEarlier) : W.savedAlone,
				];
				batch(() => {
					notice.value = {
						kind: result.applied !== undefined && result.applied.skipped > 0 ? "info" : "saved",
						title: W.saved(plan.merchant),
						lines,
					};
				});
				await refreshPlaces();
				const after = wizardMove(snap, position.value, { kind: "saved", as: plan.merchant });
				openStep(snap, after);
				moveFocus("heading");
			} else if (result.kind === "refused") {
				const field = result.first === "match" ? "match" : result.first === "merchant" ? "name" : "choice";
				showErrors({ [field]: result.errors[result.first] ?? W.refusedBody }, field);
				batch(() => {
					notice.value = { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] };
				});
			} else {
				batch(() => {
					notice.value = { kind: "gone", title: W.goneTitle, lines: [result.message] };
				});
				await refreshPlaces();
				moveFocus("status");
			}
		} catch (error) {
			// A lost connection keeps the request id, so the same press sent again writes once; an answer from the server ends the press.
			if (error instanceof DataSourceError && error.status !== undefined) requestIds.clear();
			batch(() => {
				notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			});
			moveFocus("status");
		} finally {
			saving.value = false;
		}
	};

	/** Asks Bob for name ideas (one batch). Only proposes: a chip on a step, never a save. */
	const askBob = async (): Promise<void> => {
		if (bob.value.kind === "running") return;
		bob.value = { kind: "running" };
		moveFocus("bob");
		try {
			const answer = await source.proposeAliasCleanup({});
			if (answer.kind === "proposal") {
				bob.value = { kind: "ready", proposals: answer.groups };
			} else {
				bob.value = { kind: "problem", text: answer.text };
			}
		} catch (error) {
			bob.value = { kind: "problem", text: messageOf(error, W.unreachable) };
		}
		moveFocus("bob");
	};

	/** Bob's name for the step being shown, when there is one. */
	const bobName = (): string | undefined => {
		const group = view()?.group;
		const state = bob.value;
		return group === undefined || state.kind !== "ready" ? undefined : bobNameFor(group, state.proposals);
	};

	/** The places to pick from, as a select's options. */
	const places = (): readonly { readonly value: string; readonly label: string }[] =>
		(snapshot()?.merchants ?? []).map((m) => ({ value: m.aliasId, label: m.name }));

	/** The chip: puts Bob's name in the name field as a new place. The admin still presses Save. */
	const useBob = (name: string): void => {
		form.value = { ...form.value, kind: "new", name };
		errors.value = {};
		moveFocus("field:name");
	};

	return {
		load,
		position,
		form,
		errors,
		saving,
		notice,
		bob,
		focusTarget,
		view,
		start,
		back,
		skip,
		next,
		review,
		setKind,
		setName,
		setExisting,
		setMatch,
		setApply,
		save,
		askBob,
		bobName,
		places,
		useBob,
	};
}

export type CleanupController = ReturnType<typeof createCleanupController>;
