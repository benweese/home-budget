/**
 * Everything the College page does, as signals: loading, the add / change form for a kid, removing one after a question, and the
 * assumptions form. It reads and writes only through a {@link DataSource} (`college` and its four writes) and hands every rule to
 * `@home-budget/core`: `collegePage` works the figures, `collegeKidCheck` and `collegeAssumptionsCheck` read the forms. Nothing here
 * adds up money. The components only show these signals, so this is also what the tests drive.
 */

import { batch, computed, signal } from "@preact/signals";
import { collegePage, type CollegePage } from "@home-budget/core";
import type { CollegeAssumptionsResult, CollegeKidResult, CollegeResponse } from "@home-budget/core/wire";
import { ERROR_SUMMARY_FROM } from "../../components/list-kit.ts";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import {
	ASSUMPTION_FIELD_OF,
	assumptionsFormOf,
	assumptionsFormRead,
	balanceDayFor,
	blankKidForm,
	KID_FIELD_OF,
	kidFormOf,
	kidFormRead,
	type CollegeAssumptionsFormErrors,
	type CollegeAssumptionsFormInput,
	type CollegeKidFormErrors,
	type CollegeKidFormInput,
} from "./college-form.ts";
import { COLLEGE_WORDS as W } from "./college-words.ts";

/** Where reading the College page stands. */
export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly response: CollegeResponse };

/** The open form that adds or changes a kid. */
export interface KidForm {
	readonly mode:
		{ readonly kind: "new" } | { readonly kind: "edit"; readonly id: string; readonly name: string };
	readonly input: CollegeKidFormInput;
	readonly errors: CollegeKidFormErrors;
	/** What the form opened with, and whether the balance's day has been typed by hand since. */
	readonly opened: CollegeKidFormInput;
	readonly dateTyped: boolean;
}

/** A new kid form, or one filled from a kid, before anything is typed. */
export const kidFormOpened = (mode: KidForm["mode"], input: CollegeKidFormInput): KidForm => ({
	mode,
	input,
	errors: {},
	opened: input,
	dateTyped: false,
});

/** The open form for the figures the projections assume. */
export interface AssumptionsForm {
	readonly input: CollegeAssumptionsFormInput;
	readonly errors: CollegeAssumptionsFormErrors;
}

/** What the last press told the person, in words (announced as a status). */
export interface Notice {
	readonly kind: "working" | "saved" | "refused" | "gone" | "stale" | "problem";
	readonly title: string;
	readonly lines: readonly string[];
}

/** Where focus goes next; `seq` counts up so the page moves focus again to the same place. */
export interface FocusTarget {
	readonly id: string;
	readonly seq: number;
}

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/** A new write's answer that isn't "saved", as a notice. */
const noticeFrom = (result: {
	readonly result: "refused" | "stale" | "gone";
	readonly message: string;
}): Notice => ({
	kind: result.result,
	title: result.message,
	lines: [],
});

/** The state and actions behind the College page. */
export function createCollegeController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });
	const kidForm = signal<KidForm | undefined>(undefined);
	const assumptionsForm = signal<AssumptionsForm | undefined>(undefined);
	const saving = signal(false);
	const removing = signal<string | undefined>(undefined);
	const confirmingRemove = signal<string | undefined>(undefined);
	const notice = signal<Notice | undefined>(undefined);
	const focusTarget = signal<FocusTarget>({ id: "status", seq: 0 });
	const staleList = signal(false);
	/** One id for one press: kept until the server answers, so a retry writes once. An edit to the form starts a new one. */
	let kidRequest: string | undefined;
	let assumptionsRequest: string | undefined;
	const removeRequests = new Map<string, string>();

	const responseOf = (): CollegeResponse | undefined => {
		const state = load.value;
		return state.kind === "ready" ? state.response : undefined;
	};

	/** Core's page for what was read. */
	const page = computed<CollegePage | undefined>(() => {
		const response = responseOf();
		return response === undefined
			? undefined
			: collegePage(response.snapshot, response.canEdit ? "admin" : "member");
	});

	/** Only the admin changes anything: a member (or an unread page) can't open, save or remove, whatever calls these. */
	const mayEdit = (): boolean => responseOf()?.canEdit === true;

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			const response = await source.college();
			batch(() => {
				load.value = { kind: "ready", response };
				staleList.value = false;
			});
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, W.unreadable) };
		}
	};

	/** Reads again without hiding the page. A failure keeps what is on screen and says so. */
	const refresh = async (): Promise<void> => {
		try {
			const response = await source.college();
			batch(() => {
				load.value = { kind: "ready", response };
				staleList.value = false;
			});
		} catch {
			staleList.value = true;
		}
	};

	const closeForms = (): void => {
		kidRequest = undefined;
		assumptionsRequest = undefined;
		kidForm.value = undefined;
		assumptionsForm.value = undefined;
	};

	/** Opens one form, closing whatever else was open or asked. */
	const open = (show: () => void, heading: string): void => {
		batch(() => {
			closeForms();
			notice.value = undefined;
			confirmingRemove.value = undefined;
			show();
		});
		moveFocus(heading);
	};

	/** To the only mistake's field; from two on, to the summary that lists them. */
	const focusMistake = (errors: object, first: string): void => {
		moveFocus(Object.keys(errors).length >= ERROR_SUMMARY_FROM ? "summary" : `field:${first}`);
	};

	const openAdd = (): void => {
		const response = responseOf();
		if (response === undefined || !mayEdit()) return;
		open(() => {
			kidForm.value = kidFormOpened({ kind: "new" }, blankKidForm(response.snapshot.today));
		}, "form-heading");
	};

	const openEdit = (id: string): void => {
		const kid = responseOf()?.snapshot.kids.find((k) => k.id === id);
		if (kid === undefined || !mayEdit()) return;
		open(() => {
			kidForm.value = kidFormOpened(
				{ kind: "edit", id, name: kid.name },
				kidFormOf(kid, responseOf()?.meta[id]?.last4 ?? ""),
			);
		}, "form-heading");
	};

	const openAssumptions = (): void => {
		const response = responseOf();
		if (response === undefined || !mayEdit()) return;
		open(() => {
			assumptionsForm.value = { input: assumptionsFormOf(response.snapshot.assumptions), errors: {} };
		}, "form-heading");
	};

	const cancel = (): void => {
		const mode = kidForm.value?.mode;
		const back =
			assumptionsForm.value === undefined
				? mode?.kind === "edit"
					? `edit:${mode.id}`
					: "add"
				: "assumptions";
		closeForms();
		moveFocus(back);
	};

	/** One field changed: its own mistake goes. A changed balance brings its day to today, unless that was typed by hand. */
	const setKidField = (field: keyof CollegeKidFormInput, value: string): void => {
		const current = kidForm.value;
		const today = responseOf()?.snapshot.today;
		if (current === undefined || today === undefined) return;
		kidRequest = undefined;
		const dateTyped = current.dateTyped || field === "balanceAsOf";
		const gone: string[] = [KID_FIELD_OF[field]];
		let input: CollegeKidFormInput = { ...current.input, [field]: value };
		if (field === "balanceText" && !dateTyped) {
			const balanceAsOf = balanceDayFor(current.opened, value, today);
			if (balanceAsOf !== input.balanceAsOf) gone.push("balanceAsOf");
			input = { ...input, balanceAsOf };
		}
		kidForm.value = {
			...current,
			input,
			dateTyped,
			errors: Object.fromEntries(Object.entries(current.errors).filter(([name]) => !gone.includes(name))),
		};
	};

	const setAssumptionField = (field: keyof CollegeAssumptionsFormInput, value: string): void => {
		const current = assumptionsForm.value;
		if (current === undefined) return;
		assumptionsRequest = undefined;
		const gone: string = ASSUMPTION_FIELD_OF[field];
		assumptionsForm.value = {
			input: { ...current.input, [field]: value },
			errors: Object.fromEntries(Object.entries(current.errors).filter(([name]) => name !== gone)),
		};
	};

	/** Says what a write came to, then reads the page again (a saved write, or a page that was old). */
	const finish = async (shown: Notice): Promise<void> => {
		batch(() => {
			closeForms();
			confirmingRemove.value = undefined;
			notice.value = shown;
		});
		await refresh();
		moveFocus("status");
	};

	const failed = (error: unknown, retry: string): void => {
		notice.value = { kind: "problem", title: messageOf(error, W.saveFailed), lines: [retry] };
		moveFocus("status");
	};

	const saveKid = async (): Promise<void> => {
		const current = kidForm.value;
		const response = responseOf();
		if (current === undefined || response === undefined || saving.value || !mayEdit()) return;
		const read = kidFormRead(current.input, response.snapshot.today);
		if (!read.ok) {
			kidForm.value = { ...current, errors: read.errors };
			focusMistake(read.errors, read.first);
			return;
		}
		const { mode } = current;
		const basis = mode.kind === "edit" ? response.meta[mode.id]?.basis : "";
		if (basis === undefined) {
			// Read again since the form opened, and the kid was not on the list: never post an empty basis.
			await finish({ kind: "gone", title: W.basisMissing, lines: [] });
			return;
		}
		kidRequest ??= makeRequestId();
		saving.value = true;
		notice.value = { kind: "working", title: W.saving, lines: [] };
		try {
			const result: CollegeKidResult =
				mode.kind === "edit"
					? await source.editCollegeKid(mode.id, { requestId: kidRequest, basis, kid: read.kid })
					: await source.addCollegeKid({ requestId: kidRequest, kid: read.kid });
			kidRequest = undefined;
			if (result.result === "saved") await finish({ kind: "saved", title: result.message, lines: [] });
			else if (result.result === "refused") {
				batch(() => {
					kidForm.value = { ...current, errors: result.errors };
					notice.value = result.first === null ? noticeFrom(result) : undefined;
				});
				if (result.first === null) moveFocus("status");
				else focusMistake(result.errors, result.first);
			} else await finish(noticeFrom(result));
		} catch (error) {
			failed(error, W.retryHint);
		} finally {
			saving.value = false;
		}
	};

	const saveAssumptions = async (): Promise<void> => {
		const current = assumptionsForm.value;
		const response = responseOf();
		if (current === undefined || response === undefined || saving.value || !mayEdit()) return;
		const read = assumptionsFormRead(current.input);
		if (!read.ok) {
			assumptionsForm.value = { ...current, errors: read.errors };
			focusMistake(read.errors, read.first);
			return;
		}
		assumptionsRequest ??= makeRequestId();
		saving.value = true;
		notice.value = { kind: "working", title: W.saving, lines: [] };
		try {
			const result: CollegeAssumptionsResult = await source.saveCollegeAssumptions({
				requestId: assumptionsRequest,
				basis: response.assumptionsBasis,
				assumptions: read.assumptions,
			});
			assumptionsRequest = undefined;
			if (result.result === "saved") await finish({ kind: "saved", title: result.message, lines: [] });
			else if (result.result === "refused") {
				batch(() => {
					assumptionsForm.value = { ...current, errors: result.errors };
					notice.value = undefined;
				});
				focusMistake(result.errors, result.first);
			} else await finish(noticeFrom(result));
		} catch (error) {
			failed(error, W.retryHint);
		} finally {
			saving.value = false;
		}
	};

	const askRemove = (id: string): void => {
		if (!mayEdit()) return;
		batch(() => {
			closeForms();
			notice.value = undefined;
			confirmingRemove.value = id;
		});
		moveFocus(`keep:${id}`);
	};

	const cancelRemove = (id: string): void => {
		confirmingRemove.value = undefined;
		moveFocus(`remove:${id}`);
	};

	const remove = async (id: string): Promise<void> => {
		if (removing.value !== undefined || !mayEdit()) return;
		const response = responseOf();
		const basis = response?.meta[id]?.basis;
		const name = response?.snapshot.kids.find((k) => k.id === id)?.name;
		if (basis === undefined || name === undefined) {
			await finish({ kind: "gone", title: W.basisMissing, lines: [] });
			return;
		}
		const requestId = removeRequests.get(id) ?? makeRequestId();
		removeRequests.set(id, requestId);
		removing.value = id;
		notice.value = { kind: "working", title: W.removing, lines: [] };
		try {
			const result = await source.removeCollegeKid(id, { requestId, basis });
			removeRequests.delete(id);
			await finish(
				result.result === "saved" ? { kind: "saved", title: W.removed(name), lines: [] } : noticeFrom(result),
			);
		} catch (error) {
			failed(error, W.retryRemoveHint);
		} finally {
			removing.value = undefined;
		}
	};

	return {
		load,
		page,
		kidForm,
		assumptionsForm,
		saving,
		removing,
		confirmingRemove,
		notice,
		focusTarget,
		staleList,
		start,
		refresh,
		openAdd,
		openEdit,
		openAssumptions,
		cancel,
		setKidField,
		setAssumptionField,
		saveKid,
		saveAssumptions,
		askRemove,
		cancelRemove,
		remove,
		goToField: (field: string): void => {
			moveFocus(`field:${field}`);
		},
	};
}

/** What the College page is wired to. */
export type CollegeController = ReturnType<typeof createCollegeController>;
