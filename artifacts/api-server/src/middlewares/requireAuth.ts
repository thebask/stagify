import type { Request, Response, NextFunction } from "express";
import { getAuth, clerkClient } from "@clerk/express";
import { eq } from "drizzle-orm";
import { db, users, creditTransactions } from "@workspace/db";

const SIGNUP_BONUS_CREDITS = 5;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId?: string;
      userEmail?: string | null;
    }
  }
}

export async function ensureUserRow(userId: string, email: string | null) {
  const [existing] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (existing) {
    if (email && existing.email !== email) {
      await db.update(users).set({ email, updatedAt: new Date() }).where(eq(users.id, userId));
    }
    return existing;
  }
  const [created] = await db
    .insert(users)
    .values({
      id: userId,
      email,
      credits: SIGNUP_BONUS_CREDITS,
      signupBonusGranted: true,
    })
    .returning();
  await db.insert(creditTransactions).values({
    userId,
    delta: SIGNUP_BONUS_CREDITS,
    reason: "signup_bonus",
  });
  return created;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const auth = getAuth(req);
    const userId = auth?.userId;
    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    // Try Clerk session claims first (cheap, no API call). Fall back to a
    // Clerk API lookup, then to the cached email on the DB users row. This
    // matters because Clerk's `users.getUser` rate-limits under burst load
    // (e.g. uploading 30+ photos in parallel), and previously the catch
    // silently set `email = null`, which broke any downstream check that
    // depends on the user's email — including the admin gate.
    const claims = auth?.sessionClaims as
      | { email?: string; primary_email_address?: string }
      | undefined;
    let email: string | null =
      claims?.email ?? claims?.primary_email_address ?? null;
    if (!email) {
      try {
        const u = await clerkClient.users.getUser(userId);
        email =
          u.primaryEmailAddress?.emailAddress ??
          u.emailAddresses?.[0]?.emailAddress ??
          null;
      } catch {
        // Clerk lookup failed (rate-limit, network). Fall through to DB.
      }
    }
    const userRow = await ensureUserRow(userId, email);
    req.userId = userId;
    req.userEmail = email ?? userRow.email ?? null;
    next();
  } catch (err) {
    req.log?.error({ err }, "requireAuth failed");
    res.status(500).json({ error: "Auth error" });
  }
}
