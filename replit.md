# GrantFlow - Grant Discovery & Auto-Application Platform

## Overview
A fully autonomous Grant Discovery & Auto-Application Platform for nonprofits. Users upload documents once, and the system handles grant matching, scoring, and application generation using AI (Claude).

## Tech Stack
- **Frontend**: React + TypeScript + Tailwind CSS + shadcn/ui + FullCalendar.js
- **Backend**: Node.js/Express
- **Database**: PostgreSQL (Drizzle ORM)
- **AI**: Anthropic Claude via Replit AI Integrations
- **File Processing**: multer (upload), pdf-parse (PDFs), mammoth (Word docs)

## Project Structure
```
client/src/
  pages/
    dashboard.tsx       - Main dashboard with stats, top grants, deadlines
    calendar-view.tsx   - FullCalendar view of grant deadlines
    grants.tsx          - Grant list with filtering, batch selection
    applications.tsx    - Application management, review, editing
    profile.tsx         - Nonprofit profile setup
    documents.tsx       - Document upload for AI profile extraction
  components/
    app-sidebar.tsx     - Sidebar navigation
    notification-bell.tsx - Notification bell with unread count badge and popover list
    theme-toggle.tsx    - Dark/light mode toggle
  lib/
    constants.ts        - Match categories, formatters, focus areas
    theme-provider.tsx  - Theme context provider

server/
  index.ts              - Express server setup
  routes.ts             - All API endpoints (REST + SSE streaming)
  storage.ts            - Database storage layer (IStorage interface)
  cron.ts               - Background grant discovery cron (runs every 12 hours at 2 AM/PM)
  db.ts                 - Database connection
  seed.ts               - Sample seed data

shared/
  schema.ts             - Drizzle schema: nonprofits, grants, documents, applications, notifications, answer_library
```

## API Endpoints
- `GET/POST /api/nonprofit` - Nonprofit profile CRUD
- `PATCH /api/nonprofit/:id` - Update profile
- `POST /api/nonprofit/regenerate-matching-profile` - Regenerate hierarchical matching profile
- `GET/POST /api/grants` - List/create grants
- `GET /api/grants/:id` - Single grant
- `POST /api/grants/discover-targeted` - AI Research Agent discovery (generates research strategy, uses Claude web search + Grants.gov)
- `POST /api/grants/discover` - Legacy federal grant discovery (Grants.gov)
- `POST /api/grants/discover-private` - Legacy private/corporate grant discovery
- `POST /api/grants/rescore` - Re-score all grants with multi-factor scoring
- `GET /api/grants/:id/feedback` - Get feedback for a grant
- `POST /api/grants/:id/feedback` - Submit feedback (thumbs up/down)
- `GET /api/grant-sources` - List curated grant sources
- `POST /api/grant-sources` - Add custom grant source
- `POST /api/grant-sources/ingest` - Scrape URL, extract funder info, add to sources
- `POST /api/grant-sources/seed` - Seed 127+ curated grant sources across all categories
- `DELETE /api/grant-sources/:id` - Remove grant source
- `GET/POST /api/documents` - List/upload documents
- `POST /api/documents/upload` - File upload (multipart)
- `POST /api/documents/extract-profile` - AI profile extraction
- `GET/POST /api/applications` - List/create applications
- `PATCH /api/applications/:id` - Update application
- `POST /api/applications/generate` - AI application generation
- `GET /api/applications/:id/download` - Download as text
- `GET/POST /api/answer-library` - List/create answer library entries
- `PATCH /api/answer-library/:id` - Update answer library entry
- `DELETE /api/answer-library/:id` - Delete answer library entry
- `POST /api/answer-library/seed-from-profile` - Auto-populate library from profile data
- `POST /api/applications/:id/refine` - AI quick action refinement on individual responses
- `GET /api/dashboard/stats` - Dashboard statistics
- `GET /api/grants/discover-stream` - SSE streaming endpoint for real-time grant discovery
- `GET /api/notifications` - List notifications with unread count
- `POST /api/notifications/mark-read/:id` - Mark single notification as read
- `POST /api/notifications/mark-all-read` - Mark all notifications as read
- `GET /api/discovery/status` - Get current discovery status (idle/running/error)

## Key Features
1. **Document Upload & AI Profile Building** - Upload nonprofit docs, AI extracts profile using VERBATIM language from documents (never paraphrases)
2. **Verbatim Extraction** - Mission statement, programs, narratives all copied word-for-word from source documents. Focus areas extracted from actual document content, not limited to preset categories.
3. **Website & Instagram Scraping** - Profile page has website URL and Instagram fields. Website is scraped thoroughly (homepage + up to 10 subpages including /about, /mission, /boater-safety, /advocacy-legislation, /blu-crew, /scholarship, etc.). Website mission statement ALWAYS takes priority over 990 form.
   - Website scraper stores structured data in `websiteData` JSONB column (title, metaDescription, pages with path + snippet, scrapedAt) + `websiteScrapedAt` timestamp
   - "Latest from Website" card on profile page shows site title, meta description, list of scraped pages with content snippets, and standalone "Refresh" button
   - Instagram scraper uses `i.instagram.com` mobile API via curl (bypasses TLS fingerprinting) to get bio, followers, last 5 posts with verbatim captions, timestamps, and engagement metrics
   - "Latest from Instagram" card on profile page shows bio, follower/post count badges, and all recent posts with full captions
   - Separate "Refresh" buttons for both website and Instagram update only their respective data without re-running AI extraction
   - Instagram data stored in `instagramData` JSONB column + `instagramScrapedAt` timestamp
4. **Grant-Matching Terms** - Single combined field (was separate "Focus Areas" + "Include Keywords") — AI extracts 100+ terms from documents including focus areas, cause areas, legislation names (Lucy's Law), program names (bLU CREW, Jr. CREW Camp), partner organizations, and industry terms. All used for grant matching.
5. **Narrative Blocks** - Extracted advocacy/policy, partnerships, impact, programs overview, and organizational history shown on profile page
6. **Grant Dashboard** - Stats, top matches, upcoming deadlines
7. **Calendar View** - FullCalendar with color-coded grant deadlines
8. **Grant Filtering** - Search, score slider, focus areas, funder type, source type (Government/Foundation/Corporate/Community), deadline filters
9. **Batch Application Generation** - Select multiple grants, generate applications via Claude
10. **Application Review** - Edit generated responses, change status, download. Copy-to-clipboard per response, "Open Grant Application" link when grant has applicationUrl, outcome feedback panel for submitted apps (Awarded/Rejected with optional learning feedback), success insights bar showing win rates by funder type
11. **AI Research Agent Discovery** - Single "AI Grant Discovery" button launches an autonomous AI research agent that: (1) Generates a comprehensive research strategy with 15-20 targeted web search queries, red flags to avoid, and expected sources, (2) Uses Claude's built-in web search tool to search the entire web (not just curated sources), (3) Analyzes each promising page to extract real grant opportunities, (4) Searches Grants.gov API for federal grants using profile keywords, (5) Scores all discovered grants with multi-factor scoring. Falls back to direct web scraping if Claude web search is unavailable. Users can also add custom sources via URL ingestion. `/api/grant-sources/seed` endpoint populates 127+ curated reference sources.
12. **Multi-Factor Scoring** - 5-component scoring (Mission 40pts, Keywords 20pts, Geography 15pts, Funding Fit 15pts, Success Probability 10pts) with hard exclude filters
13. **Hierarchical Matching Profile** - AI generates a structured `matchingProfile` JSONB stored on nonprofit: coreMission, specificityLevel (niche/moderate/broad), primaryKeywords (5-15 must-match), secondaryKeywords (10-20 related), tertiaryKeywords (10-25 broader), excludedKeywords, notOurFocus descriptions, populationServed, sectorTags, uniqueIdentifiers, preferredGrantTypes, avoidGrantTypes. Auto-generated during profile extraction, can be regenerated via API.
14. **Primary Keyword Gating** - For niche orgs, grants without ANY primary keyword match are capped at 45 (with secondary matches) or 20 (no matches). For moderate orgs, capped at 55/30. Additional cap: if both mission < 5 AND keywords < 3, total capped at 20. Prevents irrelevant grants from scoring high.
15. **Tiered Keyword Scoring** - Primary keywords worth 5pts (exact) or 2.5pts (partial), secondary 2.5pts/1pt, tertiary 1pt/0.5pt. Title matches get bonus points. Generic grant words (safety, education, program, community, etc.) cannot trigger partial matches alone — at least one domain-specific word must match.
16. **False-Positive Aware AI Scoring** - Mission alignment prompt is VERY strict ("BE RUTHLESS"), auto-scores 0-7 for research/commercial/different-sector grants. Uses notOurFocus from matching profile to reject tangential grants.
17. **Smart Hard Exclusions** - Three layers: (1) RED_FLAG_PHRASES auto-reject (SBIR, DARPA, aviation research, fire science, AI research, etc.), (2) Beneficiary alignment check (rejects grants for researchers/universities when org serves youth/families), (3) Combined excluded keywords (profile + AI-generated 70+ terms). Multi-word exclusions use substring matching, single-word use word-boundary regex.
18. **Low-Score Hiding** - Grants scoring below 25 are hidden by default. Toggle "Show/Hide Low Matches" button shows count of hidden grants and lets user reveal them if desired.
18. **Score Transparency** - Grant detail dialog shows visual score breakdown bars per category with reasons, specificity level badge, primary-gated notice, tiered keyword display (Primary/Secondary/Tertiary labels), and "Why This Matched" explanation
19. **User Feedback** - Thumbs up/down on grant matches stored in grant_feedback table to improve future matching
20. **Claude Structured Extraction** - AI extracts strict JSON schema from web pages (title, funder, amounts, deadline, focusAreas, geographicScope, statesEligible, eligibility, funderType, grantType, applicationUrl) — never fabricates grants
21. **Answer Library** - Reusable content blocks organized by category (mission, programs, financials, impact, etc.) with short/medium/long answer lengths. Source tracking with confidence levels (high/medium/low), verification badges, and source text snippets. Auto-populate from documents with strict extraction-only AI (zero fabrication). Generate variants (shorten/lengthen) preserving facts only. Verify button marks entries as user-confirmed accurate. CRUD at `/api/answer-library`, seed via `/api/answer-library/seed-from-profile`, auto-populate via `/api/answer-library/auto-populate`, gaps via `/api/answer-library/gaps`, variants via `/api/answer-library/generate-variants`, verify via `/api/answer-library/:id/verify`
22. **Personalized Application Assistant** - Learns user's writing style from editing patterns. Tracks edits silently on blur, classifies edit types (shortened, expanded, added_data, restructured, etc.), builds writing profile (tone, voice, formality, signature phrases, avoided phrases). Injects learned style into AI generation prompts so responses sound like the user wrote them. Outcome tracking (Awarded/Rejected) feeds success patterns by funder type into future generations. Tables: writing_profiles, user_edits, application_outcomes

## AI Extraction Philosophy
- EXTRACT, never paraphrase or synthesize
- Making up information is DANGEROUS and absolutely prohibited
- Mission statement must be word-for-word from the WEBSITE first (look for "Our Mission" section), then 990 form as fallback
- Website mission ALWAYS wins over 990 form mission — the 990 often has a shortened/different version
- Focus areas come directly from document language (not a preset list)
- If information isn't in the documents, leave it null rather than guessing
- Only grant APPLICATION answers get flexible wording — core profile information is strictly verbatim
- pdf-parse v2.4.5 uses class-based API: `new PDFParse(data)`, `load()`, `getText()`

## Running
- `npm run dev` - Start development server on port 5000
- `npm run db:push` - Push schema changes to database
