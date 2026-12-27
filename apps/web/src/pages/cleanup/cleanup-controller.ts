/**
 * Everything the Merchant cleanup page does, as signals: loading the steps, the position (core's `wizardMove`), the step's form (a
 * place that exists or a new name, the bank words, "also apply to earlier entries"), Save and Skip and Back, and Bob's optional name
 * ideas. It reads and writes only through a {@link DataSource} and hands every rule to `@home-budget/core`: `cleanupWizardView`
 * words the step, `cleanupWizardPlan` says what Save writes (ONE alias, checked by the Aliases page's own rules on the table read
 * fresh). The write is the admin pressing Save, through `saveAlias` (and `previewAliasApply` first when the box is ticked), the
 * Aliases page's own routes; a model's name is a chip the admin may press and is never saved by itself. With "also apply to earlier
 * entries" ticked, Save asks first (MR-123): the count and a few of the changes are shown, and nothing is written until the admin
 * presses Yes or No.
 */

import { batch, signal } from "@preact/signals";
import {
	bobNameFor,
	cleanupWizardPlan,
	cleanupWizardView,
	wizardMove,
	WIZARD_START,
	wizardMerchantsAfter,
	type AliasSaveRequest,
	type CleanupWizardSnapshot,
	type TidyGroup,
	type WizardChoice,
	type WizardMove,
	type WizardState,
	type WizardView,
} from "@home-budget/core";
import type { AliasApplyPreview, AliasSaveBody, AliasSaveResult } from "@home-budget/core/wire";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { CLEANUP_WORDS as W } from "./cleanup-words.ts";

/** Where reading the wizard's steps stands. */
export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly snapshot: CleanupWizardSnapshot };

/** Whether a bank name goes to a new place or one that already exists. */
export type ChoiceKind = "new" | "existing";

/** What is typed and picked on the step. */
export interface StepForm {
	readonly kind: ChoiceKind;
	readonly name: string;
	readonly existingId: string;
	readonly match: string;
	readonly apply: boolean;
}

/** The message under each field of the step that has a mistake. */
export type FormErrors = Readonly<Partial<Record<"choice" | "name" | "match", string>>>;
type Field = "choice" | "name" | "match";

/** "Also apply to N earlier entries?": what the earlier entries would become, asked before anything is written. */
export interface Ask {
	readonly preview: AliasApplyPreview;
	/** The place's name as it will read. */
	readonly merchant: string;
	/** A new place (no envelope, no owner), not words added to one that exists. */
	readonly created: boolean;
	/** The bank words, as they will be saved. */
	readonly match: string;
	/** What Yes and No send: the write the question is about. */
	readonly request: AliasSaveRequest;
	readonly note: string | undefined;
	/** The alias picked, when the place already existed. */
	readonly placeId: string | undefined;
	/** The form as it was when asked, so a changed form is a new press. */
	readonly formKey: string;
}

/** A write that was sent and not answered: sent again as it was (same request id), it writes once. */
interface Pending {
	readonly formKey: string;
	readonly body: AliasSaveBody;
	readonly merchant: string;
	readonly note: string | undefined;
	readonly created: boolean;
	readonly placeId: string | undefined;
	/** What the notice says about the earlier entries. */
	readonly earlier: "alone" | "applied" | "none";
}

/** What the last press told the admin (announced as a status). */
export interface Notice {
	readonly kind: "working" | "saved" | "refused" | "gone" | "problem" | "info";
	readonly title: string;
	readonly lines: readonly string[];
}

/** Where asking Bob for name ideas stands. */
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

/** The state and actions behind the admin's Merchant cleanup wizard. */
export function createCleanupController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });
	const position = signal<WizardState>(WIZARD_START);
	const form = signal<StepForm>(BLANK);
	const errors = signal<FormErrors>({});
	const saving = signal(false);
	const ask = signal<Ask | undefined>(undefined);
	const notice = signal<Notice | undefined>(undefined);
	const bob = signal<BobState>({ kind: "idle" });
	const focusTarget = signal<FocusTarget>({ id: "", seq: 0 });
	/** The write that was sent and not answered (a lost connection), so the same press sent again writes once. */
	let pending: Pending | undefined;

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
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
			ask.value = undefined;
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
	/** Typing in a field takes its mistake off: the words said it was wrong, and now it is being fixed. */
	const clearError = (field: Field): void => {
		if (errors.value[field] === undefined) return;
		const next: { choice?: string; name?: string; match?: string } = {};
		for (const f of ["choice", "name", "match"] as const) {
			const text = errors.value[f];
			if (f !== field && text !== undefined) next[f] = text;
		}
		errors.value = next;
	};
	const setName = (name: string): void => {
		form.value = { ...form.value, name };
		clearError("name");
	};
	const setExisting = (existingId: string): void => {
		form.value = { ...form.value, existingId };
		clearError("choice");
	};
	const setMatch = (match: string): void => {
		form.value = { ...form.value, match };
		clearError("match");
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

	/** The places to pick from follow what was just saved, with no second read: a new place joins, a gone one leaves. */
	const updatePlaces = (change: Parameters<typeof wizardMerchantsAfter>[1]): void => {
		const snap = snapshot();
		if (snap === undefined) return;
		load.value = {
			kind: "ready",
			snapshot: { ...snap, merchants: wizardMerchantsAfter(snap.merchants, change) },
		};
	};

	/** Which press this is: the step and everything typed or picked on it. */
	const formKeyOf = (groupId: string): string =>
		JSON.stringify([
			groupId,
			form.value.kind,
			form.value.kind === "new" ? form.value.name : form.value.existingId,
			form.value.match,
			form.value.apply,
		]);

	/** One press: nothing else runs while it is on its way; a lost connection keeps the write for a retry, an answer ends it. */
	const guarded = async (first: Notice, work: () => Promise<void>): Promise<void> => {
		if (saving.value) return;
		batch(() => {
			saving.value = true;
			errors.value = {};
			notice.value = first;
		});
		try {
			await work();
		} catch (error) {
			// A lost connection keeps the request id, so the same press sent again writes once; an answer from the server ends the press.
			if (error instanceof DataSourceError && error.status !== undefined) pending = undefined;
			batch(() => {
				notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			});
			moveFocus("status");
		} finally {
			saving.value = false;
		}
	};

	/** What the server said to a write: on to the next step, or the words to fix. */
	const finish = (result: AliasSaveResult, sent: Pending): void => {
		if (result.kind === "saved") {
			const earlier =
				sent.earlier === "alone"
					? W.savedAlone
					: sent.earlier === "none"
						? W.nothingEarlier
						: (result.applied?.words ?? W.nothingEarlier);
			batch(() => {
				ask.value = undefined;
				notice.value = {
					kind: result.applied !== undefined && result.applied.skipped > 0 ? "info" : "saved",
					title: W.saved(sent.merchant),
					lines: [...(sent.note === undefined ? [] : [sent.note]), earlier],
				};
			});
			if (sent.created) updatePlaces({ add: { aliasId: result.id, name: sent.merchant } });
			const snap = snapshot();
			if (snap !== undefined) {
				openStep(snap, wizardMove(snap, position.value, { kind: "saved", as: sent.merchant }));
			}
			moveFocus("heading");
		} else if (result.kind === "refused") {
			ask.value = undefined;
			const field = result.first === "match" ? "match" : result.first === "merchant" ? "name" : "choice";
			showErrors({ [field]: result.errors[result.first] ?? W.refusedBody }, field);
			batch(() => {
				notice.value = { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] };
			});
		} else {
			ask.value = undefined;
			batch(() => {
				notice.value = { kind: "gone", title: W.goneTitle, lines: [result.message] };
			});
			if (sent.placeId !== undefined) updatePlaces({ remove: sent.placeId });
			moveFocus("status");
		}
	};

	/** Sends a write; kept as pending until the server answers, so a lost answer is retried as the same press. */
	const send = async (write: Pending): Promise<void> => {
		pending = write;
		const result = await source.saveAlias(write.body);
		pending = undefined;
		finish(result, write);
	};

	/**
	 * Save and next: ONE alias write, then on to the next step. With "also apply" ticked and something to change, the question
	 * comes first ({@link answer} writes). A press whose write was sent and never answered is sent again as it was.
	 */
	const save = async (): Promise<void> => {
		const group = view()?.group;
		if (group === undefined || view()?.status === "saved" || ask.value !== undefined) return;
		const formKey = formKeyOf(group.id);
		if (pending !== undefined && pending.formKey === formKey) {
			const again = pending;
			await guarded({ kind: "working", title: W.working, lines: [] }, () => send(again));
			return;
		}
		await guarded({ kind: "working", title: W.working, lines: [] }, async () => {
			// The table as it is now, so a name another press just made is seen.
			const table = await source.aliasesSnapshot();
			const plan = cleanupWizardPlan(table, { match: form.value.match }, choiceOf());
			if (!plan.ok) {
				showErrors({ [plan.field]: plan.reason }, plan.field);
				return;
			}
			const placeId = form.value.kind === "existing" ? form.value.existingId : undefined;
			const base = { formKey, request: plan.request, note: plan.note, placeId } as const;
			if (!form.value.apply) {
				await send(write(base, plan.merchant, plan.created, undefined, "alone"));
				return;
			}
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
			if (preview.count === 0) {
				await send(write(base, plan.merchant, plan.created, undefined, "none"));
				return;
			}
			// Something would change: the admin is asked, and nothing is written yet.
			batch(() => {
				ask.value = {
					...base,
					preview,
					merchant: plan.merchant,
					created: plan.created,
					match: plan.request.match,
				};
				notice.value = undefined;
			});
			moveFocus("ask");
		});
	};

	/** Yes (`apply`) or No ("save only the place") to the question: the write, with the apply the question named, or without. */
	const answer = async (apply: boolean): Promise<void> => {
		const asked = ask.value;
		if (asked === undefined) return;
		await guarded({ kind: "working", title: W.working, lines: [] }, async () => {
			const withApply = apply ? { asOf: asked.preview.asOf, count: asked.preview.count } : undefined;
			// Pressed again after a lost answer: the same write, the same request id.
			const again =
				pending !== undefined &&
				pending.formKey === asked.formKey &&
				(pending.body.apply !== undefined) === apply
					? pending
					: undefined;
			await send(
				again ?? write(asked, asked.merchant, asked.created, withApply, apply ? "applied" : "alone"),
			);
		});
	};

	/** The write for a step: the Aliases page's save request, the press's own id and, for Yes, the apply the question named. */
	const write = (
		from: Pick<Ask, "formKey" | "request" | "note" | "placeId">,
		merchant: string,
		created: boolean,
		apply: { readonly asOf: string; readonly count: number } | undefined,
		earlier: Pending["earlier"],
	): Pending => ({
		formKey: from.formKey,
		body: { ...from.request, requestId: makeRequestId(), ...(apply === undefined ? {} : { apply }) },
		merchant,
		note: from.note,
		created,
		placeId: from.placeId,
		earlier,
	});

	const confirmApply = (): Promise<void> => answer(true);
	const saveAlone = (): Promise<void> => answer(false);

	/** Back from the question to the form, as it was typed. */
	const cancelAsk = (): void => {
		if (saving.value || ask.value === undefined) return;
		ask.value = undefined;
		moveFocus("save");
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
		ask,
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
		confirmApply,
		saveAlone,
		cancelAsk,
		askBob,
		bobName,
		places,
		useBob,
	};
}

/** What the Merchant cleanup page is wired to. */
export type CleanupController = ReturnType<typeof createCleanupController>;
