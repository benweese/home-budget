/**
 * The Settings page's sections, as a pure plan: which key sits in which section, in what order, and what a "Find a setting"
 * search keeps. Core words each key and groups it its own way (`SETTING_GROUPS`); the page regroups them for the way people look:
 * Money, Bank, Jobs, People, Words the app looks for, Household, and the risky changes last. A key the plan doesn't know goes to
 * Household, so a setting added to core later still shows up, in a plain place, until it is given one.
 */

import { SETTING_GROUPS, SETTING_SPECS, type SettingRowView, type SettingsPageView } from "@home-budget/core";
import { PAGE_WORDS as P, SECTION_WORDS as W } from "./values-words.ts";

export type SectionId = "money" | "bank" | "jobs" | "people" | "words" | "household" | "christmas" | "risky";

/** The order the page shows them in. The risky changes are always last. */
export const SECTION_ORDER: readonly SectionId[] = [
	"money",
	"bank",
	"jobs",
	"people",
	"words",
	"household",
	"christmas",
	"risky",
];

/** Where each key the app reads is shown. A key that isn't here is shown in Household. */
const SECTION_OF_KEY: Readonly<Record<string, SectionId>> = {
	cushion: "money",
	escrow: "money",
	backup_fund_target: "money",
	add_sanity_cap: "money",
	sales_tax_place: "money",
	job_pull_hours: "bank",
	job_health_hour: "jobs",
	backup_hour: "jobs",
	roll_cap_days: "jobs",
	admin_phone: "people",
	discord_user_admin: "people",
	discord_user_member: "people",
	virtual_card_owner: "people",
	mortgage_words: "words",
	paycheck_words: "words",
	tag_aliases: "words",
	// Going live is the one everyday-looking value that is risky: it is shown with the other risky changes.
	reconcile_mode: "risky",
	time_zone: "household",
	hours_per_week: "household",
	christmas_fund_name: "christmas",
	christmas_tag_santa: "christmas",
	christmas_tag_family: "christmas",
	christmas_tag_fund: "christmas",
	christmas_tag_secret_santa: "christmas",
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

/** One line of the list of sections: what the section is called, a sum-up of what is in it, and whether something in it needs a look. */
export interface SectionEntry {
	readonly id: SectionId;
	readonly title: string;
	readonly summary: string;
	/** `missing`: a required setting has no value. `attention`: the page says so (a problem with the bank connection). */
	readonly flag: "missing" | "attention" | undefined;
}

/** How many of a section's settings the sum-up names before it says how many more there are. */
const SUMMARY_NAMED = 2;

/**
 * The line for one section in the list: the first two things in it (a fact the page knows counts as one, like the bank
 * connection) with their values, then "and N more". A search can leave a section nothing to sum up: it then says what the
 * section is for.
 */
export function sectionEntry(input: {
	readonly plan: SectionPlan;
	/** The settings the section draws now (after a search). */
	readonly shown: readonly SettingRowView[];
	/** The required settings with no value that are in this section. */
	readonly missing: readonly SettingRowView[];
	readonly fact?: string;
	readonly attention?: boolean;
}): SectionEntry {
	const { plan, shown, missing, fact, attention = false } = input;
	const named = shown.slice(0, fact === undefined ? SUMMARY_NAMED : SUMMARY_NAMED - 1);
	const parts = [
		...(fact === undefined ? [] : [fact]),
		...named.map((row) => P.summaryItem(row.label, row.currentText)),
	];
	const more = shown.length - named.length;
	const sum = parts.join(", ");
	const summary = parts.length === 0 ? plan.intro : more > 0 ? `${sum} ${P.summaryMore(more)}` : sum;
	return {
		id: plan.id,
		title: plan.title,
		summary,
		flag: missing.length > 0 ? "missing" : attention ? "attention" : undefined,
	};
}

/**
 * Which section is open. A form or a question being open holds its own section open (Back would hide it). Otherwise the one the
 * person chose, if a search hasn't taken it out of the list. Otherwise: a phone shows the list alone (none), a wide screen shows
 * the first beside the list.
 */
export function pickSection(input: {
	readonly available: readonly SectionId[];
	readonly chosen: SectionId | undefined;
	readonly holding: SectionId | undefined;
	readonly wide: boolean;
}): SectionId | undefined {
	const { available, chosen, holding, wide } = input;
	if (holding !== undefined && available.includes(holding)) return holding;
	if (chosen !== undefined && available.includes(chosen)) return chosen;
	return wide ? available.at(0) : undefined;
}

/** The section a form or a question is drawn in: a turn-off form is always in the risky section; every other one is under its own key. */
export function sectionHolding(
	rows: readonly SettingRowView[],
	editing: { readonly key: string; readonly mode: "change" | "off" | "edit" } | undefined,
	removingKey: string | undefined,
): SectionId | undefined {
	if (editing?.mode === "off") return "risky";
	const key = editing?.key ?? removingKey;
	if (key === undefined) return undefined;
	const row = rows.find((r) => r.key === key);
	return row === undefined ? undefined : sectionOf(row);
}
