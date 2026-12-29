/**
 * What the wizard draws, as plain data: built from the controller's signals by {@link modelOf} for the page, and by hand (made-up
 * facts) for `/gallery` and the tests, so every state can be shown without a data source. The view decides nothing: the progress,
 * the fields and the words all come from core and `setup-words.ts`.
 */

import {
	setupSettingFields,
	type AvatarKey,
	type EnvelopeStepField,
	type EnvelopeStepInput,
	type PaydayErrors,
	type PaydayInput,
	type SetupPaycheck,
	type SetupProgress,
	type SetupSettingField,
	type SetupStepId,
	type SettingChoice,
} from "@home-budget/core";
import type { SimplefinStatus } from "@home-budget/core/wire";
import type { FocusTarget } from "../settings/settings-controller.ts";
import type { SettingsUi } from "../settings/SettingsPage.tsx";
import {
	SETTINGS_STEP_KEYS,
	type SetupController,
	type SetupFocus,
	type SetupNotice,
} from "./setup-controller.ts";

/** A person as the setup wizard lists them. */
export interface SetupPerson {
	readonly id: string;
	readonly name: string;
	readonly avatar: AvatarKey | null;
	readonly you: boolean;
}

/** A settings field with what is typed and its mistake. */
export interface SetupFieldView {
	readonly field: SetupSettingField;
	readonly value: string;
	readonly error: string | undefined;
}

/** One envelope's row on the weekly amounts step. */
export interface WeeklyRowView {
	readonly id: string;
	readonly name: string;
	readonly cents: number | null;
	readonly value: string;
	readonly error: string | undefined;
}

/** The bank step's connection panel needs the Settings page's own props. */
export interface BankView {
	readonly status: SimplefinStatus | undefined;
	readonly loading: boolean;
	readonly error: string | undefined;
	readonly ui: SettingsUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** Everything one step of the setup wizard shows. */
export interface SetupModel {
	readonly step: SetupStepId;
	readonly progress: SetupProgress;
	readonly people: readonly SetupPerson[];
	readonly choices: readonly SettingChoice[];
	readonly phone: SetupFieldView;
	readonly bank: BankView;
	readonly paychecks: readonly SetupPaycheck[];
	readonly payday: { readonly input: PaydayInput; readonly errors: PaydayErrors };
	readonly weekly: readonly WeeklyRowView[];
	readonly customCount: number;
	readonly envelope: {
		readonly input: EnvelopeStepInput;
		readonly errors: Readonly<Partial<Record<EnvelopeStepField, string>>>;
	};
	readonly settings: readonly SetupFieldView[];
	readonly otherMissing: readonly string[];
	readonly notice: SetupNotice | undefined;
	readonly saving: boolean;
	/** The list could not be read again after a write: what is drawn may be old. */
	readonly stale: boolean;
}

/** The actions the page's buttons and fields call. */
export interface SetupUi {
	readonly onGo: (step: SetupStepId) => void;
	readonly onBack: () => void;
	readonly onNext: () => void;
	readonly onSavePhoneNext: () => void;
	readonly onSaveSettingsNext: () => void;
	readonly onAddPayday: () => void;
	readonly onSaveWeekly: () => void;
	readonly onAddEnvelope: () => void;
	/** "Don't ask about envelopes": saved for the household, then on to the next step. */
	readonly onSkipEnvelopes: () => void;
	readonly onStarter: (name: string) => void;
	readonly onPhone: (value: string) => void;
	readonly onPayday: <K extends keyof PaydayInput>(field: K, value: PaydayInput[K]) => void;
	readonly onWeekly: (id: string, value: string) => void;
	readonly onEnvelope: <K extends keyof EnvelopeStepInput>(field: K, value: EnvelopeStepInput[K]) => void;
	readonly onSetting: (key: string, value: string) => void;
	readonly onPick: (focusId: string) => void;
}

/** The model for the page, from the controller. Undefined until the household has loaded. */
export function modelOf(ctrl: SetupController, bankUi: SettingsUi): SetupModel | undefined {
	const state = ctrl.load.value;
	const progress = ctrl.progress();
	const facts = ctrl.facts();
	const envelope = ctrl.envelope.value;
	if (state.kind !== "ready" || progress === undefined || facts === undefined || envelope === undefined) {
		return undefined;
	}
	const { data } = state;
	const fieldsOf = (
		keys: readonly string[],
		typed: Readonly<Record<string, string>>,
		errors: Readonly<Record<string, string>>,
	) =>
		setupSettingFields(data.settings, keys).map((field) => ({
			field,
			value: typed[field.key] ?? "",
			error: errors[field.key],
		}));
	const bankLoad = ctrl.bank.load.value;
	const phone = fieldsOf(["admin_phone"], { admin_phone: ctrl.phone.value }, ctrl.phoneErrors.value).at(0);
	if (phone === undefined) return undefined;
	return {
		step: ctrl.step.value,
		progress,
		people: data.settings.people.map((p) => ({
			id: p.value,
			name: p.label,
			avatar: data.avatars[p.value] ?? null,
			you: p.value === data.personId,
		})),
		choices: data.settings.people,
		phone,
		bank: {
			status: bankLoad.kind === "ready" ? bankLoad.status : undefined,
			loading: bankLoad.kind === "loading",
			error: bankLoad.kind === "error" ? bankLoad.message : undefined,
			ui: bankUi,
			focus: ctrl.bank.focusTarget.value,
			onRetry: () => {
				void ctrl.bank.start();
			},
		},
		paychecks: facts.paychecks,
		payday: { input: ctrl.payday.value, errors: ctrl.paydayErrors.value },
		weekly: ctrl.weeklyRows().map((row) => ({
			...row,
			value: ctrl.weekly.value[row.id] ?? "",
			error: ctrl.weeklyErrors.value[row.id],
		})),
		customCount: facts.customEnvelopes,
		envelope: { input: envelope, errors: ctrl.envelopeErrors.value },
		settings: fieldsOf(SETTINGS_STEP_KEYS, ctrl.settingsText.value, ctrl.settingsErrors.value),
		otherMissing: facts.otherMissing,
		notice: ctrl.notice.value,
		saving: ctrl.saving.value,
		stale: state.stale,
	};
}

/** The actions, wired to the controller. A step's "Save and next" moves on only when its save worked. */
export function uiOf(ctrl: SetupController): SetupUi {
	return {
		onGo: (step) => {
			ctrl.go(step);
		},
		onBack: ctrl.back,
		onNext: () => {
			ctrl.next();
		},
		onSavePhoneNext: () => {
			void ctrl.savePhone().then((ok) => {
				if (ok) ctrl.next(true);
			});
		},
		onSaveSettingsNext: () => {
			void ctrl.saveSettings().then((ok) => {
				if (ok) ctrl.next(true);
			});
		},
		onAddPayday: () => {
			void ctrl.addPayday();
		},
		onSaveWeekly: () => {
			void ctrl.saveWeekly();
		},
		onSkipEnvelopes: () => {
			void ctrl.skipEnvelopes().then((ok) => {
				if (ok) ctrl.next(true);
			});
		},
		onAddEnvelope: () => {
			void ctrl.addEnvelope();
		},
		onStarter: ctrl.useStarter,
		onPhone: ctrl.setPhone,
		onPayday: ctrl.setPayday,
		onWeekly: ctrl.setWeekly,
		onEnvelope: ctrl.setEnvelope,
		onSetting: ctrl.setSetting,
		onPick: ctrl.moveFocus,
	};
}

export type { SetupFocus };
