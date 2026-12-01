import type { PartnerHelp } from "@home-budget/core";
import { AppLink } from "../../components/AppLink.tsx";
import { Icon } from "../../components/Icon.tsx";
import { TextAdmin } from "../../components/TextAdmin.tsx";
import { APP_NAME } from "../../app-name.ts";
import { HelpSection } from "./HelpSection.tsx";
import { breaksSteps } from "./help-words.ts";

/**
 * "If <app> breaks": the same five steps, in order, on the Help page and the Emergency page. The text step carries
 * the admin's text link when there is one; the last step points to the Emergency page, except on that page.
 */
export function BreaksCard({ help, here }: { help: PartnerHelp; here: "help" | "emergency" }) {
	const steps = breaksSteps(help.admin.name, help.viewer.isAdmin);
	return (
		<HelpSection title={`If ${APP_NAME} breaks`} className="help-breaks" icon={<Icon name="alert" />}>
			<p>If the page will not load, or it looks wrong, do these in order.</p>
			<ol class="help-steps">
				{steps.map((step) => (
					<li key={step.id}>
						<strong>{step.title}</strong> {step.body}
						{step.id === "text" && help.textAdmin !== undefined && <TextAdmin text={help.textAdmin} />}
						{step.id === "plan" && here === "help" && (
							<>
								{" "}
								<AppLink href="/emergency" class="hb-footer-link">
									Open the Emergency page
								</AppLink>
							</>
						)}
					</li>
				))}
			</ol>
		</HelpSection>
	);
}
