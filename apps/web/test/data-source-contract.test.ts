import { demoNow } from "@home-budget/mocks";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { describeDataSourceContract } from "./contract/data-source-contract.ts";

// The mock source against the contract: the same tests the API source passes in apps/worker.
describeDataSourceContract("the mock", () => ({
	open: (who) =>
		Promise.resolve(createMockDataSource({ as: who === "gomez" ? "admin" : "member", now: demoNow })),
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
}));
