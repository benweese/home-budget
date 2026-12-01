import type { AdminText } from "@home-budget/core";
import { useState } from "preact/hooks";
import { Button } from "./Button.tsx";
import { LinkButton } from "./LinkButton.tsx";

/** "Text Gomez" (an sms link when there's a number) and "Copy message" (on desktop widths, or when there's no link). */
export function TextAdmin({ text }: { text: AdminText }) {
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
