import { type AnyColumn, type SQL, sql } from "drizzle-orm";
import { writerTokenProjects } from "./schema";

/**
 * Which projects a writer may touch. Every board query takes one, so a query cannot forget it.
 * `bound` is checked inside the SQL statement itself, against the token's current bindings.
 */
export type Scope = { kind: "all" } | { kind: "bound"; tokenId: string };

/** A condition for the project id column of the row a statement reads or writes. */
export function inScope(scope: Scope, projectId: AnyColumn): SQL {
  if (scope.kind === "all") return sql`1 = 1`;
  return sql`${projectId} IN (SELECT ${writerTokenProjects.projectId} FROM ${writerTokenProjects} WHERE ${writerTokenProjects.tokenId} = ${scope.tokenId})`;
}
