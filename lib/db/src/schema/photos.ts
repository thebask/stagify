import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  jsonb,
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
  finalPath: text("final_path"),
  status: text("status").notNull().default("uploaded"),
  errorMessage: text("error_message"),
  vision: jsonb("vision"),
  prompt: text("prompt"),
  userNotes: text("user_notes"),
  approved: integer("approved").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const insertPhotoSchema = createInsertSchema(photos).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type Photo = typeof photos.$inferSelect;
export type InsertPhoto = z.infer<typeof insertPhotoSchema>;
