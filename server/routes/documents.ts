import type { Express } from "express";
import { storage } from "../storage";
import { z } from "zod";
import fs from "fs";
import path from "path";
import { upload, anthropic } from "../config";
import { extractTextFromFile, scrapeWebsite, scrapeInstagram } from "../services/scraping";
import { generateMatchingProfile } from "../services/ai";

export function registerDocumentRoutes(app: Express) {
  app.get("/api/documents", async (_req, res) => {
    try {
      const docs = await storage.getDocuments();
      res.json(docs);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/documents/upload", upload.single("file"), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ message: "No file uploaded" });
      const extractedText = await extractTextFromFile(req.file.path, req.file.originalname);
      const doc = await storage.createDocument({
        filename: req.file.originalname,
        filePath: req.file.path,
        docType: path.extname(req.file.originalname).replace(".", ""),
        extractedText: extractedText || null,
      });
      res.status(201).json({
        ...doc,
        textExtracted: !!extractedText && extractedText.trim().length > 0,
        textLength: extractedText?.length || 0,
      });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/documents/reextract", async (_req, res) => {
    try {
      const docs = await storage.getDocuments();
      const results: { id: number; filename: string; textLength: number; success: boolean }[] = [];
      for (const doc of docs) {
        if (doc.filePath && fs.existsSync(doc.filePath)) {
          const text = await extractTextFromFile(doc.filePath, doc.filename);
          if (text && text.trim().length > 0) {
            await storage.updateDocument(doc.id, { extractedText: text });
            results.push({ id: doc.id, filename: doc.filename, textLength: text.length, success: true });
          } else {
            results.push({ id: doc.id, filename: doc.filename, textLength: 0, success: false });
          }
        } else {
          results.push({ id: doc.id, filename: doc.filename, textLength: 0, success: false });
        }
      }
      res.json({ message: "Re-extraction complete", results });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.delete("/api/documents/:id", async (req, res) => {
    try {
      const doc = await storage.getDocument(parseInt(req.params.id));
      if (doc && doc.filePath) {
        try { fs.unlinkSync(doc.filePath); } catch {}
      }
      await storage.deleteDocument(parseInt(req.params.id));
      res.status(204).send();
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/scrape/website", async (req, res) => {
    try {
      const schema = z.object({ url: z.string().min(1) });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "URL is required" });

      const result = await scrapeWebsite(parsed.data.url);

      const nonprofit = await storage.getNonprofit();
      if (nonprofit) {
        await storage.updateNonprofit(nonprofit.id, {
          websiteData: result.data,
          websiteScrapedAt: new Date(),
          websiteUrl: parsed.data.url,
        });
      }

      res.json({ text: result.text, data: result.data, url: parsed.data.url });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/scrape/instagram", async (req, res) => {
    try {
      const schema = z.object({ url: z.string().min(1) });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Instagram URL or handle is required" });

      const result = await scrapeInstagram(parsed.data.url);

      const nonprofit = await storage.getNonprofit();
      if (nonprofit) {
        await storage.updateNonprofit(nonprofit.id, {
          instagramData: result.data,
          instagramScrapedAt: new Date(),
          instagramUrl: parsed.data.url,
        });
      }

      res.json({ text: result.text, data: result.data, handle: parsed.data.url });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/documents/extract-profile", async (req, res) => {
    try {
      const docs = await storage.getDocuments();
      const { websiteText, instagramText, websiteUrl, instagramUrl } = req.body || {};

      const seenTexts = new Set<string>();
      const labeledDocs: string[] = [];
      for (const d of docs) {
        const text = (d.extractedText || "").trim();
        if (!text) continue;
        const textHash = text.slice(0, 200);
        if (seenTexts.has(textHash)) continue;
        seenTexts.add(textHash);
        const truncated = text.slice(0, 40000);
        labeledDocs.push(`=== DOCUMENT: ${d.filename} ===\n${truncated}`);
      }
      const documentText = labeledDocs.join("\n\n---DOCUMENT SEPARATOR---\n\n");

      if (!documentText && !websiteText && !instagramText) {
        return res.status(400).json({ message: "No data sources provided. Upload documents, enter a website URL, or provide an Instagram link." });
      }

      const sourceSections: string[] = [];
      if (documentText) sourceSections.push(`=== UPLOADED DOCUMENTS ===\n${documentText}`);
      if (websiteText) sourceSections.push(`=== ORGANIZATION WEBSITE (THIS IS THE MOST AUTHORITATIVE SOURCE FOR THE MISSION STATEMENT) ===\n${(websiteText as string).slice(0, 80000)}`);
      if (instagramText) sourceSections.push(`=== INSTAGRAM PROFILE (VALUABLE SOURCE FOR RECENT UPDATES, EVENTS, PROGRAMS, DATES, AND COMMUNITY ACTIVITIES — EXTRACT VERBATIM) ===\n${instagramText}`);

      const message = await anthropic.messages.create({
        model: "claude-sonnet-4-5",
        max_tokens: 8192,
        messages: [{
          role: "user",
          content: `You are an expert at EXTRACTING nonprofit organization information from source documents, websites, and social media. Your ONLY job is to EXTRACT — never paraphrase, rewrite, summarize, or synthesize. Use the EXACT language found in the sources.

⚠️ ABSOLUTE PROHIBITION — READ THIS CAREFULLY:
Making up, inventing, assuming, or fabricating ANY information about this nonprofit is NOT just wrong — it is DANGEROUS. Incorrect information in a nonprofit profile can lead to failed grant applications, legal liability, and reputational harm. You must treat this with the gravity it deserves.

CRITICAL RULES:
1. VERBATIM EXTRACTION — ZERO TOLERANCE FOR PARAPHRASING:
   - The mission statement MUST be copied WORD FOR WORD from the source material. Look for it on the website homepage (often labeled "Our Mission") or in official documents (990 forms, annual reports). Copy it EXACTLY — every word, every comma, every period. Do NOT reword it even slightly.
   - Program descriptions, vision statements, and organizational narratives must also be copied verbatim from the sources.
   - If you find yourself writing something that is not a direct quote from the sources, STOP. You are doing it wrong.

2. COMPLETENESS: Extract EVERY focus area, program, initiative, and keyword mentioned across ALL sources. Do not filter or limit to a preset list. If the sources mention boater safety, watercraft education, community engagement, legislative advocacy, scholarships, or any other topic — include it exactly as stated.

3. SOURCE PRIORITY — THIS IS CRITICAL:
   - For the MISSION STATEMENT: The organization's WEBSITE ALWAYS WINS. If the website has an "Our Mission" section, that text IS the mission — copy it EXACTLY, word for word. Do NOT use the 990 form mission instead. The 990 form often has a shortened or different version — IGNORE IT for the mission field when the website provides one. The website mission is the organization's official, current, public-facing mission statement.
   - For financial data (budget, EIN): Official documents (990 forms) are most authoritative.
   - For programs and initiatives: Use ALL sources — website, documents, and social media each may describe different programs.
   - For personnel: Official documents and website team pages.

4. NEVER GUESS OR ASSUME — THIS IS NON-NEGOTIABLE:
   - If information is NOT explicitly stated in the provided sources, set the field to null.
   - Do NOT infer, deduce, or "fill in the blanks" based on what seems logical.
   - Do NOT generate a mission statement from context clues — either find the exact words or set it to null.
   - Do NOT invent program names, personnel, outcomes, or any other data.
   - An empty field is ALWAYS better than a fabricated one.

5. GRANT-MATCHING TERMS: Extract ALL grant-relevant terms — focus areas, cause areas, specific keywords, phrases, proper nouns, legislation names, initiative names, program names, partner names, and industry-specific language directly from the sources. Combine everything into a single grantMatchingTerms array. Do not invent terms.

Return a JSON object:

{
  "name": "exact legal name from documents",
  "ein": "EIN exactly as found, or null",
  "mission": "MANDATORY: If the WEBSITE has an 'Our Mission' section, copy that text EXACTLY word for word — do NOT use the 990 form version. The website version is always the correct one. Copy every word, comma, and period exactly as it appears.",
  "founded": "year founded if stated",
  "annualBudget": number from financial documents or null,
  "serviceArea": ["exact geographic areas mentioned in documents"],
  "grantMatchingTerms": ["every grant-relevant focus area, cause, issue area, keyword, phrase, legislation name, initiative name, program name, partner name, and industry term found in the documents — these are ALL used for grant matching — use the exact terminology from the documents, do NOT limit to a preset list"],
  "programs": [{"name": "exact program name from documents", "description": "exact description from documents, verbatim"}],
  "outcomes": [{"metric": "exact metric name", "value": "exact value as stated"}],
  "personnel": [{"name": "full name", "title": "exact title from documents"}],
  "narrativeBlocks": {
    "organizational_history": "verbatim text from documents about the organization's history and background",
    "programs_overview": "verbatim text from documents describing programs and services",
    "impact_statement": "verbatim text from documents about impact, outcomes, and community benefit",
    "advocacy_and_policy": "verbatim text about any legislative, policy, or advocacy work mentioned",
    "partnerships": "verbatim text about partnerships, collaborations, and key relationships"
  },
  "fieldConfidence": {
    "name": "high/medium/low based on whether found in official documents",
    "ein": "high/medium/low",
    "mission": "high/medium/low",
    "founded": "high/medium/low",
    "annualBudget": "high/medium/low",
    "serviceArea": "high/medium/low",
    "grantMatchingTerms": "high/medium/low",
    "programs": "high/medium/low",
    "outcomes": "high/medium/low",
    "personnel": "high/medium/low"
  }
}

EXAMPLES of what to extract for grantMatchingTerms — use EXACT document language and include EVERYTHING relevant to grant matching:
Focus areas / cause areas:
- If documents say "boating safety education" → include "Boating Safety Education"
- If documents say "advocacy and outreach" → include "Advocacy & Outreach"
- If documents say "community engagement" → include "Community Engagement"
- If documents say "youth leadership development" → include "Youth Leadership Development"
Specific keywords, proper nouns, and terms:
- Legislation names (e.g., "Lucy's Law")
- Initiative/campaign names (e.g., "FLY HIGH, BIRD", "Have Fun. Be Safe.")
- Program names (e.g., "Jr. CREW Camp", "bLU CREW", "Boater Safety Summit")
- Partner organizations (e.g., "U.S. Coast Guard", "Florida Fish and Wildlife Conservation Commission")
- Industry terms (e.g., "watercraft safety", "recreational boating", "boater education requirements")
- Geographic focus (e.g., "South Florida", "Miami-Dade County", "statewide Florida")
- Task forces or committees mentioned
- Any proper nouns related to the organization's work

Return ONLY valid JSON, no markdown code fences.

SOURCES:
${sourceSections.join("\n\n")}`
        }],
      });

      const responseText = message.content[0].type === "text" ? message.content[0].text : "";
      let profileData;
      try {
        const jsonMatch = responseText.match(/\{[\s\S]*\}/);
        profileData = jsonMatch ? JSON.parse(jsonMatch[0]) : JSON.parse(responseText);
      } catch {
        return res.status(500).json({ message: "Failed to parse AI response" });
      }

      if (websiteUrl) profileData.websiteUrl = websiteUrl;
      if (instagramUrl) profileData.instagramUrl = instagramUrl;

      const existing = await storage.getNonprofit();
      let nonprofit;
      if (existing) {
        nonprofit = await storage.updateNonprofit(existing.id, profileData);
      } else {
        nonprofit = await storage.createNonprofit({
          name: profileData.name || "My Nonprofit",
          ...profileData,
        });
      }

      try {
        const matchingProfile = await generateMatchingProfile(nonprofit);
        if (matchingProfile) {
          nonprofit = await storage.updateNonprofit(nonprofit.id, { matchingProfile } as any);
        }
      } catch (mpErr: any) {
        console.error("Matching profile generation failed (non-fatal):", mpErr.message);
      }

      res.json(nonprofit);
    } catch (e: any) {
      console.error("Profile extraction error:", e);
      res.status(500).json({ message: e.message });
    }
  });
}
