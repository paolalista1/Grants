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

async function claudeScoreGrants(
  grants: Array<{ id: number; title: string; description?: string | null; matchScore: number }>,
  nonprofit: any
): Promise<Map<number, { aiScore: number; aiRationale: string }>> {
  const results = new Map<number, { aiScore: number; aiRationale: string }>();

  if (grants.length === 0) return results;

  const profileSummary = [
    nonprofit.mission ? `Mission: ${nonprofit.mission}` : "",
    nonprofit.programs?.length ? `Programs: ${nonprofit.programs.map((p: any) => `${p.name}: ${p.description}`).join("; ")}` : "",
    nonprofit.serviceArea?.length ? `Service area: ${nonprofit.serviceArea.join(", ")}` : "",
    nonprofit.annualBudget ? `Annual budget: $${nonprofit.annualBudget.toLocaleString()}` : "",
    nonprofit.grantMatchingTerms?.length ? `Key interests: ${nonprofit.grantMatchingTerms.slice(0, 20).join(", ")}` : "",
  ].filter(Boolean).join("\n");

  const grantsWithContent = grants.filter(g => g.title && (g.description || "").length > 20);
  if (grantsWithContent.length === 0) return results;

  const grantSummaries = grantsWithContent.map(g => ({
    id: g.id,
    title: g.title,
    description: (g.description || "").slice(0, 500),
  }));

  try {
    const response = await anthropic.messages.create({
      model: "claude-sonnet-4-5",
      max_tokens: 4096,
      messages: [{
        role: "user",
        content: `You are a nonprofit grant matching expert. Score how well each grant opportunity matches this nonprofit.

NONPROFIT PROFILE:
${profileSummary}

GRANT OPPORTUNITIES:
${grantSummaries.map(g => `[ID:${g.id}] ${g.title}\n${g.description}`).join("\n\n")}

For each grant, provide:
- A relevance score from 0-100 (be honest — only truly relevant grants should score above 60)
- A brief 1-2 sentence rationale explaining WHY it does or doesn't match

Key scoring criteria:
- 80-100: Grant directly funds the type of work this nonprofit does
- 60-79: Grant is somewhat relevant, nonprofit could make a competitive case
- 40-59: Tangentially related, would require stretching to apply
- 0-39: Not a good fit, different field or population

Return ONLY a JSON array with objects: [{"id": number, "score": number, "rationale": "string"}, ...]`
      }],
    });

    const text = response.content[0].type === "text" ? response.content[0].text : "";
    const jsonMatch = text.match(/\[[\s\S]*\]/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item.id && typeof item.score === "number" && item.rationale) {
            results.set(item.id, {
              aiScore: Math.max(0, Math.min(100, Math.round(item.score))),
              aiRationale: item.rationale,
            });
          }
        }
      }
    }
    console.log(`Claude scored ${results.size} grants`);
  } catch (err: any) {
    console.error(`Claude grant scoring failed: ${err.message}`);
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
      awardCeiling: sanitizeNumber(synopsis.awardCeiling),
      awardFloor: sanitizeNumber(synopsis.awardFloor),
      estimatedFunding: sanitizeNumber(synopsis.estimatedFunding),
      expectedAwards: sanitizeNumber(synopsis.expectedNumberAwards),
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

function computeMatchScore(
  grant: { title: string; description?: string | null; eligibility?: string | null; focusAreas?: string[] | null; amountMin?: number | null; amountMax?: number | null },
  nonprofit: { mission?: string | null; grantMatchingTerms?: string[] | null; serviceArea?: string[] | null; preferredGrantMin?: number | null; preferredGrantMax?: number | null; excludeKeywords?: string[] | null; programs?: any; annualBudget?: number | null }
): { score: number; rationale: string; category: string } {
  const reasons: string[] = [];
  let totalPoints = 0;
  let maxPoints = 0;

  const grantText = [grant.title, grant.description, grant.eligibility].filter(Boolean).join(" ").toLowerCase();
  const grantFocusLower = (grant.focusAreas || []).map(a => (typeof a === "string" ? a : String(a)).toLowerCase());

  const terms = (nonprofit.grantMatchingTerms || [])
    .map((t: string) => t.toLowerCase())
    .filter((t: string) => {
      if (/^[A-Z][a-z]+ [A-Z][a-z]+$/i.test(t)) return false;
      const words = t.split(/\s+/).filter(isSubstantiveWord);
      return words.length > 0;
    });

  if (terms.length > 0) {
    maxPoints += 40;
    let matchedTerms = 0;
    const matched: string[] = [];
    for (const term of terms) {
      const isMultiWord = term.split(/\s+/).length >= 2;
      if (isMultiWord) {
        if (grantText.includes(term) || grantFocusLower.some(a => a.includes(term) || term.includes(a))) {
          matchedTerms += 2;
          if (matched.length < 8) matched.push(term);
        }
      } else {
        if (isSubstantiveWord(term) && (grantText.includes(term) || grantFocusLower.some(a => a.includes(term)))) {
          matchedTerms++;
          if (matched.length < 8) matched.push(term);
        }
      }
    }
    const termScore = Math.min(40, Math.round((matchedTerms / Math.min(terms.length, 20)) * 40));
    totalPoints += termScore;
    if (matched.length > 0) {
      reasons.push(`${matched.length} matching term${matched.length > 1 ? "s" : ""}: ${matched.join(", ")}`);
    } else {
      reasons.push("No direct keyword matches");
    }
  }

  if (nonprofit.mission) {
    maxPoints += 25;
    const missionWords = nonprofit.mission.toLowerCase().split(/\s+/).filter(isSubstantiveWord);
    const uniqueMissionWords = Array.from(new Set(missionWords));
    let missionOverlap = 0;
    for (const word of uniqueMissionWords) {
      if (grantText.includes(word)) missionOverlap++;
    }
    const missionScore = uniqueMissionWords.length > 0
      ? Math.min(25, Math.round((missionOverlap / Math.min(uniqueMissionWords.length, 15)) * 25))
      : 0;
    totalPoints += missionScore;
    if (missionScore >= 15) {
      reasons.push("Strong mission alignment");
    } else if (missionScore >= 8) {
      reasons.push("Moderate mission alignment");
    } else {
      reasons.push("Weak mission alignment");
    }
  }

  if (nonprofit.programs && Array.isArray(nonprofit.programs) && nonprofit.programs.length > 0) {
    maxPoints += 15;
    let programMatch = 0;
    const matchedPrograms: string[] = [];
    for (const prog of nonprofit.programs) {
      const progName = (prog.name || "").toLowerCase();
      const progDesc = (prog.description || "").toLowerCase();

      if (progName && progName.split(/\s+/).length >= 2 && grantText.includes(progName)) {
        programMatch++;
        matchedPrograms.push(prog.name);
      } else if (progDesc) {
        const progWords = progDesc.split(/\s+/).filter((w: string) => isSubstantiveWord(w));
        const overlap = progWords.filter((w: string) => grantText.includes(w)).length;
        const ratio = progWords.length > 0 ? overlap / progWords.length : 0;
        if (overlap >= 4 && ratio >= 0.3) {
          programMatch++;
          matchedPrograms.push(prog.name);
        }
      }
    }
    const progScore = Math.min(15, Math.round((programMatch / nonprofit.programs.length) * 15));
    totalPoints += progScore;
    if (matchedPrograms.length > 0) {
      reasons.push(`Programs align: ${matchedPrograms.slice(0, 3).join(", ")}`);
    }
  }

  if (nonprofit.preferredGrantMin || nonprofit.preferredGrantMax) {
    maxPoints += 10;
    const gMin = grant.amountMin || 0;
    const gMax = grant.amountMax || gMin;
    const pMin = nonprofit.preferredGrantMin || 0;
    const pMax = nonprofit.preferredGrantMax || pMin * 3;
    if (gMax > 0) {
      const overlaps = gMin <= pMax && gMax >= pMin;
      if (overlaps) {
        totalPoints += 10;
        reasons.push("Grant amount fits your preferred range");
      } else if (gMin > pMax) {
        totalPoints += 2;
        reasons.push("Grant amount exceeds your preferred range");
      } else {
        totalPoints += 3;
        reasons.push("Grant amount below your preferred range");
      }
    }
  }

  if (nonprofit.serviceArea && nonprofit.serviceArea.length > 0) {
    maxPoints += 10;
    const serviceAreasLower = nonprofit.serviceArea.map((a: string) => a.toLowerCase());
    const areaMatch = serviceAreasLower.some((area: string) =>
      grantText.includes(area) || area === "national" || area === "nationwide"
    );
    if (areaMatch || grantText.includes("national") || grantText.includes("nationwide") || !grantText.match(/\b(state|county|city|region|local)\b/)) {
      totalPoints += 10;
      reasons.push("Service area compatible");
    } else {
      totalPoints += 3;
      reasons.push("May have geographic restrictions");
    }
  }

  if (nonprofit.excludeKeywords && nonprofit.excludeKeywords.length > 0) {
    const excludeLower = nonprofit.excludeKeywords.map((k: string) => k.toLowerCase());
    const excluded = excludeLower.filter((k: string) => grantText.includes(k));
    if (excluded.length > 0) {
      totalPoints = Math.max(0, totalPoints - 20);
      reasons.push(`Contains excluded terms: ${excluded.join(", ")}`);
    }
  }

  const finalMax = Math.max(maxPoints, 1);
  const rawScore = Math.round((totalPoints / finalMax) * 100);
  const score = Math.max(0, Math.min(100, rawScore));

  let category: string;
  if (score >= 85) category = "perfect";
  else if (score >= 70) category = "strong";
  else if (score >= 50) category = "worth";
  else category = "longshot";

  return { score, rationale: reasons.join(". ") + ".", category };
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

async function extractGrantsFromSearchResults(
  searchResults: Array<{title: string; url: string; snippet: string}>,
  nonprofit: any
): Promise<Array<{title: string; funder: string; url: string; description: string; amount: string; deadline: string; matchScore: number; matchRationale: string}>> {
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
  ].filter(Boolean).join("\n");

  try {
    const response = await anthropic.messages.create({
      model: "claude-sonnet-4-5",
      max_tokens: 4096,
      messages: [{
        role: "user",
        content: `You are a nonprofit grant expert. Analyze these web pages and extract any REAL grant/funding opportunities that are relevant to this nonprofit. Only include ACTUAL grant programs with real details — do not invent or hallucinate grants.

NONPROFIT PROFILE:
${profileSummary}

WEB PAGES SCRAPED:
${scrapedPages.map((p, i) => `--- PAGE ${i + 1} ---\nURL: ${p.url}\nTitle: ${p.title}\nSearch Result: ${p.searchTitle} - ${p.searchSnippet}\nContent: ${p.content}`).join("\n\n")}

For each REAL grant opportunity you find, extract:
- title: The name of the grant program
- funder: Who provides the grant (company, foundation, etc.)
- url: The URL where it was found
- description: Brief description of what the grant funds (use info from the page, don't make things up)
- amount: Grant amount if mentioned (or "Not specified")
- deadline: Application deadline if mentioned (or "Not specified")
- matchScore: 0-100 score of how relevant this grant is to the nonprofit
- matchRationale: 1-2 sentences explaining why this is or isn't a good match

IMPORTANT:
- Only extract grants that ACTUALLY exist on the scraped pages
- Do NOT invent grant programs
- If a page is just an article about grants or a list of tips, skip it
- Be strict: only real, active grant/funding opportunities
- If no real grants are found, return an empty array

Return ONLY a JSON array: [{"title": "...", "funder": "...", "url": "...", "description": "...", "amount": "...", "deadline": "...", "matchScore": 0, "matchRationale": "..."}, ...]`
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

        const { score, rationale, category } = computeMatchScore(
          { title, description: descClean, eligibility, focusAreas, amountMin, amountMax },
          nonprofit
        );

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
          matchScore: score,
          matchCategory: category,
          matchRationale: rationale,
          source: "grants.gov",
          grantsGovId: hit.id,
          opportunityNumber: hit.number || detail?.number || null,
          agencyCode: hit.agencyCode || null,
          status: "discovered",
        });

        savedGrants.push(grant);
        newCount++;
      }

      console.log(`Step 4: Claude AI scoring top ${Math.min(savedGrants.length, 30)} grants...`);
      const topGrants = savedGrants
        .sort((a: any, b: any) => (b.matchScore || 0) - (a.matchScore || 0))
        .slice(0, 30);

      if (topGrants.length > 0) {
        const aiScores = await claudeScoreGrants(topGrants, nonprofit);

        for (const [grantId, aiResult] of aiScores) {
          const existingGrant = savedGrants.find((g: any) => g.id === grantId);
          if (existingGrant) {
            const keywordScore = existingGrant.matchScore || 0;
            const blendedScore = Math.round(keywordScore * 0.3 + aiResult.aiScore * 0.7);
            let blendedCategory: string;
            if (blendedScore >= 85) blendedCategory = "perfect";
            else if (blendedScore >= 70) blendedCategory = "strong";
            else if (blendedScore >= 50) blendedCategory = "worth";
            else blendedCategory = "longshot";

            await storage.updateGrant(grantId, {
              matchScore: blendedScore,
              matchCategory: blendedCategory,
              matchRationale: aiResult.aiRationale,
            });

            existingGrant.matchScore = blendedScore;
            existingGrant.matchCategory = blendedCategory;
            existingGrant.matchRationale = aiResult.aiRationale;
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

      console.log("Private Discovery Step 1: Generating search queries...");
      const searchQueries = await generatePrivateGrantQueries(nonprofit);
      if (searchQueries.length === 0) {
        return res.json({ message: "Could not generate search queries", newGrants: 0, searchQueries: [], scoreDistribution: { perfect: 0, strong: 0, worth: 0, longshot: 0 } });
      }
      console.log(`Generated ${searchQueries.length} private grant search queries:`, searchQueries);

      console.log("Private Discovery Step 2: Searching the web...");
      const allSearchResults: Array<{title: string; url: string; snippet: string}> = [];
      const seenUrls = new Set<string>();
      for (const query of searchQueries) {
        const results = await searchWebForGrants(query, 8);
        for (const r of results) {
          const normalizedUrl = r.url.split("?")[0].split("#")[0].toLowerCase();
          if (!seenUrls.has(normalizedUrl)) {
            seenUrls.add(normalizedUrl);
            allSearchResults.push(r);
          }
        }
      }
      console.log(`Found ${allSearchResults.length} unique web pages to analyze`);

      console.log("Private Discovery Step 3: Scraping and extracting grants with AI...");
      const batchSize = 15;
      const allExtracted: Array<{title: string; funder: string; url: string; description: string; amount: string; deadline: string; matchScore: number; matchRationale: string}> = [];
      for (let i = 0; i < allSearchResults.length; i += batchSize) {
        const batch = allSearchResults.slice(i, i + batchSize);
        const extracted = await extractGrantsFromSearchResults(batch, nonprofit);
        allExtracted.push(...extracted);
      }
      console.log(`AI extracted ${allExtracted.length} private grant opportunities`);

      let newCount = 0;
      const savedGrants: any[] = [];
      const seenTitles = new Set<string>();

      for (const grant of allExtracted) {
        const titleKey = grant.title.toLowerCase().trim();
        if (seenTitles.has(titleKey)) continue;
        seenTitles.add(titleKey);

        const existingGrants = await storage.getGrants();
        const alreadyExists = existingGrants.some(
          (g: any) => g.url === grant.url || g.title.toLowerCase() === titleKey
        );
        if (alreadyExists) continue;

        const amountMatch = grant.amount?.match(/\$?([\d,]+)/);
        const amountMax = amountMatch ? parseInt(amountMatch[1].replace(/,/g, "")) : null;

        let deadlineDate: Date | null = null;
        if (grant.deadline && grant.deadline !== "Not specified") {
          const d = new Date(grant.deadline);
          if (!isNaN(d.getTime())) deadlineDate = d;
        }

        let matchCategory: string;
        const score = Math.max(0, Math.min(100, grant.matchScore));
        if (score >= 85) matchCategory = "perfect";
        else if (score >= 70) matchCategory = "strong";
        else if (score >= 50) matchCategory = "worth";
        else matchCategory = "longshot";

        const saved = await storage.createGrant({
          title: grant.title,
          funder: grant.funder,
          amountMin: null,
          amountMax: amountMax && amountMax > 0 ? amountMax : null,
          deadline: deadlineDate,
          url: grant.url,
          description: grant.description || null,
          eligibility: null,
          focusAreas: null,
          funderType: "Private/Corporate",
          matchScore: score,
          matchCategory,
          matchRationale: grant.matchRationale,
          source: "web",
          grantsGovId: null,
          opportunityNumber: null,
          agencyCode: null,
          status: "discovered",
        });

        savedGrants.push(saved);
        newCount++;
      }

      const scoreDist = {
        perfect: savedGrants.filter((g: any) => g.matchScore >= 85).length,
        strong: savedGrants.filter((g: any) => g.matchScore >= 70 && g.matchScore < 85).length,
        worth: savedGrants.filter((g: any) => g.matchScore >= 50 && g.matchScore < 70).length,
        longshot: savedGrants.filter((g: any) => g.matchScore < 50).length,
      };

      console.log(`Private discovery complete. Found ${newCount} grants: ${scoreDist.perfect} perfect, ${scoreDist.strong} strong, ${scoreDist.worth} worth, ${scoreDist.longshot} longshot`);

      res.json({
        message: `Discovered ${newCount} grants from private/corporate sources`,
        totalSearched: allSearchResults.length,
        newGrants: newCount,
        alreadyExisted: 0,
        searchQueries,
        scoreDistribution: scoreDist,
        grants: savedGrants,
      });
    } catch (e: any) {
      console.error("Private grant discovery error:", e);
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

      for (const grant of allGrants) {
        const { score, rationale, category } = computeMatchScore(
          {
            title: grant.title,
            description: grant.description,
            eligibility: grant.eligibility,
            focusAreas: grant.focusAreas,
            amountMin: grant.amountMin,
            amountMax: grant.amountMax,
          },
          nonprofit
        );

        await storage.updateGrant(grant.id, {
          matchScore: score,
          matchCategory: category,
          matchRationale: rationale,
        });
        updated++;
      }

      res.json({ message: `Re-scored ${updated} grants against your current profile`, updated });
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
        ? `Organization: ${nonprofit.name}\nEIN: ${nonprofit.ein || "N/A"}\nMission: ${nonprofit.mission || "N/A"}\nFounded: ${nonprofit.founded || "N/A"}\nAnnual Budget: $${nonprofit.annualBudget || "N/A"}\nGrant-Matching Terms: ${nonprofit.grantMatchingTerms?.join(", ") || "N/A"}\nService Area: ${nonprofit.serviceArea?.join(", ") || "N/A"}`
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
