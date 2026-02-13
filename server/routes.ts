import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { insertNonprofitSchema, insertGrantSchema } from "@shared/schema";
import multer from "multer";
import path from "path";
import fs from "fs";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import * as cheerio from "cheerio";

const upload = multer({
  dest: "uploads/",
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = [".pdf", ".doc", ".docx", ".xls", ".xlsx", ".txt", ".csv"];
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, allowed.includes(ext));
  },
});

const anthropic = new Anthropic({
  apiKey: process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY,
  baseURL: process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL,
});

async function extractTextFromFile(filePath: string, filename: string): Promise<string> {
  const ext = path.extname(filename).toLowerCase();
  try {
    if (ext === ".pdf") {
      const { PDFParse } = await import("pdf-parse");
      const buffer = fs.readFileSync(filePath);
      const uint8 = new Uint8Array(buffer);
      const parser = new PDFParse(uint8) as any;
      await parser.load();
      const result = await parser.getText();
      const text = (typeof result === "string" ? result : result?.text) || "";
      if (!text.trim() || text.trim().length < 10) {
        console.warn(`PDF "${filename}" produced minimal text (${text.length} chars) - may be scanned/image-based`);
      }
      return text;
    }
    if (ext === ".docx" || ext === ".doc") {
      const mammoth = await import("mammoth");
      const result = await mammoth.extractRawText({ path: filePath });
      return result.value;
    }
    if (ext === ".txt" || ext === ".csv") {
      return fs.readFileSync(filePath, "utf-8");
    }
    if (ext === ".xls" || ext === ".xlsx") {
      try {
        const XLSX = await import("xlsx");
        const workbook = XLSX.readFile(filePath);
        let allText = "";
        for (const sheetName of workbook.SheetNames) {
          const sheet = workbook.Sheets[sheetName];
          const csv = XLSX.utils.sheet_to_csv(sheet);
          allText += `\n--- Sheet: ${sheetName} ---\n${csv}`;
        }
        return allText;
      } catch {
        console.warn(`xlsx module not available for ${filename}`);
        return "";
      }
    }
    return "";
  } catch (e: any) {
    console.error(`Error extracting text from ${filename}:`, e.message || e);
    return "";
  }
}

async function scrapeWebsite(url: string): Promise<string> {
  try {
    let normalizedUrl = url.trim();
    if (!normalizedUrl.startsWith("http")) normalizedUrl = "https://" + normalizedUrl;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    const res = await fetch(normalizedUrl, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; GrantFlow/1.0; nonprofit profile builder)",
        "Accept": "text/html,application/xhtml+xml",
      },
    });
    clearTimeout(timeout);

    if (!res.ok) return "";
    const html = await res.text();
    const $ = cheerio.load(html);

    $("script, style, nav, footer, iframe, noscript").remove();

    const metaDescription = $('meta[name="description"]').attr("content") || "";
    const ogDescription = $('meta[property="og:description"]').attr("content") || "";
    const title = $("title").text().trim();

    const bodyText = $("body").text().replace(/\s+/g, " ").trim().slice(0, 15000);

    const pagesToTry = ["/about", "/about-us", "/our-mission", "/programs", "/team", "/our-team", "/what-we-do", "/impact"];
    let subpageTexts = "";

    for (const pagePath of pagesToTry.slice(0, 4)) {
      try {
        const subUrl = new URL(pagePath, normalizedUrl).href;
        const subRes = await fetch(subUrl, {
          headers: { "User-Agent": "Mozilla/5.0 (compatible; GrantFlow/1.0)" },
          signal: AbortSignal.timeout(8000),
        });
        if (subRes.ok) {
          const subHtml = await subRes.text();
          const $sub = cheerio.load(subHtml);
          $sub("script, style, nav, footer, iframe, noscript").remove();
          const text = $sub("body").text().replace(/\s+/g, " ").trim().slice(0, 8000);
          if (text.length > 200) {
            subpageTexts += `\n\n--- PAGE: ${pagePath} ---\n${text}`;
          }
        }
      } catch {}
    }

    return [
      `WEBSITE TITLE: ${title}`,
      `META DESCRIPTION: ${metaDescription}`,
      `OG DESCRIPTION: ${ogDescription}`,
      `MAIN PAGE CONTENT:\n${bodyText}`,
      subpageTexts ? `SUBPAGE CONTENT:${subpageTexts}` : "",
    ].filter(Boolean).join("\n\n");
  } catch (e: any) {
    console.error("Website scrape error:", e.message);
    return "";
  }
}

async function scrapeInstagram(urlOrHandle: string): Promise<string> {
  try {
    let handle = urlOrHandle.trim();
    if (handle.includes("instagram.com")) {
      const match = handle.match(/instagram\.com\/([^\/\?]+)/);
      if (match) handle = match[1];
    }
    handle = handle.replace(/^@/, "");

    const profileUrl = `https://www.instagram.com/${handle}/`;
    const res = await fetch(profileUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) return `Instagram handle: @${handle} (could not fetch profile page)`;
    const html = await res.text();
    const $ = cheerio.load(html);

    const ogDescription = $('meta[property="og:description"]').attr("content") || "";
    const ogTitle = $('meta[property="og:title"]').attr("content") || "";
    const metaDescription = $('meta[name="description"]').attr("content") || "";

    const jsonLdScripts = $('script[type="application/ld+json"]').map((_, el) => $(el).html()).get();
    let jsonLdInfo = "";
    for (const script of jsonLdScripts) {
      try {
        const data = JSON.parse(script || "");
        if (data.description) jsonLdInfo += data.description + " ";
        if (data.name) jsonLdInfo += `Name: ${data.name} `;
      } catch {}
    }

    return [
      `INSTAGRAM PROFILE: @${handle}`,
      ogTitle ? `PROFILE TITLE: ${ogTitle}` : "",
      ogDescription ? `PROFILE BIO: ${ogDescription}` : "",
      metaDescription ? `META: ${metaDescription}` : "",
      jsonLdInfo ? `ADDITIONAL INFO: ${jsonLdInfo}` : "",
    ].filter(Boolean).join("\n");
  } catch (e: any) {
    console.error("Instagram scrape error:", e.message);
    return `Instagram handle provided but could not be scraped: ${urlOrHandle}`;
  }
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {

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

  app.get("/api/grants", async (_req, res) => {
    try {
      const grants = await storage.getGrants();
      res.json(grants);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.get("/api/grants/:id", async (req, res) => {
    try {
      const grant = await storage.getGrant(parseInt(req.params.id));
      if (!grant) return res.status(404).json({ message: "Grant not found" });
      res.json(grant);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/grants", async (req, res) => {
    try {
      const parsed = insertGrantSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Invalid data", errors: parsed.error.flatten() });
      }
      const grant = await storage.createGrant(parsed.data);
      res.status(201).json(grant);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.patch("/api/grants/:id", async (req, res) => {
    try {
      const parsed = insertGrantSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Invalid data", errors: parsed.error.flatten() });
      }
      const grant = await storage.updateGrant(parseInt(req.params.id), parsed.data);
      res.json(grant);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.delete("/api/grants/:id", async (req, res) => {
    try {
      await storage.deleteGrant(parseInt(req.params.id));
      res.status(204).send();
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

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

      const text = await scrapeWebsite(parsed.data.url);
      res.json({ text, url: parsed.data.url });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/scrape/instagram", async (req, res) => {
    try {
      const schema = z.object({ url: z.string().min(1) });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Instagram URL or handle is required" });

      const text = await scrapeInstagram(parsed.data.url);
      res.json({ text, handle: parsed.data.url });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/documents/extract-profile", async (req, res) => {
    try {
      const docs = await storage.getDocuments();
      const { websiteText, instagramText, websiteUrl, instagramUrl } = req.body || {};

      const documentText = docs
        .map((d) => d.extractedText || "")
        .filter(Boolean)
        .join("\n\n---DOCUMENT SEPARATOR---\n\n")
        .slice(0, 50000);

      if (!documentText && !websiteText && !instagramText) {
        return res.status(400).json({ message: "No data sources provided. Upload documents, enter a website URL, or provide an Instagram link." });
      }

      const sourceSections: string[] = [];
      if (documentText) sourceSections.push(`=== UPLOADED DOCUMENTS ===\n${documentText}`);
      if (websiteText) sourceSections.push(`=== ORGANIZATION WEBSITE ===\n${(websiteText as string).slice(0, 30000)}`);
      if (instagramText) sourceSections.push(`=== INSTAGRAM PROFILE ===\n${instagramText}`);

      const message = await anthropic.messages.create({
        model: "claude-sonnet-4-5",
        max_tokens: 4096,
        messages: [{
          role: "user",
          content: `You are an expert at extracting nonprofit organization information from multiple data sources. Analyze ALL provided sources (documents, website content, Instagram profile) and synthesize a comprehensive nonprofit profile.

Cross-reference information across sources for accuracy. If sources conflict, prefer official documents (990 forms, annual reports) over website content, and website content over social media.

Return a JSON object with these fields AND a confidence level for each field ("high", "medium", "low"):

{
  "name": "organization name",
  "ein": "EIN number if found",
  "mission": "mission statement - combine and write the best version from all sources",
  "founded": "year founded",
  "annualBudget": number or null,
  "serviceArea": ["states/regions served"],
  "focusAreas": ["area1", "area2"],
  "programs": [{"name": "program name", "description": "description"}],
  "outcomes": [{"metric": "metric name", "value": "value"}],
  "personnel": [{"name": "person name", "title": "their title"}],
  "narrativeBlocks": {
    "organizational_history": "comprehensive history from all sources...",
    "programs_overview": "detailed programs overview...",
    "impact_statement": "impact and outcomes summary..."
  },
  "fieldConfidence": {
    "name": "high",
    "ein": "high",
    "mission": "high",
    "founded": "medium",
    "annualBudget": "low",
    "serviceArea": "medium",
    "focusAreas": "high",
    "programs": "high",
    "outcomes": "medium",
    "personnel": "high"
  }
}

IMPORTANT RULES:
- Extract EVERY piece of information you can find. Be thorough and aggressive.
- For focusAreas, choose from these when applicable: Education, Health, Youth Development, STEM, Workforce Development, Mental Health, Environment, Arts & Culture, Community Development, Food Security, Housing, Senior Services, Technology, Social Justice
- For mission, write a polished version synthesized from all available info
- For programs, include ALL programs you can identify from any source
- For personnel/team, include everyone mentioned by name with their role
- For outcomes/impact, include any numbers, percentages, or metrics mentioned
- fieldConfidence should reflect how certain you are about each extracted field
- Return ONLY valid JSON, no markdown code fences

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

      res.json(nonprofit);
    } catch (e: any) {
      console.error("Profile extraction error:", e);
      res.status(500).json({ message: e.message });
    }
  });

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
      const profileInfo = nonprofit
        ? `Organization: ${nonprofit.name}\nEIN: ${nonprofit.ein || "N/A"}\nMission: ${nonprofit.mission || "N/A"}\nFounded: ${nonprofit.founded || "N/A"}\nAnnual Budget: $${nonprofit.annualBudget || "N/A"}\nFocus Areas: ${nonprofit.focusAreas?.join(", ") || "N/A"}\nService Area: ${nonprofit.serviceArea?.join(", ") || "N/A"}`
        : "No nonprofit profile available. Generate generic responses.";

      const message = await anthropic.messages.create({
        model: "claude-sonnet-4-5",
        max_tokens: 8192,
        messages: [{
          role: "user",
          content: `You are a professional grant writer. Generate a complete application for this grant.

NONPROFIT PROFILE:
${profileInfo}

GRANT DETAILS:
Title: ${grant.title}
Funder: ${grant.funder}
Amount Range: $${grant.amountMin || "?"} - $${grant.amountMax || "?"}
Focus Areas: ${grant.focusAreas?.join(", ") || "General"}
Description: ${grant.description || "N/A"}
Eligibility: ${grant.eligibility || "N/A"}

Generate responses for common grant application questions. Return ONLY valid JSON:
{
  "recommended_amount": number,
  "amount_justification": "brief explanation",
  "responses": {
    "Organization Mission & History": "500 word response...",
    "Program Description": "750 word response...",
    "Target Population & Need": "500 word response...",
    "Goals & Objectives": "400 word response...",
    "Evaluation Plan": "300 word response...",
    "Sustainability Plan": "300 word response..."
  },
  "budget_table": [
    {"line_item": "Personnel", "amount": number},
    {"line_item": "Program Supplies", "amount": number},
    {"line_item": "Travel", "amount": number},
    {"line_item": "Administrative", "amount": number}
  ]
}

Write compelling, specific, outcome-focused responses. Be concise.`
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

      const application = await storage.createApplication({
        grantId: grant.id,
        nonprofitId: nonprofit?.id || null,
        generatedResponses: appData.responses || {},
        recommendedAmount: appData.recommended_amount || null,
        amountJustification: appData.amount_justification || null,
        budgetTable: appData.budget_table || [],
        status: "drafting",
      });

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

  app.get("/api/dashboard/stats", async (_req, res) => {
    try {
      const stats = await storage.getDashboardStats();
      res.json(stats);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  return httpServer;
}
