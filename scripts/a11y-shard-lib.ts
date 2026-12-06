/**
 * Splits the accessibility run into shards so CI can run them side by side. `A11Y_SHARD=2/3` means "the second of
 * three": the checks are dealt out round-robin (item 0 to shard 1, item 1 to shard 2, ...), so pages of one area, which
 * cost about the same, are spread over every shard. No variable means everything runs, as it does on a laptop.
 */

export interface Shard {
	/** 1-based: which shard this is. */
	readonly index: number;
	readonly total: number;
}

/** "2/3" → { index: 2, total: 3 }; undefined or "" → undefined (no sharding). Anything else is a mistake worth stopping for. */
export function parseShard(spec: string | undefined): Shard | undefined {
	if (spec === undefined || spec.trim() === "") return undefined;
	const match = /^(\d+)\/(\d+)$/.exec(spec.trim());
	const index = Number(match?.[1]);
	const total = Number(match?.[2]);
	if (match === null || index < 1 || total < 1 || index > total) {
		throw new Error(`A11Y_SHARD must look like "2/3" (shard 2 of 3), not "${spec}".`);
	}
	return { index, total };
}

/** The items that belong to this shard, in their order. No shard keeps them all. */
export function pickShard<T>(items: readonly T[], shard: Shard | undefined): T[] {
	if (shard === undefined) return [...items];
	return items.filter((_, i) => i % shard.total === shard.index - 1);
}
