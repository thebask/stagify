import type { Request, Response, NextFunction } from "express";
import { getAuth, clerkClient } from "@clerk/express";
import { eq, sql } from "drizzle-orm";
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
      isAdmin?: boolean;
      // When an admin is impersonating another user, `userId` is the
      // impersonated user's id (so all DB queries operate on their data) and
      // `userEmail` stays the real admin's email (so the admin gate keeps
      // passing). `impersonating` carries the impersonated user's id and email
      // so /credits/me can surface the banner state to the frontend.
      impersonating?: { id: string; email: string | null } | null;
    }
  }
}

// Resolve the canonical DB user row for a given Clerk session (clerkUserId +
// email). If a row exists for that Clerk id, it wins. Otherwise, if another
// row already exists with the same email, alias to it (oldest row wins) so
// duplicate Clerk accounts sharing one email behave like the same user — no
// duplicate row, no second signup bonus, no orphaned data. Only when neither
// match do we create a brand-new user with the signup bonus.
//
// This is what prevents the "merge then duplicate gets recreated" loop: an
// admin merges two duplicate accounts in the DB, but the user's browser is
// still signed into Clerk with the duplicate's session id. Without aliasing,
// the next authenticated request would re-insert the duplicate row and grant
// a fresh 5-credit signup bonus.
export async function resolveUserRow(clerkUserId: string, email: string | null) {
  const normalizedEmail = email?.trim().toLowerCase() ?? null;

  // Fast path: row already exists for this Clerk id.
  const [existingById] = await db
    .select()
    .from(users)
    .where(eq(users.id, clerkUserId))
    .limit(1);
  if (existingById) {
    // Check whether there's an OLDER row with the same email — that one is
    // the canonical primary. This handles the case where the duplicate row
    // got recreated before this fix landed: from now on, alias to primary.
    if (normalizedEmail) {
      const [primary] = await db
        .select()
        .from(users)
        .where(sql`LOWER(${users.email}) = ${normalizedEmail}`)
        .orderBy(users.createdAt)
        .limit(1);
      if (primary && primary.id !== existingById.id) {
        return primary;
      }
    }
    if (email && existingById.email !== email) {
      await db
        .update(users)
        .set({ email, updatedAt: new Date() })
        .where(eq(users.id, clerkUserId));
      existingById.email = email;
    }
    return existingById;
  }

  // No row for this Clerk id. If a row already exists for the email, alias.
  if (normalizedEmail) {
    const [primary] = await db
      .select()
      .from(users)
      .where(sql`LOWER(${users.email}) = ${normalizedEmail}`)
      .orderBy(users.createdAt)
      .limit(1);
    if (primary) {
      return primary;
    }
  }

  // Genuinely new user — create the row and grant the signup bonus.
  const [created] = await db
    .insert(users)
    .values({
      id: clerkUserId,
      email,
      credits: SIGNUP_BONUS_CREDITS,
      signupBonusGranted: true,
    })
    .returning();
  await db.insert(creditTransactions).values({
    userId: clerkUserId,
    delta: SIGNUP_BONUS_CREDITS,
    reason: "signup_bonus",
  });
  return created;
}

// Back-compat alias for any older imports.
export const ensureUserRow = resolveUserRow;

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
    const userRow = await resolveUserRow(userId, email);
    const resolvedEmail = email ?? userRow.email ?? null;
    // userRow.id can differ from the raw Clerk userId when the email already
    // belonged to an older account — see resolveUserRow's docstring. Always
    // use the canonical id from the DB row downstream.
    const effectiveUserId = userRow.id;
    const callerIsAdmin = userRow.isAdmin === true || isAdminEmail(resolvedEmail);

    // Banned check on the real caller (not the impersonated target). Admins
    // bypass the ban check so they can never lock themselves out.
    if (userRow.bannedAt && !callerIsAdmin) {
      res.status(403).json({ error: "Account banned" });
      return;
    }

    // Admin impersonation: if the real caller is an admin AND a valid signed
    // impersonation cookie is present, override req.userId so downstream
    // handlers operate on the impersonated user's data. Keep req.userEmail at
    // the admin's email so requireAdmin and isAdmin checks continue to work
    // (impersonation does NOT escalate permissions for the target user).
    let impersonating: { id: string; email: string | null } | null = null;
    const impersonatedId = readImpersonatedUserId(req);
    if (impersonatedId && isAdminEmail(resolvedEmail) && impersonatedId !== effectiveUserId) {
      const [target] = await db
        .select()
        .from(users)
        .where(eq(users.id, impersonatedId))
        .limit(1);
      if (target) {
        impersonating = { id: target.id, email: target.email ?? null };
      }
    }
    req.userId = impersonating ? impersonating.id : effectiveUserId;
    req.userEmail = resolvedEmail;
    req.isAdmin = callerIsAdmin;
    req.impersonating = impersonating;
    next();
  } catch (err) {
    req.log?.error({ err }, "requireAuth failed");
    res.status(500).json({ error: "Auth error" });
  }
}
