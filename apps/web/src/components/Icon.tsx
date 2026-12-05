/** Small inline icons drawn in currentColor, so they follow the text colour and forced colours. Always
 * decorative here (aria-hidden): the words next to them carry the meaning. */
export type IconName =
	"check" | "alert" | "cross" | "info" | "question" | "lock" | "menu" | "chevron-up" | "chevron-down";

const paths: Record<IconName, string> = {
	check: "M5 12.5l4.5 4.5L19 7.5",
	// A triangle with a bar and a dot: the shape says "careful" even where the colour is replaced.
	alert: "M12 3.2L22 20.5H2L12 3.2zM12 9.5v5M12 17.6h.01",
	cross: "M7 7l10 10M17 7L7 17",
	// A ring with an "i".
	info: "M12 2.8a9.2 9.2 0 1 0 0 18.4 9.2 9.2 0 0 0 0-18.4zM12 11v6M12 7.6h.01",
	lock: "M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z",
	// Three lines: the menu button's "hamburger" (the word "Menu" is beside it).
	menu: "M4 7h16M4 12h16M4 17h16",
	// The disclosure arrows: down = closed, up = open (the words beside them say which).
	"chevron-up": "M6 15l6-6 6 6",
	"chevron-down": "M6 9l6 6 6-6",
	// A ring with a "?".
	question:
		"M12 2.8a9.2 9.2 0 1 0 0 18.4 9.2 9.2 0 0 0 0-18.4zM9.7 9.6a2.4 2.4 0 1 1 3.4 2.2c-.7.4-1.1.9-1.1 1.7M12 17.2h.01",
};

export function Icon({ name }: { name: IconName }) {
	return (
		<svg
			class="hb-icon"
			viewBox="0 0 24 24"
			width="1em"
			height="1em"
			aria-hidden="true"
			focusable="false"
			fill="none"
			stroke="currentColor"
			stroke-width="2.5"
			stroke-linecap="round"
			stroke-linejoin="round"
		>
			<path d={paths[name]} />
		</svg>
	);
}
