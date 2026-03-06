import type { Express } from "express";
import { storage } from "../storage";
import { anthropic } from "../config";
import { classifyEdit } from "../services/scoring";

export function registerWritingRoutes(app: Express) {
  app.get("/api/grants/:id/feedback", async (req, res) => {
    try {
      const feedback = await storage.getGrantFeedback(parseInt(req.params.id));
      res.json(feedback);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/grants/:id/feedback", async (req, res) => {
    try {
      const { isGoodMatch, reason } = req.body;
      if (typeof isGoodMatch !== "boolean") {
        return res.status(400).json({ message: "isGoodMatch (boolean) is required" });
      }
      const feedback = await storage.createGrantFeedback({
        grantId: parseInt(req.params.id),
        isGoodMatch,
        reason: reason || null,
      });
      res.json(feedback);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.get("/api/writing-profile", async (_req, res) => {
    try {
      let profile = await storage.getWritingProfile();
      if (!profile) {
        const nonprofit = await storage.getNonprofit();
        profile = await storage.createWritingProfile({
          nonprofitId: nonprofit?.id || null,
          writingStyle: {
            tone: "professional",
            voice: "first_person_plural",
            formalityLevel: 6,
            prefersShortSentences: false,
            prefersDataHeavy: false,
            prefersStorytelling: false,
            prefersSpecificExamples: true,
            signaturePhrases: [],
            avoidedPhrases: [],
          },
          contentPreferences: {
            missionStatementVersion: "detailed",
            howDescribesImpact: "balanced",
            budgetNarrativeStyle: "category_summary",
            favoriteSuccessStories: [],
          },
          successPatterns: {
            successByFunderType: {},
            successfulApproaches: [],
            commonEdits: [],
          },
          totalApplications: 0,
          totalEdits: 0,
        });
      }
      res.json(profile);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.patch("/api/writing-profile/:id", async (req, res) => {
    try {
      const profile = await storage.updateWritingProfile(parseInt(req.params.id), req.body);
      res.json(profile);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  // Edit Tracking
  app.post("/api/edits/track", async (req, res) => {
    try {
      const { applicationId, questionId, originalText, editedText } = req.body;
      if (!applicationId || !questionId || !originalText || !editedText) {
        return res.status(400).json({ message: "applicationId, questionId, originalText, and editedText are required" });
      }
      if (originalText === editedText) {
        return res.json({ tracked: false, message: "No changes detected" });
      }

      const nonprofit = await storage.getNonprofit();

      const editType = classifyEdit(originalText, editedText);

      const edit = await storage.createUserEdit({
        nonprofitId: nonprofit?.id || null,
        applicationId,
        questionId,
        originalText,
        editedText,
        editType,
      });

      let profile = await storage.getWritingProfile();
      if (profile) {
        const successPatterns = profile.successPatterns || { successByFunderType: {}, successfulApproaches: [], commonEdits: [] };
        const existingEdit = successPatterns.commonEdits.find(e => e.type === editType);
        if (existingEdit) {
          existingEdit.frequency = Math.min(1, existingEdit.frequency + 0.05);
        } else {
          successPatterns.commonEdits.push({
            type: editType,
            pattern: `User tends to ${editType.replace(/_/g, " ")} AI-generated content`,
            frequency: 0.5,
          });
        }

        const writingStyle = profile.writingStyle || {
          tone: "professional", voice: "first_person_plural", formalityLevel: 6,
          prefersShortSentences: false, prefersDataHeavy: false,
          prefersStorytelling: false, prefersSpecificExamples: true,
          signaturePhrases: [], avoidedPhrases: [],
        };

        if (editType === "shortened") writingStyle.prefersShortSentences = true;
        if (editType === "added_data") writingStyle.prefersDataHeavy = true;
        if (editType === "added_specificity") writingStyle.prefersSpecificExamples = true;

        await storage.updateWritingProfile(profile.id, {
          successPatterns,
          writingStyle,
          totalEdits: (profile.totalEdits || 0) + 1,
        });
      }

      res.json({ tracked: true, editType, editId: edit.id });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  // Outcome Tracking
  app.post("/api/applications/:id/outcome", async (req, res) => {
    try {
      const appId = parseInt(req.params.id);
      const { outcome, userFeedback } = req.body;
      if (!outcome) return res.status(400).json({ message: "outcome is required" });

      const appResult = await storage.getApplication(appId);
      if (!appResult) return res.status(404).json({ message: "Application not found" });

      const nonprofit = await storage.getNonprofit();

      await storage.updateApplication(appId, {
        outcome,
        ...(outcome === "submitted" ? { submittedDate: new Date() } : {}),
      });

      const existing = await storage.getApplicationOutcome(appId);
      let outcomeRecord;

      if (existing) {
        outcomeRecord = await storage.updateApplicationOutcome(existing.id, {
          outcome,
          userFeedback: userFeedback || existing.userFeedback,
          decisionDate: (outcome === "awarded" || outcome === "rejected") ? new Date() : undefined,
        });
      } else {
        outcomeRecord = await storage.createApplicationOutcome({
          applicationId: appId,
          grantId: appResult.grantId,
          nonprofitId: nonprofit?.id || null,
          outcome,
          submittedDate: appResult.submittedDate || new Date(),
          decisionDate: (outcome === "awarded" || outcome === "rejected") ? new Date() : null,
          userFeedback: userFeedback || null,
          learnedInsights: null,
        });
      }

      if ((outcome === "awarded" || outcome === "rejected") && userFeedback) {
        try {
          const grant = appResult.grant;
          const message = await anthropic.messages.create({
            model: "claude-sonnet-4-5",
            max_tokens: 2048,
            messages: [{
              role: "user",
              content: `Analyze this grant application outcome and extract learning insights.

APPLICATION: ${appResult.grant?.title || "Unknown"}
FUNDER: ${grant?.funder || "Unknown"}
FUNDER TYPE: ${grant?.funderType || "Unknown"}
OUTCOME: ${outcome}
USER FEEDBACK: ${userFeedback}

APPLICATION CONTENT (summary):
${JSON.stringify(Object.keys(appResult.generatedResponses || {}))}

Return ONLY valid JSON:
{
  "successfulElements": ["element1", "element2"],
  "effectiveApproach": "Brief description of what approach was used",
  "tone": "Description of the tone used",
  "standoutPhrases": ["phrase1", "phrase2"],
  "lessons": "Key takeaway for future applications with this type of funder"
}`
            }],
          });

          const responseText = message.content[0].type === "text" ? message.content[0].text : "";
          const jsonMatch = responseText.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const insights = JSON.parse(jsonMatch[0]);
            await storage.updateApplicationOutcome(outcomeRecord.id, { learnedInsights: insights });

            let profile = await storage.getWritingProfile();
            if (profile && grant) {
              const sp = profile.successPatterns || { successByFunderType: {}, successfulApproaches: [], commonEdits: [] };
              const funderType = grant.funderType || "unknown";

              if (!sp.successByFunderType[funderType]) {
                sp.successByFunderType[funderType] = { applied: 0, won: 0, winRate: 0 };
              }
              sp.successByFunderType[funderType].applied++;
              if (outcome === "awarded") {
                sp.successByFunderType[funderType].won++;
              }
              sp.successByFunderType[funderType].winRate =
                sp.successByFunderType[funderType].won / sp.successByFunderType[funderType].applied;

              sp.successfulApproaches.push({
                funderType,
                whatWorked: outcome === "awarded" ? insights.lessons : "",
                whatDidnt: outcome === "rejected" ? insights.lessons : "",
              });

              await storage.updateWritingProfile(profile.id, { successPatterns: sp });
            }
          }
        } catch (err) {
          console.error("Failed to extract outcome insights:", err);
        }
      }

      res.json(outcomeRecord);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.get("/api/applications/:id/outcome", async (req, res) => {
    try {
      const outcome = await storage.getApplicationOutcome(parseInt(req.params.id));
      res.json(outcome || null);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.get("/api/success-insights", async (_req, res) => {
    try {
      const profile = await storage.getWritingProfile();
      const outcomes = await storage.getApplicationOutcomes();
      res.json({
        writingProfile: profile || null,
        outcomes,
        stats: profile?.successPatterns?.successByFunderType || {},
      });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });
}
