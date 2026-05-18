import { Router, type IRouter, type Request, type Response } from "express";
import { sql, eq } from "drizzle-orm";
import { db, users } from "@workspace/db";
import { CREDIT_PACKS } from "./credits";
import { addCredits } from "../lib/credits";
import {
  makeImpersonationCookie,
  clearImpersonationCookie,
} from "../lib/impersonation";

const router: IRouter = Router();

// Historical (packId, credits) → priceCents map. Add a row whenever pack
// pricing changes so old credit_transactions stay accurately priced.
const HISTORICAL_PACK_PRICES: Array<{ id: string; credits: number; priceCents: number }> = [
  // Pre-rescale packs (1cr per photo era).
  { id: "starter", credits: 10, priceCents: 900 },
  { id: "pro", credits: 50, priceCents: 2900 },
  { id: "studio", credits: 200, priceCents: 9900 },
];

function priceCentsFromReason(reason: string, delta: number): number {
  // reason looks like "purchase:starter:evt_xxx" or "purchase:starter"
  const parts = reason.split(":");
  const packId = parts[1];
  if (!packId) return 0;
  const current = CREDIT_PACKS.find((p) => p.id === packId);
  if (current && current.credits === delta) return current.priceCents;
  const historical = HISTORICAL_PACK_PRICES.find(
    (p) => p.id === packId && p.credits === delta,
  );
  if (historical) return historical.priceCents;
  // Unknown (packId, credits) — do NOT fabricate revenue; count as 0.
  return 0;
}

router.get("/overview", async (_req: Request, res: Response) => {
  const [
    [usersAgg],
    [jobsAgg],
    [photosAgg],
    [previewAgg],
    [finalAgg],
    [creditsAgg],
    purchases,
    [active7],
    [active30],
  ] = await Promise.all([
    db.execute<{ total: number; new7: number; new30: number }>(sql`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS new7,
        COUNT(*) FILTER (WHERE created_at > now() - interval '30 days')::int AS new30
      FROM users
    `).then((r) => r.rows),
    db.execute<{ total: number }>(sql`SELECT COUNT(*)::int AS total FROM jobs`).then(
      (r) => r.rows,
    ),
    db.execute<{ total: number }>(sql`SELECT COUNT(*)::int AS total FROM photos`).then(
      (r) => r.rows,
    ),
    db.execute<{ total: number }>(sql`
      SELECT COUNT(*)::int AS total FROM credit_transactions
      WHERE reason LIKE 'preview:%' OR reason LIKE 'regenerate:%'
    `).then((r) => r.rows),
    db.execute<{ total: number }>(sql`
      SELECT COUNT(*)::int AS total FROM credit_transactions WHERE reason LIKE 'final:%'
    `).then((r) => r.rows),
    db.execute<{ total: number }>(sql`SELECT COALESCE(SUM(credits),0)::int AS total FROM users`).then(
      (r) => r.rows,
    ),
    db.execute<{ reason: string; delta: number; created_at: string }>(sql`
      SELECT reason, delta, created_at FROM credit_transactions
      WHERE delta > 0 AND reason LIKE 'purchase:%'
    `).then((r) => r.rows),
    db.execute<{ total: number }>(sql`
      SELECT COUNT(DISTINCT j.user_id)::int AS total
      FROM jobs j WHERE j.updated_at > now() - interval '7 days'
    `).then((r) => r.rows),
    db.execute<{ total: number }>(sql`
      SELECT COUNT(DISTINCT j.user_id)::int AS total
      FROM jobs j WHERE j.updated_at > now() - interval '30 days'
    `).then((r) => r.rows),
  ]);

  const now = Date.now();
  const ms7 = 7 * 24 * 3600 * 1000;
  const ms30 = 30 * 24 * 3600 * 1000;
  let revAll = 0;
  let rev7 = 0;
  let rev30 = 0;
  for (const p of purchases) {
    const cents = priceCentsFromReason(p.reason, p.delta);
    revAll += cents;
    const t = new Date(p.created_at).getTime();
    if (now - t <= ms7) rev7 += cents;
    if (now - t <= ms30) rev30 += cents;
  }

  res.json({
    totalUsers: usersAgg?.total ?? 0,
    newUsers7d: usersAgg?.new7 ?? 0,
    newUsers30d: usersAgg?.new30 ?? 0,
    activeUsers7d: active7?.total ?? 0,
    activeUsers30d: active30?.total ?? 0,
    totalJobs: jobsAgg?.total ?? 0,
    totalPhotos: photosAgg?.total ?? 0,
    previewsGenerated: previewAgg?.total ?? 0,
    finalsGenerated: finalAgg?.total ?? 0,
    creditsInCirculation: creditsAgg?.total ?? 0,
    revenueCentsAllTime: revAll,
    revenueCents30d: rev30,
    revenueCents7d: rev7,
  });
});

router.get("/users", async (_req: Request, res: Response) => {
  const userRows = await db
    .execute<{
      id: string;
      email: string | null;
      credits: number;
      signup_bonus_granted: boolean;
      is_admin: boolean;
      banned_at: string | null;
      created_at: string;
    }>(
      sql`SELECT id, email, credits, signup_bonus_granted, is_admin, banned_at, created_at
          FROM users ORDER BY created_at DESC LIMIT 500`,
    )
    .then((r) => r.rows);

  const [jobAgg, photoAgg, finalAgg, txAgg, lastActivity] = await Promise.all([
    db
      .execute<{ user_id: string; n: number }>(
        sql`SELECT user_id, COUNT(*)::int AS n FROM jobs GROUP BY user_id`,
      )
      .then((r) => r.rows),
    db
      .execute<{ user_id: string; n: number }>(
        sql`SELECT j.user_id, COUNT(p.id)::int AS n
            FROM photos p JOIN jobs j ON j.id = p.job_id GROUP BY j.user_id`,
      )
      .then((r) => r.rows),
    db
      .execute<{ user_id: string; n: number }>(
        sql`SELECT j.user_id, COUNT(p.id)::int AS n
            FROM photos p JOIN jobs j ON j.id = p.job_id
            WHERE p.status = 'final_ready' GROUP BY j.user_id`,
      )
      .then((r) => r.rows),
    db
      .execute<{
        user_id: string;
        reason: string;
        delta: number;
      }>(
        sql`SELECT user_id, reason, delta FROM credit_transactions
            WHERE delta > 0 AND reason LIKE 'purchase:%'`,
      )
      .then((r) => r.rows),
    db
      .execute<{ user_id: string; last: string }>(
        sql`SELECT user_id, MAX(updated_at) AS last FROM jobs GROUP BY user_id`,
      )
      .then((r) => r.rows),
  ]);

  const jobsBy = new Map(jobAgg.map((r) => [r.user_id, r.n]));
  const photosBy = new Map(photoAgg.map((r) => [r.user_id, r.n]));
  const finalsBy = new Map(finalAgg.map((r) => [r.user_id, r.n]));
  const lastBy = new Map(lastActivity.map((r) => [r.user_id, r.last]));
  const purchasesBy = new Map<string, { credits: number; cents: number }>();
  for (const t of txAgg) {
    const cur = purchasesBy.get(t.user_id) ?? { credits: 0, cents: 0 };
    cur.credits += t.delta;
    cur.cents += priceCentsFromReason(t.reason, t.delta);
    purchasesBy.set(t.user_id, cur);
  }

  const out = userRows.map((u) => {
    const jobs = jobsBy.get(u.id) ?? 0;
    const photos = photosBy.get(u.id) ?? 0;
    const finals = finalsBy.get(u.id) ?? 0;
    const purchase = purchasesBy.get(u.id) ?? { credits: 0, cents: 0 };
    // Engagement score: revenue ($) + finals*5 + jobs*2 + photos*1, capped at 100.
    const raw =
      Math.floor(purchase.cents / 100) * 1 + finals * 5 + jobs * 2 + photos * 1;
    const score = Math.max(0, Math.min(100, raw));
    return {
      id: u.id,
      email: u.email,
      credits: u.credits,
      signupBonusGranted: u.signup_bonus_granted,
      isAdmin: u.is_admin === true,
      bannedAt: u.banned_at ? new Date(u.banned_at).toISOString() : null,
      createdAt: new Date(u.created_at).toISOString(),
      jobsCount: jobs,
      photosCount: photos,
      finalsCount: finals,
      creditsPurchased: purchase.credits,
      revenueCents: purchase.cents,
      lastActivityAt: lastBy.get(u.id) ? new Date(lastBy.get(u.id)!).toISOString() : null,
      engagementScore: score,
    };
  });
  res.json(out);
});

router.get("/usage", async (_req: Request, res: Response) => {
  const [signups, jobsCreated, previews, finals, purchases] = await Promise.all([
    db
      .execute<{ d: string; n: number }>(
        sql`SELECT date_trunc('day', created_at) AS d, COUNT(*)::int AS n
            FROM users WHERE created_at > now() - interval '30 days'
            GROUP BY 1 ORDER BY 1`,
      )
      .then((r) => r.rows),
    db
      .execute<{ d: string; n: number }>(
        sql`SELECT date_trunc('day', created_at) AS d, COUNT(*)::int AS n
            FROM jobs WHERE created_at > now() - interval '30 days'
            GROUP BY 1 ORDER BY 1`,
      )
      .then((r) => r.rows),
    db
      .execute<{ d: string; n: number }>(
        sql`SELECT date_trunc('day', created_at) AS d, COUNT(*)::int AS n
            FROM credit_transactions
            WHERE created_at > now() - interval '30 days'
              AND (reason LIKE 'preview:%' OR reason LIKE 'regenerate:%')
            GROUP BY 1 ORDER BY 1`,
      )
      .then((r) => r.rows),
    db
      .execute<{ d: string; n: number }>(
        sql`SELECT date_trunc('day', created_at) AS d, COUNT(*)::int AS n
            FROM credit_transactions
            WHERE created_at > now() - interval '30 days' AND reason LIKE 'final:%'
            GROUP BY 1 ORDER BY 1`,
      )
      .then((r) => r.rows),
    db
      .execute<{ d: string; reason: string; delta: number }>(
        sql`SELECT date_trunc('day', created_at) AS d, reason, delta
            FROM credit_transactions
            WHERE created_at > now() - interval '30 days'
              AND delta > 0 AND reason LIKE 'purchase:%'`,
      )
      .then((r) => r.rows),
  ]);

  const dayKey = (s: string) => new Date(s).toISOString().slice(0, 10);
  const days: Record<string, {
    date: string;
    signups: number;
    jobsCreated: number;
    previews: number;
    finals: number;
    revenueCents: number;
  }> = {};
  const ensure = (k: string) => {
    if (!days[k]) days[k] = { date: k, signups: 0, jobsCreated: 0, previews: 0, finals: 0, revenueCents: 0 };
    return days[k];
  };
  for (const r of signups) ensure(dayKey(r.d)).signups = r.n;
  for (const r of jobsCreated) ensure(dayKey(r.d)).jobsCreated = r.n;
  for (const r of previews) ensure(dayKey(r.d)).previews = r.n;
  for (const r of finals) ensure(dayKey(r.d)).finals = r.n;
  for (const r of purchases) ensure(dayKey(r.d)).revenueCents += priceCentsFromReason(r.reason, r.delta);

  // Backfill missing days for the last 30.
  const today = new Date();
  for (let i = 29; i >= 0; i--) {
    const d = new Date(today);
    d.setUTCDate(today.getUTCDate() - i);
    ensure(d.toISOString().slice(0, 10));
  }

  const out = Object.values(days).sort((a, b) => a.date.localeCompare(b.date));
  res.json(out);
});

router.get("/payments", async (_req: Request, res: Response) => {
  const rows = await db
    .execute<{
      id: number;
      user_id: string;
      email: string | null;
      reason: string;
      delta: number;
      stripe_session_id: string | null;
      created_at: string;
    }>(sql`
      SELECT t.id, t.user_id, u.email, t.reason, t.delta, t.stripe_session_id, t.created_at
      FROM credit_transactions t
      LEFT JOIN users u ON u.id = t.user_id
      WHERE t.delta > 0 AND t.reason LIKE 'purchase:%'
      ORDER BY t.created_at DESC
      LIMIT 200
    `)
    .then((r) => r.rows);

  res.json(
    rows.map((r) => {
      const packId = r.reason.split(":")[1] ?? null;
      return {
        id: r.id,
        userId: r.user_id,
        email: r.email,
        packId,
        credits: r.delta,
        priceCents: priceCentsFromReason(r.reason, r.delta),
        stripeSessionId: r.stripe_session_id,
        createdAt: new Date(r.created_at).toISOString(),
      };
    }),
  );
});

router.post("/users/:id/grant-credits", async (req: Request, res: Response) => {
  const targetId = req.params["id"] as string | undefined;
  if (!targetId || typeof targetId !== "string") {
    res.status(400).json({ error: "Missing user id" });
    return;
  }
  const body = req.body as { amount?: unknown; note?: unknown };
  const amount = Number(body.amount);
  if (!Number.isInteger(amount) || amount <= 0 || amount > 10000) {
    res.status(400).json({ error: "amount must be a positive integer <= 10000" });
    return;
  }
  const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
  if (!target) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  const note = typeof body.note === "string" ? body.note.slice(0, 80).replace(/[^\w\s.,!?-]/g, "") : "";
  const reason = note ? `grant:admin:${note}` : "grant:admin";
  await addCredits(targetId, amount, reason);
  const [updated] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
  res.json({ userId: targetId, credits: updated?.credits ?? 0, granted: amount });
});

// Merge two user accounts that share the same email. All credit transactions
// and jobs from `dropId` are reassigned to `keepId`, the remaining credit
// balance from `dropId` is added to `keepId`, and the duplicate row is
// deleted. Wrapped in a DB transaction so partial failures cannot leave
// orphaned data. Both users must share the same (case-insensitive) email as
// a safety check — admins cannot use this to merge unrelated accounts.
router.post("/users/:keepId/merge/:dropId", async (req: Request, res: Response) => {
  const keepId = req.params["keepId"] as string | undefined;
  const dropId = req.params["dropId"] as string | undefined;
  if (!keepId || !dropId || keepId === dropId) {
    res.status(400).json({ error: "Invalid ids" });
    return;
  }
  const [keep] = await db.select().from(users).where(eq(users.id, keepId)).limit(1);
  const [drop] = await db.select().from(users).where(eq(users.id, dropId)).limit(1);
  if (!keep || !drop) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  const ke = (keep.email ?? "").trim().toLowerCase();
  const de = (drop.email ?? "").trim().toLowerCase();
  if (!ke || !de || ke !== de) {
    res.status(400).json({ error: "Users do not share the same email" });
    return;
  }
  const updated = await db.transaction(async (tx) => {
    await tx.execute(sql`
      UPDATE credit_transactions
      SET user_id = ${keepId},
          reason = 'merge_from:' || ${dropId} || ':' || reason
      WHERE user_id = ${dropId}
    `);
    await tx.execute(sql`UPDATE jobs SET user_id = ${keepId} WHERE user_id = ${dropId}`);
    await tx.execute(sql`
      UPDATE users
      SET credits = credits + ${drop.credits ?? 0}, updated_at = now()
      WHERE id = ${keepId}
    `);
    await tx.execute(sql`DELETE FROM users WHERE id = ${dropId}`);
    const [u] = await tx.select().from(users).where(eq(users.id, keepId)).limit(1);
    return u;
  });
  req.log?.info(
    { keepId, dropId, droppedCredits: drop.credits ?? 0 },
    "merged duplicate user",
  );
  res.json({
    keepId,
    dropId,
    email: updated?.email ?? null,
    credits: updated?.credits ?? 0,
  });
});

// Promote a user to admin (DB flag). The env ADMIN_EMAILS list still works as
// an emergency bootstrap so the very first admin can be set without DB access.
router.post("/users/:id/promote", async (req: Request, res: Response) => {
  const targetId = req.params["id"] as string | undefined;
  if (!targetId) {
    res.status(400).json({ error: "Missing user id" });
    return;
  }
  const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
  if (!target) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  await db
    .update(users)
    .set({ isAdmin: true, updatedAt: new Date() })
    .where(eq(users.id, targetId));
  req.log?.info({ targetId, by: req.userEmail }, "user promoted to admin");
  res.json({ userId: targetId, isAdmin: true });
});

router.post("/users/:id/demote", async (req: Request, res: Response) => {
  const targetId = req.params["id"] as string | undefined;
  if (!targetId) {
    res.status(400).json({ error: "Missing user id" });
    return;
  }
  if (targetId === req.userId) {
    res.status(400).json({ error: "You cannot demote yourself" });
    return;
  }
  const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
  if (!target) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  await db
    .update(users)
    .set({ isAdmin: false, updatedAt: new Date() })
    .where(eq(users.id, targetId));
  req.log?.info({ targetId, by: req.userEmail }, "user demoted from admin");
  res.json({ userId: targetId, isAdmin: false });
});

router.post("/users/:id/ban", async (req: Request, res: Response) => {
  const targetId = req.params["id"] as string | undefined;
  if (!targetId) {
    res.status(400).json({ error: "Missing user id" });
    return;
  }
  if (targetId === req.userId) {
    res.status(400).json({ error: "You cannot ban yourself" });
    return;
  }
  const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
  if (!target) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  if (target.isAdmin) {
    res.status(400).json({ error: "Demote this admin before banning" });
    return;
  }
  const now = new Date();
  await db
    .update(users)
    .set({ bannedAt: now, updatedAt: now })
    .where(eq(users.id, targetId));
  req.log?.warn({ targetId, by: req.userEmail }, "user banned");
  res.json({ userId: targetId, bannedAt: now.toISOString() });
});

router.post("/users/:id/unban", async (req: Request, res: Response) => {
  const targetId = req.params["id"] as string | undefined;
  if (!targetId) {
    res.status(400).json({ error: "Missing user id" });
    return;
  }
  const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
  if (!target) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  await db
    .update(users)
    .set({ bannedAt: null, updatedAt: new Date() })
    .where(eq(users.id, targetId));
  req.log?.info({ targetId, by: req.userEmail }, "user unbanned");
  res.json({ userId: targetId, bannedAt: null });
});

// IMPORTANT: declare the literal "/impersonate/stop" route BEFORE the
// parameterized "/impersonate/:id" route. Otherwise Express matches the
// literal word "stop" as :id and returns 404 (no user with id "stop"),
// which would leave admins permanently stuck in an impersonation session.
router.post("/impersonate/stop", async (_req: Request, res: Response) => {
  res.setHeader("Set-Cookie", clearImpersonationCookie());
  res.json({ ok: true });
});

// Start impersonating a user. Sets a signed HttpOnly cookie; subsequent
// requests from this admin act as the target user (req.userId override in
// requireAuth) while req.userEmail stays the admin's email so admin gates
// continue to allow stopping impersonation.
router.post("/impersonate/:id", async (req: Request, res: Response) => {
  const targetId = req.params["id"] as string | undefined;
  if (!targetId || typeof targetId !== "string") {
    res.status(400).json({ error: "Missing user id" });
    return;
  }
  const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
  if (!target) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  res.setHeader("Set-Cookie", makeImpersonationCookie(target.id));
  res.json({ userId: target.id, email: target.email ?? null });
});

export default router;
