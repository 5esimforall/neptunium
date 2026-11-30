// @ts-check

const UTF8_ENCODER = new TextEncoder();

/**
 * Compute lowercase 64-char SHA-256 hex digest using standard Web Crypto (`crypto.subtle`).
 * Works identically in Node 22+, Foundry browser windows, and Web Workers.
 * @param {string | Uint8Array} input
 * @returns {Promise<string>}
 */
export async function sha256Hex(input) {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.subtle) {
    throw new Error("Web Crypto subtle.digest is unavailable in this environment.");
  }
  const bytes = typeof input === "string" ? UTF8_ENCODER.encode(input) : input;
  const arrayBufBytes = bytes.buffer instanceof ArrayBuffer
    ? /** @type {Uint8Array<ArrayBuffer>} */ (bytes)
    : new Uint8Array(bytes);
  const digest = await cryptoApi.subtle.digest("SHA-256", arrayBufBytes);
  const out = new Uint8Array(digest);
  let hex = "";
  for (const byte of out) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}
