import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import type { ChangeToast } from "@home-budget/core";
import { Button } from "../components/Button.tsx";
import { Icon, type IconName } from "../components/Icon.tsx";
import { changeToasts, dismissToast, pressUndo, toastFocus } from "./toasts.ts";

/** The custom property the host's measured height is published in: the page's bottom padding and scroll padding read it. */
/** The host's class when its notices are too tall to be a fixed box. */
const INLINE_CLASS = "toast-host--inline";

export const TOAST_HEIGHT_PROPERTY = "--hb-toast-h";

const iconOf = (toast: ChangeToast): IconName => {
	switch (toast.phase) {
		case "final":
			return "info";
		case "failed":
			return "alert";
		default:
			return "check";
	}
};

/** One notice, drawn from core's own words. Undo is a native button of 44px or more named for the change; the notice never leaves by itself. */
export function ToastView({
	toast,
	onUndo,
	onDismiss,
}: {
	toast: ChangeToast;
	onUndo: (id: number) => void;
	onDismiss: (id: number) => void;
}) {
	const hasUndo =
		toast.phase === "offered" || toast.phase === "undoing" || (toast.phase === "failed" && toast.canRetry);
	return (
		<li class={`toast toast--${toast.phase}`} data-toast={String(toast.id)}>
			<p class="toast-text">
				<Icon name={iconOf(toast)} />
				{toast.text}
			</p>
			<div class="toast-actions">
				{hasUndo && (
					<Button
						variant="secondary"
						busy={toast.phase === "undoing"}
						label={`Undo: ${toast.text}`}
						onPress={() => {
							onUndo(toast.id);
						}}
					>
						Undo
					</Button>
				)}
				<Button
					variant="secondary"
					label={`Dismiss: ${toast.text}`}
					onPress={() => {
						onDismiss(toast.id);
					}}
				>
					Dismiss
				</Button>
			</div>
		</li>
	);
}

/**
 * The one place the app's change notices are drawn: a polite status region that is in the page before it has any words (so what
 * arrives is read), fixed above the phone's tab bar (or at the bottom of a wide screen), its height published as
 * `--hb-toast-h` so the page reserves that room and a focused control is never hidden behind it. No animation and no timer.
 */
export function ToastHost() {
	const host = useRef<HTMLDivElement>(null);
	const { toasts } = changeToasts.value;
	useLayoutEffect(() => {
		const el = host.current;
		if (el === null) return undefined;
		const root = document.documentElement;
		const publish = (): void => {
			// Notices that would fill more than a third of the screen (the largest text, a phone on its side) stop being a fixed
			// box and sit at the end of the page, so they never take the screen from the page's own controls.
			const tall = (el.firstElementChild?.getBoundingClientRect().height ?? 0) > window.innerHeight / 3;
			el.classList.toggle(INLINE_CLASS, tall);
			root.style.setProperty(
				TOAST_HEIGHT_PROPERTY,
				tall ? "0px" : `${String(el.getBoundingClientRect().height)}px`,
			);
		};
		publish();
		const observer = typeof ResizeObserver === "function" ? new ResizeObserver(publish) : undefined;
		observer?.observe(el);
		window.addEventListener("resize", publish);
		return () => {
			observer?.disconnect();
			window.removeEventListener("resize", publish);
			root.style.removeProperty(TOAST_HEIGHT_PROPERTY);
		};
	}, []);
	const { id, seq } = toastFocus.value;
	// A request made before this host was drawn is not ours to carry out.
	const handled = useRef(seq);
	useEffect(() => {
		if (seq === handled.current) return;
		handled.current = seq;
		const target =
			id === undefined
				? document.getElementById("main")
				: host.current?.querySelector<HTMLElement>(
						`[data-toast="${String(id)}"] .hb-button-wrap:last-child button`,
					);
		target?.focus();
	}, [id, seq]);
	return (
		<div ref={host} class="toast-host" role="status" aria-relevant="additions text">
			{toasts.length > 0 && (
				<ul class="toast-list">
					{toasts.map((toast) => (
						<ToastView
							key={toast.id}
							toast={toast}
							onUndo={(n) => void pressUndo(n)}
							onDismiss={dismissToast}
						/>
					))}
				</ul>
			)}
		</div>
	);
}
