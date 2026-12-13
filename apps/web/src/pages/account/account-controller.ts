/**
 * Everything the Account page's own-details sections do, as signals: loading the person's profile, the four small forms (name,
 * picture, phone, card), saving each, and the two-step removals of the phone and of a card. It reads and writes only through a
 * {@link DataSource} and hands every rule to `@home-budget/core` (`accountNameCheck`, `accountAvatarCheck`, `accountPhoneCheck`,
 * `accountCardCheck`): a form that isn't good is shown on its field and nothing is sent; the Worker checks again and its refusal
 * is shown the same way. Nothing here decides what a name, a number or a card is. The components only show these signals, so
 * this is also what the tests drive.
 *
 * Privacy: the phone field starts empty and is cleared after a save (write-only, like the SimpleFIN token field); the profile
 * holds only the phone's last four digits, so the whole number is in memory only while it is being typed.
 */

import { batch, signal } from "@preact/signals";
import {
	accountAvatarCheck,
	accountCardCheck,
	accountDraft,
	accountNameCheck,
	accountPhoneCheck,
	avatarChoices,
	type AccountField,
	type AccountProfile,
	type UndoOutcome,
} from "@home-budget/core";
import type { AccountResult } from "@home-budget/core/wire";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { TOAST_WORDS } from "../../toast/toast-words.ts";
import { announceChange } from "../../toast/toasts.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { ACCOUNT_WORDS as W } from "./account-words.ts";

export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly profile: AccountProfile };

/** What is typed and picked. The phone and the card are always what is being typed now: they start empty. */
export interface AccountForm {
	readonly name: string;
	readonly avatar: string;
	readonly phone: string;
	readonly card: string;
}

export type FormErrors = Readonly<Partial<Record<AccountField, string>>>;

/** What the last press in a section told the person, in words (announced as a status). */
export interface Notice {
	readonly kind: "working" | "saved" | "refused" | "gone" | "problem";
	readonly title: string;
	readonly lines: readonly string[];
}

/** Which two-step question is open: the phone's, or one card's. */
export type Confirming = { readonly kind: "phone" } | { readonly kind: "card"; readonly id: string };

/**
 * Where focus goes next. `status:<section>`, `field:<section>`, `remove:phone`, `keep:phone`, `remove:card:<id>`,
 * `keep:card:<id>`. A section is `name`, `avatar`, `phone` or `card`.
 */
export interface FocusTarget {
	readonly id: string;
	/** Counts up each time, so the page moves focus again even to the same place. */
	readonly seq: number;
}

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

export function createAccountController(
	source: DataSource,
	options: {
		/** Told whenever the profile is saved or read after a save: the shell's header reads the session again. */
		readonly onChanged?: (profile: AccountProfile) => void;
		readonly makeRequestId?: () => string;
	} = {},
) {
	const makeRequestId = options.makeRequestId ?? newRequestId;
	const load = signal<LoadState>({ kind: "loading" });
	const form = signal<AccountForm>({ name: "", avatar: "initials", phone: "", card: "" });
	const errors = signal<FormErrors>({});
	/** The section whose save is on its way. */
	const busy = signal<AccountField | undefined>(undefined);
	const confirming = signal<Confirming | undefined>(undefined);
	/** The card whose removal is on its way. */
	const removingCard = signal<string | undefined>(undefined);
	const notices = signal<Readonly<Partial<Record<AccountField, Notice | undefined>>>>({});
	const focusTarget = signal<FocusTarget>({ id: "status:name", seq: 0 });
	/** The request id of each card add that hasn't been answered yet: a retry of the very same press reuses it, so it writes once. */
	const requestIds = new Map<string, string>();

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};
	const profileOf = (): AccountProfile | undefined => {
		const state = load.value;
		return state.kind === "ready" ? state.profile : undefined;
	};
	const say = (section: AccountField, notice: Notice | undefined): void => {
		notices.value = { ...notices.value, [section]: notice };
	};
	const clearError = (field: AccountField): void => {
		if (errors.value[field] !== undefined) {
			errors.value = Object.fromEntries(Object.entries(errors.value).filter(([name]) => name !== field));
		}
	};
	const inFlight = (): boolean => busy.value !== undefined || removingCard.value !== undefined;

	/**
	 * The profile as the server says it is now. Only the fields named in `reset` start again from it: what is typed in another
	 * section is left alone.
	 */
	const adopt = (profile: AccountProfile, reset: readonly ("name" | "avatar")[]): void => {
		const draft = accountDraft(profile);
		batch(() => {
			load.value = { kind: "ready", profile };
			form.value = {
				...form.value,
				...(reset.includes("name") ? { name: draft.name } : {}),
				...(reset.includes("avatar") ? { avatar: draft.avatar } : {}),
			};
		});
		options.onChanged?.(profile);
	};

	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			const profile = await source.accountProfile();
			const draft = accountDraft(profile);
			batch(() => {
				load.value = { kind: "ready", profile };
				form.value = { name: draft.name, avatar: draft.avatar, phone: "", card: "" };
			});
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, W.unreadable) };
		}
	};

	// Typing is never swallowed, even while a save is on its way (the characters would snap back). The buttons say they are
	// waiting instead, and an answer only resets a field that hasn't been touched since the press.
	const setField = (field: keyof AccountForm, value: string): void => {
		batch(() => {
			form.value = { ...form.value, [field]: value };
			// A mistake is cleared as soon as its field is touched; the form is checked again at the next save.
			clearError(field);
		});
	};

	/** The answer of a press: what changed, or the one field that was refused. */
	const settle = (
		section: AccountField,
		result: AccountResult,
		saved: (profile: AccountProfile) => string,
		/** The fields to start again from the saved profile: by default the section's own. A field typed in since the press is not. */
		reset: readonly ("name" | "avatar")[] = section === "name" || section === "avatar" ? [section] : [],
	): void => {
		if (result.kind === "refused") {
			batch(() => {
				errors.value = { ...errors.value, [result.field]: result.error };
				say(section, undefined);
			});
			moveFocus(`field:${result.field}`);
			return;
		}
		if (result.kind === "gone") {
			adopt(result.profile, []);
			say("card", { kind: "gone", title: W.goneTitle, lines: [result.message] });
			moveFocus("status:card");
			return;
		}
		adopt(result.profile, reset);
		say(section, { kind: "saved", title: saved(result.profile), lines: [] });
		moveFocus(`status:${section}`);
	};

	const problem = (section: AccountField, error: unknown): void => {
		say(section, { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] });
		moveFocus(`status:${section}`);
	};

	// ----- The way back after a write (the change notice's Undo) -----

	/** The reversing write's answer as the notice's outcome; the profile shown is the one the server says. */
	const outcomeOf = async (
		run: () => Promise<AccountResult>,
		done: string,
		reset: readonly ("name" | "avatar")[] = [],
	): Promise<UndoOutcome> => {
		const result = await run();
		if (result.kind === "saved") {
			adopt(result.profile, reset);
			return { kind: "undone", message: done };
		}
		if (result.kind === "refused") return { kind: "refused", message: result.error };
		adopt(result.profile, []);
		return { kind: "refused", message: TOAST_WORDS.gone };
	};

	/** Undo of a name or a picture: puts the old one back, but only while the profile still says what the save left. */
	const offerUndoOwn = (
		field: "name" | "avatar",
		subject: string,
		old: string,
		left: string,
		done: string,
	): void => {
		announceChange("saved", subject, async () => {
			const now = await source.accountProfile();
			if ((field === "name" ? now.name : (now.avatar ?? "initials")) !== left)
				return { kind: "refused", message: TOAST_WORDS.changedSince };
			return outcomeOf(
				() =>
					source.saveAccountProfile(
						field === "name" ? { field: "name", name: old } : { field: "avatar", avatar: old },
					),
				done,
				[field],
			);
		});
	};

	const saveName = async (): Promise<void> => {
		if (profileOf() === undefined || inFlight()) return;
		// The Worker knows the other people's names; here only the shape is checked.
		const check = accountNameCheck(form.value.name, []);
		if (!check.ok) {
			batch(() => {
				errors.value = { ...errors.value, name: check.error };
				say("name", undefined);
			});
			moveFocus("field:name");
			return;
		}
		const sentRaw = form.value.name;
		const oldName = profileOf()?.name ?? "";
		batch(() => {
			clearError("name");
			busy.value = "name";
			say("name", { kind: "working", title: W.nameSaving, lines: [] });
		});
		try {
			const result = await source.saveAccountProfile({ field: "name", name: check.value });
			settle("name", result, (p) => W.nameSaved(p.name), form.value.name === sentRaw ? ["name"] : []);
			if (result.kind === "saved" && result.profile.name !== oldName)
				offerUndoOwn("name", "your name", oldName, result.profile.name, W.undoneName(oldName));
		} catch (error) {
			problem("name", error);
		} finally {
			busy.value = undefined;
		}
	};

	const saveAvatar = async (): Promise<void> => {
		if (profileOf() === undefined || inFlight()) return;
		const check = accountAvatarCheck(form.value.avatar);
		if (!check.ok) {
			batch(() => {
				errors.value = { ...errors.value, avatar: check.error };
				say("avatar", undefined);
			});
			moveFocus("field:avatar");
			return;
		}
		const sentChoice = form.value.avatar;
		const oldChoice = profileOf()?.avatar ?? "initials";
		batch(() => {
			clearError("avatar");
			busy.value = "avatar";
			say("avatar", { kind: "working", title: W.saving, lines: [] });
		});
		try {
			const result = await source.saveAccountProfile({ field: "avatar", avatar: sentChoice });
			const label = avatarChoices().find((c) => c.key === check.value)?.label ?? "";
			settle(
				"avatar",
				result,
				() => W.pictureSaved(label),
				form.value.avatar === sentChoice ? ["avatar"] : [],
			);
			if (result.kind === "saved" && (result.profile.avatar ?? "initials") !== oldChoice)
				offerUndoOwn(
					"avatar",
					"your picture",
					oldChoice,
					result.profile.avatar ?? "initials",
					W.undonePicture,
				);
		} catch (error) {
			problem("avatar", error);
		} finally {
			busy.value = undefined;
		}
	};

	const savePhone = async (): Promise<void> => {
		if (profileOf() === undefined || inFlight()) return;
		const check = accountPhoneCheck(form.value.phone);
		if (!check.ok) {
			batch(() => {
				errors.value = { ...errors.value, phone: check.error };
				say("phone", undefined);
			});
			moveFocus("field:phone");
			return;
		}
		const sentPhone = form.value.phone;
		batch(() => {
			clearError("phone");
			busy.value = "phone";
			confirming.value = undefined;
			say("phone", { kind: "working", title: W.saving, lines: [] });
		});
		try {
			// What was typed travels once, in this request. The answer holds only the last four digits.
			const result = await source.saveAccountProfile({ field: "phone", phone: sentPhone });
			// Emptied once it is saved, unless more was typed since the press.
			if (result.kind === "saved" && form.value.phone === sentPhone)
				form.value = { ...form.value, phone: "" };
			settle("phone", result, (p) => W.phoneSaved(p.phoneEnd ?? ""));
			if (result.kind === "saved") announceChange("saved", "your phone number", { cant: W.cantUndoPhone });
		} catch (error) {
			// The typed number stays, so the person can press again.
			problem("phone", error);
		} finally {
			busy.value = undefined;
		}
	};

	/** The first press asks; "Yes, remove it" goes through. */
	const askRemovePhone = (): void => {
		if ((profileOf()?.phoneEnd ?? null) === null || inFlight()) return;
		confirming.value = { kind: "phone" };
		moveFocus("keep:phone");
	};

	const cancelRemovePhone = (): void => {
		confirming.value = undefined;
		// The question's buttons are gone: the Remove button that asked is the place to be.
		moveFocus("remove:phone");
	};

	const removePhone = async (): Promise<void> => {
		if (profileOf() === undefined || inFlight()) return;
		batch(() => {
			confirming.value = undefined;
			busy.value = "phone";
			say("phone", { kind: "working", title: W.removing, lines: [] });
		});
		try {
			const result = await source.saveAccountProfile({ field: "phone", phone: null });
			settle("phone", result, () => W.phoneRemoved);
			if (result.kind === "saved") announceChange("deleted", "your phone number", { cant: W.cantUndoPhone });
		} catch (error) {
			batch(() => {
				say("phone", { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] });
			});
			// Nothing changed and the phone is still saved; the question's buttons are gone, so go back to Remove.
			moveFocus("remove:phone");
		} finally {
			busy.value = undefined;
		}
	};

	const addCard = async (): Promise<void> => {
		const profile = profileOf();
		if (profile === undefined || inFlight()) return;
		const check = accountCardCheck(
			form.value.card,
			profile.cards.map((c) => c.last4),
			profile.cards.length,
		);
		if (!check.ok) {
			batch(() => {
				errors.value = { ...errors.value, card: check.error };
				say("card", undefined);
			});
			moveFocus("field:card");
			return;
		}
		const sentCard = form.value.card;
		const key = `add|${check.value}`;
		// Only the press being retried keeps its id: other digits are a new press.
		for (const known of [...requestIds.keys()]) if (known !== key) requestIds.delete(known);
		const requestId = requestIds.get(key) ?? makeRequestId();
		requestIds.set(key, requestId);
		batch(() => {
			clearError("card");
			busy.value = "card";
			say("card", { kind: "working", title: W.adding, lines: [] });
		});
		try {
			const result = await source.addAccountCard(check.value, requestId);
			// The press was answered (saved or refused): the next press is a new one.
			requestIds.delete(key);
			if (result.kind === "saved" && form.value.card === sentCard) form.value = { ...form.value, card: "" };
			settle("card", result, () => W.cardAdded(check.value));
			const made =
				result.kind === "saved"
					? result.profile.cards.find((c) => !profile.cards.some((old) => old.id === c.id))
					: undefined;
			if (made !== undefined) {
				const madeId = made.id;
				announceChange("saved", `the card ending ${check.value}`, () =>
					outcomeOf(() => source.removeAccountCard(madeId), W.undoneCardAdd(check.value)),
				);
			}
		} catch (error) {
			// A lost connection keeps the request id, so a retry of the same press writes once; an answer from the server ends it.
			if (error instanceof DataSourceError && error.status !== undefined) requestIds.delete(key);
			problem("card", error);
		} finally {
			busy.value = undefined;
		}
	};

	const askRemoveCard = (id: string): void => {
		if (profileOf()?.cards.some((c) => c.id === id) !== true || inFlight()) return;
		confirming.value = { kind: "card", id };
		moveFocus(`keep:card:${id}`);
	};

	const cancelRemoveCard = (id: string): void => {
		confirming.value = undefined;
		moveFocus(`remove:card:${id}`);
	};

	const removeCard = async (id: string): Promise<void> => {
		const profile = profileOf();
		if (profile === undefined || inFlight()) return;
		const last4 = profile.cards.find((c) => c.id === id)?.last4 ?? "";
		batch(() => {
			confirming.value = undefined;
			removingCard.value = id;
			say("card", { kind: "working", title: W.removing, lines: [] });
		});
		try {
			const result = await source.removeAccountCard(id);
			settle("card", result, () => W.cardRemoved(last4));
			if (result.kind === "saved")
				announceChange("deleted", `the card ending ${last4}`, () =>
					outcomeOf(() => source.addAccountCard(last4, makeRequestId()), W.undoneCardRemove(last4)),
				);
		} catch (error) {
			say("card", { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] });
			// Nothing changed and the card is still listed; the question's buttons are gone, so go back to Remove.
			moveFocus(`remove:card:${id}`);
		} finally {
			removingCard.value = undefined;
		}
	};

	return {
		load,
		form,
		errors,
		busy,
		confirming,
		removingCard,
		notices,
		focusTarget,
		start,
		setField,
		saveName,
		saveAvatar,
		savePhone,
		askRemovePhone,
		cancelRemovePhone,
		removePhone,
		addCard,
		askRemoveCard,
		cancelRemoveCard,
		removeCard,
	};
}

export type AccountController = ReturnType<typeof createAccountController>;
