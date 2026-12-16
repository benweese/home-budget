import { afterEach, expect, test } from "vitest";
import { PATHS } from "../../src/paths.ts";
import { cameFrom, currentPath, navigate } from "../../src/router.ts";

// "Report a problem" is a row on the Account page, so the page a person was on is the one before the Account page.
afterEach(() => {
	cameFrom.value = undefined;
	navigate("/", { replace: true });
});

test("the page before this one is remembered", () => {
	navigate(PATHS.ledger);
	navigate(PATHS.spend);
	expect(cameFrom.value).toBe(PATHS.ledger);
});

test("going through the Account page keeps the page before it, not the Account page", () => {
	navigate(PATHS.ledger);
	navigate(PATHS.account);
	expect(cameFrom.value).toBe(PATHS.ledger);
	navigate(PATHS.report);
	expect(currentPath.value).toBe(PATHS.report);
	expect(cameFrom.value).toBe(PATHS.ledger);
});

test("a page after the Account page is remembered again for the next one", () => {
	navigate(PATHS.ledger);
	navigate(PATHS.account);
	navigate(PATHS.envelopes);
	navigate(PATHS.report);
	expect(cameFrom.value).toBe(PATHS.envelopes);
});

test("the same page twice does not replace it", () => {
	navigate(PATHS.ledger);
	navigate(PATHS.ledger);
	expect(cameFrom.value).toBe("/");
});
