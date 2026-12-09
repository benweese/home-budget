import type { PartnerHelp } from "@home-budget/core";
import { APP_NAME } from "../../app-name.ts";
import { AppLink } from "../../components/AppLink.tsx";
import { Icon } from "../../components/Icon.tsx";
import { TextAdmin } from "../../components/TextAdmin.tsx";
import { HelpSection } from "./HelpSection.tsx";
import { breaksWords, factsOf } from "./help-words.ts";

/**
 * "If <app> breaks": the same five steps, in order, on the Help page and the Emergency page. The text step carries
 * the admin's text link when there is one; the last step points to the Emergency page, except on that page.
 */
export function BreaksCard({
	help,
	here,
	headingId,
}: {
	help: PartnerHelp;
	here: "help" | "emergency";
	headingId?: string;
}) {
	const words = breaksWords(factsOf(help, APP_NAME));
	// The admin has no one to text (the card says what to check instead).
	const text = help.viewer.isAdmin ? undefined : help.textAdmin;
	return (
		<HelpSection
			title={words.title}
			className="help-breaks"
			icon={<Icon name="alert" />}
			headingId={headingId}
		>
			<p>{words.intro}</p>
			<ol class="help-steps">
				{words.steps.map((step) => (
					<li key={step.id}>
						<strong>{step.title}</strong> {step.body}
						{step.id === "text" && text !== undefined && <TextAdmin text={text} />}
						{step.id === "plan" && here === "help" && (
							<p class="help-step-link">
								<AppLink href="/emergency" class="hb-footer-link">
									{words.emergencyLink}
								</AppLink>
							</p>
						)}
					</li>
				))}
			</ol>
		</HelpSection>
	);
}
