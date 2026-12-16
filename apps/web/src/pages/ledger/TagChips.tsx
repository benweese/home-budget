import { tagSearchPath, type LineTagChip } from "@home-budget/core";
import { navigate } from "../../router.ts";
import { PATHS } from "../../paths.ts";
import { searchTagRequest } from "./search/search-tag.ts";

/**
 * The tags a line's note carries that are on the household's tag list (MR-275), as links under the line (outside its button, so the
 * line stays one control). Each opens the Search page for that tag. A plain click changes the page without a reload; the address
 * still works in a new tab. Each link is at least 44px tall and wide, and its name starts with the visible word (SC 2.5.3).
 */
export function TagChips({ chips }: { chips: readonly LineTagChip[] }) {
	if (chips.length === 0) return null;
	return (
		<ul class="ledger-tags" aria-label="Tags">
			{chips.map((chip) => (
				<li key={chip.tagId}>
					<a
						class="ledger-tag"
						href={tagSearchPath(PATHS.ledgerSearch, chip.query, location.search)}
						onClick={(event) => {
							if (event.defaultPrevented || event.button !== 0) return;
							if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
							event.preventDefault();
							searchTagRequest.value = chip.query;
							navigate(PATHS.ledgerSearch);
							window.scrollTo(0, 0);
							document.getElementById("main")?.focus();
						}}
					>
						{chip.label}
						<span class="visually-hidden"> tag, search the Ledger for it</span>
					</a>
				</li>
			))}
		</ul>
	);
}
