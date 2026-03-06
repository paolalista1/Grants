import type { Express } from "express";
import { storage } from "../storage";
import { z } from "zod";
import { anthropic } from "../config";

export function registerApplicationRoutes(app: Express) {
  app.get("/api/applications", async (_req, res) => {
    try {
      const apps = await storage.getApplications();
      res.json(apps);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.get("/api/applications/:id", async (req, res) => {
    try {
      const appResult = await storage.getApplication(parseInt(req.params.id));
      if (!appResult) return res.status(404).json({ message: "Application not found" });
      res.json(appResult);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.patch("/api/applications/:id", async (req, res) => {
    try {
      const appResult = await storage.updateApplication(parseInt(req.params.id), req.body);
      res.json(appResult);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/applications/generate", async (req, res) => {
    try {
      const schema = z.object({ grantId: z.number() });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "grantId is required" });
      }

      const grant = await storage.getGrant(parsed.data.grantId);
      if (!grant) return res.status(404).json({ message: "Grant not found" });

      const nonprofit = await storage.getNonprofit();
      const library = await storage.getAnswerLibrary();
      const writingProfile = await storage.getWritingProfile();

      const profileInfo = nonprofit
        ? `Organization: ${nonprofit.name}\nEIN: ${nonprofit.ein || "N/A"}\nMission: ${nonprofit.mission || "N/A"}\nFounded: ${nonprofit.founded || "N/A"}\nAnnual Budget: $${nonprofit.annualBudget || "N/A"}\nGrant-Matching Terms: ${nonprofit.grantMatchingTerms?.join(", ") || "N/A"}\nService Area: ${nonprofit.serviceArea?.join(", ") || "N/A"}`
        : "No nonprofit profile available. Generate generic responses.";

      const libraryContent = library.length > 0
        ? library.map(e => `[${e.category}] Q: ${e.question}\nA: ${(e.answerLong || e.answerMedium || e.answerShort || "").slice(0, 600)}`).join("\n\n")
        : "No answer library content available yet.";

      const narrativeBlocks = nonprofit?.narrativeBlocks
        ? Object.entries(nonprofit.narrativeBlocks).map(([k, v]) => `${k}: ${(v as string).slice(0, 400)}`).join("\n\n")
        : "";

      const ws = writingProfile?.writingStyle;
      const sp = writingProfile?.successPatterns;
      const funderType = grant.funderType || "unknown";
      const funderStats = sp?.successByFunderType?.[funderType];
      const relevantApproaches = sp?.successfulApproaches?.filter(a => a.funderType === funderType) || [];

      const writingStyleSection = ws ? `
USER'S WRITING STYLE PREFERENCES (learned from their editing patterns):
Tone: ${ws.tone} | Voice: ${ws.voice} | Formality: ${ws.formalityLevel}/10
${ws.prefersShortSentences ? "- Prefers concise, shorter sentences" : ""}
${ws.prefersDataHeavy ? "- Prefers data-heavy, evidence-based writing" : ""}
${ws.prefersStorytelling ? "- Prefers narrative storytelling approach" : ""}
${ws.prefersSpecificExamples ? "- Prefers specific examples with names, numbers, locations" : ""}
${ws.signaturePhrases?.length ? `Signature phrases to USE: ${ws.signaturePhrases.join(", ")}` : ""}
${ws.avoidedPhrases?.length ? `Phrases to AVOID: ${ws.avoidedPhrases.join(", ")}` : ""}` : "";

      const successSection = funderStats ? `
SUCCESS HISTORY with ${funderType} funders:
Win rate: ${Math.round(funderStats.winRate * 100)}% (${funderStats.won}/${funderStats.applied})
${relevantApproaches.length > 0 ? `Successful approaches:\n${relevantApproaches.map(a => `- What worked: ${a.whatWorked}`).join("\n")}` : ""}` : "";

      const message = await anthropic.messages.create({
        model: "claude-sonnet-4-5",
        max_tokens: 8192,
        messages: [{
          role: "user",
          content: `You are an expert grant writer. Generate a complete, compelling application for this grant. Use the organization's own words and content from their Answer Library whenever possible — do NOT fabricate data or outcomes.
${writingStyleSection ? `\nIMPORTANT: Match the user's established writing style. The responses should sound like THEY wrote them, not like generic AI text.` : ""}

NONPROFIT PROFILE:
${profileInfo}

NARRATIVE BLOCKS FROM PROFILE:
${narrativeBlocks || "None available"}

ANSWER LIBRARY (reusable content the organization has already written):
${libraryContent}
${writingStyleSection}
${successSection}

GRANT DETAILS:
Title: ${grant.title}
Funder: ${grant.funder}
Amount Range: $${grant.amountMin || "?"} - $${grant.amountMax || "?"}
Focus Areas: ${grant.focusAreas?.join(", ") || "General"}
Description: ${grant.description || "N/A"}
Eligibility: ${grant.eligibility || "N/A"}

INSTRUCTIONS:
1. Use the Answer Library content as the FOUNDATION for each response — customize it for this specific funder
2. Align language with the funder's stated priorities and focus areas
3. Include specific examples, data, and outcomes from the organization's profile
4. Each response should directly address the question with compelling, funder-relevant content

Return ONLY valid JSON (no markdown, no backticks):
{
  "recommended_amount": number,
  "amount_justification": "brief explanation",
  "funder_priorities": ["priority1", "priority2"],
  "responses": {
    "Organization Mission & History": "response text...",
    "Program Description": "response text...",
    "Target Population & Need": "response text...",
    "Goals & Objectives": "response text...",
    "Evaluation Plan": "response text...",
    "Sustainability Plan": "response text...",
    "Organizational Capacity": "response text..."
  },
  "response_meta": {
    "Organization Mission & History": {
      "word_count": 250,
      "confidence": "high",
      "customizations": ["Emphasized youth focus to match funder priority"],
      "suggestions": ["Consider adding testimonial from program participant"]
    }
  },
  "budget_table": [
    {"line_item": "Personnel", "amount": number},
    {"line_item": "Program Supplies", "amount": number},
    {"line_item": "Travel", "amount": number},
    {"line_item": "Administrative", "amount": number}
  ]
}`
        }],
      });

      const responseText = message.content[0].type === "text" ? message.content[0].text : "";
      let appData;
      try {
        const jsonMatch = responseText.match(/\{[\s\S]*\}/);
        appData = jsonMatch ? JSON.parse(jsonMatch[0]) : JSON.parse(responseText);
      } catch {
        return res.status(500).json({ message: "Failed to parse AI response" });
      }

      const responseMeta: Record<string, any> = {};
      if (appData.response_meta) {
        for (const [q, meta] of Object.entries(appData.response_meta as Record<string, any>)) {
          responseMeta[q] = {
            wordCount: meta.word_count || (appData.responses?.[q] ? appData.responses[q].split(/\s+/).length : 0),
            confidence: meta.confidence || "medium",
            customizations: meta.customizations || [],
            suggestions: meta.suggestions || [],
            sourceLibraryIds: [],
          };
        }
      }
      if (appData.responses) {
        for (const [q, text] of Object.entries(appData.responses as Record<string, string>)) {
          if (!responseMeta[q]) {
            responseMeta[q] = {
              wordCount: text.split(/\s+/).length,
              confidence: "medium",
              customizations: [],
              suggestions: [],
              sourceLibraryIds: [],
            };
          }
        }
      }

      const budgetTable = (appData.budget_table || []).map((item: any) => ({
        lineItem: item.line_item || item.lineItem || "Unknown",
        amount: item.amount || 0,
      }));

      const application = await storage.createApplication({
        grantId: grant.id,
        nonprofitId: nonprofit?.id || null,
        generatedResponses: appData.responses || {},
        responseMeta: responseMeta,
        funderPriorities: appData.funder_priorities || null,
        recommendedAmount: appData.recommended_amount || null,
        amountJustification: appData.amount_justification || null,
        budgetTable: budgetTable,
        status: "drafting",
      });

      if (writingProfile) {
        await storage.updateWritingProfile(writingProfile.id, {
          totalApplications: (writingProfile.totalApplications || 0) + 1,
        });
      }

      res.status(201).json(application);
    } catch (e: any) {
      console.error("Application generation error:", e);
      res.status(500).json({ message: e.message });
    }
  });

  app.get("/api/applications/:id/download", async (req, res) => {
    try {
      const appResult = await storage.getApplication(parseInt(req.params.id));
      if (!appResult) return res.status(404).json({ message: "Application not found" });

      let content = `GRANT APPLICATION\n${"=".repeat(50)}\n\n`;
      content += `Grant: ${appResult.grant?.title || "Unknown"}\n`;
      content += `Funder: ${appResult.grant?.funder || "Unknown"}\n`;
      content += `Recommended Amount: $${appResult.recommendedAmount?.toLocaleString() || "N/A"}\n`;
      if (appResult.amountJustification) content += `Justification: ${appResult.amountJustification}\n`;
      content += `\n${"=".repeat(50)}\n\n`;

      if (appResult.generatedResponses) {
        const responses = appResult.generatedResponses as Record<string, string>;
        for (const [question, answer] of Object.entries(responses)) {
          content += `${question}\n${"-".repeat(40)}\n${answer}\n\n`;
        }
      }

      if (appResult.budgetTable && appResult.budgetTable.length > 0) {
        content += `\nBUDGET\n${"-".repeat(40)}\n`;
        for (const item of appResult.budgetTable) {
          content += `${item.lineItem}: $${item.amount.toLocaleString()}\n`;
        }
        content += `Total: $${appResult.budgetTable.reduce((s, i) => s + i.amount, 0).toLocaleString()}\n`;
      }

      res.setHeader("Content-Type", "text/plain");
      res.setHeader("Content-Disposition", `attachment; filename="application-${appResult.id}.txt"`);
      res.send(content);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/applications/:id/refine", async (req, res) => {
    try {
      const appId = parseInt(req.params.id);
      const { question, action, currentText } = req.body;

      if (!question || !action || !currentText) {
        return res.status(400).json({ message: "question, action, and currentText are required" });
      }

      const appResult = await storage.getApplication(appId);
      if (!appResult) return res.status(404).json({ message: "Application not found" });

      const nonprofit = await storage.getNonprofit();
      const library = await storage.getAnswerLibrary();

      const libraryContext = library
        .filter(e => e.answerMedium || e.answerLong)
        .slice(0, 10)
        .map(e => `[${e.category}] ${e.question}: ${(e.answerMedium || e.answerShort || "").slice(0, 300)}`)
        .join("\n");

      const actionPrompts: Record<string, string> = {
        shorten: `Shorten this response by approximately 20% while preserving key information and impact. Maintain the same tone and keep specific data/examples. Return ONLY the shortened text.`,
        add_example: `Add a specific, compelling example or success story to strengthen this response. Use relevant information from the organization's profile. Return the FULL revised text with the example integrated naturally.`,
        make_specific: `Make this response more specific and data-driven. Replace vague language with concrete details, numbers, and outcomes. Use the organization's profile data. Return the FULL revised text.`,
        regenerate: `Completely rewrite this grant application response. Create a fresh, compelling version that directly answers the question using the organization's profile. Return ONLY the new text.`,
        strengthen: `Strengthen the impact and persuasiveness of this response. Add stronger action verbs, clearer outcomes, and more compelling framing. Return the FULL revised text.`,
      };

      const actionPrompt = actionPrompts[action] || actionPrompts.regenerate;

      const message = await anthropic.messages.create({
        model: "claude-sonnet-4-5",
        max_tokens: 4096,
        messages: [{
          role: "user",
          content: `You are a professional grant writer. ${actionPrompt}

QUESTION: ${question}

CURRENT RESPONSE:
${currentText}

ORGANIZATION CONTEXT:
Name: ${nonprofit?.name || "Unknown"}
Mission: ${nonprofit?.mission?.slice(0, 500) || "N/A"}

ANSWER LIBRARY EXCERPTS:
${libraryContext}

Write ONLY the refined response text. No explanations, no headers, no JSON wrapping.`
        }],
      });

      const refinedText = message.content[0].type === "text" ? message.content[0].text.trim() : "";
      const wordCount = refinedText.split(/\s+/).length;

      res.json({ refinedText, wordCount, action });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });
}
