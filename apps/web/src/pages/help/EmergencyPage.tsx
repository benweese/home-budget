import { ADMIN_FALLBACK_NAME, type PartnerHelp } from "@home-budget/core";
import type { Role } from "../../data/data-source.ts";
import { APP_NAME } from "../../app-name.ts";
import { AppLink } from "../../components/AppLink.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { BreaksCard } from "./BreaksCard.tsx";
import { HelpSection } from "./HelpSection.tsx";
import { emergencyWords, factsOf, linkWords, loadWords } from "./help-words.ts";
import { Lines } from "./HelpPage.tsx";
import { useHelp } from "./use-help.ts";

export function EmergencyBody({ help, role }: { help: PartnerHelp; role: Role | undefined }) {
	const facts = factsOf(help, APP_NAME);
	const words = emergencyWords(facts);
	const links = linkWords(role);
	return (
		<>
			<p class="help-intro">{words.intro}</p>
			<p class="help-intro help-safety">{words.safety}</p>

			<HelpSection title={words.steps.heading} className="help-section help-emergency">
				<ol class="help-steps">
					{words.steps.items.map((step) => (
						<li key={step}>{step}</li>
					))}
				</ol>
			</HelpSection>

			<HelpSection title={words.why.heading}>
				<Lines lines={words.why.body} />
			</HelpSection>

			<HelpSection title={words.cannot.heading}>
				<ul class="help-list">
					{words.cannot.items.map((line) => (
						<li key={line}>{line}</li>
					))}
				</ul>
			</HelpSection>

			<BreaksCard help={help} here="emergency" />

			<nav class="help-more" aria-label={links.moreLabel}>
				<AppLink href="/help" class="hb-footer-link">
					{links.help}
				</AppLink>
				<AppLink href={links.backHref} class="hb-footer-link">
					{links.back}
				</AppLink>
			</nav>
		</>
	);
}

/**
 * The Emergency page: what to do when the admin can't be reached, and where the household's emergency plan is kept. It
 * reads like the Help page (see `HelpPage`): fixed words, the name and who is looking read apart, nothing hidden when
 * either can't be read.
 */
export function EmergencyPage({
	load,
	loadRole,
}: {
	load: () => Promise<PartnerHelp>;
	loadRole: () => Promise<Role>;
}) {
	const { status, retry, help, role } = useHelp(load, loadRole);
	const text = loadWords(ADMIN_FALLBACK_NAME);
	return (
		<div class="help">
			<h1 class="page-title">{emergencyWords(factsOf(help, APP_NAME)).title}</h1>
			<LoadStatus state={status} title={text.errorTitle} message={text.errorMessage} onRetry={retry} />
			<EmergencyBody help={help} role={role} />
		</div>
	);
}
