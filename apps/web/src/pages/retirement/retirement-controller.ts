/**
 * Everything the Retirement page does, as signals: loading, the sliders, one form open at a time, saving, and removing an account after
 * a confirm step. It reads and writes only through a {@link DataSource} and hands every figure to core's `retirementPage`, which runs
 * again as a slider moves (nothing is sent). The components only show these signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import {
	RETIREMENT_DEFAULT_AGE,
	retirementPage,
	type RetirementAccountKind,
	type RetirementField,
	type RetirementPage,
} from "@home-budget/core";
import type { RetirementResponse, RetirementWriteResult } from "@home-budget/core/wire";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import {
	accountFormOf,
	assumptionsFormOf,
	estimateFormOf,
	profileFormOf,
	readAccount,
	readAssumptions,
	readBalance,
	readEstimate,
	readProfile,
	type AccountForm,
	type AssumptionsForm,
	type BalanceForm,
	type EstimateForm,
	type ProfileForm,
	type Read,
} from "./retirement-form.ts";
import { RETIREMENT_WORDS as W } from "./retirement-words.ts";

/** Where reading the Retirement page stands. */
export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly response: RetirementResponse };

type Errors = Readonly<Partial<Record<RetirementField, string>>>;

/** The one form that is open, with what was typed. `opener` is where focus goes back to. */
export type OpenForm = { readonly errors: Errors; readonly opener: string } & (
	| { readonly kind: "profile"; readonly personId: string; readonly input: ProfileForm }
	| {
			readonly kind: "account";
			readonly personId: string;
			/** The account being changed; a new one has none. */
			readonly accountId?: string;
			readonly input: AccountForm;
	  }
	| { readonly kind: "balance"; readonly accountId: string; readonly input: BalanceForm }
	| { readonly kind: "estimate"; readonly personId: string; readonly input: EstimateForm }
	| { readonly kind: "assumptions"; readonly input: AssumptionsForm }
);

/** What the last press came to, announced on the page. */
export interface Notice {
	readonly kind: "working" | "saved" | "refused" | "gone" | "stale" | "problem";
	readonly title: string;
	readonly lines: readonly string[];
}

/** Where the Retirement page should put focus next. */
export interface FocusTarget {
	readonly id: string;
	readonly seq: number;
}

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/** The state and actions behind the Retirement page. */
export function createRetirementController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });
	const form = signal<OpenForm | undefined>(undefined);
	const saving = signal(false);
	const notice = signal<Notice | undefined>(undefined);
	const confirmingRemove = signal<string | undefined>(undefined);
	const removing = signal<string | undefined>(undefined);
	/** Where each person's slider is; none means their saved target. */
	const ages = signal<Readonly<Record<string, number>>>({});
	const staleList = signal(false);
	const focusTarget = signal<FocusTarget>({ id: "status", seq: 0 });
	/** One press keeps its request id until the server answers, so a retry writes once. */
	let formRequest: string | undefined;
	const removeRequests = new Map<string, string>();
	const targetRequests = new Map<string, string>();

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};
	const responseOf = (): RetirementResponse | undefined =>
		load.value.kind === "ready" ? load.value.response : undefined;
	const mayEdit = (): boolean => responseOf()?.canEdit === true;

	let memo:
		| {
				readonly response: RetirementResponse;
				readonly ages: Readonly<Record<string, number>>;
				readonly page: RetirementPage;
		  }
		| undefined;
	const page = (): RetirementPage | undefined => {
		const response = responseOf();
		if (response === undefined) return undefined;
		const at = ages.value;
		if (memo?.response === response && memo.ages === at) return memo.page;
		const built = retirementPage(response.snapshot, response.canEdit ? "admin" : "member", at);
		memo = { response, ages: at, page: built };
		return built;
	};

	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			const response = await source.retirement();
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
			const response = await source.retirement();
			batch(() => {
				load.value = { kind: "ready", response };
				staleList.value = false;
			});
		} catch {
			staleList.value = true;
		}
	};

	const open = (next: OpenForm): void => {
		formRequest = undefined;
		batch(() => {
			notice.value = undefined;
			confirmingRemove.value = undefined;
			form.value = next;
		});
		moveFocus("form-heading");
	};

	const closeForm = (): void => {
		formRequest = undefined;
		form.value = undefined;
	};

	const todayOf = () => responseOf()?.snapshot.today;

	const openProfile = (personId: string): void => {
		if (!mayEdit()) return;
		const person = responseOf()?.snapshot.people.find((p) => p.id === personId);
		if (person === undefined) return;
		open({
			kind: "profile",
			personId,
			input: profileFormOf(person.birthMonth),
			errors: {},
			opener: `profile:${personId}`,
		});
	};

	const openAccountNew = (personId: string): void => {
		const today = todayOf();
		if (!mayEdit() || today === undefined) return;
		open({
			kind: "account",
			personId,
			input: accountFormOf(undefined, today),
			errors: {},
			opener: `add:${personId}`,
		});
	};

	const accountOf = (id: string) => responseOf()?.snapshot.accounts.find((a) => a.id === id);

	const openAccountEdit = (accountId: string): void => {
		const account = accountOf(accountId);
		const today = todayOf();
		if (!mayEdit() || account === undefined || today === undefined) return;
		open({
			kind: "account",
			personId: account.personId,
			accountId,
			input: accountFormOf(account, today),
			errors: {},
			opener: `edit:${accountId}`,
		});
	};

	const openBalance = (accountId: string): void => {
		const today = todayOf();
		if (!mayEdit() || today === undefined || accountOf(accountId) === undefined) return;
		open({
			kind: "balance",
			accountId,
			input: { balance: "", asOf: today },
			errors: {},
			opener: `balance:${accountId}`,
		});
	};

	const openEstimate = (personId: string): void => {
		const response = responseOf();
		if (!mayEdit() || response === undefined) return;
		const estimate = response.snapshot.estimates.find((e) => e.personId === personId);
		open({
			kind: "estimate",
			personId,
			input: estimateFormOf(estimate, Number(response.snapshot.today.slice(0, 4))),
			errors: {},
			opener: `estimate:${personId}`,
		});
	};

	const openAssumptions = (): void => {
		const response = responseOf();
		if (!mayEdit() || response === undefined) return;
		open({
			kind: "assumptions",
			input: assumptionsFormOf(response.snapshot.assumptions),
			errors: {},
			opener: "assumptions",
		});
	};

	const cancel = (): void => {
		const was = form.value?.opener;
		closeForm();
		if (was !== undefined) moveFocus(was);
	};

	/** One typed field changed: its own mistake goes, and the next Save is a new write. */
	const setField = (name: string, value: string): void => {
		const current = form.value;
		if (current === undefined) return;
		formRequest = undefined;
		const field = name === "month" || name === "year" ? "birthMonth" : name;
		const errors = Object.fromEntries(Object.entries(current.errors).filter(([other]) => other !== field));
		switch (current.kind) {
			case "profile":
				form.value = { ...current, errors, input: { ...current.input, [name]: value } };
				return;
			case "account":
				form.value = { ...current, errors, input: { ...current.input, [name]: value } };
				return;
			case "balance":
				form.value = { ...current, errors, input: { ...current.input, [name]: value } };
				return;
			case "estimate":
				form.value = { ...current, errors, input: { ...current.input, [name]: value } };
				return;
			default:
				form.value = { ...current, errors, input: { ...current.input, [name]: value } };
		}
	};

	/** The kind of account, a choice of two rather than typed words. An IRA has no employer money, so that error goes too. */
	const setKind = (kind: RetirementAccountKind): void => {
		const current = form.value;
		if (current?.kind !== "account") return;
		formRequest = undefined;
		const errors = Object.fromEntries(
			Object.entries(current.errors).filter(
				([other]) => !["kind", "employer", "ownPercent", "employerPercent", "salary"].includes(other),
			),
		);
		form.value = { ...current, errors, input: { ...current.input, kind } };
	};

	const refused = (errors: Errors, first: RetirementField): void => {
		const current = form.value;
		if (current === undefined) return;
		batch(() => {
			form.value = { ...current, errors };
			notice.value = undefined;
		});
		moveFocus(`field:${first}`);
	};

	/** Sends one press and says what came back: saved closes the form, refused keeps it, stale or gone reads again. */
	const send = async (
		write: (requestId: string) => Promise<RetirementWriteResult>,
		after: string,
	): Promise<void> => {
		formRequest ??= makeRequestId();
		saving.value = true;
		notice.value = { kind: "working", title: W.saving, lines: [] };
		try {
			const result = await write(formRequest);
			formRequest = undefined;
			if (result.result === "refused") {
				refused(result.errors, result.first);
				return;
			}
			batch(() => {
				closeForm();
				notice.value = { kind: result.result, title: result.message, lines: [] };
			});
			await refresh();
			moveFocus(result.result === "saved" ? after : "status");
		} catch (error) {
			notice.value = { kind: "problem", title: messageOf(error, W.couldNotSave), lines: [W.retry] };
			moveFocus("status");
		} finally {
			saving.value = false;
		}
	};

	/** Shows the read's mistakes on the form and focuses the first. */
	const checked = <T>(read: Read<T>): T | undefined => {
		if (read.ok) return read.value;
		refused(read.errors, read.first);
		return undefined;
	};

	/** A change whose row version the page no longer has: say so and read again, never guess. */
	const lostBasis = async (): Promise<void> => {
		batch(() => {
			closeForm();
			notice.value = { kind: "stale", title: W.basisMissing, lines: [] };
		});
		await refresh();
		moveFocus("status");
	};

	const save = async (): Promise<void> => {
		const current = form.value;
		const response = responseOf();
		if (current === undefined || response === undefined || saving.value || !mayEdit()) return;
		const { today } = response.snapshot;
		const { meta } = response;
		if (current.kind === "profile") {
			const person = response.snapshot.people.find((p) => p.id === current.personId);
			const value = checked(readProfile(current.input, person?.targetAge ?? RETIREMENT_DEFAULT_AGE, today));
			const basis = meta.people[current.personId];
			if (value === undefined) return;
			if (basis === undefined) return lostBasis();
			await send(
				(requestId) => source.saveRetirementProfile(current.personId, { requestId, basis, ...value }),
				current.opener,
			);
		} else if (current.kind === "account") {
			const value = checked(readAccount(current.input, today));
			if (value === undefined) return;
			const { accountId, personId } = current;
			if (accountId === undefined) {
				await send(
					(requestId) => source.addRetirementAccount({ requestId, personId, ...value }),
					current.opener,
				);
				return;
			}
			const basis = meta.accounts[accountId];
			if (basis === undefined) return lostBasis();
			await send(
				(requestId) => source.editRetirementAccount(accountId, { requestId, basis, account: value.account }),
				current.opener,
			);
		} else if (current.kind === "balance") {
			const value = checked(readBalance(current.input, today));
			if (value === undefined) return;
			await send(
				(requestId) => source.saveRetirementBalance(current.accountId, { requestId, ...value }),
				current.opener,
			);
		} else if (current.kind === "estimate") {
			const value = checked(readEstimate(current.input));
			if (value === undefined) return;
			const basis = meta.estimates[current.personId];
			if (basis === undefined) return lostBasis();
			await send(
				(requestId) =>
					source.saveRetirementEstimate({ requestId, personId: current.personId, basis, ...value }),
				current.opener,
			);
		} else {
			const value = checked(readAssumptions(current.input));
			if (value === undefined) return;
			await send(
				(requestId) => source.saveRetirementAssumptions({ requestId, basis: meta.assumptions, ...value }),
				current.opener,
			);
		}
	};

	const askRemove = (id: string): void => {
		if (!mayEdit()) return;
		batch(() => {
			confirmingRemove.value = id;
			notice.value = undefined;
		});
		moveFocus(`keep:${id}`);
	};

	const cancelRemove = (id: string): void => {
		confirmingRemove.value = undefined;
		moveFocus(`remove:${id}`);
	};

	const remove = async (id: string): Promise<void> => {
		if (!mayEdit() || removing.value !== undefined) return;
		const basis = responseOf()?.meta.accounts[id];
		if (basis === undefined) return lostBasis();
		const requestId = removeRequests.get(id) ?? makeRequestId();
		removeRequests.set(id, requestId);
		removing.value = id;
		notice.value = { kind: "working", title: W.working, lines: [] };
		try {
			const result = await source.removeRetirementAccount(id, { requestId, basis });
			removeRequests.delete(id);
			batch(() => {
				confirmingRemove.value = undefined;
				notice.value = { kind: result.result, title: result.message, lines: [] };
			});
			await refresh();
			moveFocus("status");
		} catch (error) {
			notice.value = { kind: "problem", title: messageOf(error, W.couldNotSave), lines: [W.retry] };
			moveFocus("status");
		} finally {
			removing.value = undefined;
		}
	};

	/** Moving a slider changes only what is shown. */
	const setAge = (personId: string, age: number): void => {
		ages.value = { ...ages.value, [personId]: age };
	};

	/** The admin saves where the slider is as the person's target. */
	const saveTarget = async (personId: string): Promise<void> => {
		const response = responseOf();
		if (!mayEdit() || response === undefined || saving.value) return;
		const person = response.snapshot.people.find((p) => p.id === personId);
		const basis = response.meta.people[personId];
		const age = ages.value[personId];
		if (person === undefined || basis === undefined || age === undefined) return;
		const requestId = targetRequests.get(`${personId}:${String(age)}`) ?? makeRequestId();
		targetRequests.set(`${personId}:${String(age)}`, requestId);
		saving.value = true;
		notice.value = { kind: "working", title: W.saving, lines: [] };
		try {
			const result = await source.saveRetirementProfile(personId, {
				requestId,
				basis,
				birthMonth: person.birthMonth ?? null,
				targetAge: age,
			});
			targetRequests.delete(`${personId}:${String(age)}`);
			notice.value = { kind: result.result, title: result.message, lines: [] };
			await refresh();
			moveFocus("status");
		} catch (error) {
			notice.value = { kind: "problem", title: messageOf(error, W.couldNotSave), lines: [W.retry] };
			moveFocus("status");
		} finally {
			saving.value = false;
		}
	};

	return {
		load,
		form,
		saving,
		notice,
		confirmingRemove,
		removing,
		ages,
		staleList,
		focusTarget,
		page,
		start,
		refresh,
		openProfile,
		openAccountNew,
		openAccountEdit,
		openBalance,
		openEstimate,
		openAssumptions,
		cancel,
		setField,
		setKind,
		save,
		askRemove,
		cancelRemove,
		remove,
		setAge,
		saveTarget,
		goToField: (field: string): void => {
			moveFocus(`field:${field}`);
		},
	};
}

/** What the Retirement page is wired to. */
export type RetirementController = ReturnType<typeof createRetirementController>;
