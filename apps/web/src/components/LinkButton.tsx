import type { ComponentChildren } from "preact";
import { AppLink } from "./AppLink.tsx";

/** For going somewhere with something that looks like a button. */
export interface LinkButtonProps {
	href: string;
	children: ComponentChildren;
	variant?: "primary" | "secondary";
	/** The address is a page of this app: a click changes the page without a reload (see AppLink). */
	internal?: boolean;
}

/** A link that looks like a Button, for going somewhere (a "Text …" message link): a real <a>, not a button. */
export function LinkButton({ href, children, variant = "secondary", internal = false }: LinkButtonProps) {
	const className = `hb-button hb-button--${variant} hb-link-button`;
	if (internal) {
		return (
			<AppLink href={href} class={className}>
				{children}
			</AppLink>
		);
	}
	return (
		<a class={className} href={href}>
			{children}
		</a>
	);
}
