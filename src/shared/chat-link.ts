/**
 * `openmausbot://thread/<thread uuid>?bot=<bot uuid>` and nothing else.
 * The host is case-sensitive, the path is exactly one UUID, and the only query is `bot`.
 * Hex may be either case; the scheme, host and parameter name must be lowercase.
 */
export const THREAD_LINK =
  /^openmausbot:\/\/thread\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\?bot=[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export function isThreadLink(value: string) {
  return THREAD_LINK.test(value);
}
