import type { Express } from "express";
import { storage } from "../storage";
import { anthropic } from "../config";
import { calculateMultiFactorScore, batchScoreGrantsWithAI } from "../services/scoring";
import {
  searchGrantsGov,
  fetchGrantDetail,
  parseGrantsGovDate,
  searchWebForGrants,
  runAgentWebSearch,
  runAgentWebSearchStreaming,
  agentAnalyzePages,
  FUNDING_CATEGORY_MAP,
  type GrantsGovSearchHit,
  type GrantsGovOpportunityDetail,
} from "../services/search";
import {
  generateSmartSearchQueries,
  generateFallbackQueries,
  generatePrivateGrantQueries,
  generateTargetedSearchQueries,
  generateResearchStrategy,
  extractGrantsFromSearchResults,
  generateRelevantSources,
  filterSourcesByProfile,
  CURATED_GRANT_SOURCES,
  FLORIDA_GRANT_SOURCES,
} from "../services/ai";

export function registerDiscoveryRoutes(app: Express) {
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
}
