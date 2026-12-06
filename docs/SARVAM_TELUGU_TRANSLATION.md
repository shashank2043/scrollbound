# Sarvam AI Romanized Telugu Translation Setup & Operations Guide

Scrollbound supports English-to-Romanized-Telugu (`en-IN` -> `te-IN`, `mayura:v1`, `mode: "modern-colloquial"`, `output_script: "roman"`) chapter-by-chapter and resumable full-novel translation, with strict server-side owner-only authorization and shared PostgreSQL caching.

---

## 1. Database Migration

Apply the Prisma schema changes to your PostgreSQL database (using `DIRECT_URL`):

```bash
npx prisma migrate deploy
# Or in development:
pnpm db:push
npx prisma generate
```

This creates the following tables:
- `block_translations`: Shared per-block translation cache keyed by `(bookId, blockId, language, script, promptVersion)` with `sourceHash` invalidation.
- `novel_translation_jobs`: Persistent full-novel job orchestration state (`QUEUED`, `PROCESSING`, `PARTIALLY_COMPLETED`, `COMPLETED`, `FAILED`, `PAUSED`).
- `chapter_translation_tasks`: Per-chapter progress and lease tracking.
- `translation_batches`: Safe <=900-character batch units with atomic locking and retry state.

---

## 2. Required Environment Variables

Add these **server-side only** environment variables to `.env` locally and in your deployment provider (e.g., Vercel Project Settings). **Never** expose them with `NEXT_PUBLIC_`, and never commit `.env`.

```env
# Sarvam AI API subscription key (https://dashboard.sarvam.ai/)
SARVAM_API_KEY="your-sarvam-api-key"

# Explicit application owner identity (only this user can trigger Sarvam API calls)
SCROLLBOUND_OWNER_EMAIL="owner@example.com"
# Optional: match by exact database User.id in addition to or instead of email
# SCROLLBOUND_OWNER_USER_ID="your-user-uuid"

# Optional bearer secret for cron / external worker calls to POST /api/translation/worker/tick
TRANSLATION_WORKER_SECRET="replace-with-a-random-worker-secret"
```

---

## 3. Sarvam AI API Configuration

1. Create an API key in the [Sarvam AI Dashboard](https://dashboard.sarvam.ai/).
2. Set `SARVAM_API_KEY` in `.env`.
3. Scrollbound calls `POST https://api.sarvam.ai/translate` with:
   - Header: `api-subscription-key: <SARVAM_API_KEY>`
   - `model`: `"mayura:v1"`
   - `source_language_code`: `"en-IN"`
   - `target_language_code`: `"te-IN"`
   - `mode`: `"modern-colloquial"`
   - `output_script`: `"roman"`

---

## 4. Owner-Only Authorization

- Owner verification is enforced server-side in `src/lib/owner.ts` (`isOwner()`).
- Authorization is **fail-closed**: if neither `SCROLLBOUND_OWNER_EMAIL` nor `SCROLLBOUND_OWNER_USER_ID` is configured, no user (including admins) can trigger translations.
- Unauthenticated requests receive `HTTP 401`.
- Authenticated non-owner requests to any translation-initiating or job-control endpoint receive `HTTP 403`.

---

## 5. Running the Background Worker (Full-Novel Translation)

Full-novel translation uses a persistent PostgreSQL-backed queue so progress survives browser navigation, closure, logout, and worker restarts. Every completed batch is committed immediately to `block_translations`.

- **Dedicated Node worker** (recommended for long-running background processing):
  ```bash
  pnpm worker:translate
  ```
- **Serverless / Vercel**:
  - `POST /api/books/[bookId]/translation/novel` schedules an initial `after()` worker tick.
  - Configure a cron job (or external scheduler) to call `POST /api/translation/worker/tick` with header `Authorization: Bearer <TRANSLATION_WORKER_SECRET>` to advance queued batches.

---

## 6. Verification & Testing

Run unit tests (uses mocked Sarvam responses; does not consume API credits):

```bash
pnpm typecheck
pnpm test:unit
pnpm lint
```

### Manual Verification
1. **Owner translation**: Sign in as the configured owner, open a chapter in `/read/[bookId]`, click the **Languages** button in the toolbar, and translate either the current chapter or the entire novel.
2. **Non-owner isolation**: Sign in as a different user with access to the same public book. Verify:
   - `POST /api/books/[bookId]/chapters/[chapterId]/translation` returns `403 Forbidden`.
   - No translation-generation button is shown in the UI.
   - Completed chapters show the **EN / TE** toggle and load the cached Romanized Telugu translation from PostgreSQL without calling Sarvam AI.
