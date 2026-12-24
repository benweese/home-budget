/**
 * The mock of the Christmas page's data (dev, the demo and tests only: nothing here is real, and nothing is stored anywhere but memory).
 * It answers what the Worker answers, with the SAME core code: a save is checked by `christmasSaveCheck`, a remove by
 * `christmasRemoveCheck`, a budget by `christmasBudgetCheck` and a close by `christmasCloseCheck`, all on the mock's own rows (a form that
 * isn't good comes back `refused` with core's words, a gift that changed since it was read `stale`, one that isn't there `gone`, a year
 * that is closed `closed`). The same request id answers the same and writes once; the same id for something else rejects with a 409.
 * Both people read and edit an open year; closing is the admin's (a Member's close rejects 403). The first season starts as
 * `?christmas=list|empty|over|closed` says (`empty` when nothing is said, so every other page reads the ordinary household).
 */

import {
	christmasBudgetCheck,
	christmasCloseCheck,
	christmasEntryRemoveCheck,
	christmasEntrySaveCheck,
	christmasRemoveCheck,
	christmasSaveCheck,
	dateInZone,
	upcomingChristmasYear,
	type ChristmasBudget,
	type ChristmasData,
	type ChristmasEntryRows,
	type ChristmasFields,
	type ChristmasFund,
	type ChristmasGift,
	type ChristmasPerson,
	type IsoDate,
	type ReceiptGiftChange,
	type ReceiptGiftSeason,
	type ReceiptGiftSource,
} from "@home-budget/core";
import type {
	ChristmasBudgetBody,
	ChristmasBudgetResult,
	ChristmasCloseBody,
	ChristmasCloseResult,
	ChristmasEntryBody,
	ChristmasEntryRemoveBody,
	ChristmasEntryRemoveResult,
	ChristmasEntryResult,
	ChristmasRemoveBody,
	ChristmasRemoveResult,
	ChristmasSaveBody,
	ChristmasSaveResult,
} from "@home-budget/core/wire";
import {
	christmasBudgetFixtures,
	christmasFundFixtures,
	christmasGiftFixtures,
	christmasPeopleFixtures,
	settings,
	type ChristmasScenario,
} from "@home-budget/mocks";
import { DataSourceError, type Role } from "./data-source.ts";

export interface MockChristmas {
	christmas(year?: number): Promise<ChristmasData>;
	saveChristmasGift(body: ChristmasSaveBody): Promise<ChristmasSaveResult>;
	removeChristmasGift(id: string, body: ChristmasRemoveBody): Promise<ChristmasRemoveResult>;
	setChristmasBudget(body: ChristmasBudgetBody): Promise<ChristmasBudgetResult>;
	closeChristmasYear(body: ChristmasCloseBody): Promise<ChristmasCloseResult>;
	saveChristmasEntry(body: ChristmasEntryBody): Promise<ChristmasEntryResult>;
	removeChristmasEntry(id: string, body: ChristmasEntryRemoveBody): Promise<ChristmasEntryRemoveResult>;
	/** A season with the receipt each gift was marked from (MR-507), for the mock of that write. */
	receiptGiftSeason(year: number): ReceiptGiftSeason;
	markReceiptGifts(year: number, receiptId: string, changes: readonly ReceiptGiftChange[]): void;
}

interface Season {
	gifts: readonly ChristmasGift[];
	budgets: readonly ChristmasBudget[];
	people: readonly ChristmasPerson[];
	closedOn?: IsoDate;
}

const USED = "That request id was already used for something else. Make a new request.";
const NOT_FOR_YOU = "Only an Admin can close a Christmas year.";

export function createMockChristmas(options: {
	readonly role: Role;
	readonly start: ChristmasScenario | undefined;
	readonly clock: Date;
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	readonly fail: () => Promise<never> | undefined;
}): MockChristmas {
	const { role, fail } = options;
	const today = dateInZone(options.clock, settings.timeZone);
	const first = upcomingChristmasYear(today);
	const funds: readonly ChristmasFund[] = christmasFundFixtures();
	const scenario = options.start ?? "empty";
	const seasons = new Map<number, Season>([
		[
			first,
			{
				gifts: christmasGiftFixtures(first, scenario, today),
				budgets: christmasBudgetFixtures(scenario),
				people: christmasPeopleFixtures(first, scenario),
				...(scenario === "closed" ? { closedOn: today } : {}),
			},
		],
	]);
	let made = 0;
	/** The receipt item each gift was marked from, by gift id. */
	const receiptOf = new Map<string, ReceiptGiftSource>();
	/** One memory of answers by request id for one kind of write: the same id answers the same, another request with it is a 409. */
	const memory = <T>() => {
		const seen = new Map<string, { readonly request: string; readonly result: T }>();
		return {
			replay: (requestId: string, request: string): T | undefined => {
				const earlier = seen.get(requestId);
				if (earlier === undefined) return undefined;
				if (earlier.request !== request) throw new DataSourceError(USED, { status: 409 });
				return earlier.result;
			},
			remember: (requestId: string, request: string, result: T): Promise<T> => {
				seen.set(requestId, { request, result });
				return Promise.resolve(result);
			},
		};
	};
	const saves = memory<ChristmasSaveResult>();
	const removes = memory<ChristmasRemoveResult>();
	const budgets = memory<ChristmasBudgetResult>();
	const closes = memory<ChristmasCloseResult>();
	const entries = memory<ChristmasEntryResult>();
	const entryRemoves = memory<ChristmasEntryRemoveResult>();

	const seasonOf = (year: number): Season => seasons.get(year) ?? { gifts: [], budgets: [], people: [] };
	const rowsOf = (year: number) => ({
		year,
		closed: seasonOf(year).closedOn !== undefined,
		gifts: seasonOf(year).gifts,
	});
	const giftOf = (id: string, fields: ChristmasFields): ChristmasGift => {
		const fund = fields.fundId === null ? undefined : funds.find((f) => f.id === fields.fundId);
		return {
			id,
			year: fields.year,
			recipient: fields.recipient,
			item: fields.item,
			...(fields.plannedCents === null ? {} : { plannedCents: fields.plannedCents }),
			...(fields.actualCents === null ? {} : { actualCents: fields.actualCents }),
			...(fields.buyer === null ? {} : { buyer: fields.buyer }),
			...(fields.store === null ? {} : { store: fields.store }),
			links: fields.links,
			wrapped: fields.wrapped,
			sent: fields.sent,
			...(fields.purchasedOn === null ? {} : { purchasedOn: fields.purchasedOn }),
			...(fields.note === null ? {} : { note: fields.note }),
			...(fund === undefined ? {} : { fundId: fund.id, fundName: fund.name }),
			archived: false,
		};
	};
	const entryRows = (year: number): ChristmasEntryRows => ({
		...rowsOf(year),
		people: seasonOf(year).people,
	});
	const put = (year: number, change: Partial<Season>): void => {
		seasons.set(year, { ...seasonOf(year), ...change });
	};

	return {
		receiptGiftSeason: (year) => ({ ...rowsOf(year), receiptOf }),
		markReceiptGifts: (year, receiptId, changes) => {
			const byId = new Map(changes.map((c) => [c.id, c.after]));
			for (const { id, lineKey } of changes) receiptOf.set(id, { receiptId, line: lineKey });
			put(year, {
				gifts: seasonOf(year).gifts.map((g) => {
					const fields = byId.get(g.id);
					return fields === undefined ? g : giftOf(g.id, fields);
				}),
			});
		},

		christmas: async (year = first) => {
			const failed = fail();
			if (failed !== undefined) return failed;
			const season = seasonOf(year);
			return {
				today,
				year,
				years: [...new Set([first, year, ...seasons.keys()])].toSorted((a, b) => b - a),
				...(season.closedOn === undefined ? {} : { closedOn: season.closedOn }),
				gifts: season.gifts,
				people: season.people,
				budgets: season.budgets,
				funds,
				viewerRole: role,
			};
		},

		saveChristmasGift: async (body) => {
			const failed = fail();
			if (failed !== undefined) return failed;
			const { requestId, ...request } = body;
			const key = JSON.stringify(["save", request]);
			const earlier = saves.replay(requestId, key);
			if (earlier !== undefined) return Promise.resolve(earlier);
			const checked = christmasSaveCheck(
				rowsOf(request.year),
				new Set(funds.map((f) => f.id)),
				request,
				today,
			);
			if (!checked.ok) {
				return Promise.resolve(
					checked.kind === "refused"
						? { kind: "refused", errors: checked.errors, first: checked.first }
						: { kind: checked.kind, message: checked.message },
				);
			}
			const { plan } = checked;
			if (plan.kind === "same") return Promise.resolve({ kind: "saved", id: plan.id, change: "same" });
			const season = seasonOf(request.year);
			if (plan.kind === "create") {
				made += 1;
				const id = `xmas-new-${String(made)}`;
				put(request.year, { gifts: [...season.gifts, giftOf(id, plan.fields)] });
				return saves.remember(requestId, key, { kind: "saved", id, change: "created" });
			}
			// Un-ticking bought forgets the receipt it was marked from.
			if (plan.fields.purchasedOn === null) receiptOf.delete(plan.id);
			put(request.year, {
				gifts: season.gifts.map((g) => (g.id === plan.id ? giftOf(g.id, plan.fields) : g)),
			});
			return saves.remember(requestId, key, { kind: "saved", id: plan.id, change: "edited" });
		},

		removeChristmasGift: async (id, body) => {
			const failed = fail();
			if (failed !== undefined) return failed;
			const key = JSON.stringify(["remove", id, body.year, body.basis]);
			const earlier = removes.replay(body.requestId, key);
			if (earlier !== undefined) return Promise.resolve(earlier);
			const checked = christmasRemoveCheck(rowsOf(body.year), { id, basis: body.basis });
			if (!checked.ok) return Promise.resolve({ kind: checked.kind, message: checked.message });
			const season = seasonOf(body.year);
			put(body.year, { gifts: season.gifts.map((g) => (g.id === id ? { ...g, archived: true } : g)) });
			return removes.remember(body.requestId, key, { kind: "removed" });
		},

		setChristmasBudget: async (body) => {
			const failed = fail();
			if (failed !== undefined) return failed;
			const key = JSON.stringify(["budget", body.year, body.buyer, body.cents]);
			const earlier = budgets.replay(body.requestId, key);
			if (earlier !== undefined) return Promise.resolve(earlier);
			const season = seasonOf(body.year);
			const checked = christmasBudgetCheck(rowsOf(body.year), season.budgets, body.buyer, body.cents);
			if (!checked.ok) return Promise.resolve({ kind: checked.kind, message: checked.message });
			if (!checked.same) {
				const others = season.budgets.filter((b) => b.buyer !== body.buyer);
				put(body.year, { budgets: [...others, { buyer: body.buyer, cents: body.cents }] });
			}
			return budgets.remember(body.requestId, key, { kind: "saved", same: checked.same });
		},

		saveChristmasEntry: async (body) => {
			const failed = fail();
			if (failed !== undefined) return failed;
			const { requestId, ...request } = body;
			const key = JSON.stringify(["entry", request]);
			const earlier = entries.replay(requestId, key);
			if (earlier !== undefined) return Promise.resolve(earlier);
			const checked = christmasEntrySaveCheck(entryRows(request.year), request);
			if (!checked.ok) {
				return Promise.resolve(
					checked.kind === "refused"
						? { kind: "refused", errors: checked.errors, first: checked.first }
						: { kind: checked.kind, message: checked.message },
				);
			}
			const { plan } = checked;
			if (plan.kind !== "create") return Promise.resolve({ kind: "saved", id: plan.id, change: "same" });
			made += 1;
			const id = `xmas-entry-${String(made)}`;
			const season = seasonOf(request.year);
			put(request.year, {
				people: [...season.people, { id, year: request.year, name: plan.entry.name }],
			});
			return entries.remember(requestId, key, { kind: "saved", id, change: "created" });
		},

		removeChristmasEntry: async (id, body) => {
			const failed = fail();
			if (failed !== undefined) return failed;
			const key = JSON.stringify(["entry-remove", id, body.list, body.year, body.basis]);
			const earlier = entryRemoves.replay(body.requestId, key);
			if (earlier !== undefined) return Promise.resolve(earlier);
			const checked = christmasEntryRemoveCheck(entryRows(body.year), {
				list: body.list,
				id,
				basis: body.basis,
			});
			if (!checked.ok) return Promise.resolve({ kind: checked.kind, message: checked.message });
			put(body.year, { people: seasonOf(body.year).people.filter((p) => p.id !== id) });
			return entryRemoves.remember(body.requestId, key, { kind: "removed" });
		},

		closeChristmasYear: async (body) => {
			const failed = fail();
			if (failed !== undefined) return failed;
			if (role !== "admin") return Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
			const key = JSON.stringify(["close", body.year]);
			const earlier = closes.replay(body.requestId, key);
			if (earlier !== undefined) return Promise.resolve(earlier);
			const checked = christmasCloseCheck(rowsOf(body.year));
			if (!checked.ok) return Promise.resolve({ kind: "already", message: checked.message });
			const season = seasonOf(body.year);
			const archive = new Set(checked.archiveIds);
			put(body.year, {
				gifts: season.gifts.map((g) => (archive.has(g.id) ? { ...g, archived: true } : g)),
				closedOn: today,
			});
			return closes.remember(body.requestId, key, {
				kind: "closed",
				keptCount: checked.keptCount,
				archivedCount: checked.archivedCount,
				words: checked.words,
			});
		},
	};
}
