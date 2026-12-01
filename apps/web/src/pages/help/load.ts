import { partnerHelp, type PartnerHelp } from "@home-budget/core";
import type { DataSource } from "../../data/data-source.ts";

/**
 * What Help and Emergency need from the data: the admin's name and the text link. They read Partner's snapshot (the
 * one read both roles may make) and let core pick the facts out; no page keeps a name of its own.
 */
export async function loadHelp(load: () => Promise<DataSource>): Promise<PartnerHelp> {
	const source = await load();
	return partnerHelp(await source.partnerSnapshot());
}
