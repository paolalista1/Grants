import { sql } from "drizzle-orm";
import { pgTable, text, varchar, serial, integer, timestamp, jsonb, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const nonprofits = pgTable("nonprofits", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  ein: text("ein"),
  mission: text("mission"),
  founded: text("founded"),
  annualBudget: integer("annual_budget"),
  serviceArea: text("service_area").array(),
  grantMatchingTerms: text("grant_matching_terms").array(),
  programs: jsonb("programs").$type<Array<{ name: string; description: string }>>(),
  outcomes: jsonb("outcomes").$type<Array<{ metric: string; value: string }>>(),
  personnel: jsonb("personnel").$type<Array<{ name: string; title: string }>>(),
  preferredGrantMin: integer("preferred_grant_min"),
  preferredGrantMax: integer("preferred_grant_max"),
  excludeKeywords: text("exclude_keywords").array(),
  narrativeBlocks: jsonb("narrative_blocks").$type<Record<string, string>>(),
  profileComplete: boolean("profile_complete").default(false),
  websiteUrl: text("website_url"),
  instagramUrl: text("instagram_url"),
  websiteData: jsonb("website_data").$type<{
    title: string;
    metaDescription: string;
    pages: Array<{
      path: string;
      snippet: string;
    }>;
    scrapedAt: string;
  }>(),
  websiteScrapedAt: timestamp("website_scraped_at"),
  instagramData: jsonb("instagram_data").$type<{
    handle: string;
    bio: string | null;
    followerCount: number | null;
    followingCount: number | null;
    postCount: number | null;
    profileName: string | null;
    recentPosts: Array<{
      caption: string;
      timestamp: string;
      likes: number | null;
      comments: number | null;
      type: string;
      shortcode: string;
    }>;
    scrapedAt: string;
  }>(),
  instagramScrapedAt: timestamp("instagram_scraped_at"),
  fieldConfidence: jsonb("field_confidence").$type<Record<string, string>>(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const documents = pgTable("documents", {
  id: serial("id").primaryKey(),
  nonprofitId: integer("nonprofit_id").references(() => nonprofits.id, { onDelete: "cascade" }),
  filename: text("filename").notNull(),
  filePath: text("file_path").notNull(),
  docType: text("doc_type"),
  extractedText: text("extracted_text"),
  uploadedAt: timestamp("uploaded_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const grants = pgTable("grants", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  funder: text("funder").notNull(),
  amountMin: integer("amount_min"),
  amountMax: integer("amount_max"),
  deadline: timestamp("deadline"),
  url: text("url"),
  description: text("description"),
  eligibility: text("eligibility"),
  focusAreas: text("focus_areas").array(),
  funderType: text("funder_type"),
  matchScore: integer("match_score"),
  matchCategory: text("match_category"),
  matchRationale: text("match_rationale"),
  source: text("source").default("manual"),
  grantsGovId: text("grants_gov_id"),
  opportunityNumber: text("opportunity_number"),
  agencyCode: text("agency_code"),
  status: text("status").default("discovered"),
  discoveredDate: timestamp("discovered_date").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const applications = pgTable("applications", {
  id: serial("id").primaryKey(),
  grantId: integer("grant_id").references(() => grants.id, { onDelete: "cascade" }).notNull(),
  nonprofitId: integer("nonprofit_id").references(() => nonprofits.id, { onDelete: "cascade" }),
  generatedResponses: jsonb("generated_responses").$type<Record<string, string>>(),
  recommendedAmount: integer("recommended_amount"),
  amountJustification: text("amount_justification"),
  budgetTable: jsonb("budget_table").$type<Array<{ lineItem: string; amount: number }>>(),
  status: text("status").default("drafting"),
  submittedDate: timestamp("submitted_date"),
  outcome: text("outcome"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertNonprofitSchema = createInsertSchema(nonprofits).omit({ id: true, createdAt: true });
export const insertDocumentSchema = createInsertSchema(documents).omit({ id: true, uploadedAt: true });
export const insertGrantSchema = createInsertSchema(grants).omit({ id: true, discoveredDate: true });
export const insertApplicationSchema = createInsertSchema(applications).omit({ id: true, createdAt: true });

export type Nonprofit = typeof nonprofits.$inferSelect;
export type InsertNonprofit = z.infer<typeof insertNonprofitSchema>;
export type Document = typeof documents.$inferSelect;
export type InsertDocument = z.infer<typeof insertDocumentSchema>;
export type Grant = typeof grants.$inferSelect;
export type InsertGrant = z.infer<typeof insertGrantSchema>;
export type Application = typeof applications.$inferSelect;
export type InsertApplication = z.infer<typeof insertApplicationSchema>;
