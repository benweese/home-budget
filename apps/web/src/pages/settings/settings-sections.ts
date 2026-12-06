/**
 * The Settings page's sections, as a pure plan: which key sits in which section, in what order, and what a "Find a setting"
 * search keeps. Core words each key and groups it its own way (`SETTING_GROUPS`); the page regroups them for the way people look:
 * Money, Bank, Jobs, People, Words the app looks for, Household, and the risky changes last. A key the plan doesn't know goes to
 * Household, so a setting added to core later still shows up, in a plain place, until it is given one.
 */

import { SETTING_GROUPS, SETTING_SPECS, type SettingRowView, type SettingsPageView } from "@home-budget/core";
import { SECTION_WORDS as W } from "./values-words.ts";

export type SectionId = "money" | "bank" | "jobs" | "people" | "words" | "household" | "risky";

/** The order the page shows them in. The risky changes are always last. */
export const SECTION_ORDER: readonly SectionId[] = [
	"money",
	"bank",
	"jobs",
	"people",
	"words",
	"household",
	"risky",
];

/** Where each key the app reads is shown. A key that isn't here is shown in Household. */
const SECTION_OF_KEY: Readonly<Record<string, SectionId>> = {
	cushion: "money",
	escrow: "money",
	set_aside: "money",
	family_loan_owed: "money",
	family_lender_name: "money",
	add_sanity_cap: "money",
	job_pull_hours: "bank",
	job_health_hour: "jobs",
	backup_hour: "jobs",
	roll_cap_days: "jobs",
	admin_phone: "people",
	virtual_card_owner: "people",
	mortgage_words: "words",
	paycheck_words: "words",
	tag_aliases: "words",
	// Going live is the one everyday-looking value that is risky: it is shown with the other risky changes.
	reconcile_mode: "risky",
	time_zone: "household",
};

/** The key that turns on live bank writes: it has its own place in the risky section. */
export const RECONCILE_KEY = "reconcile_mode";

/** The core group of the bank's own wording: shown in "Words the app looks for", under a note of its own. */
const BANK_WORDS_GROUP = "bank-words";

export function sectionOf(row: Pick<SettingRowView, "key" | "group">): SectionId {
	if (row.group === BANK_WORDS_GROUP) return "words";
	return SECTION_OF_KEY[row.key] ?? "household";
}

export interface SectionPlan {
	readonly id: SectionId;
	readonly title: string;
	readonly intro: string;
	/** The settings, in the catalog's order. */
	readonly rows: readonly SettingRowView[];
	/** The bank's own wording (Words only), shown after `bankIntro`: changing one changes how every bank line is read. */
	readonly bankWords: readonly SettingRowView[];
	readonly bankIntro: string;
}

const catalogIndex = (key: string): number => {
	const found = SETTING_SPECS.findIndex((s) => s.key === key);
	return found === -1 ? SETTING_SPECS.length : found;
};

/** Every setting the page shows, in the catalog's order (the featured keys are no longer a group of their own). */
export function allRows(view: SettingsPageView): readonly SettingRowView[] {
	return [...view.featured, ...view.groups.flatMap((g) => g.rows)].sort(
		(a, b) => catalogIndex(a.key) - catalogIndex(b.key),
	);
}

/** What a search looks at: the name, what it does, the value now and what the app does while it has none. */
export function rowMatches(row: SettingRowView, find: string): boolean {
	const needle = find.trim().toLowerCase();
	if (needle === "") return true;
	return [row.label, row.help, row.currentText, row.fallbackText].some((text) =>
		text.toLowerCase().includes(needle),
	);
}

/** The sections in order, each with its settings. Every section is returned, empty or not (the page decides what to draw). */
export function planSections(view: SettingsPageView): readonly SectionPlan[] {
	const rows = allRows(view);
	const bankIntro = SETTING_GROUPS.find((g) => g.id === BANK_WORDS_GROUP)?.intro ?? "";
	return SECTION_ORDER.map((id) => {
		const own = rows.filter((r) => sectionOf(r) === id);
		return {
			id,
			title: W[id].title,
			intro: W[id].intro,
			rows: id === "words" ? own.filter((r) => r.group !== BANK_WORDS_GROUP) : own,
			bankWords: id === "words" ? own.filter((r) => r.group === BANK_WORDS_GROUP) : [],
			bankIntro: id === "words" ? bankIntro : "",
		};
	});
}
