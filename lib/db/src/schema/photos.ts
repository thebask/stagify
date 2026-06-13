import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  jsonb,
  index,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { jobs } from "./jobs";

export const photos = pgTable("photos", {
  id: serial("id").primaryKey(),
  jobId: integer("job_id")
    .notNull()
    .references(() => jobs.id, { onDelete: "cascade" }),
  originalPath: text("original_path").notNull(),
  originalName: text("original_name").notNull(),
  previewPath: text("preview_path"),
  previousPreviews: jsonb("previous_previews").$type<string[]>().notNull().default([]),
  // Monotonic counter of preview-stage attempts on this photo (initial
  // generate-preview + every regenerate-preview). Used as the canonical
  // basis for the "5 attempts per credit" rule. Never decremented and not
  // mutable by user-facing routes (unlike `previousPreviews`, which is
  // capped and editable via delete-preview-version). Bumped inside the
  // same transaction that charges + claims the photo.
  previewAttemptCount: integer("preview_attempt_count").notNull().default(0),
  // HD render (gpt-image-2 high quality at 1536x1024 / 1024x1536).
  // Historically called "final_path"; kept that DB column name to avoid
  // a data migration. In product copy this is the "HD" tier.
  finalPath: text("final_path"),
  // Ultra render (gpt-image-2 high quality at 3520x2352 / 2352x3520).
  // Generated from original + approved preview-or-HD as references.
  ultraPath: text("ultra_path"),
  // Tier currently being generated while status='finalizing'. Used by the
  // boot/sweep recovery to refund the correct amount (HD=2, Ultra=4).
  // NULL when not in 'finalizing'.
  processingTier: text("processing_tier"),
  status: text("status").notNull().default("uploaded"),
  errorMessage: text("error_message"),
  vision: jsonb("vision"),
  prompt: text("prompt"),
  userNotes: text("user_notes"),
  // When 1, the preview is rendered to look like an authentic photo shot on
  // an iPhone (natural smartphone look) instead of the editorial magazine
  // finish. Sticky per-photo: set on regenerate, honored on every subsequent
  // preview regen. HD/Ultra inherit the look from the approved preview.
  iphoneStyle: integer("iphone_style").notNull().default(0),
  // When set, the photo is archived: hidden from the working job view and
  // skipped by all batch operations (generate previews/finals/ultras,
  // download all, ready-email counts). NULL = active. The user can restore
  // it (clears this column) at any time. Archiving never deletes bytes.
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  approved: integer("approved").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
}, (t) => ({
  // Hot path: GET /jobs/:id loads all photos for a job ordered by id.
  jobIdIdx: index("photos_job_id_idx").on(t.jobId, t.id),
  // Stuck-photo sweep filters on status IN (analyzing,finalizing) AND
  // updated_at < cutoff. Composite index covers both predicates.
  statusUpdatedIdx: index("photos_status_updated_at_idx").on(t.status, t.updatedAt),
}));

export const insertPhotoSchema = createInsertSchema(photos).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type Photo = typeof photos.$inferSelect;
export type InsertPhoto = z.infer<typeof insertPhotoSchema>;
