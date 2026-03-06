import type { Express } from "express";
import { storage } from "../storage";
import { z } from "zod";
import { anthropic } from "../config";
import { scrapeGrantPage } from "../services/scraping";
import { calculateMultiFactorScore } from "../services/scoring";

export function registerGrantSourceRoutes(app: Express) {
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
}
