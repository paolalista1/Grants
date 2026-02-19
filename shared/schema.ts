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
  matchingProfile: jsonb("matching_profile").$type<{
    coreMission: string;
    specificityLevel: "niche" | "moderate" | "broad";
    primaryKeywords: string[];
    secondaryKeywords: string[];
    tertiaryKeywords: string[];
    excludedKeywords: string[];
    notOurFocus: string[];
    populationServed: string[];
    sectorTags: string[];
    uniqueIdentifiers: string[];
    preferredGrantTypes: string[];
    avoidGrantTypes: string[];
  }>(),
  fieldConfidence: jsonb("field_confidence").$type<Record<string, string>>(),
  discoveryStatus: text("discovery_status").default("idle"),
  lastDiscoveryRun: timestamp("last_discovery_run"),
  lastDiscoveryError: text("last_discovery_error"),
  lastDiscoveryGrantsFound: integer("last_discovery_grants_found"),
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
  scoreBreakdown: jsonb("score_breakdown").$type<{
    mission: number;
    missionReason: string;
    keywords: number;
    matchedKeywords: string[];
    geography: number;
    geoReason: string;
    fundingFit: number;
    fundingReason: string;
    successProbability: number;
    probabilityReason: string;
  }>(),
  geographicScope: text("geographic_scope"),
  statesEligible: text("states_eligible").array(),
  grantType: text("grant_type"),
  applicationUrl: text("application_url"),
  source: text("source").default("manual"),
  grantsGovId: text("grants_gov_id"),
  opportunityNumber: text("opportunity_number"),
  agencyCode: text("agency_code"),
  status: text("status").default("discovered"),
  discoveredDate: timestamp("discovered_date").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const grantFeedback = pgTable("grant_feedback", {
  id: serial("id").primaryKey(),
  grantId: integer("grant_id").references(() => grants.id, { onDelete: "cascade" }).notNull(),
  isGoodMatch: boolean("is_good_match").notNull(),
  reason: text("reason"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const grantSources = pgTable("grant_sources", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  category: text("category").notNull(),
  scraperType: text("scraper_type").default("web_search"),
  enabled: boolean("enabled").default(true),
  lastScraped: timestamp("last_scraped"),
  status: text("status").default("active"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const notifications = pgTable("notifications", {
  id: serial("id").primaryKey(),
  nonprofitId: integer("nonprofit_id").references(() => nonprofits.id, { onDelete: "cascade" }),
  grantId: integer("grant_id").references(() => grants.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  title: text("title").notNull(),
  message: text("message").notNull(),
  read: boolean("read").default(false).notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const answerLibrary = pgTable("answer_library", {
  id: serial("id").primaryKey(),
  nonprofitId: integer("nonprofit_id").references(() => nonprofits.id, { onDelete: "cascade" }),
  category: text("category").notNull(),
  question: text("question").notNull(),
  answerShort: text("answer_short"),
  answerMedium: text("answer_medium"),
  answerLong: text("answer_long"),
  tags: text("tags").array(),
  sortOrder: integer("sort_order").default(0),
  sourceType: text("source_type").$type<"extracted" | "user_written" | "ai_expanded">().default("user_written"),
  sourceDocumentId: integer("source_document_id"),
  sourceTextSnippet: text("source_text_snippet"),
  extractionConfidence: text("extraction_confidence").$type<"high" | "medium" | "low">(),
  originalExtractedText: text("original_extracted_text"),
  verifiedByUser: boolean("verified_by_user").default(false),
  needsUserReview: boolean("needs_user_review").default(false),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const applications = pgTable("applications", {
  id: serial("id").primaryKey(),
  grantId: integer("grant_id").references(() => grants.id, { onDelete: "cascade" }).notNull(),
  nonprofitId: integer("nonprofit_id").references(() => nonprofits.id, { onDelete: "cascade" }),
  generatedResponses: jsonb("generated_responses").$type<Record<string, string>>(),
  responseMeta: jsonb("response_meta").$type<Record<string, {
    wordCount: number;
    wordLimit?: number;
    confidence: string;
    customizations: string[];
    suggestions: string[];
    sourceLibraryIds: number[];
  }>>(),
  funderPriorities: jsonb("funder_priorities").$type<string[]>(),
  recommendedAmount: integer("recommended_amount"),
  amountJustification: text("amount_justification"),
  budgetTable: jsonb("budget_table").$type<Array<{ lineItem: string; amount: number }>>(),
  status: text("status").default("drafting"),
  submittedDate: timestamp("submitted_date"),
  outcome: text("outcome"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const writingProfiles = pgTable("writing_profiles", {
  id: serial("id").primaryKey(),
  nonprofitId: integer("nonprofit_id").references(() => nonprofits.id, { onDelete: "cascade" }),
  writingStyle: jsonb("writing_style").$type<{
    tone: string;
    voice: string;
    formalityLevel: number;
    prefersShortSentences: boolean;
    prefersDataHeavy: boolean;
    prefersStorytelling: boolean;
    prefersSpecificExamples: boolean;
    signaturePhrases: string[];
    avoidedPhrases: string[];
  }>(),
  contentPreferences: jsonb("content_preferences").$type<{
    missionStatementVersion: string;
    howDescribesImpact: string;
    budgetNarrativeStyle: string;
    favoriteSuccessStories: Array<{ storyId: string; timesUsed: number }>;
  }>(),
  successPatterns: jsonb("success_patterns").$type<{
    successByFunderType: Record<string, { applied: number; won: number; winRate: number }>;
    successfulApproaches: Array<{
      funderType: string;
      whatWorked: string;
      whatDidnt: string;
    }>;
    commonEdits: Array<{
      type: string;
      pattern: string;
      frequency: number;
    }>;
  }>(),
  totalApplications: integer("total_applications").default(0),
  totalEdits: integer("total_edits").default(0),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const userEdits = pgTable("user_edits", {
  id: serial("id").primaryKey(),
  nonprofitId: integer("nonprofit_id").references(() => nonprofits.id, { onDelete: "cascade" }),
  applicationId: integer("application_id").references(() => applications.id, { onDelete: "cascade" }),
  questionId: text("question_id").notNull(),
  originalText: text("original_text").notNull(),
  editedText: text("edited_text").notNull(),
  editType: text("edit_type"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const applicationOutcomes = pgTable("application_outcomes", {
  id: serial("id").primaryKey(),
  applicationId: integer("application_id").references(() => applications.id, { onDelete: "cascade" }).notNull(),
  grantId: integer("grant_id").references(() => grants.id, { onDelete: "cascade" }).notNull(),
  nonprofitId: integer("nonprofit_id").references(() => nonprofits.id, { onDelete: "cascade" }),
  outcome: text("outcome").notNull(),
  submittedDate: timestamp("submitted_date"),
  decisionDate: timestamp("decision_date"),
  userFeedback: text("user_feedback"),
  learnedInsights: jsonb("learned_insights").$type<{
    successfulElements: string[];
    effectiveApproach: string;
    tone: string;
    standoutPhrases: string[];
    lessons: string;
  }>(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertWritingProfileSchema = createInsertSchema(writingProfiles).omit({ id: true, createdAt: true });
export const insertUserEditSchema = createInsertSchema(userEdits).omit({ id: true, createdAt: true });
export const insertApplicationOutcomeSchema = createInsertSchema(applicationOutcomes).omit({ id: true, createdAt: true });

export const insertNonprofitSchema = createInsertSchema(nonprofits).omit({ id: true, createdAt: true });
export const insertDocumentSchema = createInsertSchema(documents).omit({ id: true, uploadedAt: true });
export const insertGrantSchema = createInsertSchema(grants).omit({ id: true, discoveredDate: true });
export const insertApplicationSchema = createInsertSchema(applications).omit({ id: true, createdAt: true });
export const insertGrantFeedbackSchema = createInsertSchema(grantFeedback).omit({ id: true, createdAt: true });
export const insertGrantSourceSchema = createInsertSchema(grantSources).omit({ id: true, createdAt: true });
export const insertNotificationSchema = createInsertSchema(notifications).omit({ id: true, createdAt: true });
export const insertAnswerLibrarySchema = createInsertSchema(answerLibrary).omit({ id: true, createdAt: true, updatedAt: true });

export type Nonprofit = typeof nonprofits.$inferSelect;
export type InsertNonprofit = z.infer<typeof insertNonprofitSchema>;
export type Document = typeof documents.$inferSelect;
export type InsertDocument = z.infer<typeof insertDocumentSchema>;
export type Grant = typeof grants.$inferSelect;
export type InsertGrant = z.infer<typeof insertGrantSchema>;
export type Application = typeof applications.$inferSelect;
export type InsertApplication = z.infer<typeof insertApplicationSchema>;
export type GrantFeedback = typeof grantFeedback.$inferSelect;
export type InsertGrantFeedback = z.infer<typeof insertGrantFeedbackSchema>;
export type GrantSource = typeof grantSources.$inferSelect;
export type InsertGrantSource = z.infer<typeof insertGrantSourceSchema>;
export type Notification = typeof notifications.$inferSelect;
export type InsertNotification = z.infer<typeof insertNotificationSchema>;
export type AnswerLibraryEntry = typeof answerLibrary.$inferSelect;
export type InsertAnswerLibraryEntry = z.infer<typeof insertAnswerLibrarySchema>;
export type WritingProfile = typeof writingProfiles.$inferSelect;
export type InsertWritingProfile = z.infer<typeof insertWritingProfileSchema>;
export type UserEdit = typeof userEdits.$inferSelect;
export type InsertUserEdit = z.infer<typeof insertUserEditSchema>;
export type ApplicationOutcome = typeof applicationOutcomes.$inferSelect;
export type InsertApplicationOutcome = z.infer<typeof insertApplicationOutcomeSchema>;
