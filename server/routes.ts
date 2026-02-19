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

function classifyEdit(original: string, edited: string): string {
  const origWords = original.split(/\s+/);
  const editWords = edited.split(/\s+/);
  const origLen = origWords.length;
  const editLen = editWords.length;

  if (editLen < origLen * 0.8) return "shortened";
  if (editLen > origLen * 1.2) return "expanded";

  const origNumbers = (original.match(/\d+/g) || []).length;
  const editNumbers = (edited.match(/\d+/g) || []).length;
  if (editNumbers > origNumbers + 1) return "added_data";

  const origProperNouns = (original.match(/[A-Z][a-z]{2,}/g) || []).length;
  const editProperNouns = (edited.match(/[A-Z][a-z]{2,}/g) || []).length;
  if (editProperNouns > origProperNouns + 2) return "added_specificity";

  const origSentences = original.split(/[.!?]+/).length;
  const editSentences = edited.split(/[.!?]+/).length;
  if (Math.abs(origSentences - editSentences) > 2) return "restructured";

  return "content_refinement";
}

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

async function scrapeWebsitePage(pageUrl: string): Promise<string> {
  try {
    const res = await fetch(pageUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; GrantFlow/1.0; nonprofit profile builder)",
        "Accept": "text/html,application/xhtml+xml",
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return "";
    const html = await res.text();
    const $ = cheerio.load(html);
    $("script, style, nav, footer, iframe, noscript, header").remove();
    return $("body").text().replace(/\s+/g, " ").trim();
  } catch {
    return "";
  }
}

interface WebsiteScrapedData {
  title: string;
  metaDescription: string;
  pages: Array<{ path: string; snippet: string }>;
  scrapedAt: string;
}

interface WebsiteScrapeResult {
  text: string;
  data: WebsiteScrapedData;
}

async function scrapeWebsite(url: string): Promise<WebsiteScrapeResult> {
  try {
    let normalizedUrl = url.trim();
    if (!normalizedUrl.startsWith("http")) normalizedUrl = "https://" + normalizedUrl;
    if (normalizedUrl.endsWith("/")) normalizedUrl = normalizedUrl.slice(0, -1);

    const mainHtml = await (async () => {
      const res = await fetch(normalizedUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; GrantFlow/1.0; nonprofit profile builder)",
          "Accept": "text/html,application/xhtml+xml",
        },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return "";
      return res.text();
    })();

    if (!mainHtml) return { text: "", data: { title: "", metaDescription: "", pages: [], scrapedAt: new Date().toISOString() } };
    const $ = cheerio.load(mainHtml);

    const metaDescription = $('meta[name="description"]').attr("content") || "";
    const ogDescription = $('meta[property="og:description"]').attr("content") || "";
    const title = $("title").text().trim();

    $("script, style, nav, footer, iframe, noscript, header").remove();
    const bodyText = $("body").text().replace(/\s+/g, " ").trim().slice(0, 25000);

    const scrapedPages: Array<{ path: string; snippet: string }> = [
      { path: "/", snippet: bodyText.slice(0, 500) },
    ];

    const siteLinks: string[] = [];
    $("a[href]").each((_, el) => {
      const href = $(el).attr("href") || "";
      if (href.startsWith("/") && !href.startsWith("//") && href.length > 1) {
        siteLinks.push(href.split("?")[0].split("#")[0]);
      }
    });
    const uniqueLinks = Array.from(new Set(siteLinks));

    const priorityPaths = [
      "/about", "/about-us", "/about-lucy", "/our-mission", "/mission",
      "/our-story", "/who-we-are", "/what-we-do", "/programs",
      "/boater-safety", "/advocacy-legislation", "/advocacy",
      "/blu-crew", "/scholarship", "/impact", "/team", "/our-team",
      "/services", "/initiatives", "/legacy-donor-program",
    ];

    const pagesToScrape: string[] = [];
    for (const p of priorityPaths) {
      const found = uniqueLinks.find(l => l === p || l.startsWith(p + "/"));
      if (found && !pagesToScrape.includes(found)) pagesToScrape.push(found);
    }
    for (const l of uniqueLinks) {
      if (!pagesToScrape.includes(l) && pagesToScrape.length < 10) {
        const skip = ["/cart", "/shop", "/login", "/signup", "/search", "/privacy", "/terms", "/contact"];
        if (!skip.some(s => l.startsWith(s))) pagesToScrape.push(l);
      }
    }

    const subpageResults = await Promise.allSettled(
      pagesToScrape.slice(0, 10).map(async (pagePath) => {
        const subUrl = new URL(pagePath, normalizedUrl).href;
        const text = await scrapeWebsitePage(subUrl);
        if (text.length > 200) {
          scrapedPages.push({ path: pagePath, snippet: text.slice(0, 500) });
          return `\n\n--- PAGE: ${pagePath} ---\n${text.slice(0, 15000)}`;
        }
        return "";
      })
    );

    let subpageTexts = "";
    for (const r of subpageResults) {
      if (r.status === "fulfilled" && r.value) subpageTexts += r.value;
    }

    const fullText = [
      `WEBSITE TITLE: ${title}`,
      `META DESCRIPTION: ${metaDescription}`,
      `OG DESCRIPTION: ${ogDescription}`,
      `MAIN PAGE CONTENT:\n${bodyText}`,
      subpageTexts ? `SUBPAGE CONTENT:${subpageTexts}` : "",
    ].filter(Boolean).join("\n\n");

    return {
      text: fullText,
      data: {
        title,
        metaDescription: metaDescription || ogDescription,
        pages: scrapedPages,
        scrapedAt: new Date().toISOString(),
      },
    };
  } catch (e: any) {
    console.error("Website scrape error:", e.message);
    return { text: "", data: { title: "", metaDescription: "", pages: [], scrapedAt: new Date().toISOString() } };
  }
}

interface InstagramPost {
  caption: string;
  timestamp: string;
  likes: number | null;
  comments: number | null;
  type: string;
  shortcode: string;
}

interface InstagramData {
  handle: string;
  bio: string | null;
  followerCount: number | null;
  followingCount: number | null;
  postCount: number | null;
  profileName: string | null;
  recentPosts: InstagramPost[];
  scrapedAt: string;
}

function parseInstagramHandle(urlOrHandle: string): string {
  let handle = urlOrHandle.trim();
  if (handle.includes("instagram.com")) {
    const match = handle.match(/instagram\.com\/([^\/\?]+)/);
    if (match) handle = match[1];
  }
  return handle.replace(/^@/, "").replace(/\/$/, "");
}

function parseFollowerCount(text: string): number | null {
  const match = text.match(/([\d,.]+[KkMm]?)\s*Followers/i);
  if (!match) return null;
  let val = match[1].replace(/,/g, "");
  if (val.match(/[Kk]$/)) return Math.round(parseFloat(val) * 1000);
  if (val.match(/[Mm]$/)) return Math.round(parseFloat(val) * 1000000);
  return parseInt(val, 10) || null;
}

function parseFollowingCount(text: string): number | null {
  const match = text.match(/([\d,.]+[KkMm]?)\s*Following/i);
  if (!match) return null;
  let val = match[1].replace(/,/g, "");
  if (val.match(/[Kk]$/)) return Math.round(parseFloat(val) * 1000);
  if (val.match(/[Mm]$/)) return Math.round(parseFloat(val) * 1000000);
  return parseInt(val, 10) || null;
}

function parsePostCount(text: string): number | null {
  const match = text.match(/([\d,.]+[KkMm]?)\s*Posts/i);
  if (!match) return null;
  let val = match[1].replace(/,/g, "");
  return parseInt(val, 10) || null;
}

async function scrapeInstagramGraphQL(handle: string): Promise<InstagramData | null> {
  try {
    const { execSync } = await import("child_process");
    const url = `https://i.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(handle)}`;
    const curlCmd = `curl -s --max-time 15 "${url}" -H "User-Agent: Instagram 76.0.0.15.395 Android (24/7.0; 640dpi; 1440x2560; samsung; SM-G930F; herolte; samsungexynos8890; en_US; 138226743)" -H "X-IG-App-ID: 936619743392459"`;
    
    let rawJson: string;
    try {
      rawJson = execSync(curlCmd, { timeout: 20000, encoding: "utf8", maxBuffer: 5 * 1024 * 1024 });
    } catch (curlErr: any) {
      console.log(`Instagram curl failed for @${handle}: ${curlErr.message}`);
      return null;
    }

    if (!rawJson || rawJson.trim().length === 0) {
      console.log(`Instagram returned empty response for @${handle}`);
      return null;
    }

    const data = JSON.parse(rawJson);
    const user = data?.data?.user;
    if (!user) return null;

    const posts: InstagramPost[] = [];
    const edges = user.edge_owner_to_timeline_media?.edges || [];
    for (const edge of edges.slice(0, 5)) {
      const node = edge.node;
      const captionEdges = node.edge_media_to_caption?.edges || [];
      const caption = captionEdges[0]?.node?.text || "";
      if (!caption) continue;
      posts.push({
        caption,
        timestamp: node.taken_at_timestamp ? new Date(node.taken_at_timestamp * 1000).toISOString() : "",
        likes: node.edge_liked_by?.count ?? node.edge_media_preview_like?.count ?? null,
        comments: node.edge_media_to_comment?.count ?? null,
        type: node.is_video ? "video" : (node.edge_sidecar_to_children ? "carousel" : "image"),
        shortcode: node.shortcode || "",
      });
    }

    return {
      handle,
      bio: user.biography || null,
      followerCount: user.edge_followed_by?.count ?? null,
      followingCount: user.edge_follow?.count ?? null,
      postCount: user.edge_owner_to_timeline_media?.count ?? null,
      profileName: user.full_name || null,
      recentPosts: posts,
      scrapedAt: new Date().toISOString(),
    };
  } catch (e: any) {
    console.log(`Instagram GraphQL scrape failed for @${handle}: ${e.message}`);
    return null;
  }
}

async function scrapeInstagramHTML(handle: string): Promise<InstagramData> {
  const profileUrl = `https://www.instagram.com/${handle}/`;
  const result: InstagramData = {
    handle,
    bio: null,
    followerCount: null,
    followingCount: null,
    postCount: null,
    profileName: null,
    recentPosts: [],
    scrapedAt: new Date().toISOString(),
  };

  try {
    const res = await fetch(profileUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-Mode": "navigate",
      },
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) return result;
    const html = await res.text();
    const $ = cheerio.load(html);

    const ogDescription = $('meta[property="og:description"]').attr("content") || "";
    const ogTitle = $('meta[property="og:title"]').attr("content") || "";
    const metaDescription = $('meta[name="description"]').attr("content") || "";
    const combinedMeta = ogDescription + " " + metaDescription;

    result.followerCount = parseFollowerCount(combinedMeta);
    result.followingCount = parseFollowingCount(combinedMeta);
    result.postCount = parsePostCount(combinedMeta);

    if (ogTitle) {
      const titleMatch = ogTitle.match(/^(.+?)\s*\(@/);
      if (titleMatch) result.profileName = titleMatch[1].trim();
    }

    const bioMatch = combinedMeta.match(/on Instagram:\s*["""](.+?)["""]$/s) ||
                     combinedMeta.match(/on Instagram:\s*["""](.+)/s);
    if (bioMatch) {
      result.bio = bioMatch[1].replace(/["""]$/, "").trim();
    }

    const jsonLdScripts = $('script[type="application/ld+json"]').map((_, el) => $(el).html()).get();
    for (const script of jsonLdScripts) {
      try {
        const data = JSON.parse(script || "");
        if (data.description && !result.bio) result.bio = data.description;
        if (data.name && !result.profileName) result.profileName = data.name;
      } catch {}
    }

    const scripts = $("script").map((_, el) => $(el).html()).get();
    for (const script of scripts) {
      if (!script) continue;
      try {
        if (script.includes("window._sharedData")) {
          const jsonStr = script.split("window._sharedData = ")[1]?.split(";</script>")[0]?.split(";")[0];
          if (jsonStr) {
            const sharedData = JSON.parse(jsonStr);
            const userData = sharedData?.entry_data?.ProfilePage?.[0]?.graphql?.user;
            if (userData) {
              result.bio = userData.biography || result.bio;
              result.followerCount = userData.edge_followed_by?.count ?? result.followerCount;
              result.followingCount = userData.edge_follow?.count ?? result.followingCount;
              result.postCount = userData.edge_owner_to_timeline_media?.count ?? result.postCount;
              result.profileName = userData.full_name || result.profileName;

              const edges = userData.edge_owner_to_timeline_media?.edges || [];
              for (const edge of edges.slice(0, 5)) {
                const node = edge.node;
                const captionEdges = node.edge_media_to_caption?.edges || [];
                const caption = captionEdges[0]?.node?.text || "";
                if (!caption) continue;
                result.recentPosts.push({
                  caption,
                  timestamp: node.taken_at_timestamp ? new Date(node.taken_at_timestamp * 1000).toISOString() : "",
                  likes: node.edge_liked_by?.count ?? null,
                  comments: node.edge_media_to_comment?.count ?? null,
                  type: node.is_video ? "video" : "image",
                  shortcode: node.shortcode || "",
                });
              }
            }
          }
        }

        if (script.includes("xdt_api__v1__feed__user_timeline_graphql_connection")) {
          const jsonMatch = script.match(/\{.*"xdt_api__v1__feed__user_timeline_graphql_connection".*\}/s);
          if (jsonMatch) {
            const feedData = JSON.parse(jsonMatch[0]);
            const edges = feedData?.xdt_api__v1__feed__user_timeline_graphql_connection?.edges || [];
            if (edges.length > 0 && result.recentPosts.length === 0) {
              for (const edge of edges.slice(0, 5)) {
                const node = edge.node;
                const caption = node.caption?.text || "";
                if (!caption) continue;
                result.recentPosts.push({
                  caption,
                  timestamp: node.taken_at ? new Date(node.taken_at * 1000).toISOString() : "",
                  likes: node.like_count ?? null,
                  comments: node.comment_count ?? null,
                  type: node.media_type === 2 ? "video" : (node.carousel_media ? "carousel" : "image"),
                  shortcode: node.code || "",
                });
              }
            }
          }
        }
      } catch {}
    }
  } catch (e: any) {
    console.error("Instagram HTML scrape error:", e.message);
  }

  return result;
}

async function scrapeInstagram(urlOrHandle: string): Promise<{ text: string; data: InstagramData }> {
  const handle = parseInstagramHandle(urlOrHandle);
  if (!handle) {
    return {
      text: `Instagram handle provided but could not be parsed: ${urlOrHandle}`,
      data: { handle: "", bio: null, followerCount: null, followingCount: null, postCount: null, profileName: null, recentPosts: [], scrapedAt: new Date().toISOString() },
    };
  }

  let igData = await scrapeInstagramGraphQL(handle);
  if (!igData || (!igData.bio && igData.recentPosts.length === 0)) {
    console.log(`GraphQL failed or empty for @${handle}, falling back to HTML scraping`);
    const htmlData = await scrapeInstagramHTML(handle);
    if (igData && igData.bio) {
      htmlData.bio = igData.bio;
      htmlData.followerCount = igData.followerCount ?? htmlData.followerCount;
      htmlData.followingCount = igData.followingCount ?? htmlData.followingCount;
      htmlData.postCount = igData.postCount ?? htmlData.postCount;
      htmlData.profileName = igData.profileName ?? htmlData.profileName;
    }
    igData = htmlData;
  }

  const textParts = [`INSTAGRAM PROFILE: @${handle}`];
  if (igData.profileName) textParts.push(`PROFILE NAME: ${igData.profileName}`);
  if (igData.bio) textParts.push(`BIO: ${igData.bio}`);
  if (igData.followerCount !== null) textParts.push(`FOLLOWERS: ${igData.followerCount.toLocaleString()}`);
  if (igData.followingCount !== null) textParts.push(`FOLLOWING: ${igData.followingCount.toLocaleString()}`);
  if (igData.postCount !== null) textParts.push(`TOTAL POSTS: ${igData.postCount.toLocaleString()}`);

  if (igData.recentPosts.length > 0) {
    textParts.push(`\n--- RECENT POSTS (last ${igData.recentPosts.length}) ---`);
    for (let i = 0; i < igData.recentPosts.length; i++) {
      const post = igData.recentPosts[i];
      const date = post.timestamp ? new Date(post.timestamp).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }) : "Unknown date";
      textParts.push(`\nPOST ${i + 1} (${date}):`);
      textParts.push(`CAPTION: ${post.caption}`);
      const engagement = [];
      if (post.likes !== null) engagement.push(`${post.likes.toLocaleString()} likes`);
      if (post.comments !== null) engagement.push(`${post.comments.toLocaleString()} comments`);
      if (engagement.length > 0) textParts.push(`ENGAGEMENT: ${engagement.join(", ")}`);
    }
  }

  return { text: textParts.join("\n"), data: igData };
}

const GRANTS_GOV_SEARCH_URL = "https://api.grants.gov/v1/api/search2";
const GRANTS_GOV_DETAIL_URL = "https://api.grants.gov/v1/api/fetchOpportunity";

const FUNDING_CATEGORY_MAP: Record<string, string> = {
  "AG": "Agriculture", "AR": "Arts", "BC": "Business and Commerce",
  "CD": "Community Development", "CP": "Consumer Protection",
  "DPR": "Disaster Prevention and Relief", "ED": "Education",
  "ELT": "Employment, Labor and Training", "EN": "Energy",
  "ENV": "Environment", "FN": "Food and Nutrition",
  "HL": "Health", "HO": "Housing", "HU": "Humanities",
  "IS": "Information and Statistics", "ISS": "Income Security and Social Services",
  "LJL": "Law, Justice and Legal Services", "NR": "Natural Resources",
  "O": "Other", "RA": "Recovery Act", "RD": "Regional Development",
  "ST": "Science and Technology", "T": "Transportation",
};

const ELIGIBILITY_MAP: Record<string, string> = {
  "00": "State governments", "01": "County governments",
  "02": "City or township governments", "04": "Special district governments",
  "05": "Independent school districts", "06": "Public and State controlled institutions of higher education",
  "07": "Native American tribal governments",
  "08": "Public housing authorities",
  "11": "Native American tribal organizations",
  "12": "Nonprofits having a 501(c)(3) status",
  "13": "Nonprofits without 501(c)(3) status",
  "20": "Private institutions of higher education",
  "21": "Individuals", "22": "For-profit organizations",
  "23": "Small businesses", "25": "Others",
  "99": "Unrestricted",
};

interface GrantsGovSearchHit {
  id: string;
  number: string;
  title: string;
  agencyCode: string;
  agencyName?: string;
  openDate: string;
  closeDate: string;
  oppStatus: string;
  docType: string;
  alnList?: string[];
}

interface GrantsGovOpportunityDetail {
  id: string;
  title: string;
  number: string;
  agencyCode: string;
  agencyName?: string;
  openDate?: string;
  closeDate?: string;
  description?: string;
  eligibility?: string;
  awardCeiling?: number;
  awardFloor?: number;
  estimatedFunding?: number;
  expectedAwards?: number;
  fundingCategories?: string[];
  costSharing?: boolean;
  status?: string;
}

const STOPWORDS = new Set([
  "the", "and", "for", "that", "with", "this", "from", "have", "will",
  "are", "was", "were", "been", "being", "has", "had", "does", "did",
  "but", "not", "you", "all", "can", "her", "his", "its", "our",
  "they", "she", "him", "who", "which", "their", "them", "than",
  "each", "make", "like", "just", "over", "such", "also", "into",
  "some", "could", "would", "other", "about", "more", "these", "those",
  "then", "what", "when", "where", "how", "most", "very", "after",
  "before", "between", "under", "through", "during", "program", "programs",
  "grant", "grants", "project", "projects", "organization", "organizations",
  "provide", "provides", "providing", "support", "supports", "supporting",
  "include", "includes", "including", "develop", "service", "services",
  "research", "activities", "activity", "community", "communities",
  "funding", "funds", "fund", "application", "applications", "apply",
  "national", "federal", "state", "local", "public", "year", "years",
  "new", "work", "based", "well", "use", "used", "using", "may",
  "must", "should", "shall", "available", "eligible", "opportunity",
]);

async function searchGrantsGov(keyword: string, rows: number = 25): Promise<GrantsGovSearchHit[]> {
  try {
    const res = await fetch(GRANTS_GOV_SEARCH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        keyword,
        oppStatuses: "posted|forecasted",
        rows,
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) {
      console.error(`Grants.gov search failed: ${res.status}`);
      return [];
    }
    const json = await res.json();
    return json?.data?.oppHits || [];
  } catch (err: any) {
    console.error(`Grants.gov search error: ${err.message}`);
    return [];
  }
}

async function generateSmartSearchQueries(nonprofit: any): Promise<string[]> {
  try {
    const profileSummary = [
      nonprofit.mission ? `Mission: ${nonprofit.mission}` : "",
      nonprofit.programs?.length ? `Programs: ${nonprofit.programs.map((p: any) => p.name).join(", ")}` : "",
      nonprofit.grantMatchingTerms?.length ? `Key focus areas: ${nonprofit.grantMatchingTerms.slice(0, 30).join(", ")}` : "",
      nonprofit.serviceArea?.length ? `Service area: ${nonprofit.serviceArea.join(", ")}` : "",
      nonprofit.annualBudget ? `Annual budget: $${nonprofit.annualBudget.toLocaleString()}` : "",
    ].filter(Boolean).join("\n");

    const response = await anthropic.messages.create({
      model: "claude-sonnet-4-5",
      max_tokens: 1024,
      messages: [{
        role: "user",
        content: `You are a grant research expert. Based on this nonprofit profile, generate 8-12 effective search queries for finding matching federal grants on Grants.gov.

Each query should be 2-5 words, focused on grant-relevant topics (not the organization's internal names).
Focus on: the type of work they do, populations they serve, and the federal funding categories that would apply.
Do NOT use the organization's name, staff names, partner names, or internal program brand names as search terms.
DO use general terms that would appear in federal grant announcements.

Nonprofit Profile:
${profileSummary}

Return ONLY a JSON array of search query strings, nothing else. Example format:
["boating safety education", "youth leadership development", "marine environmental conservation"]`
      }],
    });

    const text = response.content[0].type === "text" ? response.content[0].text : "";
    const jsonMatch = text.match(/\[[\s\S]*\]/);
    if (jsonMatch) {
      const queries = JSON.parse(jsonMatch[0]);
      if (Array.isArray(queries) && queries.length > 0) {
        console.log(`Claude generated ${queries.length} smart search queries:`, queries);
        return queries.filter((q: any) => typeof q === "string" && q.length > 2).slice(0, 12);
      }
    }
    console.error("Failed to parse Claude search queries, falling back to term chunking");
    return [];
  } catch (err: any) {
    console.error(`Claude search query generation failed: ${err.message}`);
    return [];
  }
}

function generateFallbackQueries(nonprofit: any): string[] {
  const terms = nonprofit.grantMatchingTerms || [];
  const mission = nonprofit.mission || "";

  const grantRelevantTerms = terms.filter((t: string) => {
    const lower = t.toLowerCase();
    if (lower.split(/\s+/).length === 1 && lower.length < 5) return false;
    if (/^[A-Z][a-z]+ [A-Z][a-z]+$/.test(t)) return false;
    const topicTerms = ["safety", "education", "youth", "conservation", "advocacy",
      "leadership", "boating", "watercraft", "scholarship", "prevention",
      "environmental", "stewardship", "community", "awareness", "legislation",
      "policy", "marine", "water", "camp", "training"];
    return topicTerms.some(topic => lower.includes(topic)) || lower.split(/\s+/).length >= 2;
  });

  const queries: string[] = [];
  for (let i = 0; i < grantRelevantTerms.length && queries.length < 8; i += 2) {
    const chunk = grantRelevantTerms.slice(i, i + 2).join(" ");
    if (chunk.length > 3) queries.push(chunk);
  }

  if (mission) {
    const missionWords = mission.split(/\s+/)
      .filter((w: string) => w.length > 4 && !STOPWORDS.has(w.toLowerCase()))
      .slice(0, 6)
      .join(" ");
    if (missionWords) queries.push(missionWords);
  }

  return queries;
}

const US_STATE_ABBREVIATIONS: Record<string, string> = {
  "alabama": "AL", "alaska": "AK", "arizona": "AZ", "arkansas": "AR", "california": "CA",
  "colorado": "CO", "connecticut": "CT", "delaware": "DE", "florida": "FL", "georgia": "GA",
  "hawaii": "HI", "idaho": "ID", "illinois": "IL", "indiana": "IN", "iowa": "IA",
  "kansas": "KS", "kentucky": "KY", "louisiana": "LA", "maine": "ME", "maryland": "MD",
  "massachusetts": "MA", "michigan": "MI", "minnesota": "MN", "mississippi": "MS", "missouri": "MO",
  "montana": "MT", "nebraska": "NE", "nevada": "NV", "new hampshire": "NH", "new jersey": "NJ",
  "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", "ohio": "OH",
  "oklahoma": "OK", "oregon": "OR", "pennsylvania": "PA", "rhode island": "RI", "south carolina": "SC",
  "south dakota": "SD", "tennessee": "TN", "texas": "TX", "utah": "UT", "vermont": "VT",
  "virginia": "VA", "washington": "WA", "west virginia": "WV", "wisconsin": "WI", "wyoming": "WY",
};
const ADJACENT_STATES: Record<string, string[]> = {
  "FL": ["GA", "AL"], "GA": ["FL", "AL", "TN", "NC", "SC"], "AL": ["FL", "GA", "TN", "MS"],
  "NY": ["NJ", "CT", "MA", "VT", "PA"], "CA": ["OR", "NV", "AZ"], "TX": ["NM", "OK", "AR", "LA"],
  "PA": ["NY", "NJ", "DE", "MD", "WV", "OH"], "OH": ["PA", "WV", "KY", "IN", "MI"],
  "IL": ["WI", "IN", "KY", "MO", "IA"], "MI": ["OH", "IN", "WI"],
};

function normalizeStateToAbbr(area: string): string | null {
  const lower = area.toLowerCase().trim();
  if (lower.length === 2 && Object.values(US_STATE_ABBREVIATIONS).includes(lower.toUpperCase())) {
    return lower.toUpperCase();
  }
  for (const [name, abbr] of Object.entries(US_STATE_ABBREVIATIONS)) {
    if (lower.includes(name) || lower === abbr.toLowerCase()) return abbr;
  }
  return null;
}

async function generateMatchingProfile(nonprofit: any): Promise<any> {
  const profileContext = [
    nonprofit.mission ? `Mission: ${nonprofit.mission}` : "",
    nonprofit.programs?.length ? `Programs: ${(nonprofit.programs as any[]).map((p: any) => `${p.name}: ${p.description?.slice(0, 200)}`).join("; ")}` : "",
    nonprofit.grantMatchingTerms?.length ? `All keywords: ${(nonprofit.grantMatchingTerms as string[]).join(", ")}` : "",
    nonprofit.serviceArea?.length ? `Service area: ${nonprofit.serviceArea.join(", ")}` : "",
    (nonprofit as any).narrativeBlocks ? `Narrative context: ${JSON.stringify((nonprofit as any).narrativeBlocks).slice(0, 3000)}` : "",
  ].filter(Boolean).join("\n\n");

  const response = await anthropic.messages.create({
    model: "claude-sonnet-4-5",
    max_tokens: 4096,
    messages: [{
      role: "user",
      content: `You are an expert at analyzing nonprofit organizations and creating precise grant-matching profiles. Analyze this nonprofit and create a STRUCTURED MATCHING PROFILE that will be used to match them with relevant grants and REJECT irrelevant ones.

NONPROFIT PROFILE:
${profileContext}

Create a matching profile with these fields:

1. **coreMission** - A 1-2 sentence distillation of what this organization ACTUALLY does (their core purpose, not aspirational language). Be specific.

2. **specificityLevel** - How niche or broad is this organization?
   - "niche": Very specific focus (e.g., "boating safety education in Florida", "guide dog training", "coral reef restoration"). These orgs should ONLY match grants directly related to their narrow focus.
   - "moderate": Focused but with some breadth (e.g., "youth development through sports", "environmental education for K-12"). Can match grants in their field and adjacent areas.
   - "broad": Wide mission (e.g., "community development", "public health", "education"). Can match many types of grants.

3. **primaryKeywords** - The 5-15 MOST ESSENTIAL terms that define what this org does. These are the terms that MUST appear in a grant for it to be relevant. For a boating safety org, these would be things like "boating safety", "watercraft", "boater education", "water safety", "marine safety", "recreational boating". A grant without ANY of these primary terms is almost certainly irrelevant.

4. **secondaryKeywords** - 10-20 terms that are RELATED to their work but not core. These indicate a grant MIGHT be relevant. For a boating safety org: "youth education", "safety training", "accident prevention", "outdoor recreation", "environmental stewardship", "conservation education".

5. **tertiaryKeywords** - 10-25 broader terms that could indicate tangential relevance. For a boating safety org: "public safety", "community education", "legislative advocacy", "youth programs", "nonprofit capacity building".

6. **excludedKeywords** - Terms that when found in a grant title/description should DEFINITELY exclude it. Be VERY aggressive here — include 30-50+ terms. Think about EVERY sector/field this org does NOT work in. Examples for a boating safety org: "commercial fishing", "fisheries management", "embassy", "diplomatic", "tribal sovereignty", "mining", "agriculture", "aviation", "aerospace", "defense", "military", "healthcare", "medical", "pharmaceutical", "cybersecurity", "artificial intelligence", "machine learning", "fire science", "law enforcement equipment", "workforce development", "economic development", "small business", "entrepreneurship", "technology transfer", "commercialization", "university research", "academic research", "sbir", "sttr", "energy research", "nuclear", "semiconductor", "quantum computing", "clinical trial", "food safety", "animal husbandry", "livestock".

7. **notOurFocus** - Broader descriptions of what this org does NOT do, used for semantic filtering. Examples: "We do not work in commercial fishing, aquaculture, or fisheries management", "We are not involved in international diplomacy or embassy operations", "We do not provide healthcare or medical services".

8. **populationServed** - Specific populations they serve: ["recreational boaters", "youth ages 8-18", "Florida residents"]

9. **sectorTags** - Industry/sector tags: ["marine recreation", "water safety", "outdoor education"]

10. **uniqueIdentifiers** - Specific names, legislation, programs unique to this org: ["Lucy's Law", "bLU CREW", "Jr. CREW Camp"]

11. **preferredGrantTypes** - Types of grants they should target: ["project", "program", "capacity building"]

12. **avoidGrantTypes** - Types they should avoid: ["capital construction", "medical research", "agricultural"]

CRITICAL RULES:
- Be BRUTALLY honest about specificity level. Most specialized nonprofits are "niche" or "moderate", not "broad".
- Primary keywords should be NARROW enough that they actually filter out irrelevant grants.
- Excluded keywords should catch common false positive grant matches. Think about what grants they might WRONGLY get matched to.
- notOurFocus should explain in natural language what they DON'T do, to help AI scoring avoid false positives.

Return ONLY valid JSON, no markdown.`
    }],
  });

  const text = response.content[0].type === "text" ? response.content[0].text : "";
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    const profile = JSON.parse(jsonMatch[0]);
    console.log(`Generated matching profile: specificity=${profile.specificityLevel}, primary=${profile.primaryKeywords?.length}, excluded=${profile.excludedKeywords?.length}`);
    return profile;
  }
  return null;
}

const RED_FLAG_PHRASES = [
  "sbir", "sttr", "phase i", "phase ii",
  "department of defense", "dod contract", "darpa", "navy research",
  "commercialization", "technology transfer", "tech transfer",
  "artificial intelligence research", "machine learning research", "ai research",
  "cybersecurity research", "cyber defense",
  "aviation safety research", "faa research", "aviation research",
  "fire science", "fire prevention research", "wildfire research",
  "academic research grant", "university research grant",
  "national science foundation research",
  "defense r&d", "defense research",
  "military contract", "military research",
  "nuclear research", "nuclear energy",
  "pharmaceutical", "clinical trial",
  "mining research", "mineral extraction",
  "space exploration", "aerospace research",
  "semiconductor", "quantum computing",
];

const BENEFICIARY_INCOMPATIBLES = [
  { grantPop: "researchers", nonprofitExcludes: ["youth", "families", "general public", "recreational boaters", "students"] },
  { grantPop: "universities", nonprofitExcludes: ["youth", "families", "community", "recreational boaters"] },
  { grantPop: "small businesses", nonprofitExcludes: ["individuals", "families", "youth", "students"] },
  { grantPop: "government entities", nonprofitExcludes: ["community", "individuals", "families"] },
  { grantPop: "military personnel", nonprofitExcludes: ["civilians", "youth", "families", "recreational boaters"] },
  { grantPop: "commercial entities", nonprofitExcludes: ["nonprofit sector", "community", "individuals"] },
  { grantPop: "law enforcement", nonprofitExcludes: ["youth", "families", "recreational boaters", "students"] },
  { grantPop: "tribal nations", nonprofitExcludes: ["recreational boaters", "students"] },
];

function checkBeneficiaryAlignment(
  grantText: string,
  nonprofitPopulation: string[]
): { aligned: boolean; reason: string } {
  if (!nonprofitPopulation || nonprofitPopulation.length === 0) return { aligned: true, reason: "" };
  const popLower = nonprofitPopulation.map(p => p.toLowerCase());

  for (const incomp of BENEFICIARY_INCOMPATIBLES) {
    if (grantText.includes(incomp.grantPop)) {
      const hasOverlap = incomp.nonprofitExcludes.some(exc =>
        popLower.some(p => p.includes(exc))
      );
      if (hasOverlap) {
        return {
          aligned: false,
          reason: `Grant targets "${incomp.grantPop}" — your org serves ${nonprofitPopulation.join(", ")}`
        };
      }
    }
  }
  return { aligned: true, reason: "" };
}

function applyHardFilters(
  grant: { title: string; description?: string | null; eligibility?: string | null; geographicScope?: string | null; statesEligible?: string[] | null; amountMin?: number | null; amountMax?: number | null },
  nonprofit: { serviceArea?: string[] | null; annualBudget?: number | null; excludeKeywords?: string[] | null; matchingProfile?: any }
): { pass: boolean; reason: string } {
  const mp = nonprofit.matchingProfile;
  const grantText = [grant.title, grant.description, grant.eligibility].filter(Boolean).join(" ").toLowerCase();

  for (const phrase of RED_FLAG_PHRASES) {
    if (grantText.includes(phrase)) {
      return { pass: false, reason: `Auto-rejected: contains red flag "${phrase}" (research/commercial/government-only grant)` };
    }
  }

  if (mp?.populationServed?.length) {
    const benCheck = checkBeneficiaryAlignment(grantText, mp.populationServed);
    if (!benCheck.aligned) {
      return { pass: false, reason: benCheck.reason };
    }
  }

  const allExclusions: string[] = [];
  if (nonprofit.excludeKeywords?.length) {
    allExclusions.push(...nonprofit.excludeKeywords.map((k: string) => k.toLowerCase()));
  }
  if (mp?.excludedKeywords?.length) {
    allExclusions.push(...mp.excludedKeywords.map((k: string) => k.toLowerCase()));
  }

  const uniqueExclusions = [...new Set(allExclusions)];
  if (uniqueExclusions.length > 0) {
    const matched = uniqueExclusions.filter((k: string) => {
      if (k.split(/\s+/).length >= 2) {
        return grantText.includes(k);
      }
      const regex = new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      return regex.test(grantText);
    });
    if (matched.length > 0) {
      return { pass: false, reason: `Contains excluded terms: ${matched.join(", ")}` };
    }
  }

  return { pass: true, reason: "" };
}

function matchTermInText(term: string, text: string): "exact" | "partial" | "none" {
  const termLower = term.toLowerCase();
  if (text.includes(termLower)) return "exact";
  const words = termLower.split(/\s+/).filter(w => isSubstantiveWord(w));
  if (words.length >= 2) {
    const allSubstantiveMatch = words.every(w => text.includes(w));
    if (allSubstantiveMatch) return "exact";
    const matchedWords = words.filter(w => text.includes(w));
    const matchedSpecific = matchedWords.filter(w => isSpecificWord(w));
    if (matchedSpecific.length >= 1) return "partial";
    if (words.length >= 3 && matchedWords.length >= Math.ceil(words.length * 0.6)) return "partial";
  }
  if (words.length === 1) {
    if (text.includes(words[0])) return "exact";
  }
  return "none";
}

function scoreKeywordMatch(
  grant: { title: string; description?: string | null; eligibility?: string | null; focusAreas?: string[] | null },
  nonprofit: { grantMatchingTerms?: string[] | null; programs?: any; mission?: string | null; matchingProfile?: any }
): { score: number; matchedKeywords: string[]; primaryMatches: string[]; hasPrimaryMatch: boolean } {
  const grantText = [grant.title, grant.description, grant.eligibility, ...(grant.focusAreas || [])].filter(Boolean).join(" ").toLowerCase();
  const grantTitle = (grant.title || "").toLowerCase();
  const matchedKeywords: string[] = [];
  const primaryMatches: string[] = [];
  let rawScore = 0;

  const mp = nonprofit.matchingProfile;

  if (mp?.primaryKeywords?.length) {
    for (const term of mp.primaryKeywords) {
      const match = matchTermInText(term, grantText);
      if (match === "exact") {
        rawScore += 5;
        primaryMatches.push(term);
        matchedKeywords.push(`[PRIMARY] ${term}`);
        if (grantTitle.includes(term.toLowerCase())) rawScore += 2;
      } else if (match === "partial") {
        rawScore += 2.5;
        primaryMatches.push(`${term} (partial)`);
        matchedKeywords.push(`[PRIMARY] ${term} (partial)`);
      }
    }

    for (const term of (mp.secondaryKeywords || [])) {
      const match = matchTermInText(term, grantText);
      if (match === "exact") {
        rawScore += 2.5;
        matchedKeywords.push(`[SECONDARY] ${term}`);
      } else if (match === "partial") {
        rawScore += 1;
        matchedKeywords.push(`[SECONDARY] ${term} (partial)`);
      }
    }

    for (const term of (mp.tertiaryKeywords || [])) {
      const match = matchTermInText(term, grantText);
      if (match === "exact") {
        rawScore += 1;
        matchedKeywords.push(`[TERTIARY] ${term}`);
      } else if (match === "partial") {
        rawScore += 0.5;
        matchedKeywords.push(`[TERTIARY] ${term} (partial)`);
      }
    }
  } else {
    const terms = nonprofit.grantMatchingTerms || [];
    for (const term of terms) {
      const match = matchTermInText(term, grantText);
      if (match === "exact") {
        rawScore += term.split(/\s+/).length >= 2 ? 3 : 1.5;
        matchedKeywords.push(term);
      } else if (match === "partial") {
        rawScore += 1;
        matchedKeywords.push(`${term} (partial)`);
      }
    }
  }

  if (nonprofit.programs && Array.isArray(nonprofit.programs)) {
    for (const prog of nonprofit.programs) {
      const progName = (prog.name || "").toLowerCase();
      if (progName.length > 3 && grantText.includes(progName)) {
        rawScore += 2;
        matchedKeywords.push(`Program: ${prog.name}`);
      }
    }
  }

  return {
    score: Math.min(20, Math.round(rawScore)),
    matchedKeywords: Array.from(new Set(matchedKeywords)),
    primaryMatches,
    hasPrimaryMatch: primaryMatches.length > 0,
  };
}

function scoreGeography(
  grant: { title: string; description?: string | null; eligibility?: string | null; geographicScope?: string | null; statesEligible?: string[] | null },
  nonprofit: { serviceArea?: string[] | null }
): { score: number; reason: string } {
  if (!nonprofit.serviceArea || nonprofit.serviceArea.length === 0) {
    return { score: 10, reason: "No service area defined; assuming compatible" };
  }

  const grantText = [grant.title, grant.description, grant.eligibility].filter(Boolean).join(" ").toLowerCase();
  const scope = (grant.geographicScope || "").toLowerCase();

  if (scope === "national" || grantText.includes("nationwide") || grantText.includes("all 50 states") || grantText.includes("national")) {
    return { score: 15, reason: "National grant - available everywhere" };
  }

  const nonprofitStates = nonprofit.serviceArea
    .map(a => normalizeStateToAbbr(a))
    .filter(Boolean) as string[];

  if (grant.statesEligible && grant.statesEligible.length > 0) {
    const grantStates = grant.statesEligible.map(s => s.toUpperCase());
    const exactMatch = nonprofitStates.some(s => grantStates.includes(s));
    if (exactMatch) return { score: 15, reason: "Exact state match" };
    const adjacent = nonprofitStates.some(s => {
      const adj = ADJACENT_STATES[s] || [];
      return grantStates.some(gs => adj.includes(gs));
    });
    if (adjacent) return { score: 8, reason: "Adjacent state" };
    return { score: 0, reason: "Geographic mismatch" };
  }

  const serviceAreasLower = nonprofit.serviceArea.map((a: string) => a.toLowerCase());
  const areaMatch = serviceAreasLower.some((area: string) => grantText.includes(area));
  if (areaMatch) return { score: 15, reason: "Service area mentioned in grant" };

  if (!grantText.match(/\b(state|county|city|region|local|statewide)\b/)) {
    return { score: 12, reason: "No geographic restrictions detected" };
  }

  return { score: 5, reason: "May have geographic restrictions" };
}

function scoreFundingFit(
  grant: { amountMin?: number | null; amountMax?: number | null },
  nonprofit: { preferredGrantMin?: number | null; preferredGrantMax?: number | null; annualBudget?: number | null }
): { score: number; reason: string } {
  const gMin = grant.amountMin || 0;
  const gMax = grant.amountMax || gMin;

  if (gMax === 0 && gMin === 0) {
    return { score: 8, reason: "Grant amount not specified" };
  }

  const grantAvg = (gMin + gMax) / 2;
  const prefMin = nonprofit.preferredGrantMin || 0;
  const prefMax = nonprofit.preferredGrantMax || (nonprofit.annualBudget ? nonprofit.annualBudget * 0.5 : Infinity);

  if (prefMin === 0 && prefMax === Infinity) {
    return { score: 10, reason: "No funding preferences set" };
  }

  if (grantAvg >= prefMin && grantAvg <= prefMax) {
    return { score: 15, reason: `$${grantAvg.toLocaleString()} fits your preferred range` };
  }
  if (grantAvg < prefMin * 0.5) {
    return { score: 5, reason: `Grant amount ($${grantAvg.toLocaleString()}) is below your preferred range` };
  }
  if (grantAvg > prefMax * 2) {
    return { score: 5, reason: `Grant amount ($${grantAvg.toLocaleString()}) exceeds your preferred range` };
  }
  return { score: 10, reason: `Grant amount ($${grantAvg.toLocaleString()}) is close to your preferred range` };
}

function scoreSuccessProbability(
  grant: { amountMax?: number | null; funderType?: string | null; source?: string | null; eligibility?: string | null },
  _nonprofit: any
): { score: number; reason: string } {
  let score = 7;
  const reasons: string[] = [];

  const funderType = (grant.funderType || "").toLowerCase();
  if (funderType.includes("community") || funderType.includes("local")) {
    score += 2;
    reasons.push("local/community funder (less competitive)");
  } else if (funderType.includes("government") || funderType.includes("federal")) {
    score -= 2;
    reasons.push("federal grant (highly competitive)");
  } else if (funderType.includes("corporate") || funderType.includes("private")) {
    score += 1;
    reasons.push("private/corporate funder");
  }

  if (grant.amountMax && grant.amountMax > 500000) {
    score -= 2;
    reasons.push("large grant (more competitive)");
  } else if (grant.amountMax && grant.amountMax <= 25000) {
    score += 1;
    reasons.push("smaller grant (less competitive)");
  }

  return {
    score: Math.max(0, Math.min(10, score)),
    reason: reasons.length > 0 ? reasons.join("; ") : "Standard competition level"
  };
}

async function scoreMissionAlignment(
  grant: { id?: number; title: string; description?: string | null; funder?: string | null; focusAreas?: string[] | null },
  nonprofit: any
): Promise<{ score: number; reason: string }> {
  const descLen = (grant.description || "").length;
  if (descLen < 20) {
    return { score: 15, reason: "Insufficient grant description for detailed mission analysis" };
  }

  const mp = nonprofit.matchingProfile;
  const profileSummary = [
    mp?.coreMission ? `Core mission: ${mp.coreMission}` : (nonprofit.mission ? `Mission: ${nonprofit.mission}` : ""),
    mp?.specificityLevel ? `Organization specificity: ${mp.specificityLevel} (${mp.specificityLevel === "niche" ? "very specialized focus - be strict about relevance" : mp.specificityLevel === "moderate" ? "focused with some breadth" : "broad mission"})` : "",
    nonprofit.programs?.length ? `Programs: ${(nonprofit.programs as any[]).map((p: any) => `${p.name}: ${p.description?.slice(0, 150)}`).join("; ")}` : "",
    nonprofit.serviceArea?.length ? `Service area: ${nonprofit.serviceArea.join(", ")}` : "",
    mp?.primaryKeywords?.length ? `Primary focus keywords (MUST relate to these): ${mp.primaryKeywords.join(", ")}` : (nonprofit.grantMatchingTerms?.length ? `Focus areas: ${(nonprofit.grantMatchingTerms as string[]).slice(0, 25).join(", ")}` : ""),
    mp?.populationServed?.length ? `Population served: ${mp.populationServed.join(", ")}` : "",
    mp?.notOurFocus?.length ? `NOT THEIR FOCUS (should lower score if grant is about these): ${mp.notOurFocus.join("; ")}` : "",
  ].filter(Boolean).join("\n");

  try {
    const response = await anthropic.messages.create({
      model: "claude-sonnet-4-5",
      max_tokens: 512,
      messages: [{
        role: "user",
        content: `You are a VERY STRICT grant matching expert. Your job is to REJECT bad matches, not force connections.

NONPROFIT:
${profileSummary}

GRANT:
Title: ${grant.title}
${grant.funder ? `Funder: ${grant.funder}` : ""}
Description: ${(grant.description || "").slice(0, 1000)}
${grant.focusAreas?.length ? `Focus Areas: ${grant.focusAreas.join(", ")}` : ""}

STRICT SCORING (0-40):
- 35-40: PERFECT — Grant explicitly funds this org's exact type of work
- 25-34: EXCELLENT — Very strong direct alignment with their specific mission
- 15-24: DECENT — Clear alignment, compatible mission and population
- 8-14: WEAK — Some tangential overlap but fundamentally different primary focus
- 0-7: IRRELEVANT — Completely different sector, population, or work type

AUTO-SCORE 0-7 IF ANY OF THESE ARE TRUE:
- Grant is for research/universities and nonprofit does direct community services
- Grant is for businesses/commercialization and nonprofit serves individuals/families
- Grant is for government entities only
- Grant focus is in a completely different sector (aviation ≠ boating, fire science ≠ water safety, AI ≠ education, healthcare ≠ boating, defense ≠ community)
- Target populations don't overlap (researchers ≠ youth/families, military ≠ recreational boaters)
- Grant is an SBIR/STTR or R&D program (these are for businesses, not nonprofits)
- Grant requires commercial products, patents, or technology development

BE RUTHLESS. If there's no DIRECT, CONCRETE connection to their specific work, score 0-10.
Do NOT try to find creative similarities. "Public safety" does not equal "boating safety." "Water" does not equal "boating." "Education" alone does not match unless it's the SAME subject.

A score of 15+ means you could explain to the nonprofit director exactly HOW this grant would fund their SPECIFIC programs. If you can't do that, score under 15.

Return ONLY JSON: {"score": NUMBER, "reason": "1-2 sentence explanation"}`
      }],
    });

    const text = response.content[0].type === "text" ? response.content[0].text : "";
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      return {
        score: Math.max(0, Math.min(40, Math.round(parsed.score || 0))),
        reason: parsed.reason || "Mission alignment scored by AI"
      };
    }
  } catch (err: any) {
    console.error(`Mission alignment scoring error: ${err.message}`);
  }
  return { score: 15, reason: "Could not analyze mission alignment" };
}

async function calculateMultiFactorScore(
  grant: { id?: number; title: string; description?: string | null; eligibility?: string | null; focusAreas?: string[] | null; amountMin?: number | null; amountMax?: number | null; funder?: string | null; funderType?: string | null; source?: string | null; geographicScope?: string | null; statesEligible?: string[] | null },
  nonprofit: any,
  skipAI: boolean = false
): Promise<{
  score: number;
  category: string;
  rationale: string;
  breakdown: {
    mission: number; missionReason: string;
    keywords: number; matchedKeywords: string[];
    geography: number; geoReason: string;
    fundingFit: number; fundingReason: string;
    successProbability: number; probabilityReason: string;
    primaryGated?: boolean;
    specificityLevel?: string;
  };
}> {
  const hardFilter = applyHardFilters(grant, nonprofit);
  if (!hardFilter.pass) {
    return {
      score: 0,
      category: "filtered",
      rationale: hardFilter.reason,
      breakdown: {
        mission: 0, missionReason: "Filtered out",
        keywords: 0, matchedKeywords: [],
        geography: 0, geoReason: "Filtered out",
        fundingFit: 0, fundingReason: "Filtered out",
        successProbability: 0, probabilityReason: hardFilter.reason,
      },
    };
  }

  const keywordResult = scoreKeywordMatch(grant, nonprofit);
  const geoResult = scoreGeography(grant, nonprofit);
  const fundingResult = scoreFundingFit(grant, nonprofit);
  const probResult = scoreSuccessProbability(grant, nonprofit);

  const mp = nonprofit.matchingProfile;
  const specificityLevel = mp?.specificityLevel || "broad";
  const hasPrimaryMatch = keywordResult.hasPrimaryMatch;
  const hasPrimaryKeywords = mp?.primaryKeywords?.length > 0;

  let missionResult: { score: number; reason: string };
  if (skipAI) {
    const primaryMatchCount = keywordResult.primaryMatches.length;
    const hasPrimary = primaryMatchCount > 0;
    const quickScore = hasPrimary
      ? Math.min(40, 15 + Math.round(keywordResult.score * 1.5))
      : Math.min(30, Math.round(keywordResult.score * 1.2));
    missionResult = { score: quickScore, reason: `Estimated from keyword overlap (${keywordResult.matchedKeywords.length} matches, ${primaryMatchCount} primary)` };
  } else {
    missionResult = await scoreMissionAlignment(grant, nonprofit);
  }

  let totalScore = missionResult.score + keywordResult.score + geoResult.score + fundingResult.score + probResult.score;
  let primaryGated = false;

  if (hasPrimaryKeywords && !hasPrimaryMatch) {
    const hasAnyKeywordMatch = keywordResult.matchedKeywords.length > 0;
    if (specificityLevel === "niche") {
      if (hasAnyKeywordMatch) {
        totalScore = Math.min(totalScore, 45);
      } else {
        totalScore = Math.min(totalScore, 20);
      }
      primaryGated = true;
    } else if (specificityLevel === "moderate") {
      if (hasAnyKeywordMatch) {
        totalScore = Math.min(totalScore, 55);
      } else {
        totalScore = Math.min(totalScore, 30);
      }
      primaryGated = true;
    }
  }

  if (missionResult.score < 5 && keywordResult.score < 3) {
    totalScore = Math.min(totalScore, 20);
  }

  const clampedScore = Math.max(0, Math.min(100, totalScore));

  let category: string;
  if (clampedScore >= 85) category = "perfect";
  else if (clampedScore >= 70) category = "strong";
  else if (clampedScore >= 50) category = "worth";
  else category = "longshot";

  const rationaleItems: string[] = [];

  if (primaryGated) {
    rationaleItems.push(`No primary keyword match found — score capped for ${specificityLevel} organization`);
  }

  if (missionResult.score >= 25) rationaleItems.push(`Strong mission alignment (${missionResult.score}/40)`);
  else if (missionResult.score >= 15) rationaleItems.push(`Moderate mission alignment (${missionResult.score}/40)`);
  else rationaleItems.push(`Weak mission alignment (${missionResult.score}/40)`);

  if (keywordResult.matchedKeywords.length > 0) {
    const primaryCount = keywordResult.matchedKeywords.filter(k => k.startsWith("[PRIMARY]")).length;
    const secondaryCount = keywordResult.matchedKeywords.filter(k => k.startsWith("[SECONDARY]")).length;
    const tertiaryCount = keywordResult.matchedKeywords.filter(k => k.startsWith("[TERTIARY]")).length;
    const parts: string[] = [];
    if (primaryCount > 0) parts.push(`${primaryCount} primary`);
    if (secondaryCount > 0) parts.push(`${secondaryCount} secondary`);
    if (tertiaryCount > 0) parts.push(`${tertiaryCount} tertiary`);
    if (parts.length > 0) {
      rationaleItems.push(`Keyword matches: ${parts.join(", ")} (${keywordResult.score}/20)`);
    } else {
      rationaleItems.push(`${keywordResult.matchedKeywords.length} keyword matches (${keywordResult.score}/20)`);
    }
  }
  rationaleItems.push(`${geoResult.reason} (${geoResult.score}/15)`);
  rationaleItems.push(`${fundingResult.reason} (${fundingResult.score}/15)`);
  if (probResult.reason !== "Standard competition level") {
    rationaleItems.push(`${probResult.reason} (${probResult.score}/10)`);
  }

  return {
    score: clampedScore,
    category,
    rationale: rationaleItems.join(". ") + ".",
    breakdown: {
      mission: missionResult.score,
      missionReason: missionResult.reason,
      keywords: keywordResult.score,
      matchedKeywords: keywordResult.matchedKeywords,
      geography: geoResult.score,
      geoReason: geoResult.reason,
      fundingFit: fundingResult.score,
      fundingReason: fundingResult.reason,
      successProbability: probResult.score,
      probabilityReason: probResult.reason,
      primaryGated,
      specificityLevel,
    },
  };
}

async function batchScoreGrantsWithAI(
  grantsToScore: Array<{ id: number; title: string; description?: string | null; funder?: string | null; focusAreas?: string[] | null; amountMin?: number | null; amountMax?: number | null; funderType?: string | null; source?: string | null; eligibility?: string | null; geographicScope?: string | null; statesEligible?: string[] | null }>,
  nonprofit: any
): Promise<Map<number, { score: number; category: string; rationale: string; breakdown: any }>> {
  const results = new Map<number, { score: number; category: string; rationale: string; breakdown: any }>();
  if (grantsToScore.length === 0) return results;

  const concurrency = 5;
  for (let i = 0; i < grantsToScore.length; i += concurrency) {
    const batch = grantsToScore.slice(i, i + concurrency);
    const promises = batch.map(async (grant) => {
      const result = await calculateMultiFactorScore(grant, nonprofit, false);
      return { id: grant.id, result };
    });
    const batchResults = await Promise.all(promises);
    for (const { id, result } of batchResults) {
      results.set(id, result);
    }
  }

  return results;
}

function sanitizeNumber(val: any): number | null {
  if (val == null) return null;
  if (typeof val === "number" && !isNaN(val) && val > 0) return val;
  if (typeof val === "string") {
    const cleaned = val.replace(/[,$\s]/g, "").trim();
    if (!cleaned || cleaned.toLowerCase() === "none" || cleaned.toLowerCase() === "n/a") return null;
    const num = Number(cleaned);
    if (!isNaN(num) && num > 0) return num;
  }
  return null;
}

async function fetchGrantDetail(opportunityId: string): Promise<GrantsGovOpportunityDetail | null> {
  try {
    const res = await fetch(GRANTS_GOV_DETAIL_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ opportunityId }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const opp = json?.data?.opportunityDetails || json?.data?.opportunity || json?.data;
    if (!opp) return null;

    const synopsis = opp.synopsis || {};
    const forecast = opp.forecast || {};

    return {
      id: opportunityId,
      title: opp.opportunityTitle || opp.title || "",
      number: opp.opportunityNumber || opp.number || "",
      agencyCode: opp.agencyCode || "",
      agencyName: opp.agencyName || opp.owningAgencyName || "",
      openDate: synopsis.postDate || opp.openDate || "",
      closeDate: synopsis.responseDate || synopsis.closeDate || opp.closeDate || forecast.estimatedPostDate || "",
      description: synopsis.synopsisDesc || opp.description || "",
      eligibility: synopsis.applicantEligibilityDesc || synopsis.applicantTypes?.map((t: any) => ELIGIBILITY_MAP[t] || t).join(", ") || "",
      awardCeiling: sanitizeNumber(synopsis.awardCeiling) ?? undefined,
      awardFloor: sanitizeNumber(synopsis.awardFloor) ?? undefined,
      estimatedFunding: sanitizeNumber(synopsis.estimatedFunding) ?? undefined,
      expectedAwards: sanitizeNumber(synopsis.expectedNumberAwards) ?? undefined,
      fundingCategories: synopsis.fundingActivityCategories || opp.fundingCategories || [],
      costSharing: synopsis.costSharing ?? false,
      status: opp.oppStatus || opp.opportunityStatus || "",
    };
  } catch (err: any) {
    console.error(`Grants.gov detail fetch error for ${opportunityId}: ${err.message}`);
    return null;
  }
}

function isSubstantiveWord(word: string): boolean {
  return word.length > 3 && !STOPWORDS.has(word.toLowerCase());
}

const GENERIC_GRANT_WORDS = new Set([
  "safety", "education", "program", "programs", "community", "training",
  "research", "development", "grant", "grants", "funding", "support",
  "service", "services", "health", "public", "national", "state",
  "prevention", "awareness", "outreach", "advocacy", "policy",
  "management", "project", "initiative", "planning", "capacity",
  "building", "conservation", "environmental", "youth", "family",
  "families", "children", "compliance", "enforcement", "protection",
  "reform", "engagement", "leadership", "summit", "formation"
]);

function isSpecificWord(word: string): boolean {
  return isSubstantiveWord(word) && !GENERIC_GRANT_WORDS.has(word.toLowerCase());
}

function parseGrantsGovDate(dateStr: string): Date | null {
  if (!dateStr) return null;
  const parts = dateStr.split("/");
  if (parts.length === 3) {
    return new Date(`${parts[2]}-${parts[0].padStart(2, "0")}-${parts[1].padStart(2, "0")}T23:59:59Z`);
  }
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? null : d;
}

async function searchWebForGrants(query: string, maxResults: number = 10): Promise<Array<{title: string; url: string; snippet: string}>> {
  try {
    const encodedQuery = encodeURIComponent(query);
    const searchUrl = `https://www.google.com/search?q=${encodedQuery}&num=${maxResults}`;
    const res = await fetch(searchUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const $ = cheerio.load(html);
    const results: Array<{title: string; url: string; snippet: string}> = [];
    $("div.g, div[data-sokoban-container]").each((_i, el) => {
      const linkEl = $(el).find("a").first();
      const href = linkEl.attr("href") || "";
      const title = $(el).find("h3").first().text().trim();
      const snippet = $(el).find(".VwiC3b, .st, span.aCOpRe").first().text().trim();
      if (href && title && href.startsWith("http") && !href.includes("google.com")) {
        results.push({ title, url: href, snippet });
      }
    });
    return results.slice(0, maxResults);
  } catch (err: any) {
    console.error(`Web search error: ${err.message}`);
    return [];
  }
}

async function scrapeGrantPage(url: string): Promise<{content: string; title: string} | null> {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml",
      },
      signal: AbortSignal.timeout(15000),
      redirect: "follow",
    });
    if (!res.ok) return null;
    const contentType = res.headers.get("content-type") || "";
    if (!contentType.includes("text/html")) return null;
    const html = await res.text();
    const $ = cheerio.load(html);
    $("script, style, nav, footer, header, iframe, noscript").remove();
    const title = $("title").text().trim() || $("h1").first().text().trim();
    const content = $("main, article, .content, #content, .entry-content, body")
      .first()
      .text()
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 5000);
    return { content, title };
  } catch (err: any) {
    return null;
  }
}

async function generatePrivateGrantQueries(nonprofit: any): Promise<string[]> {
  try {
    const profileSummary = [
      nonprofit.mission ? `Mission: ${nonprofit.mission}` : "",
      nonprofit.programs?.length ? `Programs: ${(nonprofit.programs as any[]).map((p: any) => p.name).join(", ")}` : "",
      nonprofit.grantMatchingTerms?.length ? `Key areas: ${(nonprofit.grantMatchingTerms as string[]).slice(0, 20).join(", ")}` : "",
      nonprofit.serviceArea?.length ? `Location: ${nonprofit.serviceArea.join(", ")}` : "",
    ].filter(Boolean).join("\n");

    const response = await anthropic.messages.create({
      model: "claude-sonnet-4-5",
      max_tokens: 1024,
      messages: [{
        role: "user",
        content: `You are a grant researcher. Generate 10-15 Google search queries to find PRIVATE, CORPORATE, and FOUNDATION grant opportunities for this nonprofit. Do NOT search for federal grants.

Focus on:
1. Corporate giving programs (Pepsi, Walmart, REI, Target, Home Depot, etc.)
2. Private foundations (community foundations, family foundations)
3. Industry-specific grant programs related to their work
4. CSR and corporate social responsibility grants
5. State-level foundation grants in their service area
6. National nonprofits that give grants to smaller orgs

Each query should include terms like "grant", "funding", "grant program", "giving program", "nonprofit grant" combined with their focus areas.

Nonprofit Profile:
${profileSummary}

Return ONLY a JSON array of search query strings. Example:
["REI cooperative action fund grant", "boating safety nonprofit grant 2025", "youth education corporate grant program Florida"]`
      }],
    });

    const text = response.content[0].type === "text" ? response.content[0].text : "";
    const jsonMatch = text.match(/\[[\s\S]*\]/);
    if (jsonMatch) {
      const queries = JSON.parse(jsonMatch[0]);
      return queries.filter((q: any) => typeof q === "string" && q.length > 3).slice(0, 15);
    }
    return [];
  } catch (err: any) {
    console.error(`Private grant query generation failed: ${err.message}`);
    return [];
  }
}

interface TargetedQuery {
  query: string;
  tier: "high" | "medium" | "low";
  source: "federal" | "web" | "both";
}

async function generateTargetedSearchQueries(nonprofit: any): Promise<TargetedQuery[]> {
  try {
    const mp = nonprofit.matchingProfile;
    const profileSummary = [
      mp?.coreMission ? `Core Mission: ${mp.coreMission}` : (nonprofit.mission ? `Mission: ${nonprofit.mission}` : ""),
      mp?.specificityLevel ? `Specificity: ${mp.specificityLevel}` : "",
      mp?.primaryKeywords?.length ? `Primary Keywords: ${mp.primaryKeywords.join(", ")}` : "",
      mp?.secondaryKeywords?.length ? `Secondary Keywords: ${mp.secondaryKeywords.join(", ")}` : "",
      mp?.populationServed?.length ? `Population Served: ${mp.populationServed.join(", ")}` : "",
      mp?.sectorTags?.length ? `Sector Tags: ${mp.sectorTags.join(", ")}` : "",
      mp?.excludedKeywords?.length ? `EXCLUDED Terms (do NOT search for these): ${mp.excludedKeywords.slice(0, 30).join(", ")}` : "",
      mp?.notOurFocus?.length ? `NOT Our Focus: ${mp.notOurFocus.join("; ")}` : "",
      nonprofit.programs?.length ? `Programs: ${(nonprofit.programs as any[]).map((p: any) => p.name).join(", ")}` : "",
      nonprofit.serviceArea?.length ? `Service Area/Location: ${nonprofit.serviceArea.join(", ")}` : "",
      nonprofit.annualBudget ? `Annual Budget: $${nonprofit.annualBudget.toLocaleString()}` : "",
    ].filter(Boolean).join("\n");

    const response = await anthropic.messages.create({
      model: "claude-sonnet-4-5",
      max_tokens: 2048,
      messages: [{
        role: "user",
        content: `You are an expert grant researcher. Generate targeted search queries for this nonprofit organized into 4 tiers. Use their matching profile to craft extremely precise queries.

NONPROFIT PROFILE:
${profileSummary}

Generate queries in these tiers:

TIER 1 (HIGH priority) - 3-4 queries using PRIMARY keywords. These should be exact mission match queries that would find grants directly funding their core work. For federal queries, use 2-5 word phrases that match Grants.gov terminology. For web queries, include "grant" or "funding" plus their specific focus.

TIER 2 (MEDIUM priority) - 2-3 queries using SECONDARY keywords. Adjacent/related area queries that could find grants in overlapping fields.

TIER 3 (LOW priority) - 1-2 queries. Broader filtered queries. These can cast a wider net but should include NOT clauses or exclusion terms to avoid irrelevant results. Use broader category terms combined with their specific niche.

TIER 4 (MEDIUM priority) - 1-2 queries. Location-specific funder queries. Search for foundations, community foundations, or corporate giving programs in their geographic area that might fund their type of work.

For each query, specify:
- "source": "federal" (search Grants.gov API only), "web" (Google search only), or "both"
  - Use "federal" for queries about government/federal programs
  - Use "web" for queries about foundations, corporate giving, private funders
  - Use "both" for broad topic queries that could match either

Return ONLY a JSON array:
[{"query": "boating safety education grant", "tier": "high", "source": "both"}, ...]`
      }],
    });

    const text = response.content[0].type === "text" ? response.content[0].text : "";
    const jsonMatch = text.match(/\[[\s\S]*\]/);
    if (jsonMatch) {
      const queries = JSON.parse(jsonMatch[0]);
      if (Array.isArray(queries) && queries.length > 0) {
        console.log(`Generated ${queries.length} targeted search queries across tiers`);
        return queries
          .filter((q: any) => q.query && q.tier && q.source)
          .map((q: any) => ({
            query: q.query,
            tier: (["high", "medium", "low"].includes(q.tier) ? q.tier : "medium") as "high" | "medium" | "low",
            source: (["federal", "web", "both"].includes(q.source) ? q.source : "both") as "federal" | "web" | "both",
          }));
      }
    }
    console.error("Failed to parse targeted search queries from Claude");
    return [];
  } catch (err: any) {
    console.error(`Targeted search query generation failed: ${err.message}`);
    return [];
  }
}

interface RelevantSource {
  name: string;
  searchQuery: string;
  url?: string;
  category: "foundation" | "corporate" | "government" | "community";
}

function filterSourcesByProfile(sources: any[], nonprofit: any): any[] {
  const mp = nonprofit.matchingProfile;
  const serviceArea = (nonprofit.serviceArea || []).map((s: string) => s.toLowerCase());
  const state = (nonprofit.state || "").toLowerCase();
  const primaryKw = (mp?.primaryKeywords || []).map((k: string) => k.toLowerCase());
  const secondaryKw = (mp?.secondaryKeywords || []).map((k: string) => k.toLowerCase());
  const sectorTags = (mp?.sectorTags || []).map((t: string) => t.toLowerCase());
  const allTerms = [...primaryKw, ...secondaryKw, ...sectorTags];

  const isFlorida = state === "fl" || state === "florida" || serviceArea.some((s: string) => s.includes("florida"));

  const OUTDOOR_MARINE_KEYWORDS = ["boating", "marine", "water", "ocean", "boat", "fishing", "outdoor", "recreation", "conservation", "wildlife", "nature", "environment", "sea"];
  const YOUTH_KEYWORDS = ["youth", "children", "kids", "education", "student", "school", "camp", "mentor"];
  const SAFETY_KEYWORDS = ["safety", "prevention", "accident", "drowning", "life jacket"];

  const hasOutdoorFocus = allTerms.some(t => OUTDOOR_MARINE_KEYWORDS.some(k => t.includes(k)));
  const hasYouthFocus = allTerms.some(t => YOUTH_KEYWORDS.some(k => t.includes(k)));
  const hasSafetyFocus = allTerms.some(t => SAFETY_KEYWORDS.some(k => t.includes(k)));

  const scored: Array<{ source: any; relevance: number }> = [];

  for (const src of sources) {
    if (!src.enabled) continue;
    let relevance = 0;
    const nameLower = src.name.toLowerCase();
    const urlLower = (src.url || "").toLowerCase();
    const catLower = (src.category || "").toLowerCase();

    if (catLower === "community") {
      if (isFlorida && (nameLower.includes("florida") || nameLower.includes("miami") || nameLower.includes("tampa") || nameLower.includes("broward") || nameLower.includes("palm beach") || nameLower.includes("jacksonville") || nameLower.includes("sarasota") || nameLower.includes("pinellas") || nameLower.includes("collier") || nameLower.includes("brevard") || nameLower.includes("manatee") || nameLower.includes("gulf coast") || nameLower.includes("indian river") || nameLower.includes("southwest florida") || nameLower.includes("south florida") || nameLower.includes("central florida") || nameLower.includes("north florida") || nameLower.includes("quantum") || nameLower.includes("patterson"))) {
        relevance = 10;
      } else {
        relevance = 1;
      }
    }

    if (catLower === "government") {
      if (isFlorida && (nameLower.includes("florida") || urlLower.includes("florida") || urlLower.includes("myfwc") || urlLower.includes("floridadep"))) {
        relevance = 9;
      } else if (nameLower.includes("epa") || nameLower.includes("noaa") || nameLower.includes("fema") || nameLower.includes("americorps")) {
        relevance = 7;
      } else {
        relevance = 4;
      }
    }

    if (catLower === "corporate") {
      if (hasOutdoorFocus && (nameLower.includes("marine") || nameLower.includes("boat") || nameLower.includes("west marine") || nameLower.includes("brunswick") || nameLower.includes("yamaha") || nameLower.includes("mercury") || nameLower.includes("nmma") || nameLower.includes("sea") || nameLower.includes("surfrider") || nameLower.includes("oneill") || nameLower.includes("rei") || nameLower.includes("patagonia") || nameLower.includes("bass pro") || nameLower.includes("orvis") || nameLower.includes("outdoor") || nameLower.includes("north face") || nameLower.includes("columbia") || nameLower.includes("dick") || nameLower.includes("l.l.bean"))) {
        relevance = 10;
      } else if (hasYouthFocus && (nameLower.includes("target") || nameLower.includes("walmart") || nameLower.includes("disney") || nameLower.includes("nike") || nameLower.includes("state farm"))) {
        relevance = 6;
      } else if (hasSafetyFocus && (nameLower.includes("state farm") || nameLower.includes("allstate") || nameLower.includes("nationwide"))) {
        relevance = 7;
      } else {
        relevance = 3;
      }
    }

    if (catLower === "foundation") {
      if (hasOutdoorFocus && (nameLower.includes("fish") || nameLower.includes("wildlife") || nameLower.includes("ocean") || nameLower.includes("nature") || nameLower.includes("conservation") || nameLower.includes("marine") || nameLower.includes("geographic") || nameLower.includes("moore") || nameLower.includes("packard") || nameLower.includes("wilburforce") || nameLower.includes("bullitt") || nameLower.includes("marisla") || nameLower.includes("turner"))) {
        relevance = 10;
      } else if (hasYouthFocus && (nameLower.includes("casey") || nameLower.includes("kellogg") || nameLower.includes("safe kids") || nameLower.includes("dell") || nameLower.includes("robertso"))) {
        relevance = 7;
      } else if (hasSafetyFocus && (nameLower.includes("cdc") || nameLower.includes("safety") || nameLower.includes("safe kids"))) {
        relevance = 8;
      } else if (isFlorida && (nameLower.includes("dupont") || nameLower.includes("duke"))) {
        relevance = 6;
      } else {
        relevance = 3;
      }
    }

    if (catLower === "aggregator") {
      relevance = 5;
    }

    for (const term of allTerms) {
      if (nameLower.includes(term) || urlLower.includes(term)) {
        relevance += 3;
        break;
      }
    }

    scored.push({ source: src, relevance });
  }

  scored.sort((a, b) => b.relevance - a.relevance);
  const maxSources = 60;
  return scored.slice(0, maxSources).filter(s => s.relevance > 0).map(s => s.source);
}

async function generateRelevantSources(nonprofit: any): Promise<RelevantSource[]> {
  try {
    const mp = nonprofit.matchingProfile;
    const profileSummary = [
      mp?.coreMission ? `Core Mission: ${mp.coreMission}` : (nonprofit.mission ? `Mission: ${nonprofit.mission}` : ""),
      mp?.sectorTags?.length ? `Sector: ${mp.sectorTags.join(", ")}` : "",
      mp?.primaryKeywords?.length ? `Focus Areas: ${mp.primaryKeywords.join(", ")}` : "",
      mp?.populationServed?.length ? `Population: ${mp.populationServed.join(", ")}` : "",
      nonprofit.serviceArea?.length ? `Geography: ${nonprofit.serviceArea.join(", ")}` : "",
      nonprofit.annualBudget ? `Budget: $${nonprofit.annualBudget.toLocaleString()}` : "",
    ].filter(Boolean).join("\n");

    const response = await anthropic.messages.create({
      model: "claude-sonnet-4-5",
      max_tokens: 4096,
      messages: [{
        role: "user",
        content: `Given this nonprofit's mission, sector, and geography, what are the most relevant foundations, corporate giving programs, government agencies, and community foundations that would fund this type of work? Be SPECIFIC - name actual organizations that exist and are known to fund work in this area.

NONPROFIT PROFILE:
${profileSummary}

For each source, provide:
1. The exact name of the foundation/corporation/agency
2. A Google search query that would find their grant programs
3. The URL of their grants/giving page (if known, otherwise null)
4. Category: "foundation", "corporate", "government", or "community"

Generate 15-30 sources. Prioritize:
- Foundations known to fund their specific sector
- Corporate giving programs in related industries
- Government agencies (federal, state, local) with relevant programs
- Community foundations in their geographic area
- Industry-specific grant programs

Return ONLY a JSON array:
[{"name": "Example Foundation", "searchQuery": "Example Foundation grant program nonprofit", "url": "https://example.org/grants", "category": "foundation"}, ...]`
      }],
    });

    const text = response.content[0].type === "text" ? response.content[0].text : "";
    const jsonMatch = text.match(/\[[\s\S]*\]/);
    if (jsonMatch) {
      const sources = JSON.parse(jsonMatch[0]);
      if (Array.isArray(sources) && sources.length > 0) {
        console.log(`Generated ${sources.length} relevant grant sources`);
        return sources
          .filter((s: any) => s.name && s.searchQuery && s.category)
          .map((s: any) => ({
            name: s.name,
            searchQuery: s.searchQuery,
            url: s.url || undefined,
            category: (["foundation", "corporate", "government", "community"].includes(s.category) ? s.category : "foundation") as RelevantSource["category"],
          }))
          .slice(0, 30);
      }
    }
    console.error("Failed to parse relevant sources from Claude");
    return [];
  } catch (err: any) {
    console.error(`Relevant source generation failed: ${err.message}`);
    return [];
  }
}

const CURATED_GRANT_SOURCES = [
  { name: "Walmart Foundation", url: "walmart.org", category: "corporate", searchTerms: ["Walmart Foundation grant", "Walmart community grant program"] },
  { name: "Target Foundation", url: "target.com/corporate-responsibility", category: "corporate", searchTerms: ["Target Foundation grant program nonprofit"] },
  { name: "Google.org", url: "google.org", category: "corporate", searchTerms: ["Google.org grant nonprofit", "Google Impact Challenge grant"] },
  { name: "Microsoft Philanthropies", url: "microsoft.com/philanthropies", category: "corporate", searchTerms: ["Microsoft Philanthropies grant", "Microsoft nonprofit grant"] },
  { name: "Bank of America Foundation", url: "bankofamerica.com/foundation", category: "corporate", searchTerms: ["Bank of America charitable foundation grant"] },
  { name: "Wells Fargo Foundation", url: "wellsfargo.com/about/corporate-responsibility", category: "corporate", searchTerms: ["Wells Fargo Foundation community grant"] },
  { name: "Home Depot Foundation", url: "homedepotfoundation.org", category: "corporate", searchTerms: ["Home Depot Foundation grant nonprofit"] },
  { name: "PepsiCo Foundation", url: "pepsico.com/our-impact", category: "corporate", searchTerms: ["PepsiCo Foundation grant program", "Pepsi nonprofit grant"] },
  { name: "REI Co-op", url: "rei.com/stewardship", category: "corporate", searchTerms: ["REI cooperative action fund grant", "REI nonprofit grant outdoors"] },
  { name: "Patagonia Foundation", url: "patagonia.com/actionworks", category: "corporate", searchTerms: ["Patagonia environmental grants nonprofit"] },
  { name: "JPMorgan Chase Foundation", url: "jpmorganchase.com/impact", category: "corporate", searchTerms: ["JPMorgan Chase Foundation grant community"] },
  { name: "Coca-Cola Foundation", url: "coca-colacompany.com/social-impact", category: "corporate", searchTerms: ["Coca Cola Foundation grant nonprofit"] },
  { name: "Ford Foundation", url: "fordfoundation.org", category: "foundation", searchTerms: ["Ford Foundation grant program"] },
  { name: "Robert Wood Johnson Foundation", url: "rwjf.org", category: "foundation", searchTerms: ["Robert Wood Johnson Foundation grant"] },
  { name: "W.K. Kellogg Foundation", url: "wkkf.org", category: "foundation", searchTerms: ["Kellogg Foundation grant nonprofit"] },
  { name: "MacArthur Foundation", url: "macfound.org", category: "foundation", searchTerms: ["MacArthur Foundation grant program"] },
  { name: "Annie E. Casey Foundation", url: "aecf.org", category: "foundation", searchTerms: ["Annie E Casey Foundation grant youth"] },
  { name: "Rockefeller Foundation", url: "rockefellerfoundation.org", category: "foundation", searchTerms: ["Rockefeller Foundation grant opportunity"] },
  { name: "Bloomberg Philanthropies", url: "bloomberg.org", category: "foundation", searchTerms: ["Bloomberg Philanthropies grant"] },
  { name: "Kresge Foundation", url: "kresge.org", category: "foundation", searchTerms: ["Kresge Foundation grant nonprofit"] },
  { name: "Knight Foundation", url: "knightfoundation.org", category: "foundation", searchTerms: ["Knight Foundation grant community"] },
  { name: "GrantWatch", url: "grantwatch.com", category: "aggregator", searchTerms: [] },
  { name: "Instrumentl", url: "instrumentl.com", category: "aggregator", searchTerms: [] },
  { name: "Candid", url: "candid.org", category: "aggregator", searchTerms: [] },
  { name: "EPA Grants", url: "epa.gov/grants", category: "specialty_env", searchTerms: ["EPA environmental grant nonprofit"] },
  { name: "NOAA Grants", url: "noaa.gov/funding-opportunities", category: "specialty_env", searchTerms: ["NOAA grant ocean marine safety"] },
  { name: "NEA Grants", url: "arts.gov/grants", category: "specialty_arts", searchTerms: ["National Endowment for the Arts grant"] },
  { name: "US Coast Guard Grants", url: "uscg.mil", category: "specialty_safety", searchTerms: ["US Coast Guard boating safety grant", "Coast Guard nonprofit grant"] },
  { name: "BoatUS Foundation", url: "boatus.org", category: "specialty_safety", searchTerms: ["BoatUS Foundation grant boating safety"] },
  { name: "Sport Fish Restoration", url: "fws.gov/program/sport-fish-restoration", category: "specialty_safety", searchTerms: ["Sport Fish Restoration boating safety grant"] },
];

const FLORIDA_GRANT_SOURCES = [
  { searchTerms: ["Florida community foundation grant nonprofit"] },
  { searchTerms: ["Miami Foundation grant nonprofit"] },
  { searchTerms: ["Florida Fish Wildlife Conservation grant"] },
  { searchTerms: ["Florida Division of Cultural Affairs grant"] },
  { searchTerms: ["Florida state grant nonprofit 2025 2026"] },
  { searchTerms: ["Miami-Dade County grant nonprofit program"] },
  { searchTerms: ["South Florida community foundation grant"] },
];

async function extractGrantsFromSearchResults(
  searchResults: Array<{title: string; url: string; snippet: string}>,
  nonprofit: any
): Promise<Array<{title: string; funder: string; url: string; description: string; amountMin: string; amountMax: string; deadline: string; focusAreas: string[]; geographicScope: string; statesEligible: string[]; eligibility: string; funderType: string; grantType: string; applicationUrl: string}>> {
  const pagesToScrape = searchResults.filter(r => {
    const url = r.url.toLowerCase();
    return !url.includes("grants.gov") &&
      !url.includes("youtube.com") &&
      !url.includes("facebook.com") &&
      !url.includes("twitter.com") &&
      !url.includes("linkedin.com") &&
      !url.includes("wikipedia.org") &&
      !url.includes("reddit.com");
  }).slice(0, 20);

  const scrapedPages: Array<{url: string; title: string; content: string; searchTitle: string; searchSnippet: string}> = [];
  for (const result of pagesToScrape) {
    const page = await scrapeGrantPage(result.url);
    if (page && page.content.length > 100) {
      scrapedPages.push({
        url: result.url,
        title: page.title || result.title,
        content: page.content.slice(0, 3000),
        searchTitle: result.title,
        searchSnippet: result.snippet,
      });
    }
  }

  if (scrapedPages.length === 0) return [];

  const profileSummary = [
    nonprofit.mission ? `Mission: ${nonprofit.mission}` : "",
    nonprofit.programs?.length ? `Programs: ${(nonprofit.programs as any[]).map((p: any) => p.name).join(", ")}` : "",
    nonprofit.grantMatchingTerms?.length ? `Focus: ${(nonprofit.grantMatchingTerms as string[]).slice(0, 15).join(", ")}` : "",
    nonprofit.serviceArea?.length ? `Location: ${nonprofit.serviceArea.join(", ")}` : "",
  ].filter(Boolean).join("\n");

  try {
    const response = await anthropic.messages.create({
      model: "claude-sonnet-4-5",
      max_tokens: 4096,
      messages: [{
        role: "user",
        content: `You are a nonprofit grant expert. Extract REAL grant/funding opportunities from these web pages. Only include ACTUAL programs — NEVER invent or hallucinate grants.

NONPROFIT PROFILE:
${profileSummary}

WEB PAGES:
${scrapedPages.map((p, i) => `--- PAGE ${i + 1} ---\nURL: ${p.url}\nTitle: ${p.title}\nSearch: ${p.searchTitle} - ${p.searchSnippet}\nContent: ${p.content}`).join("\n\n")}

For each REAL grant opportunity, extract this STRUCTURED data:
{
  "title": "Grant program name",
  "funder": "Organization offering the grant",
  "url": "URL where it was found",
  "description": "What this grant funds (from the page, don't make up)",
  "amountMin": "Minimum amount or 'Not specified'",
  "amountMax": "Maximum amount or 'Not specified'",
  "deadline": "YYYY-MM-DD format or 'Not specified'",
  "focusAreas": ["education", "youth", "safety"],
  "geographicScope": "national" | "state" | "regional" | "local" | "unknown",
  "statesEligible": ["FL", "GA"] or [],
  "eligibility": "Requirements like '501c3, minimum 2 years' or 'Not specified'",
  "funderType": "foundation" | "corporate" | "government" | "community_foundation",
  "grantType": "operating" | "project" | "capital" | "capacity_building" | "unknown",
  "applicationUrl": "Direct link to apply or 'Not specified'"
}

RULES:
- Only extract grants that ACTUALLY exist on the scraped pages
- Do NOT invent grant programs — fabricating grants is dangerous
- Skip pages that are just articles about grants or tips
- Be strict: only real, active or upcoming grant/funding opportunities
- If information isn't on the page, use "Not specified" or empty array
- If no real grants found, return empty array []

Return ONLY a JSON array.`
      }],
    });

    const text = response.content[0].type === "text" ? response.content[0].text : "";
    const jsonMatch = text.match(/\[[\s\S]*\]/);
    if (jsonMatch) {
      const grants = JSON.parse(jsonMatch[0]);
      return grants.filter((g: any) => g.title && g.funder && g.url);
    }
    return [];
  } catch (err: any) {
    console.error(`Private grant extraction failed: ${err.message}`);
    return [];
  }
}

interface ResearchStrategy {
  search_queries: string[];
  red_flags: string[];
  expected_sources: string[];
}

async function generateResearchStrategy(nonprofit: any): Promise<ResearchStrategy> {
  try {
    const mp = nonprofit.matchingProfile;
    const profileSummary = [
      mp?.coreMission ? `Core Mission: ${mp.coreMission}` : (nonprofit.mission ? `Mission: ${nonprofit.mission}` : ""),
      mp?.specificityLevel ? `Specificity: ${mp.specificityLevel}` : "",
      mp?.primaryKeywords?.length ? `Primary Keywords: ${mp.primaryKeywords.join(", ")}` : "",
      mp?.secondaryKeywords?.length ? `Secondary Keywords: ${mp.secondaryKeywords.join(", ")}` : "",
      mp?.populationServed?.length ? `Population Served: ${mp.populationServed.join(", ")}` : "",
      mp?.sectorTags?.length ? `Sector Tags: ${mp.sectorTags.join(", ")}` : "",
      mp?.excludedKeywords?.length ? `EXCLUDED Terms: ${mp.excludedKeywords.slice(0, 30).join(", ")}` : "",
      mp?.notOurFocus?.length ? `NOT Our Focus: ${mp.notOurFocus.join("; ")}` : "",
      nonprofit.programs?.length ? `Programs: ${(nonprofit.programs as any[]).map((p: any) => p.name).join(", ")}` : "",
      nonprofit.serviceArea?.length ? `Service Area: ${nonprofit.serviceArea.join(", ")}` : "",
      nonprofit.state ? `State: ${nonprofit.state}` : "",
      nonprofit.annualBudget ? `Annual Budget: $${nonprofit.annualBudget.toLocaleString()}` : "",
    ].filter(Boolean).join("\n");

    const response = await anthropic.messages.create({
      model: "claude-sonnet-4-5",
      max_tokens: 4096,
      messages: [{
        role: "user",
        content: `You are an expert grant researcher. Analyze this nonprofit and create a comprehensive web search strategy to find grant opportunities they should pursue.

NONPROFIT PROFILE:
${profileSummary}

Generate a research strategy with:

1. "search_queries": 15-20 specific web search queries that will find relevant grant opportunities. Mix these types:
   - Geographic-specific: "[state] nonprofit grants [focus area]"
   - Industry-specific: "[industry] company foundation grants"
   - Program-specific: "[program type] funding opportunities nonprofit"
   - Named funder queries: "[specific foundation/company name] grant program"
   - Aggregator queries: "GrantWatch [focus area]", "Candid [sector] grants"
   
   BE SPECIFIC. Don't say "marine companies" - name actual companies like "Brunswick Corporation Foundation", "Yamaha Marine Group", "West Marine Foundation", "BoatUS Foundation".
   Don't say "youth foundations" - name actual foundations like "W.K. Kellogg Foundation", "Annie E. Casey Foundation".
   
   Include queries combining their specific niche with grant/funding terms. Each query should be 3-8 words and highly targeted.

2. "red_flags": 10-15 phrases that indicate IRRELEVANT results to skip:
   - "SBIR" or "STTR" (business grants)
   - "University only" or "academic institutions"
   - "For-profit" or "startup"
   - Add specific red flags for this nonprofit's sector

3. "expected_sources": 15-20 specific websites/URLs you expect to find grants on (corporate giving pages, foundation sites, government portals, community foundations, aggregators)

Return ONLY valid JSON:
{"search_queries": [...], "red_flags": [...], "expected_sources": [...]}`
      }],
    });

    const text = response.content[0].type === "text" ? response.content[0].text : "";
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const strategy = JSON.parse(jsonMatch[0]);
      return {
        search_queries: (strategy.search_queries || []).filter((q: string) => typeof q === "string" && q.length > 3).slice(0, 20),
        red_flags: (strategy.red_flags || []).filter((f: string) => typeof f === "string"),
        expected_sources: (strategy.expected_sources || []).filter((s: string) => typeof s === "string"),
      };
    }
    console.error("Failed to parse research strategy from Claude");
    return { search_queries: [], red_flags: [], expected_sources: [] };
  } catch (err: any) {
    console.error(`Research strategy generation failed: ${err.message}`);
    return { search_queries: [], red_flags: [], expected_sources: [] };
  }
}

interface AgentSearchResult {
  url: string;
  title: string;
  snippet: string;
  sourceQuery: string;
}

async function runAgentWebSearch(queries: string[], maxResultsPerQuery: number = 10): Promise<AgentSearchResult[]> {
  const allResults: AgentSearchResult[] = [];
  const seenUrls = new Set<string>();

  const SKIP_DOMAINS = ["youtube.com", "facebook.com", "twitter.com", "linkedin.com", "wikipedia.org", "reddit.com", "instagram.com", "tiktok.com", "pinterest.com"];

  for (const query of queries) {
    let foundFromQuery = 0;
    try {
      console.log(`  AI Search: "${query}"`);

      const response = await anthropic.messages.create({
        model: "claude-sonnet-4-5",
        max_tokens: 8192,
        tools: [{
          type: "web_search_20250305" as any,
          name: "web_search",
          max_uses: maxResultsPerQuery,
        }],
        messages: [{
          role: "user",
          content: `Search the web for: ${query}

Find grant opportunities, foundation giving pages, corporate grant programs, and government funding opportunities. Return the search results.`
        }],
      });

      for (const block of response.content) {
        if (block.type === "text" && block.text) {
          const urlMatches = block.text.match(/https?:\/\/[^\s\)\]\}"'<>]+/g);
          if (urlMatches) {
            for (const url of urlMatches) {
              const cleanUrl = url.replace(/[.,;:]+$/, "");
              const normalizedUrl = cleanUrl.split("?")[0].split("#")[0].toLowerCase();
              if (!seenUrls.has(normalizedUrl) && !SKIP_DOMAINS.some(d => normalizedUrl.includes(d))) {
                seenUrls.add(normalizedUrl);
                allResults.push({
                  url: cleanUrl,
                  title: "",
                  snippet: "",
                  sourceQuery: query,
                });
                foundFromQuery++;
              }
            }
          }
        }
        if ((block as any).type === "web_search_tool_result") {
          const searchResults = (block as any).content || [];
          for (const sr of searchResults) {
            if (sr.type === "web_search_result" && sr.url) {
              const normalizedUrl = sr.url.split("?")[0].split("#")[0].toLowerCase();
              if (!seenUrls.has(normalizedUrl) && !SKIP_DOMAINS.some(d => normalizedUrl.includes(d))) {
                seenUrls.add(normalizedUrl);
                allResults.push({
                  url: sr.url,
                  title: sr.title || "",
                  snippet: sr.snippet || sr.page_snippet || "",
                  sourceQuery: query,
                });
                foundFromQuery++;
              }
            }
          }
        }
      }

      if (foundFromQuery === 0) {
        console.log(`  AI search returned 0 results for "${query}", falling back to direct web search...`);
        const fallbackResults = await searchWebForGrants(query, 6);
        for (const r of fallbackResults) {
          const normalizedUrl = r.url.split("?")[0].split("#")[0].toLowerCase();
          if (!seenUrls.has(normalizedUrl)) {
            seenUrls.add(normalizedUrl);
            allResults.push({ ...r, sourceQuery: query });
          }
        }
      }

      await new Promise(resolve => setTimeout(resolve, 1500));

    } catch (err: any) {
      console.error(`  AI search failed for "${query}": ${err.message}`);
      const fallbackResults = await searchWebForGrants(query, 6);
      for (const r of fallbackResults) {
        const normalizedUrl = r.url.split("?")[0].split("#")[0].toLowerCase();
        if (!seenUrls.has(normalizedUrl)) {
          seenUrls.add(normalizedUrl);
          allResults.push({ ...r, sourceQuery: query });
        }
      }
    }
  }

  console.log(`  AI Agent found ${allResults.length} unique URLs across ${queries.length} searches`);
  return allResults;
}

async function runAgentWebSearchStreaming(
  queries: string[],
  maxResultsPerQuery: number = 10,
  onProgress?: (index: number, total: number, query: string) => void
): Promise<AgentSearchResult[]> {
  const allResults: AgentSearchResult[] = [];
  const seenUrls = new Set<string>();
  const SKIP_DOMAINS = ["youtube.com", "facebook.com", "twitter.com", "linkedin.com", "wikipedia.org", "reddit.com", "instagram.com", "tiktok.com", "pinterest.com"];

  for (let i = 0; i < queries.length; i++) {
    const query = queries[i];
    let foundFromQuery = 0;

    if (onProgress) onProgress(i, queries.length, query);

    try {
      console.log(`  AI Search [${i+1}/${queries.length}]: "${query}"`);
      const response = await anthropic.messages.create({
        model: "claude-sonnet-4-5",
        max_tokens: 8192,
        tools: [{
          type: "web_search_20250305" as any,
          name: "web_search",
          max_uses: maxResultsPerQuery,
        }],
        messages: [{
          role: "user",
          content: `Search the web for: ${query}\n\nFind grant opportunities, foundation giving pages, corporate grant programs, and government funding opportunities. Return the search results.`
        }],
      });

      for (const block of response.content) {
        if (block.type === "text" && block.text) {
          const urlMatches = block.text.match(/https?:\/\/[^\s\)\]\}"'<>]+/g);
          if (urlMatches) {
            for (const url of urlMatches) {
              const cleanUrl = url.replace(/[.,;:]+$/, "");
              const normalizedUrl = cleanUrl.split("?")[0].split("#")[0].toLowerCase();
              if (!seenUrls.has(normalizedUrl) && !SKIP_DOMAINS.some(d => normalizedUrl.includes(d))) {
                seenUrls.add(normalizedUrl);
                allResults.push({ url: cleanUrl, title: "", snippet: "", sourceQuery: query });
                foundFromQuery++;
              }
            }
          }
        }
        if ((block as any).type === "web_search_tool_result") {
          const searchResults = (block as any).content || [];
          for (const sr of searchResults) {
            if (sr.type === "web_search_result" && sr.url) {
              const normalizedUrl = sr.url.split("?")[0].split("#")[0].toLowerCase();
              if (!seenUrls.has(normalizedUrl) && !SKIP_DOMAINS.some(d => normalizedUrl.includes(d))) {
                seenUrls.add(normalizedUrl);
                allResults.push({ url: sr.url, title: sr.title || "", snippet: sr.snippet || sr.page_snippet || "", sourceQuery: query });
                foundFromQuery++;
              }
            }
          }
        }
      }

      if (foundFromQuery === 0) {
        const fallbackResults = await searchWebForGrants(query, 6);
        for (const r of fallbackResults) {
          const normalizedUrl = r.url.split("?")[0].split("#")[0].toLowerCase();
          if (!seenUrls.has(normalizedUrl)) {
            seenUrls.add(normalizedUrl);
            allResults.push({ ...r, sourceQuery: query });
          }
        }
      }

      await new Promise(resolve => setTimeout(resolve, 1500));
    } catch (err: any) {
      console.error(`  AI search failed for "${query}": ${err.message}`);
      const fallbackResults = await searchWebForGrants(query, 6);
      for (const r of fallbackResults) {
        const normalizedUrl = r.url.split("?")[0].split("#")[0].toLowerCase();
        if (!seenUrls.has(normalizedUrl)) {
          seenUrls.add(normalizedUrl);
          allResults.push({ ...r, sourceQuery: query });
        }
      }
    }
  }

  return allResults;
}

async function agentAnalyzePages(
  searchResults: AgentSearchResult[],
  nonprofit: any,
  redFlags: string[]
): Promise<Array<{title: string; funder: string; url: string; description: string; amountMin: string; amountMax: string; deadline: string; focusAreas: string[]; geographicScope: string; statesEligible: string[]; eligibility: string; funderType: string; grantType: string; applicationUrl: string}>> {
  const allGrants: Array<{title: string; funder: string; url: string; description: string; amountMin: string; amountMax: string; deadline: string; focusAreas: string[]; geographicScope: string; statesEligible: string[]; eligibility: string; funderType: string; grantType: string; applicationUrl: string}> = [];

  const pagesToAnalyze = searchResults.filter(r => {
    const url = r.url.toLowerCase();
    return !url.includes("grants.gov") &&
      !url.endsWith(".pdf") &&
      !url.endsWith(".doc") &&
      !url.endsWith(".docx");
  }).slice(0, 50);

  const profileSummary = [
    nonprofit.mission ? `Mission: ${nonprofit.mission}` : "",
    nonprofit.programs?.length ? `Programs: ${(nonprofit.programs as any[]).map((p: any) => p.name).join(", ")}` : "",
    nonprofit.grantMatchingTerms?.length ? `Focus: ${(nonprofit.grantMatchingTerms as string[]).slice(0, 20).join(", ")}` : "",
    nonprofit.serviceArea?.length ? `Location: ${nonprofit.serviceArea.join(", ")}` : "",
    nonprofit.state ? `State: ${nonprofit.state}` : "",
  ].filter(Boolean).join("\n");

  const redFlagsStr = redFlags.length > 0 ? redFlags.join(", ") : "SBIR, STTR, for-profit, startup, university-only";

  const batchSize = 5;
  for (let i = 0; i < pagesToAnalyze.length; i += batchSize) {
    const batch = pagesToAnalyze.slice(i, i + batchSize);
    console.log(`  Analyzing batch ${Math.floor(i / batchSize) + 1}/${Math.ceil(pagesToAnalyze.length / batchSize)} (${batch.length} pages)...`);

    const batchPromises = batch.map(async (result) => {
      try {
        const page = await scrapeGrantPage(result.url);
        if (!page || page.content.length < 100) return [];

        const pageContent = page.content.slice(0, 5000);

        const response = await anthropic.messages.create({
          model: "claude-sonnet-4-5",
          max_tokens: 4096,
          messages: [{
            role: "user",
            content: `Analyze this webpage to extract REAL grant/funding opportunities for nonprofits.

URL: ${result.url}
Page Title: ${page.title || result.title}
Search Context: "${result.sourceQuery}"
${result.snippet ? `Snippet: ${result.snippet}` : ""}

PAGE CONTENT:
${pageContent}

NONPROFIT SEEKING GRANTS:
${profileSummary}

RED FLAGS (Skip if page primarily contains these):
${redFlagsStr}

TASK:
1. Does this page describe actual, currently open grant opportunities for nonprofits?
2. If YES, extract ALL grant opportunities from the page
3. If NO (news articles, expired grants, tips, for-profit only), return empty array

For each REAL grant, return:
{
  "title": "Exact grant program name",
  "funder": "Organization offering the grant",
  "url": "${result.url}",
  "description": "What this grant funds (from the page content, never invent)",
  "amountMin": "Minimum $ amount or 'Not specified'",
  "amountMax": "Maximum $ amount or 'Not specified'",
  "deadline": "YYYY-MM-DD or 'Rolling' or 'Not specified'",
  "focusAreas": ["area1", "area2"],
  "geographicScope": "national|state|regional|local|unknown",
  "statesEligible": ["FL"] or [],
  "eligibility": "Requirements or 'Not specified'",
  "funderType": "foundation|corporate|government|community_foundation",
  "grantType": "operating|project|capital|capacity_building|unknown",
  "applicationUrl": "Direct link or 'Not specified'"
}

CRITICAL RULES:
- ONLY extract grants that ACTUALLY exist on this page
- NEVER invent or fabricate grant programs
- If deadline has passed or program ended, skip it
- If it's just news/tips/articles about grants, return []
- Be conservative: if unsure, skip it

Return ONLY a JSON array (or empty []).`
          }],
        });

        const text = response.content[0].type === "text" ? response.content[0].text : "";
        const jsonMatch = text.match(/\[[\s\S]*\]/);
        if (jsonMatch) {
          const grants = JSON.parse(jsonMatch[0]);
          return grants.filter((g: any) => g.title && g.funder);
        }
        return [];
      } catch (err: any) {
        console.error(`  Failed to analyze ${result.url}: ${err.message}`);
        return [];
      }
    });

    const batchResults = await Promise.allSettled(batchPromises);
    for (const result of batchResults) {
      if (result.status === "fulfilled" && Array.isArray(result.value)) {
        allGrants.push(...result.value);
      }
    }

    await new Promise(resolve => setTimeout(resolve, 2000));
  }

  console.log(`  AI Agent extracted ${allGrants.length} grant opportunities from ${pagesToAnalyze.length} pages`);
  return allGrants;
}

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

  app.post("/api/grants/discover", async (_req, res) => {
    try {
      const nonprofit = await storage.getNonprofit();
      if (!nonprofit) {
        return res.status(400).json({ message: "Please set up your nonprofit profile first" });
      }

      const terms = nonprofit.grantMatchingTerms || [];
      const mission = nonprofit.mission || "";
      if (terms.length === 0 && !mission) {
        return res.status(400).json({ message: "Please add grant-matching terms or a mission to your profile first" });
      }

      console.log("Step 1: Generating smart search queries with Claude...");
      let searchQueries = await generateSmartSearchQueries(nonprofit);

      if (searchQueries.length === 0) {
        console.log("Claude query generation failed, using fallback query generation");
        searchQueries = generateFallbackQueries(nonprofit);
      }

      console.log(`Discovering grants with ${searchQueries.length} search queries:`, searchQueries);

      const allHits: GrantsGovSearchHit[] = [];
      const seenIds = new Set<string>();

      console.log("Step 2: Searching Grants.gov...");
      for (const query of searchQueries) {
        const hits = await searchGrantsGov(query, 20);
        for (const hit of hits) {
          if (!seenIds.has(hit.id)) {
            seenIds.add(hit.id);
            allHits.push(hit);
          }
        }
      }

      console.log(`Found ${allHits.length} unique opportunities from Grants.gov`);

      let newCount = 0;
      let updatedCount = 0;
      const savedGrants: any[] = [];

      console.log("Step 3: Fetching grant details and keyword scoring...");
      for (const hit of allHits) {
        const existing = await storage.getGrantByGrantsGovId(hit.id);
        if (existing) {
          updatedCount++;
          continue;
        }

        let detail: GrantsGovOpportunityDetail | null = null;
        try {
          detail = await fetchGrantDetail(hit.id);
        } catch (err) {
          console.error(`Failed to fetch details for ${hit.id}`);
        }

        const title = detail?.title || hit.title;
        const description = detail?.description || "";
        const eligibility = detail?.eligibility || "";
        const rawMin = detail?.awardFloor;
        const rawMax = detail?.awardCeiling;
        const amountMin = rawMin != null && !isNaN(Number(rawMin)) && Number(rawMin) > 0 ? Number(rawMin) : null;
        const amountMax = rawMax != null && !isNaN(Number(rawMax)) && Number(rawMax) > 0 ? Number(rawMax) : null;
        const closeDate = parseGrantsGovDate(detail?.closeDate || hit.closeDate);
        const agencyName = detail?.agencyName || hit.agencyName || hit.agencyCode;

        const focusAreas = (detail?.fundingCategories || [])
          .map((c: any) => {
            if (typeof c === "object" && c !== null) {
              const catId = c.id || c.code;
              return FUNDING_CATEGORY_MAP[catId] || c.description || c.name || null;
            }
            return FUNDING_CATEGORY_MAP[c] || (typeof c === "string" ? c : null);
          })
          .filter(Boolean);

        const descClean = description.replace(/<[^>]*>/g, " ").replace(/&[a-z]+;/gi, " ").slice(0, 2000);

        const quickResult = await calculateMultiFactorScore(
          { title, description: descClean, eligibility, focusAreas, amountMin, amountMax, funder: agencyName, funderType: "Government", source: "grants.gov" },
          nonprofit,
          true
        );

        if (quickResult.category === "filtered") {
          continue;
        }

        const grantUrl = `https://www.grants.gov/search-results-detail/${hit.id}`;

        const grant = await storage.createGrant({
          title,
          funder: agencyName,
          amountMin,
          amountMax,
          deadline: closeDate,
          url: grantUrl,
          description: descClean || null,
          eligibility: eligibility || null,
          focusAreas: focusAreas.length > 0 ? focusAreas : null,
          funderType: "Government",
          matchScore: quickResult.score,
          matchCategory: quickResult.category,
          matchRationale: quickResult.rationale,
          scoreBreakdown: quickResult.breakdown,
          source: "grants.gov",
          grantsGovId: hit.id,
          opportunityNumber: hit.number || detail?.number || null,
          agencyCode: hit.agencyCode || null,
          status: "discovered",
        });

        savedGrants.push(grant);
        newCount++;
      }

      console.log(`Step 4: AI mission scoring top ${Math.min(savedGrants.length, 25)} grants...`);
      const topGrants = savedGrants
        .sort((a: any, b: any) => (b.matchScore || 0) - (a.matchScore || 0))
        .slice(0, 25);

      if (topGrants.length > 0) {
        const aiScores = await batchScoreGrantsWithAI(topGrants, nonprofit);

        for (const [grantId, aiResult] of Array.from(aiScores.entries())) {
          const existingGrant = savedGrants.find((g: any) => g.id === grantId);
          if (existingGrant) {
            await storage.updateGrant(grantId, {
              matchScore: aiResult.score,
              matchCategory: aiResult.category,
              matchRationale: aiResult.rationale,
              scoreBreakdown: aiResult.breakdown,
            });

            existingGrant.matchScore = aiResult.score;
            existingGrant.matchCategory = aiResult.category;
            existingGrant.matchRationale = aiResult.rationale;
            existingGrant.scoreBreakdown = aiResult.breakdown;
          }
        }
      }

      const scoreDist = {
        perfect: savedGrants.filter((g: any) => g.matchScore >= 85).length,
        strong: savedGrants.filter((g: any) => g.matchScore >= 70 && g.matchScore < 85).length,
        worth: savedGrants.filter((g: any) => g.matchScore >= 50 && g.matchScore < 70).length,
        longshot: savedGrants.filter((g: any) => g.matchScore < 50).length,
      };

      console.log(`Discovery complete. Scores: ${scoreDist.perfect} perfect, ${scoreDist.strong} strong, ${scoreDist.worth} worth reviewing, ${scoreDist.longshot} longshot`);

      res.json({
        message: `Discovered ${newCount} new grants from Grants.gov`,
        totalSearched: allHits.length,
        newGrants: newCount,
        alreadyExisted: updatedCount,
        searchQueries,
        scoreDistribution: scoreDist,
        grants: savedGrants,
      });
    } catch (e: any) {
      console.error("Grant discovery error:", e);
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/grants/discover-private", async (_req, res) => {
    try {
      const nonprofit = await storage.getNonprofit();
      if (!nonprofit) {
        return res.status(400).json({ message: "Please set up your nonprofit profile first" });
      }

      console.log("Private Discovery Step 1: Generating search queries from AI + curated sources...");
      const aiQueries = await generatePrivateGrantQueries(nonprofit);

      const curatedQueries: string[] = [];
      for (const source of CURATED_GRANT_SOURCES) {
        for (const term of source.searchTerms) {
          curatedQueries.push(term);
        }
      }

      const serviceAreas = nonprofit.serviceArea || [];
      const isInFlorida = serviceAreas.some((a: string) => a.toLowerCase().includes("florida") || a.toLowerCase() === "fl");
      if (isInFlorida) {
        for (const source of FLORIDA_GRANT_SOURCES) {
          curatedQueries.push(...source.searchTerms);
        }
      }

      const allQueries = [...aiQueries];
      const shuffledCurated = curatedQueries.sort(() => Math.random() - 0.5);
      allQueries.push(...shuffledCurated.slice(0, 20));

      const searchQueries = allQueries.slice(0, 30);
      if (searchQueries.length === 0) {
        return res.json({ message: "Could not generate search queries", newGrants: 0, searchQueries: [], scoreDistribution: { perfect: 0, strong: 0, worth: 0, longshot: 0 } });
      }
      console.log(`Generated ${searchQueries.length} search queries (${aiQueries.length} AI + ${Math.min(shuffledCurated.length, 20)} curated)`);

      console.log("Private Discovery Step 2: Searching the web...");
      const allSearchResults: Array<{title: string; url: string; snippet: string}> = [];
      const seenUrls = new Set<string>();
      for (const query of searchQueries) {
        const results = await searchWebForGrants(query, 6);
        for (const r of results) {
          const normalizedUrl = r.url.split("?")[0].split("#")[0].toLowerCase();
          if (!seenUrls.has(normalizedUrl)) {
            seenUrls.add(normalizedUrl);
            allSearchResults.push(r);
          }
        }
      }
      console.log(`Found ${allSearchResults.length} unique web pages to analyze`);

      console.log("Private Discovery Step 3: AI structured extraction from pages...");
      const batchSize = 12;
      const allExtracted: any[] = [];
      for (let i = 0; i < allSearchResults.length; i += batchSize) {
        const batch = allSearchResults.slice(i, i + batchSize);
        const extracted = await extractGrantsFromSearchResults(batch, nonprofit);
        allExtracted.push(...extracted);
      }
      console.log(`AI extracted ${allExtracted.length} private grant opportunities`);

      console.log("Private Discovery Step 4: Multi-factor scoring and saving...");
      let newCount = 0;
      const savedGrants: any[] = [];
      const seenTitles = new Set<string>();
      const existingGrants = await storage.getGrants();

      for (const grant of allExtracted) {
        const titleKey = grant.title.toLowerCase().trim();
        if (seenTitles.has(titleKey)) continue;
        seenTitles.add(titleKey);

        const alreadyExists = existingGrants.some(
          (g: any) => g.url === grant.url || g.title.toLowerCase() === titleKey
        );
        if (alreadyExists) continue;

        const parseAmount = (val: string): number | null => {
          if (!val || val === "Not specified") return null;
          const match = val.replace(/[$,]/g, "").match(/(\d+)/);
          return match ? parseInt(match[1]) : null;
        };

        const amountMin = parseAmount(grant.amountMin);
        const amountMax = parseAmount(grant.amountMax);

        let deadlineDate: Date | null = null;
        if (grant.deadline && grant.deadline !== "Not specified") {
          const d = new Date(grant.deadline);
          if (!isNaN(d.getTime())) deadlineDate = d;
        }

        const extractedFocusAreas = Array.isArray(grant.focusAreas) && grant.focusAreas.length > 0 ? grant.focusAreas : null;
        const funderType = grant.funderType === "corporate" ? "Private/Corporate"
          : grant.funderType === "foundation" ? "Foundation"
          : grant.funderType === "community_foundation" ? "Community"
          : grant.funderType === "government" ? "Government"
          : "Private/Corporate";

        const geoScope = grant.geographicScope !== "unknown" ? grant.geographicScope : null;
        const statesEligible = Array.isArray(grant.statesEligible) && grant.statesEligible.length > 0 ? grant.statesEligible : null;

        const scoreResult = await calculateMultiFactorScore(
          {
            title: grant.title,
            description: grant.description,
            eligibility: grant.eligibility !== "Not specified" ? grant.eligibility : null,
            focusAreas: extractedFocusAreas,
            amountMin,
            amountMax,
            funder: grant.funder,
            funderType,
            source: "web",
            geographicScope: geoScope,
            statesEligible,
          },
          nonprofit,
          allExtracted.length > 15
        );

        if (scoreResult.category === "filtered") continue;

        const saved = await storage.createGrant({
          title: grant.title,
          funder: grant.funder,
          amountMin: amountMin && amountMin > 0 ? amountMin : null,
          amountMax: amountMax && amountMax > 0 ? amountMax : null,
          deadline: deadlineDate,
          url: grant.url,
          description: grant.description || null,
          eligibility: grant.eligibility !== "Not specified" ? grant.eligibility : null,
          focusAreas: extractedFocusAreas,
          funderType,
          matchScore: scoreResult.score,
          matchCategory: scoreResult.category,
          matchRationale: scoreResult.rationale,
          scoreBreakdown: scoreResult.breakdown,
          geographicScope: geoScope,
          statesEligible,
          grantType: grant.grantType !== "unknown" ? grant.grantType : null,
          applicationUrl: grant.applicationUrl !== "Not specified" ? grant.applicationUrl : null,
          source: "web",
          grantsGovId: null,
          opportunityNumber: null,
          agencyCode: null,
          status: "discovered",
        });

        savedGrants.push(saved);
        newCount++;
      }

      if (savedGrants.length > 0 && savedGrants.length <= 20) {
        console.log("Private Discovery Step 5: Full AI scoring for saved grants...");
        const fullScores = await batchScoreGrantsWithAI(savedGrants, nonprofit);
        for (const [grantId, aiResult] of Array.from(fullScores.entries())) {
          const existingGrant = savedGrants.find((g: any) => g.id === grantId);
          if (existingGrant) {
            await storage.updateGrant(grantId, {
              matchScore: aiResult.score,
              matchCategory: aiResult.category,
              matchRationale: aiResult.rationale,
              scoreBreakdown: aiResult.breakdown,
            });
            existingGrant.matchScore = aiResult.score;
            existingGrant.matchCategory = aiResult.category;
            existingGrant.matchRationale = aiResult.rationale;
            existingGrant.scoreBreakdown = aiResult.breakdown;
          }
        }
      }

      const scoreDist = {
        perfect: savedGrants.filter((g: any) => g.matchScore >= 85).length,
        strong: savedGrants.filter((g: any) => g.matchScore >= 70 && g.matchScore < 85).length,
        worth: savedGrants.filter((g: any) => g.matchScore >= 50 && g.matchScore < 70).length,
        longshot: savedGrants.filter((g: any) => g.matchScore < 50).length,
      };

      console.log(`Private discovery complete. Found ${newCount} grants: ${scoreDist.perfect} perfect, ${scoreDist.strong} strong, ${scoreDist.worth} worth, ${scoreDist.longshot} longshot`);

      res.json({
        message: `Discovered ${newCount} grants from ${CURATED_GRANT_SOURCES.length}+ private/corporate sources`,
        totalSearched: allSearchResults.length,
        newGrants: newCount,
        alreadyExisted: 0,
        searchQueries,
        scoreDistribution: scoreDist,
        grants: savedGrants,
        sourcesSearched: CURATED_GRANT_SOURCES.length,
      });
    } catch (e: any) {
      console.error("Private grant discovery error:", e);
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/grants/discover-targeted", async (_req, res) => {
    try {
      const nonprofit = await storage.getNonprofit();
      if (!nonprofit) {
        return res.status(400).json({ message: "Please set up your nonprofit profile first" });
      }

      const terms = nonprofit.grantMatchingTerms || [];
      const mission = nonprofit.mission || "";
      if (terms.length === 0 && !mission) {
        return res.status(400).json({ message: "Please add grant-matching terms or a mission to your profile first" });
      }

      console.log("Targeted Discovery Step 1: Loading nonprofit profile...");

      console.log("Targeted Discovery Step 2: AI Research Agent generating strategy...");
      let researchStrategy = await generateResearchStrategy(nonprofit);

      if (researchStrategy.search_queries.length < 5) {
        console.log("Research strategy insufficient, falling back to targeted query generation...");
        const targetedQueries = await generateTargetedSearchQueries(nonprofit);
        if (targetedQueries.length > 0) {
          researchStrategy = {
            search_queries: targetedQueries.map(q => q.query),
            red_flags: researchStrategy.red_flags.length > 0 ? researchStrategy.red_flags : ["SBIR", "STTR", "for-profit", "startup", "university-only", "academic institutions"],
            expected_sources: researchStrategy.expected_sources,
          };
          console.log(`Fallback: Using ${researchStrategy.search_queries.length} targeted queries`);
        }
      }

      if (researchStrategy.search_queries.length === 0) {
        return res.json({
          message: "Could not generate research strategy",
          totalSearched: 0,
          newGrants: 0,
          searchQueries: [],
          sourcesUsed: [],
          scoreDistribution: { perfect: 0, strong: 0, worth: 0, longshot: 0 },
          grants: [],
        });
      }
      console.log(`AI Research Agent strategy: ${researchStrategy.search_queries.length} queries, ${researchStrategy.red_flags.length} red flags, ${researchStrategy.expected_sources.length} expected sources`);

      const federalKeywords = [
        ...(nonprofit.matchingProfile?.primaryKeywords || []).slice(0, 5),
        ...(nonprofit.matchingProfile?.secondaryKeywords || []).slice(0, 3),
      ];
      if (federalKeywords.length === 0 && nonprofit.grantMatchingTerms?.length) {
        federalKeywords.push(...(nonprofit.grantMatchingTerms as string[]).slice(0, 5));
      }

      console.log("Targeted Discovery Step 3: Executing federal searches...");
      const allFederalHits: GrantsGovSearchHit[] = [];
      const seenFederalIds = new Set<string>();

      for (const keyword of federalKeywords) {
        if (allFederalHits.length >= 40) break;
        const remaining = 40 - allFederalHits.length;
        const hits = await searchGrantsGov(keyword, Math.min(15, remaining));
        for (const hit of hits) {
          if (!seenFederalIds.has(hit.id) && allFederalHits.length < 40) {
            seenFederalIds.add(hit.id);
            allFederalHits.push(hit);
          }
        }
      }
      console.log(`Federal search found ${allFederalHits.length} unique opportunities`);

      console.log("Targeted Discovery Step 4: AI Research Agent searching the web...");
      let agentResults = await runAgentWebSearch(researchStrategy.search_queries, 10);

      if (agentResults.length < 5) {
        console.log(`AI web search only found ${agentResults.length} results, supplementing with curated sources + direct web search...`);
        const [allCuratedSources, aiSources] = await Promise.all([
          storage.getGrantSources(),
          generateRelevantSources(nonprofit),
        ]);
        const curatedSources = filterSourcesByProfile(allCuratedSources, nonprofit);
        const seenUrls = new Set(agentResults.map(r => r.url.split("?")[0].split("#")[0].toLowerCase()));

        for (const src of curatedSources) {
          if (src.enabled && src.url) {
            const normalizedUrl = src.url.split("?")[0].split("#")[0].toLowerCase();
            if (!seenUrls.has(normalizedUrl)) {
              seenUrls.add(normalizedUrl);
              agentResults.push({ url: src.url, title: src.name, snippet: `Grant source: ${src.name}`, sourceQuery: "curated" });
            }
          }
        }
        for (const src of aiSources) {
          if (src.url) {
            const normalizedUrl = src.url.split("?")[0].split("#")[0].toLowerCase();
            if (!seenUrls.has(normalizedUrl)) {
              seenUrls.add(normalizedUrl);
              agentResults.push({ url: src.url, title: src.name, snippet: `AI source: ${src.name}`, sourceQuery: src.searchQuery });
            }
          }
        }

        for (const query of researchStrategy.search_queries.slice(0, 10)) {
          if (agentResults.length >= 80) break;
          const webResults = await searchWebForGrants(query, 6);
          for (const r of webResults) {
            const normalizedUrl = r.url.split("?")[0].split("#")[0].toLowerCase();
            if (!seenUrls.has(normalizedUrl)) {
              seenUrls.add(normalizedUrl);
              agentResults.push({ ...r, sourceQuery: query });
            }
          }
        }
        console.log(`After fallback: ${agentResults.length} total URLs to analyze`);
      }

      const sourcesUsed = [...new Set(researchStrategy.expected_sources)];
      console.log(`AI Agent web search found ${agentResults.length} unique pages`);

      console.log("Targeted Discovery Step 5b: Processing federal grant details...");
      const federalGrants: any[] = [];
      const existingGrants = await storage.getGrants();
      const existingGovIds = new Set(existingGrants.filter(g => g.grantsGovId).map(g => g.grantsGovId));
      const existingTitles = new Set(existingGrants.map(g => g.title.toLowerCase().trim()));
      const existingUrls = new Set(existingGrants.filter(g => g.url).map(g => g.url!.split("?")[0].split("#")[0].toLowerCase()));

      for (const hit of allFederalHits) {
        if (existingGovIds.has(hit.id)) continue;

        let detail: GrantsGovOpportunityDetail | null = null;
        try {
          detail = await fetchGrantDetail(hit.id);
        } catch (err) {
          console.error(`Failed to fetch details for ${hit.id}`);
        }

        const title = detail?.title || hit.title;
        const description = detail?.description || "";
        const eligibility = detail?.eligibility || "";
        const rawMin = detail?.awardFloor;
        const rawMax = detail?.awardCeiling;
        const amountMin = rawMin != null && !isNaN(Number(rawMin)) && Number(rawMin) > 0 ? Number(rawMin) : null;
        const amountMax = rawMax != null && !isNaN(Number(rawMax)) && Number(rawMax) > 0 ? Number(rawMax) : null;
        const closeDate = parseGrantsGovDate(detail?.closeDate || hit.closeDate);
        const agencyName = detail?.agencyName || hit.agencyName || hit.agencyCode;

        const focusAreas = (detail?.fundingCategories || [])
          .map((c: any) => {
            if (typeof c === "object" && c !== null) {
              const catId = c.id || c.code;
              return FUNDING_CATEGORY_MAP[catId] || c.description || c.name || null;
            }
            return FUNDING_CATEGORY_MAP[c] || (typeof c === "string" ? c : null);
          })
          .filter(Boolean);

        const descClean = description.replace(/<[^>]*>/g, " ").replace(/&[a-z]+;/gi, " ").slice(0, 2000);
        const grantUrl = `https://www.grants.gov/search-results-detail/${hit.id}`;

        federalGrants.push({
          title,
          funder: agencyName,
          amountMin,
          amountMax,
          deadline: closeDate,
          url: grantUrl,
          description: descClean || null,
          eligibility: eligibility || null,
          focusAreas: focusAreas.length > 0 ? focusAreas : null,
          funderType: "Government",
          source: "grants.gov",
          grantsGovId: hit.id,
          opportunityNumber: hit.number || detail?.number || null,
          agencyCode: hit.agencyCode || null,
        });
      }
      console.log(`Processed ${federalGrants.length} new federal grants`);

      console.log("Targeted Discovery Step 5c: AI Agent analyzing pages for grants...");
      const allExtractedWeb = await agentAnalyzePages(agentResults, nonprofit, researchStrategy.red_flags);
      console.log(`AI Agent extracted ${allExtractedWeb.length} web grant opportunities from ${agentResults.length} pages`);

      console.log("Targeted Discovery Step 6: Deduplicating...");
      const allCandidates: any[] = [];
      const dedupeKeys = new Set<string>();

      for (const fg of federalGrants) {
        const key = fg.grantsGovId || fg.title.toLowerCase().trim();
        if (!dedupeKeys.has(key)) {
          dedupeKeys.add(key);
          allCandidates.push(fg);
        }
      }

      for (const wg of allExtractedWeb) {
        const titleKey = wg.title.toLowerCase().trim();
        const urlKey = wg.url ? wg.url.split("?")[0].split("#")[0].toLowerCase() : "";
        if (dedupeKeys.has(titleKey) || (urlKey && dedupeKeys.has(urlKey))) continue;
        if (existingTitles.has(titleKey) || (urlKey && existingUrls.has(urlKey))) continue;
        dedupeKeys.add(titleKey);
        if (urlKey) dedupeKeys.add(urlKey);

        const parseAmount = (val: string): number | null => {
          if (!val || val === "Not specified") return null;
          const match = val.replace(/[$,]/g, "").match(/(\d+)/);
          return match ? parseInt(match[1]) : null;
        };

        let deadlineDate: Date | null = null;
        if (wg.deadline && wg.deadline !== "Not specified") {
          const d = new Date(wg.deadline);
          if (!isNaN(d.getTime())) deadlineDate = d;
        }

        const funderType = wg.funderType === "corporate" ? "Private/Corporate"
          : wg.funderType === "foundation" ? "Foundation"
          : wg.funderType === "community_foundation" ? "Community"
          : wg.funderType === "government" ? "Government"
          : "Private/Corporate";

        allCandidates.push({
          title: wg.title,
          funder: wg.funder,
          amountMin: parseAmount(wg.amountMin),
          amountMax: parseAmount(wg.amountMax),
          deadline: deadlineDate,
          url: wg.url,
          description: wg.description || null,
          eligibility: wg.eligibility !== "Not specified" ? wg.eligibility : null,
          focusAreas: Array.isArray(wg.focusAreas) && wg.focusAreas.length > 0 ? wg.focusAreas : null,
          funderType,
          source: "web",
          grantsGovId: null,
          opportunityNumber: null,
          agencyCode: null,
          geographicScope: wg.geographicScope !== "unknown" ? wg.geographicScope : null,
          statesEligible: Array.isArray(wg.statesEligible) && wg.statesEligible.length > 0 ? wg.statesEligible : null,
          grantType: wg.grantType !== "unknown" ? wg.grantType : null,
          applicationUrl: wg.applicationUrl !== "Not specified" ? wg.applicationUrl : null,
        });
      }
      console.log(`Total deduplicated candidates: ${allCandidates.length}`);

      console.log("Targeted Discovery Step 7: Quick-scoring all candidates...");
      const scoredCandidates: Array<{ candidate: any; quickResult: any }> = [];
      for (const candidate of allCandidates) {
        const quickResult = await calculateMultiFactorScore(
          {
            title: candidate.title,
            description: candidate.description,
            eligibility: candidate.eligibility,
            focusAreas: candidate.focusAreas,
            amountMin: candidate.amountMin,
            amountMax: candidate.amountMax,
            funder: candidate.funder,
            funderType: candidate.funderType,
            source: candidate.source,
            geographicScope: candidate.geographicScope || null,
            statesEligible: candidate.statesEligible || null,
          },
          nonprofit,
          true
        );

        if (quickResult.category !== "filtered") {
          scoredCandidates.push({ candidate, quickResult });
        }
      }

      scoredCandidates.sort((a, b) => b.quickResult.score - a.quickResult.score);
      const top50 = scoredCandidates.slice(0, 50);
      console.log(`Quick-scored: ${scoredCandidates.length} passed filters, keeping top ${top50.length}`);

      console.log("Targeted Discovery Step 7b: Saving top candidates...");
      let newCount = 0;
      const savedGrants: any[] = [];

      for (const { candidate, quickResult } of top50) {
        const saved = await storage.createGrant({
          title: candidate.title,
          funder: candidate.funder,
          amountMin: candidate.amountMin && candidate.amountMin > 0 ? candidate.amountMin : null,
          amountMax: candidate.amountMax && candidate.amountMax > 0 ? candidate.amountMax : null,
          deadline: candidate.deadline,
          url: candidate.url,
          description: candidate.description,
          eligibility: candidate.eligibility,
          focusAreas: candidate.focusAreas,
          funderType: candidate.funderType,
          matchScore: quickResult.score,
          matchCategory: quickResult.category,
          matchRationale: quickResult.rationale,
          scoreBreakdown: quickResult.breakdown,
          geographicScope: candidate.geographicScope || null,
          statesEligible: candidate.statesEligible || null,
          grantType: candidate.grantType || null,
          applicationUrl: candidate.applicationUrl || null,
          source: candidate.source,
          grantsGovId: candidate.grantsGovId || null,
          opportunityNumber: candidate.opportunityNumber || null,
          agencyCode: candidate.agencyCode || null,
          status: "discovered",
        });

        savedGrants.push(saved);
        newCount++;
      }

      console.log(`Targeted Discovery Step 8: Full AI scoring on top ${Math.min(savedGrants.length, 25)} grants...`);
      const topForAI = savedGrants
        .sort((a: any, b: any) => (b.matchScore || 0) - (a.matchScore || 0))
        .slice(0, 25);

      if (topForAI.length > 0) {
        const aiScores = await batchScoreGrantsWithAI(topForAI, nonprofit);
        for (const [grantId, aiResult] of Array.from(aiScores.entries())) {
          const existingGrant = savedGrants.find((g: any) => g.id === grantId);
          if (existingGrant) {
            await storage.updateGrant(grantId, {
              matchScore: aiResult.score,
              matchCategory: aiResult.category,
              matchRationale: aiResult.rationale,
              scoreBreakdown: aiResult.breakdown,
            });
            existingGrant.matchScore = aiResult.score;
            existingGrant.matchCategory = aiResult.category;
            existingGrant.matchRationale = aiResult.rationale;
            existingGrant.scoreBreakdown = aiResult.breakdown;
          }
        }
      }

      const scoreDist = {
        perfect: savedGrants.filter((g: any) => g.matchScore >= 85).length,
        strong: savedGrants.filter((g: any) => g.matchScore >= 70 && g.matchScore < 85).length,
        worth: savedGrants.filter((g: any) => g.matchScore >= 50 && g.matchScore < 70).length,
        longshot: savedGrants.filter((g: any) => g.matchScore < 50).length,
      };

      const totalSearched = allFederalHits.length + agentResults.length;
      console.log(`AI Research Agent complete. ${newCount} new grants: ${scoreDist.perfect} perfect, ${scoreDist.strong} strong, ${scoreDist.worth} worth, ${scoreDist.longshot} longshot`);

      res.json({
        message: `AI Research Agent discovered ${newCount} grants (${allFederalHits.length} federal + ${agentResults.length} web pages analyzed across ${researchStrategy.search_queries.length} searches)`,
        totalSearched,
        newGrants: newCount,
        searchQueries: researchStrategy.search_queries,
        sourcesUsed,
        scoreDistribution: scoreDist,
        grants: savedGrants,
      });
    } catch (e: any) {
      console.error("Targeted grant discovery error:", e);
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/grants/rescore", async (_req, res) => {
    try {
      const nonprofit = await storage.getNonprofit();
      if (!nonprofit) {
        return res.status(400).json({ message: "Please set up your nonprofit profile first" });
      }

      const allGrants = await storage.getGrants();
      let updated = 0;
      let filtered = 0;

      for (const grant of allGrants) {
        const result = await calculateMultiFactorScore(
          {
            title: grant.title,
            description: grant.description,
            eligibility: grant.eligibility,
            focusAreas: grant.focusAreas,
            amountMin: grant.amountMin,
            amountMax: grant.amountMax,
            funder: grant.funder,
            funderType: grant.funderType,
            source: grant.source,
            geographicScope: grant.geographicScope,
            statesEligible: grant.statesEligible,
          },
          nonprofit,
          allGrants.length > 50
        );

        if (result.category === "filtered") {
          filtered++;
        }

        await storage.updateGrant(grant.id, {
          matchScore: result.score,
          matchCategory: result.category,
          matchRationale: result.rationale,
          scoreBreakdown: result.breakdown,
        });
        updated++;
      }

      res.json({ message: `Re-scored ${updated} grants (${filtered} filtered). Updated against your current profile.`, updated, filtered });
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

  app.post("/api/grant-sources/ingest", async (req, res) => {
    try {
      const schema = z.object({ url: z.string().url() });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "A valid URL is required" });
      }

      const { url } = parsed.data;
      console.log(`Ingesting grant source from URL: ${url}`);

      const page = await scrapeGrantPage(url);
      if (!page || page.content.length < 50) {
        return res.status(400).json({ message: "Could not scrape the provided URL or page has insufficient content" });
      }

      const response = await anthropic.messages.create({
        model: "claude-sonnet-4-5",
        max_tokens: 4096,
        messages: [{
          role: "user",
          content: `Analyze this web page and extract information about the grant funder/source. This page was scraped from: ${url}

PAGE TITLE: ${page.title}
PAGE CONTENT:
${page.content}

Extract the following:
1. "funderName" - The name of the organization/foundation/corporation offering grants
2. "funderType" - One of: "foundation", "corporate", "government", "community"
3. "whatTheyFund" - Brief description of what types of projects/organizations they fund
4. "grantPrograms" - Array of specific grant programs found on the page. For each:
   - "title": Program name
   - "description": What it funds
   - "amountMin": Minimum amount or null
   - "amountMax": Maximum amount or null
   - "deadline": Deadline in YYYY-MM-DD format or null
   - "eligibility": Who can apply or null
   - "focusAreas": Array of focus area strings
   - "applicationUrl": URL to apply or null

Only include REAL programs explicitly mentioned on the page. Do NOT invent or hallucinate.

Return ONLY valid JSON:
{
  "funderName": "string",
  "funderType": "foundation" | "corporate" | "government" | "community",
  "whatTheyFund": "string",
  "grantPrograms": [...]
}`
        }],
      });

      const text = response.content[0].type === "text" ? response.content[0].text : "";
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        return res.status(500).json({ message: "Failed to analyze the page content" });
      }

      const extracted = JSON.parse(jsonMatch[0]);

      const source = await storage.createGrantSource({
        name: extracted.funderName || page.title || "Unknown Source",
        url,
        category: extracted.funderType || "foundation",
        scraperType: "web_search",
      });

      const extractedGrants: any[] = [];
      if (Array.isArray(extracted.grantPrograms)) {
        const nonprofit = await storage.getNonprofit();

        for (const prog of extracted.grantPrograms) {
          if (!prog.title) continue;

          const parseAmount = (val: any): number | null => {
            if (val == null) return null;
            if (typeof val === "number" && val > 0) return val;
            if (typeof val === "string") {
              const match = val.replace(/[$,]/g, "").match(/(\d+)/);
              return match ? parseInt(match[1]) : null;
            }
            return null;
          };

          let deadlineDate: Date | null = null;
          if (prog.deadline) {
            const d = new Date(prog.deadline);
            if (!isNaN(d.getTime())) deadlineDate = d;
          }

          const grantData: any = {
            title: prog.title,
            funder: extracted.funderName || source.name,
            amountMin: parseAmount(prog.amountMin),
            amountMax: parseAmount(prog.amountMax),
            deadline: deadlineDate,
            url: prog.applicationUrl || url,
            description: prog.description || extracted.whatTheyFund || null,
            eligibility: prog.eligibility || null,
            focusAreas: Array.isArray(prog.focusAreas) && prog.focusAreas.length > 0 ? prog.focusAreas : null,
            funderType: extracted.funderType === "corporate" ? "Private/Corporate"
              : extracted.funderType === "foundation" ? "Foundation"
              : extracted.funderType === "community" ? "Community"
              : extracted.funderType === "government" ? "Government"
              : "Foundation",
            source: "web",
            grantsGovId: null,
            opportunityNumber: null,
            agencyCode: null,
            status: "discovered",
          };

          if (nonprofit) {
            const scoreResult = await calculateMultiFactorScore(
              {
                title: grantData.title,
                description: grantData.description,
                eligibility: grantData.eligibility,
                focusAreas: grantData.focusAreas,
                amountMin: grantData.amountMin,
                amountMax: grantData.amountMax,
                funder: grantData.funder,
                funderType: grantData.funderType,
                source: grantData.source,
                geographicScope: null,
                statesEligible: null,
              },
              nonprofit,
              true
            );

            grantData.matchScore = scoreResult.score;
            grantData.matchCategory = scoreResult.category;
            grantData.matchRationale = scoreResult.rationale;
            grantData.scoreBreakdown = scoreResult.breakdown;
          }

          const saved = await storage.createGrant(grantData);
          extractedGrants.push(saved);
        }
      }

      res.json({
        source,
        funderInfo: {
          name: extracted.funderName,
          type: extracted.funderType,
          whatTheyFund: extracted.whatTheyFund,
        },
        extractedGrants,
        grantsFound: extractedGrants.length,
      });
    } catch (e: any) {
      console.error("Grant source ingest error:", e);
      res.status(500).json({ message: e.message });
    }
  });

  app.get("/api/grant-sources", async (req, res) => {
    try {
      const category = req.query.category as string | undefined;
      const sources = await storage.getGrantSources(category);
      res.json(sources);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/grant-sources", async (req, res) => {
    try {
      const { name, url, category, scraperType } = req.body;
      if (!name || !url || !category) {
        return res.status(400).json({ message: "name, url, and category are required" });
      }
      const source = await storage.createGrantSource({
        name,
        url,
        category,
        scraperType: scraperType || "web_search",
      });
      res.json(source);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.delete("/api/grant-sources/:id", async (req, res) => {
    try {
      await storage.deleteGrantSource(parseInt(req.params.id));
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/grant-sources/seed", async (_req, res) => {
    try {
      const existingSources = await storage.getGrantSources();
      const existingUrls = new Set(existingSources.map(s => s.url.split("?")[0].split("#")[0].toLowerCase()));
      const existingNames = new Set(existingSources.map(s => s.name.toLowerCase()));

      const ALL_SOURCES = [
        { name: "REI Co-op Community Fund", url: "https://www.rei.com/stewardship/community", category: "corporate" },
        { name: "Patagonia Environmental Grants", url: "https://www.patagonia.com/how-we-fund/", category: "corporate" },
        { name: "The North Face Explore Fund", url: "https://www.thenorthface.com/about-us/responsibility/explore-fund.html", category: "corporate" },
        { name: "Columbia Sportswear Community Grants", url: "https://www.columbia.com/responsibility-philanthropy.html", category: "corporate" },
        { name: "Bass Pro Shops & Cabela's Outdoor Fund", url: "https://www.basspro.com/shop/en/outdoor-fund", category: "corporate" },
        { name: "Dick's Sporting Goods Foundation", url: "https://www.dickssportinggoods.com/s/sports-matter-foundation", category: "corporate" },
        { name: "West Marine BlueFuture Grant Program", url: "https://www.westmarine.com/WestAdvisor/Blue-Future", category: "corporate" },
        { name: "Brunswick Public Foundation", url: "https://www.brunswick.com/responsibility/community", category: "corporate" },
        { name: "Yamaha Outdoor Access Initiative", url: "https://www.yamahaoutdoors.com/outdoor-access", category: "corporate" },
        { name: "Mercury Marine Foundation", url: "https://www.mercurymarine.com/en/us/about-mercury/community/", category: "corporate" },
        { name: "Boat US Foundation Grants", url: "https://www.boatus.org/foundation/grants/", category: "corporate" },
        { name: "NMMA Grow Boating Grants", url: "https://www.nmma.org/advocacy/grow-boating", category: "corporate" },
        { name: "O'Neill Sea Odyssey", url: "https://www.oneillseaodyssey.org/", category: "corporate" },
        { name: "Surfrider Foundation Grants", url: "https://www.surfrider.org/programs", category: "corporate" },
        { name: "Orvis Conservation Grants", url: "https://www.orvis.com/conservation-grants", category: "corporate" },
        { name: "L.L.Bean Outdoor Fund", url: "https://www.llbean.com/llb/shop/1000001704", category: "corporate" },
        { name: "Target Community Grants", url: "https://corporate.target.com/corporate-responsibility/philanthropy", category: "corporate" },
        { name: "Walmart Community Grants", url: "https://walmart.org/how-we-give/local-community-grants", category: "corporate" },
        { name: "Home Depot Foundation", url: "https://corporate.homedepot.com/foundation", category: "corporate" },
        { name: "Lowe's Community Partners", url: "https://corporate.lowes.com/newsroom/stories/lowes-charitable-community-support", category: "corporate" },
        { name: "Bank of America Charitable Foundation", url: "https://about.bankofamerica.com/en/making-an-impact/charitable-foundation-funding", category: "corporate" },
        { name: "Wells Fargo Foundation", url: "https://www.wellsfargo.com/about/corporate-responsibility/community-giving/", category: "corporate" },
        { name: "State Farm Good Neighbor Grants", url: "https://www.statefarm.com/about-us/company-overview/community-involvement", category: "corporate" },
        { name: "Allstate Foundation", url: "https://www.allstate.com/social-impact/allstate-foundation", category: "corporate" },
        { name: "Google.org Grants", url: "https://www.google.org/", category: "corporate" },
        { name: "Microsoft Philanthropies", url: "https://www.microsoft.com/en-us/corporate-responsibility/philanthropies", category: "corporate" },
        { name: "Coca-Cola Foundation", url: "https://www.coca-colacompany.com/social-impact/the-coca-cola-foundation", category: "corporate" },
        { name: "PepsiCo Foundation", url: "https://www.pepsico.com/who-we-are/philanthropy", category: "corporate" },
        { name: "Starbucks Foundation", url: "https://www.starbucks.com/responsibility/community", category: "corporate" },
        { name: "UPS Foundation", url: "https://about.ups.com/us/en/social-impact/the-ups-foundation.html", category: "corporate" },
        { name: "FedEx Cares", url: "https://www.fedex.com/en-us/about/social-responsibility.html", category: "corporate" },
        { name: "Verizon Foundation", url: "https://www.verizon.com/about/responsibility/giving-and-grants", category: "corporate" },
        { name: "AT&T Foundation Grants", url: "https://about.att.com/csr/home/society/social-investment.html", category: "corporate" },
        { name: "Disney Community Fund", url: "https://impact.disney.com/community/", category: "corporate" },
        { name: "Nike Community Impact Fund", url: "https://about.nike.com/en/impact/community", category: "corporate" },
        { name: "General Mills Foundation", url: "https://www.generalmills.com/how-we-make-it/healthier-planet/regenerative-agriculture/grants", category: "corporate" },
        { name: "3M Foundation Grants", url: "https://www.3m.com/3M/en_US/gives-us/", category: "corporate" },
        { name: "Caterpillar Foundation", url: "https://www.caterpillar.com/en/company/caterpillar-foundation.html", category: "corporate" },
        { name: "Nationwide Foundation", url: "https://www.nationwide.com/personal/about-us/giving-back/", category: "corporate" },
        { name: "Progressive Insurance Foundation", url: "https://www.progressive.com/about/corporate-responsibility/", category: "corporate" },

        { name: "W.K. Kellogg Foundation", url: "https://www.wkkf.org/grants/", category: "foundation" },
        { name: "Robert Wood Johnson Foundation", url: "https://www.rwjf.org/en/grants-and-funding.html", category: "foundation" },
        { name: "Annie E. Casey Foundation", url: "https://www.aecf.org/work/grants", category: "foundation" },
        { name: "Knight Foundation", url: "https://knightfoundation.org/grants/", category: "foundation" },
        { name: "Walton Family Foundation", url: "https://www.waltonfamilyfoundation.org/grants", category: "foundation" },
        { name: "Kresge Foundation", url: "https://kresge.org/grants-social-investments/", category: "foundation" },
        { name: "MacArthur Foundation", url: "https://www.macfound.org/grants/", category: "foundation" },
        { name: "Rockefeller Foundation", url: "https://www.rockefellerfoundation.org/grants/", category: "foundation" },
        { name: "Ford Foundation", url: "https://www.fordfoundation.org/work/our-grants/", category: "foundation" },
        { name: "Lilly Endowment", url: "https://lillyendowment.org/our-work/", category: "foundation" },
        { name: "Simons Foundation", url: "https://www.simonsfoundation.org/funding-opportunities/", category: "foundation" },
        { name: "Bloomberg Philanthropies", url: "https://www.bloomberg.org/", category: "foundation" },
        { name: "National Fish and Wildlife Foundation", url: "https://www.nfwf.org/apply-grant", category: "foundation" },
        { name: "National Geographic Society Grants", url: "https://www.nationalgeographic.org/society/grants-and-investments/", category: "foundation" },
        { name: "Ocean Conservancy Grants", url: "https://oceanconservancy.org/programs/", category: "foundation" },
        { name: "The Nature Conservancy", url: "https://www.nature.org/en-us/about-us/who-we-are/how-we-work/grants/", category: "foundation" },
        { name: "Conservation Fund", url: "https://www.conservationfund.org/what-we-do", category: "foundation" },
        { name: "Marisla Foundation (marine conservation)", url: "https://www.marislafoundation.org/", category: "foundation" },
        { name: "Gordon and Betty Moore Foundation", url: "https://www.moore.org/grants", category: "foundation" },
        { name: "David and Lucile Packard Foundation", url: "https://www.packard.org/grants-and-investments/", category: "foundation" },
        { name: "Wilburforce Foundation", url: "https://wilburforce.org/grants/", category: "foundation" },
        { name: "Bullitt Foundation", url: "https://www.bullitt.org/grants/", category: "foundation" },
        { name: "Surdna Foundation", url: "https://www.surdna.org/grants/", category: "foundation" },
        { name: "Turner Foundation", url: "https://www.turnerfoundation.org/grants/", category: "foundation" },
        { name: "Charles Stewart Mott Foundation", url: "https://www.mott.org/grants/", category: "foundation" },
        { name: "William Penn Foundation", url: "https://williampennfoundation.org/what-we-fund", category: "foundation" },
        { name: "CDC Foundation", url: "https://www.cdcfoundation.org/partner-with-us/apply-for-funding", category: "foundation" },
        { name: "Safe Kids Worldwide Grants", url: "https://www.safekids.org/grants", category: "foundation" },
        { name: "National Safety Council Grants", url: "https://www.nsc.org/work-safety/tools-resources/grants", category: "foundation" },
        { name: "Daniels Fund Grants", url: "https://www.danielsfund.org/grants/", category: "foundation" },
        { name: "Helmsley Charitable Trust", url: "https://helmsleytrust.org/grants/", category: "foundation" },
        { name: "Laura and John Arnold Foundation", url: "https://www.arnoldventures.org/grants", category: "foundation" },
        { name: "Barr Foundation", url: "https://www.barrfoundation.org/funding/", category: "foundation" },
        { name: "Jessie Ball duPont Fund", url: "https://www.dupontfund.org/apply-for-a-grant/", category: "foundation" },
        { name: "Duke Energy Foundation", url: "https://www.duke-energy.com/community/duke-energy-foundation", category: "foundation" },
        { name: "Blue Cross Blue Shield Foundation", url: "https://www.bcbs.com/about-us/capabilities/bcbs-foundation", category: "foundation" },
        { name: "Hearst Foundation", url: "https://www.hearstfdn.org/grants/", category: "foundation" },

        { name: "Miami Foundation", url: "https://www.miamifoundation.org/grants/", category: "community" },
        { name: "Community Foundation of Broward", url: "https://cfbroward.org/grants/", category: "community" },
        { name: "Palm Beach County Community Foundation", url: "https://yourcommunityfoundation.org/", category: "community" },
        { name: "Community Foundation of Tampa Bay", url: "https://www.cftampabay.org/grant-seekers/", category: "community" },
        { name: "Community Foundation of Sarasota County", url: "https://www.cfsarasota.org/", category: "community" },
        { name: "Jacksonville Community Foundation", url: "https://www.jaxcf.org/grants/", category: "community" },
        { name: "Central Florida Foundation", url: "https://www.cffound.org/grants/", category: "community" },
        { name: "Community Foundation of Collier County", url: "https://www.cfcollier.org/grants", category: "community" },
        { name: "Gulf Coast Community Foundation", url: "https://gulfcoastcf.org/grants/", category: "community" },
        { name: "Pinellas Community Foundation", url: "https://pinellascf.org/grants/", category: "community" },
        { name: "Community Foundation for Northeast Florida", url: "https://www.jaxcf.org/receive/grants/", category: "community" },
        { name: "Indian River Community Foundation", url: "https://www.ircommunityfoundation.org/grants/", category: "community" },
        { name: "Community Foundation of North Florida", url: "https://www.cfnf.org/grants/", category: "community" },
        { name: "Manatee Community Foundation", url: "https://www.manateecf.org/grants/", category: "community" },
        { name: "Community Foundation of Brevard", url: "https://cfbrevard.org/grants/", category: "community" },
        { name: "Community Foundation for Palm Beach and Martin Counties", url: "https://www.yourcommunityfoundation.org/grants/", category: "community" },
        { name: "Southwest Florida Community Foundation", url: "https://www.floridacommunity.com/grants/", category: "community" },
        { name: "Quantum Foundation", url: "https://quantumfnd.org/grants/", category: "community" },
        { name: "Health Foundation of South Florida", url: "https://hfsf.org/grants/", category: "community" },
        { name: "Patterson Foundation", url: "https://thepattersonfoundation.org/", category: "community" },

        { name: "Florida Fish and Wildlife Conservation Commission", url: "https://myfwc.com/about/inside-fwc/fwf/grants/", category: "government" },
        { name: "Florida Department of Environmental Protection Grants", url: "https://floridadep.gov/rcp/recreation-grants", category: "government" },
        { name: "Florida Division of Emergency Management", url: "https://www.floridadisaster.org/dem/preparedness/preparedness-grant-programs/", category: "government" },
        { name: "Florida Department of Education Grants", url: "https://www.fldoe.org/grants/", category: "government" },
        { name: "Florida Department of Health Funding", url: "http://www.floridahealth.gov/funding-opportunities/", category: "government" },
        { name: "Florida Division of Cultural Affairs", url: "https://dos.myflorida.com/cultural/grants/", category: "government" },
        { name: "Florida Department of Transportation", url: "https://fdot.gov/planning/funds/funds-home", category: "government" },
        { name: "EPA Environmental Grants", url: "https://www.epa.gov/grants", category: "government" },
        { name: "NOAA Marine Grants", url: "https://www.grants.gov/search-grants.html?agencyCode=DOC%7CNOAA", category: "government" },
        { name: "National Endowment for the Arts", url: "https://www.arts.gov/grants", category: "government" },
        { name: "Department of Education Grants", url: "https://www2.ed.gov/fund/landing.jhtml", category: "government" },
        { name: "HRSA Health Grants", url: "https://www.hrsa.gov/grants", category: "government" },
        { name: "USDA Rural Development Grants", url: "https://www.rd.usda.gov/programs-services", category: "government" },
        { name: "DOI Fish and Wildlife Service Grants", url: "https://www.fws.gov/service/financial-assistance", category: "government" },
        { name: "FEMA Community Preparedness Grants", url: "https://www.fema.gov/grants", category: "government" },
        { name: "HUD Community Development Grants", url: "https://www.hud.gov/program_offices/comm_planning/cdbg", category: "government" },
        { name: "AmeriCorps Grants", url: "https://americorps.gov/funding-opportunity", category: "government" },
        { name: "National Science Foundation STEM Grants", url: "https://www.nsf.gov/funding/", category: "government" },
        { name: "SAMHSA Mental Health Grants", url: "https://www.samhsa.gov/grants", category: "government" },
        { name: "OJJDP Youth Justice Grants", url: "https://ojjdp.ojp.gov/funding", category: "government" },

        { name: "GrantWatch", url: "https://www.grantwatch.com/", category: "aggregator" },
        { name: "Instrumentl", url: "https://www.instrumentl.com/", category: "aggregator" },
        { name: "GrantStation", url: "https://grantstation.com/", category: "aggregator" },
        { name: "Candid (Foundation Directory)", url: "https://candid.org/find-funding", category: "aggregator" },
        { name: "Chronicle of Philanthropy", url: "https://www.philanthropy.com/grants", category: "aggregator" },
        { name: "GrantAdvisor", url: "https://grantadvisor.org/", category: "aggregator" },
        { name: "Federal Grants Wire", url: "https://www.federalgrantswire.com/", category: "aggregator" },
        { name: "Youth Service America Grants", url: "https://ysa.org/grants/", category: "aggregator" },
        { name: "Points of Light", url: "https://www.pointsoflight.org/grants-funding/", category: "aggregator" },
        { name: "VolunteerMatch Foundation Grants", url: "https://www.volunteermatch.org/", category: "aggregator" },
      ];

      let added = 0;
      let skipped = 0;
      for (const source of ALL_SOURCES) {
        const normalizedUrl = source.url.split("?")[0].split("#")[0].toLowerCase();
        if (existingUrls.has(normalizedUrl) || existingNames.has(source.name.toLowerCase())) {
          skipped++;
          continue;
        }
        await storage.createGrantSource({
          name: source.name,
          url: source.url,
          category: source.category,
          scraperType: "direct_url",
        });
        existingUrls.add(normalizedUrl);
        existingNames.add(source.name.toLowerCase());
        added++;
      }

      res.json({ message: `Seeded ${added} new grant sources (${skipped} already existed)`, added, skipped, total: added + existingSources.length });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  // Answer Library CRUD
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

  // Application refinement - AI quick actions on individual responses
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

  // Writing Profile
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

  app.get("/api/notifications", async (_req, res) => {
    try {
      const notifs = await storage.getNotifications();
      const unreadCount = await storage.getUnreadNotificationCount();
      res.json({ notifications: notifs, unreadCount });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/notifications/mark-read/:id", async (req, res) => {
    try {
      await storage.markNotificationRead(parseInt(req.params.id));
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/notifications/mark-all-read", async (_req, res) => {
    try {
      await storage.markAllNotificationsRead();
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.get("/api/discovery/status", async (_req, res) => {
    try {
      const nonprofit = await storage.getNonprofit();
      if (!nonprofit) {
        return res.json({ status: "no_profile", lastRun: null, grantsFound: null });
      }
      res.json({
        status: nonprofit.discoveryStatus || "idle",
        lastRun: nonprofit.lastDiscoveryRun,
        lastError: nonprofit.lastDiscoveryError,
        grantsFound: nonprofit.lastDiscoveryGrantsFound,
      });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.get("/api/grants/discover-stream", async (req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    const sendEvent = (type: string, data: any) => {
      res.write(`data: ${JSON.stringify({ type, ...data })}\n\n`);
    };

    let closed = false;
    req.on("close", () => { closed = true; });

    const heartbeat = setInterval(() => {
      if (!closed) res.write(": heartbeat\n\n");
    }, 15000);

    try {
      const nonprofit = await storage.getNonprofit();
      if (!nonprofit) {
        sendEvent("error", { message: "Please set up your nonprofit profile first" });
        clearInterval(heartbeat);
        res.end();
        return;
      }

      const terms = nonprofit.grantMatchingTerms || [];
      const mission = nonprofit.mission || "";
      if (terms.length === 0 && !mission) {
        sendEvent("error", { message: "Please add grant-matching terms or a mission first" });
        clearInterval(heartbeat);
        res.end();
        return;
      }

      await storage.updateNonprofit(nonprofit.id, { discoveryStatus: "running" } as any);
      sendEvent("status", { message: "Generating research strategy...", phase: "strategy" });

      let researchStrategy = await generateResearchStrategy(nonprofit);

      if (researchStrategy.search_queries.length < 5) {
        sendEvent("status", { message: "Expanding search strategy...", phase: "strategy" });
        const targetedQueries = await generateTargetedSearchQueries(nonprofit);
        if (targetedQueries.length > 0) {
          researchStrategy = {
            search_queries: targetedQueries.map(q => q.query),
            red_flags: researchStrategy.red_flags.length > 0 ? researchStrategy.red_flags : ["SBIR", "STTR", "for-profit", "startup", "university-only"],
            expected_sources: researchStrategy.expected_sources,
          };
        }
      }

      if (researchStrategy.search_queries.length === 0) {
        sendEvent("complete", { message: "Could not generate research strategy", totalFound: 0 });
        await storage.updateNonprofit(nonprofit.id, { discoveryStatus: "idle", lastDiscoveryRun: new Date(), lastDiscoveryGrantsFound: 0 } as any);
        clearInterval(heartbeat);
        res.end();
        return;
      }

      sendEvent("strategy", {
        queries: researchStrategy.search_queries.length,
        message: `Running ${researchStrategy.search_queries.length} targeted searches...`
      });

      if (closed) { clearInterval(heartbeat); res.end(); return; }

      const federalKeywords = [
        ...(nonprofit.matchingProfile?.primaryKeywords || []).slice(0, 5),
        ...(nonprofit.matchingProfile?.secondaryKeywords || []).slice(0, 3),
      ];
      if (federalKeywords.length === 0 && nonprofit.grantMatchingTerms?.length) {
        federalKeywords.push(...(nonprofit.grantMatchingTerms as string[]).slice(0, 5));
      }

      sendEvent("status", { message: "Searching federal grant databases...", phase: "federal" });

      const allFederalHits: GrantsGovSearchHit[] = [];
      const seenFederalIds = new Set<string>();
      for (const keyword of federalKeywords) {
        if (allFederalHits.length >= 40) break;
        const remaining = 40 - allFederalHits.length;
        const hits = await searchGrantsGov(keyword, Math.min(15, remaining));
        for (const hit of hits) {
          if (!seenFederalIds.has(hit.id) && allFederalHits.length < 40) {
            seenFederalIds.add(hit.id);
            allFederalHits.push(hit);
          }
        }
      }

      sendEvent("progress", {
        current: 0,
        total: researchStrategy.search_queries.length,
        message: `Found ${allFederalHits.length} federal opportunities. Starting web search...`,
        federalCount: allFederalHits.length,
      });

      if (closed) { clearInterval(heartbeat); res.end(); return; }

      let agentResults = await runAgentWebSearchStreaming(researchStrategy.search_queries, 10, (i, total, query) => {
        if (!closed) {
          sendEvent("progress", {
            current: i + 1,
            total,
            message: `Searching: "${query}"`,
            phase: "web_search",
          });
        }
      });

      if (agentResults.length < 5) {
        sendEvent("status", { message: "Supplementing with curated sources...", phase: "fallback" });
        const [allCuratedSources, aiSources] = await Promise.all([
          storage.getGrantSources(),
          generateRelevantSources(nonprofit),
        ]);
        const curatedSources = filterSourcesByProfile(allCuratedSources, nonprofit);
        const seenUrls = new Set(agentResults.map(r => r.url.split("?")[0].split("#")[0].toLowerCase()));

        for (const src of curatedSources) {
          if (src.enabled && src.url) {
            const normalizedUrl = src.url.split("?")[0].split("#")[0].toLowerCase();
            if (!seenUrls.has(normalizedUrl)) {
              seenUrls.add(normalizedUrl);
              agentResults.push({ url: src.url, title: src.name, snippet: `Grant source: ${src.name}`, sourceQuery: "curated" });
            }
          }
        }
        for (const src of aiSources) {
          if (src.url) {
            const normalizedUrl = src.url.split("?")[0].split("#")[0].toLowerCase();
            if (!seenUrls.has(normalizedUrl)) {
              seenUrls.add(normalizedUrl);
              agentResults.push({ url: src.url, title: src.name, snippet: `AI source: ${src.name}`, sourceQuery: src.searchQuery });
            }
          }
        }

        for (const query of researchStrategy.search_queries.slice(0, 10)) {
          if (agentResults.length >= 80) break;
          const webResults = await searchWebForGrants(query, 6);
          for (const r of webResults) {
            const normalizedUrl = r.url.split("?")[0].split("#")[0].toLowerCase();
            if (!seenUrls.has(normalizedUrl)) {
              seenUrls.add(normalizedUrl);
              agentResults.push({ ...r, sourceQuery: query });
            }
          }
        }
      }

      if (closed) { clearInterval(heartbeat); res.end(); return; }

      sendEvent("status", { message: `Analyzing ${allFederalHits.length} federal + ${agentResults.length} web pages...`, phase: "analyzing" });

      const existingGrants = await storage.getGrants();
      const existingGovIds = new Set(existingGrants.filter(g => g.grantsGovId).map(g => g.grantsGovId));
      const existingTitles = new Set(existingGrants.map(g => g.title.toLowerCase().trim()));
      const existingUrls = new Set(existingGrants.filter(g => g.url).map(g => g.url!.split("?")[0].split("#")[0].toLowerCase()));

      const federalGrants: any[] = [];
      for (const hit of allFederalHits) {
        if (existingGovIds.has(hit.id)) continue;
        let detail: GrantsGovOpportunityDetail | null = null;
        try { detail = await fetchGrantDetail(hit.id); } catch (err) { /* skip */ }
        const title = detail?.title || hit.title;
        const description = detail?.description || "";
        const eligibility = detail?.eligibility || "";
        const rawMin = detail?.awardFloor;
        const rawMax = detail?.awardCeiling;
        const amountMin = rawMin != null && !isNaN(Number(rawMin)) && Number(rawMin) > 0 ? Number(rawMin) : null;
        const amountMax = rawMax != null && !isNaN(Number(rawMax)) && Number(rawMax) > 0 ? Number(rawMax) : null;
        const closeDate = parseGrantsGovDate(detail?.closeDate || hit.closeDate);
        const agencyName = detail?.agencyName || hit.agencyName || hit.agencyCode;
        const focusAreas = (detail?.fundingCategories || [])
          .map((c: any) => {
            if (typeof c === "object" && c !== null) {
              const catId = c.id || c.code;
              return FUNDING_CATEGORY_MAP[catId] || c.description || c.name || null;
            }
            return FUNDING_CATEGORY_MAP[c] || (typeof c === "string" ? c : null);
          })
          .filter(Boolean);
        const descClean = description.replace(/<[^>]*>/g, " ").replace(/&[a-z]+;/gi, " ").slice(0, 2000);
        const grantUrl = `https://www.grants.gov/search-results-detail/${hit.id}`;
        federalGrants.push({
          title, funder: agencyName, amountMin, amountMax, deadline: closeDate,
          url: grantUrl, description: descClean || null, eligibility: eligibility || null,
          focusAreas: focusAreas.length > 0 ? focusAreas : null, funderType: "Government",
          source: "grants.gov", grantsGovId: hit.id,
          opportunityNumber: hit.number || detail?.number || null, agencyCode: hit.agencyCode || null,
        });
      }

      const allExtractedWeb = await agentAnalyzePages(agentResults, nonprofit, researchStrategy.red_flags);

      const allCandidates: any[] = [];
      const dedupeKeys = new Set<string>();

      for (const fg of federalGrants) {
        const key = fg.grantsGovId || fg.title.toLowerCase().trim();
        if (!dedupeKeys.has(key)) { dedupeKeys.add(key); allCandidates.push(fg); }
      }

      for (const wg of allExtractedWeb) {
        const titleKey = wg.title.toLowerCase().trim();
        const urlKey = wg.url ? wg.url.split("?")[0].split("#")[0].toLowerCase() : "";
        if (dedupeKeys.has(titleKey) || (urlKey && dedupeKeys.has(urlKey))) continue;
        if (existingTitles.has(titleKey) || (urlKey && existingUrls.has(urlKey))) continue;
        dedupeKeys.add(titleKey);
        if (urlKey) dedupeKeys.add(urlKey);

        const parseAmount = (val: string): number | null => {
          if (!val || val === "Not specified") return null;
          const match = val.replace(/[$,]/g, "").match(/(\d+)/);
          return match ? parseInt(match[1]) : null;
        };

        let deadlineDate: Date | null = null;
        if (wg.deadline && wg.deadline !== "Not specified") {
          const d = new Date(wg.deadline);
          if (!isNaN(d.getTime())) deadlineDate = d;
        }

        const funderType = wg.funderType === "corporate" ? "Private/Corporate"
          : wg.funderType === "foundation" ? "Foundation"
          : wg.funderType === "community_foundation" ? "Community"
          : wg.funderType === "government" ? "Government"
          : "Private/Corporate";

        allCandidates.push({
          title: wg.title, funder: wg.funder,
          amountMin: parseAmount(wg.amountMin), amountMax: parseAmount(wg.amountMax),
          deadline: deadlineDate, url: wg.url,
          description: wg.description || null,
          eligibility: wg.eligibility !== "Not specified" ? wg.eligibility : null,
          focusAreas: Array.isArray(wg.focusAreas) && wg.focusAreas.length > 0 ? wg.focusAreas : null,
          funderType, source: "web", grantsGovId: null, opportunityNumber: null, agencyCode: null,
          geographicScope: wg.geographicScope !== "unknown" ? wg.geographicScope : null,
          statesEligible: Array.isArray(wg.statesEligible) && wg.statesEligible.length > 0 ? wg.statesEligible : null,
          grantType: wg.grantType !== "unknown" ? wg.grantType : null,
          applicationUrl: wg.applicationUrl !== "Not specified" ? wg.applicationUrl : null,
        });
      }

      if (closed) { clearInterval(heartbeat); res.end(); return; }

      sendEvent("status", { message: `Scoring ${allCandidates.length} grant candidates...`, phase: "scoring" });

      const scoredCandidates: Array<{ candidate: any; quickResult: any }> = [];
      for (const candidate of allCandidates) {
        const quickResult = await calculateMultiFactorScore(
          {
            title: candidate.title, description: candidate.description,
            eligibility: candidate.eligibility, focusAreas: candidate.focusAreas,
            amountMin: candidate.amountMin, amountMax: candidate.amountMax,
            funder: candidate.funder, funderType: candidate.funderType,
            source: candidate.source,
            geographicScope: candidate.geographicScope || null,
            statesEligible: candidate.statesEligible || null,
          },
          nonprofit, true
        );
        if (quickResult.category !== "filtered") {
          scoredCandidates.push({ candidate, quickResult });
        }
      }

      scoredCandidates.sort((a, b) => b.quickResult.score - a.quickResult.score);
      const top50 = scoredCandidates.slice(0, 50);

      let newCount = 0;
      const savedGrants: any[] = [];

      for (const { candidate, quickResult } of top50) {
        const saved = await storage.createGrant({
          title: candidate.title, funder: candidate.funder,
          amountMin: candidate.amountMin && candidate.amountMin > 0 ? candidate.amountMin : null,
          amountMax: candidate.amountMax && candidate.amountMax > 0 ? candidate.amountMax : null,
          deadline: candidate.deadline, url: candidate.url,
          description: candidate.description, eligibility: candidate.eligibility,
          focusAreas: candidate.focusAreas, funderType: candidate.funderType,
          matchScore: quickResult.score, matchCategory: quickResult.category,
          matchRationale: quickResult.rationale, scoreBreakdown: quickResult.breakdown,
          geographicScope: candidate.geographicScope || null,
          statesEligible: candidate.statesEligible || null,
          grantType: candidate.grantType || null,
          applicationUrl: candidate.applicationUrl || null,
          source: candidate.source,
          grantsGovId: candidate.grantsGovId || null,
          opportunityNumber: candidate.opportunityNumber || null,
          agencyCode: candidate.agencyCode || null,
          status: "discovered",
        });

        savedGrants.push(saved);
        newCount++;

        if (!closed) {
          sendEvent("grant_found", {
            grant: saved,
            count: newCount,
          });
        }
      }

      if (top50.length > 0) {
        sendEvent("status", { message: "Running AI-powered deep scoring...", phase: "ai_scoring" });

        const topForAI = savedGrants
          .sort((a: any, b: any) => (b.matchScore || 0) - (a.matchScore || 0))
          .slice(0, 25);

        if (topForAI.length > 0) {
          const aiScores = await batchScoreGrantsWithAI(topForAI, nonprofit);
          for (const [grantId, aiResult] of Array.from(aiScores.entries())) {
            const existingGrant = savedGrants.find((g: any) => g.id === grantId);
            if (existingGrant) {
              await storage.updateGrant(grantId, {
                matchScore: aiResult.score,
                matchCategory: aiResult.category,
                matchRationale: aiResult.rationale,
                scoreBreakdown: aiResult.breakdown,
              });
              existingGrant.matchScore = aiResult.score;
              existingGrant.matchCategory = aiResult.category;
              existingGrant.matchRationale = aiResult.rationale;
              existingGrant.scoreBreakdown = aiResult.breakdown;

              if (!closed && aiResult.score >= 70) {
                sendEvent("grant_updated", { grant: existingGrant });
              }
            }
          }
        }
      }

      const highPriorityGrants = savedGrants.filter((g: any) => g.matchScore >= 70);
      if (highPriorityGrants.length > 0) {
        await storage.createNotification({
          nonprofitId: nonprofit.id,
          grantId: highPriorityGrants[0].id,
          type: "high_priority_grants",
          title: `${highPriorityGrants.length} strong grant match${highPriorityGrants.length !== 1 ? "es" : ""} found`,
          message: `Discovery found ${highPriorityGrants.length} grants scoring 70+. Top match: "${highPriorityGrants[0].title}" (${highPriorityGrants[0].matchScore}%)`,
          read: false,
        });
      }

      const scoreDist = {
        perfect: savedGrants.filter((g: any) => g.matchScore >= 85).length,
        strong: savedGrants.filter((g: any) => g.matchScore >= 70 && g.matchScore < 85).length,
        worth: savedGrants.filter((g: any) => g.matchScore >= 50 && g.matchScore < 70).length,
        longshot: savedGrants.filter((g: any) => g.matchScore < 50).length,
      };

      await storage.updateNonprofit(nonprofit.id, {
        discoveryStatus: "idle",
        lastDiscoveryRun: new Date(),
        lastDiscoveryGrantsFound: newCount,
        lastDiscoveryError: null,
      } as any);

      sendEvent("complete", {
        message: `Discovery complete! Found ${newCount} grants.`,
        totalFound: newCount,
        scoreDistribution: scoreDist,
        searchQueries: researchStrategy.search_queries,
        sourcesUsed: [...new Set(researchStrategy.expected_sources)],
      });

    } catch (e: any) {
      console.error("Streaming discovery error:", e);
      sendEvent("error", { message: e.message });
      try {
        const nonprofit = await storage.getNonprofit();
        if (nonprofit) {
          await storage.updateNonprofit(nonprofit.id, {
            discoveryStatus: "error",
            lastDiscoveryError: e.message,
            lastDiscoveryRun: new Date(),
          } as any);
        }
      } catch { /* ignore */ }
    } finally {
      clearInterval(heartbeat);
      res.end();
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
