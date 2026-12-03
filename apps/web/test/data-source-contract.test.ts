import { demoNow } from "@home-budget/mocks";
import { createMockDataSource, type MockDataSource } from "../src/data/mock-data-source.ts";
import { describeDataSourceContract } from "./contract/data-source-contract.ts";

// The mock source against the contract: the same tests the API source passes in apps/worker.
describeDataSourceContract("the mock", () => {
	// The admin source most recently opened: where the mock keeps what a press wrote.
	let lastAdmin: MockDataSource | undefined;
	return {
		ledger: true,
		open: (who) => {
			const source = createMockDataSource({ as: who === "gomez" ? "admin" : "member", now: demoNow });
			if (who === "gomez") lastAdmin = source;
			return Promise.resolve(source);
		},
		failing: () => Promise.resolve(createMockDataSource({ scenario: "error" })),
		// The mock's household already has Venmo payments that need a note.
		ensureNeedsNote: () => Promise.resolve(),
		// The mock's "over" household has Groceries $20 over for the week.
		openOverspent: () =>
			Promise.resolve({
				source: createMockDataSource({ scenario: "over", as: "member", now: demoNow }),
				envelopeId: "groceries",
			}),
		// The mock's Reconcile page already has two Didn't post items (the manicure, then the dividends).
		ensureDidntPost: (nth = 0) => Promise.resolve(nth === 0 ? "entry-006" : "entry-007"),
		// The manicure came from a weekly Monday item; the entry stands for Mon Nov 23, so the item ends on Sun Nov 22.
		ensureScheduledDidntPost: () =>
			Promise.resolve({
				entryId: "entry-006",
				recurringId: "recurring-manicure",
				lastDay: "2026-11-22",
				endDate: () =>
					Promise.resolve(
						lastAdmin?.reconcileWrites().find((w) => w.plan.endRecurring?.id === "recurring-manicure")?.plan
							.endRecurring?.on ?? null,
					),
			}),
		// The mock's Reconcile page already has one Drop this? item (the subscription box).
		ensureDropAsk: () => Promise.resolve("entry-008"),
	};
});
