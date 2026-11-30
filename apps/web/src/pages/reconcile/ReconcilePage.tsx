import { Banner } from "../../components/Banner.tsx";
import { AppLink } from "../../components/AppLink.tsx";
import type { Role } from "../../data/data-source.ts";

/**
 * `/reconcile`: the Reconcile page does not exist yet (a later phase), so the admin's "Reconcile" link lands on a
 * stub inside the shell. Only the admin gets even that; for anyone else it is a plain "Not available".
 */
export function ReconcilePage({ role }: { role: Role }) {
	if (role !== "admin") {
		return (
			<div class="route-note">
				<h1 class="page-title">Not available</h1>
				<p>This page isn't available to you.</p>
				<AppLink href="/" class="hb-footer-link">
					Go to the home page
				</AppLink>
			</div>
		);
	}
	return (
		<div class="route-note">
			<h1 class="page-title">Reconcile</h1>
			<Banner tone="info" title="Reconcile page: coming in a later phase">
				<p>The bank pulls still run on their schedule. This page will show them and let you run one.</p>
			</Banner>
			<AppLink href="/dashboard" class="hb-footer-link">
				Back to the dashboard
			</AppLink>
		</div>
	);
}
