/** Small inline icons drawn in currentColor, so they follow the text colour and forced colours. Always
 * decorative here (aria-hidden): the words next to them carry the meaning. */
export type IconName =
	| "check"
	| "alert"
	| "cross"
	| "info"
	| "question"
	| "lock"
	| "unlock"
	| "menu"
	| "user"
	| "chevron-up"
	| "chevron-down"
	| "planned"
	| "charged"
	| "pending"
	| "posted"
	| "eye-off"
	| "left"
	| "right"
	| "plus"
	| "calendar"
	| "recurring"
	| "grip";

const paths: Record<IconName, string> = {
	check: "M5 12.5l4.5 4.5L19 7.5",
	// A triangle with a bar and a dot: the shape says "careful" even where the colour is replaced.
	alert: "M12 3.2L22 20.5H2L12 3.2zM12 9.5v5M12 17.6h.01",
	cross: "M7 7l10 10M17 7L7 17",
	// A ring with an "i".
	info: "M12 2.8a9.2 9.2 0 1 0 0 18.4 9.2 9.2 0 0 0 0-18.4zM12 11v6M12 7.6h.01",
	lock: "M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z",
	// The same padlock with its shackle lifted out of the body: the shape says "open" without the colour.
	unlock: "M7 11V8a5 5 0 0 1 9.6-2M6 11h12v9H6z",
	// The Lynx Ledger's status marks, four rings that differ in shape: dashed = Planned, a dot = Charged, a clock hand =
	// Pending, a tick = Posted. The words beside them say the same.
	planned: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z",
	charged: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 12h.01",
	pending: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 7.5V12l3 2",
	posted: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM8 12.5l3 3 5-6",
	// An eye with a slash: Private.
	"eye-off":
		"M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM4 4l16 16",
	left: "M15 5l-7 7 7 7",
	right: "M9 5l7 7-7 7",
	plus: "M12 5v14M5 12h14",
	calendar:
		"M6 5.5h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-10a2 2 0 0 1 2-2zM4 10h16M9 3.5v4M15 3.5v4",
	recurring: "M5 12a7 7 0 0 1 12-4.9L19 9M19 12a7 7 0 0 1-12 4.9L5 15M19 4v5h-5M5 20v-5h5",
	// Three lines: the menu button's "hamburger" (the word "Menu" is beside it).
	menu: "M4 7h16M4 12h16M4 17h16",
	// A head and shoulders: the account button when there is no avatar to show (the word "Account" is beside it).
	user: "M12 4.5a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6zM4.5 20c.6-3.7 3.7-5.6 7.5-5.6s6.9 1.9 7.5 5.6",
	// Two columns of three dots: a bar to drag a card by (its words say "Move").
	grip: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01",
	// The disclosure arrows: down = closed, up = open (the words beside them say which).
	"chevron-up": "M6 15l6-6 6 6",
	"chevron-down": "M6 9l6 6 6-6",
	// A ring with a "?".
	question:
		"M12 2.8a9.2 9.2 0 1 0 0 18.4 9.2 9.2 0 0 0 0-18.4zM9.7 9.6a2.4 2.4 0 1 1 3.4 2.2c-.7.4-1.1.9-1.1 1.7M12 17.2h.01",
};

/** The one icon drawn with a dashed line: Planned (a dashed ring), where the dashes are the shape. */
const DASHED: ReadonlySet<IconName> = new Set<IconName>(["planned"]);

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
			stroke-dasharray={DASHED.has(name) ? "3.2 3.2" : undefined}
		>
			<path d={paths[name]} />
		</svg>
	);
}
