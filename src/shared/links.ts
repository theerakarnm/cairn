// src/shared compiles without DOM or Workers types, so URL comes from the runtime.
declare const URL: new (value: string) => { protocol: string; username: string; password: string };

export const MAX_LINK_LENGTH = 2048;

export function isHttpsLink(value: string) {
  if (value.length > MAX_LINK_LENGTH) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}

const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
// Only the UUID hex may vary; the scheme, host and parameter name are fixed.
const THREAD_LINK = new RegExp(`^openmausbot://thread/${UUID}\\?bot=${UUID}$`);

export function isThreadLink(value: string) {
  return THREAD_LINK.test(value);
}
