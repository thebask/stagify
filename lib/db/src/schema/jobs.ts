import { pgTable, serial, text, timestamp, integer, jsonb, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { users } from "./users";

export const jobs = pgTable(
  "jobs",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    status: text("status").notNull().default("draft"),
    photoCount: integer("photo_count").notNull().default(0),
    // Per-room-type staging accent plan committed on the first photo of each
    // room type in this job. Subsequent photos of the same room reuse this list
    // so accents (towels, plants, hangers, books, etc.) stay consistent across
    // all photos of the same room within the project.
    // Shape: { [roomType: string]: string[] }
    stagingAccents: jsonb("staging_accents").$type<Record<string, string[]>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => ({
    userCreatedIdx: index("jobs_user_id_created_at_idx").on(t.userId, t.createdAt),
    userUpdatedIdx: index("jobs_user_id_updated_at_idx").on(t.userId, t.updatedAt),
    statusIdx: index("jobs_status_idx").on(t.status),
  }),
);

export const insertJobSchema = createInsertSchema(jobs).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type Job = typeof jobs.$inferSelect;
export type InsertJob = z.infer<typeof insertJobSchema>;
