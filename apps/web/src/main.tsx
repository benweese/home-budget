import "@home-budget/ui-tokens/tokens.css";
import "@home-budget/ui-tokens/base.css";
import "./app.css";
import "./components/components.css";
import "./pages/spend/spend.css";
import "./pages/dashboard/dashboard.css";
import "./pages/help/help.css";
import "./pages/ledger/ledger.css";
import "./pages/reconcile/reconcile.css";
import "./pages/settings/settings.css";
import "./pages/account/account.css";
import "./pages/aliases/aliases.css";
import "./pages/envelopes/envelopes.css";
import "./pages/money-movements/money-movements.css";
import { render } from "preact";
import { App } from "./App.tsx";

const root = document.getElementById("app");
if (root) render(<App />, root);
