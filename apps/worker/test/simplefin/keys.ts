import { KEY_BYTES, toBase64 } from "../../src/simplefin/sealed.ts";

/** Made-up keys: 32 distinct bytes in base64 (what `openssl rand -base64 32` writes). Test data only. */
export const TEST_KEY = toBase64(Uint8Array.from({ length: KEY_BYTES }, (_, i) => i * 7 + 3));
export const OTHER_KEY = toBase64(Uint8Array.from({ length: KEY_BYTES }, (_, i) => 255 - i * 5));
