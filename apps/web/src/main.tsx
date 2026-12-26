import "@home-budget/ui-tokens/tokens.css";
import "@home-budget/ui-tokens/base.css";
import "./app.css";
import "./components/components.css";
import "./components/list-kit.css";
import "./components/section-index.css";
import "./pages/spend/spend.css";
import "./pages/dashboard/dashboard.css";
import "./pages/dashboard/insights.css";
import "./pages/help/help.css";
import "./pages/ledger/ledger.css";
import "./pages/ledger/find/find.css";
import "./pages/ledger/search/search.css";
import "./pages/reconcile/reconcile.css";
import "./pages/settings/settings.css";
import "./pages/setup/setup.css";
import "./pages/account/account.css";
import "./pages/report/report.css";
import "./pages/what-if/what-if.css";
import "./pages/aliases/aliases.css";
import "./pages/aliases/tidy.css";
import "./pages/cleanup/cleanup.css";
import "./pages/cards/cards.css";
import "./pages/tags/tags.css";
import "./pages/recurring/recurring.css";
import "./pages/settings/values.css";
import "./pages/envelopes/envelopes.css";
import "./pages/envelopes/weekly-amount.css";
import "./pages/envelopes/sale-events.css";
import "./pages/envelope-charges/envelope-charges.css";
import "./pages/money-movements/money-movements.css";
import "./pages/bob/bob.css";
import "./pages/flags/flags.css";
import "./pages/plans/plans.css";
import "./pages/debts/debts.css";
import "./pages/college/college.css";
import "./pages/retirement/retirement.css";
import "./pages/taxes/taxes.css";
import "./pages/christmas/christmas.css";
import "./pages/planned/planned.css";
import "./pages/reminders/reminders.css";
import "./pages/receipts/receipts.css";
import "./pages/year-review/year-review.css";
import "./pages/breakdown/breakdown.css";
import "./pages/recap/recap.css";
import "./pages/bill-calendar/bill-calendar.css";
import "./pages/bob/bob-dock.css";
import "./pages/rule-offer/rule-offer.css";
import { render } from "preact";
import { App } from "./App.tsx";
import { getDataSource } from "./data/index.ts";
import { loadOtherPages } from "./lazy-page.tsx";
import { removeLegacySidebarMemory } from "./legacy-storage.ts";

removeLegacySidebarMemory();
const root = document.getElementById("app");
if (root) render(<App />, root);

// The other pages, once the first one has what it needs (the demo's data is a file of its own), so they don't compete
// with it on a slow link (`lazy-page.tsx`). A failure here says nothing: the page that needs them asks again and shows
// the error itself.
getDataSource()
	.then(loadOtherPages)
	.catch(() => undefined);
