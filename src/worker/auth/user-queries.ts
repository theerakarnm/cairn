import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { user } from "../db/schema";

/** Whether a user with this email exists, verified or still pending. */
export async function emailHasAccount(db: D1Database, email: string) {
  const [found] = await drizzle(db).select({ id: user.id }).from(user).where(eq(user.email, email.toLowerCase()));
  return found !== undefined;
}
