import { formatMoney, type AdminText } from "@home-budget/core";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { AnswerCard } from "../../components/AnswerCard.tsx";
import { Button } from "../../components/Button.tsx";
import { LinkButton } from "../../components/LinkButton.tsx";
import type { Checked, SpendController } from "./spend-controller.ts";

/** "Text Gomez" (an sms link when there's a number) and "Copy message" (on desktop widths, or when there's no link). */
function TextAdmin({ text }: { text: AdminText }) {
	const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
	const copyMessage = async (): Promise<void> => {
		try {
			await navigator.clipboard.writeText(text.message);
			setCopy("copied");
		} catch {
			// No clipboard (an insecure page, or a refusal): say so, the message is on screen to copy by hand.
			setCopy("failed");
		}
	};
	const copyClass = text.smsHref === undefined ? "" : "spend-copy--desktop";
	return (
		<div class="spend-text-admin">
			<div class="spend-actions">
				{text.smsHref !== undefined && <LinkButton href={text.smsHref}>{text.label}</LinkButton>}
				<span class={copyClass}>
					<Button
						variant="secondary"
						onPress={() => {
							void copyMessage();
						}}
					>
						Copy message
					</Button>
				</span>
			</div>
			<p class="hb-hint">Message: {text.message}</p>
			<p role="status" class="spend-copy-status">
				{copy === "copied" && "Message copied."}
				{copy === "failed" && "Couldn't copy. Select the message above and copy it."}
			</p>
		</div>
	);
}

/**
 * The answer: a card with the verdict in words and an icon, the reason, pull offers, "Text <admin>", and Add it.
 * Focus moves to the verdict heading when a new answer appears or a pull is chosen, so keyboard and
 * screen-reader users land on it (everything after it, down to Add it, follows in reading order).
 */
export function Result({ ctrl, checked }: { ctrl: SpendController; checked: Checked }) {
	const { view } = checked;
	const heading = useRef<HTMLHeadingElement>(null);
	useLayoutEffect(() => {
		heading.current?.focus();
	}, [checked.seq]);
	const adding = ctrl.adding.value;
	const confirming = ctrl.confirmingLog.value;
	// Add it turns into the "Already spent it?" question and back: keep focus with the person each way.
	const question = useRef<HTMLParagraphElement>(null);
	const addButton = useRef<HTMLButtonElement>(null);
	const backToAdd = useRef(false);
	useLayoutEffect(() => {
		if (confirming) question.current?.focus();
		else if (backToAdd.current) addButton.current?.focus();
		backToAdd.current = false;
	}, [confirming]);
	return (
		<div class="spend-result">
			<AnswerCard tone={view.tone} icon={view.icon} heading={view.heading} headingRef={heading}>
				<p>{view.reason}</p>
				{view.warnings.map((w) => (
					<p key={w} class="hb-hint">
						{w}
					</p>
				))}
				{view.offers.length > 0 && (
					<div class="spend-offers" role="group" aria-label="Move money from another envelope">
						{view.offers.map((offer) => (
							<Button
								key={offer.fromEnvelopeId}
								onPress={() => {
									ctrl.acceptPull(offer);
								}}
							>
								{`Yes, take ${formatMoney(offer.cents)} from ${offer.fromName} (${formatMoney(offer.fromLeftCents)} left)`}
							</Button>
						))}
						<Button variant="secondary" onPress={ctrl.declinePull}>
							No thanks
						</Button>
					</div>
				)}
				{view.textAdmin !== undefined && <TextAdmin text={view.textAdmin} />}
			</AnswerCard>
			{view.plan !== undefined && (
				<div class="card spend-add">
					<p>{view.plan.summary}</p>
					{confirming ? (
						<>
							<p ref={question} tabIndex={-1} class="spend-confirm">
								<strong>Already spent it? Log it anyway?</strong>
							</p>
							<div class="spend-actions">
								<Button
									onPress={() => {
										void ctrl.add(true);
									}}
								>
									{adding ? "Adding…" : "Log it anyway"}
								</Button>
								<Button
									variant="secondary"
									onPress={() => {
										backToAdd.current = true;
										ctrl.cancelLog();
									}}
								>
									Cancel
								</Button>
							</div>
						</>
					) : (
						<Button
							buttonRef={addButton}
							onPress={() => {
								void ctrl.add();
							}}
							unavailableReason={view.addProblems.join(" ")}
						>
							{adding ? "Adding…" : "Add it"}
						</Button>
					)}
				</div>
			)}
		</div>
	);
}
