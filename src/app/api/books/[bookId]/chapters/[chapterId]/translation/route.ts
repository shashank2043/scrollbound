import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/auth';
import { isOwner } from '@/lib/owner';
import { isNextControlFlowError } from '@/lib/nextError';
import { getChapterTranslationSnapshot } from '@/lib/translation/chapterBlocks';
import { translateSingleChapter } from '@/lib/translation/jobService';
import {
  SARVAM_MODEL,
  SARVAM_OUTPUT_SCRIPT,
  SARVAM_PROVIDER,
  SARVAM_TARGET_LANGUAGE,
  TRANSLATION_PROMPT_VERSION,
} from '@/lib/translation/constants';

interface RouteContext {
  params: Promise<{ bookId: string; chapterId: string }>;
}

async function findAccessibleChapter(userId: string, bookId: string, chapterId: string) {
  const chapter = await prisma.book.findFirst({
    where: {
      id: chapterId,
      OR: [{ userId }, { isPublic: true }],
    },
  });

  if (!chapter) return null;

  // Ensure chapterId belongs to bookId (either exact match or child of bookId)
  if (chapter.id !== bookId && chapter.parentId !== bookId) {
    return null;
  }

  return chapter;
}

/**
 * GET /api/books/[bookId]/chapters/[chapterId]/translation
 * Accessible to authenticated users who have access to the book.
 * NEVER calls Sarvam AI.
 */
export async function GET(request: Request, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { bookId, chapterId } = await context.params;
    const chapter = await findAccessibleChapter(user.id, bookId, chapterId);
    if (!chapter) {
      return NextResponse.json({ error: 'Chapter not found' }, { status: 404 });
    }

    const snapshot = await getChapterTranslationSnapshot(chapterId);
    if (!snapshot) {
      return NextResponse.json({ error: 'Chapter not found' }, { status: 404 });
    }

    const owner = isOwner(user);

    return NextResponse.json({
      bookId,
      chapterId,
      language: SARVAM_TARGET_LANGUAGE,
      script: SARVAM_OUTPUT_SCRIPT,
      provider: SARVAM_PROVIDER,
      model: SARVAM_MODEL,
      promptVersion: TRANSLATION_PROMPT_VERSION,
      status: snapshot.status,
      isComplete: snapshot.isComplete,
      totalBlocks: snapshot.totalBlocks,
      translatedCount: snapshot.translatedCount,
      // Non-owners only receive translations once the chapter is complete & valid
      translations: snapshot.isComplete || owner ? snapshot.translations : {},
      ...(owner && snapshot.latestTask?.lastError
        ? { lastError: snapshot.latestTask.lastError }
        : {}),
    });
  } catch (err: unknown) {
    if (isNextControlFlowError(err)) throw err;
    const msg = err instanceof Error ? err.message : 'Failed to load translation.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

/**
 * POST /api/books/[bookId]/chapters/[chapterId]/translation
 * Strictly owner-only. Translates missing or outdated blocks of a single chapter.
 */
export async function POST(request: Request, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!isOwner(user)) {
      return NextResponse.json(
        { error: 'Forbidden: Only the application owner can initiate translations.' },
        { status: 403 }
      );
    }

    const { bookId, chapterId } = await context.params;
    const chapter = await findAccessibleChapter(user.id, bookId, chapterId);
    if (!chapter) {
      return NextResponse.json({ error: 'Chapter not found' }, { status: 404 });
    }

    let regenerate = false;
    try {
      const body = await request.json();
      regenerate = Boolean(body?.regenerate);
    } catch {
      // Empty body is valid
    }

    const result = await translateSingleChapter(chapterId, { regenerate });
    if (result.notFound) {
      return NextResponse.json({ error: 'Chapter not found' }, { status: 404 });
    }

    if (result.inProgress) {
      return NextResponse.json(
        {
          error: 'A translation is already in progress for this chapter.',
          status: result.status,
          totalBlocks: result.totalBlocks,
          translatedCount: result.translatedCount,
        },
        { status: 409 }
      );
    }

    return NextResponse.json({
      bookId,
      chapterId,
      language: SARVAM_TARGET_LANGUAGE,
      script: SARVAM_OUTPUT_SCRIPT,
      provider: SARVAM_PROVIDER,
      model: SARVAM_MODEL,
      promptVersion: TRANSLATION_PROMPT_VERSION,
      status: result.status,
      isComplete: result.status === 'COMPLETED',
      totalBlocks: result.totalBlocks,
      translatedCount: result.translatedCount,
      translations: result.translations,
      alreadyCompleted: result.alreadyCompleted,
      lastError: result.lastError ?? null,
    });
  } catch (err: unknown) {
    if (isNextControlFlowError(err)) throw err;
    const msg = err instanceof Error ? err.message : 'Translation failed.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
