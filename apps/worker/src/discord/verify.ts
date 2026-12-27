/**
 * Checks that a request really came from Discord. Discord signs every interaction it sends with Ed25519: the signature
 * covers the `X-Signature-Timestamp` header's text followed by the raw request body, and the matching public key is the
 * "Public Key" on the app's General Information page (the Worker secret `DISCORD_PUBLIC_KEY`, 64 hex characters).
 *
 * Verifying never throws: anything missing, malformed or wrong is `false`, so the caller answers one plain 401 and never
 * says which part failed. A timestamp more than five minutes from the real time is refused too, so a recorded request
 * can't be replayed later.
 */

/** How far a request's timestamp may be from the real time, either way. */
export const SIGNATURE_WINDOW_SECONDS = 300;

const HEX = /^[0-9a-fA-F]+$/;
const SECONDS = /^\d{1,12}$/;

const PUBLIC_KEY_BYTES = 32;
const SIGNATURE_BYTES = 64;

/** The bytes a hex string names, or undefined unless it is exactly `length` bytes of hex. */
function fromHex(hex: string | null | undefined, length: number): Uint8Array<ArrayBuffer> | undefined {
	if (hex === undefined || hex === null || hex.length !== length * 2 || !HEX.test(hex)) return undefined;
	return Uint8Array.from({ length }, (_, i) => Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16));
}

/** What is needed to check that a request came from Discord. */
export interface SignedRequest {
	/** The `DISCORD_PUBLIC_KEY` secret. */
	readonly publicKey: string | undefined;
	/** The `X-Signature-Ed25519` header. */
	readonly signature: string | null | undefined;
	/** The `X-Signature-Timestamp` header. */
	readonly timestamp: string | null | undefined;
	/** The body exactly as it arrived. */
	readonly body: Uint8Array;
	/** The real time. */
	readonly now: Date;
}

/** Whether Discord signed this request within the allowed window. Never throws; anything wrong is false. */
export async function verifyDiscordSignature(request: SignedRequest): Promise<boolean> {
	try {
		const key = fromHex(request.publicKey, PUBLIC_KEY_BYTES);
		const signature = fromHex(request.signature, SIGNATURE_BYTES);
		const stamp = request.timestamp;
		if (key === undefined || signature === undefined || stamp === undefined || stamp === null) return false;
		if (!SECONDS.test(stamp)) return false;
		if (Math.abs(request.now.getTime() / 1000 - Number(stamp)) > SIGNATURE_WINDOW_SECONDS) return false;
		const head = new TextEncoder().encode(stamp);
		const message = new Uint8Array(head.length + request.body.length);
		message.set(head, 0);
		message.set(request.body, head.length);
		const publicKey = await crypto.subtle.importKey("raw", key, { name: "Ed25519" }, false, ["verify"]);
		return await crypto.subtle.verify({ name: "Ed25519" }, publicKey, signature, message);
	} catch {
		return false;
	}
}
