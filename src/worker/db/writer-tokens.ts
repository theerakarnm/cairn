import { and, eq, isNull } from "drizzle-orm";
import { isBoundRole, type WriterRole } from "../../shared/writer-roles";
import type { Db } from "./client";
import type { Scope } from "./scope";
import { writerTokens } from "./schema";

export type Writer = { id: string; name: string; role: WriterRole };

/** The writer behind a token hash, or null when the token is unknown or revoked. */
export async function findActiveWriter(db: Db, tokenHash: string): Promise<Writer | null> {
  const [writer] = await db
    .select({ id: writerTokens.id, name: writerTokens.name, role: writerTokens.role })
    .from(writerTokens)
    .where(and(eq(writerTokens.tokenHash, tokenHash), isNull(writerTokens.revokedAt)));
  return writer ?? null;
}

/** An engineer, like a coordinator, is limited to its bound projects. The other roles see every project. */
export function scopeOf(writer: Writer): Scope {
  return isBoundRole(writer.role) ? { kind: "bound", tokenId: writer.id } : { kind: "all" };
}
