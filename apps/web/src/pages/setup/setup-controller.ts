/**
 * The Household setup wizard as signals: which step is open, what is typed on each, what is on its way and what to say. It reads
 * and writes only through a {@link DataSource}, with the writes the admin's own pages use (a setting, a recurring item, a weekly
 * amount, an envelope, the SimpleFIN setup token), and hands every rule to `@home-budget/core` (`setupProgress`, `paydayCheck`,
 * `weeklyStepCheck`, `envelopeStepCheck`, `settingsStepCheck`). Nothing here decides what is done or what a value may be.
 *
 * Nothing is remembered between visits except what the household's data says: progress is worked out from it on every read, so a
 * step done on another page shows as done, and a step skipped is simply one still to do. A press makes its request id once and
 * reuses it on a retry until the server answers, so a retry writes once.
 */

import { batch, signal } from "@preact/signals";
import {
	blankEnvelopeStepInput,
	blankPaydayInput,
	envelopeSkip,
	envelopeStepCheck,
	envelopeStepErrorsOf,
	neighbourStep,
	paydayCheck,
	paydayErrorsOf,
	setupFactsOf,
	setupProgress,
	setupSettingFields,
	settingsStepCheck,
	starterEnvelopeInput,
	weeklyRecords,
	weeklyStart,
	weeklyStepCheck,
	SETUP_OPTIONAL_SETTINGS,
	SETUP_PHONE_KEY,
	SETUP_REQUIRED_SETTINGS,
	STARTER_ENVELOPES,
	type AvatarKey,
	type EnvelopeStepField,
	type EnvelopeStepInput,
	type EnvelopesSnapshot,
	type PaydayErrors,
	type PaydayInput,
	type RecurringSnapshot,
	type SettingsSnapshot,
	type SetupFacts,
	type SetupProgress,
	type SetupStepId,
} from "@home-budget/core";
import type { SettingSaveResult, SimplefinStatus, WeeklyAmountResult } from "@home-budget/core/wire";
import { ERROR_SUMMARY_FROM } from "../../components/list-kit.ts";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { createSettingsController } from "../settings/settings-controller.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { SETUP_WORDS as W } from "./setup-words.ts";

/** The household's data the wizard works out its progress from. */
export interface SetupData {
	readonly settings: SettingsSnapshot;
	readonly recurring: RecurringSnapshot;
	readonly envelopes: EnvelopesSnapshot;
	/** The signed-in person's id (the paycheck form starts on them). */
	readonly personId: string;
	/** Each person's built-in avatar key (null = initials), from the session. */
	readonly avatars: Readonly<Record<string, AvatarKey | null>>;
}

/** Where reading the setup data stands; `stale` means the latest re-read failed. */
export type SetupLoad =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly data: SetupData; readonly stale: boolean };

/** What the last press told the person (announced as a status). */
export interface SetupNotice {
	readonly kind: "working" | "saved" | "problem" | "info";
	readonly title: string;
	readonly lines: readonly string[];
}

/** Where focus goes next: `heading`, `status`, `summary`, `field:<id>`. `seq` counts up so the page moves focus again to the same place. */
export interface SetupFocus {
	readonly id: string;
	readonly seq: number;
}

/** The keys of the Settings step, in the order it asks for them. */
export const SETTINGS_STEP_KEYS: readonly string[] = [...SETUP_REQUIRED_SETTINGS, ...SETUP_OPTIONAL_SETTINGS];

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/** A SimpleFIN status that says nothing is wrong: what the progress uses until (or unless) the status could be read. */
const UNKNOWN_BANK: SimplefinStatus = {
	connected: false,
	key: "ready",
	unreadable: false,
	lastTestAt: null,
	needsRelogin: false,
};

/** A copy of a record of mistakes without one field's (typing in a field clears its own mistake). */
const without = (
	record: Readonly<Record<string, string | undefined>>,
	field: string,
): Record<string, string> =>
	Object.fromEntries(
		Object.entries(record).flatMap(([key, text]) =>
			key === field || text === undefined ? [] : [[key, text]],
		),
	);

/** The state and actions behind the admin's Household setup wizard. */
export function createSetupController(source: DataSource, makeRequestId: () => string = newRequestId) {
	/** The bank step is the Settings page's own connection controller: the same token field, the same words, the same write. */
	const bank = createSettingsController(source);
	const load = signal<SetupLoad>({ kind: "loading" });
	const step = signal<SetupStepId>("welcome");
	const notice = signal<SetupNotice | undefined>(undefined);
	const focus = signal<SetupFocus>({ id: "heading", seq: 0 });
	const saving = signal(false);

	const phone = signal("");
	const phoneErrors = signal<Readonly<Record<string, string>>>({});
	const payday = signal<PaydayInput>(blankPaydayInput());
	const paydayErrors = signal<PaydayErrors>({});
	const weekly = signal<Readonly<Record<string, string>>>({});
	const weeklyErrors = signal<Readonly<Record<string, string>>>({});
	const envelope = signal<EnvelopeStepInput | undefined>(undefined);
	const envelopeErrors = signal<Readonly<Partial<Record<EnvelopeStepField, string>>>>({});
	const settingsText = signal<Readonly<Record<string, string>>>({});
	const settingsErrors = signal<Readonly<Record<string, string>>>({});

	/** Request ids of writes that haven't been answered: a retry of the very same press reuses one, so it writes once. */
	const requestIds = new Map<string, string>();
	const idFor = (key: string): string => {
		const known = requestIds.get(key);
		if (known !== undefined) return known;
		const made = makeRequestId();
		requestIds.set(key, made);
		return made;
	};

	const moveFocus = (id: string): void => {
		focus.value = { id, seq: focus.value.seq + 1 };
	};

	const data = (): SetupData | undefined => (load.value.kind === "ready" ? load.value.data : undefined);

	/** The household's facts, from what is loaded and the bank's own status. */
	const facts = (): SetupFacts | undefined => {
		const current = data();
		if (current === undefined) return undefined;
		const status = bank.load.value;
		return setupFactsOf({
			settings: current.settings,
			recurring: current.recurring,
			envelopes: current.envelopes,
			bank: status.kind === "ready" ? status.status : UNKNOWN_BANK,
		});
	};

	const progress = (): SetupProgress | undefined => {
		const found = facts();
		return found === undefined ? undefined : setupProgress(found);
	};

	const read = async (): Promise<SetupData> => {
		const [settings, recurring, envelopes, session] = await Promise.all([
			source.settingsSnapshot(),
			source.recurringSnapshot(),
			source.envelopesEditorSnapshot(),
			source.session(),
		]);
		return { settings, recurring, envelopes, personId: session.personId, avatars: session.avatars };
	};

	/** What each form starts with, from the household as it is now (typed text the person changed is kept by the caller). */
	const startForms = (current: SetupData): void => {
		const fields = setupSettingFields(current.settings, SETTINGS_STEP_KEYS);
		batch(() => {
			phone.value = "";
			payday.value = blankPaydayInput(
				current.settings.people.some((p) => p.value === current.personId) ? current.personId : "",
			);
			weekly.value = weeklyStart(current.envelopes);
			envelope.value = blankEnvelopeStepInput(current.envelopes.today);
			settingsText.value = Object.fromEntries(fields.map((f) => [f.key, f.value]));
		});
	};

	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		void bank.start();
		try {
			const current = await read();
			batch(() => {
				load.value = { kind: "ready", data: current, stale: false };
				startForms(current);
			});
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, W.unreadable) };
		}
	};

	/** Reads the household again after a write; the typed text of the forms stays. A failed read keeps the rows with a quiet note. */
	const refresh = async (): Promise<void> => {
		try {
			const current = await read();
			load.value = { kind: "ready", data: current, stale: false };
		} catch {
			const was = load.value;
			if (was.kind === "ready") load.value = { ...was, stale: true };
		}
	};

	/** Opens a step. `keepNotice` leaves what a save just said on the screen (the Save and next buttons), where it is read again. */
	const go = (to: SetupStepId, keepNotice = false): void => {
		if (saving.value) return;
		batch(() => {
			step.value = to;
			if (!keepNotice) notice.value = undefined;
		});
		moveFocus("heading");
	};

	const next = (keepNotice = false): void => {
		const to = neighbourStep(step.value, "next");
		if (to !== undefined) go(to, keepNotice);
	};

	const back = (): void => {
		const to = neighbourStep(step.value, "back");
		if (to !== undefined) go(to);
	};

	/** Two mistakes at once put focus on the summary; one on its field. */
	const focusMistakes = (count: number, firstField: string): void => {
		moveFocus(count >= ERROR_SUMMARY_FROM ? "summary" : `field:${firstField}`);
	};

	const problem = (title: string, lines: readonly string[]): void => {
		notice.value = { kind: "problem", title, lines };
	};

	/** Runs one write: working notice, the saving flag, and an answer that never throws (a lost connection is a notice). */
	const guarded = async (run: () => Promise<void>): Promise<void> => {
		if (saving.value) return;
		batch(() => {
			saving.value = true;
			notice.value = { kind: "working", title: W.working, lines: [] };
		});
		try {
			await run();
		} catch (error) {
			problem(W.problemTitle, [messageOf(error, W.unreachable)]);
			moveFocus("status");
		} finally {
			saving.value = false;
		}
	};

	// ---- settings (the phone on step 1, the numbers on step 5) ----

	/** Saves the changed settings among `keys`. Resolves true when nothing failed (a step with nothing new is fine). */
	const writeSettings = async (
		keys: readonly string[],
		typed: Readonly<Record<string, string>>,
		errors: { value: Readonly<Record<string, string>> },
		title: string,
	): Promise<boolean> => {
		const current = data();
		if (current === undefined) return false;
		const checked = settingsStepCheck(current.settings, keys, typed);
		if (!checked.ok) {
			errors.value = checked.errors;
			notice.value = undefined;
			focusMistakes(Object.keys(checked.errors).length, `set-${checked.first}`);
			return false;
		}
		errors.value = {};
		if (checked.saves.length === 0) {
			notice.value = { kind: "info", title: W.nothingToSave, lines: [] };
			moveFocus("status");
			return true;
		}
		const summaries: string[] = [];
		const found: Record<string, string> = {};
		let stopped = false;
		try {
			for (const save of checked.saves) {
				const { key, value, effectiveFrom, expected } = save.request;
				const id = `set|${key}|${value}|${expected}`;
				let result: SettingSaveResult;
				try {
					result = await source.saveSetting(key, {
						requestId: idFor(id),
						value,
						effectiveFrom,
						expected,
					});
				} catch (error) {
					// The request id stays: a retry of this very key reuses it. Later keys are not tried on a lost connection.
					stopped = true;
					problem(summaries.length > 0 ? W.partialTitle : W.problemTitle, [messageOf(error, W.unreachable)]);
					break;
				}
				requestIds.delete(id);
				if (result.kind === "saved") summaries.push(save.summary);
				else if (result.kind === "refused") {
					found[key] = result.errors.value ?? result.errors.effectiveFrom ?? W.problemTitle;
				} else {
					stopped = true;
					problem(
						result.kind === "stale" ? W.staleTitle : summaries.length > 0 ? W.partialTitle : W.problemTitle,
						[result.kind === "confirm" ? W.problemTitle : result.message],
					);
				}
			}
		} finally {
			// Whatever happened, what was saved shows as saved.
			await refresh();
		}
		if (stopped) {
			moveFocus("status");
			return false;
		}
		errors.value = found;
		if (Object.keys(found).length > 0) {
			problem(
				summaries.length > 0 ? W.partialTitle : W.problemTitle,
				summaries.length > 0 ? [W.someSaved] : [],
			);
			focusMistakes(Object.keys(found).length, `set-${Object.keys(found).at(0) ?? ""}`);
			return false;
		}
		notice.value = { kind: "saved", title: title, lines: [W.settingsSaved(summaries)] };
		moveFocus("status");
		return true;
	};

	const savePhone = async (): Promise<boolean> => {
		let ok = false;
		const holder = {
			get value() {
				return phoneErrors.value;
			},
			set value(next: Readonly<Record<string, string>>) {
				phoneErrors.value = next;
			},
		};
		await guarded(async () => {
			ok = await writeSettings(
				[SETUP_PHONE_KEY],
				{ [SETUP_PHONE_KEY]: phone.value },
				holder,
				W.settingsSavedTitle,
			);
			// The number is never kept on the page once sent.
			if (ok) phone.value = "";
		});
		return ok;
	};

	const saveSettings = async (): Promise<boolean> => {
		let ok = false;
		const holder = {
			get value() {
				return settingsErrors.value;
			},
			set value(next: Readonly<Record<string, string>>) {
				settingsErrors.value = next;
			},
		};
		await guarded(async () => {
			ok = await writeSettings(SETTINGS_STEP_KEYS, settingsText.value, holder, W.settingsSavedTitle);
			const reread = data();
			if (ok && reread !== undefined) {
				// What was saved reads as the household holds it now ("500" becomes "500.00").
				const now = Object.fromEntries(
					setupSettingFields(reread.settings, SETTINGS_STEP_KEYS).map((f) => [f.key, f.value]),
				);
				settingsText.value = { ...settingsText.value, ...now };
			}
		});
		return ok;
	};

	// ---- paydays ----

	const addPayday = async (): Promise<boolean> => {
		const current = data();
		if (current === undefined) return false;
		const checked = paydayCheck(current.recurring, current.settings.people, payday.value);
		if (!checked.ok) {
			batch(() => {
				paydayErrors.value = checked.errors;
				notice.value = undefined;
			});
			focusMistakes(Object.keys(checked.errors).length, `payday-${checked.first}`);
			return false;
		}
		paydayErrors.value = {};
		let ok = false;
		await guarded(async () => {
			const id = `payday|${JSON.stringify(checked.request)}`;
			const result = await source.saveRecurring({ ...checked.request, requestId: idFor(id) });
			requestIds.delete(id);
			if (result.kind === "saved") {
				await refresh();
				batch(() => {
					payday.value = { ...blankPaydayInput(payday.value.who), repeat: payday.value.repeat };
					notice.value = {
						kind: "saved",
						title: W.paydayAddedTitle,
						lines: [W.paydayAdded(checked.words), ...checked.warnings],
					};
				});
				moveFocus("status");
				ok = true;
			} else if (result.kind === "refused") {
				const found = paydayErrorsOf(result.errors);
				batch(() => {
					paydayErrors.value = found;
					notice.value = undefined;
				});
				focusMistakes(Object.keys(found).length, `payday-${Object.keys(found).at(0) ?? "who"}`);
			} else {
				await refresh();
				problem(result.kind === "stale" ? W.staleTitle : W.problemTitle, [result.message]);
				moveFocus("status");
			}
		});
		return ok;
	};

	// ---- envelopes ----

	const saveWeekly = async (): Promise<boolean> => {
		const current = data();
		if (current === undefined) return false;
		const checked = weeklyStepCheck(current.envelopes, weekly.value);
		if (!checked.ok) {
			batch(() => {
				weeklyErrors.value = checked.errors;
				notice.value = undefined;
			});
			focusMistakes(Object.keys(checked.errors).length, `weekly-${checked.first}`);
			return false;
		}
		weeklyErrors.value = {};
		if (checked.saves.length === 0) {
			notice.value = { kind: "info", title: W.nothingToSave, lines: [] };
			moveFocus("status");
			return true;
		}
		let ok = false;
		await guarded(async () => {
			// Saved by id: two envelopes may share a name.
			const saved: { readonly id: string; readonly name: string }[] = [];
			const found: Record<string, string> = {};
			const lines: string[] = [];
			try {
				for (const save of checked.saves) {
					const sent = { cents: save.request.cents, start: save.request.start, version: save.version };
					const id = `weekly|${save.id}|${JSON.stringify(sent)}`;
					let result: WeeklyAmountResult;
					try {
						result = await source.saveWeeklyAmount(save.id, { ...sent, requestId: idFor(id) });
					} catch (error) {
						// The request id stays: a retry of this very amount reuses it. The rest are not tried on a lost connection.
						found[save.id] = messageOf(error, W.unreachable);
						break;
					}
					requestIds.delete(id);
					if (result.kind === "saved") {
						saved.push({ id: save.id, name: save.name });
						lines.push(...save.warnings);
					} else if (result.kind === "refused")
						found[save.id] = result.errors.amount ?? result.errors.start ?? W.problemTitle;
					else found[save.id] = result.message;
				}
			} finally {
				// Whatever happened, what was saved shows as saved, and reads as the household holds it now ("225" becomes "225.00").
				await refresh();
				const reread = data();
				if (reread !== undefined) {
					const now = weeklyStart(reread.envelopes);
					weekly.value = Object.fromEntries(
						Object.entries(weekly.value).map(([id, text]) => [
							id,
							saved.some((s) => s.id === id) ? (now[id] ?? text) : text,
						]),
					);
				}
			}
			weeklyErrors.value = found;
			const failed = Object.keys(found);
			const names = saved.map((s) => s.name);
			if (failed.length > 0) {
				problem(
					saved.length > 0 ? W.partialTitle : W.problemTitle,
					saved.length > 0 ? [W.weeklySaved(names), W.someSaved] : [],
				);
				focusMistakes(failed.length, `weekly-${failed.at(0) ?? ""}`);
				return;
			}
			ok = true;
			notice.value = { kind: "saved", title: W.weeklySavedTitle, lines: [W.weeklySaved(names), ...lines] };
			moveFocus("status");
		});
		return ok;
	};

	/** Saves "Don't ask about envelopes" for the household. Resolves true when it is saved (or already was). */
	const skipEnvelopes = async (): Promise<boolean> => {
		const current = data();
		if (current === undefined) return false;
		const skip = envelopeSkip(current.settings);
		if (skip.kind === "already") return true;
		if (skip.kind === "blocked") {
			problem(W.problemTitle, [skip.message]);
			moveFocus("status");
			return false;
		}
		const { request } = skip;
		let ok = false;
		await guarded(async () => {
			const { key, value, effectiveFrom, expected } = request;
			const id = `set|${key}|${value}|${expected}`;
			const result = await source.saveSetting(key, { requestId: idFor(id), value, effectiveFrom, expected });
			requestIds.delete(id);
			await refresh();
			if (result.kind === "saved") {
				ok = true;
				notice.value = { kind: "saved", title: W.envelopesSkippedTitle, lines: [W.envelopesSkipped] };
			} else {
				problem(result.kind === "stale" ? W.staleTitle : W.problemTitle, [
					result.kind === "stale" || result.kind === "unknown" ? result.message : W.bannerSkipFailed,
				]);
				moveFocus("status");
			}
		});
		return ok;
	};

	const addEnvelope = async (): Promise<boolean> => {
		const current = data();
		const form = envelope.value;
		if (current === undefined || form === undefined) return false;
		const checked = envelopeStepCheck(current.envelopes, form);
		if (!checked.ok) {
			batch(() => {
				envelopeErrors.value = checked.errors;
				notice.value = undefined;
			});
			focusMistakes(Object.keys(checked.errors).length, `env-${checked.first}`);
			return false;
		}
		envelopeErrors.value = {};
		let ok = false;
		await guarded(async () => {
			const id = `envelope|${JSON.stringify(checked.request)}`;
			const result = await source.saveEnvelope({ ...checked.request, requestId: idFor(id) });
			requestIds.delete(id);
			if (result.kind === "saved") {
				await refresh();
				batch(() => {
					envelope.value = blankEnvelopeStepInput(current.envelopes.today);
					notice.value = {
						kind: "saved",
						title: W.customAddedTitle,
						lines: [W.customAdded(checked.request.name), ...checked.warnings],
					};
				});
				moveFocus("status");
				ok = true;
			} else if (result.kind === "refused") {
				const found = envelopeStepErrorsOf(result.errors, form.name);
				batch(() => {
					envelopeErrors.value = found;
					notice.value = undefined;
				});
				focusMistakes(Object.keys(found).length, `env-${Object.keys(found).at(0) ?? "name"}`);
			} else {
				await refresh();
				problem(result.kind === "stale" ? W.staleTitle : W.problemTitle, [result.message]);
				moveFocus("status");
			}
		});
		return ok;
	};

	/** Fills the envelope form from one of the ideas. */
	const useStarter = (name: string): void => {
		const current = data();
		const found = STARTER_ENVELOPES.find((s) => s.name === name);
		if (current === undefined || found === undefined) return;
		batch(() => {
			envelope.value = starterEnvelopeInput(current.envelopes.today, found);
			envelopeErrors.value = {};
		});
		moveFocus("field:env-total");
	};

	// ---- typing ----

	const setPhone = (value: string): void => {
		batch(() => {
			phone.value = value;
			phoneErrors.value = {};
		});
	};
	const setPayday = <K extends keyof PaydayInput>(field: K, value: PaydayInput[K]): void => {
		batch(() => {
			payday.value = { ...payday.value, [field]: value };
			paydayErrors.value = without(paydayErrors.value, field);
		});
	};
	const setWeekly = (id: string, value: string): void => {
		batch(() => {
			weekly.value = { ...weekly.value, [id]: value };
			weeklyErrors.value = without(weeklyErrors.value, id);
		});
	};
	const setEnvelope = <K extends keyof EnvelopeStepInput>(field: K, value: EnvelopeStepInput[K]): void => {
		const form = envelope.value;
		if (form === undefined) return;
		batch(() => {
			envelope.value = { ...form, [field]: value };
			envelopeErrors.value = without(envelopeErrors.value, field);
		});
	};
	const setSetting = (key: string, value: string): void => {
		batch(() => {
			settingsText.value = { ...settingsText.value, [key]: value };
			settingsErrors.value = without(settingsErrors.value, key);
		});
	};

	/** The weekly envelopes the step shows, with what each holds. */
	const weeklyRows = (): readonly {
		readonly id: string;
		readonly name: string;
		readonly cents: number | null;
	}[] => {
		const current = data();
		return current === undefined
			? []
			: weeklyRecords(current.envelopes).map((e) => ({ id: e.id, name: e.name ?? "", cents: e.amountCents }));
	};

	return {
		bank,
		load,
		step,
		notice,
		focus,
		saving,
		phone,
		phoneErrors,
		payday,
		paydayErrors,
		weekly,
		weeklyErrors,
		envelope,
		envelopeErrors,
		settingsText,
		settingsErrors,
		facts,
		progress,
		weeklyRows,
		start,
		go,
		next,
		back,
		savePhone,
		saveSettings,
		addPayday,
		saveWeekly,
		skipEnvelopes,
		addEnvelope,
		useStarter,
		setPhone,
		setPayday,
		setWeekly,
		setEnvelope,
		setSetting,
		moveFocus,
	};
}

/** What the Household setup wizard is wired to. */
export type SetupController = ReturnType<typeof createSetupController>;
