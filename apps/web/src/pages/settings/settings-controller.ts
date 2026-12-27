/**
 * Everything the Settings page does today (the SimpleFIN connection), as signals: reading the status, pasting a setup token,
 * disconnecting. It reads and writes only through a {@link DataSource}. The pasted token lives in one signal, is sent once and is
 * cleared as soon as it has been used; the connection itself never comes back, so nothing here can hold it. The components
 * only show these signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import type { SimplefinRefusalReason, SimplefinStatus } from "@home-budget/core/wire";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";

/** Where reading the bank connection's status stands. */
export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly status: SimplefinStatus };

/** What the last press told the admin (in words, announced as a status). */
export type Notice =
	| { readonly kind: "working"; readonly text: string }
	| { readonly kind: "connected" }
	| { readonly kind: "disconnected" }
	| { readonly kind: "refused"; readonly reason: SimplefinRefusalReason; readonly text: string }
	| { readonly kind: "problem"; readonly text: string };

/** The press a notice answers. */
export type NoticeFrom = "connect" | "disconnect";

/** Where focus goes next: the status box, the token field, the Disconnect button or "No, keep it". */
export interface FocusTarget {
	readonly id: "status" | "token" | "disconnect" | "keep";
	/** Counts up each time, so the page moves focus again even to the same place. */
	readonly seq: number;
}

/** Said when the connection status can't be read. */
export const UNREADABLE = "Can't load the SimpleFIN settings right now. Check the connection and try again.";
/** Said when connecting or disconnecting got no answer. */
export const UNREACHABLE = "Couldn't reach the server, so nothing changed. Try again.";
/** Said when Connect is pressed with nothing pasted. */
export const EMPTY_TOKEN = "Paste the setup token first.";

/** After these the pasted token is spent (or may be): it is cleared so it can't be sent twice. The others keep it to try again. */
const SPENT: readonly SimplefinRefusalReason[] = ["already-used", "bad-answer", "not-saved"];

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/** The state and actions behind the SimpleFIN connection, on Settings and in setup. */
export function createSettingsController(source: DataSource) {
	const load = signal<LoadState>({ kind: "loading" });
	const token = signal("");
	const tokenError = signal<string | undefined>(undefined);
	const connecting = signal(false);
	const disconnecting = signal(false);
	/** "Disconnect" asked first: "Yes, disconnect" / "No, keep it" are showing. */
	const confirming = signal(false);
	const notice = signal<Notice | undefined>(undefined);
	/** Which press the notice answers: Connect (in Bank) or Disconnect (under Risky changes). Where its words are drawn follows it. */
	const noticeFrom = signal<NoticeFrom>("connect");
	const focusTarget = signal<FocusTarget>({ id: "status", seq: 0 });

	const moveFocus = (id: FocusTarget["id"]): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			load.value = { kind: "ready", status: await source.simplefinStatus() };
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, UNREADABLE) };
		}
	};

	/** The status as the server says it now; when it can't be read, `fallback` stays (the page keeps what it showed). */
	const reread = async (fallback: SimplefinStatus): Promise<SimplefinStatus> => {
		try {
			return await source.simplefinStatus();
		} catch {
			return fallback;
		}
	};

	const setToken = (value: string): void => {
		batch(() => {
			token.value = value;
			tokenError.value = undefined;
		});
	};

	const connect = async (): Promise<void> => {
		const current = load.value;
		if (current.kind !== "ready" || connecting.value || current.status.key !== "ready") return;
		const pasted = token.value.trim();
		if (pasted === "") {
			batch(() => {
				tokenError.value = EMPTY_TOKEN;
				notice.value = undefined;
			});
			moveFocus("token");
			return;
		}
		batch(() => {
			connecting.value = true;
			tokenError.value = undefined;
			noticeFrom.value = "connect";
			notice.value = { kind: "working", text: "Connecting…" };
		});
		try {
			const result = await source.simplefinConnect(pasted);
			if (result.kind === "connected") {
				const status = await reread({ ...current.status, connected: true, unreadable: false });
				batch(() => {
					token.value = "";
					load.value = { kind: "ready", status };
					notice.value = { kind: "connected" };
				});
			} else {
				batch(() => {
					if (SPENT.includes(result.reason)) token.value = "";
					notice.value = { kind: "refused", reason: result.reason, text: result.message };
				});
			}
		} catch (error) {
			notice.value = { kind: "problem", text: messageOf(error, UNREACHABLE) };
		} finally {
			connecting.value = false;
		}
		// The words are in the status box (the button that was pressed is still there, but the news is the thing to read).
		moveFocus("status");
	};

	/** The first press asks; "Yes, disconnect" goes through. */
	const askDisconnect = (): void => {
		confirming.value = true;
		moveFocus("keep");
	};

	const cancelDisconnect = (): void => {
		confirming.value = false;
		moveFocus("disconnect");
	};

	const disconnect = async (): Promise<void> => {
		const current = load.value;
		if (current.kind !== "ready" || disconnecting.value) return;
		batch(() => {
			confirming.value = false;
			disconnecting.value = true;
			noticeFrom.value = "disconnect";
			notice.value = { kind: "working", text: "Disconnecting…" };
		});
		try {
			await source.simplefinDisconnect();
			const status = await reread({ ...current.status, connected: false, unreadable: false });
			batch(() => {
				load.value = { kind: "ready", status };
				notice.value = { kind: "disconnected" };
			});
			moveFocus("status");
		} catch (error) {
			batch(() => {
				notice.value = { kind: "problem", text: messageOf(error, UNREACHABLE) };
			});
			// Still connected: the question's buttons are gone, so go back to the button that asked.
			moveFocus("disconnect");
		} finally {
			disconnecting.value = false;
		}
	};

	return {
		load,
		token,
		tokenError,
		connecting,
		disconnecting,
		confirming,
		notice,
		noticeFrom,
		focusTarget,
		start,
		setToken,
		connect,
		askDisconnect,
		cancelDisconnect,
		disconnect,
	};
}

/** What the SimpleFIN connection controls are wired to. */
export type SettingsController = ReturnType<typeof createSettingsController>;
