import { TAX_FORM_WORDS, type PrefillProposal } from "@home-budget/core";
import { useId } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { Money } from "../../components/Money.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { Suggest } from "./taxes-controller.ts";
import { TAXES_WORDS as W } from "./taxes-words.ts";

export interface TaxesSuggestProps {
	readonly suggest: Suggest;
	readonly onAsk: () => void;
	readonly onUse: (id: string) => void;
}

function ProposalCard({ proposal, onUse }: { proposal: PrefillProposal; onUse: (id: string) => void }) {
	const headingId = useId();
	return (
		<li class="card taxes-card taxes-suggestion" aria-labelledby={headingId} data-kind={proposal.kind}>
			<h4 id={headingId} class="taxes-name">
				{TAX_FORM_WORDS[proposal.kind].short}: {proposal.label}
			</h4>
			<p class="taxes-line">
				<Money cents={proposal.totalCents} plain />
			</p>
			<p class="taxes-line">{W.suggestLine(proposal.places.join(", "), proposal.lineCount)}</p>
			<p class="taxes-muted">{W.suggestTodo[proposal.kind]}</p>
			<Button
				variant="secondary"
				label={W.suggestUseLabel(proposal.label)}
				onPress={() => {
					onUse(proposal.id);
				}}
			>
				{W.suggestUse}
			</Button>
		</li>
	);
}

/** Admin only: ask Bob which places are the worksheet's no-form items. Proposes only; each card opens the form with its boxes filled in. */
export function TaxesSuggest({ suggest, onAsk, onUse }: TaxesSuggestProps) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	const asking = suggest.kind === "asking";
	const result = suggest.kind === "done" ? suggest.result : undefined;
	return (
		<section class="taxes-section taxes-suggest" aria-labelledby={labelledBy}>
			<h2 id={headingId}>{W.suggestHeading}</h2>
			<p class="taxes-muted">{W.suggestIntro}</p>
			<div class="taxes-add">
				<Button variant="secondary" onPress={onAsk} busy={asking}>
					{suggest.kind === "idle" ? W.suggestAsk : asking ? W.suggestAsking : W.suggestAgain}
				</Button>
			</div>
			<div tabIndex={-1} role="status" data-taxes-focus="suggest-status">
				{asking && <p class="taxes-working">{W.suggestAsking}</p>}
				{suggest.kind === "failed" && <Banner tone="bad" title={suggest.message} />}
				{result !== undefined && result.kind !== "proposal" && <Banner tone="caution" title={result.text} />}
				{result?.kind === "proposal" && (
					<>
						<p>{result.proposals.length === 0 ? W.suggestNone : W.suggestFound(result.proposals.length)}</p>
						{result.dropped > 0 && <p class="taxes-muted">{W.suggestDropped(result.dropped)}</p>}
						{result.omitted > 0 && <p class="taxes-muted">{W.suggestOmitted(result.omitted)}</p>}
					</>
				)}
			</div>
			{result?.kind === "proposal" && result.proposals.length > 0 && (
				<ul class="taxes-list">
					{result.proposals.map((proposal) => (
						<ProposalCard key={proposal.id} proposal={proposal} onUse={onUse} />
					))}
				</ul>
			)}
		</section>
	);
}
