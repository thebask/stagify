import { eq, sql } from "drizzle-orm";
import { db, users, creditTransactions, photos } from "@workspace/db";

export class InsufficientCreditsError extends Error {
  constructor() {
    super("Insufficient credits");
    this.name = "InsufficientCreditsError";
  }
}

// Thrown when another concurrent request already claimed the photo
// (status flipped to analyzing/finalizing in the meantime). The transaction
// rolls back, so no credits are charged. Caller should map to HTTP 409.
export class PhotoClaimRaceError extends Error {
  constructor() {
    super("Photo is already being generated");
    this.name = "PhotoClaimRaceError";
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

// Atomically: charge the user, record the ledger row, AND flip the photo
// into the in-flight status — all in a single DB transaction.
//
// Why a single transaction: if the process crashes between the charge and
// the photo flip, the photo would stay in 'uploaded' and boot/sweep
// recovery (which only scans analyzing/finalizing) would never refund.
// The credit would be silently lost. Doing both in one tx eliminates that
// crash window: either both commit or neither does.
//
// `claimWhereStatuses` lists the statuses the photo MUST be in for the
// claim to succeed. If the photo has already been claimed by another
// concurrent request, throws PhotoClaimRaceError and the whole transaction
// (including the charge) rolls back — no double-charge.
export async function chargeAndClaimPhoto(opts: {
  userId: string;
  amount: number;
  reason: string;
  photoId: number;
  nextStatus: "analyzing" | "finalizing";
  claimWhereStatuses: ReadonlyArray<
    "uploaded" | "preview_ready" | "final_ready" | "error" | "analyzing" | "finalizing"
  >;
  extraSet?: Partial<typeof photos.$inferInsert>;
  extraWhereSql?: ReturnType<typeof sql>;
}): Promise<void> {
  const {
    userId,
    amount,
    reason,
    photoId,
    nextStatus,
    claimWhereStatuses,
    extraSet,
    extraWhereSql,
  } = opts;
  if (amount < 0) throw new Error("amount must be >= 0");
  await db.transaction(async (tx) => {
    if (amount > 0) {
      const u = await tx
        .update(users)
        .set({ credits: sql`${users.credits} - ${amount}`, updatedAt: new Date() })
        .where(sql`${users.id} = ${userId} AND ${users.credits} >= ${amount}`)
        .returning({ credits: users.credits });
      if (u.length === 0) throw new InsufficientCreditsError();
      await tx
        .insert(creditTransactions)
        .values({ userId, delta: -amount, reason });
    }
    const statusListSql = sql.join(
      claimWhereStatuses.map((s) => sql`${s}`),
      sql`, `,
    );
    const whereSql = extraWhereSql
      ? sql`${photos.id} = ${photoId} AND ${photos.status} IN (${statusListSql}) AND ${extraWhereSql}`
      : sql`${photos.id} = ${photoId} AND ${photos.status} IN (${statusListSql})`;
    const claimed = await tx
      .update(photos)
      .set({
        status: nextStatus,
        errorMessage: null,
        updatedAt: new Date(),
        ...(extraSet ?? {}),
      })
      .where(whereSql)
      .returning({ id: photos.id });
    if (claimed.length === 0) throw new PhotoClaimRaceError();
  });
}

// Atomically: flip the photo OUT of an in-flight status AND refund the user,
// in a single DB transaction with an idempotency key.
//
// Used by the batch endpoints when a later photo's charge fails after some
// have already been claimed — we need to undo the earlier claims (refund +
// reset status). Doing both in one tx with an idempotency key closes the
// crash window that otherwise causes double-refund: if the process crashes
// between the refund and the status reset, recovery picks up the still-
// in-flight photo and refunds it again. With one atomic tx, either both
// commit or neither does, and recovery's refund uses a different (attempt-
// scoped) idempotency key so it won't double-spend.
export async function refundAndResetPhoto(opts: {
  userId: string;
  amount: number;
  reason: string;
  idempotencyKey: string;
  photoId: number;
  fromStatuses: ReadonlyArray<"analyzing" | "finalizing">;
  toStatus: "uploaded" | "preview_ready" | "final_ready" | "error";
  errorMessage: string | null;
}): Promise<void> {
  const { userId, amount, reason, idempotencyKey, photoId, fromStatuses, toStatus, errorMessage } = opts;
  if (amount <= 0) throw new Error("amount must be > 0");
  try {
    await db.transaction(async (tx) => {
      const statusListSql = sql.join(
        fromStatuses.map((s) => sql`${s}`),
        sql`, `,
      );
      const flipped = await tx
        .update(photos)
        .set({ status: toStatus, errorMessage, updatedAt: new Date() })
        .where(sql`${photos.id} = ${photoId} AND ${photos.status} IN (${statusListSql})`)
        .returning({ id: photos.id });
      // Even if the CAS didn't flip (photo already moved on), we still
      // refund — the user paid for an attempt that the system aborted.
      // The idempotency key prevents duplicate refunds across retries.
      await tx
        .insert(creditTransactions)
        .values({ userId, delta: amount, reason, idempotencyKey });
      await tx
        .update(users)
        .set({ credits: sql`${users.credits} + ${amount}`, updatedAt: new Date() })
        .where(eq(users.id, userId));
      void flipped;
    });
  } catch (err: unknown) {
    const e = err as { code?: string };
    if (e?.code === "23505") return; // already refunded for this idempotency key
    throw err;
  }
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
