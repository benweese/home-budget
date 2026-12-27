import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { EarlierPreview, RuleOfferController, RuleQuestion } from "./rule-offer-controller.ts";

/** What the "Always put X in Y?" offer is drawn from. */
export interface RuleOfferViewProps {
	readonly question: RuleQuestion | undefined;
	readonly applyEarlier: boolean;
	readonly busy: boolean;
	/** What ticking "Also apply to earlier entries" shows before Yes: counting, how many would change, or that it could not be counted. */
	readonly preview?: EarlierPreview | undefined;
	/** What the last answer said. */
	readonly said: string;
	/** Counters that move focus (to the question when it opens, to the status line after an answer). */
	readonly questionSeq: number;
	readonly saidSeq: number;
	readonly onApplyEarlier: (on: boolean) => void;
	readonly onYes: () => void;
	readonly onOnce: () => void;
}

/**
 * The offer after a fix: a labelled group (the question, the "also apply" box, Yes and Just this once) that is there until the
 * person answers (no timer), and a quiet status line that is on the page before it has words. Focus goes to the question when
 * it opens and to the status line after an answer, since the question is gone by then.
 *
 * The status line is a permanent, role-less `aria-live="polite"` container, always mounted (a live region that appears with its
 * words is often not announced), empty until there is an answer. It is not a `role="status"`: the Ledger's edit form counts on
 * exactly one. The count behind "Also apply to earlier entries" sits in its own permanent polite line inside the group and is
 * read with Yes (its description). A pressed Yes is `aria-disabled`, never `disabled`, so focus stays on it.
 */
export function RuleOfferView(props: RuleOfferViewProps) {
	const { question, said, preview } = props;
	const titleId = useId();
	const countId = useId();
	const labelledBy = useLabelledBy(titleId);
	const group = useRef<HTMLDivElement>(null);
	const status = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (props.questionSeq > 0) group.current?.focus();
	}, [props.questionSeq]);
	useLayoutEffect(() => {
		if (props.saidSeq > 0) status.current?.focus();
	}, [props.saidSeq]);
	return (
		<div class="rule-offer">
			{question !== undefined && (
				<div ref={group} role="group" aria-labelledby={labelledBy} tabIndex={-1} class="rule-offer-group">
					<p id={titleId} class="rule-offer-question">
						{question.question}
					</p>
					<CheckboxField
						label={question.applyLabel}
						hint={question.applyHint}
						checked={props.applyEarlier}
						onChange={props.onApplyEarlier}
					/>
					<p id={countId} class="rule-offer-count" aria-live="polite">
						{props.applyEarlier ? (preview?.words ?? "") : ""}
					</p>
					<div class="rule-offer-buttons">
						<Button
							busy={props.busy || (props.applyEarlier && preview?.kind === "counting")}
							{...(props.applyEarlier && preview !== undefined ? { describedBy: countId } : {})}
							onPress={props.onYes}
						>
							{question.yesLabel}
						</Button>
						<Button variant="secondary" busy={props.busy} onPress={props.onOnce}>
							{question.onceLabel}
						</Button>
					</div>
				</div>
			)}
			<div ref={status} tabIndex={-1} aria-live="polite" class="rule-offer-status">
				{said !== "" && <p>{said}</p>}
			</div>
		</div>
	);
}

/** The offer wired to a controller. */
export function RuleOffer({ ctrl }: { ctrl: RuleOfferController }) {
	return (
		<RuleOfferView
			question={ctrl.question.value}
			applyEarlier={ctrl.applyEarlier.value}
			preview={ctrl.preview.value}
			busy={ctrl.busy.value}
			said={ctrl.said.value}
			questionSeq={ctrl.questionSeq.value}
			saidSeq={ctrl.saidSeq.value}
			onApplyEarlier={ctrl.setApplyEarlier}
			onYes={() => {
				void ctrl.yes();
			}}
			onOnce={ctrl.once}
		/>
	);
}
