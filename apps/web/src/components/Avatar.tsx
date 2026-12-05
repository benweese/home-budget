import type { ComponentChildren } from "preact";
import type { AvatarKey } from "@home-budget/core";
import { initialsOf, toneOf, type AvatarPerson } from "../avatar-model.ts";

/**
 * The built-in avatars: small original badges drawn right here as inline SVG (nothing is downloaded). Each is a plain
 * shape on a 40 × 40 badge, in the badge's own colour. The data only ever holds the key (`AvatarKey`, from core).
 * `Record<AvatarKey, …>` makes a new key in core a type error until it is drawn here.
 *
 * Shapes are filled with the glyph colour (`hb-avatar-glyph`); a "cut" is drawn in the badge colour, to show a vein
 * or a line through a shape.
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
};

/**
 * A person's avatar: a round badge, always the same size (2rem, so it grows with the text), drawn from the person's
 * built-in avatar key, or their initials on a badge coloured from a stable pick when they have none.
 *
 * It is decoration. The person's name is always written next to it ({@link AvatarName}), so the picture is hidden from
 * screen readers (`aria-hidden`, not focusable: the SVG equivalent of `alt=""`) and carries no meaning of its own.
 * Colours come from the tokens (`--hb-color-avatar-*`); forced colours use system colours with a visible ring.
 */
export function Avatar({ person }: { person: AvatarPerson }) {
	const tone = toneOf(person) + 1;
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
