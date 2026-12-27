import { useLayoutEffect, useRef } from "preact/hooks";
import { Banner } from "./Banner.tsx";
import { Button } from "./Button.tsx";

/** What a page shows while it reads its data, and when that read fails. */
export interface LoadStatusProps {
	state: "loading" | "error" | "ready";
	/** What failed, e.g. "Couldn't load the page". */
	title: string;
	/** Why, in plain words. */
	message: string;
	onRetry: () => void;
}

/**
 * The page's loading and error state in one always-present box: a polite status region that exists before its
 * words do (so they're announced). Loading is a plain "Loading…" line, an error is a Banner with Try again. When
 * Try again is pressed its button goes away, so focus moves to the box (which then says "Loading…") instead of
 * being lost.
 */
export function LoadStatus({ state, title, message, onRetry }: LoadStatusProps) {
	const box = useRef<HTMLDivElement>(null);
	const before = useRef(state);
	useLayoutEffect(() => {
		if (before.current === "error" && state === "loading") box.current?.focus();
		before.current = state;
	}, [state]);
	return (
		<div ref={box} tabIndex={-1} role="status" class="load-status">
			{state === "loading" && <p>Loading…</p>}
			{state === "error" && (
				<Banner tone="bad" title={title}>
					<p>{message}</p>
					<Button onPress={onRetry}>Try again</Button>
				</Banner>
			)}
		</div>
	);
}
