# Scrollbound — Project Context & Engineering Rules (`GEMINI.md`)

## 1. Project Overview

**Scrollbound** is a local-first, cloud-synced PDF novel reader and library manager built with Next.js, Prisma, PostgreSQL, and Better Auth. Users can import PDF novels, split them into chapters (using the PDF's embedded Document Outline or custom keyword patterns, plus visual block-level splitting), read with virtualized chunk streaming, customize themes (including an AMOLED `#000000` dark theme), manage bookmarks, and sync progress across devices.

### Tech Stack
- **Framework**: Next.js `16.4.6` (App Router, Turbopack, `cacheComponents: true` / Partial Prerendering)
- **UI**: React `19.3.0`, TypeScript `5`, Tailwind CSS `4`, `lucide-react` icons
- **Database**: PostgreSQL via Prisma `6.19.3` (`prisma/schema.prisma`)
- **Authentication**: Better Auth `1.7.27` (Email/Password + Google OAuth)
- **PDF Parsing**: `pdfjs-dist` `6.5.438` (client-side text extraction + embedded PDF outline extraction)
- **Analytics**: `@vercel/analytics`
- **Package Manager**: `pnpm` (`packageManager: pnpm@12.23.0`)

---

## 2. Key Architecture & Files

### App Routes (`src/app/`)
- `src/app/page.tsx`: Main library view with **My Library** and **Public Library** tabs, upload/append/split modals, and search/sorting.
- `src/app/read/[bookId]/page.tsx`: Virtualized reader with chunk prefetching, reading progress tracking, bookmarks drawer, chapter navigation, and appearance settings.
- `src/app/admin/page.tsx`: Admin usage analytics dashboard (gated by `isAdmin` / `ADMIN_EMAIL` in `src/lib/admin.ts`).
- `src/app/api/`:
  - `auth/[...all]`, `auth/me`, `auth/profile`: Authentication and account deletion cascade.
  - `books/route.ts`: List/create books (`ContentSource` deduplication).
  - `books/batch/route.ts`: Bulk-create chapter `Book` rows in a single DB query (`createMany`).
  - `books/check-duplicate/route.ts`: Checks user duplicate and global `ContentSource` hash match before finalizing upload.
  - `books/public/route.ts` & `books/[bookId]/public/route.ts`: Public library listing and admin publish toggle.
  - `books/[bookId]/chunks/route.ts` & `books/[bookId]/chunks/[index]/route.ts`: Chunk storage & dynamic slicing from master `ContentChunk`s.
  - `books/[bookId]/progress/route.ts`: Per-user reading progress persistence.
  - `books/[bookId]/split/route.ts`: Split an existing book into linked chapters and migrate bookmarks/progress.
  - `settings/route.ts`, `settings/themes/route.ts`: Reader settings & custom themes CRUD.
  - `sync/route.ts`: Batch outbox synchronization endpoint.
  - `admin/stats/route.ts`: Admin analytics API.

### Core Libraries (`src/lib/`)
- `src/lib/db.ts`: Local-first caching (`localStorage`, `sessionStorage`, in-memory chunk LRU) and cloud API wrappers (`saveBook`, `saveChapteredNovel`, `saveProgress`, `getChunk`, `splitExistingBook`).
- `src/lib/syncEngine.ts`: 50-entry FIFO outbox (`SYNC_LOG_STORAGE_KEY`), 3-try automatic background retry with staged backoff, smart `UPDATE_PROGRESS` deduplication (drops superseded failed retries for the same `bookId` and cancels their timers), `flushPendingSyncQueue`, and `retryAllPendingInForeground`.
- `src/lib/aspects/loggingAspect.ts`: AOP around-advice (`aopLogged`, `aopBackgroundSync`) for timing, console logging, and queuing sync actions.
- `src/lib/chapterDetector.ts`: Chapter detection (`detectChapters` supporting `mode: 'auto' | 'outline' | 'keyword'`), `recalculateBoundaries`, `sliceBlocksForChapters`, and `splitBlockIntoTwo`.
- `src/lib/contentHash.ts`: Deterministic SHA-256 content hashing for cross-user deduplication while keeping per-user `Book` rows and split points independent.
- `src/lib/theme.ts`: Preset themes (Dark `#000000` AMOLED, Light, Sepia, etc.) and WCAG contrast calculation.
- `src/lib/nextError.ts`: `isNextControlFlowError` to rethrow Next.js 16 `NEXT_PRERENDER_INTERRUPTED` signals in catch blocks.

### Key Components (`src/components/`)
- `LibraryHeader.tsx` & `SidebarMenu.tsx`: Decluttered top bar + slide-out drawer navigation.
- `AddBookModal.tsx`, `SplitBookModal.tsx`, `ChapterSplitReview.tsx`: PDF import, Document Outline vs. Keyword auto-split selector, visual block splitter, and two-way block divider.
- `SyncFailureModal.tsx`: Terminal sync failure modal whose **Retry in Foreground** flushes all pending/failed queue items (matching **Sync Now**).

---

## 3. Critical Engineering & Deployment Rules

1. **Versioning Rule (MANDATORY)**:
   - Always update `"version"` in `package.json` following Semantic Versioning (`MAJOR.MINOR.PATCH`) whenever you make changes to the codebase:
     - **PATCH** (`x.y.Z`): Bug fixes, CI/workflow updates, tests, refactors, or documentation changes.
     - **MINOR** (`x.Y.0`, reset `PATCH` to `0`): New features or user-facing enhancements (`feat:`).
     - **MAJOR** (`X.0.0`, reset `MINOR` and `PATCH` to `0`): Breaking changes to database schema, API contracts, or architecture.
   - `SidebarMenu.tsx` reads `version` directly from `package.json`, so updating `package.json` updates the UI version badge automatically.

2. **Next.js 16 & Vercel Constraints**:
   - Read relevant guides in `node_modules/next/dist/docs/` before changing Next.js APIs (per `AGENTS.md`).
   - `cacheComponents: true` is enabled in `next.config.ts`. Any `try/catch` around `getCurrentUser()` or request headers in route handlers / server components must rethrow Next.js internal control-flow errors using `isNextControlFlowError(err)`.
   - `vercel.json` and `package.json` build command must remain `"prisma generate && next build"` (never run live DB integration tests inside `build`).

3. **Database & Supavisor Pooling**:
   - Supabase Supavisor transaction pooler uses `connection_limit=1`. Avoid unnecessary interactive `prisma.$transaction(...)` blocks on high-frequency endpoints (such as reading progress updates), and prefer bulk `createMany` (e.g., `/api/books/batch`) over loops of sequential API calls.

4. **UI & Theme Integrity**:
   - **Never use emojis** in UI components or code; use `lucide-react` SVG icons exclusively.
   - All modals, dropdowns, sidebars, and reader surfaces must abide by the active reader theme CSS variables (`--sb-bg`, `--sb-text`, `--sb-accent`).
   - Never commit `.env*` files or local `sample books/*.pdf` files.

---

## 4. Testing & CI Workflows

- **Unit Tests** (`pnpm test` / `pnpm test:unit`): Runs `tsx --test` across `tests/unit/*.test.ts` (auth security, chapter detector, content deduplication, novel progress, reader chunking, sync engine, theme contrast).
- **Playwright Integration & E2E Tests** (`pnpm test:integration`, `pnpm test:e2e`, `pnpm test:api`): Configured in `playwright.config.ts` targeting `tests/api/*.spec.ts` and `tests/e2e/*.spec.ts`.
- **Typecheck & Lint**: `pnpm typecheck` (`tsc --noEmit`), `pnpm lint` (`eslint`).
- **GitHub Actions (`.github/workflows/`)**:
  - `backend-unit-tests.yml`: Runs `pnpm test:unit`.
  - `integration-tests-local.yml`: Spins up an isolated `postgres:16` service (`POSTGRES_HOST_AUTH_METHOD: trust`, no hardcoded passwords), pushes Prisma schema, and runs Playwright against `localhost:3000`.
  - `integration-tests-remote.yml`: Supports `repository_dispatch` (`vercel.deployment.ready`), `deployment_status`, and `workflow_dispatch`; prioritizes Preview URL → `TEST_BASE_URL` secret → `https://scrollbound-blond.vercel.app`, passes `VERCEL_AUTOMATION_BYPASS_SECRET`, and notifies Vercel Deployment Checks via `vercel/repository-dispatch/actions/status@v1`.
