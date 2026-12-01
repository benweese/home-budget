import { ADMIN_FALLBACK_NAME, type PartnerHelp } from "@home-budget/core";
import { APP_NAME } from "../../app-name.ts";
import { AppLink } from "../../components/AppLink.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { useLoaded } from "../../use-loaded.ts";
import { HelpSection } from "./HelpSection.tsx";
import { BreaksCard } from "./BreaksCard.tsx";
import { emergencyWords } from "./help-words.ts";
import { FALLBACK_HELP } from "./HelpPage.tsx";

export function EmergencyBody({ help }: { help: PartnerHelp }) {
	const words = emergencyWords(help.admin.name, APP_NAME);
	return (
		<>
			<p class="help-intro">{words.intro}</p>

			<HelpSection title={`If ${help.admin.name} cannot be reached`} className="help-section help-emergency">
				<ol class="help-steps">
					{words.steps.map((step) => (
						<li key={step}>{step}</li>
					))}
				</ol>
			</HelpSection>

			<HelpSection title="Why the vault, and not this page">
				{words.why.map((line) => (
					<p key={line}>{line}</p>
				))}
			</HelpSection>

			<HelpSection title="What this page cannot do">
				<ul class="help-list">
					{words.cannot.map((line) => (
						<li key={line}>{line}</li>
					))}
				</ul>
			</HelpSection>

			<BreaksCard help={help} here="emergency" />

			<nav class="help-more" aria-label="More help">
				<AppLink href="/help" class="hb-footer-link">
					Help
				</AppLink>
				<AppLink href="/spend" class="hb-footer-link">
					Back to Can I spend this?
				</AppLink>
			</nav>
		</>
	);
}

/** The Emergency page: what to do when the admin can't be reached, and where the household's emergency plan is kept. */
export function EmergencyPage({ load }: { load: () => Promise<PartnerHelp> }) {
	const [state, retry] = useLoaded(load);
	const help = state.kind === "ready" ? state.value : FALLBACK_HELP;
	return (
		<div class="help">
			<h1 class="page-title">Emergency</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't read the admin's name"
				message={`The words below still help. They say "${ADMIN_FALLBACK_NAME}" until the page can load.`}
				onRetry={retry}
			/>
			{state.kind !== "loading" && <EmergencyBody help={help} />}
		</div>
	);
}
