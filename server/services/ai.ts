import { anthropic } from "../config";
import { STOPWORDS } from "./scoring";
import { scrapeGrantPage } from "./scraping";
import { searchWebForGrants } from "./search";

export async function generateSmartSearchQueries(nonprofit: any): Promise<string[]> {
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

export function generateFallbackQueries(nonprofit: any): string[] {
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

export async function generateMatchingProfile(nonprofit: any): Promise<any> {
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

export async function generatePrivateGrantQueries(nonprofit: any): Promise<string[]> {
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

export interface TargetedQuery {
  query: string;
  tier: "high" | "medium" | "low";
  source: "federal" | "web" | "both";
}

export async function generateTargetedSearchQueries(nonprofit: any): Promise<TargetedQuery[]> {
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

export interface RelevantSource {
  name: string;
  searchQuery: string;
  url?: string;
  category: "foundation" | "corporate" | "government" | "community";
}

export function filterSourcesByProfile(sources: any[], nonprofit: any): any[] {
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

export async function generateRelevantSources(nonprofit: any): Promise<RelevantSource[]> {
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

export async function extractGrantsFromSearchResults(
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

export interface ResearchStrategy {
  search_queries: string[];
  red_flags: string[];
  expected_sources: string[];
}

export async function generateResearchStrategy(nonprofit: any): Promise<ResearchStrategy> {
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

export const CURATED_GRANT_SOURCES = [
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

export const FLORIDA_GRANT_SOURCES = [
  { searchTerms: ["Florida community foundation grant nonprofit"] },
  { searchTerms: ["Miami Foundation grant nonprofit"] },
  { searchTerms: ["Florida Fish Wildlife Conservation grant"] },
  { searchTerms: ["Florida Division of Cultural Affairs grant"] },
  { searchTerms: ["Florida state grant nonprofit 2025 2026"] },
  { searchTerms: ["Miami-Dade County grant nonprofit program"] },
  { searchTerms: ["South Florida community foundation grant"] },
];
