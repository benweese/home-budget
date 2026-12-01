import { ADMIN_FALLBACK_NAME, type PartnerHelp } from "@home-budget/core";
import { APP_NAME } from "../../app-name.ts";
import { AnswerCard } from "../../components/AnswerCard.tsx";
import { AppLink } from "../../components/AppLink.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { TextAdmin } from "../../components/TextAdmin.tsx";
import { useLoaded } from "../../use-loaded.ts";
import { BreaksCard } from "./BreaksCard.tsx";
import { HelpSection } from "./HelpSection.tsx";
import { answerMeanings, buttonMeanings, factsOf, helpWords, linkWords, loadWords } from "./help-words.ts";

/** What the pages show until the admin's name is read, or when it can't be: the same words, "the admin", no text link. */
export const FALLBACK_HELP: PartnerHelp = {
	admin: { id: undefined, name: ADMIN_FALLBACK_NAME, known: false },
	viewer: { id: "", name: undefined, isAdmin: false },
};

export function Lines({ lines }: { lines: readonly string[] }) {
	return (
		<>
			{lines.map((line) => (
				<p key={line}>{line}</p>
			))}
		</>
	);
}

export function HelpBody({ help }: { help: PartnerHelp }) {
	const facts = factsOf(help, APP_NAME);
	const words = helpWords(facts);
	const links = linkWords(facts.role);
	return (
		<>
			<p class="help-intro">{words.intro}</p>

			<HelpSection title={words.answers.heading}>
				{answerMeanings(facts).map((answer) => (
					<AnswerCard
						key={answer.id}
						tone={answer.tone}
						icon={answer.icon}
						heading={answer.heading}
						level={3}
					>
						<Lines lines={answer.body} />
					</AnswerCard>
				))}
			</HelpSection>

			<HelpSection title={words.buttons.heading}>
				<dl class="help-terms">
					{buttonMeanings().map((item) => (
						<div key={item.term}>
							<dt>{item.term}</dt>
							<dd>
								<Lines lines={item.meaning} />
							</dd>
						</div>
					))}
				</dl>
			</HelpSection>

			<HelpSection title={words.outOfDate.heading}>
				<Lines lines={words.outOfDate.body} />
			</HelpSection>

			<HelpSection title={words.needsNote.heading}>
				<Lines lines={words.needsNote.body} />
			</HelpSection>

			<HelpSection title={words.ask.heading}>
				<Lines lines={words.ask.body} />
				{help.textAdmin !== undefined && facts.role === "member" && <TextAdmin text={help.textAdmin} />}
			</HelpSection>

			<HelpSection title={words.cannot.heading}>
				<p>{words.cannot.intro}</p>
				<ul class="help-list">
					{words.cannot.items.map((line) => (
						<li key={line}>{line}</li>
					))}
				</ul>
			</HelpSection>

			<BreaksCard help={help} here="help" />

			<nav class="help-more" aria-label={links.moreLabel}>
				<AppLink href="/emergency" class="hb-footer-link">
					{links.emergency}
				</AppLink>
				<AppLink href={links.backHref} class="hb-footer-link">
					{links.back}
				</AppLink>
			</nav>
		</>
	);
}

/**
 * The Help page. It reads the admin's name (and the text link) through `load`; the rest is fixed words, shown at once
 * with "the admin" until the name arrives. If the name can't be read the words stay, with a Try again (a Help page that
 * needs the app to be working would help nobody).
 */
export function HelpPage({ load }: { load: () => Promise<PartnerHelp> }) {
	const [state, retry] = useLoaded(load);
	const help = state.kind === "ready" ? state.value : FALLBACK_HELP;
	const text = loadWords(ADMIN_FALLBACK_NAME);
	return (
		<div class="help">
			<h1 class="page-title">{helpWords(factsOf(help, APP_NAME)).title}</h1>
			<LoadStatus state={state.kind} title={text.errorTitle} message={text.errorMessage} onRetry={retry} />
			<HelpBody help={help} />
		</div>
	);
}
