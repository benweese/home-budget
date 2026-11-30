import type { ComponentChildren } from "preact";

export interface LinkButtonProps {
	href: string;
	children: ComponentChildren;
	variant?: "primary" | "secondary";
}

/** A link that looks like a Button, for going somewhere (a "Text …" message link): a real <a>, not a button. */
export function LinkButton({ href, children, variant = "secondary" }: LinkButtonProps) {
	return (
		<a class={`hb-button hb-button--${variant} hb-link-button`} href={href}>
			{children}
		</a>
	);
}
