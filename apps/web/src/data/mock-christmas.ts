/**
 * The mock of the Christmas page's data (dev, the demo and tests only: nothing here is real, and nothing is stored anywhere but memory).
 * It answers what the Worker answers, with the SAME core code: a save is checked by `christmasSaveCheck`, a remove by
 * `christmasRemoveCheck`, a budget by `christmasBudgetCheck` and a close by `christmasCloseCheck`, all on the mock's own rows (a form that
 * isn't good comes back `refused` with core's words, a gift that changed since it was read `stale`, one that isn't there `gone`, a year
 * that is closed `closed`). The same request id answers the same and writes once; the same id for something else rejects with a 409.
 * Both people read and edit an open year; closing is the admin's (a Member's close rejects 403). The first season starts as
 * `?christmas=list|empty|over|closed|tagged` says (`empty` when nothing is said, so every other page reads the ordinary household).
 */

import {
	activeBuyerIds,
	christmasBudgetCheck,
	christmasBuyerArchiveCheck,
	christmasBuyerSaveCheck,
	christmasBuyerTags,
	christmasCloseCheck,
	christmasTaggedCents,
	christmasEntryRemoveCheck,
	christmasEntrySaveCheck,
	christmasRemoveCheck,
	christmasSaveCheck,
	dateInZone,
	daysUntilChristmas,
	parseIsoDate,
	upcomingChristmasYear,
	type ChristmasBudget,
	type ChristmasBuyerInfo,
	type TagWord,
	type ChristmasCard,
	type ChristmasData,
	type ChristmasEntry,
	type ChristmasEntryRows,
	type ChristmasFields,
	type ChristmasFund,
	type ChristmasGift,
	type ChristmasPerson,
	type ChristmasPlanItem,
	type ChristmasTaggedLine,
	type IsoDate,
	type ReceiptGiftChange,
	type ReceiptGiftSeason,
	type ReceiptGiftSource,
	christmasBuyersFor,
} from "@home-budget/core";
import type {
	ChristmasBudgetBody,
	ChristmasBudgetResult,
	ChristmasBuyerArchiveBody,
	ChristmasBuyerArchiveResult,
	ChristmasBuyerBody,
	ChristmasBuyerResult,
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
	christmasBuyerFixtures,
	christmasCardFixtures,
	christmasFundFixtures,
	christmasGiftFixtures,
	christmasPeopleFixtures,
	christmasPlanFixtures,
	christmasTaggedLineFixtures,
	settings,
	showcaseLastChristmas,
	showcaseNextChristmas,
	type ChristmasScenario,
} from "@home-budget/mocks";
import { DataSourceError, type Role } from "./data-source.ts";

/** The Christmas page calls of the mock data source. */
export interface MockChristmas {
	christmas(year?: number): Promise<ChristmasData>;
	saveChristmasGift(body: ChristmasSaveBody): Promise<ChristmasSaveResult>;
	removeChristmasGift(id: string, body: ChristmasRemoveBody): Promise<ChristmasRemoveResult>;
	setChristmasBudget(body: ChristmasBudgetBody): Promise<ChristmasBudgetResult>;
	closeChristmasYear(body: ChristmasCloseBody): Promise<ChristmasCloseResult>;
	saveChristmasEntry(body: ChristmasEntryBody): Promise<ChristmasEntryResult>;
	removeChristmasEntry(id: string, body: ChristmasEntryRemoveBody): Promise<ChristmasEntryRemoveResult>;
	saveChristmasBuyer(body: ChristmasBuyerBody): Promise<ChristmasBuyerResult>;
	setChristmasBuyerRemoved(id: string, body: ChristmasBuyerArchiveBody): Promise<ChristmasBuyerArchiveResult>;
	/** Every buyer's tag (MR-531), for the mock of the debts. */
	christmasTags(): readonly string[];
	/** A season with the receipt each gift was marked from (MR-507), for the mock of that write. */
	receiptGiftSeason(year: number): ReceiptGiftSeason;
	markReceiptGifts(year: number, receiptId: string, changes: readonly ReceiptGiftChange[]): void;
}

interface Season {
	gifts: readonly ChristmasGift[];
	budgets: readonly ChristmasBudget[];
	people: readonly ChristmasPerson[];
	plans: readonly ChristmasPlanItem[];
	closedOn?: IsoDate;
}

const USED = "That request id was already used for something else. Make a new request.";
const NOT_FOR_YOU = "Only an Admin can close a Christmas year.";
const BUYERS_NOT_FOR_YOU = "Only an Admin can change who buys Christmas gifts.";

/** Builds the mock Christmas store, seeded by the `?christmas=` switch. */
export function createMockChristmas(options: {
	readonly role: Role;
	readonly start: ChristmasScenario | undefined;
	readonly clock: Date;
	/** The public demo: months before Christmas it shows early ideas for the next one, with the last one wrapped up. */
	readonly showcase?: boolean;
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	readonly fail: () => Promise<never> | undefined;
	/** The words notes already give a meaning, for a buyer's tag. */
	readonly tagWords: () => readonly TagWord[];
	/** The Ledger's lines this viewer may read. */
	readonly ledgerLines: () => readonly ChristmasTaggedLine[];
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
				plans: christmasPlanFixtures(first, scenario),
				...(scenario === "closed" ? { closedOn: today } : {}),
			},
		],
	]);
	// A list of seven gifts "bought" eleven months early would look wrong, so the filled demo splits it in two.
	const offSeason = options.showcase === true && scenario === "list" && daysUntilChristmas(today) > 90;
	if (offSeason) {
		const last = first - 1;
		seasons.set(last, {
			gifts: showcaseLastChristmas(last),
			budgets: christmasBudgetFixtures(scenario),
			people: christmasPeopleFixtures(last, scenario),
			plans: christmasPlanFixtures(last, scenario),
			closedOn: parseIsoDate(`${String(last)}-12-26`),
		});
		seasons.set(first, {
			gifts: showcaseNextChristmas(first, today),
			budgets: christmasBudgetFixtures(scenario),
			people: [],
			plans: [],
		});
	}
	// The card list stands from year to year.
	let cards: readonly ChristmasCard[] = christmasCardFixtures(offSeason ? first - 1 : first, scenario);
	let made = 0;
	/** The buyer list, removed buyers included. */
	let buyers: readonly ChristmasBuyerInfo[] = christmasBuyerFixtures(scenario);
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
	const buyerSaves = memory<ChristmasBuyerResult>();
	const buyerArchives = memory<ChristmasBuyerArchiveResult>();

	const seasonOf = (year: number): Season =>
		seasons.get(year) ?? { gifts: [], budgets: [], people: [], plans: [] };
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
		today,
		people: seasonOf(year).people,
		cards,
		plans: seasonOf(year).plans,
		buyerIds: activeBuyerIds(buyers),
	});
	const put = (year: number, change: Partial<Season>): void => {
		seasons.set(year, { ...seasonOf(year), ...change });
	};
	/** The list with `item` in place of the one with its id, or added at the end. */
	const withItem = <T extends { readonly id: string }>(list: readonly T[], item: T): readonly T[] =>
		list.some((other) => other.id === item.id)
			? list.map((other) => (other.id === item.id ? item : other))
			: [...list, item];
	const putEntry = (year: number, id: string, entry: ChristmasEntry, sentYear: number | null): void => {
		const season = seasonOf(year);
		switch (entry.list) {
			case "person":
				put(year, { people: withItem(season.people, { id, year, name: entry.name }) });
				return;
			case "card":
				cards = withItem(cards, {
					id,
					name: entry.name,
					delivery: entry.delivery,
					...(entry.address === null ? {} : { address: entry.address }),
					...(entry.fromBuyer === null ? {} : { fromBuyer: entry.fromBuyer }),
					...(entry.note === null ? {} : { note: entry.note }),
					...(sentYear === null ? {} : { sentYear }),
				});
				return;
			case "plan":
				put(year, {
					plans: withItem(season.plans, {
						id,
						year,
						day: entry.day,
						...(entry.time === null ? {} : { time: entry.time }),
						what: entry.what,
						done: entry.done,
					}),
				});
		}
	};
	const dropEntry = (year: number, list: ChristmasEntry["list"], id: string): void => {
		const season = seasonOf(year);
		const keep = <T extends { readonly id: string }>(items: readonly T[]): readonly T[] =>
			items.filter((item) => item.id !== id);
		if (list === "person") put(year, { people: keep(season.people) });
		else if (list === "card") cards = keep(cards);
		else put(year, { plans: keep(season.plans) });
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
			const tags = Object.fromEntries(buyers.flatMap((b) => (b.tag === undefined ? [] : [[b.id, b.tag]])));
			const tagged = christmasTaggedCents(
				[...(scenario === "tagged" ? christmasTaggedLineFixtures(first) : []), ...options.ledgerLines()],
				tags,
				year,
			);
			return {
				buyers: christmasBuyersFor(role, buyers),
				...(Object.keys(tags).length === 0 ? {} : { tagged }),
				today,
				year,
				years: [...new Set([first, year, ...seasons.keys()])].toSorted((a, b) => b - a),
				...(season.closedOn === undefined ? {} : { closedOn: season.closedOn }),
				gifts: season.gifts,
				people: season.people,
				cards,
				plans: season.plans,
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
				activeBuyerIds(buyers),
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
			const checked = christmasBudgetCheck(
				rowsOf(body.year),
				season.budgets,
				activeBuyerIds(buyers),
				body.buyer,
				body.cents,
			);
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
			if (plan.kind === "same") return Promise.resolve({ kind: "saved", id: plan.id, change: "same" });
			if (plan.kind === "edit") {
				putEntry(request.year, plan.id, plan.entry, plan.sentYear);
				return entries.remember(requestId, key, { kind: "saved", id: plan.id, change: "edited" });
			}
			made += 1;
			const id = `xmas-entry-${String(made)}`;
			putEntry(request.year, id, plan.entry, plan.sentYear);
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
			dropEntry(body.year, body.list, id);
			return entryRemoves.remember(body.requestId, key, { kind: "removed" });
		},

		christmasTags: () => christmasBuyerTags(buyers),

		saveChristmasBuyer: async (body) => {
			const failed = fail();
			if (failed !== undefined) return failed;
			if (role !== "admin") {
				return Promise.reject(new DataSourceError(BUYERS_NOT_FOR_YOU, { status: 403 }));
			}
			const { requestId, ...request } = body;
			const key = JSON.stringify(["buyer", request]);
			const earlier = buyerSaves.replay(requestId, key);
			if (earlier !== undefined) return Promise.resolve(earlier);
			const checked = christmasBuyerSaveCheck(buyers, options.tagWords(), request);
			if (!checked.ok) {
				return Promise.resolve(
					checked.kind === "refused"
						? { kind: "refused", errors: checked.errors, first: checked.first }
						: { kind: checked.kind, message: checked.message },
				);
			}
			const { plan } = checked;
			const warnings = [...checked.warnings];
			if (plan.kind === "same") {
				return Promise.resolve({ kind: "saved", id: plan.id, change: "same", warnings });
			}
			if (plan.kind === "create") made += 1;
			const id = plan.kind === "create" ? `buyer-new-${String(made)}` : plan.id;
			buyers = withItem(buyers, {
				id,
				name: plan.name,
				...(plan.tag === null ? {} : { tag: plan.tag }),
				archived: false,
			});
			return buyerSaves.remember(requestId, key, {
				kind: "saved",
				id,
				change: plan.kind === "create" ? "created" : "edited",
				warnings,
			});
		},

		setChristmasBuyerRemoved: async (id, body) => {
			const failed = fail();
			if (failed !== undefined) return failed;
			if (role !== "admin") {
				return Promise.reject(new DataSourceError(BUYERS_NOT_FOR_YOU, { status: 403 }));
			}
			const key = JSON.stringify(["buyer-archive", id, body.basis, body.archived]);
			const earlier = buyerArchives.replay(body.requestId, key);
			if (earlier !== undefined) return Promise.resolve(earlier);
			const checked = christmasBuyerArchiveCheck(buyers, { id, ...body });
			if (!checked.ok) return Promise.resolve({ kind: checked.kind, message: checked.message });
			if (checked.same) return Promise.resolve({ kind: "saved" });
			buyers = buyers.map((b) => (b.id === id ? { ...b, archived: body.archived } : b));
			return buyerArchives.remember(body.requestId, key, { kind: "saved" });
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
