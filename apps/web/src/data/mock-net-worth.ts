/**
 * The demo's Net worth card: the balances the other mock pages hold right now (so a debt typed on the Debts page moves it), with
 * the made-up month ends from `@home-budget/mocks`.
 */

import { netWorthView, type DashboardSnapshot, type IsoDate, type NetWorthView } from "@home-budget/core";
import { netWorthDemoInput } from "@home-budget/mocks";
import type { DataSource } from "./data-source.ts";

/** What the mock reads the balances from. */
export interface MockNetWorthParts {
	readonly dashboard: () => DashboardSnapshot;
	readonly debts: () => ReturnType<DataSource["debts"]>;
	readonly retirement: DataSource["retirement"];
	readonly college: DataSource["college"];
	readonly today: () => IsoDate;
	/** The mock's own failure switch. */
	readonly fail: () => Promise<never> | undefined;
}

/** The mock's `getNetWorth`. */
export function createMockNetWorth(parts: MockNetWorthParts): Pick<DataSource, "getNetWorth"> {
	return {
		getNetWorth: async (): Promise<NetWorthView> => {
			const failing = parts.fail();
			if (failing !== undefined) return failing;
			const [debts, retirement, college] = await Promise.all([
				parts.debts(),
				parts.retirement(),
				parts.college(),
			]);
			const dashboard = parts.dashboard();
			return netWorthView(
				netWorthDemoInput({
					today: parts.today(),
					checkingCents: dashboard.ledger.openingCents,
					...(dashboard.savings === undefined ? {} : { savingsCents: dashboard.savings.cents }),
					debts: debts.snapshot.debts,
					retirement: retirement.snapshot,
					college: college.snapshot.kids,
				}),
			);
		},
	};
}
