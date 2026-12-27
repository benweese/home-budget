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
	accountAvatarChangeCheck,
	accountCardCheck,
	accountDraft,
	accountNameCheck,
	accountPhoneCheck,
	checkAvatarSource,
	type AccountField,
	type AccountProfile,
} from "@home-budget/core";
import type { AccountResult } from "@home-budget/core/wire";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { shrinkPicture } from "./shrink-picture.ts";
import { ACCOUNT_WORDS as W } from "./account-words.ts";

/** Where reading the person's own profile stands. */
export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly profile: AccountProfile };

/**
 * What the avatar's picture is doing: left as saved, a new one picked and shrunk but not saved yet, a person's Remove picture
 * pressed but not saved yet, or a picked file being shrunk right now.
 */
export type PictureDraft =
	| { readonly kind: "keep" }
	| { readonly kind: "new"; readonly url: string }
	| { readonly kind: "remove" }
	| { readonly kind: "reading" };

/** What is typed and picked. The phone and the card are always what is being typed now: they start empty. */
export interface AccountForm {
	readonly name: string;
	/** The icon's value (a key, or `initials`). */
	readonly avatar: string;
	/** The colour's key. */
	readonly colour: string;
	readonly picture: PictureDraft;
	readonly phone: string;
	readonly card: string;
}

/** The fields that hold typed or picked text (the picture's draft has its own methods). */
export type FormTextField = Exclude<keyof AccountForm, "picture">;

/** The message under each field that has a mistake. */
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

/** The state and actions behind the Account page's own-details sections, for whoever is signed in. */
export function createAccountController(
	source: DataSource,
	options: {
		/** Told whenever the profile is saved or read after a save: the shell's header reads the session again. */
		readonly onChanged?: (profile: AccountProfile) => void;
		readonly makeRequestId?: () => string;
		/** Whose profile this is: the automatic colour is picked from the id, so the picker starts on the colour already shown. */
		readonly personId?: string;
		/** Shrinks a picked file to the small square that is saved. The browser's canvas by default; a test hands in its own. */
		readonly shrink?: typeof shrinkPicture;
	} = {},
) {
	const makeRequestId = options.makeRequestId ?? newRequestId;
	const personId = options.personId ?? "";
	const shrink = options.shrink ?? shrinkPicture;
	const load = signal<LoadState>({ kind: "loading" });
	const form = signal<AccountForm>({
		name: "",
		avatar: "initials",
		colour: "violet",
		picture: { kind: "keep" },
		phone: "",
		card: "",
	});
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
		const draft = accountDraft(profile, personId);
		batch(() => {
			load.value = { kind: "ready", profile };
			form.value = {
				...form.value,
				...(reset.includes("name") ? { name: draft.name } : {}),
				...(reset.includes("avatar")
					? { avatar: draft.avatar, colour: draft.colour, picture: { kind: "keep" as const } }
					: {}),
			};
		});
		options.onChanged?.(profile);
	};

	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			const profile = await source.accountProfile();
			const draft = accountDraft(profile, personId);
			batch(() => {
				load.value = { kind: "ready", profile };
				form.value = {
					name: draft.name,
					avatar: draft.avatar,
					colour: draft.colour,
					picture: { kind: "keep" },
					phone: "",
					card: "",
				};
			});
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, W.unreadable) };
		}
	};

	// Typing is never swallowed, even while a save is on its way (the characters would snap back). The buttons say they are
	// waiting instead, and an answer only resets a field that hasn't been touched since the press.
	const setField = (field: FormTextField, value: string): void => {
		batch(() => {
			form.value = { ...form.value, [field]: value };
			// A mistake is cleared as soon as its field is touched; the form is checked again at the next save.
			clearError(field === "colour" ? "avatar" : field);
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
		batch(() => {
			clearError("name");
			busy.value = "name";
			say("name", { kind: "working", title: W.nameSaving, lines: [] });
		});
		try {
			const result = await source.saveAccountProfile({ field: "name", name: check.value });
			settle("name", result, (p) => W.nameSaved(p.name), form.value.name === sentRaw ? ["name"] : []);
		} catch (error) {
			problem("name", error);
		} finally {
			busy.value = undefined;
		}
	};

	/** What the avatar form holds that differs from what is saved: the icon, the colour or the picture. */
	const avatarDirty = (): boolean => {
		const profile = profileOf();
		if (profile === undefined) return false;
		const draft = accountDraft(profile, personId);
		return (
			form.value.avatar !== draft.avatar ||
			form.value.colour !== draft.colour ||
			form.value.picture.kind !== "keep"
		);
	};

	/** A picked file: its kind and size are checked, then it is shrunk in the browser. Nothing is sent until Save. */
	const pickPicture = async (file: File): Promise<void> => {
		if (profileOf() === undefined || inFlight() || form.value.picture.kind === "reading") return;
		const before = form.value.picture;
		const source = checkAvatarSource(file);
		if (!source.ok) {
			batch(() => {
				errors.value = { ...errors.value, avatar: source.error };
				say("avatar", undefined);
			});
			moveFocus("field:upload");
			return;
		}
		batch(() => {
			clearError("avatar");
			form.value = { ...form.value, picture: { kind: "reading" } };
			say("avatar", { kind: "working", title: W.uploadReading, lines: [] });
		});
		const shrunk = await shrink(file);
		if (!shrunk.ok) {
			batch(() => {
				form.value = { ...form.value, picture: before };
				errors.value = { ...errors.value, avatar: shrunk.error };
				say("avatar", undefined);
			});
			moveFocus("field:upload");
			return;
		}
		batch(() => {
			form.value = { ...form.value, picture: { kind: "new", url: shrunk.url } };
			say("avatar", { kind: "saved", title: W.uploadReady, lines: [] });
		});
		moveFocus("status:avatar");
	};

	/** Remove picture: the picture goes back to none (the colour and icon show) once saved. Nothing is sent yet. */
	const removePicture = (): void => {
		const profile = profileOf();
		if (profile === undefined || inFlight() || form.value.picture.kind === "reading") return;
		batch(() => {
			clearError("avatar");
			form.value = {
				...form.value,
				picture: profile.picture === null ? { kind: "keep" } : { kind: "remove" },
			};
			say(
				"avatar",
				profile.picture === null ? undefined : { kind: "saved", title: W.removePending, lines: [] },
			);
		});
		moveFocus("field:upload");
	};

	/** Cancel: the icon, colour and picture go back to what is saved. */
	const cancelAvatar = (): void => {
		const profile = profileOf();
		if (profile === undefined || inFlight()) return;
		const draft = accountDraft(profile, personId);
		batch(() => {
			clearError("avatar");
			form.value = { ...form.value, avatar: draft.avatar, colour: draft.colour, picture: { kind: "keep" } };
			say("avatar", undefined);
		});
		moveFocus("field:avatar");
	};

	const saveAvatar = async (): Promise<void> => {
		const profile = profileOf();
		if (profile === undefined || inFlight() || form.value.picture.kind === "reading") return;
		const picture = form.value.picture;
		const check = accountAvatarChangeCheck({
			avatar: form.value.avatar,
			colour: form.value.colour,
			...(picture.kind === "new"
				? { picture: picture.url }
				: picture.kind === "remove"
					? { picture: null }
					: {}),
		});
		if (!check.ok) {
			batch(() => {
				errors.value = { ...errors.value, avatar: check.error };
				say("avatar", undefined);
			});
			moveFocus("field:avatar");
			return;
		}
		const sent = form.value;
		batch(() => {
			clearError("avatar");
			busy.value = "avatar";
			say("avatar", { kind: "working", title: W.saving, lines: [] });
		});
		try {
			const result = await source.saveAccountProfile({
				field: "avatar",
				avatar: sent.avatar,
				colour: sent.colour,
				...(picture.kind === "new"
					? { picture: picture.url }
					: picture.kind === "remove"
						? { picture: null }
						: {}),
			});
			const untouched =
				form.value.avatar === sent.avatar &&
				form.value.colour === sent.colour &&
				form.value.picture === sent.picture;
			settle(
				"avatar",
				result,
				(saved) =>
					picture.kind === "new"
						? W.pictureSavedPicture
						: picture.kind === "remove" || (saved.picture === null && profile.picture !== null)
							? W.pictureSavedRemoved
							: W.pictureSaved,
				untouched ? ["avatar"] : [],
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
		avatarDirty,
		pickPicture,
		removePicture,
		cancelAvatar,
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

/** What the Account page's sections are wired to. */
export type AccountController = ReturnType<typeof createAccountController>;
