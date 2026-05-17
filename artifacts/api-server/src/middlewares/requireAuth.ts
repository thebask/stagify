import type { Request, Response, NextFunction } from "express";
import { getAuth, clerkClient } from "@clerk/express";
import { eq } from "drizzle-orm";
import { db, users, creditTransactions } from "@workspace/db";
import { isAdminEmail } from "./requireAdmin";
import { readImpersonatedUserId } from "../lib/impersonation";

const SIGNUP_BONUS_CREDITS = 5;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId?: string;
      userEmail?: string | null;
      // When an admin is impersonating another user, `userId` is the
      // impersonated user's id (so all DB queries operate on their data) and
      // `userEmail` stays the real admin's email (so the admin gate keeps
      // passing). `impersonating` carries the impersonated user's id and email
      // so /credits/me can surface the banner state to the frontend.
      impersonating?: { id: string; email: string | null } | null;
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
    const resolvedEmail = email ?? userRow.email ?? null;

    // Admin impersonation: if the real caller is an admin AND a valid signed
    // impersonation cookie is present, override req.userId so downstream
    // handlers operate on the impersonated user's data. Keep req.userEmail at
    // the admin's email so requireAdmin and isAdmin checks continue to work
    // (impersonation does NOT escalate permissions for the target user).
    let impersonating: { id: string; email: string | null } | null = null;
    const impersonatedId = readImpersonatedUserId(req);
    if (impersonatedId && isAdminEmail(resolvedEmail) && impersonatedId !== userId) {
      const [target] = await db
        .select()
        .from(users)
        .where(eq(users.id, impersonatedId))
        .limit(1);
      if (target) {
        impersonating = { id: target.id, email: target.email ?? null };
      }
    }
    req.userId = impersonating ? impersonating.id : userId;
    req.userEmail = resolvedEmail;
    req.impersonating = impersonating;
    next();
  } catch (err) {
    req.log?.error({ err }, "requireAuth failed");
    res.status(500).json({ error: "Auth error" });
  }
}
