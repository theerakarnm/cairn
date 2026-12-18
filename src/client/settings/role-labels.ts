import type { WriterRole } from "../../shared/writer-roles";

/** The th.json key of each role's Thai label. */
export const ROLE_LABELS = {
  front_desk: "settings.roles.front_desk",
  ba: "settings.roles.ba",
  coordinator: "settings.roles.coordinator",
  engineer: "settings.roles.engineer",
} as const satisfies Record<WriterRole, string>;
