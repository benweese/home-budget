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
	| "grip"
	| "spend"
	| "ledger"
	| "savings"
	| "bob"
	| "goals"
	| "note";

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
	// The phone's bottom tabs (ADR 0033), four shapes that differ without colour: a wallet with its clasp (Can I spend this?), an
	// open ledger book (The Lynx Ledger), a piggy bank in profile with a coin dropping into the slot on its back (Savings plans)
	// and a bobcat's face with pointed ears (Ask Bob). The Menu tab uses `menu` above.
	spend: "M4 8h15a1 1 0 0 1 1 1v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8zM4 8V6.5A1.5 1.5 0 0 1 5.5 5H17M16 14h.01",
	ledger: "M5 4h12a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2V4zM5 18a2 2 0 0 1 2-2h12M9 8.5h6M9 12h4",
	// The pig faces right: a back line broken at the slot (the coin is a ring above the gap), a pointed ear, a round body, two
	// short legs and an eye. The ring and the gap are the only fine detail, so the heavier `bold` stroke still leaves a gap.
	savings:
		"M12.5 9.4H15.2L16.5 7L19.2 9.8C20.4 10.8 21.2 12.3 21.2 14.1C21.2 16.9 19.4 19 16.8 19.5H6.6C4 18.6 2.3 16.7 2.3 14.2C2.3 11.5 4.4 9.4 7 9.4H7.5M7.2 19.5v2.2M16 19.5v2.2M17.2 13.6h.01M10 2.1a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4z",
	// A page with a folded corner and two lines of writing: a person's note on a Ledger line (the word "Note" is beside it).
	note: "M6 3.5h8.5L18 7v13.5H6zM14.5 3.5V7H18M9 11.5h6M9 15.5h6",
	bob: "M5 4l3.5 3.5h7L19 4v9a7 7 0 0 1-14 0V4zM9.5 12h.01M14.5 12h.01M10.5 16h3",
	// A target, two rings and a centre: the Goals tab. Two rings, so it is not the Ledger's one-ring status marks.
	goals: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.8a4.2 4.2 0 1 0 0 8.4 4.2 4.2 0 0 0 0-8.4zM12 12h.01",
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

/**
 * `bold` is the "this is where you are" drawing (the current tab): a heavier line and a soft fill of the icon's own colour
 * (`.hb-icon--bold` in components.css), so the current icon differs in weight and area, not only in colour.
 */
export function Icon({ name, bold = false }: { name: IconName; bold?: boolean }) {
	return (
		<svg
			class={bold ? "hb-icon hb-icon--bold" : "hb-icon"}
			viewBox="0 0 24 24"
			width="1em"
			height="1em"
			aria-hidden="true"
			focusable="false"
			fill="none"
			stroke="currentColor"
			stroke-width={bold ? "3.5" : "2.5"}
			stroke-linecap="round"
			stroke-linejoin="round"
			stroke-dasharray={DASHED.has(name) ? "3.2 3.2" : undefined}
		>
			<path d={paths[name]} />
		</svg>
	);
}
