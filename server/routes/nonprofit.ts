import type { Express } from "express";
import { storage } from "../storage";
import { insertNonprofitSchema } from "@shared/schema";
import { anthropic } from "../config";
import { generateMatchingProfile } from "../services/ai";

export function registerNonprofitRoutes(app: Express) {
  app.get("/api/nonprofit", async (_req, res) => {
    try {
      const nonprofit = await storage.getNonprofit();
      if (!nonprofit) return res.status(404).json({ message: "No nonprofit profile found" });
      res.json(nonprofit);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/nonprofit", async (req, res) => {
    try {
      const parsed = insertNonprofitSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Invalid data", errors: parsed.error.flatten() });
      }
      const nonprofit = await storage.createNonprofit(parsed.data);
      res.status(201).json(nonprofit);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.patch("/api/nonprofit/:id", async (req, res) => {
    try {
      const parsed = insertNonprofitSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Invalid data", errors: parsed.error.flatten() });
      }
      const nonprofit = await storage.updateNonprofit(parseInt(req.params.id), parsed.data);
      res.json(nonprofit);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.delete("/api/nonprofit/:id", async (req, res) => {
    try {
      await storage.deleteNonprofit(parseInt(req.params.id));
      res.status(204).send();
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/nonprofit/regenerate-matching-profile", async (_req, res) => {
    try {
      const nonprofit = await storage.getNonprofit();
      if (!nonprofit) return res.status(404).json({ message: "No nonprofit profile found" });

      const matchingProfile = await generateMatchingProfile(nonprofit);
      if (!matchingProfile) {
        return res.status(500).json({ message: "Failed to generate matching profile" });
      }

      const updated = await storage.updateNonprofit(nonprofit.id, { matchingProfile } as any);
      res.json({
        message: "Matching profile regenerated",
        matchingProfile: updated.matchingProfile,
        specificityLevel: matchingProfile.specificityLevel,
        primaryKeywords: matchingProfile.primaryKeywords?.length || 0,
        excludedKeywords: matchingProfile.excludedKeywords?.length || 0,
      });
    } catch (e: any) {
      console.error("Matching profile regeneration error:", e.message);
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/nonprofit/suggest-keywords", async (_req, res) => {
    try {
      const nonprofit = await storage.getNonprofit();
      if (!nonprofit) return res.status(404).json({ message: "No nonprofit profile found" });

      const existingTerms = nonprofit.grantMatchingTerms || [];
      const profileContext = [
        nonprofit.mission ? `Mission: ${nonprofit.mission}` : "",
        nonprofit.programs?.length ? `Programs: ${(nonprofit.programs as any[]).map((p: any) => `${p.name}: ${p.description}`).join("; ")}` : "",
        existingTerms.length ? `Existing keywords: ${existingTerms.join(", ")}` : "",
        nonprofit.serviceArea?.length ? `Service area: ${nonprofit.serviceArea.join(", ")}` : "",
        (nonprofit as any).narrativeBlocks ? `Narrative context: ${JSON.stringify((nonprofit as any).narrativeBlocks).slice(0, 2000)}` : "",
      ].filter(Boolean).join("\n\n");

      const response = await anthropic.messages.create({
        model: "claude-sonnet-4-5",
        max_tokens: 2048,
        messages: [{
          role: "user",
          content: `You are a grant research expert. Analyze this nonprofit's profile and suggest 15-25 NEW keywords/terms that are NOT already in their existing keywords list but would help them discover more grant opportunities.

Think about:
1. RELATED INDUSTRIES: If they work with boats, suggest "marina", "yacht club", "marine industry", "watercraft", "Coast Guard", etc.
2. ADJACENT CAUSE AREAS: If they do youth education, suggest "after-school programs", "mentorship", "STEM education", "youth development", etc.
3. CORPORATE GRANT CATEGORIES: Terms that corporate funders use like "community investment", "CSR", "corporate giving", "community development"
4. FOUNDATION CATEGORIES: Terms foundations use like "capacity building", "program evaluation", "general operating support"
5. BROADER FUNDING TERMS: "public safety", "accident prevention", "environmental education", "civic engagement"
6. POPULATION-SPECIFIC TERMS: "underserved communities", "at-risk youth", "families", "K-12 students"
7. GRANT-SPECIFIC LANGUAGE: Terms commonly used in grant listings that match their work

IMPORTANT: Do NOT suggest terms that are already in their existing keywords list. Each suggestion should be genuinely new and useful.

For each suggestion, provide:
- The keyword/term
- A brief reason why it could help find grants (one sentence)
- A relevance level: "high" (directly related to their core work), "medium" (adjacent/related area), or "low" (broader category worth exploring)

NONPROFIT PROFILE:
${profileContext}

Return ONLY a JSON array: [{"term": "string", "reason": "string", "relevance": "high|medium|low"}, ...]`
        }],
      });

      const text = response.content[0].type === "text" ? response.content[0].text : "";
      const jsonMatch = text.match(/\[[\s\S]*\]/);
      if (jsonMatch) {
        const suggestions = JSON.parse(jsonMatch[0]);
        const filtered = suggestions
          .filter((s: any) => s.term && s.reason && !existingTerms.some((t: string) => t.toLowerCase() === s.term.toLowerCase()))
          .slice(0, 25);
        res.json({ suggestions: filtered });
      } else {
        res.status(500).json({ message: "Failed to generate suggestions" });
      }
    } catch (e: any) {
      console.error("Suggest keywords error:", e.message);
      res.status(500).json({ message: e.message });
    }
  });
}
