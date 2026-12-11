/**
 * The one Ask Bob conversation of this visit, shared by the Ask Bob page and the docked box at the top of the other pages: both
 * ask through the same controller, so a question asked from a dock is already in the page's history when "Keep talking in Ask
 * Bob" opens it, and the Ask Bob page keeps the conversation when you leave it and come back. It lives in memory only, per data
 * source (a new source, like the demo's switch to the other person, starts a new conversation), and is never saved.
 */

import type { DataSource } from "../../data/data-source.ts";
import { createBobController, type BobController } from "./bob-controller.ts";

const chats = new WeakMap<DataSource, BobController>();

/** The conversation for this data source: made on first use, the same one after. */
export function bobChatFor(source: DataSource): BobController {
	const known = chats.get(source);
	if (known !== undefined) return known;
	const made = createBobController(source);
	chats.set(source, made);
	return made;
}
