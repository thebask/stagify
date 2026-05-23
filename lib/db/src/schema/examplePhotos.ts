import { pgTable, serial, text, integer, timestamp } from "drizzle-orm/pg-core";

/**
 * Admin-curated "Examples" gallery.
 *
 * Each row is a snapshot of one of the admin's own photos, with the storage
 * paths copied verbatim. When a new (non-admin) user signs in for the first
 * time, the server creates a personal job named "Examples" and inserts a
 * `photos` row for each entry here, copying these paths. From that point on
 * the user owns their copy and can regenerate, delete, etc. without
 * affecting the curated source — and changes the admin makes to the
 * Examples gallery do NOT retroactively rewrite users that already got
 * their copy.
 *
 * `sourcePhotoId` is informational only (so the admin UI can show where a
 * row came from). The render paths in object storage are content-addressed
 * and never overwritten, so snapshotting them is safe even if the original
 * source photo is later deleted.
 */
export const examplePhotos = pgTable("example_photos", {
  id: serial("id").primaryKey(),
  sortOrder: integer("sort_order").notNull().default(0),
  name: text("name").notNull(),
  originalPath: text("original_path").notNull(),
  previewPath: text("preview_path"),
  finalPath: text("final_path"),
  ultraPath: text("ultra_path"),
  userNotes: text("user_notes"),
  sourcePhotoId: integer("source_photo_id"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export type ExamplePhoto = typeof examplePhotos.$inferSelect;
