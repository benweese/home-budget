import type { BobLink as Link } from "@home-budget/core";
import { LinkButton } from "../../components/LinkButton.tsx";

/**
 * The link under a Bob answer that has one ("Open in What if"): a native link to a page of the app, drawn as a button-sized target
 * (`LinkButton`). Its path and label come from core (`BobLink`), the query in it is core's own codec's, and the page it opens reads
 * that query strictly. Nothing is saved by following it.
 */
export function BobAnswerLink({ link }: { link: Link }) {
	return (
		<p class="bob-answer-link">
			<LinkButton href={link.path} internal>
				{link.label}
			</LinkButton>
		</p>
	);
}
