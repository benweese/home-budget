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
	// The mock's Reconcile page already has a Didn't post item (the manicure).
	ensureDidntPost: () => Promise.resolve("entry-006"),
}));
