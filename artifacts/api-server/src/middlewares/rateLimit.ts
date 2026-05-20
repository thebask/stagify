import type { Request, Response, NextFunction } from "express";
import { pool } from "@workspace/db";

// Per-user concurrent AI generation cap. We can't trust the HTTP request
// lifetime as a proxy for AI work because the actual generation runs in a
// background task long after the response is sent. Instead we count the
// photos currently in `analyzing` or `finalizing` for this user.

const MAX_INFLIGHT_PER_USER = 6;

export async function generationRateLimit(req: Request, res: Response, next: NextFunction) {
  const userId = req.userId;
  if (!userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  try {
    const { rows } = await pool.query<{ n: string }>(
      `SELECT COUNT(*)::text AS n
         FROM photos p
         INNER JOIN jobs j ON j.id = p.job_id
        WHERE j.user_id = $1
          AND p.status IN ('analyzing', 'finalizing')`,
      [userId],
    );
    const current = Number(rows[0]?.n ?? 0);
    if (current >= MAX_INFLIGHT_PER_USER) {
      res.status(429).json({
        error: `You already have ${current} renders in progress. Please wait for some to finish (limit: ${MAX_INFLIGHT_PER_USER}).`,
      });
      return;
    }
    next();
  } catch (err) {
    req.log?.error({ err }, "Rate limit check failed");
    next();
  }
}

// Per-user in-memory rate limiter for lightweight AI endpoints that are free
// to call but still trigger an upstream LLM request (e.g. improve-notes).
// Each user is allowed `maxPerWindow` calls within a rolling `windowMs` window.
const userBuckets = new Map<string, { count: number; resetAt: number }>();

export function userActionRateLimit(maxPerWindow: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const userId = req.userId;
    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const now = Date.now();
    const bucket = userBuckets.get(userId);
    if (!bucket || bucket.resetAt < now) {
      userBuckets.set(userId, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (bucket.count >= maxPerWindow) {
      res.status(429).json({ error: "Too many requests, slow down." });
      return;
    }
    bucket.count++;
    next();
  };
}

// Per-IP simple in-memory limiter for unauthenticated traffic.
const ipBuckets = new Map<string, { count: number; resetAt: number }>();
export function ipRateLimit(maxPerMinute: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip ?? req.socket.remoteAddress ?? "unknown";
    const now = Date.now();
    const bucket = ipBuckets.get(ip);
    if (!bucket || bucket.resetAt < now) {
      ipBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
      next();
      return;
    }
    if (bucket.count >= maxPerMinute) {
      res.status(429).json({ error: "Too many requests, slow down." });
      return;
    }
    bucket.count++;
    next();
  };
}
