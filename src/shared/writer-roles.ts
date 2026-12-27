export const WRITER_ROLES = ["front_desk", "ba", "coordinator", "engineer"] as const;

export type WriterRole = (typeof WRITER_ROLES)[number];

/** Who a task event may name: a writer role, or "github" for a move the GitHub webhook made. "github" is never a token role. */
export const EVENT_ACTOR_ROLES = [...WRITER_ROLES, "github"] as const;

export type EventActorRole = (typeof EVENT_ACTOR_ROLES)[number];

/** A role that works only inside the projects bound to its token. The other roles see every project. */
const BOUND_ROLES: readonly WriterRole[] = ["coordinator", "engineer"];

export function isBoundRole(role: string) {
  return BOUND_ROLES.some((candidate) => candidate === role);
}

/** A writer token name. The CLI also puts it into SQL text, so the charset stays strict. */
export const WRITER_TOKEN_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
