import "@home-budget/ui-tokens/tokens.css";
import "@home-budget/ui-tokens/base.css";
// The same order as src/main.tsx: a page sheet can rely on coming after app.css (the shared .card).
import "../../src/app.css";
import "../../src/components/components.css";
import "../../src/pages/spend/spend.css";
import "../../src/pages/dashboard/dashboard.css";
import "../../src/pages/help/help.css";
import "../../src/pages/ledger/ledger.css";
import "../../src/pages/reconcile/reconcile.css";
import "../../src/pages/settings/settings.css";
import "../../src/pages/aliases/aliases.css";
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

afterEach(() => {
	for (const root of roots.splice(0)) {
		render(null, root);
		root.remove();
	}
});
