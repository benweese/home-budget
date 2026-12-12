/**
 * The household's avatar looks: each person's picked colour and uploaded picture, by person id. The shell reads them once with
 * the session and hands them down through this context, so every `Avatar` anywhere can look its person up without the owner
 * lists in the Ledger, Reconcile and the rest carrying them. Not private: everyone sees everyone's avatar.
 */

import { createContext } from "preact";
import type { AvatarColour } from "@home-budget/core";

export interface AvatarLook {
	readonly colour: AvatarColour | null;
	readonly picture: string | null;
}

export type AvatarLooks = Readonly<Record<string, AvatarLook>>;

/** Empty until the session is read: an avatar then shows the automatic colour and no picture, as it always did. */
export const AvatarLooksContext = createContext<AvatarLooks>({});
