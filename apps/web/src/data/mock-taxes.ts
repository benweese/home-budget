/**
 * The mock of the Taxes page's data (dev, the demo and tests only: nothing here is real, and nothing is stored anywhere but memory).
 * It answers what the Worker answers and uses the SAME core code: a write is checked again by `taxYearCheck`, `taxItemCheck`,
 * `taxValuesCheck` and `moveTaxStatus`, a new year is copied from the newest earlier one by `buildChecklist`, and the page is built by
 * `taxesPage` from the years as they stand. A write is applied the way the Worker applies it: ids come from the request id, the same
 * request id answers the same and writes once, the same id for something else rejects with a 409, a form changed since the page read
 * it is `stale`, a removed one is `gone`. The starting household comes from `?taxes=list|none|empty|done`.
 *
 * Like the Worker's audit, the audit here holds ids and words only: never a number, a name or a note.
 */

import {
	buildChecklist,
	dateInZone,
	TAX_YEAR_ASIDE_WORDS,
	taxYearAsideCheck,
	taxYearDeleteCheck,
	moveTaxStatus,
	parseTaxPrefill,
	taxPrefillInput,
	taxPrefillTargets,
	type TaxPrefillLine,
	parseIsoDate,
	taxesPage,
	taxesSnapshotFor,
	taxItemCheck,
	taxResultCheck,
	type TaxResult,
	taxValuesCheck,
	taxYearCheck,
	valuesFitItem,
	type TaxesSnapshot,
	type TaxItem,
	type TaxItemStatus,
	type TaxValues,
} from "@home-budget/core";
import {
	TAX_GONE_WORDS,
	TAX_REFUSED_WORDS,
	TAX_STALE_WORDS,
	TAX_YEAR_GONE_WORDS,
	type TaxYearAsideBody,
	type TaxesResponse,
	type TaxItemArchiveBody,
	type TaxItemCreateBody,
	type TaxItemEditBody,
	type TaxItemStatusBody,
	type TaxItemValuesBody,
	type TaxPrefillBody,
	type TaxPrefillResult,
	type TaxWriteField,
	type TaxWriteResult,
	type TaxYearCreateBody,
	type TaxYearEditBody,
	type TaxYearResultBody,
} from "@home-budget/core/wire";
import { shiftDay, taxesSnapshot, type TaxesScenario } from "@home-budget/mocks";
import { DataSourceError, type Role } from "./data-source.ts";

/** The Taxes page calls of the mock data source. */
export interface MockTaxes {
	taxes(taxYear?: number): Promise<TaxesResponse>;
	startTaxYear(body: TaxYearCreateBody): Promise<TaxWriteResult>;
	editTaxYear(body: TaxYearEditBody): Promise<TaxWriteResult>;
	saveTaxYearResult(body: TaxYearResultBody): Promise<TaxWriteResult>;
	addTaxItem(body: TaxItemCreateBody): Promise<TaxWriteResult>;
	editTaxItem(id: string, body: TaxItemEditBody): Promise<TaxWriteResult>;
	moveTaxItem(id: string, body: TaxItemStatusBody): Promise<TaxWriteResult>;
	saveTaxValues(id: string, body: TaxItemValuesBody): Promise<TaxWriteResult>;
	removeTaxItem(id: string, body: TaxItemArchiveBody): Promise<TaxWriteResult>;
	setTaxYearAside(body: TaxYearAsideBody): Promise<TaxWriteResult>;
	bringTaxYearBack(body: TaxYearAsideBody): Promise<TaxWriteResult>;
	deleteTaxYear(body: TaxYearAsideBody): Promise<TaxWriteResult>;
	proposeTaxPrefill(body: TaxPrefillBody): Promise<TaxPrefillResult>;
	/** What the Worker would write in the audit log, in order: fixed words and ids, never a number, a name or a note. */
	taxAudit(): readonly string[];
}

const USED = "That request id was already used for something else. Make a new request.";
const SAVED = "Saved.";
const NOT_FOR_YOU = "Only the admin can change the tax forms.";

interface HeldItem {
	readonly item: TaxItem;
	/** Counts up with each change: the form's `basis`. */
	readonly version: number;
	readonly removed: boolean;
}

interface HeldYear {
	readonly taxYear: number;
	readonly appointmentDate: string | undefined;
	/** What the return came to, once the admin has typed it. */
	readonly result: TaxResult | undefined;
	readonly version: number;
	/** Set aside: off the year list, read-only (MR-455). */
	readonly archived: boolean;
	/** False for a year only kept so "new this year" has something to compare with (the `done` household). */
	readonly listed: boolean;
	readonly items: readonly HeldItem[];
}

const itemBasis = (held: HeldItem): string => `v${String(held.version)}`;
const yearBasis = (held: HeldYear): string => `y${String(held.version)}`;

const heldOf = (items: readonly TaxItem[]): HeldItem[] =>
	items.map((item) => ({ item, version: 1, removed: false }));

/**
 * The made-up year of spending the demo's Bob reads: fictional Addams-household places, each with a few lines. The canned reply names
 * the three that fit the forms; core sums them, so the page sees exactly what it would see from the Worker.
 */
const lines = (taxYear: number): readonly TaxPrefillLine[] => {
	const line = (id: string, month: string, text: string, cents: number): TaxPrefillLine => ({
		id: `${text}-${id}`,
		date: `${String(taxYear)}-${month}-10`,
		text,
		amountCents: -cents,
	});
	return [
		...["01", "02", "03", "04", "05", "06"].map((m, i) => line(String(i), m, "Little Lynx Day Care", 52_000)),
		...["03", "09"].map((m, i) => line(String(i), m, "Lynx County Treasurer Vehicle Tax", 94_000)),
		...["01", "04", "07", "10"].map((m, i) => line(String(i), m, "Nest 529 Deposit", 62_500)),
		...["01", "02", "03"].map((m, i) => line(String(i), m, "Corner Grocer", 21_000 + i * 100)),
		...["02", "05"].map((m, i) => line(String(i), m, "Hemlock Hardware", 8_400 + i * 100)),
	];
};

/** The canned model's answer: the places it thinks belong to each form, by the refs it was shown. */
const CANNED_PREFILL: readonly { readonly form: string; readonly names: readonly string[] }[] = [
	{ form: "childcare", names: ["Little Lynx Day Care"] },
	{ form: "nest-529", names: ["Nest 529 Deposit"] },
	{ form: "ne-vehicle-tax", names: ["Lynx County Treasurer Vehicle Tax"] },
];

/** The years a scenario starts with: the shown one, and the one before it when the scenario compares with it. */
function startYears(snapshot: TaxesSnapshot, days: number): HeldYear[] {
	const years: HeldYear[] = [];
	const shown = snapshot.year;
	for (const taxYear of snapshot.years) {
		const own = shown?.taxYear === taxYear ? shown : undefined;
		const prior = shown?.priorItems !== undefined && taxYear === shown.taxYear - 1;
		years.push({
			taxYear,
			appointmentDate: own?.appointmentDate === undefined ? undefined : shiftDay(own.appointmentDate, days),
			result: own?.result,
			version: 1,
			archived: false,
			listed: true,
			items: heldOf(own?.items ?? (prior ? (shown.priorItems ?? []) : [])),
		});
	}
	if (shown?.priorItems !== undefined && !snapshot.years.includes(shown.taxYear - 1)) {
		years.push({
			taxYear: shown.taxYear - 1,
			appointmentDate: undefined,
			result: undefined,
			version: 1,
			archived: false,
			listed: false,
			items: heldOf(shown.priorItems),
		});
	}
	// The years set aside (the shown one, when it is, carries the items).
	for (const taxYear of snapshot.archivedYears ?? []) {
		const own = shown?.taxYear === taxYear ? shown : undefined;
		years.push({
			taxYear,
			appointmentDate: own?.appointmentDate === undefined ? undefined : shiftDay(own.appointmentDate, days),
			result: own?.result,
			version: 1,
			archived: true,
			listed: true,
			items: heldOf(own?.items ?? []),
		});
	}
	return years;
}

/** Builds the mock tax years, seeded by the `?taxes=` switch. */
export function createMockTaxes(options: {
	readonly role: Role;
	readonly start: TaxesScenario | undefined;
	readonly clock: Date;
	readonly timeZone: string;
	/** Whole days the public demo follows today by (0 for a scenario). */
	readonly days: number;
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	readonly fail: () => Promise<never> | undefined;
}): MockTaxes {
	const { role, fail, days } = options;
	const today = dateInZone(options.clock, options.timeZone);
	const seed = taxesSnapshot(options.start ?? "list");
	const people = seed.people;
	let years: readonly HeldYear[] = startYears(seed, days);
	const audit: string[] = [];
	const seen = new Map<string, { readonly request: string; readonly result: TaxWriteResult }>();

	const liveItems = (year: HeldYear): TaxItem[] => year.items.filter((h) => !h.removed).map((h) => h.item);
	const earlierOf = (taxYear: number): HeldYear | undefined =>
		years
			.filter((y) => y.taxYear < taxYear)
			.reduce<HeldYear | undefined>(
				(best, y) => (best === undefined || y.taxYear > best.taxYear ? y : best),
				undefined,
			);

	const guard = (): Promise<never> | undefined => {
		const failed = fail();
		if (failed !== undefined) return failed;
		if (role !== "admin") return Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
		return undefined;
	};

	const remember = (requestId: string, request: string, result: TaxWriteResult): TaxWriteResult => {
		seen.set(requestId, { request, result });
		return result;
	};

	/** The first answer this request id got, a 409 for the same id with something else, or undefined for a new press. */
	const replay = (requestId: string, request: string): TaxWriteResult | undefined => {
		const first = seen.get(requestId);
		if (first === undefined) return undefined;
		if (first.request !== request) throw new DataSourceError(USED, { status: 409 });
		return first.result;
	};

	const refused = (
		errors: Readonly<Partial<Record<TaxWriteField, string>>>,
		first: TaxWriteField | null,
	): TaxWriteResult => ({ result: "refused", message: TAX_REFUSED_WORDS, errors, first });
	const stale = (): TaxWriteResult => ({ result: "stale", message: TAX_STALE_WORDS });
	const itemGone = (): TaxWriteResult => ({ result: "gone", message: TAX_GONE_WORDS });
	const yearGone = (): TaxWriteResult => ({ result: "gone", message: TAX_YEAR_GONE_WORDS });
	const setAside = (): TaxWriteResult => ({
		result: "refused",
		message: TAX_YEAR_ASIDE_WORDS,
		errors: {},
		first: null,
	});

	const write = (run: () => TaxWriteResult): Promise<TaxWriteResult> => {
		try {
			return Promise.resolve(run());
		} catch (error) {
			return Promise.reject(error instanceof Error ? error : new Error("The mock write failed."));
		}
	};

	/** Finds the live item, its year, and where it is. */
	const find = (id: string): { readonly year: HeldYear; readonly held: HeldItem } | undefined => {
		for (const year of years) {
			const held = year.items.find((h) => h.item.id === id && !h.removed);
			if (held !== undefined) return { year, held };
		}
		return undefined;
	};

	const replaceItem = (id: string, next: (held: HeldItem) => HeldItem): void => {
		years = years.map((y) => ({ ...y, items: y.items.map((h) => (h.item.id === id ? next(h) : h)) }));
	};
	const replaceYear = (taxYear: number, next: (year: HeldYear) => HeldYear): void => {
		years = years.map((y) => (y.taxYear === taxYear ? next(y) : y));
	};

	return {
		taxes: (taxYear) => {
			const failed = fail();
			if (failed !== undefined) return failed;
			const listed = years.filter((y) => y.listed);
			const live = listed.filter((y) => !y.archived);
			// The newest live year is shown when none is asked for; a year set aside only when it is asked for.
			const newest = live.reduce<HeldYear | undefined>(
				(best, y) => (best === undefined || y.taxYear > best.taxYear ? y : best),
				undefined,
			);
			const shown = taxYear === undefined ? newest : listed.find((y) => y.taxYear === taxYear);
			const prior = shown === undefined ? undefined : earlierOf(shown.taxYear);
			const snapshot: TaxesSnapshot = {
				years: live.map((y) => y.taxYear),
				...(listed.some((y) => y.archived)
					? { archivedYears: listed.filter((y) => y.archived).map((y) => y.taxYear) }
					: {}),
				...(shown === undefined
					? {}
					: {
							year: {
								taxYear: shown.taxYear,
								...(shown.archived ? { archived: true } : {}),
								...(shown.appointmentDate === undefined
									? {}
									: { appointmentDate: parseIsoDate(shown.appointmentDate) }),
								...(shown.result === undefined ? {} : { result: shown.result }),
								items: liveItems(shown),
								...(prior === undefined ? {} : { priorItems: liveItems(prior) }),
							},
						}),
				people,
			};
			return Promise.resolve({
				// The page is worked out from the whole snapshot; a member's snapshot is then stripped of every box value, as the Worker does.
				snapshot: taxesSnapshotFor(snapshot, role),
				page: taxesPage(snapshot, role, today),
				items: Object.fromEntries(
					(shown?.items ?? []).filter((h) => !h.removed).map((h) => [h.item.id, { basis: itemBasis(h) }]),
				),
				yearMeta: shown === undefined ? null : { basis: yearBasis(shown) },
			});
		},

		startTaxYear: (body) =>
			guard() ??
			write(() => {
				const request = JSON.stringify(["year", body.taxYear, body.appointmentDate ?? ""]);
				const again = replay(body.requestId, request);
				if (again !== undefined) return again;
				const checked = taxYearCheck(
					{ taxYear: body.taxYear, appointmentDate: body.appointmentDate },
					years.map((y) => y.taxYear),
					today,
				);
				if (!checked.ok) return refused(checked.errors, checked.first);
				const earlier = earlierOf(checked.taxYear);
				const carried = earlier === undefined ? [] : buildChecklist(liveItems(earlier));
				years = [
					...years,
					{
						taxYear: checked.taxYear,
						appointmentDate: checked.appointmentDate,
						result: undefined,
						version: 1,
						archived: false,
						listed: true,
						items: carried.map((draft, n) => ({
							item: { ...draft, id: `tax-item-${body.requestId}-${String(n)}` },
							version: 1,
							removed: false,
						})),
					},
				];
				audit.push(`create tax-year-${body.requestId}`);
				return remember(body.requestId, request, {
					result: "saved",
					message: SAVED,
					taxYear: checked.taxYear,
				});
			}),

		editTaxYear: (body) =>
			guard() ??
			write(() => {
				const request = JSON.stringify(["year-edit", body.taxYear, body.basis, body.appointmentDate]);
				const again = replay(body.requestId, request);
				if (again !== undefined) return again;
				const held = years.find((y) => y.taxYear === body.taxYear && y.listed);
				if (held === undefined) return yearGone();
				if (held.archived) return setAside();
				if (yearBasis(held) !== body.basis) return stale();
				const checked = taxYearCheck(
					{ taxYear: body.taxYear, appointmentDate: body.appointmentDate },
					[],
					today,
				);
				if (!checked.ok) return refused(checked.errors, checked.first);
				replaceYear(body.taxYear, (y) => ({
					...y,
					appointmentDate: checked.appointmentDate,
					version: y.version + 1,
				}));
				audit.push(`update tax-year-${String(body.taxYear)}`);
				return remember(body.requestId, request, { result: "saved", message: SAVED, taxYear: body.taxYear });
			}),

		saveTaxYearResult: (body) =>
			guard() ??
			write(() => {
				const request = JSON.stringify([
					"year-result",
					body.taxYear,
					body.basis,
					body.result === null ? "clear" : "set",
				]);
				const again = replay(body.requestId, request);
				if (again !== undefined) return again;
				const held = years.find((y) => y.taxYear === body.taxYear && y.listed);
				if (held === undefined) return yearGone();
				if (held.archived) return setAside();
				if (yearBasis(held) !== body.basis) return stale();
				const checked = body.result === null ? undefined : taxResultCheck(body.result);
				if (checked !== undefined && !checked.ok) return refused(checked.errors, checked.first);
				const result = checked?.ok === true ? checked.result : undefined;
				replaceYear(body.taxYear, (y) => ({ ...y, result, version: y.version + 1 }));
				audit.push(`update tax-year-${String(body.taxYear)} result`);
				return remember(body.requestId, request, { result: "saved", message: SAVED, taxYear: body.taxYear });
			}),

		addTaxItem: (body) =>
			guard() ??
			write(() => {
				const request = JSON.stringify(["item-add", body.taxYear, body.item.formKind, body.item.holder]);
				const again = replay(body.requestId, request);
				if (again !== undefined) return again;
				const year = years.find((y) => y.taxYear === body.taxYear && y.listed);
				if (year === undefined) return yearGone();
				if (year.archived) return setAside();
				const checked = taxItemCheck(body.item, {
					peopleIds: people.map((p) => p.id),
					existing: liveItems(year),
				});
				if (!checked.ok) return refused(checked.errors, checked.first);
				const id = `tax-item-${body.requestId}`;
				const item: TaxItem = { ...checked.item, id, status: "expected", carriedFrom: false };
				replaceYear(body.taxYear, (y) => ({
					...y,
					items: [...y.items, { item, version: 1, removed: false }],
				}));
				audit.push(`create ${id}`);
				return remember(body.requestId, request, {
					result: "saved",
					message: SAVED,
					itemId: id,
					taxYear: body.taxYear,
				});
			}),

		editTaxItem: (id, body) =>
			guard() ??
			write(() => {
				const request = JSON.stringify(["item-edit", id, body.basis, body.item.formKind, body.item.holder]);
				const again = replay(body.requestId, request);
				if (again !== undefined) return again;
				const found = find(id);
				if (found === undefined) return itemGone();
				if (found.year.archived) return setAside();
				if (itemBasis(found.held) !== body.basis) return stale();
				if (body.item.formKind !== found.held.item.formKind) {
					return refused(
						{ formKind: "A form's kind can't be changed. Remove it and add the right one." },
						"formKind",
					);
				}
				const checked = taxItemCheck(body.item, {
					peopleIds: people.map((p) => p.id),
					existing: liveItems(found.year),
					exceptId: id,
				});
				if (!checked.ok) return refused(checked.errors, checked.first);
				replaceItem(id, (h) => ({
					...h,
					item: {
						...h.item,
						label: checked.item.label,
						holder: checked.item.holder,
						whereItLives: checked.item.whereItLives,
					},
					version: h.version + 1,
				}));
				audit.push(`update ${id}`);
				return remember(body.requestId, request, { result: "saved", message: SAVED, itemId: id });
			}),

		moveTaxItem: (id, body) =>
			guard() ??
			write(() => {
				const request = JSON.stringify(["status", id, body.basis, body.to]);
				const again = replay(body.requestId, request);
				if (again !== undefined) return again;
				const found = find(id);
				if (found === undefined) return itemGone();
				if (found.year.archived) return setAside();
				if (itemBasis(found.held) !== body.basis) return stale();
				const moved = moveTaxStatus(found.held.item, body.to);
				if (!moved.ok) return refused({ status: moved.message }, "status");
				const status: TaxItemStatus = moved.status;
				replaceItem(id, (h) => ({ ...h, item: { ...h.item, status }, version: h.version + 1 }));
				audit.push(`update ${id} status`);
				return remember(body.requestId, request, { result: "saved", message: SAVED, itemId: id });
			}),

		saveTaxValues: (id, body) =>
			guard() ??
			write(() => {
				const request = JSON.stringify(["values", id, body.basis, body.values.kind]);
				const again = replay(body.requestId, request);
				if (again !== undefined) return again;
				const found = find(id);
				if (found === undefined) return itemGone();
				if (found.year.archived) return setAside();
				if (itemBasis(found.held) !== body.basis) return stale();
				if (!valuesFitItem(found.held.item, body.values)) {
					return refused({ formKind: "These numbers are for another kind of form." }, "formKind");
				}
				const checked = taxValuesCheck(body.values);
				if (!checked.ok) return refused(checked.errors, checked.first);
				const values: TaxValues = checked.values;
				replaceItem(id, (h) => ({ ...h, item: { ...h.item, values }, version: h.version + 1 }));
				audit.push(`update ${id} values`);
				return remember(body.requestId, request, { result: "saved", message: SAVED, itemId: id });
			}),

		removeTaxItem: (id, body) =>
			guard() ??
			write(() => {
				const request = JSON.stringify(["archive", id, body.basis]);
				const again = replay(body.requestId, request);
				if (again !== undefined) return again;
				const found = find(id);
				if (found === undefined) return itemGone();
				if (found.year.archived) return setAside();
				if (itemBasis(found.held) !== body.basis) return stale();
				replaceItem(id, (h) => ({ ...h, removed: true, version: h.version + 1 }));
				audit.push(`archive ${id}`);
				return remember(body.requestId, request, { result: "saved", message: SAVED, itemId: id });
			}),

		setTaxYearAside: (body) =>
			guard() ??
			write(() => {
				const request = JSON.stringify(["year-set-aside", body.taxYear, body.basis]);
				const again = replay(body.requestId, request);
				if (again !== undefined) return again;
				const held = years.find((y) => y.taxYear === body.taxYear && y.listed);
				if (held === undefined) return yearGone();
				if (yearBasis(held) !== body.basis) return stale();
				const checked = taxYearAsideCheck("set-aside", held.archived);
				if (!checked.ok) return refused({ taxYear: checked.message }, "taxYear");
				replaceYear(body.taxYear, (y) => ({ ...y, archived: true, version: y.version + 1 }));
				audit.push(`archive tax-year-${String(body.taxYear)}`);
				return remember(body.requestId, request, { result: "saved", message: SAVED, taxYear: body.taxYear });
			}),

		bringTaxYearBack: (body) =>
			guard() ??
			write(() => {
				const request = JSON.stringify(["year-bring-back", body.taxYear, body.basis]);
				const again = replay(body.requestId, request);
				if (again !== undefined) return again;
				const held = years.find((y) => y.taxYear === body.taxYear && y.listed);
				if (held === undefined) return yearGone();
				if (yearBasis(held) !== body.basis) return stale();
				const checked = taxYearAsideCheck("bring-back", held.archived);
				if (!checked.ok) return refused({ taxYear: checked.message }, "taxYear");
				replaceYear(body.taxYear, (y) => ({ ...y, archived: false, version: y.version + 1 }));
				audit.push(`restore tax-year-${String(body.taxYear)}`);
				return remember(body.requestId, request, { result: "saved", message: SAVED, taxYear: body.taxYear });
			}),

		deleteTaxYear: (body) =>
			guard() ??
			write(() => {
				const request = JSON.stringify(["year-delete", body.taxYear, body.basis]);
				const again = replay(body.requestId, request);
				if (again !== undefined) return again;
				const held = years.find((y) => y.taxYear === body.taxYear && y.listed);
				if (held === undefined) return yearGone();
				if (yearBasis(held) !== body.basis) return stale();
				const checked = taxYearDeleteCheck(held.taxYear, held.archived, today);
				if (!checked.ok) return refused({ taxYear: checked.message }, "taxYear");
				years = years.filter((y) => y.taxYear !== body.taxYear);
				// The tombstone: the year number and the word, never a form, a label or a figure.
				audit.push(`delete tax-year-${String(body.taxYear)}`);
				return remember(body.requestId, request, { result: "saved", message: SAVED, taxYear: body.taxYear });
			}),

		proposeTaxPrefill: (body) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const year = years.find((y) => y.taxYear === body.taxYear && y.listed);
			const targets = taxPrefillTargets(year === undefined ? [] : liveItems(year).map((i) => i.formKind));
			const input = taxPrefillInput(lines(body.taxYear), body.taxYear);
			const empty: TaxPrefillResult = {
				kind: "proposal",
				taxYear: body.taxYear,
				proposals: [],
				dropped: 0,
				looked: 0,
				omitted: 0,
			};
			if (targets.length === 0) return Promise.resolve(empty);
			const refOf = (name: string): string => input.names.find((n) => n.name === name)?.ref ?? "";
			const reply = JSON.stringify({
				groups: CANNED_PREFILL.map((g) => ({ form: g.form, names: g.names.map(refOf) })),
			});
			const read = parseTaxPrefill(reply, input, targets);
			if (!read.ok) return Promise.resolve(empty);
			return Promise.resolve({
				kind: "proposal",
				taxYear: body.taxYear,
				proposals: read.proposals,
				dropped: read.dropped,
				looked: input.looked,
				omitted: input.omitted,
			});
		},
		taxAudit: () => audit,
	};
}
