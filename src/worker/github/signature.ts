const PREFIX = "sha256=";
const HEX_SHA256 = /^[0-9a-f]{64}$/i;

function hexBytes(hex: string) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

/**
 * True only when `header` is GitHub's X-Hub-Signature-256 for exactly these body bytes under `secret`.
 * crypto.subtle.verify compares in constant time, so the check leaks nothing about the expected value.
 */
export async function hasValidSignature(secret: string, body: BufferSource, header: string | undefined): Promise<boolean> {
  if (!header?.startsWith(PREFIX)) return false;
  const hex = header.slice(PREFIX.length);
  if (!HEX_SHA256.test(hex)) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, hexBytes(hex), body);
}
