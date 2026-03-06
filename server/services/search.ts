import * as cheerio from "cheerio";
import { anthropic } from "../config";
import { scrapeGrantPage } from "./scraping";
import { STOPWORDS, isSubstantiveWord, sanitizeNumber } from "./scoring";

export const GRANTS_GOV_SEARCH_URL = "https://api.grants.gov/v1/api/search2";
export const GRANTS_GOV_DETAIL_URL = "https://api.grants.gov/v1/api/fetchOpportunity";

export const FUNDING_CATEGORY_MAP: Record<string, string> = {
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

export const ELIGIBILITY_MAP: Record<string, string> = {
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

export interface GrantsGovSearchHit {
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

export interface GrantsGovOpportunityDetail {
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

export async function searchGrantsGov(keyword: string, rows: number = 25): Promise<GrantsGovSearchHit[]> {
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

export async function fetchGrantDetail(opportunityId: string): Promise<GrantsGovOpportunityDetail | null> {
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

export function parseGrantsGovDate(dateStr: string): Date | null {
  if (!dateStr) return null;
  const parts = dateStr.split("/");
  if (parts.length === 3) {
    return new Date(`${parts[2]}-${parts[0].padStart(2, "0")}-${parts[1].padStart(2, "0")}T23:59:59Z`);
  }
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? null : d;
}

export async function searchWebForGrants(query: string, maxResults: number = 10): Promise<Array<{title: string; url: string; snippet: string}>> {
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

export interface AgentSearchResult {
  url: string;
  title: string;
  snippet: string;
  sourceQuery: string;
}

export async function runAgentWebSearch(queries: string[], maxResultsPerQuery: number = 10): Promise<AgentSearchResult[]> {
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

export async function runAgentWebSearchStreaming(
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

export async function agentAnalyzePages(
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
