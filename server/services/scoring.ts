import { anthropic } from "../config";

export function classifyEdit(original: string, edited: string): string {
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

export const RED_FLAG_PHRASES = [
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

export const BENEFICIARY_INCOMPATIBLES = [
  { grantPop: "researchers", nonprofitExcludes: ["youth", "families", "general public", "recreational boaters", "students"] },
  { grantPop: "universities", nonprofitExcludes: ["youth", "families", "community", "recreational boaters"] },
  { grantPop: "small businesses", nonprofitExcludes: ["individuals", "families", "youth", "students"] },
  { grantPop: "government entities", nonprofitExcludes: ["community", "individuals", "families"] },
  { grantPop: "military personnel", nonprofitExcludes: ["civilians", "youth", "families", "recreational boaters"] },
  { grantPop: "commercial entities", nonprofitExcludes: ["nonprofit sector", "community", "individuals"] },
  { grantPop: "law enforcement", nonprofitExcludes: ["youth", "families", "recreational boaters", "students"] },
  { grantPop: "tribal nations", nonprofitExcludes: ["recreational boaters", "students"] },
];

export const US_STATE_ABBREVIATIONS: Record<string, string> = {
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

export const ADJACENT_STATES: Record<string, string[]> = {
  "FL": ["GA", "AL"], "GA": ["FL", "AL", "TN", "NC", "SC"], "AL": ["FL", "GA", "TN", "MS"],
  "NY": ["NJ", "CT", "MA", "VT", "PA"], "CA": ["OR", "NV", "AZ"], "TX": ["NM", "OK", "AR", "LA"],
  "PA": ["NY", "NJ", "DE", "MD", "WV", "OH"], "OH": ["PA", "WV", "KY", "IN", "MI"],
  "IL": ["WI", "IN", "KY", "MO", "IA"], "MI": ["OH", "IN", "WI"],
};

export const STOPWORDS = new Set([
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

export function normalizeStateToAbbr(area: string): string | null {
  const lower = area.toLowerCase().trim();
  if (lower.length === 2 && Object.values(US_STATE_ABBREVIATIONS).includes(lower.toUpperCase())) {
    return lower.toUpperCase();
  }
  for (const [name, abbr] of Object.entries(US_STATE_ABBREVIATIONS)) {
    if (lower.includes(name) || lower === abbr.toLowerCase()) return abbr;
  }
  return null;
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

export function isSubstantiveWord(word: string): boolean {
  return word.length > 3 && !STOPWORDS.has(word.toLowerCase());
}

export function isSpecificWord(word: string): boolean {
  return isSubstantiveWord(word) && !GENERIC_GRANT_WORDS.has(word.toLowerCase());
}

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

export function applyHardFilters(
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

export function scoreKeywordMatch(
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

export function scoreGeography(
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

export function scoreFundingFit(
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

export function scoreSuccessProbability(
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

export async function scoreMissionAlignment(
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

export async function calculateMultiFactorScore(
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

export async function batchScoreGrantsWithAI(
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

export function sanitizeNumber(val: any): number | null {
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
