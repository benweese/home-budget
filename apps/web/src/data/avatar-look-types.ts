/**
 * The shapes of the household's avatar looks, kept apart from `avatar-looks.ts` (which holds the context and so imports
 * Preact): the data source's types come from here, and a file that only needs the types must not pull in a UI library
 * (the Worker's tests read the data source's types, and Preact's types would load the browser's global types there).
 */

import type { AvatarColour } from "@home-budget/core";

export interface AvatarLook {
	readonly colour: AvatarColour | null;
	readonly picture: string | null;
}

export type AvatarLooks = Readonly<Record<string, AvatarLook>>;
