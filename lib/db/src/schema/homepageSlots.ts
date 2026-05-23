import { pgTable, text, integer, timestamp } from "drizzle-orm/pg-core";

/**
 * Admin-assigned slots that drive the public landing page.
 *
 * Each row is one slot (primary key = slot name). Path columns are snapshots
 * of an admin's source photo, copied verbatim — object storage paths are
 * content-addressed and never overwritten, so it is safe to keep the
 * snapshot even if the source photo is later deleted.
 *
 * Slot vocabulary (enforced in the route layer, not at the DB level so we
 * can add new slots without a migration):
 *   - `hero_before` / `hero_after` — the big before/after on the top of the
 *     landing page.
 *   - `tour_1` .. `tour_5` — the five examples in the "details matter" tour
 *     section. Each can carry a per-slot caption.
 */
export const homepageSlots = pgTable("homepage_slots", {
  slot: text("slot").primaryKey(),
  name: text("name").notNull(),
  originalPath: text("original_path").notNull(),
  previewPath: text("preview_path"),
  finalPath: text("final_path"),
  ultraPath: text("ultra_path"),
  caption: text("caption"),
  sourcePhotoId: integer("source_photo_id"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export type HomepageSlot = typeof homepageSlots.$inferSelect;
