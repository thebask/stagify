import { pgTable, text, timestamp, integer, boolean, serial, uniqueIndex, index } from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email"),
  credits: integer("credits").notNull().default(0),
  signupBonusGranted: boolean("signup_bonus_granted").notNull().default(false),
  stripeCustomerId: text("stripe_customer_id"),
  isAdmin: boolean("is_admin").notNull().default(false),
  bannedAt: timestamp("banned_at", { withTimezone: true }),
  // First time this user landed and we created their personal copy of the
  // admin-curated "Examples" project (or skipped because none existed).
  // Set once, never cleared: deleting the Examples project does NOT cause
  // it to be re-seeded.
  examplesSeededAt: timestamp("examples_seeded_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const creditTransactions = pgTable(
  "credit_transactions",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    delta: integer("delta").notNull(),
    reason: text("reason").notNull(),
    stripeSessionId: text("stripe_session_id"),
    // Application-supplied idempotency key for non-Stripe transactions
    // (refunds, boot recovery). Unique when set; uniqueness scoped per user
    // so two different users with the same `refund_preview_error:photo:42`
    // key don't collide.
    idempotencyKey: text("idempotency_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => ({
    stripeSessionIdUnique: uniqueIndex("credit_transactions_stripe_session_id_unique").on(
      t.stripeSessionId,
    ),
    idempotencyKeyUnique: uniqueIndex(
      "credit_transactions_user_idempotency_key_unique",
    ).on(t.userId, t.idempotencyKey),
    // Admin queries (revenue, purchases per user, recent payments) and
    // user-facing transaction history both scan by user_id sorted by created_at.
    userCreatedIdx: index("credit_transactions_user_created_idx").on(
      t.userId,
      t.createdAt,
    ),
    // /admin/payments scans all purchases recent-first.
    createdIdx: index("credit_transactions_created_idx").on(t.createdAt),
  }),
);

// Tombstone table: persists Clerk user IDs (and email snapshots) for accounts
// that have been deleted. Checked by resolveUserRow before granting the signup
// bonus so that delete-and-recreate cycles cannot obtain unlimited free credits.
export const deletedClerkAccounts = pgTable("deleted_clerk_accounts", {
  clerkUserId: text("clerk_user_id").primaryKey(),
  email: text("email"),
  deletedAt: timestamp("deleted_at", { withTimezone: true }).defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type CreditTransaction = typeof creditTransactions.$inferSelect;
export type DeletedClerkAccount = typeof deletedClerkAccounts.$inferSelect;
