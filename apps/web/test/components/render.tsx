import "@home-budget/ui-tokens/tokens.css";
import "@home-budget/ui-tokens/base.css";
// The same order as src/main.tsx: a page sheet can rely on coming after app.css (the shared .card).
import "../../src/app.css";
import "../../src/components/components.css";
import "../../src/components/list-kit.css";
import "../../src/components/section-index.css";
import "../../src/pages/spend/spend.css";
import "../../src/pages/dashboard/dashboard.css";
import "../../src/pages/dashboard/insights.css";
import "../../src/pages/help/help.css";
import "../../src/pages/ledger/ledger.css";
import "../../src/pages/ledger/find/find.css";
import "../../src/pages/ledger/search/search.css";
import "../../src/pages/reconcile/reconcile.css";
import "../../src/pages/settings/settings.css";
import "../../src/pages/aliases/aliases.css";
import "../../src/pages/aliases/tidy.css";
import "../../src/pages/cleanup/cleanup.css";
import "../../src/pages/cards/cards.css";
import "../../src/pages/tags/tags.css";
import "../../src/pages/recurring/recurring.css";
import "../../src/pages/settings/values.css";
import "../../src/pages/envelopes/envelopes.css";
import "../../src/pages/envelopes/weekly-amount.css";
import "../../src/pages/envelopes/sale-events.css";
import "../../src/pages/envelope-charges/envelope-charges.css";
import "../../src/pages/money-movements/money-movements.css";
import "../../src/pages/bob/bob.css";
import "../../src/pages/flags/flags.css";
import "../../src/pages/plans/plans.css";
import "../../src/pages/debts/debts.css";
import "../../src/pages/college/college.css";
import "../../src/pages/retirement/retirement.css";
import "../../src/pages/taxes/taxes.css";
import "../../src/pages/christmas/christmas.css";
import "../../src/pages/planned/planned.css";
import "../../src/pages/year-review/year-review.css";
import "../../src/pages/recap/recap.css";
import "../../src/pages/bill-calendar/bill-calendar.css";
import "../../src/pages/bob/bob-dock.css";
import "../../src/pages/rule-offer/rule-offer.css";
import "../../src/pages/account/account.css";
import "../../src/pages/setup/setup.css";
import "../../src/pages/report/report.css";
import "../../src/pages/what-if/what-if.css";
import "../../src/app.css";
import { render, type ComponentChild } from "preact";
import { afterEach } from "vitest";

const roots: HTMLElement[] = [];

/** Renders into a fresh container in the real document; cleaned up after each test. */
export function mount(ui: ComponentChild): HTMLElement {
	const root = document.createElement("div");
	document.body.append(root);
	roots.push(root);
	render(ui, root);
	return root;
}

/** Takes down everything `mount` rendered (effects cleaned up, containers removed). Runs after each test by itself; call it earlier to stop a page before the test's own clean-up touches the router. */
export function unmountAll(): void {
	for (const root of roots.splice(0)) {
		render(null, root);
		root.remove();
	}
}

afterEach(unmountAll);

/** What the eye sees of an element: its text without the screen-reader-only words (`.visually-hidden`). */
export function visibleText(el: Element): string {
	const copy = el.cloneNode(true);
	if (!(copy instanceof Element)) throw new Error("not an element");
	for (const hidden of copy.querySelectorAll(".visually-hidden")) hidden.remove();
	return copy.textContent;
}

/** What a screen reader says of an element: its text without what is `aria-hidden`, whitespace tidied. */
export function spokenText(el: Element): string {
	const copy = el.cloneNode(true);
	if (!(copy instanceof Element)) throw new Error("not an element");
	for (const hidden of copy.querySelectorAll("[aria-hidden='true']")) hidden.remove();
	return copy.textContent.replace(/\s+/g, " ").trim();
}
