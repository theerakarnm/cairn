import { toBase64Url } from "../push/base64url";
import { sha256Hex } from "../sha256";

const TOKEN_PREFIX = "cairn_";
const TOKEN_BYTES = 32;
const TOKEN_SHAPE = /^cairn_[A-Za-z0-9_-]{43}$/;

/** A new writer token: a prefix plus 32 random bytes. Shown once, then only its hash is kept. */
export function generateToken() {
  return TOKEN_PREFIX + toBase64Url(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)));
}

/** Rejects junk before any database lookup. */
export function isWellFormedToken(token: string) {
  return TOKEN_SHAPE.test(token);
}

/** Lowercase hex SHA-256: the only form of a token that is stored. */
export function hashToken(token: string) {
  return sha256Hex(token);
}
