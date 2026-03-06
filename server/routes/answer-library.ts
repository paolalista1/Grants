import type { Express } from "express";
import { storage } from "../storage";
import { anthropic } from "../config";

type LibraryGap = {
  category: string;
  field: string;
  priority: "critical" | "high" | "medium" | "low";
  question: string;
  explanation: string;
};

function identifyLibraryGaps(entries: Array<{ category: string; question: string; answerShort?: string | null; answerMedium?: string | null; answerLong?: string | null }>): LibraryGap[] {
  const gaps: LibraryGap[] = [];
  const cats = entries.reduce((acc, e) => {
    acc[e.category] = (acc[e.category] || 0) + 1;
    return acc;
  }, {} as Record<string, number>);

  const questionTexts = entries.map(e => e.question.toLowerCase()).join(" ");

  if (!cats["Organization Info"] || cats["Organization Info"] === 0) {
    gaps.push({ category: "Organization Info", field: "mission", priority: "critical", question: "Describe your organization's mission and history", explanation: "Nearly every grant application asks about your mission." });
  } else {
    if (!questionTexts.includes("mission")) gaps.push({ category: "Organization Info", field: "mission", priority: "critical", question: "What is your organization's mission statement?", explanation: "Required in virtually all grant applications." });
    if (!questionTexts.includes("partner")) gaps.push({ category: "Organization Info", field: "partnerships", priority: "medium", question: "Describe your key partnerships and collaborations", explanation: "Funders want to see you collaborate with other organizations." });
    if (!questionTexts.includes("governance") && !questionTexts.includes("board")) gaps.push({ category: "Organization Info", field: "governance", priority: "medium", question: "Describe your board and governance structure", explanation: "Shows organizational capacity and oversight." });
  }

  if (!cats["Programs & Impact"] || cats["Programs & Impact"] < 2) {
    gaps.push({ category: "Programs & Impact", field: "programs", priority: "critical", question: "Describe your programs and services", explanation: "Funders need to understand what you do." });
  }
  if (!questionTexts.includes("evaluat") && !questionTexts.includes("measur")) {
    gaps.push({ category: "Programs & Impact", field: "evaluation", priority: "high", question: "How do you evaluate and measure program outcomes?", explanation: "Funders want to know how you track success." });
  }
  if (!questionTexts.includes("need") && !questionTexts.includes("problem")) {
    gaps.push({ category: "Programs & Impact", field: "needs", priority: "high", question: "What community need or problem does your organization address?", explanation: "The needs statement is critical for justifying grant funding." });
  }
  if (!questionTexts.includes("sustainab")) {
    gaps.push({ category: "Programs & Impact", field: "sustainability", priority: "medium", question: "What is your sustainability plan?", explanation: "Funders want to know programs will continue beyond the grant period." });
  }

  if (!cats["Financials"] || cats["Financials"] === 0) {
    gaps.push({ category: "Financials", field: "budget", priority: "high", question: "Describe your organization's financial health and budget", explanation: "Financial stability shows you can manage grant funds responsibly." });
  }
  if (!questionTexts.includes("funding source") && !questionTexts.includes("revenue")) {
    gaps.push({ category: "Financials", field: "diversification", priority: "medium", question: "Describe your funding sources and revenue diversification", explanation: "Shows you're not over-reliant on a single funder." });
  }

  if (!cats["Stories & Testimonials"] || cats["Stories & Testimonials"] === 0) {
    gaps.push({ category: "Stories & Testimonials", field: "stories", priority: "high", question: "Share a success story that illustrates your impact", explanation: "Compelling stories make applications stand out." });
  }

  if (!questionTexts.includes("divers") && !questionTexts.includes("equity") && !questionTexts.includes("inclusion")) {
    gaps.push({ category: "Organization Info", field: "dei", priority: "medium", question: "How does your organization address diversity, equity, and inclusion?", explanation: "Many funders require a DEI statement." });
  }

  const priorityOrder = { critical: 0, high: 1, medium: 2, low: 3 };
  gaps.sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority]);
  return gaps;
}

function calculateLibraryCompletion(entries: Array<{ category: string; answerShort?: string | null; answerMedium?: string | null; answerLong?: string | null }>): number {
  const targetCounts: Record<string, number> = {
    "Organization Info": 4,
    "Programs & Impact": 5,
    "Financials": 2,
    "Stories & Testimonials": 2,
  };

  let totalTarget = 0;
  let totalFilled = 0;

  for (const [cat, target] of Object.entries(targetCounts)) {
    totalTarget += target;
    const catEntries = entries.filter(e => e.category === cat);
    const filledCount = Math.min(catEntries.length, target);
    totalFilled += filledCount;
  }

  const variantBonus = entries.filter(e => e.answerShort && e.answerMedium && e.answerLong).length;
  const bonusPercentage = Math.min(variantBonus * 2, 15);

  return Math.min(Math.round((totalFilled / totalTarget) * 85 + bonusPercentage), 100);
}

export function registerAnswerLibraryRoutes(app: Express) {
  app.get("/api/answer-library", async (_req, res) => {
    try {
      const entries = await storage.getAnswerLibrary();
      res.json(entries);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/answer-library", async (req, res) => {
    try {
      const nonprofit = await storage.getNonprofit();
      const data = {
        ...req.body,
        nonprofitId: req.body.nonprofitId || nonprofit?.id || null,
      };
      const entry = await storage.createAnswerLibraryEntry(data);
      res.status(201).json(entry);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.patch("/api/answer-library/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const entry = await storage.updateAnswerLibraryEntry(id, req.body);
      res.json(entry);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.delete("/api/answer-library/:id", async (req, res) => {
    try {
      await storage.deleteAnswerLibraryEntry(parseInt(req.params.id));
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/answer-library/:id/verify", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const entry = await storage.updateAnswerLibraryEntry(id, {
        verifiedByUser: true,
        needsUserReview: false,
      });
      res.json(entry);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/answer-library/seed-from-profile", async (_req, res) => {
    try {
      const nonprofit = await storage.getNonprofit();
      if (!nonprofit) return res.status(404).json({ message: "No profile found" });

      const existing = await storage.getAnswerLibrary();
      if (existing.length > 0) {
        return res.json({ message: "Library already has entries", count: existing.length });
      }

      const entries: Array<{ category: string; question: string; answerShort?: string; answerMedium?: string; answerLong?: string; tags?: string[] }> = [];

      if (nonprofit.mission) {
        const words = nonprofit.mission.split(/\s+/);
        entries.push({
          category: "Organization Info",
          question: "Describe your organization's mission and history",
          answerShort: words.length > 100 ? words.slice(0, 100).join(" ") + "..." : nonprofit.mission,
          answerMedium: nonprofit.mission,
          answerLong: nonprofit.mission + (nonprofit.narrativeBlocks?.["organizational_history"] ? "\n\n" + nonprofit.narrativeBlocks["organizational_history"] : ""),
          tags: ["mission", "history"],
        });
      }

      if (nonprofit.narrativeBlocks?.["programs_overview"]) {
        entries.push({
          category: "Programs & Impact",
          question: "Describe your programs and services",
          answerMedium: nonprofit.narrativeBlocks["programs_overview"],
          tags: ["programs", "services"],
        });
      }

      if (nonprofit.programs && nonprofit.programs.length > 0) {
        for (const program of nonprofit.programs) {
          entries.push({
            category: "Programs & Impact",
            question: `Describe the ${program.name} program`,
            answerMedium: program.description,
            tags: ["program", program.name.toLowerCase()],
          });
        }
      }

      if (nonprofit.narrativeBlocks?.["impact"]) {
        entries.push({
          category: "Programs & Impact",
          question: "What impact has your organization achieved?",
          answerMedium: nonprofit.narrativeBlocks["impact"],
          tags: ["impact", "outcomes"],
        });
      }

      if (nonprofit.narrativeBlocks?.["partnerships"]) {
        entries.push({
          category: "Organization Info",
          question: "Describe your organization's partnerships and collaborations",
          answerMedium: nonprofit.narrativeBlocks["partnerships"],
          tags: ["partnerships", "collaborations"],
        });
      }

      if (nonprofit.narrativeBlocks?.["advocacy_policy"]) {
        entries.push({
          category: "Programs & Impact",
          question: "Describe your advocacy and policy work",
          answerMedium: nonprofit.narrativeBlocks["advocacy_policy"],
          tags: ["advocacy", "policy"],
        });
      }

      if (nonprofit.outcomes && nonprofit.outcomes.length > 0) {
        const outcomesText = nonprofit.outcomes.map(o => `${o.metric}: ${o.value}`).join("\n");
        entries.push({
          category: "Programs & Impact",
          question: "What are your key outcomes and metrics?",
          answerMedium: outcomesText,
          tags: ["outcomes", "metrics", "evaluation"],
        });
      }

      if (nonprofit.serviceArea && nonprofit.serviceArea.length > 0) {
        entries.push({
          category: "Organization Info",
          question: "Describe your target population and service area",
          answerShort: `We serve communities in ${nonprofit.serviceArea.join(", ")}.`,
          tags: ["geography", "population"],
        });
      }

      if (nonprofit.annualBudget) {
        entries.push({
          category: "Financials",
          question: "What is your organization's annual budget?",
          answerShort: `Our annual operating budget is $${nonprofit.annualBudget.toLocaleString()}.`,
          tags: ["budget", "financials"],
        });
      }

      if (nonprofit.personnel && nonprofit.personnel.length > 0) {
        const personnelText = nonprofit.personnel.map(p => `${p.name} - ${p.title}`).join("\n");
        entries.push({
          category: "Organization Info",
          question: "Describe your leadership team",
          answerMedium: personnelText,
          tags: ["leadership", "staff", "team"],
        });
      }

      let created = 0;
      for (const entry of entries) {
        await storage.createAnswerLibraryEntry({
          nonprofitId: nonprofit.id,
          category: entry.category,
          question: entry.question,
          answerShort: entry.answerShort || null,
          answerMedium: entry.answerMedium || null,
          answerLong: entry.answerLong || null,
          tags: entry.tags || null,
          sortOrder: created,
        });
        created++;
      }

      res.json({ message: `Seeded ${created} answer library entries from profile`, count: created });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/answer-library/auto-populate", async (_req, res) => {
    try {
      const nonprofit = await storage.getNonprofit();
      if (!nonprofit) return res.status(404).json({ message: "Set up your profile first" });

      const docs = await storage.getDocuments();
      if (docs.length === 0 && !nonprofit.mission) {
        return res.status(400).json({ message: "Upload documents or set up your profile first" });
      }

      const existingEntries = await storage.getAnswerLibrary();

      const docsWithText = docs.filter(d => d.extractedText && d.extractedText.trim().length > 50);
      const documentTexts = docsWithText
        .map(d => `[DOCUMENT_ID:${d.id} | ${d.docType || d.filename}]:\n${d.extractedText!.slice(0, 5000)}`)
        .join("\n\n---\n\n");

      const profileSources: Array<{ field: string; value: string; source: string }> = [];
      if (nonprofit.mission) profileSources.push({ field: "mission", value: nonprofit.mission, source: "profile" });
      if (nonprofit.narrativeBlocks) {
        Object.entries(nonprofit.narrativeBlocks).forEach(([k, v]) => {
          profileSources.push({ field: k, value: (v as string).slice(0, 600), source: "profile_narrative" });
        });
      }
      if (nonprofit.programs?.length) {
        nonprofit.programs.forEach(p => profileSources.push({ field: `program_${p.name}`, value: `${p.name}: ${p.description}`, source: "profile_programs" }));
      }
      if (nonprofit.outcomes?.length) {
        nonprofit.outcomes.forEach(o => profileSources.push({ field: `outcome_${o.metric}`, value: `${o.metric}: ${o.value}`, source: "profile_outcomes" }));
      }
      if (nonprofit.serviceArea?.length) profileSources.push({ field: "serviceArea", value: nonprofit.serviceArea.join(", "), source: "profile" });
      if (nonprofit.annualBudget) profileSources.push({ field: "annualBudget", value: `$${nonprofit.annualBudget}`, source: "profile" });
      if (nonprofit.personnel?.length) profileSources.push({ field: "personnel", value: nonprofit.personnel.map(p => `${p.name} - ${p.title}`).join(", "), source: "profile" });
      if (nonprofit.founded) profileSources.push({ field: "founded", value: nonprofit.founded, source: "profile" });

      const websiteContext = nonprofit.websiteData
        ? `Website Content:\n${(nonprofit.websiteData as any).pages?.map((p: any) => `${p.path}: ${p.snippet?.slice(0, 400)}`).join("\n") || ""}`
        : "";

      const existingQuestions = existingEntries.map(e => e.question).join(", ");

      const message = await anthropic.messages.create({
        model: "claude-sonnet-4-5",
        max_tokens: 8192,
        messages: [{
          role: "user",
          content: `You are a STRICT data extractor for a nonprofit's Answer Library. Your job is to extract factual information VERBATIM from the provided sources.

ZERO TOLERANCE FOR FABRICATION:
- You must NEVER invent, fabricate, or "improve" any factual information
- Mission statements must be WORD-FOR-WORD from the source material
- Program names, statistics, dates, and outcomes must match the source EXACTLY
- If information is not in the sources, DO NOT include it — return null instead
- If you are uncertain about any fact, mark confidence as "low"

VERIFIED PROFILE DATA:
${profileSources.map(s => `[${s.source}] ${s.field}: ${s.value}`).join("\n")}

${websiteContext}

UPLOADED DOCUMENTS (with IDs):
${documentTexts || "No documents uploaded."}

EXISTING LIBRARY QUESTIONS (do NOT duplicate):
${existingQuestions || "None."}

TASK: Extract answer library entries from the ABOVE sources only.

For each entry:
1. The "sourceTextSnippet" MUST be the EXACT verbatim text from the source
2. The "answerMedium" should be the source text, possibly combined from multiple sources but NEVER fabricated
3. "answerShort" should SHORTEN the source text by removing words — NOT by rephrasing with different facts
4. "answerLong" should ONLY expand using OTHER verified facts from the same sources — NEVER add invented details
5. If you cannot create a variant without adding new facts, set it to null

Categories: "Organization Info", "Programs & Impact", "Financials", "Stories & Testimonials"

Return ONLY valid JSON array:
[
  {
    "category": "Organization Info",
    "question": "What is your organization's mission?",
    "answerShort": "Shortened version or null",
    "answerMedium": "Verbatim or near-verbatim from source",
    "answerLong": "Expanded using only verified facts or null",
    "tags": ["mission"],
    "sourceType": "extracted",
    "sourceDocumentId": 5,
    "sourceTextSnippet": "EXACT text from the source document",
    "extractionConfidence": "high",
    "needsUserReview": false
  }
]

RULES FOR EACH FIELD:
- sourceType: "extracted" if taken verbatim from documents/profile. Never use "ai_expanded" here.
- sourceDocumentId: The numeric DOCUMENT_ID from the document header, or null if from profile/website
- sourceTextSnippet: The EXACT original text from which the answer was derived. Required for every entry.
- extractionConfidence: "high" if verbatim match, "medium" if combined from multiple sources, "low" if paraphrased at all
- needsUserReview: true if confidence is "medium" or "low", false if "high"

IMPORTANT: It is better to create fewer HIGH-QUALITY, ACCURATELY EXTRACTED entries than many entries with fabricated content. If you can only find 5-8 solid facts, return 5-8 entries. DO NOT pad with invented content.`
        }]
      });

      const text = (message.content[0] as any).text;
      let entries: Array<{
        category: string; question: string;
        answerShort?: string | null; answerMedium?: string | null; answerLong?: string | null;
        tags?: string[];
        sourceType?: string; sourceDocumentId?: number | null;
        sourceTextSnippet?: string; extractionConfidence?: string;
        needsUserReview?: boolean;
      }>;
      try {
        const cleaned = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
        entries = JSON.parse(cleaned);
      } catch {
        return res.status(500).json({ message: "AI returned invalid format. Please try again." });
      }

      if (!Array.isArray(entries) || entries.length === 0) {
        return res.status(500).json({ message: "No entries extracted. Please try again." });
      }

      const validCategories = ["Organization Info", "Programs & Impact", "Financials", "Stories & Testimonials"];
      let created = 0;
      const entriesWithWarnings: Array<{ question: string; confidence: string }> = [];

      for (const entry of entries) {
        if (!entry.question || !entry.category) continue;
        if (!validCategories.includes(entry.category)) entry.category = "Organization Info";

        const isDuplicate = existingEntries.some(e =>
          e.question.toLowerCase().trim() === entry.question.toLowerCase().trim()
        );
        if (isDuplicate) continue;

        let confidence = (entry.extractionConfidence === "high" || entry.extractionConfidence === "medium" || entry.extractionConfidence === "low")
          ? entry.extractionConfidence : "medium";

        const hasSourceSnippet = entry.sourceTextSnippet && entry.sourceTextSnippet.trim().length > 5;

        if (!hasSourceSnippet) {
          confidence = "low";
        }

        let sourceVerified = false;
        if (hasSourceSnippet) {
          const snippetLower = entry.sourceTextSnippet!.toLowerCase().trim().slice(0, 80);
          const allSourceText = (documentTexts + "\n" + profileSources.map(s => s.value).join("\n") + "\n" + (websiteContext || "")).toLowerCase();
          sourceVerified = allSourceText.includes(snippetLower);
          if (!sourceVerified) {
            confidence = "low";
          }
        }

        const needsReview = !sourceVerified || confidence !== "high";

        if (needsReview) {
          entriesWithWarnings.push({ question: entry.question, confidence });
        }

        await storage.createAnswerLibraryEntry({
          nonprofitId: nonprofit.id,
          category: entry.category,
          question: entry.question,
          answerShort: entry.answerShort || null,
          answerMedium: entry.answerMedium || null,
          answerLong: entry.answerLong || null,
          tags: entry.tags || null,
          sortOrder: created,
          sourceType: "extracted",
          sourceDocumentId: entry.sourceDocumentId || null,
          sourceTextSnippet: entry.sourceTextSnippet || null,
          extractionConfidence: confidence as any,
          originalExtractedText: entry.sourceTextSnippet || null,
          verifiedByUser: false,
          needsUserReview: needsReview,
        });
        created++;
      }

      const allEntries = await storage.getAnswerLibrary();
      const gaps = identifyLibraryGaps(allEntries);

      res.json({
        message: `Extracted ${created} answer library entries from your documents and profile`,
        count: created,
        totalEntries: allEntries.length,
        gaps,
        completionPercentage: calculateLibraryCompletion(allEntries),
        entriesNeedingReview: entriesWithWarnings.length,
        warnings: entriesWithWarnings,
      });
    } catch (e: any) {
      console.error("Auto-populate error:", e);
      res.status(500).json({ message: e.message });
    }
  });

  app.get("/api/answer-library/gaps", async (_req, res) => {
    try {
      const entries = await storage.getAnswerLibrary();
      const gaps = identifyLibraryGaps(entries);
      const completion = calculateLibraryCompletion(entries);
      res.json({ gaps, completionPercentage: completion, totalEntries: entries.length });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/answer-library/generate-variants", async (req, res) => {
    try {
      const { question, answer, category } = req.body;
      if (!answer || !question) return res.status(400).json({ message: "Question and answer required" });

      const message = await anthropic.messages.create({
        model: "claude-sonnet-4-5",
        max_tokens: 4096,
        messages: [{
          role: "user",
          content: `Create shorter and longer versions of this text WITHOUT adding any new facts or information.

QUESTION: ${question}
CATEGORY: ${category || "General"}

ORIGINAL TEXT (this is the verified source of truth):
${answer}

STRICT RULES:
1. SHORT version: Remove descriptive phrases, keep core facts. Cut words, not facts. Preserve ALL numbers, names, dates, and specific claims.
2. MEDIUM version: Keep the original text mostly intact. Only minor rephrasing for clarity. No new information.
3. LONG version: Expand ONLY by elaborating on facts already present. Break complex sentences into clearer ones. Add transitional phrases. DO NOT add statistics, outcomes, program details, or claims not in the original text.

WHAT YOU CANNOT DO:
- Invent new statistics or outcomes
- Add program details not mentioned in the original
- Create fictional examples or stories
- Change the meaning of any statement
- Add claims about impact not supported by the source text

If you cannot create a variant without adding new information, use the original text for that variant.

Return ONLY valid JSON (no markdown):
{
  "short": "Shortened version using only original facts",
  "medium": "Original or lightly rephrased version",
  "long": "Expanded version using only facts from original",
  "suggestedTags": ["tag1", "tag2"],
  "factsPreserved": true,
  "warnings": []
}`
        }]
      });

      const text = (message.content[0] as any).text;
      const cleaned = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
      const variants = JSON.parse(cleaned);

      res.json(variants);
    } catch (e: any) {
      console.error("Generate variants error:", e);
      res.status(500).json({ message: e.message });
    }
  });
}
