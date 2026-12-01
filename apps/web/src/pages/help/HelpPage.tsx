import { ADMIN_FALLBACK_NAME, type PartnerHelp } from "@home-budget/core";
import { APP_NAME } from "../../app-name.ts";
import { AnswerCard } from "../../components/AnswerCard.tsx";
import { AppLink } from "../../components/AppLink.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { TextAdmin } from "../../components/TextAdmin.tsx";
import { useLoaded } from "../../use-loaded.ts";
import { HelpSection } from "./HelpSection.tsx";
import { BreaksCard } from "./BreaksCard.tsx";
import { answerMeanings, buttonMeanings, helpSections, whoToAsk } from "./help-words.ts";

/** What the page shows when the admin's name could not be read: the same words, "the admin", and no text link. */
export const FALLBACK_HELP: PartnerHelp = {
	admin: { id: undefined, name: ADMIN_FALLBACK_NAME, known: false },
	viewer: { id: "", name: undefined, isAdmin: false },
};

export function HelpBody({ help }: { help: PartnerHelp }) {
	const admin = help.admin.name;
	const text = helpSections(admin);
	return (
		<>
			<p class="help-intro">{text.intro}</p>

			<HelpSection title="What each answer means">
				{answerMeanings(admin).map((answer) => (
					<AnswerCard
						key={answer.id}
						tone={answer.tone}
						icon={answer.icon}
						heading={answer.heading}
						level={3}
					>
						{answer.body.map((line) => (
							<p key={line}>{line}</p>
						))}
					</AnswerCard>
				))}
			</HelpSection>

			<HelpSection title="What the buttons do">
				<dl class="help-terms">
					{buttonMeanings().map((item) => (
						<div key={item.term}>
							<dt>{item.term}</dt>
							<dd>
								{item.meaning.map((line) => (
									<p key={line}>{line}</p>
								))}
							</dd>
						</div>
					))}
				</dl>
			</HelpSection>

			<HelpSection title={text.outOfDate.heading}>
				{text.outOfDate.body.map((line) => (
					<p key={line}>{line}</p>
				))}
			</HelpSection>

			<HelpSection title={text.needsNote.heading}>
				{text.needsNote.body.map((line) => (
					<p key={line}>{line}</p>
				))}
			</HelpSection>

			<HelpSection title="Who to ask">
				{whoToAsk(admin, help.viewer.isAdmin, help.textAdmin !== undefined).map((line) => (
					<p key={line}>{line}</p>
				))}
				{help.textAdmin !== undefined && <TextAdmin text={help.textAdmin} />}
			</HelpSection>

			<HelpSection title={text.cannot.heading}>
				<p>{`${APP_NAME} keeps the list and gives answers. It is not a bank.`}</p>
				<ul class="help-list">
					{text.cannot.items.map((line) => (
						<li key={line}>{line}</li>
					))}
				</ul>
			</HelpSection>

			<BreaksCard help={help} here="help" />

			<nav class="help-more" aria-label="More help">
				<AppLink href="/emergency" class="hb-footer-link">
					Emergency
				</AppLink>
				<AppLink href="/spend" class="hb-footer-link">
					Back to Can I spend this?
				</AppLink>
			</nav>
		</>
	);
}

/**
 * The Help page. It reads the admin's name (and the text link) through `load`; the rest is fixed words. While that
 * loads it says "Loading…"; if it can't load, the words still show with "the admin" and a Try again (a Help page that
 * needs the app to be working would help nobody).
 */
export function HelpPage({ load }: { load: () => Promise<PartnerHelp> }) {
	const [state, retry] = useLoaded(load);
	const help = state.kind === "ready" ? state.value : FALLBACK_HELP;
	return (
		<div class="help">
			<h1 class="page-title">Help</h1>
			<LoadStatus
				state={state.kind}
				title="Couldn't read the admin's name"
				message={`The words below still help. They say "${ADMIN_FALLBACK_NAME}" until the page can load.`}
				onRetry={retry}
			/>
			{state.kind !== "loading" && <HelpBody help={help} />}
		</div>
	);
}
