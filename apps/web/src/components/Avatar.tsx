import type { ComponentChildren } from "preact";
import { useContext } from "preact/hooks";
import type { AvatarKey } from "@home-budget/core";
import { AvatarLooksContext } from "../avatar-looks.ts";
import { initialsOf, toneOf, type AvatarPerson } from "../avatar-model.ts";

/**
 * The built-in icons: small original drawings made right here as inline SVG (nothing is downloaded). Each is a plain
 * shape on a 40 × 40 badge, in the colour the person picked. The data only ever holds the key (`AvatarKey`, from core).
 * `Record<AvatarKey, …>` makes a new key in core a type error until it is drawn here.
 *
 * Shapes are filled with the glyph colour (`hb-avatar-glyph`); a "cut" is a line drawn in the badge colour, to show a vein,
 * an eye or a whisker; a "ring" is an outline in the badge colour (an owl's eye).
 */
const SHAPES: Record<AvatarKey, ComponentChildren> = {
	// A diamond.
	"badge-1": <path class="hb-avatar-glyph" d="M20 8.5 31.5 20 20 31.5 8.5 20Z" />,
	// A crescent moon.
	"badge-2": <path class="hb-avatar-glyph" d="M25 9A12 12 0 1 0 31 25 9.5 9.5 0 0 1 25 9Z" />,
	// A leaf with a vein.
	"badge-3": (
		<>
			<path class="hb-avatar-glyph" d="M11 29C10 17 18 10 30 10 31 22 24 30 11 29Z" />
			<path class="hb-avatar-cut" d="M12 28 24 16" />
		</>
	),
	// Two waves.
	"badge-4": (
		<>
			<path class="hb-avatar-line" d="M8.5 16.5q2.9-4 5.8 0t5.8 0 5.8 0 5.8 0" />
			<path class="hb-avatar-line" d="M8.5 24.5q2.9-4 5.8 0t5.8 0 5.8 0 5.8 0" />
		</>
	),
	// A four-point sparkle.
	"badge-5": (
		<path
			class="hb-avatar-glyph"
			d="M20 7.5 23.5 16.5 32.5 20 23.5 23.5 20 32.5 16.5 23.5 7.5 20 16.5 16.5Z"
		/>
	),
	// Two hills.
	"badge-6": <path class="hb-avatar-glyph" d="M7.5 29 16 13.5 21.5 23 25 17.5 32.5 29Z" />,
	// The bobcat: a face with pointed ears, closed eyes, a nose and cheek ruffs (Bob).
	bobcat: (
		<>
			<path
				class="hb-avatar-glyph"
				d="M9 9.5 16.5 14.5Q20 13.5 23.5 14.5L31 9.5 31.5 20.5Q31.5 31 20 32 8.5 31 8.5 20.5Z"
			/>
			<path
				class="hb-avatar-cut"
				d="M13.5 20.5h4M22.5 20.5h4M18.5 25.5h3M20 25.5v2.5M10 25.5h3.5M26.5 25.5H30"
			/>
		</>
	),
	// An owl: ear tufts, two big eyes and a beak.
	owl: (
		<>
			<path class="hb-avatar-glyph" d="M10.5 9 16 13.5H24L29.5 9V24Q29.5 32 20 32 10.5 32 10.5 24Z" />
			<circle class="hb-avatar-ring" cx="15.5" cy="20.5" r="3.6" />
			<circle class="hb-avatar-ring" cx="24.5" cy="20.5" r="3.6" />
			<path class="hb-avatar-cut" d="M20 24.5v3.5" />
		</>
	),
	// A fish, facing left, with an eye.
	fish: (
		<>
			<path
				class="hb-avatar-glyph"
				d="M6.5 20Q13 11.5 22 14.5 25 16 26.5 18L33.5 12.5V27.5L26.5 22Q25 24 22 25.5 13 28.5 6.5 20Z"
			/>
			<path class="hb-avatar-cut" d="M12.5 18v2.5" />
		</>
	),
	// A bird, facing left, with a beak, an eye and a wing.
	bird: (
		<>
			<path
				class="hb-avatar-glyph"
				d="M5.5 17 11.5 14.5Q13.5 10 18.5 10 24 10 25 15.5 33.5 14.5 34.5 18 31 19 29.5 20.5 28 29 19.5 29 11 29 11 20.5Z"
			/>
			<path class="hb-avatar-cut" d="M14.5 15.5v2.2M15.5 22Q20 26.5 26 21.5" />
		</>
	),
	// A paw print: one pad and four toes.
	paw: (
		<>
			<ellipse class="hb-avatar-glyph" cx="20" cy="25" rx="7.5" ry="6" />
			<ellipse class="hb-avatar-glyph" cx="10.8" cy="19.5" rx="2.8" ry="3.6" />
			<ellipse class="hb-avatar-glyph" cx="16.2" cy="13.5" rx="2.8" ry="3.8" />
			<ellipse class="hb-avatar-glyph" cx="23.8" cy="13.5" rx="2.8" ry="3.8" />
			<ellipse class="hb-avatar-glyph" cx="29.2" cy="19.5" rx="2.8" ry="3.6" />
		</>
	),
	// A heart.
	heart: (
		<path
			class="hb-avatar-glyph"
			d="M20 31C8 22.5 9 12 15.5 12 18 12 19.5 13.5 20 15 20.5 13.5 22 12 24.5 12 31 12 32 22.5 20 31Z"
		/>
	),
	// A five-point star.
	star: (
		<path
			class="hb-avatar-glyph"
			d="M20 8.3 23.1 16.6 31.9 16.9 24.9 22.4 27.3 30.9 20 26 12.7 30.9 15.1 22.4 8.1 16.9 16.9 16.6Z"
		/>
	),
};

/**
 * A person's avatar: a round badge, always the same size (2rem, so it grows with the text), in one of two forms. Their own
 * picture, when they uploaded one, is a round `<img>` with no alt text (decoration, like the SVG's `aria-hidden`). Otherwise
 * it is a colour (the one they picked, else an automatic one) with their icon or their initials drawn on it. The icon or the
 * initials always show, so the person is never told apart by colour alone; in forced colours the colour goes and the icon
 * stays, with a visible ring.
 *
 * It is decoration. The person's name is always written next to it ({@link AvatarName}), so the picture is hidden from
 * screen readers and carries no meaning of its own. The colour and picture come from the person when they say (a preview in
 * the Account page's picker), else from the household's looks by id. Colours come from the tokens (`--hb-color-avatar-*`).
 */
export function Avatar({ person }: { person: AvatarPerson }) {
	const look = useContext(AvatarLooksContext)[person.id];
	const colour = person.colour === undefined ? (look?.colour ?? null) : person.colour;
	const picture = person.picture === undefined ? (look?.picture ?? null) : person.picture;
	if (picture !== null) {
		return <img class="hb-avatar hb-avatar-picture" src={picture} alt="" data-avatar="picture" />;
	}
	const tone = toneOf(person, colour) + 1;
	return (
		<svg
			class={`hb-avatar hb-avatar--tone-${String(tone)}`}
			viewBox="0 0 40 40"
			aria-hidden="true"
			focusable="false"
			data-avatar={person.avatar ?? "initials"}
		>
			<circle class="hb-avatar-disc" cx="20" cy="20" r="18.5" />
			{person.avatar === null ? (
				<text class="hb-avatar-initials" x="20" y="20.5" text-anchor="middle" dominant-baseline="central">
					{initialsOf(person.name)}
				</text>
			) : (
				SHAPES[person.avatar]
			)}
		</svg>
	);
}

/**
 * A person's avatar and their name, side by side: the one way to name a person on screen. The text is the name (or
 * `children`, e.g. "Logged in as Gomez"); a long one wraps instead of being cut off. The avatar is on the left, or with
 * `after` on the right: either way the name comes first in the page's order, so it is read first.
 */
export function AvatarName({
	person,
	children,
	after = false,
}: {
	person: AvatarPerson;
	children?: ComponentChildren;
	after?: boolean;
}) {
	const words = <span class="hb-avatar-text">{children ?? person.name}</span>;
	return (
		<span class="hb-avatar-name">
			{after ? words : <Avatar person={person} />}
			{after ? <Avatar person={person} /> : words}
		</span>
	);
}
