import { signal } from "@preact/signals";

/**
 * The tag a link asked the Search page to look for (MR-275). A chip under a Ledger line sets it before it changes the page, because
 * the in-app address keeps only the mock switches; a link opened in a new tab carries `?tag=` instead. The page takes it once.
 */
export const searchTagRequest = signal<string | undefined>(undefined);

/** The tag to search for at the Search page's start: the pending request (cleared as it is taken), else the address's `tag`. */
export function takeSearchTag(search: string = location.search): string | undefined {
	const asked = searchTagRequest.peek() ?? new URLSearchParams(search).get("tag")?.trim();
	searchTagRequest.value = undefined;
	return asked === undefined || asked === "" ? undefined : asked;
}
