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
    theme-toggle.tsx    - Dark/light mode toggle
  lib/
    constants.ts        - Match categories, formatters, focus areas
    theme-provider.tsx  - Theme context provider

server/
  index.ts              - Express server setup
  routes.ts             - All API endpoints
  storage.ts            - Database storage layer (IStorage interface)
  db.ts                 - Database connection
  seed.ts               - Sample seed data

shared/
  schema.ts             - Drizzle schema: nonprofits, grants, documents, applications
```

## API Endpoints
- `GET/POST /api/nonprofit` - Nonprofit profile CRUD
- `PATCH /api/nonprofit/:id` - Update profile
- `GET/POST /api/grants` - List/create grants
- `GET /api/grants/:id` - Single grant
- `GET/POST /api/documents` - List/upload documents
- `POST /api/documents/upload` - File upload (multipart)
- `POST /api/documents/extract-profile` - AI profile extraction
- `GET/POST /api/applications` - List/create applications
- `PATCH /api/applications/:id` - Update application
- `POST /api/applications/generate` - AI application generation
- `GET /api/applications/:id/download` - Download as text
- `GET /api/dashboard/stats` - Dashboard statistics

## Key Features
1. **Document Upload & AI Profile Building** - Upload nonprofit docs, AI extracts profile
2. **Grant Dashboard** - Stats, top matches, upcoming deadlines
3. **Calendar View** - FullCalendar with color-coded grant deadlines
4. **Grant Filtering** - Search, score slider, focus areas, funder type, deadline filters
5. **Batch Application Generation** - Select multiple grants, generate applications via Claude
6. **Application Review** - Edit generated responses, change status, download

## Running
- `npm run dev` - Start development server on port 5000
- `npm run db:push` - Push schema changes to database
