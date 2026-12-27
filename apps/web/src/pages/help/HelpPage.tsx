import { ADMIN_FALLBACK_NAME, type PartnerHelp } from "@home-budget/core";
import { useId } from "preact/hooks";
import type { Role } from "../../data/data-source.ts";
import { APP_NAME } from "../../app-name.ts";
import { AnswerCard } from "../../components/AnswerCard.tsx";
import { AppLink } from "../../components/AppLink.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { SectionIndex } from "../../components/SectionIndex.tsx";
import { TextAdmin } from "../../components/TextAdmin.tsx";
import { BreaksCard } from "./BreaksCard.tsx";
import { HelpSection } from "./HelpSection.tsx";
import {
	answerMeanings,
	buttonMeanings,
	factsOf,
	helpSections,
	helpWords,
	linkWords,
	loadWords,
	type HelpSectionId,
} from "./help-words.ts";
import { useHelp } from "./use-help.ts";

/** Each sentence as its own paragraph, as Help and Emergency set their words out. */
export function Lines({ lines }: { lines: readonly string[] }) {
	return (
		<>
			{lines.map((line) => (
				<p key={line}>{line}</p>
			))}
		</>
	);
}

/** The Help page's words for one person. */
export function HelpBody({ help }: { help: PartnerHelp; role: Role | undefined }) {
	const facts = factsOf(help, APP_NAME);
	const words = helpWords(facts);
	const links = linkWords();
	const prefix = useId();
	/** Each section's heading id: made once per page, so two copies on one screen (the tests) never share one. */
	const headingId = (id: HelpSectionId) => `${prefix}-${id}`;
	return (
		<>
			<p class="help-intro">{words.intro}</p>

			<SectionIndex
				heading={words.jumpTo}
				items={helpSections(facts).map((section) => ({ id: headingId(section.id), label: section.label }))}
				onPick={(id) => document.getElementById(id)?.focus()}
				row
			/>

			<HelpSection title={words.answers.heading} headingId={headingId("answers")}>
				<p>{words.answers.intro}</p>
				{answerMeanings(facts).map((answer) => (
					<AnswerCard
						key={answer.id}
						tone={answer.tone}
						icon={answer.icon}
						heading={answer.heading}
						level={3}
						example={words.answers.exampleLabel}
					>
						<Lines lines={answer.body} />
					</AnswerCard>
				))}
			</HelpSection>

			<HelpSection title={words.buttons.heading} headingId={headingId("buttons")}>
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

			<HelpSection title={words.outOfDate.heading} headingId={headingId("out-of-date")}>
				<Lines lines={words.outOfDate.body} />
			</HelpSection>

			<HelpSection title={words.needsNote.heading} headingId={headingId("needs-note")}>
				<Lines lines={words.needsNote.body} />
			</HelpSection>

			<HelpSection title={words.ask.heading} headingId={headingId("ask")}>
				<Lines lines={words.ask.body} />
				{help.textAdmin !== undefined && facts.role === "member" && <TextAdmin text={help.textAdmin} />}
			</HelpSection>

			<HelpSection title={words.cannot.heading} headingId={headingId("cannot")}>
				<p>{words.cannot.intro}</p>
				<ul class="help-list">
					{words.cannot.items.map((line) => (
						<li key={line}>{line}</li>
					))}
				</ul>
			</HelpSection>

			<BreaksCard help={help} here="help" headingId={headingId("breaks")} />

			<nav class="help-more" aria-label={links.moreLabel}>
				<AppLink href="/emergency" class="hb-footer-link">
					{links.emergency}
				</AppLink>
			</nav>
		</>
	);
}

/**
 * The Help page. It reads the admin's name (and the text link) through `load` and who is looking through `loadRole`; the
 * rest is fixed words, shown at once with "the admin" until the name arrives. If the name can't be read the words stay,
 * with a Try again (a Help page that needs the app to be working would help nobody). The admin's words and Back link
 * come from the session, so they hold while the name is loading or failed.
 */
export function HelpPage({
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
			<h1 class="page-title">{helpWords(factsOf(help, APP_NAME)).title}</h1>
			<LoadStatus state={status} title={text.errorTitle} message={text.errorMessage} onRetry={retry} />
			<HelpBody help={help} role={role} />
		</div>
	);
}
