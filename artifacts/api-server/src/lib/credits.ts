import { eq, sql } from "drizzle-orm";
import { db, users, creditTransactions } from "@workspace/db";

export class InsufficientCreditsError extends Error {
  constructor() {
    super("Insufficient credits");
    this.name = "InsufficientCreditsError";
  }
}

export async function getCredits(userId: string): Promise<number> {
  const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  return u?.credits ?? 0;
}

// Atomic: balance decrement + transaction record in a single DB transaction.
// If the insert fails (e.g. constraint violation), the decrement rolls back.
export async function chargeCredits(
  userId: string,
  amount: number,
  reason: string,
): Promise<number> {
  if (amount <= 0) throw new Error("amount must be > 0");
  return db.transaction(async (tx) => {
    const result = await tx
      .update(users)
      .set({ credits: sql`${users.credits} - ${amount}`, updatedAt: new Date() })
      .where(sql`${users.id} = ${userId} AND ${users.credits} >= ${amount}`)
      .returning({ credits: users.credits });
    if (result.length === 0) throw new InsufficientCreditsError();
    await tx
      .insert(creditTransactions)
      .values({ userId, delta: -amount, reason });
    return result[0].credits;
  });
}

// Atomic: transaction record + balance increment in a single DB transaction.
// NOT idempotent — every call inserts a new row and increments the balance.
// Each (re)try of the same photo is a separate charge, so it deserves its
// own refund; deduping here would silently drop legitimate refunds across
// repeated attempts. For retry-safe refunds (boot recovery), use
// `refundCreditsIdempotent` instead.
export async function refundCredits(
  userId: string,
  amount: number,
  reason: string,
): Promise<void> {
  if (amount <= 0) throw new Error("amount must be > 0");
  await db.transaction(async (tx) => {
    await tx
      .insert(creditTransactions)
      .values({ userId, delta: amount, reason });
    await tx
      .update(users)
      .set({ credits: sql`${users.credits} + ${amount}`, updatedAt: new Date() })
      .where(eq(users.id, userId));
  });
}

// Idempotent variant: writes `idempotencyKey` to the unique-indexed column.
// A second call with the same (userId, idempotencyKey) is a silent no-op.
// Use only for refunds that may legitimately be retried by the system on
// the same logical event — primarily boot recovery, where a process crash
// during refund must not lead to double-refund on the next boot.
export async function refundCreditsIdempotent(
  userId: string,
  amount: number,
  reason: string,
  idempotencyKey: string,
): Promise<void> {
  if (amount <= 0) throw new Error("amount must be > 0");
  try {
    await db.transaction(async (tx) => {
      await tx
        .insert(creditTransactions)
        .values({ userId, delta: amount, reason, idempotencyKey });
      await tx
        .update(users)
        .set({ credits: sql`${users.credits} + ${amount}`, updatedAt: new Date() })
        .where(eq(users.id, userId));
    });
  } catch (err: unknown) {
    const e = err as { code?: string };
    if (e?.code === "23505") return;
    throw err;
  }
}

export function chargeCredit(userId: string, reason: string): Promise<number> {
  return chargeCredits(userId, 1, reason);
}

export function refundCredit(userId: string, reason: string): Promise<void> {
  return refundCredits(userId, 1, reason);
}

// Atomic & idempotent via the unique index on credit_transactions.stripe_session_id.
// If the insert violates the unique constraint, the whole transaction rolls back
// (including the balance update) and we return false. This prevents the very
// rare case where a webhook is re-delivered while the previous one is still
// committing: only one INSERT can succeed, only one INCREMENT is applied.
export async function addCredits(
  userId: string,
  amount: number,
  reason: string,
  stripeSessionId?: string,
): Promise<boolean> {
  try {
    return await db.transaction(async (tx) => {
      await tx.insert(creditTransactions).values({
        userId,
        delta: amount,
        reason,
        stripeSessionId: stripeSessionId ?? null,
      });
      await tx
        .update(users)
        .set({ credits: sql`${users.credits} + ${amount}`, updatedAt: new Date() })
        .where(eq(users.id, userId));
      return true;
    });
  } catch (err: unknown) {
    const e = err as { code?: string; constraint?: string };
    // 23505 = unique_violation. If a stripeSessionId was supplied and it
    // collided, this purchase was already credited — return false so the
    // caller knows not to re-send the receipt email.
    if (e?.code === "23505" && stripeSessionId) return false;
    throw err;
  }
}
