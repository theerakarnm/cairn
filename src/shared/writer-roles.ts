export const WRITER_ROLES = ["front_desk", "ba", "coordinator"] as const;

export type WriterRole = (typeof WRITER_ROLES)[number];
