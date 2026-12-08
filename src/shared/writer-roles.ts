export const WRITER_ROLES = ["front_desk", "ba", "coordinator", "engineer"] as const;

export type WriterRole = (typeof WRITER_ROLES)[number];

/** A role that works only inside the projects bound to its token. The other roles see every project. */
const BOUND_ROLES: readonly WriterRole[] = ["coordinator", "engineer"];

export function isBoundRole(role: string) {
  return BOUND_ROLES.some((candidate) => candidate === role);
}
