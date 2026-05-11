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

export async function chargeCredits(
  userId: string,
  amount: number,
  reason: string,
): Promise<number> {
  if (amount <= 0) throw new Error("amount must be > 0");
  const result = await db
    .update(users)
    .set({ credits: sql`${users.credits} - ${amount}`, updatedAt: new Date() })
    .where(sql`${users.id} = ${userId} AND ${users.credits} >= ${amount}`)
    .returning({ credits: users.credits });
  if (result.length === 0) throw new InsufficientCreditsError();
  await db.insert(creditTransactions).values({ userId, delta: -amount, reason });
  return result[0].credits;
}

export async function refundCredits(
  userId: string,
  amount: number,
  reason: string,
): Promise<void> {
  if (amount <= 0) throw new Error("amount must be > 0");
  await db
    .update(users)
    .set({ credits: sql`${users.credits} + ${amount}`, updatedAt: new Date() })
    .where(eq(users.id, userId));
  await db.insert(creditTransactions).values({ userId, delta: amount, reason });
}

export function chargeCredit(userId: string, reason: string): Promise<number> {
  return chargeCredits(userId, 1, reason);
}

export function refundCredit(userId: string, reason: string): Promise<void> {
  return refundCredits(userId, 1, reason);
}

export async function addCredits(
  userId: string,
  amount: number,
  reason: string,
  stripeSessionId?: string,
): Promise<boolean> {
  if (stripeSessionId) {
    const existing = await db
      .select({ id: creditTransactions.id })
      .from(creditTransactions)
      .where(eq(creditTransactions.stripeSessionId, stripeSessionId))
      .limit(1);
    if (existing.length > 0) return false;
  }
  await db
    .update(users)
    .set({ credits: sql`${users.credits} + ${amount}`, updatedAt: new Date() })
    .where(eq(users.id, userId));
  await db.insert(creditTransactions).values({
    userId,
    delta: amount,
    reason,
    stripeSessionId: stripeSessionId ?? null,
  });
  return true;
}
