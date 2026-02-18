import { db } from "./db";
import {
  nonprofits, grants, documents, applications, grantFeedback, grantSources, notifications, answerLibrary,
  writingProfiles, userEdits, applicationOutcomes,
  type Nonprofit, type InsertNonprofit,
  type Grant, type InsertGrant,
  type Document, type InsertDocument,
  type Application, type InsertApplication,
  type GrantFeedback, type InsertGrantFeedback,
  type GrantSource, type InsertGrantSource,
  type Notification, type InsertNotification,
  type AnswerLibraryEntry, type InsertAnswerLibraryEntry,
  type WritingProfile, type InsertWritingProfile,
  type UserEdit, type InsertUserEdit,
  type ApplicationOutcome, type InsertApplicationOutcome,
} from "@shared/schema";
import { eq, desc, gte, sql, and } from "drizzle-orm";

export interface IStorage {
  getNonprofit(): Promise<Nonprofit | undefined>;
  createNonprofit(data: InsertNonprofit): Promise<Nonprofit>;
  updateNonprofit(id: number, data: Partial<InsertNonprofit>): Promise<Nonprofit>;
  deleteNonprofit(id: number): Promise<void>;

  getGrants(): Promise<Grant[]>;
  getGrant(id: number): Promise<Grant | undefined>;
  getGrantByGrantsGovId(grantsGovId: string): Promise<Grant | undefined>;
  createGrant(data: InsertGrant): Promise<Grant>;
  updateGrant(id: number, data: Partial<InsertGrant>): Promise<Grant>;
  deleteGrant(id: number): Promise<void>;

  getDocuments(): Promise<Document[]>;
  getDocument(id: number): Promise<Document | undefined>;
  createDocument(data: InsertDocument): Promise<Document>;
  updateDocument(id: number, data: Partial<InsertDocument>): Promise<Document>;
  deleteDocument(id: number): Promise<void>;

  getApplications(): Promise<(Application & { grant?: Grant })[]>;
  getApplication(id: number): Promise<(Application & { grant?: Grant }) | undefined>;
  createApplication(data: InsertApplication): Promise<Application>;
  updateApplication(id: number, data: Partial<InsertApplication>): Promise<Application>;

  getGrantFeedback(grantId: number): Promise<GrantFeedback[]>;
  createGrantFeedback(data: InsertGrantFeedback): Promise<GrantFeedback>;

  getGrantSources(category?: string): Promise<GrantSource[]>;
  createGrantSource(data: InsertGrantSource): Promise<GrantSource>;
  updateGrantSource(id: number, data: Partial<InsertGrantSource>): Promise<GrantSource>;
  deleteGrantSource(id: number): Promise<void>;

  getNotifications(): Promise<Notification[]>;
  getUnreadNotificationCount(): Promise<number>;
  createNotification(data: InsertNotification): Promise<Notification>;
  markNotificationRead(id: number): Promise<void>;
  markAllNotificationsRead(): Promise<void>;

  getAnswerLibrary(nonprofitId?: number): Promise<AnswerLibraryEntry[]>;
  getAnswerLibraryEntry(id: number): Promise<AnswerLibraryEntry | undefined>;
  getAnswerLibraryByCategory(category: string): Promise<AnswerLibraryEntry[]>;
  createAnswerLibraryEntry(data: InsertAnswerLibraryEntry): Promise<AnswerLibraryEntry>;
  updateAnswerLibraryEntry(id: number, data: Partial<InsertAnswerLibraryEntry>): Promise<AnswerLibraryEntry>;
  deleteAnswerLibraryEntry(id: number): Promise<void>;

  getWritingProfile(nonprofitId?: number): Promise<WritingProfile | undefined>;
  createWritingProfile(data: InsertWritingProfile): Promise<WritingProfile>;
  updateWritingProfile(id: number, data: Partial<InsertWritingProfile>): Promise<WritingProfile>;

  createUserEdit(data: InsertUserEdit): Promise<UserEdit>;
  getUserEdits(applicationId: number): Promise<UserEdit[]>;

  getApplicationOutcomes(nonprofitId?: number): Promise<ApplicationOutcome[]>;
  getApplicationOutcome(applicationId: number): Promise<ApplicationOutcome | undefined>;
  createApplicationOutcome(data: InsertApplicationOutcome): Promise<ApplicationOutcome>;
  updateApplicationOutcome(id: number, data: Partial<InsertApplicationOutcome>): Promise<ApplicationOutcome>;

  getDashboardStats(): Promise<{
    newGrantsThisWeek: number;
    perfectMatches: number;
    applicationsInProgress: number;
    submitted: number;
    totalAwarded: number;
    totalRequested: number;
  }>;
}

export class DatabaseStorage implements IStorage {
  async getNonprofit(): Promise<Nonprofit | undefined> {
    const [result] = await db.select().from(nonprofits).limit(1);
    return result;
  }

  async createNonprofit(data: InsertNonprofit): Promise<Nonprofit> {
    const [result] = await db.insert(nonprofits).values({ ...data, profileComplete: true }).returning();
    return result;
  }

  async updateNonprofit(id: number, data: Partial<InsertNonprofit>): Promise<Nonprofit> {
    const [result] = await db.update(nonprofits).set({ ...data, profileComplete: true }).where(eq(nonprofits.id, id)).returning();
    return result;
  }

  async deleteNonprofit(id: number): Promise<void> {
    await db.delete(nonprofits).where(eq(nonprofits.id, id));
  }

  async getGrants(): Promise<Grant[]> {
    return db.select().from(grants).orderBy(desc(grants.matchScore));
  }

  async getGrant(id: number): Promise<Grant | undefined> {
    const [result] = await db.select().from(grants).where(eq(grants.id, id));
    return result;
  }

  async getGrantByGrantsGovId(grantsGovId: string): Promise<Grant | undefined> {
    const [result] = await db.select().from(grants).where(eq(grants.grantsGovId, grantsGovId));
    return result;
  }

  async createGrant(data: InsertGrant): Promise<Grant> {
    const [result] = await db.insert(grants).values(data).returning();
    return result;
  }

  async updateGrant(id: number, data: Partial<InsertGrant>): Promise<Grant> {
    const [result] = await db.update(grants).set(data).where(eq(grants.id, id)).returning();
    return result;
  }

  async deleteGrant(id: number): Promise<void> {
    await db.delete(grants).where(eq(grants.id, id));
  }

  async getDocuments(): Promise<Document[]> {
    return db.select().from(documents).orderBy(desc(documents.uploadedAt));
  }

  async getDocument(id: number): Promise<Document | undefined> {
    const [result] = await db.select().from(documents).where(eq(documents.id, id));
    return result;
  }

  async createDocument(data: InsertDocument): Promise<Document> {
    const [result] = await db.insert(documents).values(data).returning();
    return result;
  }

  async updateDocument(id: number, data: Partial<InsertDocument>): Promise<Document> {
    const [result] = await db.update(documents).set(data).where(eq(documents.id, id)).returning();
    return result;
  }

  async deleteDocument(id: number): Promise<void> {
    await db.delete(documents).where(eq(documents.id, id));
  }

  async getApplications(): Promise<(Application & { grant?: Grant })[]> {
    const apps = await db.select().from(applications).orderBy(desc(applications.createdAt));
    const result: (Application & { grant?: Grant })[] = [];
    for (const app of apps) {
      const [grant] = await db.select().from(grants).where(eq(grants.id, app.grantId));
      result.push({ ...app, grant });
    }
    return result;
  }

  async getApplication(id: number): Promise<(Application & { grant?: Grant }) | undefined> {
    const [app] = await db.select().from(applications).where(eq(applications.id, id));
    if (!app) return undefined;
    const [grant] = await db.select().from(grants).where(eq(grants.id, app.grantId));
    return { ...app, grant };
  }

  async createApplication(data: InsertApplication): Promise<Application> {
    const [result] = await db.insert(applications).values(data).returning();
    return result;
  }

  async updateApplication(id: number, data: Partial<InsertApplication>): Promise<Application> {
    const [result] = await db.update(applications).set(data).where(eq(applications.id, id)).returning();
    return result;
  }

  async getGrantFeedback(grantId: number): Promise<GrantFeedback[]> {
    return db.select().from(grantFeedback).where(eq(grantFeedback.grantId, grantId)).orderBy(desc(grantFeedback.createdAt));
  }

  async createGrantFeedback(data: InsertGrantFeedback): Promise<GrantFeedback> {
    const [result] = await db.insert(grantFeedback).values(data).returning();
    return result;
  }

  async getGrantSources(category?: string): Promise<GrantSource[]> {
    if (category) {
      return db.select().from(grantSources).where(eq(grantSources.category, category)).orderBy(grantSources.name);
    }
    return db.select().from(grantSources).orderBy(grantSources.name);
  }

  async createGrantSource(data: InsertGrantSource): Promise<GrantSource> {
    const [result] = await db.insert(grantSources).values(data).returning();
    return result;
  }

  async updateGrantSource(id: number, data: Partial<InsertGrantSource>): Promise<GrantSource> {
    const [result] = await db.update(grantSources).set(data).where(eq(grantSources.id, id)).returning();
    return result;
  }

  async deleteGrantSource(id: number): Promise<void> {
    await db.delete(grantSources).where(eq(grantSources.id, id));
  }

  async getNotifications(): Promise<Notification[]> {
    return db.select().from(notifications).orderBy(desc(notifications.createdAt)).limit(50);
  }

  async getUnreadNotificationCount(): Promise<number> {
    const result = await db.select({ count: sql<number>`count(*)` }).from(notifications).where(eq(notifications.read, false));
    return Number(result[0]?.count || 0);
  }

  async createNotification(data: InsertNotification): Promise<Notification> {
    const [result] = await db.insert(notifications).values(data).returning();
    return result;
  }

  async markNotificationRead(id: number): Promise<void> {
    await db.update(notifications).set({ read: true }).where(eq(notifications.id, id));
  }

  async markAllNotificationsRead(): Promise<void> {
    await db.update(notifications).set({ read: true }).where(eq(notifications.read, false));
  }

  async getAnswerLibrary(nonprofitId?: number): Promise<AnswerLibraryEntry[]> {
    if (nonprofitId) {
      return db.select().from(answerLibrary)
        .where(eq(answerLibrary.nonprofitId, nonprofitId))
        .orderBy(answerLibrary.category, answerLibrary.sortOrder);
    }
    return db.select().from(answerLibrary).orderBy(answerLibrary.category, answerLibrary.sortOrder);
  }

  async getAnswerLibraryEntry(id: number): Promise<AnswerLibraryEntry | undefined> {
    const [entry] = await db.select().from(answerLibrary).where(eq(answerLibrary.id, id));
    return entry;
  }

  async getAnswerLibraryByCategory(category: string): Promise<AnswerLibraryEntry[]> {
    return db.select().from(answerLibrary)
      .where(eq(answerLibrary.category, category))
      .orderBy(answerLibrary.sortOrder);
  }

  async createAnswerLibraryEntry(data: InsertAnswerLibraryEntry): Promise<AnswerLibraryEntry> {
    const [entry] = await db.insert(answerLibrary).values(data).returning();
    return entry;
  }

  async updateAnswerLibraryEntry(id: number, data: Partial<InsertAnswerLibraryEntry>): Promise<AnswerLibraryEntry> {
    const [entry] = await db.update(answerLibrary)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(answerLibrary.id, id))
      .returning();
    return entry;
  }

  async deleteAnswerLibraryEntry(id: number): Promise<void> {
    await db.delete(answerLibrary).where(eq(answerLibrary.id, id));
  }

  async getWritingProfile(nonprofitId?: number): Promise<WritingProfile | undefined> {
    if (nonprofitId) {
      const [result] = await db.select().from(writingProfiles).where(eq(writingProfiles.nonprofitId, nonprofitId));
      return result;
    }
    const [result] = await db.select().from(writingProfiles).limit(1);
    return result;
  }

  async createWritingProfile(data: InsertWritingProfile): Promise<WritingProfile> {
    const [result] = await db.insert(writingProfiles).values(data).returning();
    return result;
  }

  async updateWritingProfile(id: number, data: Partial<InsertWritingProfile>): Promise<WritingProfile> {
    const [result] = await db.update(writingProfiles)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(writingProfiles.id, id))
      .returning();
    return result;
  }

  async createUserEdit(data: InsertUserEdit): Promise<UserEdit> {
    const [result] = await db.insert(userEdits).values(data).returning();
    return result;
  }

  async getUserEdits(applicationId: number): Promise<UserEdit[]> {
    return db.select().from(userEdits)
      .where(eq(userEdits.applicationId, applicationId))
      .orderBy(desc(userEdits.createdAt));
  }

  async getApplicationOutcomes(nonprofitId?: number): Promise<ApplicationOutcome[]> {
    if (nonprofitId) {
      return db.select().from(applicationOutcomes)
        .where(eq(applicationOutcomes.nonprofitId, nonprofitId))
        .orderBy(desc(applicationOutcomes.createdAt));
    }
    return db.select().from(applicationOutcomes).orderBy(desc(applicationOutcomes.createdAt));
  }

  async getApplicationOutcome(applicationId: number): Promise<ApplicationOutcome | undefined> {
    const [result] = await db.select().from(applicationOutcomes)
      .where(eq(applicationOutcomes.applicationId, applicationId));
    return result;
  }

  async createApplicationOutcome(data: InsertApplicationOutcome): Promise<ApplicationOutcome> {
    const [result] = await db.insert(applicationOutcomes).values(data).returning();
    return result;
  }

  async updateApplicationOutcome(id: number, data: Partial<InsertApplicationOutcome>): Promise<ApplicationOutcome> {
    const [result] = await db.update(applicationOutcomes)
      .set(data)
      .where(eq(applicationOutcomes.id, id))
      .returning();
    return result;
  }

  async getDashboardStats() {
    const oneWeekAgo = new Date();
    oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);

    const allGrants = await db.select().from(grants);
    const allApps = await db.select().from(applications);

    const newGrantsThisWeek = allGrants.filter(
      (g) => new Date(g.discoveredDate) >= oneWeekAgo
    ).length;

    const perfectMatches = allGrants.filter(
      (g) => g.matchScore !== null && g.matchScore >= 90
    ).length;

    const applicationsInProgress = allApps.filter(
      (a) => a.status === "drafting" || a.status === "ready"
    ).length;

    const submitted = allApps.filter((a) => a.status === "submitted").length;

    const totalAwarded = allApps
      .filter((a) => a.outcome === "awarded")
      .reduce((sum, a) => sum + (a.recommendedAmount || 0), 0);

    const totalRequested = allApps.reduce(
      (sum, a) => sum + (a.recommendedAmount || 0), 0
    );

    return { newGrantsThisWeek, perfectMatches, applicationsInProgress, submitted, totalAwarded, totalRequested };
  }
}

export const storage = new DatabaseStorage();
