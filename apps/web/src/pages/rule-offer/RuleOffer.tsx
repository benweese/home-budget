import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { RuleOfferController, RuleQuestion } from "./rule-offer-controller.ts";

export interface RuleOfferViewProps {
	readonly question: RuleQuestion | undefined;
	readonly applyEarlier: boolean;
	readonly busy: boolean;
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
 * it opens and to the status line after an answer, since the question is gone by then. Draws nothing when there is neither.
 */
export function RuleOfferView(props: RuleOfferViewProps) {
	const { question, said } = props;
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const group = useRef<HTMLDivElement>(null);
	const status = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (props.questionSeq > 0) group.current?.focus();
	}, [props.questionSeq]);
	useLayoutEffect(() => {
		if (props.saidSeq > 0) status.current?.focus();
	}, [props.saidSeq]);
	if (question === undefined && said === "") return null;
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
					<div class="rule-offer-buttons">
						<Button busy={props.busy} onPress={props.onYes}>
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
